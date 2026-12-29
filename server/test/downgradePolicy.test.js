const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const cookieParser = require('cookie-parser');
const request = require('supertest');
const jwt = require('jsonwebtoken');

const prisma = require('../src/config/prisma');
const tradingAccountRoutes = require('../src/routes/tradingAccountRoutes');
const tradeRoutes = require('../src/routes/tradeRoutes');
const { cancelSubscription } = require('../src/controllers/subscriptionController');
const { pauseCloudSyncForUser, syncAllCloudAccounts } = require('../src/controllers/mtCloudSyncController');
const { getReadOnlyAccountIds, getAccountAccessStatus } = require('../src/services/entitlementService');

const JWT_SECRET = process.env.JWT_SECRET || 'your_jwt_secret_key_change_in_production';

const buildTestApp = () => {
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use('/api/accounts', tradingAccountRoutes);
  app.use('/api/trades', tradeRoutes);
  app.post('/api/subscriptions/cancel', (req, res, next) => {
    const { protect } = require('../src/middleware/authMiddleware');
    protect(req, res, () => cancelSubscription(req, res, next));
  });
  return app;
};

test('Downgrade Policy — cancel-at-period-end, MT5 auto-sync pause, Prop-Firm read-only history, and excess accounts read-only', async (t) => {
  const app = buildTestApp();
  const suffix = `${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  let user = null;
  let token = null;
  let acc1 = null;
  let acc2 = null;
  let pfAcc = null;

  t.before(async () => {
    user = await prisma.user.create({
      data: {
        email: `downgrade_test_${suffix}@test.local`,
        name: 'Downgrade Tester',
        passwordHash: 'not_used',
        role: 'TRADER',
        subscriptionPlan: 'PRO_SYNC',
        subscriptionStatus: 'ACTIVE',
        emailVerified: true,
        onboardingCompleted: true,
      },
    });
    token = jwt.sign({ userId: user.id, role: user.role, tokenVersion: user.tokenVersion }, JWT_SECRET, { expiresIn: '1h' });

    const futureDate = new Date(Date.now() + 20 * 24 * 60 * 60 * 1000);
    await prisma.subscription.create({
      data: {
        userId: user.id,
        plan: 'PRO_SYNC',
        status: 'ACTIVE',
        source: 'PAYMENT',
        autoRenew: true,
        expiresAt: futureDate,
      },
    });

    acc1 = await prisma.tradingAccount.create({
      data: {
        userId: user.id,
        name: 'Oldest Primary Account',
        accountCategory: 'REGULAR',
        startingBalance: 10000,
        currentBalance: 10000,
        currency: 'USD',
        cloudSyncEnabled: true,
        cloudSyncStatus: 'CONNECTED',
        cloudAccountId: `dev_cloud_${suffix}`,
        createdAt: new Date('2026-01-01T00:00:00Z'),
      },
    });

    acc2 = await prisma.tradingAccount.create({
      data: {
        userId: user.id,
        name: 'Second Excess Account',
        accountCategory: 'REGULAR',
        startingBalance: 5000,
        currentBalance: 5000,
        currency: 'USD',
        createdAt: new Date('2026-02-01T00:00:00Z'),
      },
    });

    pfAcc = await prisma.tradingAccount.create({
      data: {
        userId: user.id,
        name: 'Past Prop Firm Account',
        accountCategory: 'PROP_FIRM',
        isPropFirmAccount: true,
        startingBalance: 100000,
        currentBalance: 102000,
        currency: 'USD',
        createdAt: new Date('2026-03-01T00:00:00Z'),
        propFirmAccount: {
          create: {
            firmName: 'TestFirm',
            programmeName: '2-Step Challenge',
            evaluationType: 'TWO_STEP',
            marketType: 'FOREX_CFD',
            dailyLossPercent: 5,
            maximumLossPercent: 10,
            currentPhaseNumber: 1,
            accountStatus: 'ACTIVE',
          },
        },
      },
    });
  });

  t.after(async () => {
    if (user?.id) {
      await prisma.trade.deleteMany({ where: { tradingAccount: { userId: user.id } } }).catch(() => {});
      await prisma.accountTransaction.deleteMany({ where: { userId: user.id } }).catch(() => {});
      await prisma.propFirmAccount.deleteMany({ where: { tradingAccount: { userId: user.id } } }).catch(() => {});
      await prisma.tradingAccount.deleteMany({ where: { userId: user.id } }).catch(() => {});
      await prisma.subscriptionHistory.deleteMany({ where: { userId: user.id } }).catch(() => {});
      await prisma.subscription.deleteMany({ where: { userId: user.id } }).catch(() => {});
      await prisma.user.delete({ where: { id: user.id } }).catch(() => {});
    }
  });

  await t.test('1. Cancel keeps paid access ACTIVE until expiresAt while disabling autoRenew', async () => {
    const res = await request(app)
      .post('/api/subscriptions/cancel')
      .set('Authorization', `Bearer ${token}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.cancelAtPeriodEnd, true);
    assert.ok(res.body.expiresAt);

    const freshUser = await prisma.user.findUnique({ where: { id: user.id } });
    assert.equal(freshUser.subscriptionStatus, 'ACTIVE', 'User must retain ACTIVE status until expiresAt');

    const freshSub = await prisma.subscription.findFirst({ where: { userId: user.id } });
    assert.equal(freshSub.autoRenew, false, 'autoRenew must be turned off');
    assert.equal(freshSub.status, 'ACTIVE');
  });

  await t.test('2. After expiry downgrade, MT5 auto-sync pauses and disconnects without deleting account or history', async () => {
    await prisma.user.update({
      where: { id: user.id },
      data: { subscriptionPlan: 'FREE', subscriptionStatus: 'EXPIRED' },
    });

    const syncRes = await syncAllCloudAccounts();
    assert.ok(syncRes.paused >= 1, 'Expected at least 1 unentitled cloud-sync account to be paused');

    const freshAcc1 = await prisma.tradingAccount.findUnique({ where: { id: acc1.id } });
    assert.equal(freshAcc1.cloudSyncEnabled, false);
    assert.equal(freshAcc1.cloudSyncStatus, 'DISCONNECTED');
    assert.equal(freshAcc1.cloudAccountId, null);

    // Calling pauseCloudSyncForUser directly is also idempotent
    const secondPause = await pauseCloudSyncForUser(user.id);
    assert.equal(secondPause.pausedCount, 0);
  });

  await t.test('3. Excess accounts on FREE (limit 1) are read-only while oldest account stays writable', async () => {
    const { readOnlyIds, limit } = await getReadOnlyAccountIds(user.id);
    assert.equal(limit, 1);
    assert.equal(readOnlyIds.has(acc1.id), false);
    assert.equal(readOnlyIds.has(acc2.id), true);
    assert.equal(readOnlyIds.has(pfAcc.id), true);

    const acc2Access = await getAccountAccessStatus(user.id, acc2.id);
    assert.equal(acc2Access.allowed, false);
    assert.equal(acc2Access.payload.feature, 'accounts_readonly');

    // GET /api/accounts flags excess accounts clearly
    const listRes = await request(app).get('/api/accounts').set('Authorization', `Bearer ${token}`);
    assert.equal(listRes.status, 200);
    const listAcc1 = listRes.body.find((a) => a.id === acc1.id);
    const listAcc2 = listRes.body.find((a) => a.id === acc2.id);
    assert.equal(listAcc1.isReadOnlyDueToPlan, false);
    assert.equal(listAcc2.isReadOnlyDueToPlan, true);
    assert.equal(listAcc2.planAccountLimit, 1);

    // Editing excess account is blocked (403); editing oldest account is allowed (200)
    const blockEdit = await request(app)
      .put(`/api/accounts/${acc2.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Should Be Blocked' });
    assert.equal(blockEdit.status, 403);
    assert.equal(blockEdit.body.feature, 'accounts_readonly');

    const okEdit = await request(app)
      .put(`/api/accounts/${acc1.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Primary Updated' });
    assert.equal(okEdit.status, 200);

    // Logging a new trade into excess account is blocked (403)
    const blockTrade = await request(app)
      .post('/api/trades')
      .set('Authorization', `Bearer ${token}`)
      .send({
        tradingAccountId: acc2.id,
        pair: 'EURUSD',
        direction: 'BUY',
        status: 'CLOSED',
        entryPrice: 1.1,
        exitPrice: 1.105,
        lotSize: 0.1,
        profitLossAmount: 50,
      });
    assert.equal(blockTrade.status, 403);
    assert.equal(blockTrade.body.feature, 'accounts_readonly');
  });

  await t.test('4. Downgraded user can read past Prop-Firm history (GET) but cannot mutate or run risk-guard (403)', async () => {
    for (const url of [
      `/api/accounts/prop-firm/${pfAcc.id}`,
      `/api/accounts/prop-firm/${pfAcc.id}/compliance`,
      `/api/accounts/prop-firm/${pfAcc.id}/payouts`,
      `/api/accounts/prop-firm/${pfAcc.id}/progress`,
    ]) {
      const res = await request(app).get(url).set('Authorization', `Bearer ${token}`);
      assert.equal(res.status, 200, `Expected read-only GET ${url} to return 200, got ${res.status}`);
    }

    const blockPut = await request(app)
      .put(`/api/accounts/prop-firm/${pfAcc.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ programmeName: 'Modified' });
    assert.equal(blockPut.status, 403);

    const blockCreate = await request(app)
      .post('/api/accounts/prop-firm')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'New PF' });
    assert.equal(blockCreate.status, 403);

    const blockGuard = await request(app)
      .post(`/api/accounts/prop-firm/${pfAcc.id}/risk-guard`)
      .set('Authorization', `Bearer ${token}`)
      .send({ pair: 'EURUSD', lotSize: 1 });
    assert.equal(blockGuard.status, 403);

    const blockPhase = await request(app)
      .post(`/api/accounts/prop-firm/${pfAcc.id}/phases`)
      .set('Authorization', `Bearer ${token}`)
      .send({ phaseNumber: 2 });
    assert.equal(blockPhase.status, 403);
  });

  await t.test('5. Deleting excess account remains allowed so user can manage down to plan limit', async () => {
    const delRes = await request(app)
      .delete(`/api/accounts/${acc2.id}`)
      .set('Authorization', `Bearer ${token}`);
    assert.equal(delRes.status, 200);
  });
});
