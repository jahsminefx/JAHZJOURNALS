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

const parseCommunityAllowlist = () => String(process.env.COMMUNITY_ALLOWLIST || '')
  .split(',')
  .map((item) => item.trim().toLowerCase())
  .filter(Boolean);

const getCommunityEnvMode = () => {
  const raw = normalizeFlagValue(process.env.COMMUNITY_ENABLED);
  if (raw === 'false' || raw === '0') return 'DISABLED';
  if (raw === 'true' || raw === '1') return 'ENABLED';
  if (raw === 'admin_only' || raw === 'staging' || raw === 'allowlist') return 'ALLOWLIST';
  return 'UNSET_DEFAULT_OFF';
};

/**
 * Synchronous check for Community feature flag based on env (+ optional runtime DB config value).
 * Disabled by default until explicitly enabled via COMMUNITY_ENABLED=true or Super Admin SystemConfig.
 */
const isCommunityEnabled = (user = null, runtimeConfig = null) => {
  const raw = normalizeFlagValue(process.env.COMMUNITY_ENABLED);

  // Hard env kill-switch takes absolute precedence
  if (raw === 'false' || raw === '0') {
    return false;
  }

  if (raw === 'true' || raw === '1') {
    if (runtimeConfig && runtimeConfig.enabled === false) {
      return false;
    }
    return true;
  }

  if (raw === 'admin_only' || raw === 'staging' || raw === 'allowlist') {
    if (!user) return false;
    const role = String(user.role || '').toUpperCase();
    if (role === 'SUPER_ADMIN') return true;
    const allowlist = parseCommunityAllowlist();
    const userId = String(user.id || '').trim().toLowerCase();
    const userEmail = String(user.email || '').trim().toLowerCase();
    if (allowlist.length > 0 && ((userId && allowlist.includes(userId)) || (userEmail && allowlist.includes(userEmail)))) {
      return true;
    }
    return false;
  }

  // Default when env is unset: disabled unless Super Admin explicitly turned on runtimeConfig.enabled === true
  if (runtimeConfig && runtimeConfig.enabled === true) {
    return true;
  }

  return false;
};

const getCommunityFlagStatus = (user = null, runtimeConfig = null) => ({
  envMode: getCommunityEnvMode(),
  runtimeEnabled: Boolean(runtimeConfig?.enabled === true),
  enabled: isCommunityEnabled(user, runtimeConfig),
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
  parseCommunityAllowlist,
  getCommunityEnvMode,
  isCommunityEnabled,
  getCommunityFlagStatus,
};
