const test = require('node:test');
const assert = require('node:assert/strict');
if (!process.env.JWT_SECRET) {
  require('dotenv').config();
}

const express = require('express');
const cookieParser = require('cookie-parser');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();

const userRoutes = require('../src/routes/userRoutes');
const settingsRoutes = require('../src/routes/settingsRoutes');
const tradingAccountRoutes = require('../src/routes/tradingAccountRoutes');
const aiRoutes = require('../src/routes/aiRoutes');
const { checkAiAllowance } = require('../src/services/entitlementService');
const { parseTradeFromText } = require('../src/services/aiTradeCaptureService');

const buildBatch3TestApp = () => {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '5mb' }));
  app.use(cookieParser());

  app.use('/api/users', userRoutes);
  app.use('/api/users/settings', settingsRoutes);
  app.use('/api/accounts', tradingAccountRoutes);
  app.use('/api/ai', aiRoutes);

  app.use((err, req, res, next) => {
    const status = err.statusCode || 500;
    res.status(status).json({ message: err.message || 'Server error' });
  });

  return app;
};

const signToken = (user, extraClaims = {}, expiresIn = '1h') => {
  return jwt.sign(
    { userId: user.id, tokenVersion: user.tokenVersion || 0, ...extraClaims },
    process.env.JWT_SECRET,
    { expiresIn }
  );
};

test('Batch 3 P1 Reliability: broker profiles, account DTO privacy/ownership, psychology quota & AI capture fallback', async (t) => {
  const app = buildBatch3TestApp();
  const suffix = `${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  const passwordHash = await bcrypt.hash('Batch3Reliability2026!', 10);
  const createdUserIds = [];

  const createTempUser = async (tag, overrides = {}) => {
    const u = await prisma.user.create({
      data: {
        email: `b3_${tag}_${suffix}@jahztest.local`,
        name: `B3 ${tag}`,
        passwordHash,
        emailVerified: true,
        role: 'TRADER',
        subscriptionPlan: 'PRO_SYNC',
        subscriptionStatus: 'ACTIVE',
        ...overrides,
      },
    });
    createdUserIds.push(u.id);
    return u;
  };

  t.after(async () => {
    if (createdUserIds.length > 0) {
      await prisma.aiRequest.deleteMany({ where: { userId: { in: createdUserIds } } }).catch(() => {});
      await prisma.trade.deleteMany({ where: { tradingAccount: { userId: { in: createdUserIds } } } }).catch(() => {});
      await prisma.accountTransaction.deleteMany({ where: { userId: { in: createdUserIds } } }).catch(() => {});
      await prisma.propFirmProgressSnapshot.deleteMany({ where: { propFirmAccount: { tradingAccount: { userId: { in: createdUserIds } } } } }).catch(() => {});
      await prisma.propFirmPhase.deleteMany({ where: { propFirmAccount: { tradingAccount: { userId: { in: createdUserIds } } } } }).catch(() => {});
      await prisma.propFirmAccount.deleteMany({ where: { tradingAccount: { userId: { in: createdUserIds } } } }).catch(() => {});
      await prisma.tradingAccount.deleteMany({ where: { userId: { in: createdUserIds } } }).catch(() => {});
      await prisma.userSettings.deleteMany({ where: { userId: { in: createdUserIds } } }).catch(() => {});
      for (const uid of createdUserIds) {
        await prisma.systemConfig.deleteMany({ where: { key: { startsWith: `idemp:${uid}:` } } }).catch(() => {});
      }
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } }).catch(() => {});
    }
    await prisma.$disconnect();
  });

  await t.test('1. DB-persisted Broker Profiles in UserSettings (validates, saves, and rejects malformed payloads)', async () => {
    const user = await createTempUser('broker_prof');
    const tok = signToken(user);

    const validProfiles = [
      {
        id: 'default_standard_profile',
        name: 'Standard Broker Profile',
        accountCurrency: 'USD',
        commissionPerLot: 0,
        commissionType: 'ROUND_TRIP',
        defaultSpreadPips: 0,
        defaultSlippagePips: 0,
        instrumentOverrides: {},
      },
      {
        id: 'broker_profile_icm',
        name: 'IC Markets Raw',
        accountCurrency: 'USD',
        commissionPerLot: 7,
        commissionType: 'ROUND_TRIP',
        defaultSpreadPips: 0.2,
        defaultSlippagePips: 0.1,
        instrumentOverrides: {
          XAUUSD: {
            contractSize: 100,
            tickSize: 0.01,
            tickValue: 1,
            lotStep: 0.01,
            minLot: 0.01,
            maxLot: 50,
          },
        },
        updatedAt: '2026-11-30T12:00:00.000Z',
      },
    ];

    const saveRes = await request(app)
      .put('/api/users/settings/risk')
      .set('Authorization', `Bearer ${tok}`)
      .send({ brokerProfiles: validProfiles });
    assert.equal(saveRes.status, 200);
    assert.equal(Array.isArray(saveRes.body.brokerProfiles), true);
    assert.equal(saveRes.body.brokerProfiles.length, 2);
    assert.equal(saveRes.body.brokerProfiles[1].name, 'IC Markets Raw');

    const getRes = await request(app)
      .get('/api/users/settings')
      .set('Authorization', `Bearer ${tok}`);
    assert.equal(getRes.status, 200);
    assert.equal(getRes.body.brokerProfiles.length, 2);
    assert.equal(getRes.body.brokerProfiles[1].instrumentOverrides.XAUUSD.contractSize, 100);

    // Malformed payloads: unknown field, negative commission, >30 items
    const badUnknownKey = await request(app)
      .put('/api/users/settings/risk')
      .set('Authorization', `Bearer ${tok}`)
      .send({
        brokerProfiles: [{ ...validProfiles[0], evilKey: 'x' }],
      });
    assert.equal(badUnknownKey.status, 400);

    const badNegComm = await request(app)
      .put('/api/users/settings/risk')
      .set('Authorization', `Bearer ${tok}`)
      .send({
        brokerProfiles: [{ ...validProfiles[0], commissionPerLot: -5 }],
      });
    assert.equal(badNegComm.status, 400);

    const tooMany = Array.from({ length: 31 }, (_, i) => ({
      id: `p_${i}`,
      name: `Profile ${i}`,
    }));
    const badMaxRes = await request(app)
      .put('/api/users/settings/risk')
      .set('Authorization', `Bearer ${tok}`)
      .send({ brokerProfiles: tooMany });
    assert.equal(badMaxRes.status, 400);

    // Ensure original saved DB rows remained intact after 400 rejections
    const dbSettings = await prisma.userSettings.findUnique({ where: { userId: user.id } });
    assert.equal(dbSettings.brokerProfiles.length, 2);
    assert.equal(dbSettings.brokerProfiles[1].id, 'broker_profile_icm');
  });

  await t.test('2. Trading Account DTO sanitization across all endpoints/export + ownership before reconcile', async () => {
    const userA = await createTempUser('acc_owner', { subscriptionPlan: 'PRO_SYNC' });
    const userB = await createTempUser('acc_other', { subscriptionPlan: 'PRO_SYNC' });
    const tokA = signToken(userA);
    const tokB = signToken(userB);

    // Seed Regular Account with secrets AND an intentional cached-balance drift
    // so if reconcileAccountBalance ever ran before ownership check, it would mutate currentBalance!
    const regAcc = await prisma.tradingAccount.create({
      data: {
        userId: userA.id,
        name: 'A Regular Secret Acc',
        startingBalance: 10000,
        currentBalance: 9876.54,
        currency: 'USD',
        syncToken: `jj_mt_secret_${suffix}`,
        syncEnabled: true,
        cloudInvestorPassword: 'enc:v1:secretinvestorcipher',
      },
    });
    await prisma.accountTransaction.create({
      data: {
        tradingAccountId: regAcc.id,
        userId: userA.id,
        type: 'OPENING_BALANCE',
        direction: 'INFLOW',
        amount: 10000,
        signedAmount: 10000,
        currency: 'USD',
        occurredAt: new Date(),
      },
    });

    // Seed PropFirm Account with secrets
    const propTradingAcc = await prisma.tradingAccount.create({
      data: {
        userId: userA.id,
        name: 'A Prop Secret Acc',
        accountCategory: 'PROP_FIRM',
        isPropFirmAccount: true,
        startingBalance: 50000,
        currentBalance: 50000,
        currency: 'USD',
        syncToken: `jj_mt_prop_secret_${suffix}`,
        syncEnabled: true,
        cloudInvestorPassword: 'enc:v1:propinvestorcipher',
        propFirmAccount: {
          create: {
            firmName: 'AuditFirm',
            programmeName: 'TwoStep',
            marketType: 'FOREX_CFD',
            evaluationType: 'TWO_STEP',
            accountStatus: 'ACTIVE',
          },
        },
      },
    });

    // User B calls GET /api/accounts/:userARegularId -> must 404 AND must NOT reconcile User A's drifted balance!
    const beforeAccA = await prisma.tradingAccount.findUnique({ where: { id: regAcc.id } });
    const idorGet = await request(app)
      .get(`/api/accounts/${regAcc.id}`)
      .set('Authorization', `Bearer ${tokB}`);
    assert.equal(idorGet.status, 404);
    const afterIdorAccA = await prisma.tradingAccount.findUnique({ where: { id: regAcc.id } });
    assert.equal(afterIdorAccA.currentBalance, beforeAccA.currentBalance, 'Ownership check must run BEFORE reconcileAccountBalance');
    assert.equal(afterIdorAccA.updatedAt.getTime(), beforeAccA.updatedAt.getTime(), 'Unauthorized GET must not mutate User A updatedAt');

    // Verify GET /api/accounts, GET /api/accounts/:id, PUT /api/accounts/:id, GET /api/accounts/prop-firm/:id, GET /api/users/profile/export
    const assertSanitizedAccount = (obj, label) => {
      assert.equal(Object.prototype.hasOwnProperty.call(obj, 'cloudInvestorPassword'), false, `${label}: cloudInvestorPassword must be omitted`);
      assert.equal(Object.prototype.hasOwnProperty.call(obj, 'syncToken'), false, `${label}: syncToken must be omitted`);
      assert.equal(obj.hasCloudInvestorPassword, true, `${label}: hasCloudInvestorPassword must be true`);
      assert.equal(obj.hasSyncToken, true, `${label}: hasSyncToken must be true`);
    };

    const listRes = await request(app).get('/api/accounts').set('Authorization', `Bearer ${tokA}`);
    assert.equal(listRes.status, 200);
    assertSanitizedAccount(listRes.body.find((a) => a.id === regAcc.id), 'GET /api/accounts (regular)');
    assertSanitizedAccount(listRes.body.find((a) => a.id === propTradingAcc.id), 'GET /api/accounts (prop)');

    const getByIdRes = await request(app).get(`/api/accounts/${regAcc.id}`).set('Authorization', `Bearer ${tokA}`);
    assert.equal(getByIdRes.status, 200);
    assertSanitizedAccount(getByIdRes.body, 'GET /api/accounts/:id');

    const updateRes = await request(app)
      .put(`/api/accounts/${regAcc.id}`)
      .set('Authorization', `Bearer ${tokA}`)
      .send({ name: 'A Regular Secret Acc Updated' });
    assert.equal(updateRes.status, 200);
    assertSanitizedAccount(updateRes.body, 'PUT /api/accounts/:id');

    const propRes = await request(app)
      .get(`/api/accounts/prop-firm/${propTradingAcc.id}`)
      .set('Authorization', `Bearer ${tokA}`);
    assert.equal(propRes.status, 200);
    assertSanitizedAccount(propRes.body.tradingAccount, 'GET /api/accounts/prop-firm/:id');

    const exportRes = await request(app)
      .get('/api/users/profile/export')
      .set('Authorization', `Bearer ${tokA}`);
    assert.equal(exportRes.status, 200);
    const exportedJson = JSON.parse(exportRes.text);
    assert.equal(exportedJson.passwordHash, undefined);
    assert.equal(exportedJson.tokenVersion, undefined);
    assertSanitizedAccount(exportedJson.tradingAccounts.find((a) => a.id === regAcc.id), 'GET /api/users/profile/export');

    // One-time sync token generation DOES return syncToken once, then GET /api/accounts/:id omits it
    const genRes = await request(app)
      .post(`/api/accounts/${regAcc.id}/sync-token`)
      .set('Authorization', `Bearer ${tokA}`);
    assert.equal(genRes.status, 200);
    assert.ok(genRes.body.syncToken && genRes.body.syncToken.startsWith('jj_mt_'), 'POST /sync-token returns one-time token');

    const postGenGet = await request(app).get(`/api/accounts/${regAcc.id}`).set('Authorization', `Bearer ${tokA}`);
    assert.equal(postGenGet.status, 200);
    assertSanitizedAccount(postGenGet.body, 'GET /api/accounts/:id after sync-token');
  });

  await t.test('3. Psychology Insights uses PSYCHOLOGY_INSIGHTS enum, deduplicates in-flight jobs (409), and isolates Edge Finder quota', async () => {
    const proUser = await createTempUser('psych_quota', { subscriptionPlan: 'PRO', subscriptionStatus: 'ACTIVE' });
    const tok = signToken(proUser);

    // Concurrent double-click test -> only 1 row created with featureType === 'PSYCHOLOGY_INSIGHTS'
    const [r1, r2] = await Promise.all([
      request(app).post('/api/ai/psychology').set('Authorization', `Bearer ${tok}`),
      request(app).post('/api/ai/psychology').set('Authorization', `Bearer ${tok}`),
    ]);
    assert.deepEqual([r1.status, r2.status].sort((a, b) => a - b), [200, 409]);

    const rowsAfterConcurrent = await prisma.aiRequest.findMany({ where: { userId: proUser.id } });
    assert.equal(rowsAfterConcurrent.length, 1);
    assert.equal(rowsAfterConcurrent[0].featureType, 'PSYCHOLOGY_INSIGHTS');

    // Seed an active PROCESSING PSYCHOLOGY_INSIGHTS job -> subsequent call returns 409 referencing its requestId
    await prisma.aiRequest.deleteMany({ where: { userId: proUser.id } });
    const activeJob = await prisma.aiRequest.create({
      data: {
        userId: proUser.id,
        featureType: 'PSYCHOLOGY_INSIGHTS',
        status: 'PROCESSING',
        provider: 'OpenAI',
        model: 'gpt-4o-mini',
        promptVersion: '1.0',
        startedAt: new Date(),
        inputSnapshot: { subtype: 'PSYCHOLOGY_INSIGHTS' },
      },
    });

    const dupRes = await request(app)
      .post('/api/ai/psychology')
      .set('Authorization', `Bearer ${tok}`);
    assert.equal(dupRes.status, 409);
    assert.equal(dupRes.body.requestId, activeJob.id);

    // Verify quota isolation: PSYCHOLOGY_INSIGHTS = 1 used, ANALYTICS_ASSISTANT = 0 used
    const psychAllowance = await checkAiAllowance(proUser, 'PSYCHOLOGY_INSIGHTS');
    const analyticsAllowance = await checkAiAllowance(proUser, 'ANALYTICS_ASSISTANT');
    assert.equal(psychAllowance.current, 1);
    assert.equal(analyticsAllowance.current, 0);

    // Mark active job COMPLETED -> GET /api/ai/psychology/latest returns it
    await prisma.aiRequest.update({
      where: { id: activeJob.id },
      data: {
        status: 'COMPLETED',
        completedAt: new Date(),
        structuredOutput: { disciplineScore: 88 },
      },
    });
    const latestRes = await request(app)
      .get('/api/ai/psychology/latest')
      .set('Authorization', `Bearer ${tok}`);
    assert.equal(latestRes.status, 200);
    assert.equal(latestRes.body.request.id, activeJob.id);
    assert.equal(latestRes.body.request.featureType, 'PSYCHOLOGY_INSIGHTS');
  });

  await t.test('4. AI Trade Capture text fallback for omitted symbol/volume + idempotent confirm-save regression', async () => {
    const user = await createTempUser('ai_fallback', { subscriptionPlan: 'PRO_SYNC' });
    const tok = signToken(user);

    const acc = await prisma.tradingAccount.create({
      data: {
        userId: user.id,
        name: 'AI Fallback Acc',
        startingBalance: 10000,
        currentBalance: 10000,
        currency: 'USD',
      },
    });

    const parsed = await parseTradeFromText({
      text: 'Bought 0.5 lots GBPUSD at 1.2500, SL 1.2480, TP 1.2560, made $100',
      currentDraft: {},
      userAccounts: [acc],
      mockExtraction: {
        instrument: null,
        direction: 'BUY',
        entryPrice: 1.25,
        exitPrice: 1.252,
        stopLoss: 1.248,
        takeProfit: 1.256,
        volume: null,
        grossProfit: 100,
        commission: 0,
        swap: 0,
        fees: 0,
        accountName: null,
        strategyName: null,
        setupType: null,
        timeframe: null,
        entryReason: null,
        exitReason: null,
        notes: null,
        emotions: [],
        lessonsLearned: null,
        breakEvenMentioned: false,
        trailingStopMentioned: false,
        status: 'CLOSED',
        assistantReply: 'Extracted GBPUSD details.',
        missingFields: [],
        confidenceScore: 0.9,
      },
    });

    assert.equal(parsed.updatedDraft.pair, 'GBPUSD');
    assert.equal(parsed.updatedDraft.lotSize, 0.5);
    assert.equal(parsed.updatedDraft.profitLossAmount, 100);

    // Regression: idempotent confirm-save creates 1 trade and updates account balance once
    const idempKey = `b3_idemp_${suffix}`;
    const tradePayload = {
      trade: {
        tradingAccountId: acc.id,
        pair: parsed.updatedDraft.pair,
        direction: parsed.updatedDraft.direction,
        entryPrice: 1.25,
        exitPrice: 1.252,
        stopLoss: 1.248,
        takeProfit: 1.256,
        lotSize: parsed.updatedDraft.lotSize,
        grossProfit: 100,
        profitLossAmount: 100,
        status: 'CLOSED',
        result: 'WIN',
      },
    };

    const firstSave = await request(app)
      .post('/api/ai/trade-capture/confirm-save')
      .set('Authorization', `Bearer ${tok}`)
      .set('x-idempotency-key', idempKey)
      .send(tradePayload);
    assert.equal(firstSave.status, 201);

    const replaySave = await request(app)
      .post('/api/ai/trade-capture/confirm-save')
      .set('Authorization', `Bearer ${tok}`)
      .set('x-idempotency-key', idempKey)
      .send(tradePayload);
    assert.equal(replaySave.status, 200);

    const tradesCount = await prisma.trade.count({ where: { tradingAccountId: acc.id } });
    assert.equal(tradesCount, 1);
    const updatedAcc = await prisma.tradingAccount.findUnique({ where: { id: acc.id } });
    assert.equal(updatedAcc.currentBalance, 10100);
  });
});
