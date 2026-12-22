const prisma = require('../../config/prisma');
const { getCommunityRuntimeSettings } = require('./communityConfigService');
const { GUIDELINES_VERSION } = require('../../validation/communitySchemas');

/**
 * Fetches mutual block set for a user (users I blocked + users who blocked me).
 * Used to guarantee blocked users cannot see, search, mention, or notify each other.
 */
const getMutualBlockSets = async (userId, db = prisma) => {
  if (!userId) {
    return { blockedByMe: new Set(), blockedMe: new Set(), allExcluded: new Set() };
  }

  const rows = await db.communityBlock.findMany({
    where: {
      OR: [{ blockerId: userId }, { blockedId: userId }],
    },
    select: { blockerId: true, blockedId: true },
  });

  const blockedByMe = new Set();
  const blockedMe = new Set();
  const allExcluded = new Set();

  for (const row of rows) {
    if (row.blockerId === userId) {
      blockedByMe.add(row.blockedId);
      allExcluded.add(row.blockedId);
    }
    if (row.blockedId === userId) {
      blockedMe.add(row.blockerId);
      allExcluded.add(row.blockerId);
    }
  }

  return { blockedByMe, blockedMe, allExcluded };
};

/**
 * Builds the authoritative Community viewer context from the database on every request.
 * Never mutates User.role — Community permissions live strictly in CommunityMembership.
 */
const getCommunityViewerContext = async (userId, { includeBlocks = true, db = prisma } = {}) => {
  if (!userId) return null;

  const [user, membership, profile, activeMute, runtimeSettings, blocks] = await Promise.all([
    db.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        name: true,
        role: true,
        avatarUrl: true,
        emailVerified: true,
        isDisabled: true,
        subscriptionPlan: true,
        subscriptionStatus: true,
        createdAt: true,
      },
    }),
    db.communityMembership.findUnique({
      where: { userId },
    }),
    db.communityProfile.findUnique({
      where: { userId },
    }),
    db.communityMute.findFirst({
      where: {
        userId,
        isActive: true,
      },
      orderBy: { createdAt: 'desc' },
    }),
    getCommunityRuntimeSettings(),
    includeBlocks ? getMutualBlockSets(userId, db) : Promise.resolve({ blockedByMe: new Set(), blockedMe: new Set(), allExcluded: new Set() }),
  ]);

  if (!user || user.isDisabled) {
    return null;
  }

  const now = new Date();
  const platformRole = String(user.role || 'TRADER').toUpperCase();
  const isSuperAdmin = platformRole === 'SUPER_ADMIN';
  const communityRole = membership?.communityRole || 'MEMBER';

  // Super Admin always has full Community config & moderation power.
  // Admin, Mentor, Support, Trader, Student must be explicitly assigned MODERATOR in CommunityMembership!
  const isExplicitModerator = communityRole === 'MODERATOR';
  const isModerator = isSuperAdmin || isExplicitModerator;

  // Check moderation queue visibility rule configured by Super Admin
  const canViewModerationQueue = isSuperAdmin
    ? true
    : runtimeSettings.moderationVisibility === 'SUPER_ADMIN_ONLY'
      ? false
      : isExplicitModerator;

  // Evaluate access status (auto-expire temporary suspension)
  let accessStatus = membership?.accessStatus || 'ACTIVE';
  let suspendedUntil = membership?.suspendedUntil || null;
  if (accessStatus === 'SUSPENDED' && suspendedUntil && new Date(suspendedUntil).getTime() <= now.getTime()) {
    accessStatus = 'ACTIVE';
    suspendedUntil = null;
    await db.communityMembership
      .update({
        where: { userId },
        data: { accessStatus: 'ACTIVE', suspendedUntil: null },
      })
      .catch(() => {});
  }

  // Super Admin cannot be locked out of Community moderation by accidental state
  if (isSuperAdmin) {
    accessStatus = 'ACTIVE';
  }

  // Evaluate mute (auto-expire temporary mute)
  let isMuted = false;
  let muteExpiresAt = null;
  let muteReason = null;
  if (!isSuperAdmin && activeMute) {
    if (activeMute.expiresAt && new Date(activeMute.expiresAt).getTime() <= now.getTime()) {
      await db.communityMute
        .update({
          where: { id: activeMute.id },
          data: { isActive: false, unmutedAt: now },
        })
        .catch(() => {});
    } else {
      isMuted = true;
      muteExpiresAt = activeMute.expiresAt || null;
      muteReason = activeMute.reason || 'Temporarily muted by moderation.';
    }
  }

  const isBanned = accessStatus === 'BANNED';
  const isSuspended = accessStatus === 'SUSPENDED';
  const isBlockedFromAccess = isBanned || isSuspended;
  const isEmailVerified = Boolean(user.emailVerified) || isSuperAdmin;
  const hasProfile = Boolean(profile);
  const guidelinesAccepted =
    Boolean(membership?.guidelinesAcceptedAt) && membership?.guidelinesVersion === GUIDELINES_VERSION;

  const canBrowse = !isBlockedFromAccess;
  const canInteract = canBrowse && isEmailVerified && !isMuted && hasProfile && guidelinesAccepted;

  const approvedContributionsCount = Number(membership?.approvedContributionsCount || 0);
  const reviewThreshold =
    Number.isInteger(Number(runtimeSettings?.newMemberReviewThreshold)) &&
    Number(runtimeSettings?.newMemberReviewThreshold) >= 0
      ? Number(runtimeSettings.newMemberReviewThreshold)
      : 2;
  const isExemptFromReview = isSuperAdmin || isExplicitModerator;
  const requiresReview = !isExemptFromReview && approvedContributionsCount < reviewThreshold;

  return {
    userId: user.id,
    user,
    profile,
    membership,
    platformRole,
    communityRole,
    isSuperAdmin,
    isModerator,
    isExplicitModerator,
    canViewModerationQueue,
    accessStatus,
    publicStatusMessage: membership?.publicStatusMessage || null,
    suspendedUntil,
    isBanned,
    isSuspended,
    isBlockedFromAccess,
    isMuted,
    muteExpiresAt,
    muteReason,
    isEmailVerified,
    hasProfile,
    guidelinesAccepted,
    approvedContributionsCount,
    reviewThreshold,
    requiresReview,
    isBetaAllowlisted: Boolean(membership?.isBetaAllowlisted),
    canBrowse,
    canInteract,
    runtimeSettings,
    blocks,
  };
};

/**
 * Ensures the caller has browsing access (not suspended/banned).
 */
const assertCanBrowse = (viewer) => {
  if (!viewer) {
    const err = new Error('Please sign in to access the JAHZJOURNALS Community.');
    err.statusCode = 401;
    err.code = 'AUTH_REQUIRED';
    throw err;
  }
  if (viewer.isBanned) {
    const err = new Error(
      viewer.publicStatusMessage || 'Your Community access has been permanently suspended. Contact Support if you wish to appeal.'
    );
    err.statusCode = 403;
    err.code = 'COMMUNITY_BANNED';
    throw err;
  }
  if (viewer.isSuspended) {
    const untilText = viewer.suspendedUntil
      ? ` until ${new Date(viewer.suspendedUntil).toUTCString()}`
      : '';
    const err = new Error(
      viewer.publicStatusMessage || `Your Community access is temporarily suspended${untilText}. Contact Support if you wish to appeal.`
    );
    err.statusCode = 403;
    err.code = 'COMMUNITY_SUSPENDED';
    throw err;
  }
};

/**
 * Ensures the caller can post, reply, react, or report.
 */
const assertCanInteract = (viewer, { requireGuidelines = true, requireProfile = true, allowWhenMuted = false } = {}) => {
  assertCanBrowse(viewer);

  if (!viewer.isEmailVerified) {
    const err = new Error('Please verify your email address before participating in the Community.');
    err.statusCode = 403;
    err.code = 'EMAIL_VERIFICATION_REQUIRED';
    throw err;
  }

  if (!allowWhenMuted && viewer.isMuted) {
    const untilText = viewer.muteExpiresAt
      ? ` until ${new Date(viewer.muteExpiresAt).toUTCString()}`
      : '';
    const err = new Error(
      `You are currently muted in Community${untilText}. You can still browse discussions while muted.`
    );
    err.statusCode = 403;
    err.code = 'COMMUNITY_MUTED';
    throw err;
  }

  if (requireProfile && !viewer.hasProfile) {
    const err = new Error('Please choose your Community username before interacting.');
    err.statusCode = 403;
    err.code = 'COMMUNITY_PROFILE_REQUIRED';
    throw err;
  }

  if (requireGuidelines && !viewer.guidelinesAccepted) {
    const err = new Error('Please review and accept the Community Guidelines before posting.');
    err.statusCode = 403;
    err.code = 'GUIDELINES_REQUIRED';
    throw err;
  }
};

/**
 * Enforces moderation capability strictly on server.
 */
const assertCanModerate = (viewer, { requireSuperAdmin = false, requireQueueVisibility = false } = {}) => {
  if (!viewer) {
    const err = new Error('Authentication required.');
    err.statusCode = 401;
    err.code = 'AUTH_REQUIRED';
    throw err;
  }
  if (requireSuperAdmin && !viewer.isSuperAdmin) {
    const err = new Error('Only a Super Admin can manage Community configuration and moderators.');
    err.statusCode = 403;
    err.code = 'SUPER_ADMIN_REQUIRED';
    throw err;
  }
  if (!viewer.isModerator) {
    const err = new Error('You do not have Community moderation permissions.');
    err.statusCode = 403;
    err.code = 'MODERATION_ACCESS_REQUIRED';
    throw err;
  }
  if (requireQueueVisibility && !viewer.canViewModerationQueue) {
    const err = new Error('Moderation queue visibility is currently restricted to Super Admins.');
    err.statusCode = 403;
    err.code = 'MODERATION_QUEUE_RESTRICTED';
    throw err;
  }
};

module.exports = {
  getMutualBlockSets,
  getCommunityViewerContext,
  assertCanBrowse,
  assertCanInteract,
  assertCanModerate,
};
