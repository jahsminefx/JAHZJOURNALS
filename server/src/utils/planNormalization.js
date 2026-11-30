const STAFF_ROLES = new Set(['SUPER_ADMIN', 'ADMIN', 'SUPPORT', 'MODERATOR']);

const PLAN_RANK = {
  FREE: 1,
  STARTER: 2,
  PRO: 3,
  STARTER_SYNC: 4,
  SYNC_PLUS: 4,
  PRO_SYNC: 5,
  ELITE: 5,
  MENTOR: 6,
};

const DB_SUBSCRIPTION_PLANS = new Set([
  'FREE',
  'STARTER',
  'PRO',
  'SYNC_PLUS',
  'PRO_SYNC',
  'ELITE',
  'MENTOR',
]);

const MENTOR_PLAN_TIERS = {
  MENTOR_PRIVATE_COHORT: 'PRIVATE_COHORT',
  MENTOR_GROWTH: 'GROWTH',
  MENTOR_MEGA: 'MEGA',
  MENTOR_MEGA_PRO_SYNC: 'MEGA_PRO_SYNC',
};

/**
 * Normalizes public/UI plan aliases (e.g. STARTER_SYNC, MENTOR_GROWTH)
 * to canonical Prisma SubscriptionPlan enum values without breaking existing enum rows.
 */
function canonicalizeSubscriptionPlan(rawPlan) {
  if (!rawPlan || typeof rawPlan !== 'string') return null;
  const upper = rawPlan.trim().toUpperCase();
  if (!upper) return null;

  if (upper === 'STARTER_SYNC') return 'SYNC_PLUS';
  if (Object.prototype.hasOwnProperty.call(MENTOR_PLAN_TIERS, upper)) return 'MENTOR';
  if (DB_SUBSCRIPTION_PLANS.has(upper)) return upper;
  return null;
}

function extractMentorTierFromPlan(rawPlan) {
  if (!rawPlan || typeof rawPlan !== 'string') return null;
  const upper = rawPlan.trim().toUpperCase();
  return MENTOR_PLAN_TIERS[upper] || null;
}

module.exports = {
  STAFF_ROLES,
  PLAN_RANK,
  DB_SUBSCRIPTION_PLANS,
  MENTOR_PLAN_TIERS,
  canonicalizeSubscriptionPlan,
  extractMentorTierFromPlan,
};
