const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const cookieParser = require('cookie-parser');
const request = require('supertest');
const jwt = require('jsonwebtoken');

const prisma = require('../src/config/prisma');
const aiRoutes = require('../src/routes/aiRoutes');
const tradeRoutes = require('../src/routes/tradeRoutes');
const miscRoutes = require('../src/routes/miscRoutes');

const JWT_SECRET = process.env.JWT_SECRET || 'your_jwt_secret_key_change_in_production';

const makeApp = () => {
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use('/api/ai', aiRoutes);
  app.use('/api/trades', tradeRoutes);
  app.use('/api', miscRoutes);
  return app;
};

const app = makeApp();

const makeToken = (user) =>
  jwt.sign({ userId: user.id, role: user.role, tokenVersion: user.tokenVersion || 0 }, JWT_SECRET, {
    expiresIn: '1h',
  });

test('Three features verification — Rule Violations/Mistakes, Vision Hub & duplicate guard, Journal Draft hydration', async (t) => {
  const stamp = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  let userA, userB, tokenA, tokenB, accA, accB, tradeA, shotA1, shotA2, shotB1, ruleA;

  t.before(async () => {
    userA = await prisma.user.create({
      data: {
        email: `three-a-${stamp}@example.com`,
        name: 'Three Features A',
        passwordHash: 'hashed',
        role: 'TRADER',
        subscriptionPlan: 'PRO',
        subscriptionStatus: 'ACTIVE',
      },
    });
    userB = await prisma.user.create({
      data: {
        email: `three-b-${stamp}@example.com`,
        name: 'Three Features B',
        passwordHash: 'hashed',
        role: 'TRADER',
        subscriptionPlan: 'PRO',
        subscriptionStatus: 'ACTIVE',
      },
    });
    await prisma.userSettings.create({
      data: { userId: userA.id, enableJahzAi: true, allowScreenshotAnalysis: true, includeScreenshots: true },
    });
    await prisma.userSettings.create({
      data: { userId: userB.id, enableJahzAi: true, allowScreenshotAnalysis: true, includeScreenshots: true },
    });

    tokenA = makeToken(userA);
    tokenB = makeToken(userB);

    accA = await prisma.tradingAccount.create({
      data: {
        userId: userA.id,
        name: 'Account A',
        accountCategory: 'REGULAR',
        startingBalance: 10000,
        currentBalance: 10000,
        currency: 'USD',
      },
    });
    accB = await prisma.tradingAccount.create({
      data: {
        userId: userB.id,
        name: 'Account B',
        accountCategory: 'REGULAR',
        startingBalance: 10000,
        currentBalance: 10000,
        currency: 'USD',
      },
    });

    tradeA = await prisma.trade.create({
      data: {
        tradingAccountId: accA.id,
        pair: 'XAUUSD',
        direction: 'BUY',
        status: 'CLOSED',
        result: 'LOSS',
        profitLossAmount: -120,
        riskRewardRatio: 2,
      },
    });
    const tradeB = await prisma.trade.create({
      data: {
        tradingAccountId: accB.id,
        pair: 'EURUSD',
        direction: 'SELL',
        status: 'CLOSED',
        result: 'WIN',
        profitLossAmount: 90,
      },
    });

    shotA1 = await prisma.tradeScreenshot.create({
      data: { tradeId: tradeA.id, imageUrl: '/uploads/screenshots/test-a1.png', screenshotType: 'BEFORE_ENTRY' },
    });
    shotA2 = await prisma.tradeScreenshot.create({
      data: { tradeId: tradeA.id, imageUrl: '/uploads/screenshots/test-a2.png', screenshotType: 'POST_ANALYSIS' },
    });
    shotB1 = await prisma.tradeScreenshot.create({
      data: { tradeId: tradeB.id, imageUrl: '/uploads/screenshots/test-b1.png', screenshotType: 'BEFORE_ENTRY' },
    });
  });

  t.after(async () => {
    const ids = [userA?.id, userB?.id].filter(Boolean);
    if (ids.length > 0) {
      await prisma.aiRequest.deleteMany({ where: { userId: { in: ids } } }).catch(() => {});
      await prisma.tradeRuleViolation.deleteMany({ where: { trade: { tradingAccount: { userId: { in: ids } } } } }).catch(() => {});
      await prisma.tradeRule.deleteMany({ where: { userId: { in: ids } } }).catch(() => {});
      await prisma.tradeScreenshot.deleteMany({ where: { trade: { tradingAccount: { userId: { in: ids } } } } }).catch(() => {});
      await prisma.trade.deleteMany({ where: { tradingAccount: { userId: { in: ids } } } }).catch(() => {});
      await prisma.tradingAccount.deleteMany({ where: { userId: { in: ids } } }).catch(() => {});
      await prisma.userSettings.deleteMany({ where: { userId: { in: ids } } }).catch(() => {});
      await prisma.user.deleteMany({ where: { id: { in: ids } } }).catch(() => {});
    }
  });

  await t.test('1. Mistake tag creation, linking, persistence, and clearing on trade review', async () => {
    const ruleRes = await request(app)
      .post('/api/rules')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ name: 'FOMO', description: 'Preset mistake tag', active: true });
    assert.equal(ruleRes.status, 201);
    ruleA = ruleRes.body;

    const saveRes = await request(app)
      .put(`/api/trades/${tradeA.id}/review`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        ruleViolations: [{ tradeRuleId: ruleA.id, severity: 'MODERATE', note: 'Mistake tag' }],
        emotionLogs: [],
      });
    assert.equal(saveRes.status, 200);
    assert.equal(saveRes.body.ruleViolations.length, 1);
    assert.equal(saveRes.body.ruleViolations[0].tradeRule.name, 'FOMO');

    const clearRes = await request(app)
      .put(`/api/trades/${tradeA.id}/review`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ ruleViolations: [], emotionLogs: [] });
    assert.equal(clearRes.status, 200);
    assert.equal(clearRes.body.ruleViolations.length, 0);
  });

  await t.test('2. Vision duplicate check catches second in-flight screenshot (409)', async () => {
    await prisma.aiRequest.create({
      data: {
        userId: userA.id,
        tradeId: tradeA.id,
        featureType: 'SCREENSHOT_REVIEW',
        status: 'PROCESSING',
        provider: 'Pending',
        model: 'Pending',
        promptVersion: 'vision-1.1',
        inputSnapshot: { screenshotId: shotA1.id },
      },
    });
    await prisma.aiRequest.create({
      data: {
        userId: userA.id,
        tradeId: tradeA.id,
        featureType: 'SCREENSHOT_REVIEW',
        status: 'PROCESSING',
        provider: 'Pending',
        model: 'Pending',
        promptVersion: 'vision-1.1',
        inputSnapshot: { screenshotId: shotA2.id },
      },
    });

    const dupRes = await request(app)
      .post('/api/ai/vision-analysis')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ screenshotId: shotA2.id });
    assert.equal(dupRes.status, 409, 'Expected 409 when second screenshot is already processing');
  });

  await t.test('3. GET /api/ai/vision-insights is ownership-scoped and joins latest insight', async () => {
    await prisma.aiRequest.create({
      data: {
        userId: userA.id,
        tradeId: tradeA.id,
        featureType: 'SCREENSHOT_REVIEW',
        status: 'COMPLETED',
        provider: 'test',
        model: 'test-model',
        promptVersion: 'vision-1.2',
        inputSnapshot: { screenshotId: shotA1.id },
        structuredOutput: {
          observations: ['Clean liquidity sweep'],
          supportResistanceLevels: ['2640.5', '2655.0'],
          patterns: ['Break of Structure'],
          marketStructure: 'Bullish HH/HL',
        },
      },
    });

    const resA = await request(app).get('/api/ai/vision-insights').set('Authorization', `Bearer ${tokenA}`);
    assert.equal(resA.status, 200);
    assert.equal(resA.body.items.length, 2);
    assert.ok(!resA.body.items.some((i) => i.id === shotB1.id), 'Must not leak User B screenshots');
    const itemA1 = resA.body.items.find((i) => i.id === shotA1.id);
    assert.equal(itemA1.visionInsight?.status, 'COMPLETED');
    assert.deepEqual(itemA1.visionInsight.structuredOutput.supportResistanceLevels, ['2640.5', '2655.0']);

    const resB = await request(app).get('/api/ai/vision-insights').set('Authorization', `Bearer ${tokenB}`);
    assert.equal(resB.status, 200);
    assert.equal(resB.body.items.length, 1);
    assert.equal(resB.body.items[0].id, shotB1.id);
  });

  await t.test('4. POST /api/ai/journal-draft hydrates verified DB trade context and links tradeId', async () => {
    const res = await request(app)
      .post('/api/ai/journal-draft')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        draftType: 'AFTER',
        tradeData: { id: tradeA.id, rawReflection: 'Entered too early before confirmation.' },
      });
    assert.equal(res.status, 200);
    assert.ok(res.body.requestId);

    const savedReq = await prisma.aiRequest.findUnique({ where: { id: res.body.requestId } });
    assert.equal(savedReq.tradeId, tradeA.id);
    assert.equal(savedReq.inputSnapshot.tradeData.pair, 'XAUUSD');
    assert.equal(savedReq.inputSnapshot.tradeData.direction, 'BUY');
    assert.equal(savedReq.inputSnapshot.tradeData.result, 'LOSS');
    assert.equal(savedReq.inputSnapshot.tradeData.rawReflection, 'Entered too early before confirmation.');

    // Cross-user tradeId is blocked with 404
    const crossRes = await request(app)
      .post('/api/ai/journal-draft')
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ draftType: 'AFTER', tradeData: { id: tradeA.id } });
    assert.equal(crossRes.status, 404);
    await new Promise((r) => setTimeout(r, 150));
  });
});
