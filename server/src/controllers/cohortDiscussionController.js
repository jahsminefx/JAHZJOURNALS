const crypto = require('crypto');
const rateLimit = require('express-rate-limit');
const { ipKeyGenerator } = rateLimit;
const prisma = require('../config/prisma');
const { isCohortDiscussionsEnabled } = require('../config/featureFlags');
const { logAudit } = require('../services/auditService');
const {
  updateDiscussionSettingsSchema,
  createThreadSchema,
  updateThreadSchema,
  moderateThreadSchema,
  createReplySchema,
  updateReplySchema,
  moderateReplySchema,
  createReportSchema,
  resolveReportSchema,
  createMuteSchema,
} = require('../validation/cohortDiscussionSchemas');
const {
  notifyCohortDiscussionThreadPublished,
  notifyCohortDiscussionThreadPinned,
  notifyCohortDiscussionRepliesEnabled,
  notifyCohortDiscussionThreadUpdated,
  notifyCohortDiscussionReply,
  notifyMentorStudentDiscussionThread,
  notifyStudentDiscussionPostModerated,
  notifyMentorDiscussionReport,
} = require('../services/cohortNotificationService');

const STUDENT_EDIT_WINDOW_MINUTES = 15;

// Rate limiters dedicated to cohort discussions
const discussionWriteLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: process.env.NODE_ENV !== 'production' ? 5000 : 20,
  keyGenerator: (req) => (req.user?.id ? `disc_write_${req.user.id}` : `disc_write_${ipKeyGenerator(req.ip || '')}`),
  message: { message: 'You are posting too quickly in cohort discussion. Please pause briefly.' },
  standardHeaders: true,
  legacyHeaders: false,
});

const discussionReportLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: process.env.NODE_ENV !== 'production' ? 5000 : 10,
  keyGenerator: (req) => (req.user?.id ? `disc_report_${req.user.id}` : `disc_report_${ipKeyGenerator(req.ip || '')}`),
  message: { message: 'Report limit reached temporarily. Please try again later.' },
  standardHeaders: true,
  legacyHeaders: false,
});

/**
 * Strips all private user fields (email, tokens, account balances) and returns only safe display metadata.
 */
const serializePublicAuthor = (author, authorRole, cohortMentorId) => {
  const isMentor = author?.id === cohortMentorId || authorRole === 'MENTOR';
  const isAdmin = authorRole === 'ADMIN' || authorRole === 'SUPER_ADMIN';
  return {
    id: author?.id || null,
    name: author?.name || (isMentor ? 'Mentor' : 'Student'),
    avatarUrl: author?.avatarUrl || null,
    roleLabel: isMentor ? 'Mentor' : isAdmin ? 'Platform Admin' : 'Student',
    isMentor,
  };
};

const serializeThread = (thread, group, viewer) => {
  const isOwn = thread.authorId === viewer.userId;
  const isModerator = viewer.isModerator;
  const publishedReplyCount =
    Array.isArray(thread.replies)
      ? thread.replies.length
      : (thread._count?.replies ?? 0);

  return {
    id: thread.id,
    mentorGroupId: thread.mentorGroupId,
    postKind: thread.postKind,
    title: thread.title,
    body: thread.body,
    status: thread.status,
    repliesEnabled: Boolean(thread.repliesEnabled),
    isPinned: Boolean(thread.isPinned),
    pinnedAt: thread.pinnedAt || null,
    isLocked: Boolean(thread.isLocked),
    lockedAt: thread.lockedAt || null,
    publishedAt: thread.publishedAt || null,
    editedAt: thread.editedAt || null,
    createdAt: thread.createdAt,
    updatedAt: thread.updatedAt,
    replyCount: publishedReplyCount,
    author: serializePublicAuthor(thread.author, thread.authorRole, group.mentorId),
    isOwn,
    canEdit:
      thread.status !== 'DELETED' &&
      (isModerator ||
        (isOwn &&
          !viewer.isMuted &&
          !thread.isLocked &&
          thread.status !== 'HIDDEN' &&
          Date.now() - new Date(thread.createdAt).getTime() <=
            STUDENT_EDIT_WINDOW_MINUTES * 60 * 1000)),
    canDelete: thread.status !== 'DELETED' && (isModerator || isOwn),
    ...(isModerator
      ? {
          hiddenAt: thread.hiddenAt || null,
          hiddenReason: thread.hiddenReason || null,
          deletedAt: thread.deletedAt || null,
          deleteReason: thread.deleteReason || null,
          reviewedAt: thread.reviewedAt || null,
        }
      : {}),
  };
};

const serializeReply = (reply, group, viewer, thread) => {
  const isOwn = reply.authorId === viewer.userId;
  const isModerator = viewer.isModerator;

  return {
    id: reply.id,
    mentorGroupId: reply.mentorGroupId,
    threadId: reply.threadId,
    parentReplyId: reply.parentReplyId || null,
    body: reply.body,
    status: reply.status,
    editedAt: reply.editedAt || null,
    createdAt: reply.createdAt,
    updatedAt: reply.updatedAt,
    author: serializePublicAuthor(reply.author, reply.authorRole, group.mentorId),
    isOwn,
    canEdit:
      reply.status === 'PUBLISHED' &&
      (isModerator ||
        (isOwn &&
          !viewer.isMuted &&
          !thread.isLocked &&
          Date.now() - new Date(reply.createdAt).getTime() <=
            STUDENT_EDIT_WINDOW_MINUTES * 60 * 1000)),
    canDelete: reply.status !== 'DELETED' && (isModerator || isOwn),
    ...(isModerator
      ? {
          hiddenAt: reply.hiddenAt || null,
          hiddenReason: reply.hiddenReason || null,
          deletedAt: reply.deletedAt || null,
        }
      : {}),
  };
};

/**
 * Authorizes cohort discussion access strictly server-side.
 * - Verifies feature flag for the cohort
 * - Allows cohort mentor owner
 * - Allows active non-disabled enrolled students (rejects pending/removed/inactive/declined/unenrolled with 403)
 * - Allows ADMIN / SUPER_ADMIN ONLY for explicit moderation/support overrides, and logs AuditLog
 */
const resolveCohortDiscussionAccess = async (
  req,
  { requireModerator = false, auditAction = null } = {}
) => {
  const groupId = req.params?.groupId;
  const user = req.user;

  if (!groupId || !user?.id) {
    const err = new Error('Authentication and cohort ID are required.');
    err.statusCode = 400;
    throw err;
  }

  const group = await prisma.mentorGroup.findUnique({
    where: { id: groupId },
    select: {
      id: true,
      name: true,
      academyName: true,
      mentorId: true,
      discussionEnabled: true,
      discussionMode: true,
      discussionRequireApproval: true,
    },
  });

  if (!group) {
    const err = new Error('Cohort not found.');
    err.statusCode = 404;
    throw err;
  }

  if (!isCohortDiscussionsEnabled(group.id, group)) {
    const err = new Error('Cohort Discussion is currently disabled for this cohort.');
    err.statusCode = 503;
    err.code = 'FEATURE_DISABLED';
    throw err;
  }

  const isCohortOwner = group.mentorId === user.id;
  const isPlatformAdmin = user.role === 'ADMIN' || user.role === 'SUPER_ADMIN';
  const isModerator = isCohortOwner || isPlatformAdmin;

  if (requireModerator && !isModerator) {
    const err = new Error('Only the cohort mentor or an authorized moderator may perform this action.');
    err.statusCode = 403;
    throw err;
  }

  let activeEnrollment = null;
  if (!isCohortOwner) {
    activeEnrollment = await prisma.mentorStudent.findFirst({
      where: {
        mentorGroupId: group.id,
        studentId: user.id,
        status: 'ACTIVE',
        student: { isDisabled: false },
      },
      select: { id: true, status: true },
    });
  }

  const isAdminOverride = !isCohortOwner && !activeEnrollment && isPlatformAdmin;

  if (!isCohortOwner && !activeEnrollment && !isPlatformAdmin) {
    const err = new Error('Active cohort membership is required to access Cohort Discussion.');
    err.statusCode = 403;
    throw err;
  }

  if (isAdminOverride && auditAction) {
    await logAudit({
      adminId: user.id,
      action: auditAction,
      resource: 'MentorGroup',
      resourceId: group.id,
      newValue: { role: user.role, path: req.originalUrl },
      ipAddress: req.ip || null,
    });
  }

  // Check discussion mute for students
  let activeMute = null;
  if (!isModerator && activeEnrollment) {
    const mute = await prisma.cohortDiscussionMute.findUnique({
      where: {
        mentorGroupId_studentId: {
          mentorGroupId: group.id,
          studentId: user.id,
        },
      },
    });
    if (mute && mute.isActive) {
      if (mute.expiresAt && new Date(mute.expiresAt) <= new Date()) {
        await prisma.cohortDiscussionMute.update({
          where: { id: mute.id },
          data: { isActive: false, unmutedAt: new Date() },
        });
      } else {
        activeMute = mute;
      }
    }
  }

  return {
    group,
    userId: user.id,
    isCohortOwner,
    isPlatformAdmin,
    isAdminOverride,
    isModerator,
    isStudent: Boolean(activeEnrollment) && !isModerator,
    isMuted: Boolean(activeMute),
    activeMute: activeMute
      ? {
          id: activeMute.id,
          reason: activeMute.reason,
          expiresAt: activeMute.expiresAt,
        }
      : null,
  };
};

const writeModerationRecord = async ({
  mentorGroupId,
  actorId,
  actorRole,
  actionType,
  targetType,
  targetId,
  targetUserId = null,
  reason = null,
  metadata = null,
  isAdminOverride = false,
  ipAddress = null,
}) => {
  await prisma.cohortDiscussionModerationAction.create({
    data: {
      mentorGroupId,
      actorId,
      actorRole,
      actionType,
      targetType,
      targetId,
      targetUserId,
      reason: reason || null,
      metadata: metadata || undefined,
    },
  });

  if (isAdminOverride || actorRole === 'ADMIN' || actorRole === 'SUPER_ADMIN') {
    await logAudit({
      adminId: actorId,
      action: `COHORT_DISCUSSION_${actionType}`,
      resource: targetType,
      resourceId: targetId,
      newValue: { mentorGroupId, targetUserId, reason },
      ipAddress,
    });
  }
};

/**
 * GET /api/mentors/cohorts/:groupId/discussions
 */
const getDiscussionWorkspace = async (req, res) => {
  try {
    const access = await resolveCohortDiscussionAccess(req, {
      auditAction: 'COHORT_DISCUSSION_ADMIN_VIEW_WORKSPACE',
    });
    const { group, isModerator, userId } = access;
    const {
      search = '',
      status: statusFilter = 'PUBLISHED',
      postKind = 'ALL',
      page = '1',
      limit = '20',
    } = req.query;

    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.min(50, Math.max(1, parseInt(limit, 10) || 20));
    const cleanSearch = String(search || '').trim();

    let allowedStatuses = ['PUBLISHED'];
    if (isModerator) {
      const requested = String(statusFilter || 'PUBLISHED').toUpperCase();
      if (requested === 'ALL') {
        allowedStatuses = ['PUBLISHED', 'PENDING_REVIEW', 'DRAFT', 'HIDDEN', 'ARCHIVED'];
      } else if (['PUBLISHED', 'PENDING_REVIEW', 'DRAFT', 'HIDDEN', 'ARCHIVED'].includes(requested)) {
        allowedStatuses = [requested];
      }
    }

    const whereClause = {
      mentorGroupId: group.id,
      status: { in: allowedStatuses },
      ...(postKind && postKind !== 'ALL' ? { postKind: String(postKind).toUpperCase() } : {}),
      ...(cleanSearch
        ? {
            OR: [
              { title: { contains: cleanSearch, mode: 'insensitive' } },
              { body: { contains: cleanSearch, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const [threads, total, pendingReviewCount, myPendingRaw] = await Promise.all([
      prisma.cohortDiscussionThread.findMany({
        where: whereClause,
        include: {
          author: { select: { id: true, name: true, avatarUrl: true } },
          replies: {
            where: { status: 'PUBLISHED' },
            select: { id: true },
          },
        },
        orderBy: [
          { isPinned: 'desc' },
          { publishedAt: 'desc' },
          { createdAt: 'desc' },
        ],
        skip: (pageNum - 1) * limitNum,
        take: limitNum,
      }),
      prisma.cohortDiscussionThread.count({ where: whereClause }),
      isModerator
        ? prisma.cohortDiscussionThread.count({
            where: { mentorGroupId: group.id, status: 'PENDING_REVIEW' },
          })
        : Promise.resolve(0),
      !isModerator
        ? prisma.cohortDiscussionThread.findMany({
            where: {
              mentorGroupId: group.id,
              authorId: userId,
              status: 'PENDING_REVIEW',
            },
            include: {
              author: { select: { id: true, name: true, avatarUrl: true } },
            },
            orderBy: { createdAt: 'desc' },
            take: 10,
          })
        : Promise.resolve([]),
    ]);

    const openReportsCount = isModerator
      ? await prisma.cohortDiscussionReport.count({
          where: { mentorGroupId: group.id, status: 'OPEN' },
        })
      : 0;

    return res.json({
      cohort: {
        id: group.id,
        name: group.name,
        academyName: group.academyName,
        discussionEnabled: group.discussionEnabled,
        discussionMode: group.discussionMode || 'MENTOR_LED_DISCUSSION',
        discussionRequireApproval: Boolean(group.discussionRequireApproval),
      },
      permissions: {
        isModerator,
        isStudent: access.isStudent,
        isMuted: access.isMuted,
        activeMute: access.activeMute,
        canCreateThread:
          isModerator ||
          (!access.isMuted && group.discussionMode === 'OPEN_MODERATED_DISCUSSION'),
        canReplyMode:
          isModerator ||
          (!access.isMuted && group.discussionMode !== 'ANNOUNCEMENTS_ONLY'),
        studentEditWindowMinutes: STUDENT_EDIT_WINDOW_MINUTES,
      },
      threads: threads.map((t) => serializeThread(t, group, access)),
      myPendingThreads: myPendingRaw.map((t) => serializeThread(t, group, access)),
      pagination: {
        page: pageNum,
        limit: limitNum,
        total,
        totalPages: Math.max(1, Math.ceil(total / limitNum)),
      },
      meta: {
        pendingReviewCount,
        openReportsCount,
      },
    });
  } catch (error) {
    return res
      .status(error.statusCode || 500)
      .json({ error: error.code || undefined, message: error.message || 'Failed to load cohort discussion.' });
  }
};

/**
 * PUT /api/mentors/cohorts/:groupId/discussions/settings
 */
const updateDiscussionSettings = async (req, res) => {
  try {
    const access = await resolveCohortDiscussionAccess(req, {
      requireModerator: true,
      auditAction: 'COHORT_DISCUSSION_ADMIN_UPDATE_SETTINGS',
    });

    const parseResult = updateDiscussionSettingsSchema.safeParse(req.body || {});
    if (!parseResult.success) {
      return res.status(400).json({
        message: 'Validation failed',
        errors: parseResult.error.flatten().fieldErrors,
      });
    }

    const data = parseResult.data;
    const updated = await prisma.mentorGroup.update({
      where: { id: access.group.id },
      data: {
        ...(data.discussionMode !== undefined ? { discussionMode: data.discussionMode } : {}),
        ...(data.discussionRequireApproval !== undefined
          ? { discussionRequireApproval: data.discussionRequireApproval }
          : {}),
        ...(data.discussionEnabled !== undefined
          ? { discussionEnabled: data.discussionEnabled }
          : {}),
      },
      select: {
        id: true,
        name: true,
        discussionEnabled: true,
        discussionMode: true,
        discussionRequireApproval: true,
      },
    });

    await writeModerationRecord({
      mentorGroupId: access.group.id,
      actorId: access.userId,
      actorRole: req.user.role,
      actionType: 'SETTINGS_UPDATED',
      targetType: 'COHORT_SETTINGS',
      targetId: access.group.id,
      metadata: {
        previousMode: access.group.discussionMode,
        nextMode: updated.discussionMode,
        discussionRequireApproval: updated.discussionRequireApproval,
        discussionEnabled: updated.discussionEnabled,
      },
      isAdminOverride: access.isAdminOverride,
      ipAddress: req.ip || null,
    });

    return res.json({ message: 'Discussion settings updated.', cohort: updated });
  } catch (error) {
    return res
      .status(error.statusCode || 500)
      .json({ error: error.code || undefined, message: error.message || 'Failed to update discussion settings.' });
  }
};

/**
 * GET /api/mentors/cohorts/:groupId/discussions/threads/:threadId
 */
const getThreadDetail = async (req, res) => {
  try {
    const access = await resolveCohortDiscussionAccess(req, {
      auditAction: 'COHORT_DISCUSSION_ADMIN_VIEW_THREAD',
    });
    const { group, isModerator, userId } = access;
    const { threadId } = req.params;
    const includeModerated = isModerator && req.query.includeModerated === 'true';

    const thread = await prisma.cohortDiscussionThread.findFirst({
      where: {
        id: threadId,
        mentorGroupId: group.id,
      },
      include: {
        author: { select: { id: true, name: true, avatarUrl: true } },
      },
    });

    if (!thread || thread.status === 'DELETED') {
      return res.status(404).json({ message: 'Discussion thread not found.' });
    }

    if (
      !isModerator &&
      thread.status !== 'PUBLISHED' &&
      !(thread.status === 'PENDING_REVIEW' && thread.authorId === userId)
    ) {
      return res.status(404).json({ message: 'Discussion thread not available.' });
    }

    const repliesWhere = {
      threadId: thread.id,
      mentorGroupId: group.id,
      status: includeModerated ? { in: ['PUBLISHED', 'HIDDEN'] } : 'PUBLISHED',
    };

    const replies = await prisma.cohortDiscussionReply.findMany({
      where: repliesWhere,
      include: {
        author: { select: { id: true, name: true, avatarUrl: true } },
      },
      orderBy: { createdAt: 'asc' },
      take: 300,
    });

    return res.json({
      cohort: {
        id: group.id,
        name: group.name,
        discussionMode: group.discussionMode,
      },
      thread: {
        ...serializeThread(thread, group, access),
        replyCount: replies.filter((r) => r.status === 'PUBLISHED').length,
      },
      replies: replies.map((r) => serializeReply(r, group, access, thread)),
    });
  } catch (error) {
    return res
      .status(error.statusCode || 500)
      .json({ error: error.code || undefined, message: error.message || 'Failed to load thread detail.' });
  }
};

/**
 * POST /api/mentors/cohorts/:groupId/discussions/threads
 */
const createThread = async (req, res) => {
  try {
    const access = await resolveCohortDiscussionAccess(req, {
      auditAction: 'COHORT_DISCUSSION_ADMIN_CREATE_THREAD',
    });
    const { group, isModerator, isMuted, userId } = access;

    if (!isModerator && isMuted) {
      return res.status(403).json({
        message: 'You are currently muted from posting in this cohort discussion.',
      });
    }

    if (!isModerator && group.discussionMode !== 'OPEN_MODERATED_DISCUSSION') {
      return res.status(403).json({
        message: 'Only the cohort mentor can create discussion threads in the current cohort mode.',
      });
    }

    const parseResult = createThreadSchema.safeParse(req.body || {});
    if (!parseResult.success) {
      return res.status(400).json({
        message: 'Validation failed',
        errors: parseResult.error.flatten().fieldErrors,
      });
    }

    const data = parseResult.data;
    const now = new Date();
    const authorRole = access.isCohortOwner ? 'MENTOR' : access.isPlatformAdmin ? req.user.role : 'STUDENT';

    const resolvedPostKind = isModerator ? data.postKind : 'DISCUSSION';
    const resolvedStatus = isModerator
      ? (data.status === 'DRAFT' ? 'DRAFT' : 'PUBLISHED')
      : (group.discussionRequireApproval ? 'PENDING_REVIEW' : 'PUBLISHED');
    const resolvedRepliesEnabled = isModerator
      ? (data.repliesEnabled !== undefined ? data.repliesEnabled : group.discussionMode !== 'ANNOUNCEMENTS_ONLY')
      : true;
    const resolvedPinned = isModerator && resolvedStatus === 'PUBLISHED' ? Boolean(data.isPinned) : false;

    const thread = await prisma.cohortDiscussionThread.create({
      data: {
        mentorGroupId: group.id,
        authorId: userId,
        authorRole,
        postKind: resolvedPostKind,
        title: data.title,
        body: data.body,
        status: resolvedStatus,
        repliesEnabled: resolvedRepliesEnabled,
        isPinned: resolvedPinned,
        pinnedAt: resolvedPinned ? now : null,
        pinnedById: resolvedPinned ? userId : null,
        publishedAt: resolvedStatus === 'PUBLISHED' ? now : null,
        immutableContext: {
          cohortId: group.id,
          actorId: userId,
          authorRole,
          discussionMode: group.discussionMode,
          createdAt: now.toISOString(),
        },
      },
      include: {
        author: { select: { id: true, name: true, avatarUrl: true } },
      },
    });

    if (isModerator && thread.status === 'PUBLISHED') {
      await notifyCohortDiscussionThreadPublished({
        cohortId: group.id,
        actorId: userId,
        actorRole: req.user.role,
        thread,
        actorName: req.user.name,
      }).catch((e) => console.warn('Discussion publish notice warning:', e?.message));

      if (thread.isPinned) {
        await notifyCohortDiscussionThreadPinned({
          cohortId: group.id,
          actorId: userId,
          actorRole: req.user.role,
          thread,
        }).catch((e) => console.warn('Discussion pin notice warning:', e?.message));
      }
    } else if (!isModerator) {
      await notifyMentorStudentDiscussionThread({
        cohortId: group.id,
        studentId: userId,
        thread,
      }).catch((e) => console.warn('Student discussion mentor notice warning:', e?.message));
    }

    return res.status(201).json({
      message:
        thread.status === 'PENDING_REVIEW'
          ? 'Your post was submitted and is awaiting mentor approval.'
          : thread.status === 'DRAFT'
            ? 'Discussion draft saved.'
            : 'Discussion post published.',
      thread: serializeThread(thread, group, access),
    });
  } catch (error) {
    return res
      .status(error.statusCode || 500)
      .json({ error: error.code || undefined, message: error.message || 'Failed to create discussion thread.' });
  }
};

/**
 * PUT /api/mentors/cohorts/:groupId/discussions/threads/:threadId
 */
const updateThread = async (req, res) => {
  try {
    const access = await resolveCohortDiscussionAccess(req, {
      auditAction: 'COHORT_DISCUSSION_ADMIN_UPDATE_THREAD',
    });
    const { group, isModerator, isMuted, userId } = access;
    const { threadId } = req.params;

    const existing = await prisma.cohortDiscussionThread.findFirst({
      where: { id: threadId, mentorGroupId: group.id },
    });

    if (!existing || existing.status === 'DELETED') {
      return res.status(404).json({ message: 'Discussion thread not found.' });
    }

    const isOwner = existing.authorId === userId;
    if (!isModerator && !isOwner) {
      return res.status(403).json({ message: 'You can only edit your own discussion posts.' });
    }

    if (!isModerator) {
      if (isMuted) {
        return res.status(403).json({ message: 'Muted students cannot edit posts.' });
      }
      if (existing.isLocked || existing.status === 'HIDDEN' || existing.status === 'ARCHIVED') {
        return res.status(403).json({ message: 'This post cannot be edited.' });
      }
      if (
        Date.now() - new Date(existing.createdAt).getTime() >
        STUDENT_EDIT_WINDOW_MINUTES * 60 * 1000
      ) {
        return res.status(403).json({
          message: `Posts can only be edited within ${STUDENT_EDIT_WINDOW_MINUTES} minutes of creation.`,
        });
      }
    }

    const parseResult = updateThreadSchema.safeParse(req.body || {});
    if (!parseResult.success) {
      return res.status(400).json({
        message: 'Validation failed',
        errors: parseResult.error.flatten().fieldErrors,
      });
    }

    const data = parseResult.data;
    const nextTitle = data.title !== undefined ? data.title : existing.title;
    const nextBody = data.body !== undefined ? data.body : existing.body;
    const nextPostKind = isModerator && data.postKind !== undefined ? data.postKind : existing.postKind;
    const nextRepliesEnabled =
      isModerator && data.repliesEnabled !== undefined ? data.repliesEnabled : existing.repliesEnabled;
    const nextStatus = isModerator && data.status !== undefined ? data.status : existing.status;

    const wasDraft = existing.status === 'DRAFT';
    const becomingPublished = wasDraft && nextStatus === 'PUBLISHED';
    const repliesJustEnabled =
      nextStatus === 'PUBLISHED' && !existing.repliesEnabled && nextRepliesEnabled;
    const materialTextChanged =
      nextTitle !== existing.title || nextBody !== existing.body || nextPostKind !== existing.postKind;

    const updated = await prisma.cohortDiscussionThread.update({
      where: { id: existing.id },
      data: {
        title: nextTitle,
        body: nextBody,
        postKind: nextPostKind,
        repliesEnabled: nextRepliesEnabled,
        status: nextStatus,
        editedAt: materialTextChanged ? new Date() : existing.editedAt,
        ...(becomingPublished && !existing.publishedAt ? { publishedAt: new Date() } : {}),
      },
      include: {
        author: { select: { id: true, name: true, avatarUrl: true } },
        replies: { where: { status: 'PUBLISHED' }, select: { id: true } },
      },
    });

    if (isModerator && updated.status === 'PUBLISHED') {
      if (becomingPublished) {
        await notifyCohortDiscussionThreadPublished({
          cohortId: group.id,
          actorId: userId,
          actorRole: req.user.role,
          thread: updated,
          actorName: req.user.name,
        }).catch(() => {});
      } else {
        if (materialTextChanged) {
          const rev = crypto
            .createHash('sha1')
            .update(JSON.stringify({ title: nextTitle, body: nextBody, postKind: nextPostKind }))
            .digest('hex')
            .slice(0, 16);
          await notifyCohortDiscussionThreadUpdated({
            cohortId: group.id,
            actorId: userId,
            actorRole: req.user.role,
            thread: updated,
            revisionKey: rev,
          }).catch(() => {});
        }
        if (repliesJustEnabled) {
          await notifyCohortDiscussionRepliesEnabled({
            cohortId: group.id,
            actorId: userId,
            actorRole: req.user.role,
            thread: updated,
          }).catch(() => {});
        }
      }
    }

    return res.json({
      message: 'Discussion post updated.',
      thread: serializeThread(updated, group, access),
    });
  } catch (error) {
    return res
      .status(error.statusCode || 500)
      .json({ error: error.code || undefined, message: error.message || 'Failed to update discussion thread.' });
  }
};

/**
 * POST /api/mentors/cohorts/:groupId/discussions/threads/:threadId/moderate
 */
const moderateThread = async (req, res) => {
  try {
    const access = await resolveCohortDiscussionAccess(req, {
      requireModerator: true,
      auditAction: 'COHORT_DISCUSSION_ADMIN_MODERATE_THREAD',
    });
    const { group, userId } = access;
    const { threadId } = req.params;

    const parseResult = moderateThreadSchema.safeParse(req.body || {});
    if (!parseResult.success) {
      return res.status(400).json({
        message: 'Validation failed',
        errors: parseResult.error.flatten().fieldErrors,
      });
    }

    const existing = await prisma.cohortDiscussionThread.findFirst({
      where: { id: threadId, mentorGroupId: group.id },
    });
    if (!existing || existing.status === 'DELETED') {
      return res.status(404).json({ message: 'Discussion thread not found.' });
    }

    const { action, reason } = parseResult.data;
    const now = new Date();
    const updateData = {};

    switch (action) {
      case 'PIN':
        updateData.isPinned = true;
        updateData.pinnedAt = now;
        updateData.pinnedById = userId;
        break;
      case 'UNPIN':
        updateData.isPinned = false;
        updateData.pinnedAt = null;
        updateData.pinnedById = null;
        break;
      case 'LOCK':
        updateData.isLocked = true;
        updateData.lockedAt = now;
        updateData.lockedById = userId;
        break;
      case 'UNLOCK':
        updateData.isLocked = false;
        updateData.lockedAt = null;
        updateData.lockedById = null;
        break;
      case 'ENABLE_REPLIES':
        updateData.repliesEnabled = true;
        break;
      case 'DISABLE_REPLIES':
        updateData.repliesEnabled = false;
        break;
      case 'HIDE':
        updateData.status = 'HIDDEN';
        updateData.hiddenAt = now;
        updateData.hiddenById = userId;
        updateData.hiddenReason = reason || 'Hidden by moderator';
        break;
      case 'RESTORE':
        updateData.status = 'PUBLISHED';
        updateData.hiddenAt = null;
        updateData.hiddenById = null;
        updateData.hiddenReason = null;
        if (!existing.publishedAt) updateData.publishedAt = now;
        break;
      case 'ARCHIVE':
        updateData.status = 'ARCHIVED';
        updateData.isPinned = false;
        break;
      case 'APPROVE':
        updateData.status = 'PUBLISHED';
        updateData.publishedAt = existing.publishedAt || now;
        updateData.reviewedAt = now;
        updateData.reviewedById = userId;
        break;
      case 'REJECT':
        updateData.status = 'HIDDEN';
        updateData.hiddenAt = now;
        updateData.hiddenById = userId;
        updateData.hiddenReason = reason || 'Not approved by mentor';
        updateData.reviewedAt = now;
        updateData.reviewedById = userId;
        break;
      case 'DELETE':
        updateData.status = 'DELETED';
        updateData.deletedAt = now;
        updateData.deletedById = userId;
        updateData.deleteReason = reason || 'Removed by moderator';
        updateData.isPinned = false;
        break;
      default:
        return res.status(400).json({ message: 'Unsupported moderation action.' });
    }

    const updated = await prisma.cohortDiscussionThread.update({
      where: { id: existing.id },
      data: updateData,
      include: {
        author: { select: { id: true, name: true, avatarUrl: true } },
        replies: { where: { status: 'PUBLISHED' }, select: { id: true } },
      },
    });

    await writeModerationRecord({
      mentorGroupId: group.id,
      actorId: userId,
      actorRole: req.user.role,
      actionType: `THREAD_${action}`,
      targetType: 'THREAD',
      targetId: existing.id,
      targetUserId: existing.authorId,
      reason: reason || null,
      isAdminOverride: access.isAdminOverride,
      ipAddress: req.ip || null,
    });

    // Notify appropriately without broadcasting private moderation details
    if (action === 'PIN' && updated.status === 'PUBLISHED') {
      await notifyCohortDiscussionThreadPinned({
        cohortId: group.id,
        actorId: userId,
        actorRole: req.user.role,
        thread: updated,
      }).catch(() => {});
    } else if (action === 'ENABLE_REPLIES' && updated.status === 'PUBLISHED' && !existing.repliesEnabled) {
      await notifyCohortDiscussionRepliesEnabled({
        cohortId: group.id,
        actorId: userId,
        actorRole: req.user.role,
        thread: updated,
      }).catch(() => {});
    } else if (
      ['APPROVE', 'REJECT', 'HIDE', 'DELETE'].includes(action) &&
      existing.authorId !== userId &&
      existing.authorId !== group.mentorId
    ) {
      const actionMessages = {
        APPROVE: `Your discussion post "${existing.title}" in ${group.name} was approved and published.`,
        REJECT: `Your pending discussion post in ${group.name} was not approved.${reason ? ` Reason: ${reason}` : ''}`,
        HIDE: `Your discussion post in ${group.name} was hidden by a moderator.${reason ? ` Reason: ${reason}` : ''}`,
        DELETE: `Your discussion post in ${group.name} was removed by a moderator.${reason ? ` Reason: ${reason}` : ''}`,
      };
      await notifyStudentDiscussionPostModerated({
        cohortId: group.id,
        actorId: userId,
        targetStudentId: existing.authorId,
        threadId: action === 'APPROVE' ? updated.id : null,
        cohortName: group.name,
        actionLabel: action === 'APPROVE' ? 'Approved' : 'Removed/Hidden',
        message: actionMessages[action],
        eventKey: `${existing.id}_${action}_${now.getTime()}`,
      }).catch(() => {});
    }

    return res.json({
      message: `Discussion thread ${action.toLowerCase().replace('_', ' ')}.`,
      thread: serializeThread(updated, group, access),
    });
  } catch (error) {
    return res
      .status(error.statusCode || 500)
      .json({ error: error.code || undefined, message: error.message || 'Failed to moderate thread.' });
  }
};

/**
 * DELETE /api/mentors/cohorts/:groupId/discussions/threads/:threadId
 */
const deleteOwnThread = async (req, res) => {
  try {
    const access = await resolveCohortDiscussionAccess(req, {
      auditAction: 'COHORT_DISCUSSION_ADMIN_DELETE_THREAD',
    });
    const { group, isModerator, userId } = access;
    const { threadId } = req.params;

    const existing = await prisma.cohortDiscussionThread.findFirst({
      where: { id: threadId, mentorGroupId: group.id },
    });
    if (!existing || existing.status === 'DELETED') {
      return res.status(404).json({ message: 'Discussion thread not found.' });
    }

    if (!isModerator && existing.authorId !== userId) {
      return res.status(403).json({ message: 'You can only delete your own discussion posts.' });
    }

    await prisma.cohortDiscussionThread.update({
      where: { id: existing.id },
      data: {
        status: 'DELETED',
        deletedAt: new Date(),
        deletedById: userId,
        deleteReason: isModerator && existing.authorId !== userId ? 'Deleted by moderator' : 'Deleted by author',
        isPinned: false,
      },
    });

    if (isModerator && existing.authorId !== userId) {
      await writeModerationRecord({
        mentorGroupId: group.id,
        actorId: userId,
        actorRole: req.user.role,
        actionType: 'THREAD_DELETE',
        targetType: 'THREAD',
        targetId: existing.id,
        targetUserId: existing.authorId,
        reason: 'Deleted by moderator',
        isAdminOverride: access.isAdminOverride,
        ipAddress: req.ip || null,
      });
    }

    return res.json({ message: 'Discussion post deleted.' });
  } catch (error) {
    return res
      .status(error.statusCode || 500)
      .json({ error: error.code || undefined, message: error.message || 'Failed to delete thread.' });
  }
};

/**
 * POST /api/mentors/cohorts/:groupId/discussions/threads/:threadId/replies
 */
const createReply = async (req, res) => {
  try {
    const access = await resolveCohortDiscussionAccess(req, {
      auditAction: 'COHORT_DISCUSSION_ADMIN_REPLY',
    });
    const { group, isModerator, isMuted, userId } = access;
    const { threadId } = req.params;

    if (!isModerator && isMuted) {
      return res.status(403).json({
        message: 'You are currently muted from replying in this cohort discussion.',
      });
    }

    if (!isModerator && group.discussionMode === 'ANNOUNCEMENTS_ONLY') {
      return res.status(403).json({
        message: 'Replies are turned off in Announcements Only mode.',
      });
    }

    const thread = await prisma.cohortDiscussionThread.findFirst({
      where: { id: threadId, mentorGroupId: group.id },
    });

    if (!thread || thread.status !== 'PUBLISHED') {
      return res.status(404).json({ message: 'Discussion thread not found or unavailable.' });
    }

    if (!isModerator) {
      if (thread.isLocked) {
        return res.status(403).json({ message: 'This discussion thread is locked.' });
      }
      if (!thread.repliesEnabled) {
        return res.status(403).json({ message: 'Replies are disabled on this post.' });
      }
    }

    const parseResult = createReplySchema.safeParse(req.body || {});
    if (!parseResult.success) {
      return res.status(400).json({
        message: 'Validation failed',
        errors: parseResult.error.flatten().fieldErrors,
      });
    }

    const { body, parentReplyId } = parseResult.data;
    let parentReply = null;
    if (parentReplyId) {
      parentReply = await prisma.cohortDiscussionReply.findFirst({
        where: {
          id: parentReplyId,
          threadId: thread.id,
          mentorGroupId: group.id,
          status: 'PUBLISHED',
        },
        select: { id: true, authorId: true },
      });
      if (!parentReply) {
        return res.status(404).json({ message: 'Parent reply not found in this thread.' });
      }
    }

    const now = new Date();
    const authorRole = access.isCohortOwner ? 'MENTOR' : access.isPlatformAdmin ? req.user.role : 'STUDENT';
    const reply = await prisma.cohortDiscussionReply.create({
      data: {
        mentorGroupId: group.id,
        threadId: thread.id,
        parentReplyId: parentReply ? parentReply.id : null,
        authorId: userId,
        authorRole,
        body,
        status: 'PUBLISHED',
        immutableContext: {
          cohortId: group.id,
          threadId: thread.id,
          actorId: userId,
          authorRole,
          createdAt: now.toISOString(),
        },
      },
      include: {
        author: { select: { id: true, name: true, avatarUrl: true } },
      },
    });

    await notifyCohortDiscussionReply({
      cohortId: group.id,
      replyActorId: userId,
      actorName: req.user.name,
      thread,
      reply,
      parentReply,
    }).catch((e) => console.warn('Discussion reply notification warning:', e?.message));

    return res.status(201).json({
      message: 'Reply posted.',
      reply: serializeReply(reply, group, access, thread),
    });
  } catch (error) {
    return res
      .status(error.statusCode || 500)
      .json({ error: error.code || undefined, message: error.message || 'Failed to post reply.' });
  }
};

/**
 * PUT /api/mentors/cohorts/:groupId/discussions/replies/:replyId
 */
const updateReply = async (req, res) => {
  try {
    const access = await resolveCohortDiscussionAccess(req, {
      auditAction: 'COHORT_DISCUSSION_ADMIN_UPDATE_REPLY',
    });
    const { group, isModerator, isMuted, userId } = access;
    const { replyId } = req.params;

    const existing = await prisma.cohortDiscussionReply.findFirst({
      where: { id: replyId, mentorGroupId: group.id },
      include: { thread: true },
    });

    if (!existing || existing.status !== 'PUBLISHED' || !existing.thread || existing.thread.status !== 'PUBLISHED') {
      return res.status(404).json({ message: 'Reply not found.' });
    }

    if (!isModerator && existing.authorId !== userId) {
      return res.status(403).json({ message: 'You can only edit your own replies.' });
    }

    if (!isModerator) {
      if (isMuted || existing.thread.isLocked || !existing.thread.repliesEnabled) {
        return res.status(403).json({ message: 'This reply cannot be edited right now.' });
      }
      if (
        Date.now() - new Date(existing.createdAt).getTime() >
        STUDENT_EDIT_WINDOW_MINUTES * 60 * 1000
      ) {
        return res.status(403).json({
          message: `Replies can only be edited within ${STUDENT_EDIT_WINDOW_MINUTES} minutes.`,
        });
      }
    }

    const parseResult = updateReplySchema.safeParse(req.body || {});
    if (!parseResult.success) {
      return res.status(400).json({
        message: 'Validation failed',
        errors: parseResult.error.flatten().fieldErrors,
      });
    }

    const updated = await prisma.cohortDiscussionReply.update({
      where: { id: existing.id },
      data: {
        body: parseResult.data.body,
        editedAt: new Date(),
      },
      include: {
        author: { select: { id: true, name: true, avatarUrl: true } },
      },
    });

    return res.json({
      message: 'Reply updated.',
      reply: serializeReply(updated, group, access, existing.thread),
    });
  } catch (error) {
    return res
      .status(error.statusCode || 500)
      .json({ error: error.code || undefined, message: error.message || 'Failed to update reply.' });
  }
};

/**
 * POST /api/mentors/cohorts/:groupId/discussions/replies/:replyId/moderate
 */
const moderateReply = async (req, res) => {
  try {
    const access = await resolveCohortDiscussionAccess(req, {
      requireModerator: true,
      auditAction: 'COHORT_DISCUSSION_ADMIN_MODERATE_REPLY',
    });
    const { group, userId } = access;
    const { replyId } = req.params;

    const parseResult = moderateReplySchema.safeParse(req.body || {});
    if (!parseResult.success) {
      return res.status(400).json({
        message: 'Validation failed',
        errors: parseResult.error.flatten().fieldErrors,
      });
    }

    const existing = await prisma.cohortDiscussionReply.findFirst({
      where: { id: replyId, mentorGroupId: group.id },
      include: { thread: true },
    });
    if (!existing || existing.status === 'DELETED') {
      return res.status(404).json({ message: 'Reply not found.' });
    }

    const { action, reason } = parseResult.data;
    const now = new Date();
    const data = {};
    if (action === 'HIDE') {
      data.status = 'HIDDEN';
      data.hiddenAt = now;
      data.hiddenById = userId;
      data.hiddenReason = reason || 'Hidden by moderator';
    } else if (action === 'RESTORE') {
      data.status = 'PUBLISHED';
      data.hiddenAt = null;
      data.hiddenById = null;
      data.hiddenReason = null;
    } else if (action === 'DELETE') {
      data.status = 'DELETED';
      data.deletedAt = now;
      data.deletedById = userId;
      data.deleteReason = reason || 'Deleted by moderator';
    }

    const updated = await prisma.cohortDiscussionReply.update({
      where: { id: existing.id },
      data,
      include: {
        author: { select: { id: true, name: true, avatarUrl: true } },
      },
    });

    await writeModerationRecord({
      mentorGroupId: group.id,
      actorId: userId,
      actorRole: req.user.role,
      actionType: `REPLY_${action}`,
      targetType: 'REPLY',
      targetId: existing.id,
      targetUserId: existing.authorId,
      reason: reason || null,
      isAdminOverride: access.isAdminOverride,
      ipAddress: req.ip || null,
    });

    return res.json({
      message: `Reply ${action.toLowerCase()}.`,
      reply: serializeReply(updated, group, access, existing.thread),
    });
  } catch (error) {
    return res
      .status(error.statusCode || 500)
      .json({ error: error.code || undefined, message: error.message || 'Failed to moderate reply.' });
  }
};

/**
 * DELETE /api/mentors/cohorts/:groupId/discussions/replies/:replyId
 */
const deleteOwnReply = async (req, res) => {
  try {
    const access = await resolveCohortDiscussionAccess(req, {
      auditAction: 'COHORT_DISCUSSION_ADMIN_DELETE_REPLY',
    });
    const { group, isModerator, userId } = access;
    const { replyId } = req.params;

    const existing = await prisma.cohortDiscussionReply.findFirst({
      where: { id: replyId, mentorGroupId: group.id },
    });
    if (!existing || existing.status === 'DELETED') {
      return res.status(404).json({ message: 'Reply not found.' });
    }

    if (!isModerator && existing.authorId !== userId) {
      return res.status(403).json({ message: 'You can only delete your own replies.' });
    }

    await prisma.cohortDiscussionReply.update({
      where: { id: existing.id },
      data: {
        status: 'DELETED',
        deletedAt: new Date(),
        deletedById: userId,
        deleteReason: isModerator && existing.authorId !== userId ? 'Deleted by moderator' : 'Deleted by author',
      },
    });

    if (isModerator && existing.authorId !== userId) {
      await writeModerationRecord({
        mentorGroupId: group.id,
        actorId: userId,
        actorRole: req.user.role,
        actionType: 'REPLY_DELETE',
        targetType: 'REPLY',
        targetId: existing.id,
        targetUserId: existing.authorId,
        reason: 'Deleted by moderator',
        isAdminOverride: access.isAdminOverride,
        ipAddress: req.ip || null,
      });
    }

    return res.json({ message: 'Reply deleted.' });
  } catch (error) {
    return res
      .status(error.statusCode || 500)
      .json({ error: error.code || undefined, message: error.message || 'Failed to delete reply.' });
  }
};

/**
 * POST /api/mentors/cohorts/:groupId/discussions/reports
 */
const createReport = async (req, res) => {
  try {
    const access = await resolveCohortDiscussionAccess(req);
    const { group, userId } = access;

    const parseResult = createReportSchema.safeParse(req.body || {});
    if (!parseResult.success) {
      return res.status(400).json({
        message: 'Validation failed',
        errors: parseResult.error.flatten().fieldErrors,
      });
    }

    const { targetType, targetId, reason, details } = parseResult.data;
    let threadId = null;
    let replyId = null;
    let authorId = null;

    if (targetType === 'THREAD') {
      const target = await prisma.cohortDiscussionThread.findFirst({
        where: { id: targetId, mentorGroupId: group.id, status: 'PUBLISHED' },
        select: { id: true, authorId: true },
      });
      if (!target) return res.status(404).json({ message: 'Reported thread not found.' });
      threadId = target.id;
      authorId = target.authorId;
    } else {
      const target = await prisma.cohortDiscussionReply.findFirst({
        where: { id: targetId, mentorGroupId: group.id, status: 'PUBLISHED' },
        select: { id: true, threadId: true, authorId: true },
      });
      if (!target) return res.status(404).json({ message: 'Reported reply not found.' });
      replyId = target.id;
      threadId = target.threadId;
      authorId = target.authorId;
    }

    if (authorId === userId) {
      return res.status(400).json({ message: 'You cannot report your own content.' });
    }

    const existingOpen = await prisma.cohortDiscussionReport.findFirst({
      where: {
        mentorGroupId: group.id,
        reporterId: userId,
        targetType,
        ...(targetType === 'THREAD' ? { threadId } : { replyId }),
        status: 'OPEN',
      },
      select: { id: true },
    });
    if (existingOpen) {
      return res.status(409).json({ message: 'You have already submitted an open report for this item.' });
    }

    const report = await prisma.cohortDiscussionReport.create({
      data: {
        mentorGroupId: group.id,
        reporterId: userId,
        targetType,
        threadId,
        replyId,
        reason,
        details: details || null,
        status: 'OPEN',
      },
    });

    if (userId !== group.mentorId && access.isStudent) {
      await notifyMentorDiscussionReport({
        cohortId: group.id,
        reporterId: userId,
        report,
      }).catch((e) => console.warn('Report notification warning:', e?.message));
    }

    return res.status(201).json({
      message: 'Content reported to your cohort mentor for review.',
      report: {
        id: report.id,
        targetType: report.targetType,
        reason: report.reason,
        status: report.status,
        createdAt: report.createdAt,
      },
    });
  } catch (error) {
    return res
      .status(error.statusCode || 500)
      .json({ error: error.code || undefined, message: error.message || 'Failed to submit report.' });
  }
};

/**
 * GET /api/mentors/cohorts/:groupId/discussions/reports
 * Strictly limited to authorized moderators (students receive 403).
 */
const listReports = async (req, res) => {
  try {
    const access = await resolveCohortDiscussionAccess(req, {
      requireModerator: true,
      auditAction: 'COHORT_DISCUSSION_ADMIN_VIEW_REPORTS',
    });
    const status = String(req.query.status || 'OPEN').toUpperCase();

    const reports = await prisma.cohortDiscussionReport.findMany({
      where: {
        mentorGroupId: access.group.id,
        ...(status === 'ALL' ? {} : { status }),
      },
      include: {
        reporter: { select: { id: true, name: true, avatarUrl: true } },
        resolvedBy: { select: { id: true, name: true } },
        thread: { select: { id: true, title: true, body: true, status: true, authorId: true } },
        reply: { select: { id: true, body: true, status: true, authorId: true, threadId: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });

    return res.json({ reports });
  } catch (error) {
    return res
      .status(error.statusCode || 500)
      .json({ error: error.code || undefined, message: error.message || 'Failed to load moderation reports.' });
  }
};

/**
 * PUT /api/mentors/cohorts/:groupId/discussions/reports/:reportId
 */
const resolveReport = async (req, res) => {
  try {
    const access = await resolveCohortDiscussionAccess(req, {
      requireModerator: true,
      auditAction: 'COHORT_DISCUSSION_ADMIN_RESOLVE_REPORT',
    });
    const { group, userId } = access;
    const { reportId } = req.params;

    const parseResult = resolveReportSchema.safeParse(req.body || {});
    if (!parseResult.success) {
      return res.status(400).json({
        message: 'Validation failed',
        errors: parseResult.error.flatten().fieldErrors,
      });
    }

    const report = await prisma.cohortDiscussionReport.findFirst({
      where: { id: reportId, mentorGroupId: group.id },
      include: {
        thread: { select: { id: true, authorId: true, title: true } },
        reply: { select: { id: true, authorId: true, threadId: true } },
      },
    });
    if (!report) {
      return res.status(404).json({ message: 'Report not found.' });
    }

    const { status, resolutionNote, muteDurationHours } = parseResult.data;
    const now = new Date();
    const targetAuthorId =
      report.targetType === 'REPLY' ? report.reply?.authorId : report.thread?.authorId;

    if (status === 'RESOLVED_HIDDEN' || status === 'RESOLVED_MUTED') {
      if (report.targetType === 'THREAD' && report.threadId) {
        await prisma.cohortDiscussionThread.update({
          where: { id: report.threadId },
          data: {
            status: 'HIDDEN',
            hiddenAt: now,
            hiddenById: userId,
            hiddenReason: resolutionNote || `Hidden from report (${report.reason})`,
          },
        });
      } else if (report.targetType === 'REPLY' && report.replyId) {
        await prisma.cohortDiscussionReply.update({
          where: { id: report.replyId },
          data: {
            status: 'HIDDEN',
            hiddenAt: now,
            hiddenById: userId,
            hiddenReason: resolutionNote || `Hidden from report (${report.reason})`,
          },
        });
      }
    }

    if (status === 'RESOLVED_MUTED' && targetAuthorId && targetAuthorId !== group.mentorId) {
      const expiresAt = muteDurationHours
        ? new Date(Date.now() + muteDurationHours * 60 * 60 * 1000)
        : null;
      await prisma.cohortDiscussionMute.upsert({
        where: {
          mentorGroupId_studentId: { mentorGroupId: group.id, studentId: targetAuthorId },
        },
        update: {
          isActive: true,
          mutedById: userId,
          reason: resolutionNote || `Muted from report (${report.reason})`,
          expiresAt,
          unmutedAt: null,
          unmutedById: null,
        },
        create: {
          mentorGroupId: group.id,
          studentId: targetAuthorId,
          mutedById: userId,
          reason: resolutionNote || `Muted from report (${report.reason})`,
          expiresAt,
          isActive: true,
        },
      });
    }

    const updated = await prisma.cohortDiscussionReport.update({
      where: { id: report.id },
      data: {
        status,
        resolvedById: userId,
        resolvedAt: now,
        resolutionNote: resolutionNote || null,
      },
    });

    await writeModerationRecord({
      mentorGroupId: group.id,
      actorId: userId,
      actorRole: req.user.role,
      actionType: `REPORT_${status}`,
      targetType: 'REPORT',
      targetId: report.id,
      targetUserId: targetAuthorId || null,
      reason: resolutionNote || report.reason,
      isAdminOverride: access.isAdminOverride,
      ipAddress: req.ip || null,
    });

    return res.json({ message: 'Report resolved.', report: updated });
  } catch (error) {
    return res
      .status(error.statusCode || 500)
      .json({ error: error.code || undefined, message: error.message || 'Failed to resolve report.' });
  }
};

/**
 * GET /api/mentors/cohorts/:groupId/discussions/mutes
 */
const listMutes = async (req, res) => {
  try {
    const access = await resolveCohortDiscussionAccess(req, {
      requireModerator: true,
      auditAction: 'COHORT_DISCUSSION_ADMIN_VIEW_MUTES',
    });
    const mutes = await prisma.cohortDiscussionMute.findMany({
      where: { mentorGroupId: access.group.id, isActive: true },
      include: {
        student: { select: { id: true, name: true, avatarUrl: true } },
        mutedBy: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    return res.json({ mutes });
  } catch (error) {
    return res
      .status(error.statusCode || 500)
      .json({ error: error.code || undefined, message: error.message || 'Failed to load mutes.' });
  }
};

/**
 * POST /api/mentors/cohorts/:groupId/discussions/mutes
 */
const muteStudent = async (req, res) => {
  try {
    const access = await resolveCohortDiscussionAccess(req, {
      requireModerator: true,
      auditAction: 'COHORT_DISCUSSION_ADMIN_MUTE_STUDENT',
    });
    const { group, userId } = access;

    const parseResult = createMuteSchema.safeParse(req.body || {});
    if (!parseResult.success) {
      return res.status(400).json({
        message: 'Validation failed',
        errors: parseResult.error.flatten().fieldErrors,
      });
    }

    const { studentId, reason, durationHours } = parseResult.data;
    if (studentId === group.mentorId) {
      return res.status(400).json({ message: 'Cannot mute the cohort mentor.' });
    }

    const membership = await prisma.mentorStudent.findFirst({
      where: { mentorGroupId: group.id, studentId, status: 'ACTIVE' },
      select: { id: true },
    });
    if (!membership) {
      return res.status(404).json({ message: 'Active student not found in this cohort.' });
    }

    const expiresAt = durationHours ? new Date(Date.now() + durationHours * 60 * 60 * 1000) : null;
    const mute = await prisma.cohortDiscussionMute.upsert({
      where: {
        mentorGroupId_studentId: { mentorGroupId: group.id, studentId },
      },
      update: {
        mutedById: userId,
        reason,
        expiresAt,
        isActive: true,
        unmutedAt: null,
        unmutedById: null,
      },
      create: {
        mentorGroupId: group.id,
        studentId,
        mutedById: userId,
        reason,
        expiresAt,
        isActive: true,
      },
      include: {
        student: { select: { id: true, name: true, avatarUrl: true } },
      },
    });

    await writeModerationRecord({
      mentorGroupId: group.id,
      actorId: userId,
      actorRole: req.user.role,
      actionType: 'STUDENT_MUTED',
      targetType: 'STUDENT',
      targetId: studentId,
      targetUserId: studentId,
      reason,
      metadata: { durationHours: durationHours || null, expiresAt },
      isAdminOverride: access.isAdminOverride,
      ipAddress: req.ip || null,
    });

    await notifyStudentDiscussionPostModerated({
      cohortId: group.id,
      actorId: userId,
      targetStudentId: studentId,
      cohortName: group.name,
      actionLabel: 'Muted in Discussion',
      message: `Your posting access in ${group.name} Discussion has been paused.${reason ? ` Reason: ${reason}` : ''}`,
      eventKey: `mute_${group.id}_${studentId}_${Date.now()}`,
    }).catch(() => {});

    return res.status(201).json({ message: 'Student muted from cohort discussion.', mute });
  } catch (error) {
    return res
      .status(error.statusCode || 500)
      .json({ error: error.code || undefined, message: error.message || 'Failed to mute student.' });
  }
};

/**
 * DELETE /api/mentors/cohorts/:groupId/discussions/mutes/:studentId
 */
const unmuteStudent = async (req, res) => {
  try {
    const access = await resolveCohortDiscussionAccess(req, {
      requireModerator: true,
      auditAction: 'COHORT_DISCUSSION_ADMIN_UNMUTE_STUDENT',
    });
    const { group, userId } = access;
    const { studentId } = req.params;

    const existing = await prisma.cohortDiscussionMute.findUnique({
      where: {
        mentorGroupId_studentId: { mentorGroupId: group.id, studentId },
      },
    });
    if (!existing || !existing.isActive) {
      return res.status(404).json({ message: 'Active mute not found for this student.' });
    }

    const updated = await prisma.cohortDiscussionMute.update({
      where: { id: existing.id },
      data: {
        isActive: false,
        unmutedAt: new Date(),
        unmutedById: userId,
      },
    });

    await writeModerationRecord({
      mentorGroupId: group.id,
      actorId: userId,
      actorRole: req.user.role,
      actionType: 'STUDENT_UNMUTED',
      targetType: 'STUDENT',
      targetId: studentId,
      targetUserId: studentId,
      isAdminOverride: access.isAdminOverride,
      ipAddress: req.ip || null,
    });

    return res.json({ message: 'Student unmuted.', mute: updated });
  } catch (error) {
    return res
      .status(error.statusCode || 500)
      .json({ error: error.code || undefined, message: error.message || 'Failed to unmute student.' });
  }
};

/**
 * GET /api/mentors/cohorts/:groupId/discussions/moderation-logs
 */
const listModerationLogs = async (req, res) => {
  try {
    const access = await resolveCohortDiscussionAccess(req, {
      requireModerator: true,
      auditAction: 'COHORT_DISCUSSION_ADMIN_VIEW_MOD_LOGS',
    });

    const logs = await prisma.cohortDiscussionModerationAction.findMany({
      where: { mentorGroupId: access.group.id },
      include: {
        actor: { select: { id: true, name: true, role: true } },
        targetUser: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });

    return res.json({ logs });
  } catch (error) {
    return res
      .status(error.statusCode || 500)
      .json({ error: error.code || undefined, message: error.message || 'Failed to load moderation history.' });
  }
};

module.exports = {
  discussionWriteLimiter,
  discussionReportLimiter,
  getDiscussionWorkspace,
  updateDiscussionSettings,
  getThreadDetail,
  createThread,
  updateThread,
  moderateThread,
  deleteOwnThread,
  createReply,
  updateReply,
  moderateReply,
  deleteOwnReply,
  createReport,
  listReports,
  resolveReport,
  listMutes,
  muteStudent,
  unmuteStudent,
  listModerationLogs,
};
