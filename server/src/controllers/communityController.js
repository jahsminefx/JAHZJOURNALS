const rateLimit = require('express-rate-limit');
const { ipKeyGenerator } = rateLimit;
const prisma = require('../config/prisma');
const {
  getEffectiveCommunityStatus,
  isCommunityEnabledForUser,
} = require('../services/community/communityConfigService');
const {
  ACTIVE_MENTOR_SELECT,
  serializePublicAuthor,
  serializePublicProfile,
  getUsernameChangeEligibility,
  checkUsernameAvailability,
  upsertCommunityProfile,
  resolveMentionedUserIds,
} = require('../services/community/communityIdentityService');
const {
  getMutualBlockSets,
  getCommunityViewerContext,
  assertCanBrowse,
  assertCanInteract,
} = require('../services/community/communityAccessService');
const {
  refreshBlocksForUser,
  broadcastCommunityEvent,
  handleCommunityStream,
} = require('../services/community/communityRealtimeService');
const {
  notifyPostReply,
  notifyMentions,
  notifyFollowedDiscussionReply,
} = require('../services/community/communityNotificationService');
const {
  listReflectionCandidates,
  buildSafeReflectionCard,
} = require('../services/community/communityReflectionService');
const { NOTIFICATION_CATEGORIES } = require('../services/notificationPreferenceService');
const {
  GUIDELINES_VERSION,
  COMMUNITY_REACTION_EMOJIS,
  COMMUNITY_DISCUSSION_TYPES,
  computeContentHash,
  extractMentions,
  uuidParamSchema,
  channelSlugParamSchema,
  usernameParamSchema,
  updateProfileSchema,
  acceptGuidelinesSchema,
  createPostSchema,
  updatePostSchema,
  lockPostSchema,
  toggleFollowSchema,
  toggleSaveSchema,
  createReplySchema,
  updateReplySchema,
  reactionSchema,
  createReportSchema,
  muteChannelSchema,
  blockUserSchema,
  postsQuerySchema,
  feedQuerySchema,
  repliesQuerySchema,
  searchQuerySchema,
  mentionSuggestQuerySchema,
  communityNotificationPrefsSchema,
  reflectionInputSchema,
} = require('../validation/communitySchemas');

const COMMUNITY_AUTHOR_SELECT = {
  id: true,
  name: true,
  avatarUrl: true,
  role: true,
  subscriptionPlan: true,
  subscriptionStatus: true,
  isDisabled: true,
  communityProfile: {
    select: {
      username: true,
      displayPreference: true,
    },
  },
  communityMembership: {
    select: {
      communityRole: true,
    },
  },
};

const isProd = () => process.env.NODE_ENV === 'production';

// Rate limiters dedicated to Community endpoints
const buildLimiter = ({ prefix, windowMs, prodMax, devMax = 5000, message }) =>
  rateLimit({
    windowMs,
    max: () => (isProd() ? prodMax : devMax),
    keyGenerator: (req) =>
      req.user?.id ? `${prefix}_${req.user.id}` : `${prefix}_${ipKeyGenerator(req.ip || '')}`,
    message: { message },
    standardHeaders: true,
    legacyHeaders: false,
  });

const communityPostLimiter = buildLimiter({
  prefix: 'comm_post',
  windowMs: 10 * 60 * 1000,
  prodMax: 15,
  message: 'You are creating posts too quickly. Please wait a few minutes.',
});

const communityReplyLimiter = buildLimiter({
  prefix: 'comm_reply',
  windowMs: 5 * 60 * 1000,
  prodMax: 30,
  message: 'You are replying too quickly. Please pause briefly.',
});

const communityReactionLimiter = buildLimiter({
  prefix: 'comm_react',
  windowMs: 60 * 1000,
  prodMax: 60,
  message: 'Too many reactions right now. Please slow down.',
});

const communityReportLimiter = buildLimiter({
  prefix: 'comm_report',
  windowMs: 15 * 60 * 1000,
  prodMax: 10,
  message: 'Report submission limit reached. Please try again later.',
});

const communityUsernameLimiter = buildLimiter({
  prefix: 'comm_username',
  windowMs: 15 * 60 * 1000,
  prodMax: 25,
  message: 'Too many username requests. Please wait before trying again.',
});

const communitySearchLimiter = buildLimiter({
  prefix: 'comm_search',
  windowMs: 60 * 1000,
  prodMax: 30,
  message: 'Search rate limit reached. Please pause briefly.',
});

const communityStreamLimiter = buildLimiter({
  prefix: 'comm_stream',
  windowMs: 60 * 1000,
  prodMax: 20,
  message: 'Too many live stream connection attempts. Please retry shortly.',
});

// Cursor encoding/decoding (deterministic: ISO timestamp + UUID)
const encodeCursor = (createdAt, id) => {
  if (!createdAt || !id) return null;
  const iso = new Date(createdAt).toISOString();
  return Buffer.from(`${iso}|${id}`, 'utf8').toString('base64url');
};

const decodeCursor = (raw) => {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const decoded = Buffer.from(raw, 'base64url').toString('utf8');
    const [iso, id] = decoded.split('|');
    if (!iso || !id) return null;
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return null;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return null;
    return { createdAt: date, id };
  } catch {
    return null;
  }
};

const sendError = (res, err, fallbackMessage = 'Something went wrong. Please try again.') => {
  if (err?.name === 'ZodError' || Array.isArray(err?.issues)) {
    const first = err.issues?.[0]?.message || 'Invalid request data.';
    return res.status(400).json({
      error: 'VALIDATION_ERROR',
      message: first,
    });
  }
  const status = Number.isInteger(err?.statusCode) && err.statusCode >= 400 && err.statusCode < 500
    ? err.statusCode
    : 500;
  if (status >= 500) {
    console.error('[Community Error]', err?.message || err);
    return res.status(500).json({ error: 'SERVER_ERROR', message: fallbackMessage });
  }
  return res.status(status).json({
    error: err?.code || 'REQUEST_ERROR',
    message: err?.message || fallbackMessage,
    ...(err?.nextAllowedAt ? { nextAllowedAt: err.nextAllowedAt } : {}),
  });
};

const parseOrThrow = (schema, data) => {
  const result = schema.safeParse(data);
  if (!result.success) {
    const err = new Error(result.error.issues?.[0]?.message || 'Invalid input.');
    err.statusCode = 400;
    err.code = 'VALIDATION_ERROR';
    throw err;
  }
  return result.data;
};

const serializePostDto = (post, viewer, reactionSummary = {}, myReactions = [], extras = {}) => {
  const isModerated = post.status === 'REMOVED' || post.status === 'HIDDEN';
  const isDeleted = post.status === 'DELETED';
  const isPending = post.status === 'PENDING_REVIEW';
  const isRejected = post.status === 'REJECTED';
  const isOwn = Boolean(post.authorId && post.authorId === viewer.userId);
  const showBody =
    post.status === 'PUBLISHED' ||
    ((isPending || isRejected) && (isOwn || viewer.isModerator)) ||
    (isModerated && viewer.isModerator);
  const editWindowMs = (viewer.runtimeSettings?.editWindowMinutes || 15) * 60 * 1000;
  const withinEditWindow = Date.now() - new Date(post.createdAt).getTime() <= editWindowMs;
  const isLocked = Boolean(post.isLocked || post.lockedByAuthor || post.lockedByModerator);

  return {
    id: post.id,
    channelId: post.channelId,
    channelSlug: post.channel?.slug || null,
    channelName: post.channel?.name || null,
    channelIsArchived: Boolean(post.channel && post.channel.isActive === false),
    discussionType: post.discussionType || 'QUESTION',
    structuredData: showBody && post.structuredData ? post.structuredData : null,
    reflectionCard: showBody && post.reflectionCard ? post.reflectionCard : null,
    isOfficial: Boolean(post.isOfficial),
    title: isDeleted
      ? 'Deleted post'
      : isModerated && !viewer.isModerator
        ? 'Post unavailable'
        : (isPending || isRejected) && !isOwn && !viewer.isModerator
          ? 'Post unavailable'
          : post.title,
    body: showBody
      ? post.body
      : isDeleted
        ? 'This post was deleted by its author.'
        : isRejected
          ? 'This discussion was not approved during review.'
          : post.moderationLabel || 'Removed by moderation.',
    status: post.status,
    isPinned: Boolean(post.isPinned),
    isLocked,
    lockedByAuthor: Boolean(post.lockedByAuthor),
    lockedByModerator: Boolean(post.lockedByModerator),
    replyCount: post.replyCount ?? 0,
    reactionCount: post.reactionCount ?? 0,
    helpfulCount: post.helpfulCount ?? 0,
    followCount: post.followCount ?? 0,
    isFollowing: Boolean(extras.isFollowing),
    isSaved: Boolean(extras.isSaved),
    reactions: reactionSummary,
    myReactions,
    author: isDeleted ? { displayName: 'Member', username: null, avatarUrl: null, badge: null, badges: [], isDeleted: true } : serializePublicAuthor(post.author),
    isOwn,
    canEdit: ['PUBLISHED', 'PENDING_REVIEW'].includes(post.status) && isOwn && !viewer.isMuted && !isLocked && withinEditWindow,
    canDelete: ['PUBLISHED', 'PENDING_REVIEW', 'REJECTED'].includes(post.status) && isOwn && !viewer.isMuted,
    canLock: post.status === 'PUBLISHED' && isOwn && !viewer.isMuted && !post.lockedByModerator,
    editedAt: post.editedAt || null,
    reviewSubmittedAt: post.reviewSubmittedAt || null,
    reviewReason: isOwn || viewer.isModerator ? post.reviewReason || null : null,
    moderationLabel: isModerated
      ? post.moderationLabel || 'Removed by moderation.'
      : isPending
        ? 'Pending review'
        : isRejected
          ? 'Not approved'
          : null,
    createdAt: post.createdAt,
    updatedAt: post.updatedAt,
    ...(viewer.isModerator && viewer.canViewModerationQueue && post.moderationNote
      ? { moderationNote: post.moderationNote }
      : {}),
  };
};

const serializeReplyDto = (reply, viewer, post, reactionSummary = {}, myReactions = []) => {
  const isModerated = reply.status === 'REMOVED' || reply.status === 'HIDDEN';
  const isDeleted = reply.status === 'DELETED';
  const isPending = reply.status === 'PENDING_REVIEW';
  const isRejected = reply.status === 'REJECTED';
  const isOwn = Boolean(reply.authorId && reply.authorId === viewer.userId);
  const showBody =
    reply.status === 'PUBLISHED' ||
    ((isPending || isRejected) && (isOwn || viewer.isModerator)) ||
    (isModerated && viewer.isModerator);
  const editWindowMs = (viewer.runtimeSettings?.editWindowMinutes || 15) * 60 * 1000;
  const withinEditWindow = Date.now() - new Date(reply.createdAt).getTime() <= editWindowMs;
  const postLocked = Boolean(post?.isLocked || post?.lockedByAuthor || post?.lockedByModerator);

  return {
    id: reply.id,
    postId: reply.postId,
    channelId: reply.channelId,
    parentReplyId: reply.parentReplyId || null,
    body: showBody
      ? reply.body
      : isDeleted
        ? 'This reply was deleted by its author.'
        : isRejected
          ? 'This reply was not approved during review.'
          : reply.moderationLabel || 'Removed by moderation.',
    status: reply.status,
    reactionCount: reply.reactionCount ?? 0,
    reactions: reactionSummary,
    myReactions,
    author: isDeleted ? { displayName: 'Member', username: null, avatarUrl: null, badge: null, badges: [], isDeleted: true } : serializePublicAuthor(reply.author),
    isOwn,
    canEdit: ['PUBLISHED', 'PENDING_REVIEW'].includes(reply.status) && isOwn && !viewer.isMuted && !postLocked && withinEditWindow,
    canDelete: ['PUBLISHED', 'PENDING_REVIEW', 'REJECTED'].includes(reply.status) && isOwn && !viewer.isMuted,
    editedAt: reply.editedAt || null,
    reviewSubmittedAt: reply.reviewSubmittedAt || null,
    reviewReason: isOwn || viewer.isModerator ? reply.reviewReason || null : null,
    moderationLabel: isModerated
      ? reply.moderationLabel || 'Removed by moderation.'
      : isPending
        ? 'Pending review'
        : isRejected
          ? 'Not approved'
          : null,
    createdAt: reply.createdAt,
    updatedAt: reply.updatedAt,
    ...(viewer.isModerator && viewer.canViewModerationQueue && reply.moderationNote
      ? { moderationNote: reply.moderationNote }
      : {}),
  };
};

const loadPostStateSets = async (postIds = [], viewerUserId) => {
  if (!postIds.length || !viewerUserId) {
    return { followedIds: new Set(), savedIds: new Set() };
  }
  const [follows, saves] = await Promise.all([
    prisma.communityPostFollow.findMany({
      where: { userId: viewerUserId, postId: { in: postIds } },
      select: { postId: true },
    }),
    prisma.communitySavedPost.findMany({
      where: { userId: viewerUserId, postId: { in: postIds } },
      select: { postId: true },
    }),
  ]);
  return {
    followedIds: new Set(follows.map((f) => f.postId)),
    savedIds: new Set(saves.map((s) => s.postId)),
  };
};

const loadReactionMaps = async ({ postIds = [], replyIds = [], viewerUserId }) => {
  const postReactions = new Map();
  const postMyReactions = new Map();
  const replyReactions = new Map();
  const replyMyReactions = new Map();

  if (postIds.length === 0 && replyIds.length === 0) {
    return { postReactions, postMyReactions, replyReactions, replyMyReactions };
  }

  const orClauses = [];
  if (postIds.length > 0) orClauses.push({ postId: { in: postIds }, targetType: 'POST' });
  if (replyIds.length > 0) orClauses.push({ replyId: { in: replyIds }, targetType: 'REPLY' });

  const rows = await prisma.communityReaction.findMany({
    where: { OR: orClauses },
    select: { targetType: true, postId: true, replyId: true, emoji: true, userId: true },
  });

  for (const r of rows) {
    if (r.targetType === 'POST' && r.postId) {
      const counts = postReactions.get(r.postId) || {};
      counts[r.emoji] = (counts[r.emoji] || 0) + 1;
      postReactions.set(r.postId, counts);
      if (r.userId === viewerUserId) {
        const mine = postMyReactions.get(r.postId) || [];
        mine.push(r.emoji);
        postMyReactions.set(r.postId, mine);
      }
    } else if (r.targetType === 'REPLY' && r.replyId) {
      const counts = replyReactions.get(r.replyId) || {};
      counts[r.emoji] = (counts[r.emoji] || 0) + 1;
      replyReactions.set(r.replyId, counts);
      if (r.userId === viewerUserId) {
        const mine = replyMyReactions.get(r.replyId) || [];
        mine.push(r.emoji);
        replyMyReactions.set(r.replyId, mine);
      }
    }
  }

  return { postReactions, postMyReactions, replyReactions, replyMyReactions };
};

const enforceAntiSpamChecks = async ({ viewer, type, bodyHash }) => {
  if (viewer.isSuperAdmin || viewer.isModerator) return;

  const settings = viewer.runtimeSettings || {};
  const cooldownHours = Number(settings.newAccountCooldownHours || 0);
  if (cooldownHours > 0) {
    const accountAgeHours = (Date.now() - new Date(viewer.user.createdAt).getTime()) / (60 * 60 * 1000);
    if (accountAgeHours < cooldownHours) {
      const err = new Error(
        `New accounts must wait ${cooldownHours} hour${cooldownHours === 1 ? '' : 's'} before posting in Community.`
      );
      err.statusCode = 403;
      err.code = 'NEW_ACCOUNT_COOLDOWN';
      throw err;
    }
  }

  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
  const tenMinAgo = new Date(Date.now() - 10 * 60 * 1000);

  if (type === 'POST') {
    const [recentCount, duplicate] = await Promise.all([
      prisma.communityPost.count({
        where: { authorId: viewer.userId, createdAt: { gte: oneHourAgo }, status: { not: 'DELETED' } },
      }),
      prisma.communityPost.findFirst({
        where: { authorId: viewer.userId, bodyHash, createdAt: { gte: tenMinAgo }, status: { not: 'DELETED' } },
        select: { id: true },
      }),
    ]);

    if (duplicate) {
      const err = new Error('You already posted identical content recently. Please avoid duplicate posts.');
      err.statusCode = 429;
      err.code = 'DUPLICATE_CONTENT';
      throw err;
    }
    if (recentCount >= (settings.maxPostsPerHour || 10)) {
      const err = new Error('You have reached the hourly posting limit. Please try again later.');
      err.statusCode = 429;
      err.code = 'HOURLY_POST_LIMIT';
      throw err;
    }
  } else {
    const [recentCount, duplicate] = await Promise.all([
      prisma.communityReply.count({
        where: { authorId: viewer.userId, createdAt: { gte: oneHourAgo }, status: { not: 'DELETED' } },
      }),
      prisma.communityReply.findFirst({
        where: { authorId: viewer.userId, bodyHash, createdAt: { gte: tenMinAgo }, status: { not: 'DELETED' } },
        select: { id: true },
      }),
    ]);

    if (duplicate) {
      const err = new Error('You already sent this exact reply recently.');
      err.statusCode = 429;
      err.code = 'DUPLICATE_CONTENT';
      throw err;
    }
    if (recentCount >= (settings.maxRepliesPerHour || 30)) {
      const err = new Error('You have reached the hourly reply limit. Please try again later.');
      err.statusCode = 429;
      err.code = 'HOURLY_REPLY_LIMIT';
      throw err;
    }
  }
};

// Middleware: checks feature flag before Community endpoints
const requireCommunityEnabled = async (req, res, next) => {
  try {
    const enabled = await isCommunityEnabledForUser(req.user || null);
    if (!enabled) {
      return res.status(503).json({
        error: 'COMMUNITY_DISABLED',
        message: 'JAHZJOURNALS Community is currently disabled.',
      });
    }
    return next();
  } catch (err) {
    return sendError(res, err, 'Unable to verify Community availability.');
  }
};

const getCommunityStatus = async (req, res) => {
  try {
    const status = await getEffectiveCommunityStatus(req.user || null);
    return res.json({
      enabled: status.enabled,
      rolloutMode: status.rolloutMode,
      guidelinesVersion: GUIDELINES_VERSION,
      isSuperAdmin: req.user?.role === 'SUPER_ADMIN',
    });
  } catch (err) {
    return sendError(res, err, 'Failed to check Community status.');
  }
};

const streamCommunity = async (req, res) => {
  try {
    const viewer = await getCommunityViewerContext(req.user.id);
    assertCanBrowse(viewer);
    const channelSlug = req.query?.channel
      ? String(req.query.channel).trim().toLowerCase()
      : null;
    if (channelSlug && !/^[a-z0-9-]{2,64}$/.test(channelSlug)) {
      return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Invalid channel parameter.' });
    }
    return handleCommunityStream(req, res, viewer, { channelSlug });
  } catch (err) {
    return sendError(res, err, 'Unable to open live Community stream.');
  }
};

const getCommunityNotificationPrefs = async (userId) => {
  const pref = await prisma.notificationPreference.findUnique({
    where: { userId },
    select: { categoryPreferences: true },
  });
  const map =
    pref?.categoryPreferences && typeof pref.categoryPreferences === 'object'
      ? pref.categoryPreferences
      : {};
  const comm = map[NOTIFICATION_CATEGORIES.COMMUNITY] || {};
  const sub = comm.subPrefs || {};
  return {
    replies: typeof sub.replies === 'boolean' ? sub.replies : true,
    mentions: typeof sub.mentions === 'boolean' ? sub.mentions : true,
    moderation: typeof sub.moderation === 'boolean' ? sub.moderation : true,
    pushEnabled: typeof comm.push === 'boolean' ? comm.push : true,
    emailDigest: ['OFF', 'DAILY', 'WEEKLY'].includes(sub.emailDigest) ? sub.emailDigest : 'OFF',
  };
};

const getMe = async (req, res) => {
  try {
    const viewer = await getCommunityViewerContext(req.user.id);
    if (!viewer) {
      return res.status(401).json({ error: 'AUTH_REQUIRED', message: 'Please sign in.' });
    }

    const [notificationPreferences, blockedRows, mutedChannelRows] = await Promise.all([
      getCommunityNotificationPrefs(viewer.userId),
      prisma.communityBlock.findMany({
        where: { blockerId: viewer.userId },
        include: {
          blocked: {
            select: {
              id: true,
              name: true,
              avatarUrl: true,
              role: true,
              subscriptionPlan: true,
              subscriptionStatus: true,
              isDisabled: true,
              communityProfile: { select: { username: true, displayPreference: true } },
            },
          },
        },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.communityChannelMute.findMany({
        where: {
          userId: viewer.userId,
          OR: [{ mutedUntil: null }, { mutedUntil: { gt: new Date() } }],
        },
        select: { channelId: true, mutedUntil: true },
      }),
    ]);

    const hasValidRealName =
      typeof viewer.user.name === 'string' &&
      viewer.user.name.trim().length > 0 &&
      !viewer.user.name.includes('@');

    return res.json({
      hasProfile: viewer.hasProfile,
      profile: viewer.profile
        ? {
            username: viewer.profile.username,
            displayPreference: viewer.profile.displayPreference,
            bio: viewer.profile.bio || '',
            displayName:
              viewer.profile.displayPreference === 'REAL_NAME' && hasValidRealName
                ? viewer.user.name.trim()
                : viewer.profile.username,
            usernameChangedAt: viewer.profile.usernameChangedAt,
            joinedAt: viewer.profile.createdAt,
          }
        : null,
      hasValidRealName,
      realNamePreview: hasValidRealName ? viewer.user.name.trim() : null,
      usernameEligibility: getUsernameChangeEligibility(viewer.profile),
      guidelinesAccepted: viewer.guidelinesAccepted,
      guidelinesVersion: GUIDELINES_VERSION,
      accessStatus: viewer.accessStatus,
      publicStatusMessage: viewer.publicStatusMessage,
      suspendedUntil: viewer.suspendedUntil,
      isMuted: viewer.isMuted,
      muteExpiresAt: viewer.muteExpiresAt,
      muteReason: viewer.muteReason,
      isEmailVerified: viewer.isEmailVerified,
      canBrowse: viewer.canBrowse,
      canInteract: viewer.canInteract,
      communityRole: viewer.communityRole,
      isModerator: viewer.isModerator,
      canViewModerationQueue: viewer.canViewModerationQueue,
      isSuperAdmin: viewer.isSuperAdmin,
      approvedContributionsCount: viewer.approvedContributionsCount,
      reviewThreshold: viewer.reviewThreshold,
      requiresReview: viewer.requiresReview,
      isBetaAllowlisted: viewer.isBetaAllowlisted,
      editWindowMinutes: viewer.runtimeSettings?.editWindowMinutes || 15,
      discussionTypes: COMMUNITY_DISCUSSION_TYPES,
      reactionOptions: COMMUNITY_REACTION_EMOJIS,
      notificationPreferences,
      blockedUsers: blockedRows.map((b) => ({
        username: b.blocked?.communityProfile?.username || null,
        displayName: serializePublicAuthor(b.blocked).displayName,
        avatarUrl: b.blocked?.avatarUrl || null,
        blockedAt: b.createdAt,
      })),
      mutedChannelIds: mutedChannelRows.map((m) => m.channelId),
    });
  } catch (err) {
    return sendError(res, err, 'Failed to load Community profile state.');
  }
};

const checkUsername = async (req, res) => {
  try {
    const raw = String(req.query?.username || '');
    const result = await checkUsernameAvailability(raw, req.user.id);
    return res.json(result);
  } catch (err) {
    return sendError(res, err, 'Unable to check username availability.');
  }
};

const updateMyProfile = async (req, res) => {
  try {
    const parsed = parseOrThrow(updateProfileSchema, req.body);
    const viewer = await getCommunityViewerContext(req.user.id);
    if (!viewer) {
      return res.status(401).json({ error: 'AUTH_REQUIRED', message: 'Please sign in.' });
    }
    assertCanBrowse(viewer);

    const profile = await upsertCommunityProfile({
      userId: req.user.id,
      username: parsed.username,
      displayPreference: parsed.displayPreference,
      bio: parsed.bio,
    });

    if (parsed.acceptGuidelines) {
      await prisma.communityMembership.upsert({
        where: { userId: req.user.id },
        update: {
          guidelinesAcceptedAt: new Date(),
          guidelinesVersion: GUIDELINES_VERSION,
        },
        create: {
          userId: req.user.id,
          guidelinesAcceptedAt: new Date(),
          guidelinesVersion: GUIDELINES_VERSION,
        },
      });
    }

    const updatedViewer = await getCommunityViewerContext(req.user.id, { includeBlocks: false });
    return res.json({
      profile: {
        username: profile.username,
        displayPreference: profile.displayPreference,
        bio: profile.bio || '',
        displayName:
          profile.displayPreference === 'REAL_NAME' &&
          updatedViewer.user.name &&
          !updatedViewer.user.name.includes('@')
            ? updatedViewer.user.name.trim()
            : profile.username,
        usernameChangedAt: profile.usernameChangedAt,
        joinedAt: profile.createdAt,
      },
      usernameEligibility: getUsernameChangeEligibility(profile),
      guidelinesAccepted: updatedViewer.guidelinesAccepted,
      canInteract: updatedViewer.canInteract,
      message: 'Community identity saved.',
    });
  } catch (err) {
    return sendError(res, err, 'Failed to update Community profile.');
  }
};

const acceptGuidelines = async (req, res) => {
  try {
    parseOrThrow(acceptGuidelinesSchema, req.body || {});
    const viewer = await getCommunityViewerContext(req.user.id, { includeBlocks: false });
    assertCanBrowse(viewer);

    await prisma.communityMembership.upsert({
      where: { userId: req.user.id },
      update: {
        guidelinesAcceptedAt: new Date(),
        guidelinesVersion: GUIDELINES_VERSION,
      },
      create: {
        userId: req.user.id,
        guidelinesAcceptedAt: new Date(),
        guidelinesVersion: GUIDELINES_VERSION,
      },
    });

    return res.json({
      guidelinesAccepted: true,
      guidelinesVersion: GUIDELINES_VERSION,
      message: 'Community Guidelines accepted.',
    });
  } catch (err) {
    return sendError(res, err, 'Failed to save guidelines acknowledgement.');
  }
};

const updateMyNotificationPrefs = async (req, res) => {
  try {
    const parsed = parseOrThrow(communityNotificationPrefsSchema, req.body);
    const existing = await prisma.notificationPreference.findUnique({
      where: { userId: req.user.id },
      select: { categoryPreferences: true },
    });

    const map =
      existing?.categoryPreferences && typeof existing.categoryPreferences === 'object'
        ? { ...existing.categoryPreferences }
        : {};
    const current = map[NOTIFICATION_CATEGORIES.COMMUNITY] || { inApp: true, push: true, email: false };
    const currentSub = current.subPrefs || {};

    const nextSub = {
      replies: parsed.replies !== undefined ? parsed.replies : (currentSub.replies ?? true),
      mentions: parsed.mentions !== undefined ? parsed.mentions : (currentSub.mentions ?? true),
      moderation: parsed.moderation !== undefined ? parsed.moderation : (currentSub.moderation ?? true),
      emailDigest: parsed.emailDigest !== undefined ? parsed.emailDigest : (currentSub.emailDigest ?? 'OFF'),
    };

    const nextPush = parsed.pushEnabled !== undefined ? parsed.pushEnabled : (current.push ?? true);
    map[NOTIFICATION_CATEGORIES.COMMUNITY] = {
      ...current,
      inApp: true,
      push: nextPush,
      subPrefs: nextSub,
    };
    map[NOTIFICATION_CATEGORIES.COMMUNITY_MODERATION] = {
      ...(map[NOTIFICATION_CATEGORIES.COMMUNITY_MODERATION] || {}),
      inApp: nextSub.moderation,
      push: false,
    };

    await prisma.notificationPreference.upsert({
      where: { userId: req.user.id },
      update: { categoryPreferences: map },
      create: { userId: req.user.id, categoryPreferences: map },
    });

    return res.json({
      notificationPreferences: {
        ...nextSub,
        pushEnabled: nextPush,
      },
      message: 'Community notification preferences updated.',
    });
  } catch (err) {
    return sendError(res, err, 'Failed to update Community notification preferences.');
  }
};

const getPublicUserProfile = async (req, res) => {
  try {
    const { username } = parseOrThrow(usernameParamSchema, req.params);
    const viewer = await getCommunityViewerContext(req.user.id);
    assertCanBrowse(viewer);

    const profile = await prisma.communityProfile.findUnique({
      where: { usernameNormalized: username.toLowerCase() },
      include: {
        user: { select: ACTIVE_MENTOR_SELECT },
      },
    });

    if (!profile || !profile.user || profile.user.isDisabled) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Community member not found.' });
    }

    const targetId = profile.user.id;
    const isSelf = targetId === viewer.userId;
    const isBlockedByMe = viewer.blocks.blockedByMe.has(targetId);
    const blockedMe = viewer.blocks.blockedMe.has(targetId);

    // If the target member blocked the viewer, hide profile existence cleanly
    if (blockedMe && !viewer.isModerator) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Community member not found.' });
    }

    const safeProfile = serializePublicProfile(profile.user, { isSelf, isBlockedByMe });
    const postCount = await prisma.communityPost.count({
      where: {
        authorId: targetId,
        status: 'PUBLISHED',
      },
    });

    return res.json({
      profile: {
        ...safeProfile,
        postCount,
      },
    });
  } catch (err) {
    return sendError(res, err, 'Failed to load Community profile.');
  }
};

const listChannels = async (req, res) => {
  try {
    const viewer = await getCommunityViewerContext(req.user.id);
    assertCanBrowse(viewer);

    const includeArchived = String(req.query?.includeArchived || '').toLowerCase() === 'true';
    const channelWhere = includeArchived
      ? { OR: [{ isActive: true }, { postCount: { gt: 0 } }] }
      : { isActive: true };

    const [channels, readStates, channelMutes, channelFollows] = await Promise.all([
      prisma.communityChannel.findMany({
        where: channelWhere,
        orderBy: [{ isActive: 'desc' }, { sortOrder: 'asc' }, { name: 'asc' }],
      }),
      prisma.communityReadState.findMany({
        where: { userId: viewer.userId },
        select: { channelId: true, lastReadAt: true },
      }),
      prisma.communityChannelMute.findMany({
        where: {
          userId: viewer.userId,
          OR: [{ mutedUntil: null }, { mutedUntil: { gt: new Date() } }],
        },
        select: { channelId: true, mutedUntil: true },
      }),
      prisma.communityChannelFollow.findMany({
        where: { userId: viewer.userId },
        select: { channelId: true },
      }),
    ]);

    const readMap = new Map(readStates.map((r) => [r.channelId, r.lastReadAt]));
    const muteMap = new Map(channelMutes.map((m) => [m.channelId, m.mutedUntil]));
    const followSet = new Set(channelFollows.map((f) => f.channelId));
    const excludedAuthors = Array.from(viewer.blocks.allExcluded);

    const payload = await Promise.all(
      channels.map(async (ch) => {
        const lastReadAt = readMap.get(ch.id) || null;
        const isMuted = muteMap.has(ch.id);
        let unreadCount = 0;

        if (!isMuted && ch.isActive) {
          const unreadWhere = {
            channelId: ch.id,
            status: 'PUBLISHED',
            ...(excludedAuthors.length > 0 ? { authorId: { notIn: excludedAuthors } } : {}),
            ...(lastReadAt ? { createdAt: { gt: lastReadAt } } : {}),
          };
          unreadCount = await prisma.communityPost.count({
            where: unreadWhere,
          });
          // Cap visual badge count at 99 for query clarity
          if (unreadCount > 99) unreadCount = 99;
        }

        return {
          id: ch.id,
          slug: ch.slug,
          name: ch.name,
          description: ch.description,
          icon: ch.icon || 'MessageSquare',
          sortOrder: ch.sortOrder,
          isDefault: ch.isDefault,
          isActive: ch.isActive,
          isArchived: !ch.isActive,
          archivedAt: ch.archivedAt || null,
          isLocked: ch.isLocked || !ch.isActive,
          postCount: ch.postCount,
          lastPostAt: ch.lastPostAt,
          unreadCount,
          isMuted,
          isFollowing: followSet.has(ch.id),
          mutedUntil: muteMap.get(ch.id) || null,
          lastReadAt,
        };
      })
    );

    const totalUnread = payload.reduce((sum, c) => sum + c.unreadCount, 0);
    return res.json({ channels: payload, totalUnread });
  } catch (err) {
    return sendError(res, err, 'Failed to load Community channels.');
  }
};

const toggleChannelMute = async (req, res) => {
  try {
    const { slug } = parseOrThrow(channelSlugParamSchema, req.params);
    const { muted, durationHours } = parseOrThrow(muteChannelSchema, req.body);
    const viewer = await getCommunityViewerContext(req.user.id, { includeBlocks: false });
    assertCanBrowse(viewer);

    const channel = await prisma.communityChannel.findUnique({
      where: { slug },
      select: { id: true, slug: true, isActive: true },
    });
    if (!channel || !channel.isActive) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Channel not found.' });
    }

    if (muted) {
      const mutedUntil = durationHours ? new Date(Date.now() + durationHours * 60 * 60 * 1000) : null;
      await prisma.communityChannelMute.upsert({
        where: { userId_channelId: { userId: viewer.userId, channelId: channel.id } },
        update: { mutedUntil },
        create: { userId: viewer.userId, channelId: channel.id, mutedUntil },
      });
    } else {
      await prisma.communityChannelMute.deleteMany({
        where: { userId: viewer.userId, channelId: channel.id },
      });
    }

    return res.json({
      channelSlug: channel.slug,
      isMuted: muted,
      message: muted ? 'Channel muted. You will no longer receive alerts from this channel.' : 'Channel unmuted.',
    });
  } catch (err) {
    return sendError(res, err, 'Failed to update channel mute setting.');
  }
};

const markChannelRead = async (req, res) => {
  try {
    const { slug } = parseOrThrow(channelSlugParamSchema, req.params);
    const viewer = await getCommunityViewerContext(req.user.id, { includeBlocks: false });
    assertCanBrowse(viewer);

    const channel = await prisma.communityChannel.findUnique({
      where: { slug },
      select: { id: true, slug: true },
    });
    if (!channel) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Channel not found.' });
    }

    const now = new Date();
    await prisma.communityReadState.upsert({
      where: { userId_channelId: { userId: viewer.userId, channelId: channel.id } },
      update: { lastReadAt: now },
      create: { userId: viewer.userId, channelId: channel.id, lastReadAt: now },
    });

    return res.json({ channelSlug: channel.slug, lastReadAt: now.toISOString(), unreadCount: 0 });
  } catch (err) {
    return sendError(res, err, 'Failed to update read state.');
  }
};

const listChannelPosts = async (req, res) => {
  try {
    const { slug } = parseOrThrow(channelSlugParamSchema, req.params);
    const { cursor, limit, sort, type } = parseOrThrow(postsQuerySchema, req.query);
    const viewer = await getCommunityViewerContext(req.user.id);
    assertCanBrowse(viewer);

    const channel = await prisma.communityChannel.findUnique({
      where: { slug },
    });
    // Allow reading archived channels that contain historical discussions (read-only)
    if (!channel || (!channel.isActive && channel.postCount <= 0 && !viewer.isModerator)) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Channel not found.' });
    }

    const decoded = decodeCursor(cursor);
    const excludedAuthors = Array.from(viewer.blocks.allExcluded);
    const isModQueueViewer = viewer.isModerator && viewer.canViewModerationQueue;

    // Show author's own PENDING_REVIEW / REJECTED discussions so they see clear status;
    // regular members NEVER see other members' pending or rejected posts.
    const statusOrOwnPending = isModQueueViewer
      ? { status: { in: ['PUBLISHED', 'HIDDEN', 'REMOVED', 'PENDING_REVIEW'] } }
      : {
          OR: [
            { status: 'PUBLISHED' },
            { status: { in: ['PENDING_REVIEW', 'REJECTED'] }, authorId: viewer.userId },
          ],
        };

    const filters = [
      { channelId: channel.id },
      statusOrOwnPending,
    ];
    if (type && type !== 'ALL') {
      filters.push({ discussionType: type });
    }
    if (sort === 'unanswered') {
      filters.push({ replyCount: 0, status: 'PUBLISHED' });
    }
    if (excludedAuthors.length > 0) {
      filters.push({ OR: [{ authorId: null }, { authorId: { notIn: excludedAuthors } }] });
    }

    const baseWhere = { AND: filters };

    const cursorWhere = decoded
      ? {
          AND: [
            baseWhere,
            {
              OR: [
                { createdAt: { lt: decoded.createdAt } },
                { createdAt: decoded.createdAt, id: { lt: decoded.id } },
              ],
            },
          ],
        }
      : baseWhere;

    const orderBy =
      sort === 'active'
        ? [{ isPinned: 'desc' }, { updatedAt: 'desc' }, { id: 'desc' }]
        : sort === 'most_helpful'
          ? [{ isPinned: 'desc' }, { helpfulCount: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }]
          : [{ isPinned: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }];

    // Fetch limit + 1 to accurately compute hasMore & deterministic cursor
    const rows = await prisma.communityPost.findMany({
      where: cursorWhere,
      orderBy,
      take: limit + 1,
      include: {
        channel: { select: { slug: true, name: true, isActive: true } },
        author: { select: COMMUNITY_AUTHOR_SELECT },
      },
    });

    const hasMore = rows.length > limit;
    const items = hasMore ? rows.slice(0, limit) : rows;
    const postIds = items.map((p) => p.id);
    const [{ postReactions, postMyReactions }, stateSets, chFollow] = await Promise.all([
      loadReactionMaps({ postIds, viewerUserId: viewer.userId }),
      loadPostStateSets(postIds, viewer.userId),
      prisma.communityChannelFollow.findUnique({
        where: { userId_channelId: { userId: viewer.userId, channelId: channel.id } },
        select: { id: true },
      }),
    ]);

    const serialized = items.map((p) =>
      serializePostDto(p, viewer, postReactions.get(p.id) || {}, postMyReactions.get(p.id) || [], {
        isFollowing: stateSets.followedIds.has(p.id),
        isSaved: stateSets.savedIds.has(p.id),
      })
    );

    const lastItem = items[items.length - 1];
    const nextCursor = hasMore && lastItem ? encodeCursor(lastItem.createdAt, lastItem.id) : null;

    return res.json({
      channel: {
        id: channel.id,
        slug: channel.slug,
        name: channel.name,
        description: channel.description,
        icon: channel.icon || 'MessageSquare',
        isActive: channel.isActive,
        isArchived: !channel.isActive,
        archivedAt: channel.archivedAt || null,
        isLocked: channel.isLocked || !channel.isActive,
        isFollowing: Boolean(chFollow),
        postCount: channel.postCount,
        lastPostAt: channel.lastPostAt,
      },
      posts: serialized,
      nextCursor,
      hasMore,
    });
  } catch (err) {
    return sendError(res, err, 'Failed to load discussions.');
  }
};

const createPost = async (req, res) => {
  try {
    const { slug } = parseOrThrow(channelSlugParamSchema, req.params);
    const { discussionType, title, body, structuredData, reflectionInput } = parseOrThrow(createPostSchema, req.body);
    const viewer = await getCommunityViewerContext(req.user.id);
    assertCanInteract(viewer);

    const channel = await prisma.communityChannel.findUnique({
      where: { slug },
    });
    if (!channel || !channel.isActive) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Channel not found or archived.' });
    }
    if (channel.isLocked && !viewer.isModerator) {
      return res.status(403).json({
        error: 'CHANNEL_LOCKED',
        message: 'This channel is currently read-only for regular members.',
      });
    }

    // Optional privacy-safe Journal Reflection Card (always rebuilt server-side with strict ownership + safe select!)
    let reflectionCard = null;
    if (reflectionInput && reflectionInput.tradeId) {
      reflectionCard = await buildSafeReflectionCard({
        userId: viewer.userId,
        ...reflectionInput,
      });
    }

    const bodyHash = computeContentHash(`${discussionType}\n${title}\n${body}`);
    await enforceAntiSpamChecks({ viewer, type: 'POST', bodyHash });

    const mentionAnalysis = extractMentions(`${title} ${body}`);
    const mentionedUserIds = await resolveMentionedUserIds({
      usernamesNormalized: mentionAnalysis.usernames,
      authorId: viewer.userId,
      blockedUserIds: viewer.blocks.allExcluded,
    });

    const isPendingReview = Boolean(viewer.requiresReview);
    const initialStatus = isPendingReview ? 'PENDING_REVIEW' : 'PUBLISHED';
    const now = new Date();

    const created = await prisma.$transaction(async (tx) => {
      const post = await tx.communityPost.create({
        data: {
          channelId: channel.id,
          authorId: viewer.userId,
          discussionType: discussionType || 'QUESTION',
          title,
          body,
          bodyHash,
          structuredData: structuredData || null,
          reflectionCard,
          status: initialStatus,
          followCount: 1,
          mentionedUserIds,
          reviewSubmittedAt: isPendingReview ? now : null,
        },
        include: {
          channel: { select: { slug: true, name: true, isActive: true } },
          author: { select: COMMUNITY_AUTHOR_SELECT },
        },
      });

      // Author automatically follows their own discussion
      await tx.communityPostFollow.create({
        data: { userId: viewer.userId, postId: post.id },
      }).catch(() => {});

      if (!isPendingReview) {
        await tx.communityChannel.update({
          where: { id: channel.id },
          data: {
            postCount: { increment: 1 },
            lastPostAt: post.createdAt,
          },
        });
      }

      await tx.communityReadState.upsert({
        where: { userId_channelId: { userId: viewer.userId, channelId: channel.id } },
        update: { lastReadAt: post.createdAt, lastReadPostId: post.id },
        create: { userId: viewer.userId, channelId: channel.id, lastReadAt: post.createdAt, lastReadPostId: post.id },
      });

      return post;
    });

    const dto = serializePostDto(created, viewer, {}, [], { isFollowing: true, isSaved: false });

    if (isPendingReview) {
      // Alert moderators privately via SSE — NEVER expose pending content publicly!
      broadcastCommunityEvent(
        'review_queue_updated',
        { targetType: 'POST', postId: created.id, channelSlug: channel.slug },
        { moderatorOnly: true }
      );
      return res.status(201).json({
        post: dto,
        pendingReview: true,
        message: 'Submitted for review. Your first contributions are reviewed to protect the Community from scams, signals, and spam.',
      });
    }

    // Fire notifications asynchronously (respects preferences, quiet hours, blocks, channel mutes)
    if (mentionedUserIds.length > 0) {
      notifyMentions({
        mentionedUserIds,
        actorId: viewer.userId,
        actorDisplayName: dto.author.displayName,
        channelId: channel.id,
        channelSlug: channel.slug,
        postId: created.id,
        postTitle: created.title,
        snippet: created.body,
      }).catch(() => {});
    }

    // Real-time SSE broadcast (enforces mutual block filtering)
    broadcastCommunityEvent(
      'post_created',
      { channelSlug: channel.slug, post: dto },
      { channelSlug: channel.slug, authorId: viewer.userId }
    );
    broadcastCommunityEvent(
      'unread_updated',
      { channelSlug: channel.slug, postId: created.id },
      { authorId: viewer.userId }
    );

    return res.status(201).json({ post: dto, pendingReview: false, message: 'Discussion posted.' });
  } catch (err) {
    return sendError(res, err, 'Failed to publish post.');
  }
};

const getPostById = async (req, res) => {
  try {
    const { id } = parseOrThrow(uuidParamSchema, req.params);
    const { cursor, limit } = parseOrThrow(repliesQuerySchema, req.query);
    const viewer = await getCommunityViewerContext(req.user.id);
    assertCanBrowse(viewer);

    const post = await prisma.communityPost.findUnique({
      where: { id },
      include: {
        channel: { select: { id: true, slug: true, name: true, isActive: true, isLocked: true } },
        author: { select: COMMUNITY_AUTHOR_SELECT },
      },
    });

    if (!post || (!post.channel?.isActive && !viewer.isModerator && post.status !== 'PUBLISHED')) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Post not found.' });
    }

    // Mutual block check
    if (post.authorId && viewer.blocks.allExcluded.has(post.authorId) && !viewer.isModerator) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Post not found.' });
    }

    const isOwnPost = Boolean(post.authorId && post.authorId === viewer.userId);
    // Deleted posts cannot be viewed as regular posts; pending/rejected only visible to author or moderators
    if (post.status === 'DELETED' && !viewer.isModerator) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Post not found.' });
    }
    if ((post.status === 'PENDING_REVIEW' || post.status === 'REJECTED') && !isOwnPost && !viewer.isModerator) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Post not found.' });
    }

    const decoded = decodeCursor(cursor);
    const excludedAuthors = Array.from(viewer.blocks.allExcluded);
    const isModQueueViewer = viewer.isModerator && viewer.canViewModerationQueue;
    const replyStatusFilter = isModQueueViewer
      ? { status: { in: ['PUBLISHED', 'PENDING_REVIEW', 'HIDDEN', 'REMOVED', 'DELETED'] } }
      : {
          OR: [
            { status: { in: ['PUBLISHED', 'REMOVED', 'HIDDEN'] } },
            { status: { in: ['PENDING_REVIEW', 'REJECTED'] }, authorId: viewer.userId },
          ],
        };

    const replyWhere = {
      AND: [
        { postId: post.id },
        replyStatusFilter,
        ...(excludedAuthors.length > 0
          ? [{ OR: [{ authorId: null }, { authorId: { notIn: excludedAuthors } }] }]
          : []),
        ...(decoded
          ? [
              {
                OR: [
                  { createdAt: { gt: decoded.createdAt } },
                  { createdAt: decoded.createdAt, id: { gt: decoded.id } },
                ],
              },
            ]
          : []),
      ],
    };

    const replyRows = await prisma.communityReply.findMany({
      where: replyWhere,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: limit + 1,
      include: {
        author: { select: COMMUNITY_AUTHOR_SELECT },
      },
    });

    const hasMoreReplies = replyRows.length > limit;
    const replies = hasMoreReplies ? replyRows.slice(0, limit) : replyRows;

    const [{ postReactions, postMyReactions, replyReactions, replyMyReactions }, stateSets] = await Promise.all([
      loadReactionMaps({
        postIds: [post.id],
        replyIds: replies.map((r) => r.id),
        viewerUserId: viewer.userId,
      }),
      loadPostStateSets([post.id], viewer.userId),
    ]);

    const postDto = serializePostDto(
      post,
      viewer,
      postReactions.get(post.id) || {},
      postMyReactions.get(post.id) || [],
      {
        isFollowing: stateSets.followedIds.has(post.id),
        isSaved: stateSets.savedIds.has(post.id),
      }
    );
    const replyDtos = replies.map((r) =>
      serializeReplyDto(r, viewer, post, replyReactions.get(r.id) || {}, replyMyReactions.get(r.id) || [])
    );

    const lastReply = replies[replies.length - 1];
    return res.json({
      post: postDto,
      replies: replyDtos,
      hasMoreReplies,
      nextReplyCursor: hasMoreReplies && lastReply ? encodeCursor(lastReply.createdAt, lastReply.id) : null,
    });
  } catch (err) {
    return sendError(res, err, 'Failed to load discussion.');
  }
};

const updatePost = async (req, res) => {
  try {
    const { id } = parseOrThrow(uuidParamSchema, req.params);
    const updates = parseOrThrow(updatePostSchema, req.body);
    const viewer = await getCommunityViewerContext(req.user.id);
    assertCanInteract(viewer);

    const post = await prisma.communityPost.findUnique({
      where: { id },
      include: {
        channel: { select: { slug: true, name: true } },
        author: { select: COMMUNITY_AUTHOR_SELECT },
      },
    });
    if (!post || !['PUBLISHED', 'PENDING_REVIEW'].includes(post.status)) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Post not found.' });
    }
    if (post.authorId !== viewer.userId) {
      return res.status(403).json({ error: 'FORBIDDEN', message: 'You can only edit your own posts.' });
    }
    if (post.isLocked || post.lockedByAuthor || post.lockedByModerator) {
      return res.status(403).json({ error: 'POST_LOCKED', message: 'This post is locked and cannot be edited.' });
    }

    const editWindowMs = (viewer.runtimeSettings?.editWindowMinutes || 15) * 60 * 1000;
    if (Date.now() - new Date(post.createdAt).getTime() > editWindowMs) {
      return res.status(403).json({
        error: 'EDIT_WINDOW_EXPIRED',
        message: `Posts can only be edited within ${viewer.runtimeSettings?.editWindowMinutes || 15} minutes of posting.`,
      });
    }

    const nextTitle = updates.title !== undefined ? updates.title : post.title;
    const nextBody = updates.body !== undefined ? updates.body : post.body;
    const bodyHash = computeContentHash(`${nextTitle}\n${nextBody}`);

    const updated = await prisma.communityPost.update({
      where: { id: post.id },
      data: {
        title: nextTitle,
        body: nextBody,
        bodyHash,
        editedAt: new Date(),
      },
      include: {
        channel: { select: { slug: true, name: true } },
        author: { select: COMMUNITY_AUTHOR_SELECT },
      },
    });

    const { postReactions, postMyReactions } = await loadReactionMaps({
      postIds: [updated.id],
      viewerUserId: viewer.userId,
    });
    const dto = serializePostDto(updated, viewer, postReactions.get(updated.id) || {}, postMyReactions.get(updated.id) || []);

    broadcastCommunityEvent(
      'post_updated',
      { channelSlug: updated.channel.slug, post: dto },
      { channelSlug: updated.channel.slug, authorId: viewer.userId }
    );

    return res.json({ post: dto, message: 'Post updated.' });
  } catch (err) {
    return sendError(res, err, 'Failed to update post.');
  }
};

const deletePost = async (req, res) => {
  try {
    const { id } = parseOrThrow(uuidParamSchema, req.params);
    const viewer = await getCommunityViewerContext(req.user.id, { includeBlocks: false });
    assertCanInteract(viewer, { allowWhenMuted: false });

    const post = await prisma.communityPost.findUnique({
      where: { id },
      include: { channel: { select: { id: true, slug: true } } },
    });
    if (!post || post.status === 'DELETED') {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Post not found.' });
    }
    if (post.authorId !== viewer.userId) {
      return res.status(403).json({ error: 'FORBIDDEN', message: 'You can only delete your own posts.' });
    }

    await prisma.$transaction(async (tx) => {
      await tx.communityPost.update({
        where: { id: post.id },
        data: {
          status: 'DELETED',
          deletedAt: new Date(),
          deletedById: viewer.userId,
        },
      });
      if (post.status === 'PUBLISHED') {
        await tx.communityChannel.update({
          where: { id: post.channelId },
          data: { postCount: { decrement: 1 } },
        }).catch(() => {});
      }
    });

    broadcastCommunityEvent(
      'post_deleted',
      { channelSlug: post.channel.slug, postId: post.id },
      { channelSlug: post.channel.slug }
    );

    return res.json({ message: 'Post deleted.' });
  } catch (err) {
    return sendError(res, err, 'Failed to delete post.');
  }
};

const createReply = async (req, res) => {
  try {
    const { id: postId } = parseOrThrow(uuidParamSchema, req.params);
    const { body, parentReplyId } = parseOrThrow(createReplySchema, req.body);
    const viewer = await getCommunityViewerContext(req.user.id);
    assertCanInteract(viewer);

    const post = await prisma.communityPost.findUnique({
      where: { id: postId },
      include: { channel: { select: { id: true, slug: true, isActive: true, isLocked: true } } },
    });
    if (!post || !post.channel?.isActive || post.status !== 'PUBLISHED') {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Discussion not found.' });
    }
    if (post.authorId && viewer.blocks.allExcluded.has(post.authorId)) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Discussion not found.' });
    }
    if ((post.isLocked || post.lockedByAuthor || post.lockedByModerator || post.channel.isLocked) && !viewer.isModerator) {
      return res.status(403).json({
        error: 'POST_LOCKED',
        message: 'Replies are locked for this discussion.',
      });
    }

    if (parentReplyId) {
      const parent = await prisma.communityReply.findUnique({
        where: { id: parentReplyId },
        select: { id: true, postId: true, status: true },
      });
      if (!parent || parent.postId !== post.id) {
        return res.status(400).json({ error: 'INVALID_PARENT_REPLY', message: 'Referenced reply not found.' });
      }
    }

    const bodyHash = computeContentHash(body);
    await enforceAntiSpamChecks({ viewer, type: 'REPLY', bodyHash });

    const mentionAnalysis = extractMentions(body);
    const mentionedUserIds = await resolveMentionedUserIds({
      usernamesNormalized: mentionAnalysis.usernames,
      authorId: viewer.userId,
      blockedUserIds: viewer.blocks.allExcluded,
    });

    const isPendingReview = Boolean(viewer.requiresReview);
    const initialStatus = isPendingReview ? 'PENDING_REVIEW' : 'PUBLISHED';
    const now = new Date();

    const created = await prisma.$transaction(async (tx) => {
      const reply = await tx.communityReply.create({
        data: {
          postId: post.id,
          channelId: post.channelId,
          parentReplyId: parentReplyId || null,
          authorId: viewer.userId,
          body,
          bodyHash,
          status: initialStatus,
          mentionedUserIds,
          reviewSubmittedAt: isPendingReview ? now : null,
        },
        include: {
          author: { select: COMMUNITY_AUTHOR_SELECT },
        },
      });

      if (!isPendingReview) {
        await tx.communityPost.update({
          where: { id: post.id },
          data: { replyCount: { increment: 1 } },
        });
      }

      return reply;
    });

    const dto = serializeReplyDto(created, viewer, post, {}, []);

    if (isPendingReview) {
      broadcastCommunityEvent(
        'review_queue_updated',
        { targetType: 'REPLY', postId: post.id, replyId: created.id, channelSlug: post.channel.slug },
        { moderatorOnly: true }
      );
      return res.status(201).json({
        reply: dto,
        pendingReview: true,
        message: 'Reply submitted for review. Your first contributions are reviewed to protect the Community from scams, signals, and spam.',
      });
    }

    // Notify post author (once), @mentioned users, and followers of this discussion (strictly deduped & block-aware)
    const excludedIds = [];
    if (post.authorId && post.authorId !== viewer.userId) {
      excludedIds.push(post.authorId);
      notifyPostReply({
        post,
        reply: created,
        actorId: viewer.userId,
        actorDisplayName: dto.author.displayName,
        channelSlug: post.channel.slug,
      }).catch(() => {});
    }

    if (mentionedUserIds.length > 0) {
      notifyMentions({
        mentionedUserIds,
        excludeUserIds: excludedIds,
        actorId: viewer.userId,
        actorDisplayName: dto.author.displayName,
        channelId: post.channelId,
        channelSlug: post.channel.slug,
        postId: post.id,
        replyId: created.id,
        postTitle: post.title,
        snippet: created.body,
      }).catch(() => {});
    }

    notifyFollowedDiscussionReply({
      post,
      reply: created,
      actorId: viewer.userId,
      actorDisplayName: dto.author.displayName,
      channelSlug: post.channel.slug,
      excludeUserIds: [...excludedIds, ...mentionedUserIds],
    }).catch(() => {});

    broadcastCommunityEvent(
      'reply_created',
      { channelSlug: post.channel.slug, postId: post.id, reply: dto },
      { channelSlug: post.channel.slug, authorId: viewer.userId }
    );

    return res.status(201).json({ reply: dto, pendingReview: false, message: 'Reply posted.' });
  } catch (err) {
    return sendError(res, err, 'Failed to post reply.');
  }
};

const updateReply = async (req, res) => {
  try {
    const { id } = parseOrThrow(uuidParamSchema, req.params);
    const { body } = parseOrThrow(updateReplySchema, req.body);
    const viewer = await getCommunityViewerContext(req.user.id);
    assertCanInteract(viewer);

    const reply = await prisma.communityReply.findUnique({
      where: { id },
      include: {
        post: { include: { channel: { select: { slug: true } } } },
        author: { select: COMMUNITY_AUTHOR_SELECT },
      },
    });
    if (!reply || reply.status !== 'PUBLISHED') {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Reply not found.' });
    }
    if (reply.authorId !== viewer.userId) {
      return res.status(403).json({ error: 'FORBIDDEN', message: 'You can only edit your own replies.' });
    }
    if (reply.post?.isLocked) {
      return res.status(403).json({ error: 'POST_LOCKED', message: 'This discussion is locked.' });
    }

    const editWindowMs = (viewer.runtimeSettings?.editWindowMinutes || 15) * 60 * 1000;
    if (Date.now() - new Date(reply.createdAt).getTime() > editWindowMs) {
      return res.status(403).json({
        error: 'EDIT_WINDOW_EXPIRED',
        message: `Replies can only be edited within ${viewer.runtimeSettings?.editWindowMinutes || 15} minutes.`,
      });
    }

    const updated = await prisma.communityReply.update({
      where: { id: reply.id },
      data: {
        body,
        bodyHash: computeContentHash(body),
        editedAt: new Date(),
      },
      include: {
        author: { select: COMMUNITY_AUTHOR_SELECT },
      },
    });

    const { replyReactions, replyMyReactions } = await loadReactionMaps({
      replyIds: [updated.id],
      viewerUserId: viewer.userId,
    });
    const dto = serializeReplyDto(
      updated,
      viewer,
      reply.post,
      replyReactions.get(updated.id) || {},
      replyMyReactions.get(updated.id) || []
    );

    broadcastCommunityEvent(
      'reply_updated',
      { channelSlug: reply.post.channel.slug, postId: reply.postId, reply: dto },
      { channelSlug: reply.post.channel.slug, authorId: viewer.userId }
    );

    return res.json({ reply: dto, message: 'Reply updated.' });
  } catch (err) {
    return sendError(res, err, 'Failed to update reply.');
  }
};

const deleteReply = async (req, res) => {
  try {
    const { id } = parseOrThrow(uuidParamSchema, req.params);
    const viewer = await getCommunityViewerContext(req.user.id, { includeBlocks: false });
    assertCanInteract(viewer);

    const reply = await prisma.communityReply.findUnique({
      where: { id },
      include: { post: { include: { channel: { select: { slug: true } } } } },
    });
    if (!reply || reply.status === 'DELETED') {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Reply not found.' });
    }
    if (reply.authorId !== viewer.userId) {
      return res.status(403).json({ error: 'FORBIDDEN', message: 'You can only delete your own replies.' });
    }

    await prisma.$transaction(async (tx) => {
      await tx.communityReply.update({
        where: { id: reply.id },
        data: { status: 'DELETED', deletedAt: new Date(), deletedById: viewer.userId },
      });
      if (reply.status === 'PUBLISHED') {
        await tx.communityPost.update({
          where: { id: reply.postId },
          data: { replyCount: { decrement: 1 } },
        }).catch(() => {});
      }
    });

    broadcastCommunityEvent(
      'reply_deleted',
      { channelSlug: reply.post.channel.slug, postId: reply.postId, replyId: reply.id },
      { channelSlug: reply.post.channel.slug }
    );

    return res.json({ message: 'Reply deleted.' });
  } catch (err) {
    return sendError(res, err, 'Failed to delete reply.');
  }
};

const toggleReaction = async (req, res) => {
  try {
    const { id: postId } = parseOrThrow(uuidParamSchema, req.params);
    const { emoji, targetType, replyId } = parseOrThrow(reactionSchema, req.body);
    const viewer = await getCommunityViewerContext(req.user.id);
    assertCanInteract(viewer);

    const isReply = targetType === 'REPLY' && Boolean(replyId);
    const post = await prisma.communityPost.findUnique({
      where: { id: postId },
      include: { channel: { select: { slug: true, isActive: true } } },
    });
    if (!post || !post.channel?.isActive || post.status !== 'PUBLISHED') {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Content not found.' });
    }
    if (post.authorId && viewer.blocks.allExcluded.has(post.authorId)) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Content not found.' });
    }

    if (isReply) {
      const reply = await prisma.communityReply.findUnique({
        where: { id: replyId },
        select: { id: true, postId: true, status: true, authorId: true },
      });
      if (!reply || reply.postId !== post.id || reply.status !== 'PUBLISHED') {
        return res.status(404).json({ error: 'NOT_FOUND', message: 'Reply not found.' });
      }
      if (reply.authorId && viewer.blocks.allExcluded.has(reply.authorId)) {
        return res.status(404).json({ error: 'NOT_FOUND', message: 'Reply not found.' });
      }
    }

    const result = await prisma.$transaction(async (tx) => {
      if (isReply) {
        const existing = await tx.communityReaction.findFirst({
          where: { userId: viewer.userId, targetType: 'REPLY', replyId, emoji },
        });
        if (existing) {
          await tx.communityReaction.delete({ where: { id: existing.id } });
          await tx.communityReply.update({
            where: { id: replyId },
            data: { reactionCount: { decrement: 1 } },
          });
          return { active: false };
        }
        await tx.communityReaction.create({
          data: { userId: viewer.userId, targetType: 'REPLY', replyId, emoji },
        });
        await tx.communityReply.update({
          where: { id: replyId },
          data: { reactionCount: { increment: 1 } },
        });
        return { active: true };
      } else {
        const existing = await tx.communityReaction.findFirst({
          where: { userId: viewer.userId, targetType: 'POST', postId: post.id, emoji },
        });
        if (existing) {
          await tx.communityReaction.delete({ where: { id: existing.id } });
          await tx.communityPost.update({
            where: { id: post.id },
            data: {
              reactionCount: { decrement: 1 },
              ...(emoji === 'HELPFUL' ? { helpfulCount: { decrement: 1 } } : {}),
            },
          });
          return { active: false };
        }
        await tx.communityReaction.create({
          data: { userId: viewer.userId, targetType: 'POST', postId: post.id, emoji },
        });
        await tx.communityPost.update({
          where: { id: post.id },
          data: {
            reactionCount: { increment: 1 },
            ...(emoji === 'HELPFUL' ? { helpfulCount: { increment: 1 } } : {}),
          },
        });
        return { active: true };
      }
    });

    const maps = await loadReactionMaps({
      postIds: isReply ? [] : [post.id],
      replyIds: isReply ? [replyId] : [],
      viewerUserId: viewer.userId,
    });
    const reactions = isReply
      ? maps.replyReactions.get(replyId) || {}
      : maps.postReactions.get(post.id) || {};
    const myReactions = isReply
      ? maps.replyMyReactions.get(replyId) || []
      : maps.postMyReactions.get(post.id) || [];

    broadcastCommunityEvent(
      'reaction_updated',
      {
        channelSlug: post.channel.slug,
        targetType: isReply ? 'REPLY' : 'POST',
        postId: post.id,
        replyId: isReply ? replyId : null,
        reactions,
      },
      { channelSlug: post.channel.slug }
    );

    return res.json({
      active: result.active,
      emoji,
      reactions,
      myReactions,
    });
  } catch (err) {
    if (err?.code === 'P2002') {
      return res.status(409).json({ error: 'DUPLICATE_REACTION', message: 'Reaction already recorded.' });
    }
    return sendError(res, err, 'Failed to update reaction.');
  }
};

const createReport = async (req, res) => {
  try {
    const parsed = parseOrThrow(createReportSchema, req.body);
    const viewer = await getCommunityViewerContext(req.user.id);
    assertCanInteract(viewer, { allowWhenMuted: true, requireGuidelines: false, requireProfile: false });

    const isReply = parsed.targetType === 'REPLY';
    let targetAuthorId = null;
    if (isReply) {
      const reply = await prisma.communityReply.findUnique({
        where: { id: parsed.targetId },
        select: { id: true, status: true, authorId: true },
      });
      if (!reply || reply.status === 'DELETED') {
        return res.status(404).json({ error: 'NOT_FOUND', message: 'Reported reply not found.' });
      }
      targetAuthorId = reply.authorId;
    } else {
      const post = await prisma.communityPost.findUnique({
        where: { id: parsed.targetId },
        select: { id: true, status: true, authorId: true },
      });
      if (!post || post.status === 'DELETED') {
        return res.status(404).json({ error: 'NOT_FOUND', message: 'Reported post not found.' });
      }
      targetAuthorId = post.authorId;
    }

    if (targetAuthorId === viewer.userId) {
      return res.status(400).json({ error: 'SELF_REPORT', message: 'You cannot report your own content.' });
    }

    const duplicate = await prisma.communityReport.findFirst({
      where: {
        reporterId: viewer.userId,
        targetType: parsed.targetType,
        ...(isReply ? { replyId: parsed.targetId } : { postId: parsed.targetId }),
        status: 'OPEN',
      },
      select: { id: true },
    });

    if (duplicate) {
      return res.status(409).json({
        error: 'DUPLICATE_REPORT',
        message: 'You have already reported this content. Our moderation team is reviewing it.',
      });
    }

    const report = await prisma.communityReport.create({
      data: {
        reporterId: viewer.userId,
        targetType: parsed.targetType,
        postId: isReply ? null : parsed.targetId,
        replyId: isReply ? parsed.targetId : null,
        category: parsed.category,
        details: parsed.details || null,
        status: 'OPEN',
      },
      select: {
        id: true,
        status: true,
        category: true,
        createdAt: true,
      },
    });

    broadcastCommunityEvent(
      'report_created',
      { reportId: report.id, category: report.category },
      { moderatorOnly: true }
    );

    return res.status(201).json({
      report,
      message: 'Report submitted safely. Thank you for helping keep Community constructive.',
    });
  } catch (err) {
    return sendError(res, err, 'Failed to submit report.');
  }
};

const searchCommunity = async (req, res) => {
  try {
    const { q, channel: channelSlug, cursor, limit } = parseOrThrow(searchQuerySchema, req.query);
    const viewer = await getCommunityViewerContext(req.user.id);
    assertCanBrowse(viewer);

    const decoded = decodeCursor(cursor);
    const excludedAuthors = Array.from(viewer.blocks.allExcluded);

    let channelFilter = {};
    if (channelSlug) {
      const ch = await prisma.communityChannel.findUnique({
        where: { slug: channelSlug },
        select: { id: true, isActive: true },
      });
      if (!ch || !ch.isActive) {
        return res.json({ results: [], hasMore: false, nextCursor: null });
      }
      channelFilter = { channelId: ch.id };
    }

    const rows = await prisma.communityPost.findMany({
      where: {
        status: 'PUBLISHED',
        channel: { isActive: true },
        ...channelFilter,
        ...(excludedAuthors.length > 0
          ? { OR: [{ authorId: null }, { authorId: { notIn: excludedAuthors } }] }
          : {}),
        AND: [
          {
            OR: [
              { title: { contains: q, mode: 'insensitive' } },
              { body: { contains: q, mode: 'insensitive' } },
            ],
          },
          ...(decoded
            ? [
                {
                  OR: [
                    { createdAt: { lt: decoded.createdAt } },
                    { createdAt: decoded.createdAt, id: { lt: decoded.id } },
                  ],
                },
              ]
            : []),
        ],
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      include: {
        channel: { select: { slug: true, name: true } },
        author: { select: COMMUNITY_AUTHOR_SELECT },
      },
    });

    const hasMore = rows.length > limit;
    const items = hasMore ? rows.slice(0, limit) : rows;
    const { postReactions, postMyReactions } = await loadReactionMaps({
      postIds: items.map((p) => p.id),
      viewerUserId: viewer.userId,
    });
    const lastItem = items[items.length - 1];

    return res.json({
      results: items.map((p) =>
        serializePostDto(p, viewer, postReactions.get(p.id) || {}, postMyReactions.get(p.id) || [])
      ),
      hasMore,
      nextCursor: hasMore && lastItem ? encodeCursor(lastItem.createdAt, lastItem.id) : null,
    });
  } catch (err) {
    return sendError(res, err, 'Search failed. Please try again.');
  }
};

const listBlocks = async (req, res) => {
  try {
    const viewer = await getCommunityViewerContext(req.user.id, { includeBlocks: false });
    assertCanBrowse(viewer);

    const rows = await prisma.communityBlock.findMany({
      where: { blockerId: viewer.userId },
      include: {
        blocked: { select: COMMUNITY_AUTHOR_SELECT },
      },
      orderBy: { createdAt: 'desc' },
    });

    return res.json({
      blockedUsers: rows.map((b) => ({
        username: b.blocked?.communityProfile?.username || null,
        displayName: serializePublicAuthor(b.blocked).displayName,
        avatarUrl: b.blocked?.avatarUrl || null,
        blockedAt: b.createdAt,
      })),
    });
  } catch (err) {
    return sendError(res, err, 'Failed to load blocked members.');
  }
};

const blockMember = async (req, res) => {
  try {
    const { username } = parseOrThrow(blockUserSchema, req.body);
    const viewer = await getCommunityViewerContext(req.user.id, { includeBlocks: false });
    assertCanBrowse(viewer);

    const targetProfile = await prisma.communityProfile.findUnique({
      where: { usernameNormalized: username.toLowerCase() },
      select: { userId: true, username: true },
    });
    if (!targetProfile) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Member not found.' });
    }
    if (targetProfile.userId === viewer.userId) {
      return res.status(400).json({ error: 'SELF_BLOCK', message: 'You cannot block yourself.' });
    }

    await prisma.communityBlock.upsert({
      where: {
        blockerId_blockedId: { blockerId: viewer.userId, blockedId: targetProfile.userId },
      },
      update: {},
      create: {
        blockerId: viewer.userId,
        blockedId: targetProfile.userId,
      },
    });

    await refreshBlocksForUser(viewer.userId);

    return res.status(201).json({
      username: targetProfile.username,
      message: `You have blocked @${targetProfile.username}. You will no longer see each other in Community.`,
    });
  } catch (err) {
    return sendError(res, err, 'Failed to block member.');
  }
};

const unblockMember = async (req, res) => {
  try {
    const { username } = parseOrThrow(usernameParamSchema, req.params);
    const viewer = await getCommunityViewerContext(req.user.id, { includeBlocks: false });
    assertCanBrowse(viewer);

    const targetProfile = await prisma.communityProfile.findUnique({
      where: { usernameNormalized: username.toLowerCase() },
      select: { userId: true, username: true },
    });
    if (!targetProfile) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Member not found.' });
    }

    await prisma.communityBlock.deleteMany({
      where: { blockerId: viewer.userId, blockedId: targetProfile.userId },
    });

    await refreshBlocksForUser(viewer.userId);

    return res.json({
      username: targetProfile.username,
      message: `Unblocked @${targetProfile.username}.`,
    });
  } catch (err) {
    return sendError(res, err, 'Failed to unblock member.');
  }
};

const suggestMentions = async (req, res) => {
  try {
    const { q } = parseOrThrow(mentionSuggestQuerySchema, req.query);
    const viewer = await getCommunityViewerContext(req.user.id);
    assertCanBrowse(viewer);

    const excluded = [viewer.userId, ...Array.from(viewer.blocks.allExcluded)];

    const rows = await prisma.communityProfile.findMany({
      where: {
        userId: { notIn: excluded },
        user: { isDisabled: false },
        ...(q ? { usernameNormalized: { startsWith: q.toLowerCase() } } : {}),
      },
      orderBy: { usernameNormalized: 'asc' },
      take: 8,
      include: {
        user: { select: COMMUNITY_AUTHOR_SELECT },
      },
    });

    return res.json({
      suggestions: rows.map((p) => {
        const safe = serializePublicAuthor(p.user);
        return {
          username: p.username,
          displayName: safe.displayName,
          avatarUrl: safe.avatarUrl,
          badge: safe.badge,
          badges: safe.badges,
        };
      }),
    });
  } catch (err) {
    return sendError(res, err, 'Failed to suggest members.');
  }
};

const togglePostLock = async (req, res) => {
  try {
    const { id } = parseOrThrow(uuidParamSchema, req.params);
    const { locked } = parseOrThrow(lockPostSchema, req.body);
    const viewer = await getCommunityViewerContext(req.user.id);
    assertCanInteract(viewer);

    const post = await prisma.communityPost.findUnique({
      where: { id },
      include: { channel: { select: { slug: true } } },
    });
    if (!post || !['PUBLISHED', 'PENDING_REVIEW'].includes(post.status)) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Discussion not found.' });
    }
    if (post.authorId !== viewer.userId) {
      return res.status(403).json({ error: 'FORBIDDEN', message: 'Only the discussion author can lock or unlock their own discussion.' });
    }
    if (post.lockedByModerator && !locked) {
      return res.status(403).json({
        error: 'LOCKED_BY_MODERATOR',
        message: 'This discussion was locked by moderation. Only a moderator can unlock it.',
      });
    }

    const updated = await prisma.communityPost.update({
      where: { id: post.id },
      data: {
        lockedByAuthor: locked,
        isLocked: Boolean(locked || post.lockedByModerator),
      },
      select: { id: true, isLocked: true, lockedByAuthor: true, lockedByModerator: true },
    });

    broadcastCommunityEvent(
      'post_updated',
      {
        channelSlug: post.channel.slug,
        postId: post.id,
        isLocked: updated.isLocked,
        lockedByAuthor: updated.lockedByAuthor,
        lockedByModerator: updated.lockedByModerator,
      },
      { channelSlug: post.channel.slug }
    );

    return res.json({
      ...updated,
      message: locked ? 'Discussion locked to new replies.' : 'Discussion unlocked.',
    });
  } catch (err) {
    return sendError(res, err, 'Failed to update discussion lock.');
  }
};

const toggleChannelFollow = async (req, res) => {
  try {
    const { slug } = parseOrThrow(channelSlugParamSchema, req.params);
    const { following } = parseOrThrow(toggleFollowSchema, req.body || {});
    const viewer = await getCommunityViewerContext(req.user.id, { includeBlocks: false });
    assertCanInteract(viewer, { requireProfile: false, requireGuidelines: false });

    const channel = await prisma.communityChannel.findUnique({
      where: { slug },
      select: { id: true, slug: true, isActive: true },
    });
    if (!channel || !channel.isActive) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Channel not found.' });
    }

    const existing = await prisma.communityChannelFollow.findUnique({
      where: { userId_channelId: { userId: viewer.userId, channelId: channel.id } },
    });
    const desired = following !== undefined ? following : !existing;

    if (desired && !existing) {
      await prisma.communityChannelFollow.create({
        data: { userId: viewer.userId, channelId: channel.id },
      });
    } else if (!desired && existing) {
      await prisma.communityChannelFollow.delete({ where: { id: existing.id } });
    }

    return res.json({
      channelSlug: channel.slug,
      isFollowing: desired,
      message: desired ? 'Following channel.' : 'Unfollowed channel.',
    });
  } catch (err) {
    return sendError(res, err, 'Failed to update channel follow.');
  }
};

const togglePostFollow = async (req, res) => {
  try {
    const { id: postId } = parseOrThrow(uuidParamSchema, req.params);
    const { following } = parseOrThrow(toggleFollowSchema, req.body || {});
    const viewer = await getCommunityViewerContext(req.user.id);
    assertCanInteract(viewer, { requireProfile: false, requireGuidelines: false });

    const post = await prisma.communityPost.findUnique({
      where: { id: postId },
      select: { id: true, authorId: true, status: true, followCount: true },
    });
    if (!post || !['PUBLISHED', 'PENDING_REVIEW'].includes(post.status)) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Discussion not found.' });
    }
    if (post.authorId && viewer.blocks.allExcluded.has(post.authorId)) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Discussion not found.' });
    }
    if (post.status === 'PENDING_REVIEW' && post.authorId !== viewer.userId) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Discussion not found.' });
    }

    const result = await prisma.$transaction(async (tx) => {
      const existing = await tx.communityPostFollow.findUnique({
        where: { userId_postId: { userId: viewer.userId, postId } },
      });
      const desired = following !== undefined ? following : !existing;
      if (desired && !existing) {
        await tx.communityPostFollow.create({ data: { userId: viewer.userId, postId } });
        const up = await tx.communityPost.update({
          where: { id: postId },
          data: { followCount: { increment: 1 } },
          select: { followCount: true },
        });
        return { isFollowing: true, followCount: up.followCount };
      }
      if (!desired && existing) {
        await tx.communityPostFollow.delete({ where: { id: existing.id } });
        const up = await tx.communityPost.update({
          where: { id: postId },
          data: { followCount: { decrement: post.followCount > 0 ? 1 : 0 } },
          select: { followCount: true },
        });
        return { isFollowing: false, followCount: Math.max(0, up.followCount) };
      }
      return { isFollowing: Boolean(existing), followCount: Math.max(0, post.followCount) };
    });

    return res.json({
      postId,
      ...result,
      message: result.isFollowing ? 'Following discussion.' : 'Unfollowed discussion.',
    });
  } catch (err) {
    return sendError(res, err, 'Failed to update discussion follow.');
  }
};

const togglePostSave = async (req, res) => {
  try {
    const { id: postId } = parseOrThrow(uuidParamSchema, req.params);
    const { saved } = parseOrThrow(toggleSaveSchema, req.body || {});
    const viewer = await getCommunityViewerContext(req.user.id);
    assertCanBrowse(viewer);

    const post = await prisma.communityPost.findUnique({
      where: { id: postId },
      select: { id: true, authorId: true, status: true },
    });
    if (!post || post.status !== 'PUBLISHED') {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Discussion not found.' });
    }
    if (post.authorId && viewer.blocks.allExcluded.has(post.authorId)) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Discussion not found.' });
    }

    const existing = await prisma.communitySavedPost.findUnique({
      where: { userId_postId: { userId: viewer.userId, postId } },
    });
    const desired = saved !== undefined ? saved : !existing;

    if (desired && !existing) {
      await prisma.communitySavedPost.create({ data: { userId: viewer.userId, postId } });
    } else if (!desired && existing) {
      await prisma.communitySavedPost.delete({ where: { id: existing.id } });
    }

    return res.json({
      postId,
      isSaved: desired,
      message: desired ? 'Saved discussion.' : 'Removed from saved discussions.',
    });
  } catch (err) {
    return sendError(res, err, 'Failed to save discussion.');
  }
};

const getDiscoveryFeed = async (req, res) => {
  try {
    const { tab, channel: channelSlug, type, cursor, limit } = parseOrThrow(feedQuerySchema, req.query);
    const viewer = await getCommunityViewerContext(req.user.id);
    assertCanBrowse(viewer);

    const decoded = decodeCursor(cursor);
    const excludedAuthors = Array.from(viewer.blocks.allExcluded);
    const filters = [
      {
        OR: [
          { status: 'PUBLISHED' },
          ...(tab === 'recent'
            ? [{ status: { in: ['PENDING_REVIEW', 'REJECTED'] }, authorId: viewer.userId }]
            : []),
        ],
      },
    ];

    if (channelSlug) {
      const ch = await prisma.communityChannel.findUnique({ where: { slug: channelSlug }, select: { id: true } });
      if (!ch) return res.json({ posts: [], hasMore: false, nextCursor: null });
      filters.push({ channelId: ch.id });
    }
    if (type && type !== 'ALL') {
      filters.push({ discussionType: type });
    }
    if (excludedAuthors.length > 0) {
      filters.push({ OR: [{ authorId: null }, { authorId: { notIn: excludedAuthors } }] });
    }

    if (tab === 'unanswered') {
      filters.push({ replyCount: 0, status: 'PUBLISHED' });
    } else if (tab === 'saved') {
      const savedRows = await prisma.communitySavedPost.findMany({
        where: { userId: viewer.userId },
        select: { postId: true },
      });
      const ids = savedRows.map((s) => s.postId);
      if (ids.length === 0) return res.json({ posts: [], hasMore: false, nextCursor: null });
      filters.push({ id: { in: ids } });
    } else if (tab === 'following') {
      const [followedPosts, followedChannels] = await Promise.all([
        prisma.communityPostFollow.findMany({
          where: { userId: viewer.userId },
          select: { postId: true },
        }),
        prisma.communityChannelFollow.findMany({
          where: { userId: viewer.userId },
          select: { channelId: true },
        }),
      ]);
      const pIds = followedPosts.map((f) => f.postId);
      const cIds = followedChannels.map((f) => f.channelId);
      if (pIds.length === 0 && cIds.length === 0) {
        return res.json({ posts: [], hasMore: false, nextCursor: null });
      }
      filters.push({
        OR: [
          ...(pIds.length > 0 ? [{ id: { in: pIds } }] : []),
          ...(cIds.length > 0 ? [{ channelId: { in: cIds } }] : []),
        ],
      });
    }

    if (decoded) {
      filters.push({
        OR: [
          { createdAt: { lt: decoded.createdAt } },
          { createdAt: decoded.createdAt, id: { lt: decoded.id } },
        ],
      });
    }

    const orderBy =
      tab === 'most_helpful'
        ? [{ helpfulCount: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }]
        : [{ isPinned: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }];

    const rows = await prisma.communityPost.findMany({
      where: { AND: filters },
      orderBy,
      take: limit + 1,
      include: {
        channel: { select: { slug: true, name: true, isActive: true } },
        author: { select: COMMUNITY_AUTHOR_SELECT },
      },
    });

    const hasMore = rows.length > limit;
    const items = hasMore ? rows.slice(0, limit) : rows;
    const postIds = items.map((p) => p.id);
    const [{ postReactions, postMyReactions }, stateSets] = await Promise.all([
      loadReactionMaps({ postIds, viewerUserId: viewer.userId }),
      loadPostStateSets(postIds, viewer.userId),
    ]);

    const serialized = items.map((p) =>
      serializePostDto(p, viewer, postReactions.get(p.id) || {}, postMyReactions.get(p.id) || [], {
        isFollowing: stateSets.followedIds.has(p.id),
        isSaved: stateSets.savedIds.has(p.id),
      })
    );

    const lastItem = items[items.length - 1];
    return res.json({
      tab,
      posts: serialized,
      hasMore,
      nextCursor: hasMore && lastItem ? encodeCursor(lastItem.createdAt, lastItem.id) : null,
    });
  } catch (err) {
    return sendError(res, err, 'Failed to load Community feed.');
  }
};

const getReflectionCandidates = async (req, res) => {
  try {
    const viewer = await getCommunityViewerContext(req.user.id, { includeBlocks: false });
    assertCanInteract(viewer, { requireProfile: false, requireGuidelines: false });
    const trades = await listReflectionCandidates(viewer.userId, { limit: 20 });
    return res.json({ trades });
  } catch (err) {
    return sendError(res, err, 'Unable to load journal trades for reflection.');
  }
};

const previewReflectionCard = async (req, res) => {
  try {
    const parsed = parseOrThrow(reflectionInputSchema, req.body);
    const viewer = await getCommunityViewerContext(req.user.id, { includeBlocks: false });
    assertCanInteract(viewer, { requireProfile: false, requireGuidelines: false });
    const card = await buildSafeReflectionCard({
      userId: viewer.userId,
      ...parsed,
    });
    return res.json({ card });
  } catch (err) {
    return sendError(res, err, 'Unable to build reflection preview.');
  }
};

module.exports = {
  COMMUNITY_AUTHOR_SELECT,
  requireCommunityEnabled,
  communityPostLimiter,
  communityReplyLimiter,
  communityReactionLimiter,
  communityReportLimiter,
  communityUsernameLimiter,
  communitySearchLimiter,
  communityStreamLimiter,
  sendError,
  parseOrThrow,
  getCommunityStatus,
  streamCommunity,
  getMe,
  checkUsername,
  updateMyProfile,
  acceptGuidelines,
  updateMyNotificationPrefs,
  getPublicUserProfile,
  listChannels,
  toggleChannelMute,
  toggleChannelFollow,
  markChannelRead,
  listChannelPosts,
  getDiscoveryFeed,
  createPost,
  getPostById,
  updatePost,
  deletePost,
  togglePostLock,
  togglePostFollow,
  togglePostSave,
  createReply,
  updateReply,
  deleteReply,
  toggleReaction,
  createReport,
  searchCommunity,
  listBlocks,
  blockMember,
  unblockMember,
  suggestMentions,
  getReflectionCandidates,
  previewReflectionCard,
  serializePostDto,
  serializeReplyDto,
};
