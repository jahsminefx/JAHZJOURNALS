const test = require('node:test');
const assert = require('node:assert/strict');
const { getPerformanceAnalytics } = require('../src/controllers/analyticsController');
const { buildLimitReachedPayload, getPlanConfig } = require('../src/config/plans');
const prisma = require('../src/config/prisma');

const createMockRes = () => {
  const res = {
    statusCode: 200,
    body: null,
    headers: {},
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
    set(key, value) {
      this.headers[key] = value;
      return this;
    },
  };
  return res;
};

test('FREE user is blocked (403 PLAN_LIMIT_REACHED) on session, strategy, and setup analytics', async () => {
  const freeUser = {
    id: 'user-free-1',
    role: 'TRADER',
    subscriptionPlan: 'FREE',
    subscriptionStatus: 'ACTIVE',
  };

  for (const groupBy of ['session', 'strategy', 'setup']) {
    const req = { user: freeUser, query: { groupBy } };
    const res = createMockRes();
    await getPerformanceAnalytics(req, res);
    assert.equal(res.statusCode, 403, `Expected 403 for groupBy=${groupBy}`);
    assert.equal(res.body.error, 'PLAN_LIMIT_REACHED');
    assert.equal(res.body.requiredPlan, 'STARTER');
    assert.equal(
      res.body.feature,
      groupBy === 'session' ? 'session_analytics' : 'strategy_analytics'
    );
  }
});

test('Expired PRO user is treated as FREE and blocked on session, strategy, and setup analytics', async () => {
  const expiredPro = {
    id: 'user-expired-1',
    role: 'TRADER',
    subscriptionPlan: 'PRO',
    subscriptionStatus: 'EXPIRED',
  };

  const req = { user: expiredPro, query: { groupBy: 'session' } };
  const res = createMockRes();
  await getPerformanceAnalytics(req, res);
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.error, 'PLAN_LIMIT_REACHED');
  assert.equal(res.body.requiredPlan, 'STARTER');
});

test('FREE user can still query pair analytics (200)', async () => {
  const origFindUnique = prisma.userSettings.findUnique;
  const origFindMany = prisma.trade.findMany;
  prisma.userSettings.findUnique = async () => ({ timezone: 'UTC' });
  prisma.trade.findMany = async () => [];

  try {
    const req = {
      user: {
        id: 'user-free-pair',
        role: 'TRADER',
        subscriptionPlan: 'FREE',
        subscriptionStatus: 'ACTIVE',
      },
      query: { groupBy: 'pair' },
    };
    const res = createMockRes();
    await getPerformanceAnalytics(req, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.groupBy, 'pair');
  } finally {
    prisma.userSettings.findUnique = origFindUnique;
    prisma.trade.findMany = origFindMany;
  }
});

test('STARTER and PRO users can query session, strategy, and setup analytics', async () => {
  const origFindUnique = prisma.userSettings.findUnique;
  const origFindMany = prisma.trade.findMany;
  prisma.userSettings.findUnique = async () => ({ timezone: 'UTC' });
  prisma.trade.findMany = async () => [];

  try {
    for (const plan of ['STARTER', 'PRO', 'STARTER_SYNC', 'PRO_SYNC']) {
      for (const groupBy of ['session', 'strategy', 'setup']) {
        const req = {
          user: {
            id: `user-${plan.toLowerCase()}`,
            role: 'TRADER',
            subscriptionPlan: plan,
            subscriptionStatus: 'ACTIVE',
          },
          query: { groupBy },
        };
        const res = createMockRes();
        await getPerformanceAnalytics(req, res);
        assert.equal(res.statusCode, 200, `Expected 200 for ${plan} groupBy=${groupBy}`);
        assert.equal(res.body.success, true);
        assert.equal(res.body.groupBy, groupBy);
      }
    }
  } finally {
    prisma.userSettings.findUnique = origFindUnique;
    prisma.trade.findMany = origFindMany;
  }
});

test('buildLimitReachedPayload provides tailored messages for session_analytics and strategy_analytics', () => {
  const sessionPayload = buildLimitReachedPayload({
    feature: 'session_analytics',
    current: 0,
    limit: 0,
    userPlan: 'FREE',
    requiredPlan: 'STARTER',
  });
  assert.match(sessionPayload.message, /Session Analytics/i);
  assert.match(sessionPayload.message, /Starter/i);

  const strategyPayload = buildLimitReachedPayload({
    feature: 'strategy_analytics',
    current: 0,
    limit: 0,
    userPlan: 'FREE',
    requiredPlan: 'STARTER',
  });
  assert.match(strategyPayload.message, /Strategy & Setup/i);
  assert.match(strategyPayload.message, /Starter/i);

  assert.equal(getPlanConfig({ role: 'TRADER', subscriptionPlan: 'FREE', subscriptionStatus: 'ACTIVE' }).analyticsLevel, 'BASIC');
  assert.equal(getPlanConfig({ role: 'TRADER', subscriptionPlan: 'STARTER', subscriptionStatus: 'ACTIVE' }).analyticsLevel, 'DETAILED');
  assert.equal(getPlanConfig({ role: 'TRADER', subscriptionPlan: 'PRO', subscriptionStatus: 'ACTIVE' }).analyticsLevel, 'ADVANCED');
});

test('buildDashboardAnalytics locks sessionPerformance for FREE users and exposes it for STARTER+', async () => {
  const { buildDashboardAnalytics } = require('../src/services/dashboardAnalyticsService');
  const origAccountFindMany = prisma.tradingAccount.findMany;
  const origTradeFindMany = prisma.trade.findMany;
  const origTxFindMany = prisma.accountTransaction.findMany;
  const origGoalsFindUnique = prisma.weeklyTradingGoal?.findUnique;

  prisma.tradingAccount.findMany = async () => [{
    id: 'acc-1',
    name: 'Demo',
    startingBalance: 10000,
    currentBalance: 10500,
    currency: 'USD',
    accountCategory: 'PERSONAL',
    isPropFirmAccount: false,
    createdAt: new Date('2026-01-01T00:00:00Z'),
  }];
  prisma.trade.findMany = async () => [{
    id: 'tr-1',
    tradingAccountId: 'acc-1',
    pair: 'EURUSD',
    direction: 'BUY',
    session: 'LONDON',
    status: 'CLOSED',
    tradeResult: 'WIN',
    result: 'WIN',
    profitLossAmount: 500,
    entryTime: new Date('2026-12-01T10:00:00Z'),
    exitTime: new Date('2026-12-01T12:00:00Z'),
    createdAt: new Date('2026-12-01T10:00:00Z'),
    tradingAccount: { currency: 'USD', name: 'Demo' },
  }];
  prisma.accountTransaction.findMany = async () => [];
  if (prisma.weeklyTradingGoal?.findUnique) {
    prisma.weeklyTradingGoal.findUnique = async () => null;
  }

  try {
    const freeResult = await buildDashboardAnalytics({
      userId: 'user-free-dash',
      user: { id: 'user-free-dash', role: 'TRADER', subscriptionPlan: 'FREE', subscriptionStatus: 'ACTIVE' },
      query: {},
    });
    assert.equal(freeResult.sessionAnalyticsLocked, true);
    assert.deepEqual(freeResult.sessionPerformance, []);

    const starterResult = await buildDashboardAnalytics({
      userId: 'user-starter-dash',
      user: { id: 'user-starter-dash', role: 'TRADER', subscriptionPlan: 'STARTER', subscriptionStatus: 'ACTIVE' },
      query: {},
    });
    assert.equal(starterResult.sessionAnalyticsLocked, false);
    assert.ok(Array.isArray(starterResult.sessionPerformance));
    assert.ok(starterResult.sessionPerformance.length >= 1);
  } finally {
    prisma.tradingAccount.findMany = origAccountFindMany;
    prisma.trade.findMany = origTradeFindMany;
    prisma.accountTransaction.findMany = origTxFindMany;
    if (origGoalsFindUnique) {
      prisma.weeklyTradingGoal.findUnique = origGoalsFindUnique;
    }
  }
});
