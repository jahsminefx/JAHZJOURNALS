/**
 * Runtime Feature Flags for Safe Dark-Launch & Rollback
 */

const normalizeFlagValue = (value) => String(value ?? '').trim().toLowerCase();

const parseAllowlist = () => String(process.env.ACCOUNT_TRANSACTIONS_ALLOWLIST || '')
  .split(',')
  .map((item) => item.trim().toLowerCase())
  .filter(Boolean);

const getAccountTransactionsFlagMode = () => {
  const raw = normalizeFlagValue(process.env.ACCOUNT_TRANSACTIONS_ENABLED);
  if (raw === 'false' || raw === '0') return 'DISABLED';
  if (raw === 'true' || raw === '1') return 'ENABLED';
  if (raw === 'admin_only' || raw === 'staging') return 'ADMIN_ONLY';
  return 'ENABLED_DEFAULT';
};

/**
 * Checks whether Account Transactions / Cash Flow ledger is enabled for the given user.
 */
const isAccountTransactionsEnabled = (user = null) => {
  const raw = normalizeFlagValue(process.env.ACCOUNT_TRANSACTIONS_ENABLED);

  if (raw === 'false' || raw === '0') {
    return false;
  }

  if (raw === 'true' || raw === '1') {
    return true;
  }

  if (raw === 'admin_only' || raw === 'staging') {
    if (!user) return false;
    const role = String(user.role || '').toUpperCase();
    if (role === 'ADMIN' || role === 'SUPER_ADMIN') {
      return true;
    }

    const allowlist = parseAllowlist();
    if (allowlist.length === 0) return false;

    const userId = String(user.id || '').trim().toLowerCase();
    const userEmail = String(user.email || '').trim().toLowerCase();
    return Boolean((userId && allowlist.includes(userId)) || (userEmail && allowlist.includes(userEmail)));
  }

  // Enabled by default across environments; set ACCOUNT_TRANSACTIONS_ENABLED=false to roll back cleanly
  return true;
};

/**
 * Express middleware gating Account Transactions write/read endpoints by feature flag.
 */
const requireAccountTransactionsEnabled = (req, res, next) => {
  if (!isAccountTransactionsEnabled(req.user || null)) {
    return res.status(503).json({
      error: 'FEATURE_DISABLED',
      message: 'Account Transactions is currently unavailable.',
    });
  }
  return next();
};

const parseBooleanFlag = (value) => {
  const normalized = normalizeFlagValue(value);
  if (normalized === 'false' || normalized === '0') return false;
  if (normalized === 'true' || normalized === '1') return true;
  return undefined;
};

const isNotificationsV2Enabled = () => {
  const parsed = parseBooleanFlag(process.env.NOTIFICATIONS_V2_ENABLED);
  return parsed !== undefined ? parsed : true;
};

const isNotificationPushEnabled = () => {
  const parsed = parseBooleanFlag(process.env.NOTIFICATION_PUSH_ENABLED);
  return parsed !== undefined ? parsed : true;
};

const isNotificationPushDryRun = () => {
  const parsed = parseBooleanFlag(process.env.NOTIFICATION_PUSH_DRY_RUN);
  return parsed === true;
};

const isNotificationCategoryFeatureEnabled = (category) => {
  if (!isNotificationsV2Enabled()) return false;
  if (!category) return true;
  const envKey = `NOTIF_CATEGORY_${String(category).toUpperCase()}_ENABLED`;
  const parsed = parseBooleanFlag(process.env[envKey]);
  return parsed !== undefined ? parsed : true;
};

const parseCohortDiscussionsAllowlist = () => String(process.env.COHORT_DISCUSSIONS_ALLOWLIST || '')
  .split(',')
  .map((item) => item.trim().toLowerCase())
  .filter(Boolean);

const getCohortDiscussionsFlagMode = () => {
  const raw = normalizeFlagValue(process.env.COHORT_DISCUSSIONS_ENABLED);
  if (raw === 'false' || raw === '0') return 'DISABLED';
  if (raw === 'true' || raw === '1') return 'ENABLED';
  if (raw === 'allowlist' || raw === 'canary') return 'ALLOWLIST';
  if (String(process.env.NODE_ENV || '').toLowerCase() === 'production') return 'ALLOWLIST_DEFAULT';
  return 'ENABLED_DEFAULT';
};

/**
 * Reversible feature gate for Academy Cohort Discussions (v1).
 * - COHORT_DISCUSSIONS_ENABLED=false/0 -> disabled globally
 * - COHORT_DISCUSSIONS_ENABLED=true/1  -> enabled for cohorts unless group.discussionEnabled === false
 * - COHORT_DISCUSSIONS_ENABLED=allowlist/canary (or unset in production) -> enabled only for cohort IDs listed in COHORT_DISCUSSIONS_ALLOWLIST
 * - Unset in development/test -> enabled unless group.discussionEnabled === false
 */
const isCohortDiscussionsEnabled = (cohortId = null, groupRecord = null) => {
  if (groupRecord && groupRecord.discussionEnabled === false) {
    return false;
  }

  const raw = normalizeFlagValue(process.env.COHORT_DISCUSSIONS_ENABLED);
  if (raw === 'false' || raw === '0') {
    return false;
  }
  if (raw === 'true' || raw === '1') {
    return true;
  }

  const isProduction = String(process.env.NODE_ENV || '').toLowerCase() === 'production';
  if (raw === 'allowlist' || raw === 'canary' || isProduction) {
    const allowlist = parseCohortDiscussionsAllowlist();
    if (!cohortId) {
      return allowlist.length > 0;
    }
    return allowlist.includes(String(cohortId).trim().toLowerCase());
  }

  return true;
};

const getCohortDiscussionsFlagStatus = (cohortId = null, groupRecord = null) => ({
  mode: getCohortDiscussionsFlagMode(),
  enabled: isCohortDiscussionsEnabled(cohortId, groupRecord),
  allowlistCount: parseCohortDiscussionsAllowlist().length,
});

const requireCohortDiscussionsEnabled = (req, res, next) => {
  const cohortId = req.params?.groupId || req.body?.mentorGroupId || null;
  if (!isCohortDiscussionsEnabled(cohortId)) {
    return res.status(503).json({
      error: 'FEATURE_DISABLED',
      message: 'Cohort Discussion is currently disabled for this cohort.',
    });
  }
  return next();
};

const COMMUNITY_ROLLOUT_MODES = ['OFF', 'ADMIN_ONLY', 'ALLOWLIST_BETA', 'ALL_VERIFIED_USERS'];

const parseCommunityAllowlist = () => String(process.env.COMMUNITY_ALLOWLIST || '')
  .split(',')
  .map((item) => item.trim().toLowerCase())
  .filter(Boolean);

const normalizeCommunityRolloutMode = (value) => {
  const raw = normalizeFlagValue(value).toUpperCase();
  if (!raw) return null;
  if (raw === 'OFF' || raw === 'FALSE' || raw === '0' || raw === 'DISABLED') return 'OFF';
  if (raw === 'ADMIN_ONLY') return 'ADMIN_ONLY';
  if (raw === 'ALLOWLIST_BETA' || raw === 'ALLOWLIST' || raw === 'STAGING') return 'ALLOWLIST_BETA';
  if (raw === 'ALL_VERIFIED_USERS' || raw === 'TRUE' || raw === '1' || raw === 'ENABLED') return 'ALL_VERIFIED_USERS';
  return null;
};

const getCommunityEnvMode = () => {
  const modeFromRollout = normalizeCommunityRolloutMode(process.env.COMMUNITY_ROLLOUT_MODE);
  if (modeFromRollout) return modeFromRollout;
  const raw = normalizeFlagValue(process.env.COMMUNITY_ENABLED);
  if (raw === 'false' || raw === '0' || raw === 'off') return 'OFF';
  if (raw === 'admin_only') return 'ADMIN_ONLY';
  if (raw === 'staging' || raw === 'allowlist' || raw === 'allowlist_beta') return 'ALLOWLIST_BETA';
  if (raw === 'true' || raw === '1' || raw === 'all_verified_users') return 'ALL_VERIFIED_USERS';
  return 'UNSET_DEFAULT_OFF';
};

const resolveEffectiveCommunityRolloutMode = (runtimeConfig = null) => {
  const envMode = getCommunityEnvMode();
  // Hard env kill-switch ALWAYS wins
  if (envMode === 'OFF') return 'OFF';
  // Explicit runtime DB rolloutMode (Super Admin UI) overrides non-OFF env defaults safely,
  // except env ADMIN_ONLY/ALLOWLIST_BETA acts as a ceiling unless explicitly changed via env.
  const runtimeMode = normalizeCommunityRolloutMode(runtimeConfig?.rolloutMode);
  if (envMode === 'ADMIN_ONLY') {
    return 'ADMIN_ONLY';
  }
  if (envMode === 'ALLOWLIST_BETA') {
    if (runtimeMode === 'OFF' || runtimeMode === 'ADMIN_ONLY') return runtimeMode;
    return 'ALLOWLIST_BETA';
  }
  if (envMode === 'ALL_VERIFIED_USERS') {
    if (runtimeMode) return runtimeMode;
    if (runtimeConfig && runtimeConfig.enabled === false) return 'OFF';
    return 'ALL_VERIFIED_USERS';
  }
  // Env unset: rely strictly on runtime DB setting (default OFF)
  if (runtimeMode) return runtimeMode;
  if (runtimeConfig && runtimeConfig.enabled === true) return 'ALL_VERIFIED_USERS';
  return 'OFF';
};

/**
 * Checks whether a given user can access Community under the active rollout mode.
 * Rollout modes: OFF | ADMIN_ONLY | ALLOWLIST_BETA | ALL_VERIFIED_USERS.
 * Defaults to OFF until explicitly enabled.
 */
const isCommunityEnabled = (user = null, runtimeConfig = null, membership = null) => {
  const mode = resolveEffectiveCommunityRolloutMode(runtimeConfig);

  if (mode === 'OFF') return false;
  if (mode === 'ALL_VERIFIED_USERS') return true;

  if (!user) return false;
  const role = String(user.role || '').toUpperCase();
  if (role === 'SUPER_ADMIN') return true;

  if (mode === 'ADMIN_ONLY') {
    return false;
  }

  // ALLOWLIST_BETA: Super Admin, explicit approved Community Moderators, DB allowlist, or env COMMUNITY_ALLOWLIST
  const resolvedMembership = membership || user.communityMembership || null;
  if (resolvedMembership?.communityRole === 'MODERATOR') return true;
  if (resolvedMembership?.isBetaAllowlisted === true) return true;

  const allowlist = parseCommunityAllowlist();
  const userId = String(user.id || '').trim().toLowerCase();
  const userEmail = String(user.email || '').trim().toLowerCase();
  if (allowlist.length > 0 && ((userId && allowlist.includes(userId)) || (userEmail && allowlist.includes(userEmail)))) {
    return true;
  }
  return false;
};

const getCommunityFlagStatus = (user = null, runtimeConfig = null, membership = null) => ({
  envMode: getCommunityEnvMode(),
  rolloutMode: resolveEffectiveCommunityRolloutMode(runtimeConfig),
  runtimeEnabled: resolveEffectiveCommunityRolloutMode(runtimeConfig) !== 'OFF',
  enabled: isCommunityEnabled(user, runtimeConfig, membership),
  allowlistCount: parseCommunityAllowlist().length,
});

module.exports = {
  getAccountTransactionsFlagMode,
  isAccountTransactionsEnabled,
  requireAccountTransactionsEnabled,
  isNotificationsV2Enabled,
  isNotificationPushEnabled,
  isNotificationPushDryRun,
  isNotificationCategoryFeatureEnabled,
  getCohortDiscussionsFlagMode,
  isCohortDiscussionsEnabled,
  getCohortDiscussionsFlagStatus,
  requireCohortDiscussionsEnabled,
  COMMUNITY_ROLLOUT_MODES,
  parseCommunityAllowlist,
  normalizeCommunityRolloutMode,
  getCommunityEnvMode,
  resolveEffectiveCommunityRolloutMode,
  isCommunityEnabled,
  getCommunityFlagStatus,
};
