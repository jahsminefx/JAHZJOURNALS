const prisma = require('../../config/prisma');
const {
  isCommunityEnabled,
  getCommunityFlagStatus,
  normalizeCommunityRolloutMode,
} = require('../../config/featureFlags');

const COMMUNITY_SETTINGS_KEY = 'COMMUNITY_SETTINGS';

const DEFAULT_COMMUNITY_SETTINGS = {
  enabled: false,
  rolloutMode: 'OFF', // OFF | ADMIN_ONLY | ALLOWLIST_BETA | ALL_VERIFIED_USERS
  moderationVisibility: 'MOD_AND_ADMIN', // MOD_AND_ADMIN | SUPER_ADMIN_ONLY
  newAccountCooldownHours: 0,
  newMemberReviewThreshold: 2,
  editWindowMinutes: 15,
  maxPostsPerHour: 10,
  maxRepliesPerHour: 30,
};

const DEFAULT_COMMUNITY_CHANNELS = [
  {
    slug: 'general-trading-discussion',
    name: 'General Trading Discussion',
    description: 'Market structure, macro context, and peer trading conversations.',
    icon: 'MessageSquare',
    sortOrder: 1,
    isDefault: true,
  },
  {
    slug: 'journaling-trade-review',
    name: 'Journaling & Trade Review',
    description: 'Share review habits, tagging systems, and process lessons from your journal.',
    icon: 'BookOpen',
    sortOrder: 2,
    isDefault: false,
  },
  {
    slug: 'risk-discipline',
    name: 'Risk & Discipline',
    description: 'Position sizing, drawdown rules, risk buffers, and sticking to your plan.',
    icon: 'ShieldCheck',
    sortOrder: 3,
    isDefault: false,
  },
  {
    slug: 'trading-psychology',
    name: 'Trading Psychology',
    description: 'Managing FOMO, hesitation, tilt, patience, and building emotional consistency.',
    icon: 'Brain',
    sortOrder: 4,
    isDefault: false,
  },
  {
    slug: 'prop-firm-preparation',
    name: 'Prop Firm Preparation',
    description: 'Challenge pacing, consistency rules, funded account habits, and payout planning.',
    icon: 'Award',
    sortOrder: 5,
    isDefault: false,
  },
  {
    slug: 'platform-help',
    name: 'Platform Help',
    description: 'Questions about JAHZJOURNALS workflows, reviews, calculators, and settings.',
    icon: 'HelpCircle',
    sortOrder: 6,
    isDefault: false,
  },
];

let cachedSettings = null;
let lastFetchAt = 0;
const CACHE_TTL_MS = 10000;

const invalidateCommunityConfigCache = () => {
  cachedSettings = null;
  lastFetchAt = 0;
};

const getCommunityRuntimeSettings = async ({ forceRefresh = false } = {}) => {
  const now = Date.now();
  if (!forceRefresh && cachedSettings && now - lastFetchAt < CACHE_TTL_MS) {
    return cachedSettings;
  }

  try {
    const row = await prisma.systemConfig.findUnique({
      where: { key: COMMUNITY_SETTINGS_KEY },
    });
    const raw = row && row.value && typeof row.value === 'object' ? row.value : {};
    const normalizedRollout =
      normalizeCommunityRolloutMode(raw.rolloutMode) ||
      (raw.enabled === true ? 'ALL_VERIFIED_USERS' : 'OFF');
    cachedSettings = {
      enabled: raw.enabled === true || normalizedRollout === 'ALL_VERIFIED_USERS',
      rolloutMode: normalizedRollout,
      moderationVisibility:
        raw.moderationVisibility === 'SUPER_ADMIN_ONLY' ? 'SUPER_ADMIN_ONLY' : 'MOD_AND_ADMIN',
      newAccountCooldownHours:
        Number.isInteger(Number(raw.newAccountCooldownHours)) && Number(raw.newAccountCooldownHours) >= 0
          ? Number(raw.newAccountCooldownHours)
          : 0,
      newMemberReviewThreshold:
        Number.isInteger(Number(raw.newMemberReviewThreshold)) && Number(raw.newMemberReviewThreshold) >= 0
          ? Math.min(5, Number(raw.newMemberReviewThreshold))
          : 2,
      editWindowMinutes:
        Number.isInteger(Number(raw.editWindowMinutes)) && Number(raw.editWindowMinutes) >= 5
          ? Math.min(120, Number(raw.editWindowMinutes))
          : 15,
      maxPostsPerHour:
        Number.isInteger(Number(raw.maxPostsPerHour)) && Number(raw.maxPostsPerHour) >= 1
          ? Math.min(60, Number(raw.maxPostsPerHour))
          : 10,
      maxRepliesPerHour:
        Number.isInteger(Number(raw.maxRepliesPerHour)) && Number(raw.maxRepliesPerHour) >= 1
          ? Math.min(200, Number(raw.maxRepliesPerHour))
          : 30,
    };
    lastFetchAt = now;
  } catch (err) {
    console.error('[Community Config] Failed to load runtime settings:', err?.message);
    return { ...DEFAULT_COMMUNITY_SETTINGS };
  }

  return cachedSettings;
};

const saveCommunityRuntimeSettings = async (updates, updatedBy) => {
  const current = await getCommunityRuntimeSettings({ forceRefresh: true });
  const next = {
    ...current,
    ...updates,
  };
  if (updates.rolloutMode !== undefined) {
    const mode = normalizeCommunityRolloutMode(updates.rolloutMode) || 'OFF';
    next.rolloutMode = mode;
    next.enabled = mode === 'ALL_VERIFIED_USERS';
  } else if (updates.enabled !== undefined) {
    next.enabled = Boolean(updates.enabled);
    next.rolloutMode = next.enabled ? 'ALL_VERIFIED_USERS' : 'OFF';
  }

  await prisma.systemConfig.upsert({
    where: { key: COMMUNITY_SETTINGS_KEY },
    update: {
      value: next,
      updatedBy: updatedBy || null,
    },
    create: {
      key: COMMUNITY_SETTINGS_KEY,
      value: next,
      updatedBy: updatedBy || null,
    },
  });

  invalidateCommunityConfigCache();
  return next;
};

const loadUserCommunityMembership = async (user) => {
  if (!user?.id) return null;
  if (user.communityMembership) return user.communityMembership;
  try {
    return await prisma.communityMembership.findUnique({
      where: { userId: user.id },
      select: { communityRole: true, isBetaAllowlisted: true, accessStatus: true },
    });
  } catch {
    return null;
  }
};

const getEffectiveCommunityStatus = async (user = null) => {
  const [runtime, membership] = await Promise.all([
    getCommunityRuntimeSettings(),
    loadUserCommunityMembership(user),
  ]);
  const flag = getCommunityFlagStatus(user, runtime, membership);
  return {
    ...flag,
    settings: runtime,
  };
};

const isCommunityEnabledForUser = async (user = null) => {
  const [runtime, membership] = await Promise.all([
    getCommunityRuntimeSettings(),
    loadUserCommunityMembership(user),
  ]);
  return isCommunityEnabled(user, runtime, membership);
};

/**
 * Idempotently seeds the 6 initial Community channels without duplicating or clobbering edits.
 */
const seedDefaultCommunityChannels = async (db = prisma) => {
  let created = 0;
  let existing = 0;

  for (const ch of DEFAULT_COMMUNITY_CHANNELS) {
    const found = await db.communityChannel.findUnique({
      where: { slug: ch.slug },
      select: { id: true },
    });
    if (found) {
      existing += 1;
      continue;
    }
    await db.communityChannel.create({
      data: {
        slug: ch.slug,
        name: ch.name,
        description: ch.description,
        icon: ch.icon,
        sortOrder: ch.sortOrder,
        isDefault: ch.isDefault,
        isActive: true,
        isLocked: false,
      },
    });
    created += 1;
  }

  return { created, existing, total: DEFAULT_COMMUNITY_CHANNELS.length };
};

module.exports = {
  COMMUNITY_SETTINGS_KEY,
  DEFAULT_COMMUNITY_SETTINGS,
  DEFAULT_COMMUNITY_CHANNELS,
  invalidateCommunityConfigCache,
  getCommunityRuntimeSettings,
  saveCommunityRuntimeSettings,
  getEffectiveCommunityStatus,
  isCommunityEnabledForUser,
  seedDefaultCommunityChannels,
};
