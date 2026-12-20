const prisma = require('../config/prisma');
const { logAudit } = require('../services/auditService');
const {
  getCommunityRuntimeSettings,
  saveCommunityRuntimeSettings,
  getEffectiveCommunityStatus,
  seedDefaultCommunityChannels,
} = require('../services/community/communityConfigService');
const {
  getCommunityViewerContext,
  assertCanModerate,
} = require('../services/community/communityAccessService');
const { serializePublicAuthor } = require('../services/community/communityIdentityService');
const {
  broadcastCommunityEvent,
  disconnectUserStreams,
} = require('../services/community/communityRealtimeService');
const {
  notifyModerationAction,
  notifyReporterResolution,
} = require('../services/community/communityNotificationService');
const {
  uuidParamSchema,
  moderationActionSchema,
  resolveReportSchema,
  memberModerationSchema,
  moderatorAssignmentSchema,
  createChannelSchema,
  updateChannelSchema,
  updateCommunitySettingsSchema,
  adminReportsQuerySchema,
  adminAuditQuerySchema,
  adminMembersQuerySchema,
} = require('../validation/communitySchemas');
const { COMMUNITY_AUTHOR_SELECT, sendError, parseOrThrow } = require('./communityController');

const getClientIp = (req) =>
  req.ip || req.headers?.['x-forwarded-for']?.split(',')[0]?.trim() || null;

const getModerationOverview = async (req, res) => {
  try {
    const viewer = await getCommunityViewerContext(req.user.id, { includeBlocks: false });
    assertCanModerate(viewer, { requireQueueVisibility: true });

    const [openReports, hiddenPosts, removedPosts, activeMutes, suspendedUsers, bannedUsers, totalPosts, activeChannels] =
      await Promise.all([
        prisma.communityReport.count({ where: { status: 'OPEN' } }),
        prisma.communityPost.count({ where: { status: 'HIDDEN' } }),
        prisma.communityPost.count({ where: { status: 'REMOVED' } }),
        prisma.communityMute.count({
          where: { isActive: true, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
        }),
        prisma.communityMembership.count({ where: { accessStatus: 'SUSPENDED' } }),
        prisma.communityMembership.count({ where: { accessStatus: 'BANNED' } }),
        prisma.communityPost.count({ where: { status: 'PUBLISHED' } }),
        prisma.communityChannel.count({ where: { isActive: true } }),
      ]);

    return res.json({
      stats: {
        openReports,
        hiddenPosts,
        removedPosts,
        activeMutes,
        suspendedUsers,
        bannedUsers,
        totalPosts,
        activeChannels,
      },
      viewer: {
        isSuperAdmin: viewer.isSuperAdmin,
        communityRole: viewer.communityRole,
        canViewModerationQueue: viewer.canViewModerationQueue,
      },
    });
  } catch (err) {
    return sendError(res, err, 'Failed to load moderation overview.');
  }
};

const listReports = async (req, res) => {
  try {
    const { status, category, limit } = parseOrThrow(adminReportsQuerySchema, req.query);
    const viewer = await getCommunityViewerContext(req.user.id, { includeBlocks: false });
    assertCanModerate(viewer, { requireQueueVisibility: true });

    const rows = await prisma.communityReport.findMany({
      where: {
        ...(status !== 'ALL' ? { status } : {}),
        ...(category !== 'ALL' ? { category } : {}),
      },
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
      take: limit,
      include: {
        reporter: { select: COMMUNITY_AUTHOR_SELECT },
        resolvedBy: { select: COMMUNITY_AUTHOR_SELECT },
        post: {
          include: {
            channel: { select: { slug: true, name: true } },
            author: { select: COMMUNITY_AUTHOR_SELECT },
          },
        },
        reply: {
          include: {
            post: { select: { id: true, title: true, channel: { select: { slug: true, name: true } } } },
            author: { select: COMMUNITY_AUTHOR_SELECT },
          },
        },
      },
    });

    const reports = rows.map((r) => ({
      id: r.id,
      targetType: r.targetType,
      category: r.category,
      details: r.details || '',
      status: r.status,
      resolutionAction: r.resolutionAction || null,
      resolutionNote: r.resolutionNote || null,
      resolvedAt: r.resolvedAt || null,
      createdAt: r.createdAt,
      reporter: serializePublicAuthor(r.reporter),
      resolvedBy: r.resolvedBy ? serializePublicAuthor(r.resolvedBy) : null,
      target:
        r.targetType === 'POST' && r.post
          ? {
              id: r.post.id,
              postId: r.post.id,
              channelSlug: r.post.channel?.slug || null,
              channelName: r.post.channel?.name || null,
              title: r.post.title,
              body: r.post.body,
              status: r.post.status,
              authorId: r.post.authorId,
              author: serializePublicAuthor(r.post.author),
            }
          : r.reply
            ? {
                id: r.reply.id,
                postId: r.reply.postId,
                channelSlug: r.reply.post?.channel?.slug || null,
                channelName: r.reply.post?.channel?.name || null,
                title: r.reply.post?.title || 'Reply',
                body: r.reply.body,
                status: r.reply.status,
                authorId: r.reply.authorId,
                author: serializePublicAuthor(r.reply.author),
              }
            : null,
    }));

    return res.json({ reports });
  } catch (err) {
    return sendError(res, err, 'Failed to load reports queue.');
  }
};

const moderatePost = async (req, res) => {
  try {
    const { id } = parseOrThrow(uuidParamSchema, req.params);
    const { action, reason, internalNote } = parseOrThrow(moderationActionSchema, req.body);
    const viewer = await getCommunityViewerContext(req.user.id, { includeBlocks: false });
    assertCanModerate(viewer, { requireQueueVisibility: true });

    const post = await prisma.communityPost.findUnique({
      where: { id },
      include: { channel: { select: { id: true, slug: true } } },
    });
    if (!post) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Post not found.' });
    }

    const now = new Date();
    const updateData = {};
    let actionType = `${action}_POST`;
    let countDelta = 0;

    if (action === 'HIDE') {
      updateData.status = 'HIDDEN';
      updateData.moderationLabel = 'Hidden by moderation';
      updateData.moderatedAt = now;
      updateData.moderatedById = viewer.userId;
      if (internalNote !== undefined) updateData.moderationNote = internalNote;
      if (post.status === 'PUBLISHED') countDelta = -1;
    } else if (action === 'REMOVE') {
      updateData.status = 'REMOVED';
      updateData.moderationLabel = 'Removed by moderation';
      updateData.moderatedAt = now;
      updateData.moderatedById = viewer.userId;
      if (internalNote !== undefined) updateData.moderationNote = internalNote;
      if (post.status === 'PUBLISHED') countDelta = -1;
    } else if (action === 'RESTORE') {
      updateData.status = 'PUBLISHED';
      updateData.moderationLabel = null;
      updateData.moderatedAt = now;
      updateData.moderatedById = viewer.userId;
      if (internalNote !== undefined) updateData.moderationNote = internalNote;
      if (post.status !== 'PUBLISHED' && post.status !== 'DELETED') countDelta = 1;
    } else if (action === 'LOCK') {
      updateData.isLocked = true;
    } else if (action === 'UNLOCK') {
      updateData.isLocked = false;
    } else if (action === 'PIN') {
      updateData.isPinned = true;
    } else if (action === 'UNPIN') {
      updateData.isPinned = false;
    }

    const { updated, modAction } = await prisma.$transaction(async (tx) => {
      const u = await tx.communityPost.update({
        where: { id: post.id },
        data: updateData,
      });

      if (countDelta !== 0) {
        await tx.communityChannel.update({
          where: { id: post.channelId },
          data: { postCount: countDelta > 0 ? { increment: 1 } : { decrement: 1 } },
        }).catch(() => {});
      }

      const ma = await tx.communityModerationAction.create({
        data: {
          actorId: viewer.userId,
          actorRole: viewer.isSuperAdmin ? 'SUPER_ADMIN' : 'MODERATOR',
          actionType,
          targetType: 'POST',
          targetId: post.id,
          targetUserId: post.authorId || null,
          reason: reason || null,
          internalNote: internalNote || null,
          metadata: { channelSlug: post.channel.slug, previousStatus: post.status },
        },
      });

      return { updated: u, modAction: ma };
    });

    await logAudit({
      adminId: viewer.userId,
      action: `COMMUNITY_${actionType}`,
      resource: 'CommunityPost',
      resourceId: post.id,
      oldValue: { status: post.status, isLocked: post.isLocked, isPinned: post.isPinned },
      newValue: { status: updated.status, isLocked: updated.isLocked, isPinned: updated.isPinned, reason },
      ipAddress: getClientIp(req),
    });

    broadcastCommunityEvent(
      'moderation_action',
      {
        targetType: 'POST',
        postId: post.id,
        channelSlug: post.channel.slug,
        status: updated.status,
        isLocked: updated.isLocked,
        isPinned: updated.isPinned,
        moderationLabel: updated.moderationLabel,
      },
      { channelSlug: post.channel.slug }
    );

    if (post.authorId && ['HIDE', 'REMOVE', 'RESTORE', 'LOCK'].includes(action)) {
      notifyModerationAction({
        targetUserId: post.authorId,
        actionType,
        reason,
        channelSlug: post.channel.slug,
        postId: post.id,
        actionId: modAction.id,
      }).catch(() => {});
    }

    return res.json({
      post: {
        id: updated.id,
        status: updated.status,
        isLocked: updated.isLocked,
        isPinned: updated.isPinned,
        moderationLabel: updated.moderationLabel,
      },
      message: `Post moderation action (${action}) completed.`,
    });
  } catch (err) {
    return sendError(res, err, 'Failed to moderate post.');
  }
};

const moderateReply = async (req, res) => {
  try {
    const { id } = parseOrThrow(uuidParamSchema, req.params);
    const { action, reason, internalNote } = parseOrThrow(moderationActionSchema, req.body);
    if (!['HIDE', 'REMOVE', 'RESTORE'].includes(action)) {
      return res.status(400).json({ error: 'INVALID_ACTION', message: 'Unsupported reply moderation action.' });
    }
    const viewer = await getCommunityViewerContext(req.user.id, { includeBlocks: false });
    assertCanModerate(viewer, { requireQueueVisibility: true });

    const reply = await prisma.communityReply.findUnique({
      where: { id },
      include: { post: { include: { channel: { select: { slug: true } } } } },
    });
    if (!reply) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Reply not found.' });
    }

    const now = new Date();
    const actionType = `${action}_REPLY`;
    const nextStatus = action === 'RESTORE' ? 'PUBLISHED' : action === 'HIDE' ? 'HIDDEN' : 'REMOVED';
    const nextLabel =
      action === 'RESTORE' ? null : action === 'HIDE' ? 'Hidden by moderation' : 'Removed by moderation';
    let replyDelta = 0;
    if (reply.status === 'PUBLISHED' && nextStatus !== 'PUBLISHED') replyDelta = -1;
    if (reply.status !== 'PUBLISHED' && nextStatus === 'PUBLISHED') replyDelta = 1;

    const { updated, modAction } = await prisma.$transaction(async (tx) => {
      const u = await tx.communityReply.update({
        where: { id: reply.id },
        data: {
          status: nextStatus,
          moderationLabel: nextLabel,
          moderatedAt: now,
          moderatedById: viewer.userId,
          ...(internalNote !== undefined ? { moderationNote: internalNote } : {}),
        },
      });
      if (replyDelta !== 0) {
        await tx.communityPost.update({
          where: { id: reply.postId },
          data: { replyCount: replyDelta > 0 ? { increment: 1 } : { decrement: 1 } },
        }).catch(() => {});
      }
      const ma = await tx.communityModerationAction.create({
        data: {
          actorId: viewer.userId,
          actorRole: viewer.isSuperAdmin ? 'SUPER_ADMIN' : 'MODERATOR',
          actionType,
          targetType: 'REPLY',
          targetId: reply.id,
          targetUserId: reply.authorId || null,
          reason: reason || null,
          internalNote: internalNote || null,
          metadata: { postId: reply.postId, channelSlug: reply.post?.channel?.slug, previousStatus: reply.status },
        },
      });
      return { updated: u, modAction: ma };
    });

    await logAudit({
      adminId: viewer.userId,
      action: `COMMUNITY_${actionType}`,
      resource: 'CommunityReply',
      resourceId: reply.id,
      oldValue: { status: reply.status },
      newValue: { status: updated.status, reason },
      ipAddress: getClientIp(req),
    });

    broadcastCommunityEvent(
      'moderation_action',
      {
        targetType: 'REPLY',
        postId: reply.postId,
        replyId: reply.id,
        channelSlug: reply.post?.channel?.slug,
        status: updated.status,
        moderationLabel: updated.moderationLabel,
      },
      { channelSlug: reply.post?.channel?.slug }
    );

    if (reply.authorId) {
      notifyModerationAction({
        targetUserId: reply.authorId,
        actionType,
        reason,
        channelSlug: reply.post?.channel?.slug,
        postId: reply.postId,
        actionId: modAction.id,
      }).catch(() => {});
    }

    return res.json({
      reply: { id: updated.id, status: updated.status, moderationLabel: updated.moderationLabel },
      message: `Reply moderation action (${action}) completed.`,
    });
  } catch (err) {
    return sendError(res, err, 'Failed to moderate reply.');
  }
};

const applyMemberModerationInternal = async ({
  viewer,
  targetUserId,
  action,
  reason,
  internalNote = null,
  durationHours = 24,
  suspendDays = 7,
  req,
}) => {
  const targetUser = await prisma.user.findUnique({
    where: { id: targetUserId },
    select: { id: true, role: true },
  });
  if (!targetUser) {
    const err = new Error('Member not found.');
    err.statusCode = 404;
    throw err;
  }
  if (targetUser.role === 'SUPER_ADMIN') {
    const err = new Error('Super Admin accounts cannot be restricted via Community moderation.');
    err.statusCode = 403;
    throw err;
  }
  if (targetUser.id === viewer.userId) {
    const err = new Error('You cannot moderate your own account.');
    err.statusCode = 400;
    throw err;
  }

  const now = new Date();
  let actionType = 'MUTE_MEMBER';

  const modAction = await prisma.$transaction(async (tx) => {
    if (action === 'MUTE') {
      actionType = 'MUTE_MEMBER';
      const expiresAt = durationHours ? new Date(now.getTime() + durationHours * 60 * 60 * 1000) : null;
      await tx.communityMute.updateMany({
        where: { userId: targetUserId, isActive: true },
        data: { isActive: false, unmutedAt: now, unmutedById: viewer.userId },
      });
      await tx.communityMute.create({
        data: {
          userId: targetUserId,
          mutedById: viewer.userId,
          reason,
          internalNote,
          expiresAt,
          isActive: true,
        },
      });
    } else if (action === 'UNMUTE') {
      actionType = 'UNMUTE_MEMBER';
      await tx.communityMute.updateMany({
        where: { userId: targetUserId, isActive: true },
        data: { isActive: false, unmutedAt: now, unmutedById: viewer.userId },
      });
    } else if (action === 'SUSPEND') {
      actionType = 'SUSPEND_MEMBER';
      const suspendedUntil = new Date(now.getTime() + (suspendDays || 7) * 24 * 60 * 60 * 1000);
      await tx.communityMembership.upsert({
        where: { userId: targetUserId },
        update: {
          accessStatus: 'SUSPENDED',
          suspendedUntil,
          statusReason: internalNote || reason,
          publicStatusMessage: reason,
        },
        create: {
          userId: targetUserId,
          accessStatus: 'SUSPENDED',
          suspendedUntil,
          statusReason: internalNote || reason,
          publicStatusMessage: reason,
        },
      });
    } else if (action === 'BAN') {
      actionType = 'BAN_MEMBER';
      await tx.communityMembership.upsert({
        where: { userId: targetUserId },
        update: {
          accessStatus: 'BANNED',
          suspendedUntil: null,
          communityRole: 'MEMBER',
          statusReason: internalNote || reason,
          publicStatusMessage: reason,
        },
        create: {
          userId: targetUserId,
          accessStatus: 'BANNED',
          communityRole: 'MEMBER',
          statusReason: internalNote || reason,
          publicStatusMessage: reason,
        },
      });
    } else if (action === 'RESTORE') {
      actionType = 'UNBAN_MEMBER';
      await tx.communityMembership.upsert({
        where: { userId: targetUserId },
        update: {
          accessStatus: 'ACTIVE',
          suspendedUntil: null,
          statusReason: null,
          publicStatusMessage: null,
        },
        create: {
          userId: targetUserId,
          accessStatus: 'ACTIVE',
        },
      });
      await tx.communityMute.updateMany({
        where: { userId: targetUserId, isActive: true },
        data: { isActive: false, unmutedAt: now, unmutedById: viewer.userId },
      });
    }

    return tx.communityModerationAction.create({
      data: {
        actorId: viewer.userId,
        actorRole: viewer.isSuperAdmin ? 'SUPER_ADMIN' : 'MODERATOR',
        actionType,
        targetType: 'USER',
        targetId: targetUserId,
        targetUserId,
        reason,
        internalNote,
        metadata: { action, durationHours, suspendDays },
      },
    });
  });

  if (action === 'SUSPEND' || action === 'BAN') {
    disconnectUserStreams(targetUserId, action === 'BAN' ? 'COMMUNITY_BANNED' : 'COMMUNITY_SUSPENDED');
  }

  await logAudit({
    adminId: viewer.userId,
    action: `COMMUNITY_${actionType}`,
    resource: 'User',
    resourceId: targetUserId,
    newValue: { action, reason, durationHours, suspendDays },
    ipAddress: getClientIp(req),
  });

  notifyModerationAction({
    targetUserId,
    actionType,
    reason,
    actionId: modAction.id,
  }).catch(() => {});

  return modAction;
};

const moderateMember = async (req, res) => {
  try {
    const { id: targetUserId } = parseOrThrow(uuidParamSchema, { id: req.params.userId });
    const parsed = parseOrThrow(memberModerationSchema, req.body);
    const viewer = await getCommunityViewerContext(req.user.id, { includeBlocks: false });
    assertCanModerate(viewer, { requireQueueVisibility: true });

    await applyMemberModerationInternal({
      viewer,
      targetUserId,
      ...parsed,
      req,
    });

    return res.json({ message: `Member moderation action (${parsed.action}) applied.` });
  } catch (err) {
    return sendError(res, err, 'Failed to apply member moderation.');
  }
};

const resolveReport = async (req, res) => {
  try {
    const { id } = parseOrThrow(uuidParamSchema, req.params);
    const parsed = parseOrThrow(resolveReportSchema, req.body);
    const viewer = await getCommunityViewerContext(req.user.id, { includeBlocks: false });
    assertCanModerate(viewer, { requireQueueVisibility: true });

    const report = await prisma.communityReport.findUnique({
      where: { id },
      include: {
        post: { include: { channel: { select: { id: true, slug: true } } } },
        reply: { include: { post: { include: { channel: { select: { slug: true } } } } } },
      },
    });
    if (!report) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Report not found.' });
    }
    if (report.status !== 'OPEN') {
      return res.status(409).json({ error: 'ALREADY_RESOLVED', message: 'This report has already been resolved.' });
    }

    const now = new Date();
    const targetAuthorId = report.targetType === 'POST' ? report.post?.authorId : report.reply?.authorId;
    const channelSlug =
      report.targetType === 'POST' ? report.post?.channel?.slug : report.reply?.post?.channel?.slug;
    const postId = report.targetType === 'POST' ? report.postId : report.reply?.postId;

    // Apply requested content or member enforcement
    if (parsed.decision === 'HIDE_CONTENT' || parsed.decision === 'REMOVE_CONTENT') {
      const nextStatus = parsed.decision === 'HIDE_CONTENT' ? 'HIDDEN' : 'REMOVED';
      const nextLabel = parsed.decision === 'HIDE_CONTENT' ? 'Hidden by moderation' : 'Removed by moderation';
      await prisma.$transaction(async (tx) => {
        if (report.targetType === 'POST' && report.post) {
          await tx.communityPost.update({
            where: { id: report.post.id },
            data: {
              status: nextStatus,
              moderationLabel: nextLabel,
              moderatedAt: now,
              moderatedById: viewer.userId,
              moderationNote: parsed.internalNote || null,
            },
          });
          if (report.post.status === 'PUBLISHED') {
            await tx.communityChannel.update({
              where: { id: report.post.channelId },
              data: { postCount: { decrement: 1 } },
            }).catch(() => {});
          }
        } else if (report.targetType === 'REPLY' && report.reply) {
          await tx.communityReply.update({
            where: { id: report.reply.id },
            data: {
              status: nextStatus,
              moderationLabel: nextLabel,
              moderatedAt: now,
              moderatedById: viewer.userId,
              moderationNote: parsed.internalNote || null,
            },
          });
          if (report.reply.status === 'PUBLISHED') {
            await tx.communityPost.update({
              where: { id: report.reply.postId },
              data: { replyCount: { decrement: 1 } },
            }).catch(() => {});
          }
        }

        await tx.communityReport.update({
          where: { id: report.id },
          data: {
            status: 'ACTIONED',
            resolvedById: viewer.userId,
            resolvedAt: now,
            resolutionAction: parsed.decision,
            resolutionNote: parsed.internalNote || parsed.reason || null,
          },
        });

        await tx.communityModerationAction.create({
          data: {
            actorId: viewer.userId,
            actorRole: viewer.isSuperAdmin ? 'SUPER_ADMIN' : 'MODERATOR',
            actionType: `${parsed.decision === 'HIDE_CONTENT' ? 'HIDE' : 'REMOVE'}_${report.targetType}`,
            targetType: report.targetType,
            targetId: report.targetType === 'POST' ? report.postId : report.replyId,
            targetUserId: targetAuthorId || null,
            reason: parsed.reason || null,
            internalNote: parsed.internalNote || null,
            metadata: { reportId: report.id },
          },
        });
      });

      broadcastCommunityEvent(
        'moderation_action',
        {
          targetType: report.targetType,
          postId,
          replyId: report.replyId || null,
          channelSlug,
          status: nextStatus,
          moderationLabel: nextLabel,
        },
        { channelSlug }
      );
      if (targetAuthorId) {
        notifyModerationAction({
          targetUserId: targetAuthorId,
          actionType: `${parsed.decision === 'HIDE_CONTENT' ? 'HIDE' : 'REMOVE'}_${report.targetType}`,
          reason: parsed.reason,
          channelSlug,
          postId,
          actionId: report.id,
        }).catch(() => {});
      }
    } else if (['MUTE_MEMBER', 'SUSPEND_MEMBER', 'BAN_MEMBER'].includes(parsed.decision)) {
      if (!targetAuthorId) {
        return res.status(400).json({ error: 'NO_AUTHOR', message: 'Cannot apply member action: author no longer exists.' });
      }
      const mappedAction =
        parsed.decision === 'MUTE_MEMBER' ? 'MUTE' : parsed.decision === 'SUSPEND_MEMBER' ? 'SUSPEND' : 'BAN';
      await applyMemberModerationInternal({
        viewer,
        targetUserId: targetAuthorId,
        action: mappedAction,
        reason: parsed.reason || 'Action taken following a Community Guidelines report.',
        internalNote: parsed.internalNote,
        durationHours: parsed.muteDurationHours || 24,
        suspendDays: parsed.suspendDays || 7,
        req,
      });
      await prisma.communityReport.update({
        where: { id: report.id },
        data: {
          status: 'ACTIONED',
          resolvedById: viewer.userId,
          resolvedAt: now,
          resolutionAction: parsed.decision,
          resolutionNote: parsed.internalNote || parsed.reason || null,
        },
      });
    } else {
      await prisma.$transaction(async (tx) => {
        await tx.communityReport.update({
          where: { id: report.id },
          data: {
            status: 'DISMISSED',
            resolvedById: viewer.userId,
            resolvedAt: now,
            resolutionAction: 'DISMISS',
            resolutionNote: parsed.internalNote || parsed.reason || null,
          },
        });
        await tx.communityModerationAction.create({
          data: {
            actorId: viewer.userId,
            actorRole: viewer.isSuperAdmin ? 'SUPER_ADMIN' : 'MODERATOR',
            actionType: 'DISMISS_REPORT',
            targetType: 'REPORT',
            targetId: report.id,
            targetUserId: targetAuthorId || null,
            reason: parsed.reason || null,
            internalNote: parsed.internalNote || null,
          },
        });
      });
    }

    await logAudit({
      adminId: viewer.userId,
      action: 'COMMUNITY_RESOLVE_REPORT',
      resource: 'CommunityReport',
      resourceId: report.id,
      newValue: { decision: parsed.decision, reason: parsed.reason },
      ipAddress: getClientIp(req),
    });

    if (parsed.notifyReporter && report.reporterId) {
      notifyReporterResolution({
        reportId: report.id,
        reporterId: report.reporterId,
        decision: parsed.decision,
      }).catch(() => {});
    }

    return res.json({ message: 'Report resolved.' });
  } catch (err) {
    return sendError(res, err, 'Failed to resolve report.');
  }
};

const listMembers = async (req, res) => {
  try {
    const { q, role, status, limit } = parseOrThrow(adminMembersQuerySchema, req.query);
    const viewer = await getCommunityViewerContext(req.user.id, { includeBlocks: false });
    assertCanModerate(viewer, { requireQueueVisibility: true });

    const where = {
      isDisabled: false,
      ...(q
        ? {
            OR: [
              { communityProfile: { usernameNormalized: { contains: q.toLowerCase() } } },
              ...(viewer.isSuperAdmin ? [{ name: { contains: q, mode: 'insensitive' } }, { email: { contains: q, mode: 'insensitive' } }] : []),
            ],
          }
        : {}),
      ...(role !== 'ALL'
        ? role === 'MODERATOR'
          ? { communityMembership: { communityRole: 'MODERATOR' } }
          : { OR: [{ communityMembership: null }, { communityMembership: { communityRole: 'MEMBER' } }] }
        : {}),
      ...(status === 'SUSPENDED' || status === 'BANNED'
        ? { communityMembership: { accessStatus: status } }
        : status === 'MUTED'
          ? {
              communityMutesReceived: {
                some: { isActive: true, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
              },
            }
          : {}),
    };

    const users = await prisma.user.findMany({
      where,
      take: limit,
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        name: true,
        ...(viewer.isSuperAdmin ? { email: true, role: true } : {}),
        avatarUrl: true,
        subscriptionPlan: true,
        subscriptionStatus: true,
        createdAt: true,
        communityProfile: {
          select: { username: true, displayPreference: true, createdAt: true },
        },
        communityMembership: {
          select: { communityRole: true, accessStatus: true, suspendedUntil: true, publicStatusMessage: true },
        },
        communityMutesReceived: {
          where: { isActive: true, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
          take: 1,
          select: { id: true, expiresAt: true, reason: true },
        },
      },
    });

    const members = users.map((u) => {
      const safe = serializePublicAuthor(u);
      const activeMute = u.communityMutesReceived?.[0] || null;
      return {
        userId: u.id,
        username: u.communityProfile?.username || null,
        displayName: safe.displayName,
        avatarUrl: u.avatarUrl || null,
        communityRole: u.communityMembership?.communityRole || 'MEMBER',
        accessStatus: u.communityMembership?.accessStatus || 'ACTIVE',
        suspendedUntil: u.communityMembership?.suspendedUntil || null,
        isMuted: Boolean(activeMute),
        muteExpiresAt: activeMute?.expiresAt || null,
        joinedAt: u.communityProfile?.createdAt || u.createdAt,
        ...(viewer.isSuperAdmin ? { email: u.email, platformRole: u.role } : {}),
      };
    });

    return res.json({ members });
  } catch (err) {
    return sendError(res, err, 'Failed to load Community members.');
  }
};

const listModerationAudit = async (req, res) => {
  try {
    const { actionType, limit } = parseOrThrow(adminAuditQuerySchema, req.query);
    const viewer = await getCommunityViewerContext(req.user.id, { includeBlocks: false });
    assertCanModerate(viewer, { requireQueueVisibility: true });

    const rows = await prisma.communityModerationAction.findMany({
      where: {
        ...(actionType ? { actionType } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: limit,
      include: {
        actor: { select: COMMUNITY_AUTHOR_SELECT },
        targetUser: { select: COMMUNITY_AUTHOR_SELECT },
      },
    });

    return res.json({
      actions: rows.map((a) => ({
        id: a.id,
        actorId: a.actorId,
        actorRole: a.actorRole,
        actor: serializePublicAuthor(a.actor),
        actionType: a.actionType,
        targetType: a.targetType,
        targetId: a.targetId,
        targetUserId: a.targetUserId,
        targetUser: a.targetUser ? serializePublicAuthor(a.targetUser) : null,
        reason: a.reason || null,
        internalNote: a.internalNote || null,
        metadata: a.metadata || null,
        createdAt: a.createdAt,
      })),
    });
  } catch (err) {
    return sendError(res, err, 'Failed to load Community moderation audit logs.');
  }
};

// ============================================================
// SUPER ADMIN-ONLY CONFIGURATION, CHANNELS & MODERATORS
// ============================================================

const getAdminCommunitySettings = async (req, res) => {
  try {
    const viewer = await getCommunityViewerContext(req.user.id, { includeBlocks: false });
    assertCanModerate(viewer, { requireSuperAdmin: true });
    const status = await getEffectiveCommunityStatus(req.user);
    return res.json(status);
  } catch (err) {
    return sendError(res, err, 'Failed to load Community settings.');
  }
};

const updateAdminCommunitySettings = async (req, res) => {
  try {
    const parsed = parseOrThrow(updateCommunitySettingsSchema, req.body);
    const viewer = await getCommunityViewerContext(req.user.id, { includeBlocks: false });
    assertCanModerate(viewer, { requireSuperAdmin: true });

    const previous = await getCommunityRuntimeSettings({ forceRefresh: true });
    const next = await saveCommunityRuntimeSettings(parsed, viewer.userId);

    await prisma.communityModerationAction.create({
      data: {
        actorId: viewer.userId,
        actorRole: 'SUPER_ADMIN',
        actionType: 'UPDATE_SETTINGS',
        targetType: 'SETTINGS',
        targetId: 'COMMUNITY_SETTINGS',
        metadata: { previous, next },
      },
    });

    await logAudit({
      adminId: viewer.userId,
      action: 'COMMUNITY_UPDATE_SETTINGS',
      resource: 'SystemConfig',
      resourceId: 'COMMUNITY_SETTINGS',
      oldValue: previous,
      newValue: next,
      ipAddress: getClientIp(req),
    });

    const status = await getEffectiveCommunityStatus(req.user);
    return res.json({ ...status, message: 'Community settings saved.' });
  } catch (err) {
    return sendError(res, err, 'Failed to update Community settings.');
  }
};

const listAdminChannels = async (req, res) => {
  try {
    const viewer = await getCommunityViewerContext(req.user.id, { includeBlocks: false });
    assertCanModerate(viewer, { requireSuperAdmin: true });

    const channels = await prisma.communityChannel.findMany({
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
    return res.json({ channels });
  } catch (err) {
    return sendError(res, err, 'Failed to load channels.');
  }
};

const createAdminChannel = async (req, res) => {
  try {
    const parsed = parseOrThrow(createChannelSchema, req.body);
    const viewer = await getCommunityViewerContext(req.user.id, { includeBlocks: false });
    assertCanModerate(viewer, { requireSuperAdmin: true });

    const existing = await prisma.communityChannel.findUnique({ where: { slug: parsed.slug } });
    if (existing) {
      return res.status(409).json({ error: 'DUPLICATE_SLUG', message: 'A channel with that slug already exists.' });
    }

    const channel = await prisma.communityChannel.create({
      data: parsed,
    });

    await prisma.communityModerationAction.create({
      data: {
        actorId: viewer.userId,
        actorRole: 'SUPER_ADMIN',
        actionType: 'CREATE_CHANNEL',
        targetType: 'CHANNEL',
        targetId: channel.id,
        metadata: { slug: channel.slug, name: channel.name },
      },
    });
    await logAudit({
      adminId: viewer.userId,
      action: 'COMMUNITY_CREATE_CHANNEL',
      resource: 'CommunityChannel',
      resourceId: channel.id,
      newValue: channel,
      ipAddress: getClientIp(req),
    });

    broadcastCommunityEvent('channel_updated', { channel });
    return res.status(201).json({ channel, message: 'Channel created.' });
  } catch (err) {
    return sendError(res, err, 'Failed to create channel.');
  }
};

const updateAdminChannel = async (req, res) => {
  try {
    const { id } = parseOrThrow(uuidParamSchema, req.params);
    const parsed = parseOrThrow(updateChannelSchema, req.body);
    const viewer = await getCommunityViewerContext(req.user.id, { includeBlocks: false });
    assertCanModerate(viewer, { requireSuperAdmin: true });

    const existing = await prisma.communityChannel.findUnique({ where: { id } });
    if (!existing) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Channel not found.' });
    }

    const channel = await prisma.communityChannel.update({
      where: { id },
      data: parsed,
    });

    await prisma.communityModerationAction.create({
      data: {
        actorId: viewer.userId,
        actorRole: 'SUPER_ADMIN',
        actionType: 'UPDATE_CHANNEL',
        targetType: 'CHANNEL',
        targetId: channel.id,
        metadata: { changes: parsed },
      },
    });
    await logAudit({
      adminId: viewer.userId,
      action: 'COMMUNITY_UPDATE_CHANNEL',
      resource: 'CommunityChannel',
      resourceId: channel.id,
      oldValue: existing,
      newValue: channel,
      ipAddress: getClientIp(req),
    });

    broadcastCommunityEvent('channel_updated', { channel });
    return res.json({ channel, message: 'Channel updated.' });
  } catch (err) {
    return sendError(res, err, 'Failed to update channel.');
  }
};

const seedAdminChannels = async (req, res) => {
  try {
    const viewer = await getCommunityViewerContext(req.user.id, { includeBlocks: false });
    assertCanModerate(viewer, { requireSuperAdmin: true });
    const result = await seedDefaultCommunityChannels();
    return res.json({ ...result, message: 'Default channels verified.' });
  } catch (err) {
    return sendError(res, err, 'Failed to seed default channels.');
  }
};

const listModerators = async (req, res) => {
  try {
    const viewer = await getCommunityViewerContext(req.user.id, { includeBlocks: false });
    assertCanModerate(viewer, { requireSuperAdmin: true });

    const mods = await prisma.communityMembership.findMany({
      where: { communityRole: 'MODERATOR' },
      include: {
        user: {
          select: {
            id: true,
            name: true,
            email: true,
            role: true,
            avatarUrl: true,
            communityProfile: { select: { username: true } },
          },
        },
      },
      orderBy: { assignedAt: 'desc' },
    });

    return res.json({
      moderators: mods.map((m) => ({
        userId: m.userId,
        username: m.user?.communityProfile?.username || null,
        name: m.user?.name || 'Member',
        email: m.user?.email || null,
        platformRole: m.user?.role || 'TRADER',
        communityRole: m.communityRole,
        assignedAt: m.assignedAt,
      })),
    });
  } catch (err) {
    return sendError(res, err, 'Failed to load moderators.');
  }
};

const assignModeratorRole = async (req, res) => {
  try {
    const parsed = parseOrThrow(moderatorAssignmentSchema, req.body);
    const viewer = await getCommunityViewerContext(req.user.id, { includeBlocks: false });
    assertCanModerate(viewer, { requireSuperAdmin: true });

    const target = await prisma.user.findUnique({
      where: { id: parsed.userId },
      select: { id: true, role: true, isDisabled: true },
    });
    if (!target || target.isDisabled) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'User not found.' });
    }

    const now = new Date();
    // Explicitly updates ONLY CommunityMembership.communityRole — NEVER mutates User.role!
    const membership = await prisma.communityMembership.upsert({
      where: { userId: target.id },
      update: {
        communityRole: parsed.communityRole,
        assignedById: viewer.userId,
        assignedAt: now,
      },
      create: {
        userId: target.id,
        communityRole: parsed.communityRole,
        assignedById: viewer.userId,
        assignedAt: now,
      },
    });

    const actionType = parsed.communityRole === 'MODERATOR' ? 'ASSIGN_MODERATOR' : 'REVOKE_MODERATOR';
    await prisma.communityModerationAction.create({
      data: {
        actorId: viewer.userId,
        actorRole: 'SUPER_ADMIN',
        actionType,
        targetType: 'USER',
        targetId: target.id,
        targetUserId: target.id,
        reason: parsed.reason || null,
        metadata: { communityRole: parsed.communityRole, platformRoleUnchanged: target.role },
      },
    });

    await logAudit({
      adminId: viewer.userId,
      action: `COMMUNITY_${actionType}`,
      resource: 'CommunityMembership',
      resourceId: membership.id,
      newValue: { userId: target.id, communityRole: parsed.communityRole },
      ipAddress: getClientIp(req),
    });

    return res.json({
      membership: { userId: target.id, communityRole: membership.communityRole, assignedAt: membership.assignedAt },
      message:
        parsed.communityRole === 'MODERATOR'
          ? 'Community Moderator permission granted (platform role unchanged).'
          : 'Community Moderator permission revoked.',
    });
  } catch (err) {
    return sendError(res, err, 'Failed to update moderator assignment.');
  }
};

module.exports = {
  getModerationOverview,
  listReports,
  moderatePost,
  moderateReply,
  moderateMember,
  resolveReport,
  listMembers,
  listModerationAudit,
  getAdminCommunitySettings,
  updateAdminCommunitySettings,
  listAdminChannels,
  createAdminChannel,
  updateAdminChannel,
  seedAdminChannels,
  listModerators,
  assignModeratorRole,
};
