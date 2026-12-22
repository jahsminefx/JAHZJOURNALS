const prisma = require('../../config/prisma');
const {
  validateUsername,
  USERNAME_CHANGE_COOLDOWN_DAYS,
  sanitizeCommunityText,
} = require('../../validation/communitySchemas');

const ACTIVE_MENTOR_SELECT = {
  id: true,
  name: true,
  avatarUrl: true,
  role: true,
  subscriptionPlan: true,
  subscriptionStatus: true,
  isDisabled: true,
  emailVerified: true,
  createdAt: true,
  communityProfile: {
    select: {
      id: true,
      username: true,
      usernameNormalized: true,
      displayPreference: true,
      bio: true,
      usernameChangedAt: true,
      createdAt: true,
    },
  },
  communityMembership: {
    select: {
      communityRole: true,
      accessStatus: true,
    },
  },
};

/**
 * Determines whether a user currently holds active mentor badge eligibility.
 * Does NOT expose cohort membership, students, pricing, or internal roles.
 */
const hasActiveMentorBadge = (user) => {
  if (!user || user.isDisabled) return false;
  const role = String(user.role || '').toUpperCase();
  const plan = String(user.subscriptionPlan || '').toUpperCase();
  const status = String(user.subscriptionStatus || '').toUpperCase();
  return (role === 'MENTOR' || plan === 'MENTOR') && status === 'ACTIVE';
};

/**
 * Resolves the approved public display name strictly honoring privacy preference.
 * Never returns email, phone number, balances, tokens, or internal fields.
 */
const resolvePublicDisplayName = (user, profile) => {
  if (!user || user.isDisabled) {
    return 'Deleted member';
  }
  const safeUsername = profile?.username || null;
  if (profile?.displayPreference === 'REAL_NAME') {
    const cleanName = typeof user.name === 'string' ? sanitizeCommunityText(user.name).slice(0, 60) : '';
    if (cleanName && !cleanName.includes('@')) {
      return cleanName;
    }
  }
  return safeUsername || 'Community Member';
};

/**
 * Resolves the ordered list of approved public Community badges for a member.
 * Supports stacking (e.g. a Mentor who is also an assigned Moderator sees both Mod & Mentor).
 * Never exposes private roles (TRADER, STUDENT, SUPPORT, ADMIN without super-admin authority),
 * cohorts, or subscription billing details.
 */
const resolvePublicBadges = (user) => {
  if (!user || user.isDisabled) return [];
  const badges = [];
  const role = String(user.role || '').toUpperCase();
  if (role === 'SUPER_ADMIN') {
    badges.push({ type: 'ADMIN', label: 'Admin' });
  }
  if (user.communityMembership?.communityRole === 'MODERATOR') {
    badges.push({ type: 'MODERATOR', label: 'Mod' });
  }
  if (hasActiveMentorBadge(user)) {
    badges.push({ type: 'MENTOR', label: 'Verified Mentor' });
  }
  return badges;
};

/**
 * Serializes a minimal, privacy-safe public author DTO for posts/replies/mentions.
 * Guarantees no email, phone, account balance, subscription, cohort, or role permissions leak.
 */
const serializePublicAuthor = (user) => {
  if (!user || user.isDisabled) {
    return {
      displayName: 'Deleted member',
      username: null,
      avatarUrl: null,
      badge: null,
      badges: [],
      isDeleted: true,
    };
  }

  const profile = user.communityProfile || null;
  const badges = resolvePublicBadges(user);

  return {
    displayName: resolvePublicDisplayName(user, profile),
    username: profile?.username || null,
    avatarUrl: user.avatarUrl || null,
    badge: badges[0] || null,
    badges,
    isDeleted: false,
  };
};

/**
 * Serializes a privacy-safe public profile for /u/:username.
 */
const serializePublicProfile = (user, { isSelf = false, isBlockedByMe = false } = {}) => {
  if (!user || user.isDisabled || !user.communityProfile) {
    return null;
  }

  const profile = user.communityProfile;
  const badges = resolvePublicBadges(user);
  const base = {
    username: profile.username,
    displayName: resolvePublicDisplayName(user, profile),
    avatarUrl: user.avatarUrl || null,
    bio: profile.bio || '',
    badge: badges[0] || null,
    badges,
    joinedAt: profile.createdAt || user.createdAt,
    isSelf,
    isBlockedByMe,
  };

  return base;
};

/**
 * Computes username cooldown eligibility (30-day rule).
 */
const getUsernameChangeEligibility = (profile, now = new Date()) => {
  if (!profile || !profile.usernameChangedAt) {
    return { canChange: true, nextAllowedAt: null, daysRemaining: 0 };
  }
  const cooldownMs = USERNAME_CHANGE_COOLDOWN_DAYS * 24 * 60 * 60 * 1000;
  const nextMs = new Date(profile.usernameChangedAt).getTime() + cooldownMs;
  const nowMs = now.getTime();
  if (nowMs >= nextMs) {
    return { canChange: true, nextAllowedAt: null, daysRemaining: 0 };
  }
  const daysRemaining = Math.max(1, Math.ceil((nextMs - nowMs) / (24 * 60 * 60 * 1000)));
  return {
    canChange: false,
    nextAllowedAt: new Date(nextMs).toISOString(),
    daysRemaining,
  };
};

/**
 * Checks whether a username is available (format, reserved names, active profiles, history table).
 * Only a verified DB SUPER_ADMIN account may pass the SUPER_ADMIN_ALLOWED_USERNAMES exception.
 */
const checkUsernameAvailability = async (rawUsername, currentUserId = null, db = prisma) => {
  let allowSuperAdminReserved = false;
  if (currentUserId) {
    const caller = await db.user.findUnique({
      where: { id: currentUserId },
      select: { role: true, isDisabled: true },
    });
    allowSuperAdminReserved = Boolean(
      caller && !caller.isDisabled && String(caller.role || '').toUpperCase() === 'SUPER_ADMIN'
    );
  }

  const validation = validateUsername(rawUsername, { allowSuperAdminReserved });
  if (!validation.valid) {
    const code = /reserved/i.test(validation.error || '') ? 'USERNAME_RESERVED' : 'INVALID_USERNAME';
    return { available: false, reason: validation.error, code };
  }

  const { usernameNormalized } = validation;

  const existingProfile = await db.communityProfile.findUnique({
    where: { usernameNormalized },
    select: { userId: true },
  });

  if (existingProfile) {
    if (currentUserId && existingProfile.userId === currentUserId) {
      return { available: true, isCurrent: true, username: validation.username, usernameNormalized };
    }
    return { available: false, reason: 'That username is already taken.', code: 'USERNAME_TAKEN' };
  }

  const reservedHistory = await db.communityUsernameHistory.findUnique({
    where: { usernameNormalized },
    select: { userId: true },
  });

  if (reservedHistory && (!currentUserId || reservedHistory.userId !== currentUserId)) {
    return {
      available: false,
      reason: 'That username is reserved from prior use and cannot be claimed.',
      code: 'USERNAME_RESERVED',
    };
  }

  return { available: true, isCurrent: false, username: validation.username, usernameNormalized };
};

/**
 * Atomically creates or updates a user's Community profile, enforcing:
 * - Uniqueness (case-insensitive)
 * - Reserved/history protection
 * - 30-day username change cooldown
 * - Reservation of old username on change
 * - Safe real-name fallback
 */
const upsertCommunityProfile = async ({
  userId,
  username,
  displayPreference,
  bio,
  now = new Date(),
  db = prisma,
}) => {
  return db.$transaction(async (tx) => {
    const user = await tx.user.findUnique({
      where: { id: userId },
      select: { id: true, name: true, role: true, emailVerified: true, isDisabled: true },
    });

    if (!user || user.isDisabled) {
      const err = new Error('Account not found.');
      err.statusCode = 404;
      throw err;
    }

    const isSuperAdmin = String(user.role || '').toUpperCase() === 'SUPER_ADMIN';

    const existing = await tx.communityProfile.findUnique({
      where: { userId },
    });

    // Resolve desired display preference safely
    let nextDisplayPref = displayPreference || existing?.displayPreference || 'USERNAME';
    if (nextDisplayPref === 'REAL_NAME') {
      const cleanName = typeof user.name === 'string' ? sanitizeCommunityText(user.name) : '';
      if (!cleanName || cleanName.includes('@')) {
        nextDisplayPref = 'USERNAME';
      }
    }

    const nextBio = bio !== undefined ? (bio === null || bio === '' ? null : bio) : existing?.bio ?? null;

    // Creating a profile for the first time requires a username
    if (!existing) {
      if (!username) {
        const err = new Error('Please choose a username to set up your Community profile.');
        err.statusCode = 400;
        err.code = 'USERNAME_REQUIRED';
        throw err;
      }

      const availability = await checkUsernameAvailability(username, userId, tx);
      if (!availability.available) {
        const err = new Error(availability.reason);
        err.statusCode = 409;
        err.code = availability.code;
        throw err;
      }

      // If this user previously held this username in history (rare), release their own history row
      await tx.communityUsernameHistory.deleteMany({
        where: { userId, usernameNormalized: availability.usernameNormalized },
      });

      return tx.communityProfile.create({
        data: {
          userId,
          username: availability.username,
          usernameNormalized: availability.usernameNormalized,
          displayPreference: nextDisplayPref,
          bio: nextBio,
          usernameChangedAt: now,
        },
      });
    }

    // Updating an existing profile
    const updateData = {
      displayPreference: nextDisplayPref,
      bio: nextBio,
    };

    if (username !== undefined) {
      const validation = validateUsername(username, { allowSuperAdminReserved: isSuperAdmin });
      if (!validation.valid) {
        const err = new Error(validation.error);
        err.statusCode = 400;
        err.code = /reserved/i.test(validation.error || '') ? 'USERNAME_RESERVED' : 'INVALID_USERNAME';
        throw err;
      }

      const changingNormalized = validation.usernameNormalized !== existing.usernameNormalized;
      const changingCasingOnly = !changingNormalized && validation.username !== existing.username;

      if (changingNormalized) {
        const eligibility = getUsernameChangeEligibility(existing, now);
        if (!eligibility.canChange) {
          const err = new Error(
            `You can change your username once every ${USERNAME_CHANGE_COOLDOWN_DAYS} days. Please try again in ${eligibility.daysRemaining} day${eligibility.daysRemaining === 1 ? '' : 's'}.`
          );
          err.statusCode = 429;
          err.code = 'USERNAME_COOLDOWN';
          err.nextAllowedAt = eligibility.nextAllowedAt;
          throw err;
        }

        const availability = await checkUsernameAvailability(username, userId, tx);
        if (!availability.available) {
          const err = new Error(availability.reason);
          err.statusCode = 409;
          err.code = availability.code;
          throw err;
        }

        // Reserve old username permanently in history table so others cannot impersonate
        await tx.communityUsernameHistory.upsert({
          where: { usernameNormalized: existing.usernameNormalized },
          update: {
            userId,
            username: existing.username,
            reason: 'USERNAME_CHANGE',
          },
          create: {
            userId,
            username: existing.username,
            usernameNormalized: existing.usernameNormalized,
            reason: 'USERNAME_CHANGE',
          },
        });

        // If reclaiming their own previously reserved username after cooldown, remove that history row
        await tx.communityUsernameHistory.deleteMany({
          where: { userId, usernameNormalized: validation.usernameNormalized },
        });

        updateData.username = validation.username;
        updateData.usernameNormalized = validation.usernameNormalized;
        updateData.usernameChangedAt = now;
      } else if (changingCasingOnly) {
        updateData.username = validation.username;
      }
    }

    return tx.communityProfile.update({
      where: { userId },
      data: updateData,
    });
  });
};

/**
 * Reserves a user's current username in history before account deletion so nobody immediately impersonates them.
 */
const reserveUsernameOnAccountDeletion = async (userId, db = prisma) => {
  try {
    const profile = await db.communityProfile.findUnique({
      where: { userId },
      select: { username: true, usernameNormalized: true },
    });
    if (!profile) return;
    await db.communityUsernameHistory.upsert({
      where: { usernameNormalized: profile.usernameNormalized },
      update: { userId: null, username: profile.username, reason: 'ACCOUNT_DELETED' },
      create: {
        userId: null,
        username: profile.username,
        usernameNormalized: profile.usernameNormalized,
        reason: 'ACCOUNT_DELETED',
      },
    });
  } catch (err) {
    console.warn('[Community] Failed to reserve username on deletion:', err?.message);
  }
};

/**
 * Resolves exact normalized @username mentions into active, non-blocked, eligible user IDs.
 * Never permits arbitrary user-ID mentions.
 */
const resolveMentionedUserIds = async ({
  usernamesNormalized = [],
  authorId,
  blockedUserIds = new Set(),
  db = prisma,
}) => {
  if (!Array.isArray(usernamesNormalized) || usernamesNormalized.length === 0) {
    return [];
  }

  const profiles = await db.communityProfile.findMany({
    where: {
      usernameNormalized: { in: usernamesNormalized },
      user: {
        isDisabled: false,
      },
    },
    select: {
      userId: true,
      usernameNormalized: true,
    },
  });

  const resolved = [];
  const seen = new Set();
  for (const p of profiles) {
    if (p.userId === authorId) continue;
    if (blockedUserIds.has(p.userId)) continue;
    if (!seen.has(p.userId)) {
      seen.add(p.userId);
      resolved.push(p.userId);
    }
  }
  return resolved;
};

module.exports = {
  ACTIVE_MENTOR_SELECT,
  hasActiveMentorBadge,
  resolvePublicDisplayName,
  serializePublicAuthor,
  serializePublicProfile,
  getUsernameChangeEligibility,
  checkUsernameAvailability,
  upsertCommunityProfile,
  reserveUsernameOnAccountDeletion,
  resolveMentionedUserIds,
};
