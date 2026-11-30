const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const express = require('express');
const cookieParser = require('cookie-parser');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();

const authRoutes = require('../src/routes/authRoutes');
const userRoutes = require('../src/routes/userRoutes');
const settingsRoutes = require('../src/routes/settingsRoutes');
const tradingAccountRoutes = require('../src/routes/tradingAccountRoutes');
const propFirmPhaseRoutes = require('../src/routes/propFirmPhaseRoutes');
const tradeRoutes = require('../src/routes/tradeRoutes');
const dailyReviewRoutes = require('../src/routes/dailyReviewRoutes');
const socialShareRoutes = require('../src/routes/socialShareRoutes');
const aiRoutes = require('../src/routes/aiRoutes');
const mentorRoutes = require('../src/routes/mentorRoutes');
const traderPromotionRoutes = require('../src/routes/traderPromotionRoutes');
const strategyRoutes = require('../src/routes/strategyRoutes');
const setupRoutes = require('../src/routes/setupRoutes');
const userNotificationRoutes = require('../src/routes/userNotificationRoutes');
const pushNotificationRoutes = require('../src/routes/pushNotificationRoutes');
const calendarRoutes = require('../src/routes/calendarRoutes');
const miscRoutes = require('../src/routes/miscRoutes');

const buildAuditApp = () => {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '5mb' }));
  app.use(cookieParser());

  app.use('/api/auth', authRoutes);
  app.use('/api/users', userRoutes);
  app.use('/api/users/settings', settingsRoutes);
  app.use('/api/accounts', tradingAccountRoutes);
  app.use('/api/prop-firm-phases', propFirmPhaseRoutes);
  app.use('/api/trades', tradeRoutes);
  app.use('/api/daily-reviews', dailyReviewRoutes);
  app.use('/api/shared', socialShareRoutes);
  app.use('/api/ai', aiRoutes);
  app.use('/api/mentors', mentorRoutes);
  app.use('/api/promotions', traderPromotionRoutes);
  app.use('/api/strategies', strategyRoutes);
  app.use('/api/setups', setupRoutes);
  app.use('/api/notifications', userNotificationRoutes);
  app.use('/api/push-notifications', pushNotificationRoutes);
  app.use('/api/calendar', calendarRoutes);
  app.use('/api', miscRoutes);

  app.use((err, req, res, next) => {
    const status = err.statusCode || 500;
    res.status(status).json({ message: err.message || 'Server error' });
  });

  return app;
};

const signToken = (user) => {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error('JWT_SECRET must be set for audit tests');
  return jwt.sign(
    { userId: user.id, tokenVersion: user.tokenVersion || 0 },
    secret,
    { expiresIn: '1h' }
  );
};

test('JAHZJOURNALS Complete Reliability & Data-Persistence Audit (Local PostgreSQL)', async (t) => {
  const app = buildAuditApp();
  const suffix = `${Date.now()}_${Math.floor(Math.random() * 10000)}`;

  const createdUserIds = [];
  const createdNotificationIds = [];
  const createdPromoIds = [];
  const createdContactIds = [];
  const createdSystemConfigKeys = [];

  const createIsolatedUser = async (tag, overrides = {}) => {
    const passwordHash = await bcrypt.hash('AuditPass123!', 10);
    const user = await prisma.user.create({
      data: {
        email: `audit_${tag}_${suffix}@jahztest.local`,
        name: `Audit ${tag}`,
        passwordHash,
        emailVerified: true,
        role: 'TRADER',
        subscriptionPlan: 'PRO',
        subscriptionStatus: 'ACTIVE',
        ...overrides,
      },
    });
    createdUserIds.push(user.id);
    return user;
  };

  try {
    const userA = await createIsolatedUser('userA', { subscriptionPlan: 'PRO' });
    const userB = await createIsolatedUser('userB', { subscriptionPlan: 'PRO' });
    const starterSyncUser = await createIsolatedUser('starterSync', { subscriptionPlan: 'SYNC_PLUS' });
    const freeUser = await createIsolatedUser('freeUser', { subscriptionPlan: 'FREE' });
    const mentorUser = await createIsolatedUser('mentor', { subscriptionPlan: 'MENTOR', role: 'TRADER' });

    const tokenA = signToken(userA);
    const tokenB = signToken(userB);
    const tokenStarterSync = signToken(starterSyncUser);
    const tokenFree = signToken(freeUser);
    const tokenMentor = signToken(mentorUser);

    // =========================================================================
    // PART 1: CORE WORKING PERSISTENCE LIFECYCLES & AUTHORIZATION ISOLATION
    // =========================================================================

    await t.test('A1. Auth & Settings lifecycle: profile update, settings persistence, session revocation, cross-user protection', async () => {
      // Register a fresh user via API to test /api/auth/register & login end-to-end
      const regEmail = `audit_reg_${suffix}@jahztest.local`;
      const regRes = await request(app)
        .post('/api/auth/register')
        .set('X-Forwarded-For', '10.10.10.1')
        .send({ name: 'Audit Register', email: regEmail, password: 'RegisterPass123!' });
      assert.equal(regRes.status, 201, `Register failed: ${JSON.stringify(regRes.body)}`);
      assert.ok(regRes.body.id);
      createdUserIds.push(regRes.body.id);

      // Duplicate registration rejected
      const dupReg = await request(app)
        .post('/api/auth/register')
        .set('X-Forwarded-For', '10.10.10.2')
        .send({ name: 'Audit Register', email: regEmail, password: 'RegisterPass123!' });
      assert.equal(dupReg.status, 400);

      // Update profile & settings on userA and verify reload persistence
      const profPut = await request(app)
        .put('/api/users/profile')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ name: 'Updated User A', country: 'US', timezone: 'America/New_York', tradingStyle: 'DAY_TRADER' });
      assert.equal(profPut.status, 200);
      assert.equal(profPut.body.name, 'Updated User A');

      const profGet = await request(app)
        .get('/api/users/profile')
        .set('Authorization', `Bearer ${tokenA}`);
      assert.equal(profGet.status, 200);
      assert.equal(profGet.body.name, 'Updated User A');
      assert.equal(profGet.body.timezone, 'America/New_York');

      // Settings persistence (trading + appearance + privacy)
      const setTrading = await request(app)
        .put('/api/users/settings/trading')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ defaultRiskPercent: 1.5, minimumRiskRewardRatio: 2.0, preferredSession: 'LONDON' });
      assert.equal(setTrading.status, 200);
      assert.equal(setTrading.body.defaultRiskPercent, 1.5);

      const setAppear = await request(app)
        .put('/api/users/settings/appearance')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ theme: 'dark', dashboardDensity: 'COMPACT' });
      assert.equal(setAppear.status, 200);
      assert.equal(setAppear.body.theme, 'dark');

      const setPrivacy = await request(app)
        .put('/api/users/settings/data-privacy')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ allowAiUseOfJournalData: false });
      assert.equal(setPrivacy.status, 200);
      assert.equal(setPrivacy.body.allowAiUseOfJournalData, false);

      const getSettings = await request(app)
        .get('/api/users/settings')
        .set('Authorization', `Bearer ${tokenA}`);
      assert.equal(getSettings.status, 200);
      assert.equal(getSettings.body.defaultRiskPercent, 1.5);
      assert.equal(getSettings.body.theme, 'dark');
      assert.equal(getSettings.body.allowAiUseOfJournalData, false);

      // Re-enable AI consent for later AI tests
      await request(app)
        .put('/api/users/settings/data-privacy')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ allowAiUseOfJournalData: true });

      // Session revocation via logout-all invalidates token on registered user
      const regToken = signToken(regRes.body);
      const logoutAll = await request(app)
        .post('/api/users/security/logout-all')
        .set('Authorization', `Bearer ${regToken}`);
      assert.equal(logoutAll.status, 200);

      const afterRevoke = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${regToken}`);
      assert.equal(afterRevoke.status, 401);
    });

    await t.test('A2. Regular Account & Cash Flow Transactions lifecycle + idempotency + strict ledger balance + cross-user isolation', async () => {
      const accRes = await request(app)
        .post('/api/accounts')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({
          name: 'Audit Regular USD',
          brokerName: 'IC Markets',
          accountType: 'PERSONAL_LIVE',
          startingBalance: 10000,
          currency: 'USD',
          platform: 'MT5',
        });
      assert.equal(accRes.status, 201);
      const accountId = accRes.body.id;

      // Cross-user read & write blocked
      const foreignGet = await request(app)
        .get(`/api/accounts/${accountId}`)
        .set('Authorization', `Bearer ${tokenB}`);
      assert.equal(foreignGet.status, 404);

      const foreignTx = await request(app)
        .post(`/api/accounts/${accountId}/transactions`)
        .set('Authorization', `Bearer ${tokenB}`)
        .send({ type: 'DEPOSIT', amount: 500, occurredAt: new Date().toISOString() });
      assert.ok([403, 404].includes(foreignTx.status));

      // Idempotent double-submit DEPOSIT (+2500) -> only 1 row created
      const idemKey = `audit-tx-dep-${suffix}`;
      const dep1 = await request(app)
        .post(`/api/accounts/${accountId}/transactions`)
        .set('Authorization', `Bearer ${tokenA}`)
        .set('X-Idempotency-Key', idemKey)
        .send({ type: 'DEPOSIT', amount: 2500, occurredAt: '2026-11-20T10:00:00.000Z', note: 'Wire deposit' });
      assert.equal(dep1.status, 201);

      const dep2 = await request(app)
        .post(`/api/accounts/${accountId}/transactions`)
        .set('Authorization', `Bearer ${tokenA}`)
        .set('X-Idempotency-Key', idemKey)
        .send({ type: 'DEPOSIT', amount: 2500, occurredAt: '2026-11-20T10:00:00.000Z', note: 'Wire deposit' });
      assert.equal(dep2.status, 200);
      assert.equal(dep2.body.idempotentReplay, true);

      // Withdraw -500 + Fee -25 + Adjustment +75 -> balance = 10000 + 2500 - 500 - 25 + 75 = 12050
      await request(app)
        .post(`/api/accounts/${accountId}/transactions`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ type: 'WITHDRAWAL', amount: 500, occurredAt: '2026-11-21T10:00:00.000Z' });
      await request(app)
        .post(`/api/accounts/${accountId}/transactions`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ type: 'FEE', amount: 25, occurredAt: '2026-11-22T10:00:00.000Z' });
      const adjRes = await request(app)
        .post(`/api/accounts/${accountId}/transactions`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ type: 'ADJUSTMENT', direction: 'INFLOW', amount: 75, occurredAt: '2026-11-23T10:00:00.000Z' });
      assert.equal(adjRes.status, 201);

      // Invalid negative deposit rejected
      const badDep = await request(app)
        .post(`/api/accounts/${accountId}/transactions`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ type: 'DEPOSIT', amount: -100, occurredAt: new Date().toISOString() });
      assert.equal(badDep.status, 400);

      // Direct startingBalance overwrite rejected once cash-flow transactions exist
      const overwriteStart = await request(app)
        .put(`/api/accounts/${accountId}`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ startingBalance: 50000 });
      assert.equal(overwriteStart.status, 400);

      // Verify derived balance in DB & GET
      const accCheck = await request(app)
        .get(`/api/accounts/${accountId}`)
        .set('Authorization', `Bearer ${tokenA}`);
      assert.equal(accCheck.status, 200);
      assert.equal(Number(accCheck.body.currentBalance), 12050);

      // Edit adjustment 75 -> 100 (+25 delta => 12075)
      const editTx = await request(app)
        .put(`/api/accounts/${accountId}/transactions/${adjRes.body.transaction.id}`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ amount: 100, note: 'Corrected rebate' });
      assert.equal(editTx.status, 200);

      // Archive adjustment -> 12075 - 100 = 11975
      const archTx = await request(app)
        .delete(`/api/accounts/${accountId}/transactions/${adjRes.body.transaction.id}`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ reason: 'Audit test archive' });
      assert.equal(archTx.status, 200);

      const finalAcc = await prisma.tradingAccount.findUnique({ where: { id: accountId } });
      assert.equal(Number(finalAcc.currentBalance), 11975);

      const delAcc = await request(app)
        .delete(`/api/accounts/${accountId}`)
        .set('Authorization', `Bearer ${tokenA}`);
      assert.equal(delAcc.status, 200);
    });

    await t.test('A3. Manual Trade, Rule, Strategy/Setup, Daily Review, Share, Calendar & Support Ticket persistence', async () => {
      const acc = await request(app)
        .post('/api/accounts')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ name: 'Audit Trade Acc', startingBalance: 10000, currency: 'USD' });
      const accountId = acc.body.id;

      // Create, edit, and fetch closed trade
      const tradeRes = await request(app)
        .post('/api/trades')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({
          tradingAccountId: accountId,
          pair: 'EURUSD',
          direction: 'BUY',
          entryPrice: 1.1000,
          stopLoss: 1.0950,
          takeProfit: 1.1100,
          exitPrice: 1.1050,
          lotSize: 1.0,
          profitLossAmount: 500,
          status: 'CLOSED',
          result: 'WIN',
          entryTime: '2026-11-25T09:00:00.000Z',
          exitTime: '2026-11-25T12:00:00.000Z',
        });
      assert.equal(tradeRes.status, 201);
      const tradeId = tradeRes.body.id;

      // Foreign user cannot access trade
      const foreignTrade = await request(app)
        .get(`/api/trades/${tradeId}`)
        .set('Authorization', `Bearer ${tokenB}`);
      assert.equal(foreignTrade.status, 404);

      // Update trade P&L to +750 and verify balance reconciles
      const updTrade = await request(app)
        .put(`/api/trades/${tradeId}`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ profitLossAmount: 750 });
      assert.equal(updTrade.status, 200);
      const dbAccAfterTrade = await prisma.tradingAccount.findUnique({ where: { id: accountId } });
      assert.equal(Number(dbAccAfterTrade.currentBalance), 10750);

      // Rule CRUD
      const ruleRes = await request(app)
        .post('/api/rules')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ name: `No News Rule ${suffix}`, description: 'Avoid NFP' });
      assert.equal(ruleRes.status, 201);
      const ruleToggle = await request(app)
        .patch(`/api/rules/${ruleRes.body.id}/status`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ active: false });
      assert.equal(ruleToggle.status, 200);
      assert.equal(ruleToggle.body.active, false);

      // Daily review save, share, public access, revoke
      const drSave = await request(app)
        .post('/api/daily-reviews')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({
          date: '2026-11-25',
          accountId,
          whatWentWell: 'Waited for London open confirmation',
          status: 'COMPLETED',
        });
      assert.equal(drSave.status, 200);
      const drId = drSave.body.data.id;

      const shareRes = await request(app)
        .post(`/api/daily-reviews/${drId}/share`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ includeTrades: true });
      assert.equal(shareRes.status, 200);
      const shareToken = shareRes.body.data.shareToken;

      const pubShare = await request(app).get(`/api/shared/daily-review/${shareToken}`);
      assert.equal(pubShare.status, 200);

      const revokeShare = await request(app)
        .delete(`/api/daily-reviews/${drId}/share`)
        .set('Authorization', `Bearer ${tokenA}`);
      assert.equal(revokeShare.status, 200);

      const pubAfterRevoke = await request(app).get(`/api/shared/daily-review/${shareToken}`);
      assert.equal(pubAfterRevoke.status, 404);

      // Calendar preferences roundtrip
      const calPut = await request(app)
        .put('/api/calendar/preferences')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ impactFilter: ['HIGH'], timeFormat: '24H' });
      assert.equal(calPut.status, 200);
      const calGet = await request(app)
        .get('/api/calendar/preferences')
        .set('Authorization', `Bearer ${tokenA}`);
      assert.equal(calGet.status, 200);
      assert.equal(calGet.body.success, true);

      // Support ticket creation + fetch
      const ticRes = await request(app)
        .post('/api/support/tickets')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ subject: `Audit ticket ${suffix}`, description: 'Testing persistence' });
      assert.equal(ticRes.status, 201);
      const ticList = await request(app)
        .get('/api/support/tickets/my')
        .set('Authorization', `Bearer ${tokenA}`);
      assert.equal(ticList.status, 200);
      assert.ok(JSON.stringify(ticList.body).includes(suffix));

      // Delete trade & confirm balance reverts to 10000
      const delTrade = await request(app)
        .delete(`/api/trades/${tradeId}`)
        .set('Authorization', `Bearer ${tokenA}`);
      assert.equal(delTrade.status, 200);
      const accReverted = await prisma.tradingAccount.findUnique({ where: { id: accountId } });
      assert.equal(Number(accReverted.currentBalance), 10000);
    });

    // =========================================================================
    // PART 2: REGRESSION GUARDS FOR ALL REMEDIATED DEFECTS (D1 - D25)
    // =========================================================================

    await t.test('[REGRESSION D1-D3] AI Trade Capture: L1 idempotency user-scoped, foreign strategy/setup rejected, SYNC_PLUS & ELITE allowed', async () => {
      const accA = await prisma.tradingAccount.create({
        data: { userId: userA.id, name: 'AI Acc A', startingBalance: 10000, currentBalance: 10000, currency: 'USD' },
      });
      const accB = await prisma.tradingAccount.create({
        data: { userId: userB.id, name: 'AI Acc B', startingBalance: 10000, currentBalance: 10000, currency: 'USD' },
      });
      const accSync = await prisma.tradingAccount.create({
        data: { userId: starterSyncUser.id, name: 'AI Acc Sync', startingBalance: 10000, currentBalance: 10000, currency: 'USD' },
      });

      const stratA = await prisma.strategy.create({
        data: { userId: userA.id, name: `Secret Strat A ${suffix}` },
      });
      const setupA = await prisma.setup.create({
        data: { strategyId: stratA.id, name: `Secret Setup A ${suffix}` },
      });

      // D1: L1 idempotencyStore strictly isolated by userId
      const sharedIdempKey = `shared-k-${suffix}`;
      createdSystemConfigKeys.push(`idemp:${userA.id}:${sharedIdempKey}`);
      createdSystemConfigKeys.push(`idemp:${userB.id}:${sharedIdempKey}`);

      const saveA = await request(app)
        .post('/api/ai/trade-capture/confirm-save')
        .set('Authorization', `Bearer ${tokenA}`)
        .set('X-Idempotency-Key', sharedIdempKey)
        .send({
          trade: {
            tradingAccountId: accA.id,
            pair: 'XAUUSD',
            direction: 'BUY',
            entryPrice: 2500,
            exitPrice: 2510,
            lotSize: 1,
            profitLossAmount: 1000,
            status: 'CLOSED',
            result: 'WIN',
          },
        });
      assert.equal(saveA.status, 201);
      assert.equal(saveA.body.savedCount, 1);

      const saveB = await request(app)
        .post('/api/ai/trade-capture/confirm-save')
        .set('Authorization', `Bearer ${tokenB}`)
        .set('X-Idempotency-Key', sharedIdempKey)
        .send({
          trade: {
            tradingAccountId: accB.id,
            pair: 'EURUSD',
            direction: 'SELL',
            entryPrice: 1.1,
            exitPrice: 1.09,
            lotSize: 1,
            profitLossAmount: 1000,
            status: 'CLOSED',
            result: 'WIN',
          },
        });
      assert.equal(saveB.status, 201);
      assert.equal(saveB.body.savedTrades[0].pair, 'EURUSD', 'User B must save its own EURUSD trade cleanly');
      const userBTradesCount = await prisma.trade.count({ where: { tradingAccountId: accB.id } });
      assert.equal(userBTradesCount, 1);

      // D2: Foreign strategyId/setupId rejected in confirm-save + unsafe imageUrl rejected
      const foreignStratSave = await request(app)
        .post('/api/ai/trade-capture/confirm-save')
        .set('Authorization', `Bearer ${tokenB}`)
        .set('X-Idempotency-Key', `b-idor-${suffix}`)
        .send({
          trade: {
            tradingAccountId: accB.id,
            pair: 'GBPUSD',
            direction: 'BUY',
            entryPrice: 1.25,
            exitPrice: 1.26,
            lotSize: 1,
            profitLossAmount: 400,
            status: 'CLOSED',
            result: 'WIN',
            strategyId: stratA.id,
            setupId: setupA.id,
          },
        });
      createdSystemConfigKeys.push(`idemp:${userB.id}:b-idor-${suffix}`);
      assert.equal(foreignStratSave.status, 400);
      assert.equal(foreignStratSave.body.failedCount, 1);

      const badImgSave = await request(app)
        .post('/api/ai/trade-capture/confirm-save')
        .set('Authorization', `Bearer ${tokenB}`)
        .send({
          trade: {
            tradingAccountId: accB.id,
            pair: 'GBPUSD',
            direction: 'BUY',
            entryPrice: 1.25,
            imageUrl: 'http://169.254.169.254/latest/meta-data',
          },
        });
      assert.equal(badImgSave.status, 400);

      // D3: SYNC_PLUS (Starter Sync) allowed on confirm-save + legacy ELITE normalized to PRO_SYNC
      const syncAllowed = await request(app)
        .post('/api/ai/trade-capture/confirm-save')
        .set('Authorization', `Bearer ${tokenStarterSync}`)
        .send({
          trade: {
            tradingAccountId: accSync.id,
            pair: 'EURUSD',
            direction: 'BUY',
            entryPrice: 1.1,
            lotSize: 1,
            status: 'ACTIVE',
          },
        });
      assert.equal(syncAllowed.status, 201);

      const legacyEliteUser = await createIsolatedUser('legacyElite', { subscriptionPlan: 'ELITE' });
      const accElite = await prisma.tradingAccount.create({
        data: { userId: legacyEliteUser.id, name: 'AI Acc Elite', startingBalance: 10000, currentBalance: 10000, currency: 'USD' },
      });
      const eliteAllowed = await request(app)
        .post('/api/ai/trade-capture/confirm-save')
        .set('Authorization', `Bearer ${signToken(legacyEliteUser)}`)
        .send({
          trade: {
            tradingAccountId: accElite.id,
            pair: 'GBPUSD',
            direction: 'BUY',
            entryPrice: 1.25,
            lotSize: 1,
            status: 'ACTIVE',
          },
        });
      assert.equal(eliteAllowed.status, 201);
    });

    await t.test('[REGRESSION D4-D6] Auth & Profile: password-reset requires matching email, password change revokes old JWTs, profile export returns 200 JSON', async () => {
      // D4: Password reset OTP strictly rejects mismatched email and succeeds with exact email
      const victimUser = await createIsolatedUser('otpVictim', {});
      const otpCode = '847291';
      const otpHash = crypto.createHash('sha256').update(otpCode).digest('hex');
      await prisma.user.update({
        where: { id: victimUser.id },
        data: {
          passwordResetTokenHash: otpHash,
          passwordResetExpiresAt: new Date(Date.now() + 15 * 60 * 1000),
          passwordResetUsedAt: null,
        },
      });

      const wrongEmailReset = await request(app)
        .post('/api/auth/password-reset/confirm')
        .set('X-Forwarded-For', '10.10.10.9')
        .send({
          email: 'completely-different-email@jahztest.local',
          code: otpCode,
          password: 'NewVictimPass123!',
        });
      assert.equal(wrongEmailReset.status, 400);

      const exactEmailReset = await request(app)
        .post('/api/auth/password-reset/confirm')
        .set('X-Forwarded-For', '10.10.10.10')
        .send({
          email: victimUser.email,
          code: otpCode,
          password: 'NewVictimPass123!',
        });
      assert.equal(exactEmailReset.status, 200);

      // D5: PUT /api/users/security/password increments tokenVersion & invalidates prior JWTs
      const pwUser = await createIsolatedUser('pwChange', {});
      const oldPwToken = signToken(pwUser);
      const pwChangeRes = await request(app)
        .put('/api/users/security/password')
        .set('Authorization', `Bearer ${oldPwToken}`)
        .send({ currentPassword: 'AuditPass123!', newPassword: 'ChangedPass123!' });
      assert.equal(pwChangeRes.status, 200);
      const oldTokenRejected = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${oldPwToken}`);
      assert.equal(oldTokenRejected.status, 401);

      // D6: GET /api/users/profile/export returns 200 JSON export
      const exportRes = await request(app)
        .get('/api/users/profile/export')
        .set('Authorization', `Bearer ${tokenA}`);
      assert.equal(exportRes.status, 200);
      assert.ok(exportRes.text.includes(userA.email));
    });

    await t.test('[REGRESSION D7-D8] Notifications & Push: dismissed global notifications stay hidden; push unsubscribe IDOR rejected', async () => {
      // D7: Global notification stays dismissed across reloads
      const globalNotif = await prisma.notification.create({
        data: {
          title: `Audit Global Notice ${suffix}`,
          message: 'Banner test',
          type: 'ANNOUNCEMENT',
          category: 'SYSTEM',
          isGlobal: true,
        },
      });
      createdNotificationIds.push(globalNotif.id);

      const list1 = await request(app)
        .get('/api/notifications')
        .set('Authorization', `Bearer ${tokenA}`);
      assert.equal(list1.status, 200);
      const createdRecipient = list1.body.notifications.find((r) => r.notificationId === globalNotif.id);
      assert.ok(createdRecipient);

      const delRec = await request(app)
        .delete(`/api/notifications/${createdRecipient.id}`)
        .set('Authorization', `Bearer ${tokenA}`);
      assert.equal(delRec.status, 200);

      const list2 = await request(app)
        .get('/api/notifications')
        .set('Authorization', `Bearer ${tokenA}`);
      assert.equal(list2.status, 200);
      const resurrected = list2.body.notifications.find((r) => r.notificationId === globalNotif.id);
      assert.equal(resurrected, undefined);

      // D8: Push unsubscribe IDOR blocked cleanly
      const endpointA = `https://fcm.audit.local/send/${suffix}`;
      await prisma.pushSubscription.create({
        data: {
          userId: userA.id,
          endpoint: endpointA,
          p256dh: 'p256dh-test-key',
          auth: 'auth-test-key',
        },
      });
      const unsubB = await request(app)
        .post('/api/push-notifications/unsubscribe')
        .set('Authorization', `Bearer ${tokenB}`)
        .send({ endpoint: endpointA });
      assert.equal(unsubB.status, 404);
      const stillExists = await prisma.pushSubscription.findUnique({ where: { endpoint: endpointA } });
      assert.ok(stillExists);
    });

    await t.test('[REGRESSION D9-D11] Accounts & Prop-Firm: clearing optional account fields persists null, FUNDED status/phase/settings preserved on edit, payout reservation & ledger archive on revert', async () => {
      // D9: Clearing optional strings via ""/null clears brokerName to null
      const reg = await request(app)
        .post('/api/accounts')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ name: 'Clear Test', brokerName: 'Pepperstone', startingBalance: 5000 });
      assert.equal(reg.status, 201);
      const updClear = await request(app)
        .put(`/api/accounts/${reg.body.id}`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ brokerName: '' });
      assert.equal(updClear.status, 200);
      assert.equal(updClear.body.brokerName, null);

      // D10 & D11: FUNDED 2-step prop-firm account preserves FUNDED state & phase statuses; payout reservations + revert ledger archive
      const propCreate = await request(app)
        .post('/api/accounts/prop-firm')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({
          name: 'FTMO 100k',
          firmName: 'FTMO',
          programmeName: 'Standard 2-Step',
          marketType: 'FUTURES',
          accountSize: 100000,
          currency: 'USD',
          evaluationType: 'TWO_STEP',
          dailyLossPercent: 5,
          maximumLossPercent: 10,
          drawdownType: 'STATIC',
          phases: [
            { phaseNumber: 1, name: 'Phase 1', profitTargetPercent: 10 },
            { phaseNumber: 2, name: 'Phase 2', profitTargetPercent: 5 },
          ],
        });
      assert.equal(propCreate.status, 201);
      const propAccId = propCreate.body.tradingAccountId;

      const advFunded = await request(app)
        .put(`/api/accounts/prop-firm/${propAccId}/advanced-settings`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ accountStatus: 'FUNDED', currentPhaseNumber: 2 });
      assert.equal(advFunded.status, 200);
      await prisma.propFirmPhase.updateMany({
        where: { propFirmAccountId: propCreate.body.id },
        data: { status: 'PASSED' },
      });

      await request(app)
        .post('/api/trades')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({
          tradingAccountId: propAccId,
          pair: 'EURUSD',
          direction: 'BUY',
          entryPrice: 1.1,
          exitPrice: 1.12,
          lotSize: 1,
          profitLossAmount: 1000,
          status: 'CLOSED',
          result: 'WIN',
          entryTime: '2026-11-24T10:00:00.000Z',
          exitTime: '2026-11-24T12:00:00.000Z',
        });

      const pay1 = await request(app)
        .post(`/api/accounts/prop-firm/${propAccId}/payouts`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ amountRequested: 800, paymentMethod: 'WIRE' });
      const pay2 = await request(app)
        .post(`/api/accounts/prop-firm/${propAccId}/payouts`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ amountRequested: 800, paymentMethod: 'WIRE' });
      assert.equal(pay1.status, 201);
      assert.equal(pay2.status, 400, 'Second overlapping payout exceeding remaining profit must be blocked');

      const markPaid = await request(app)
        .put(`/api/accounts/prop-firm/${propAccId}/payouts/${pay1.body.id}`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ status: 'PAID' });
      assert.equal(markPaid.status, 200);
      const accWhilePaid = await prisma.tradingAccount.findUnique({ where: { id: propAccId } });
      assert.equal(Number(accWhilePaid.currentBalance), 100200);

      const revertReq = await request(app)
        .put(`/api/accounts/prop-firm/${propAccId}/payouts/${pay1.body.id}`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ status: 'REQUESTED' });
      assert.equal(revertReq.status, 200);
      const propAccAfterRevert = await prisma.tradingAccount.findUnique({ where: { id: propAccId } });
      assert.equal(Number(propAccAfterRevert.currentBalance), 101000, 'PAYOUT ledger deduction archived cleanly on PAID -> REQUESTED revert');

      const propEdit = await request(app)
        .put(`/api/accounts/prop-firm/${propAccId}`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({
          name: 'FTMO 100k Renamed',
          firmName: 'FTMO',
          programmeName: 'Standard 2-Step',
          marketType: 'FUTURES',
          accountSize: 100000,
          currency: 'USD',
          evaluationType: 'TWO_STEP',
          dailyLossPercent: 5,
          maximumLossPercent: 10,
          phases: [
            { phaseNumber: 1, name: 'Phase 1', profitTargetPercent: 10 },
            { phaseNumber: 2, name: 'Phase 2', profitTargetPercent: 5 },
          ],
        });
      assert.equal(propEdit.status, 200);
      assert.equal(propEdit.body.accountStatus, 'FUNDED');
      assert.equal(propEdit.body.currentPhaseNumber, 2);
      assert.equal(propEdit.body.phases?.[0]?.status, 'PASSED');
    });

    await t.test('[REGRESSION D12-D17] Weekly Review 200, Deep Trade Review saves all fields & null booleans, pre-trade IDOR blocked, P&L edit clears stale result override, Strategy archives, HTML upload allowed', async () => {
      const accA = await request(app)
        .post('/api/accounts')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ name: 'Trades Defect Acc', startingBalance: 10000, currency: 'USD' });
      const accId = accA.body.id;

      // D12: PUT /api/weekly-reviews/:id now protected -> 401 unauthenticated, 200 authenticated
      const wrGen = await request(app)
        .post('/api/weekly-reviews/generate')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ weekStartDate: '2026-11-16', weekEndDate: '2026-11-22' });
      assert.ok([200, 201].includes(wrGen.status));
      const wrId = wrGen.body.data.id;

      const unauthWrPut = await request(app)
        .put(`/api/weekly-reviews/${wrId}`)
        .send({ mainMistake: 'Unauthorized overwrite' });
      assert.equal(unauthWrPut.status, 401);

      const wrPut = await request(app)
        .put(`/api/weekly-reviews/${wrId}`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ mainMistake: 'Stuck to plan' });
      assert.equal(wrPut.status, 200);
      assert.equal(wrPut.body.mainMistake, 'Stuck to plan');

      // D13: PUT /api/trades/:id/review persists all fields & keeps null booleans + syncs emotions/violations
      const strat = await request(app)
        .post('/api/strategies')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ name: `Strat For Archive ${suffix}` });
      assert.equal(strat.status, 201);

      const ruleForViolation = await request(app)
        .post('/api/rules')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ name: `Violation Rule ${suffix}` });
      assert.equal(ruleForViolation.status, 201);

      const tCreate = await request(app)
        .post('/api/trades')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({
          tradingAccountId: accId,
          pair: 'USDJPY',
          direction: 'SELL',
          entryPrice: 150,
          stopLoss: 151,
          takeProfit: 148,
          exitPrice: 151,
          lotSize: 1,
          profitLossAmount: -200,
          status: 'CLOSED',
          result: 'LOSS',
          strategyId: strat.body.id,
          session: 'LONDON',
          entryReason: 'Initial reason',
        });
      assert.equal(tCreate.status, 201);
      const tId = tCreate.body.id;

      const revPut = await request(app)
        .put(`/api/trades/${tId}/review`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({
          notesAfter: 'Reviewed notes',
          grade: 'B',
          session: 'NEW_YORK',
          entryReason: 'Updated reason',
          followedPlan: null,
          isAPlusSetup: null,
          newsRelated: null,
          emotionLogs: [{ stage: 'BEFORE_TRADE', emotion: 'CALM', intensity: 6, note: 'Focused' }],
          ruleViolations: [{ tradeRuleId: ruleForViolation.body.id, severity: 'MINOR', note: 'Slightly early' }],
        });
      assert.equal(revPut.status, 200);
      assert.equal(revPut.body.session, 'NEW_YORK');
      assert.equal(revPut.body.entryReason, 'Updated reason');
      assert.equal(revPut.body.followedPlan, null);
      assert.equal(revPut.body.emotionLogs.length, 1);
      assert.equal(revPut.body.ruleViolations.length, 1);

      // D14: POST /api/trades/pre-trade-check ignores/blocks foreign account ID
      const breachedProp = await prisma.tradingAccount.create({
        data: {
          userId: userA.id,
          name: 'Breached Prop A',
          isPropFirmAccount: true,
          startingBalance: 50000,
          currentBalance: 44000,
          propFirmAccount: {
            create: {
              firmName: 'FTMO',
              programmeName: '2-Step',
              marketType: 'FOREX_CFD',
              evaluationType: 'TWO_STEP',
              accountStatus: 'BREACHED',
            },
          },
        },
      });
      await prisma.userSettings.upsert({
        where: { userId: userB.id },
        update: {},
        create: { userId: userB.id },
      });
      const idorPreCheck = await request(app)
        .post('/api/trades/pre-trade-check')
        .set('Authorization', `Bearer ${tokenB}`)
        .send({ tradingAccountId: breachedProp.id, pair: 'EURUSD', riskAmount: 100 });
      assert.equal(idorPreCheck.status, 200);
      assert.equal(idorPreCheck.body.hardBlocks.some((b) => /breached\/failed prop-firm/i.test(b)), false);

      // D15: Editing profitLossAmount to +500 without explicit result clears stale manual override -> WIN
      const editPnL = await request(app)
        .put(`/api/trades/${tId}`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ profitLossAmount: 500 });
      assert.equal(editPnL.status, 200);
      assert.equal(editPnL.body.result, 'WIN');

      // D16: DELETE /api/strategies/:id archives strategy & preserves trade.strategyId link
      const delStrat = await request(app)
        .delete(`/api/strategies/${strat.body.id}`)
        .set('Authorization', `Bearer ${tokenA}`);
      assert.equal(delStrat.status, 200);
      const tAfterStratDel = await prisma.trade.findUnique({ where: { id: tId } });
      assert.equal(tAfterStratDel.strategyId, strat.body.id);

      // D17: .html MT4/MT5 upload passes csvUploadMiddleware filter
      const htmlImport = await request(app)
        .post('/api/trades/import')
        .set('Authorization', `Bearer ${tokenA}`)
        .attach('file', Buffer.from('<html><body>Report</body></html>'), {
          filename: 'statement.html',
          contentType: 'text/html',
        });
      assert.ok(!/Please upload a valid CSV file/i.test(htmlImport.body?.message || ''));
    });

    await t.test('[REGRESSION D18-D19 & PSYCHOLOGY] AI clear history preserves quota, journal-draft blocks foreign tradeId, /api/ai/psychology queues & stores request', async () => {
      const foreignAcc = await prisma.tradingAccount.create({
        data: { userId: userA.id, name: 'Foreign AI Acc', startingBalance: 5000, currentBalance: 5000 },
      });
      const foreignTrade = await prisma.trade.create({
        data: { tradingAccountId: foreignAcc.id, pair: 'NAS100', direction: 'BUY', lotSize: 1, status: 'CLOSED', result: 'WIN', profitLossAmount: 250 },
      });

      const fakeReq = await prisma.aiRequest.create({
        data: {
          userId: userB.id,
          featureType: 'EDGE_FINDER',
          status: 'COMPLETED',
          provider: 'test',
          model: 'test',
          promptVersion: '1.0',
          inputSnapshot: {},
        },
      });
      assert.ok(fakeReq.id);

      // Foreign tradeId blocked with 404 on generateJournalDraft
      const draftIdor = await request(app)
        .post('/api/ai/journal-draft')
        .set('Authorization', `Bearer ${tokenB}`)
        .send({ draftType: 'IMPROVE_NOTES', tradeData: { id: foreignTrade.id } });
      assert.equal(draftIdor.status, 404);

      const usageBefore = await request(app)
        .get('/api/ai/usage')
        .set('Authorization', `Bearer ${tokenB}`);
      assert.equal(usageBefore.status, 200);
      assert.ok(usageBefore.body.totalCurrentMonth >= 1);

      // DELETE /api/ai/usage hides list while preserving billing quota counter
      const delUsage = await request(app)
        .delete('/api/ai/usage')
        .set('Authorization', `Bearer ${tokenB}`);
      assert.equal(delUsage.status, 200);

      const usageAfter = await request(app)
        .get('/api/ai/usage')
        .set('Authorization', `Bearer ${tokenB}`);
      assert.ok(usageAfter.body.totalCurrentMonth >= 1, 'Monthly quota count must NOT reset on history clear');
      assert.equal(usageAfter.body.requests.length, 0);

      // Psychology insights endpoint queues real AiRequest and fails cleanly when <3 closed trades
      const psychRes = await request(app)
        .post('/api/ai/psychology')
        .set('Authorization', `Bearer ${tokenB}`);
      assert.equal(psychRes.status, 200);
      assert.ok(psychRes.body.requestId);
      const latestPsych = await request(app)
        .get('/api/ai/psychology/latest')
        .set('Authorization', `Bearer ${tokenB}`);
      assert.equal(latestPsych.status, 200);
    });

    await t.test('[REGRESSION D20-D24] Support guest IDOR blocked, Mentor peer submission isolated, send-summary accepts markdownLetter, Invite promo hidden/gated, Feedback BUG/FEATURE persist cleanly', async () => {
      // D20: Guest ContactMessage returns 403 to unrelated authenticated user
      const guestThread = await prisma.contactMessage.create({
        data: {
          name: 'Secret Guest',
          email: `guest_${suffix}@example.com`,
          subject: 'Private Payment Issue',
          message: 'My card failed',
          userId: null,
          internalNotes: {
            create: {
              authorId: userA.id,
              content: 'Internal admin secret note',
            },
          },
        },
      });
      createdContactIds.push(guestThread.id);

      const idorThread = await request(app)
        .get(`/api/support/threads/${guestThread.id}`)
        .set('Authorization', `Bearer ${tokenB}`);
      assert.equal(idorThread.status, 403);

      // D21 & D22: Mentor group peer submission hidden from peer students & send-summary accepts summary & markdownLetter
      const student2 = await createIsolatedUser('student2', { subscriptionPlan: 'FREE' });
      const tokenStudent2 = signToken(student2);

      const groupRes = await request(app)
        .post('/api/mentors/groups')
        .set('Authorization', `Bearer ${tokenMentor}`)
        .send({ name: `Audit Cohort ${suffix}`, description: 'Test cohort' });
      assert.equal(groupRes.status, 201);
      const groupId = groupRes.body.id;

      await prisma.mentorStudent.createMany({
        data: [
          { mentorGroupId: groupId, studentId: freeUser.id, status: 'ACTIVE' },
          { mentorGroupId: groupId, studentId: student2.id, status: 'ACTIVE' },
        ],
      });

      const assignRes = await request(app)
        .post(`/api/mentors/groups/${groupId}/assignments`)
        .set('Authorization', `Bearer ${tokenMentor}`)
        .send({ title: 'Week 1 Task', instructions: 'Submit reflection' });
      assert.equal(assignRes.status, 201);

      const subRes = await request(app)
        .post(`/api/mentors/assignments/${assignRes.body.id}/submit`)
        .set('Authorization', `Bearer ${tokenFree}`)
        .send({ content: `CONFIDENTIAL_PEER_NOTE_${suffix}` });
      assert.equal(subRes.status, 201);

      const student2View = await request(app)
        .get(`/api/mentors/groups/${groupId}/assignments`)
        .set('Authorization', `Bearer ${tokenStudent2}`);
      assert.equal(student2View.status, 200);
      assert.equal(
        JSON.stringify(student2View.body).includes(`CONFIDENTIAL_PEER_NOTE_${suffix}`),
        false
      );

      const summaryCompat = await request(app)
        .post(`/api/mentors/students/${freeUser.id}/send-summary`)
        .set('Authorization', `Bearer ${tokenMentor}`)
        .send({ markdownLetter: 'Great execution this week!' });
      assert.equal(summaryCompat.status, 201);

      // D23 [HARDENED Batch 2]: Invite-only promotion excluded from /available & blocked from direct /:id/redeem AND redeem-code (403)
      const secretSlug = `vip-secret-${suffix}`;
      const invitePromo = await prisma.promotion.create({
        data: {
          name: `VIP Invite Promo ${suffix}`,
          slug: secretSlug,
          description: 'Invite only',
          planGranted: 'PRO',
          applicablePlans: ['PRO'],
          requiresInvite: true,
          isActive: true,
          endsAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        },
      });
      createdPromoIds.push(invitePromo.id);

      const availRes = await request(app)
        .get('/api/promotions/available')
        .set('Authorization', `Bearer ${tokenFree}`);
      assert.equal(availRes.status, 200);
      assert.equal(JSON.stringify(availRes.body.promotions).includes(secretSlug), false);

      const directRedeem = await request(app)
        .post(`/api/promotions/${invitePromo.id}/redeem`)
        .set('Authorization', `Bearer ${tokenFree}`)
        .send({});
      assert.equal(directRedeem.status, 403);

      const codeRedeem = await request(app)
        .post('/api/promotions/redeem-code')
        .set('Authorization', `Bearer ${tokenFree}`)
        .send({ code: secretSlug });
      assert.equal(codeRedeem.status, 403);

      // D24: POST /api/feedback type=BUG and type=FEATURE persist 201 cleanly
      const bugFb = await request(app)
        .post('/api/feedback')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ type: 'BUG', subject: 'Audit bug test', description: 'Persists cleanly' });
      assert.equal(bugFb.status, 201);
      const featFb = await request(app)
        .post('/api/feedback')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ type: 'FEATURE', subject: 'Audit feature test', description: 'Persists cleanly' });
      assert.equal(featFb.status, 201);
    });
  } finally {
    // Thorough cleanup of all ephemeral test records
    if (createdSystemConfigKeys.length > 0) {
      await prisma.systemConfig.deleteMany({ where: { key: { in: createdSystemConfigKeys } } }).catch(() => {});
    }
    if (createdNotificationIds.length > 0) {
      await prisma.notificationRecipient.deleteMany({ where: { notificationId: { in: createdNotificationIds } } }).catch(() => {});
      await prisma.notification.deleteMany({ where: { id: { in: createdNotificationIds } } }).catch(() => {});
    }
    if (createdContactIds.length > 0) {
      await prisma.contactInternalNote?.deleteMany({ where: { contactMessageId: { in: createdContactIds } } }).catch(() => {});
      await prisma.contactThread?.deleteMany({ where: { contactMessageId: { in: createdContactIds } } }).catch(() => {});
      await prisma.contactMessage?.deleteMany({ where: { id: { in: createdContactIds } } }).catch(() => {});
    }
    if (createdPromoIds.length > 0) {
      await prisma.subscriptionHistory?.deleteMany({ where: { promotionId: { in: createdPromoIds } } }).catch(() => {});
      await prisma.promotion?.deleteMany({ where: { id: { in: createdPromoIds } } }).catch(() => {});
    }
    if (createdUserIds.length > 0) {
      await prisma.pushSubscription?.deleteMany({ where: { userId: { in: createdUserIds } } }).catch(() => {});
      await prisma.aiRequest?.deleteMany({ where: { userId: { in: createdUserIds } } }).catch(() => {});
      await prisma.mentorCoachingSummary?.deleteMany({
        where: { OR: [{ mentorId: { in: createdUserIds } }, { studentId: { in: createdUserIds } }] },
      }).catch(() => {});
      await prisma.mentorAssignmentSubmission?.deleteMany({ where: { studentId: { in: createdUserIds } } }).catch(() => {});
      await prisma.mentorAssignment?.deleteMany({ where: { mentorGroup: { mentorId: { in: createdUserIds } } } }).catch(() => {});
      await prisma.mentorStudent?.deleteMany({
        where: { OR: [{ studentId: { in: createdUserIds } }, { mentorGroup: { mentorId: { in: createdUserIds } } }] },
      }).catch(() => {});
      await prisma.mentorGroup?.deleteMany({ where: { mentorId: { in: createdUserIds } } }).catch(() => {});
      await prisma.sharedDailyReview?.deleteMany({ where: { userId: { in: createdUserIds } } }).catch(() => {});
      await prisma.dailyReview?.deleteMany({ where: { userId: { in: createdUserIds } } }).catch(() => {});
      await prisma.weeklyReview?.deleteMany({ where: { userId: { in: createdUserIds } } }).catch(() => {});
      await prisma.bugReport?.deleteMany({ where: { reporterId: { in: createdUserIds } } }).catch(() => {});
      await prisma.featureRequest?.deleteMany({ where: { userId: { in: createdUserIds } } }).catch(() => {});
      await prisma.supportTicket?.deleteMany({ where: { userId: { in: createdUserIds } } }).catch(() => {});
      await prisma.tradeScreenshot?.deleteMany({ where: { trade: { tradingAccount: { userId: { in: createdUserIds } } } } }).catch(() => {});
      await prisma.tradeRuleViolation?.deleteMany({ where: { trade: { tradingAccount: { userId: { in: createdUserIds } } } } }).catch(() => {});
      await prisma.emotionLog?.deleteMany({ where: { trade: { tradingAccount: { userId: { in: createdUserIds } } } } }).catch(() => {});
      await prisma.trade.deleteMany({ where: { tradingAccount: { userId: { in: createdUserIds } } } }).catch(() => {});
      await prisma.accountTransaction.deleteMany({ where: { userId: { in: createdUserIds } } }).catch(() => {});
      await prisma.propFirmPayout.deleteMany({
        where: { propFirmAccount: { tradingAccount: { userId: { in: createdUserIds } } } },
      }).catch(() => {});
      await prisma.propFirmPhase.deleteMany({
        where: { propFirmAccount: { tradingAccount: { userId: { in: createdUserIds } } } },
      }).catch(() => {});
      await prisma.propFirmAccount.deleteMany({
        where: { tradingAccount: { userId: { in: createdUserIds } } },
      }).catch(() => {});
      await prisma.tradingAccount.deleteMany({ where: { userId: { in: createdUserIds } } }).catch(() => {});
      await prisma.setup.deleteMany({ where: { strategy: { userId: { in: createdUserIds } } } }).catch(() => {});
      await prisma.strategy.deleteMany({ where: { userId: { in: createdUserIds } } }).catch(() => {});
      await prisma.tradeRule.deleteMany({ where: { userId: { in: createdUserIds } } }).catch(() => {});
      await prisma.subscriptionHistory.deleteMany({ where: { userId: { in: createdUserIds } } }).catch(() => {});
      await prisma.userSettings.deleteMany({ where: { userId: { in: createdUserIds } } }).catch(() => {});
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } }).catch(() => {});
    }
    await prisma.$disconnect();
  }
});
