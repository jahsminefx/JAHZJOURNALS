const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const cookieParser = require('cookie-parser');
const request = require('supertest');
const jwt = require('jsonwebtoken');

const prisma = require('../src/config/prisma');
const miscRoutes = require('../src/routes/miscRoutes');

const JWT_SECRET = process.env.JWT_SECRET || 'your_jwt_secret_key_change_in_production';

const buildTestApp = () => {
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use('/api', miscRoutes);
  return app;
};

test('Analytics Upgrade API — Monthly Matrix, Calendar, Frequency & Ownership', async (t) => {
  const app = buildTestApp();
  const suffix = `${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  let userA = null;
  let userB = null;
  let accA = null;
  let tokenA = null;
  let tokenB = null;

  t.before(async () => {
    userA = await prisma.user.create({
      data: {
        email: `analytics_upg_a_${suffix}@test.local`,
        name: 'Analytics User A',
        passwordHash: 'not_used',
        role: 'TRADER',
        subscriptionPlan: 'PRO',
        subscriptionStatus: 'ACTIVE',
        emailVerified: true,
        onboardingCompleted: true,
        timezone: 'UTC',
      },
    });
    userB = await prisma.user.create({
      data: {
        email: `analytics_upg_b_${suffix}@test.local`,
        name: 'Analytics User B',
        passwordHash: 'not_used',
        role: 'TRADER',
        subscriptionPlan: 'FREE',
        subscriptionStatus: 'ACTIVE',
        emailVerified: true,
        onboardingCompleted: true,
        timezone: 'UTC',
      },
    });

    tokenA = jwt.sign({ userId: userA.id, role: userA.role, tokenVersion: userA.tokenVersion }, JWT_SECRET, { expiresIn: '1h' });
    tokenB = jwt.sign({ userId: userB.id, role: userB.role, tokenVersion: userB.tokenVersion }, JWT_SECRET, { expiresIn: '1h' });

    accA = await prisma.tradingAccount.create({
      data: {
        userId: userA.id,
        name: 'EUR Analytics Account',
        accountCategory: 'REGULAR',
        startingBalance: 10000,
        currentBalance: 10400,
        currency: 'EUR',
      },
    });

    await prisma.trade.createMany({
      data: [
        {
          tradingAccountId: accA.id,
          pair: 'EURUSD',
          direction: 'BUY',
          status: 'CLOSED',
          result: 'WIN',
          entryPrice: 1.1,
          exitPrice: 1.105,
          stopLoss: 1.098,
          lotSize: 1.0,
          riskAmount: 200,
          riskRewardRatio: 2.5,
          profitLossAmount: 500,
          entryTime: new Date('2026-03-03T10:00:00Z'),
          exitTime: new Date('2026-03-03T12:00:00Z'),
        },
        {
          tradingAccountId: accA.id,
          pair: 'GBPUSD',
          direction: 'SELL',
          status: 'CLOSED',
          result: 'LOSS',
          entryPrice: 1.27,
          exitPrice: 1.271,
          stopLoss: 1.271,
          lotSize: 1.0,
          riskAmount: 100,
          riskRewardRatio: 2.0,
          profitLossAmount: -100,
          entryTime: new Date('2026-03-09T10:00:00Z'),
          exitTime: new Date('2026-03-09T11:00:00Z'),
        },
      ],
    });
  });

  t.after(async () => {
    const ids = [userA?.id, userB?.id].filter(Boolean);
    if (ids.length > 0) {
      await prisma.trade.deleteMany({ where: { tradingAccount: { userId: { in: ids } } } });
      await prisma.tradingAccount.deleteMany({ where: { userId: { in: ids } } });
      await prisma.user.deleteMany({ where: { email: { startsWith: 'analytics_upg_' } } });
    }
  });

  await t.test('Unauthenticated requests return 401 on all 3 new endpoints', async () => {
    for (const path of ['/api/analytics/monthly-matrix', '/api/analytics/calendar', '/api/analytics/frequency']) {
      const res = await request(app).get(path);
      assert.equal(res.status, 401);
    }
  });

  await t.test('GET /api/analytics/monthly-matrix returns EUR currency and accurate returns', async () => {
    const res = await request(app)
      .get(`/api/analytics/monthly-matrix?accountId=${accA.id}`)
      .set('Authorization', `Bearer ${tokenA}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.currency, 'EUR');
    assert.equal(res.body.rows[0].year, 2026);
    const mar = res.body.rows[0].months[2];
    assert.equal(mar.pnl, 400);
    assert.equal(mar.overallInitialPct, 4);
    assert.equal(res.body.totals.tradeCount, 2);
  });

  await t.test('GET /api/analytics/calendar returns Month grid and Year view with R-multiples', async () => {
    const res = await request(app)
      .get(`/api/analytics/calendar?accountId=${accA.id}&year=2026&month=3&view=month`)
      .set('Authorization', `Bearer ${tokenA}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.currency, 'EUR');
    assert.equal(res.body.gridDays.length, 42);
    const mar3 = res.body.gridDays.find((d) => d.date === '2026-03-03');
    assert.equal(mar3.pnl, 500);
    assert.equal(mar3.rMultiple, 2.5);
    assert.equal(mar3.trades.length, 1);
    assert.equal(res.body.yearMonths.length, 12);
  });

  await t.test('GET /api/analytics/frequency works for FREE users and rejects invalid calendar query with 400', async () => {
    const res = await request(app)
      .get(`/api/analytics/frequency?accountId=${accA.id}`)
      .set('Authorization', `Bearer ${tokenA}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.daily.average, 1);
    assert.equal(res.body.weekly.average, 1);
    assert.equal(res.body.monthly.average, 2);

    const badMonth = await request(app)
      .get('/api/analytics/calendar?year=2026&month=15')
      .set('Authorization', `Bearer ${tokenB}`);
    assert.equal(badMonth.status, 400);
  });

  await t.test('Cross-user accountId returns 404 across new endpoints', async () => {
    for (const path of [
      `/api/analytics/monthly-matrix?accountId=${accA.id}`,
      `/api/analytics/calendar?accountId=${accA.id}`,
      `/api/analytics/frequency?accountId=${accA.id}`,
    ]) {
      const res = await request(app).get(path).set('Authorization', `Bearer ${tokenB}`);
      assert.equal(res.status, 404);
    }
  });
});
