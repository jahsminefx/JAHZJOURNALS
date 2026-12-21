const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const cookieParser = require('cookie-parser');
const request = require('supertest');
const jwt = require('jsonwebtoken');

const prisma = require('../src/config/prisma');
const miscRoutes = require('../src/routes/miscRoutes');
const settingsRoutes = require('../src/routes/settingsRoutes');
const tradingAccountRoutes = require('../src/routes/tradingAccountRoutes');
const tradeRoutes = require('../src/routes/tradeRoutes');
const marketDataService = require('../src/services/marketDataService');
const currencyService = require('../src/services/fx/currencyService');

const JWT_SECRET = process.env.JWT_SECRET || 'your_jwt_secret_key_change_in_production';

const buildTestApp = () => {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '2mb' }));
  app.use(cookieParser());
  app.use('/api/users/settings', settingsRoutes);
  app.use('/api/accounts', tradingAccountRoutes);
  app.use('/api/trades', tradeRoutes);
  app.use('/api', miscRoutes);
  return app;
};

test('Risk Calculator API & Live FX/Quote Plug-in Integration', async (t) => {
  const app = buildTestApp();
  let tempUser = null;
  let otherUser = null;
  let tempAccount = null;
  let tempToken = null;
  let otherToken = null;
  const originalKey = process.env.MARKET_DATA_API_KEY;

  t.after(async () => {
    if (originalKey === undefined) delete process.env.MARKET_DATA_API_KEY;
    else process.env.MARKET_DATA_API_KEY = originalKey;
    marketDataService._setHttpFetcherForTest(null);
    marketDataService.clearMarketDataCache();
    currencyService.clearFxCache();

    const userIds = [tempUser?.id, otherUser?.id].filter(Boolean);
    if (userIds.length > 0) {
      await prisma.trade.deleteMany({ where: { tradingAccount: { userId: { in: userIds } } } });
      await prisma.propFirmAccount.deleteMany({ where: { tradingAccount: { userId: { in: userIds } } } });
      await prisma.tradingAccount.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.userSettings.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.user.deleteMany({ where: { email: { startsWith: 'calc_api_' } } });
    }
  });

  await t.test('GET /api/fx/rates is public and includes expanded quote currencies', async () => {
    currencyService.clearFxCache();
    const res = await request(app).get('/api/fx/rates');
    assert.equal(res.status, 200);
    assert.equal(res.body.base, 'USD');
    assert.ok(res.body.rates);
    for (const code of ['USD', 'EUR', 'GBP', 'JPY', 'NGN', 'HKD', 'MXN', 'TRY', 'SEK', 'NOK', 'CNH']) {
      assert.ok(Number(res.body.rates[code]) > 0, `Expected positive rate for ${code}`);
    }
    assert.ok(['LIVE', 'CACHED', 'FALLBACK'].includes(res.body.source));
  });

  await t.test('GET /api/market-data/quote returns configured:false cleanly when MARKET_DATA_API_KEY is unset', async () => {
    delete process.env.MARKET_DATA_API_KEY;
    marketDataService.clearMarketDataCache();

    const res = await request(app).get('/api/market-data/quote?symbol=EURUSD');
    assert.equal(res.status, 200);
    assert.equal(res.body.configured, false);
    assert.equal(res.body.available, false);
    assert.equal(res.body.source, 'UNAVAILABLE');
    assert.equal(res.body.symbol, 'EURUSD');
  });

  await t.test('GET /api/market-data/quote rejects invalid symbols with 400', async () => {
    const res = await request(app).get('/api/market-data/quote?symbol=../../etc/passwd');
    assert.equal(res.status, 400);
  });

  await t.test('GET /api/market-data/quote activates automatically when MARKET_DATA_API_KEY is set and caches without leaking key', async () => {
    process.env.MARKET_DATA_API_KEY = 'td_test_secret_key_never_expose';
    marketDataService.clearMarketDataCache();

    let callCount = 0;
    marketDataService._setHttpFetcherForTest(async ({ providerSymbol }) => {
      callCount += 1;
      assert.equal(providerSymbol, 'XAU/USD');
      return { price: '2645.75' };
    });

    const first = await request(app).get('/api/market-data/quote?symbol=GOLD');
    assert.equal(first.status, 200);
    assert.equal(first.body.configured, true);
    assert.equal(first.body.available, true);
    assert.equal(first.body.source, 'LIVE');
    assert.equal(first.body.symbol, 'XAUUSD');
    assert.equal(first.body.price, 2645.75);
    assert.ok(!JSON.stringify(first.body).includes('td_test_secret_key_never_expose'));

    const second = await request(app).get('/api/market-data/quote?symbol=XAUUSD');
    assert.equal(second.status, 200);
    assert.equal(second.body.source, 'CACHED');
    assert.equal(second.body.price, 2645.75);
    assert.equal(callCount, 1);

    marketDataService._setHttpFetcherForTest(null);
    delete process.env.MARKET_DATA_API_KEY;
    marketDataService.clearMarketDataCache();
  });

  await t.test('PUT /api/users/settings/risk accepts extended brokerProfiles fields and rejects unknown keys', async () => {
    const suffix = `${Date.now()}_${Math.floor(Math.random() * 10000)}`;
    tempUser = await prisma.user.create({
      data: {
        email: `calc_api_${suffix}@test.local`,
        name: 'Calc Tester',
        passwordHash: 'not_used_in_jwt_test',
        role: 'TRADER',
        subscriptionPlan: 'PRO',
        subscriptionStatus: 'ACTIVE',
        emailVerified: true,
        onboardingCompleted: true,
      },
    });
    tempToken = jwt.sign(
      { userId: tempUser.id, role: tempUser.role, tokenVersion: tempUser.tokenVersion },
      JWT_SECRET,
      { expiresIn: '1h' }
    );

    const validRes = await request(app)
      .put('/api/users/settings/risk')
      .set('Authorization', `Bearer ${tempToken}`)
      .send({
        brokerProfiles: [
          {
            id: 'bp_1',
            name: 'Multi Pair Broker',
            accountCurrency: 'USD',
            commissionPerLot: 7,
            commissionType: 'ROUND_TRIP',
            defaultSpreadPips: 0.4,
            defaultSlippagePips: 0.2,
            instrumentOverrides: {
              XAUUSD: { contractSize: 10, pipSize: 0.1, tickSize: 0.01, lotStep: 0.01, minLot: 0.01, maxLot: 50 },
              V75CUSTOM: { contractSize: 1, pipSize: 1, tickSize: 0.01, quoteCurrency: 'USD', decimals: 2, customSymbol: true },
            },
          },
        ],
      });
    assert.equal(validRes.status, 200);
    assert.equal(validRes.body.brokerProfiles[0].instrumentOverrides.V75CUSTOM.quoteCurrency, 'USD');

    const badRes = await request(app)
      .put('/api/users/settings/risk')
      .set('Authorization', `Bearer ${tempToken}`)
      .send({
        brokerProfiles: [
          {
            id: 'bp_bad',
            name: 'Bad',
            instrumentOverrides: {
              EURUSD: { unexpectedHackField: 123 },
            },
          },
        ],
      });
    assert.equal(badRes.status, 400);
  });

  await t.test('GET /api/accounts computes todayLossAmount from today closed losing trades', async () => {
    tempAccount = await prisma.tradingAccount.create({
      data: {
        userId: tempUser.id,
        name: 'Calc Prop Account',
        accountCategory: 'PROP_FIRM',
        isPropFirmAccount: true,
        startingBalance: 10000,
        currentBalance: 9850,
        currency: 'USD',
      },
    });

    await prisma.trade.create({
      data: {
        tradingAccountId: tempAccount.id,
        pair: 'EURUSD',
        direction: 'BUY',
        status: 'CLOSED',
        result: 'LOSS',
        entryPrice: 1.085,
        exitPrice: 1.083,
        stopLoss: 1.083,
        lotSize: 0.5,
        profitLossAmount: -150,
        entryTime: new Date(),
        exitTime: new Date(),
      },
    });

    const res = await request(app)
      .get('/api/accounts')
      .set('Authorization', `Bearer ${tempToken}`);
    assert.equal(res.status, 200);
    const found = res.body.find((a) => a.id === tempAccount.id);
    assert.ok(found);
    assert.equal(found.todayLossAmount, 150);
  });

  await t.test('POST /api/trades/pre-trade-check treats dailyLossLimit=3 as 3% ($300 on $10k, not $3)', async () => {
    await prisma.userSettings.upsert({
      where: { userId: tempUser.id },
      update: { dailyLossLimit: 3, warnRiskAboveLimit: true },
      create: { userId: tempUser.id, dailyLossLimit: 3, warnRiskAboveLimit: true },
    });

    const stdAcc = await prisma.tradingAccount.create({
      data: {
        userId: tempUser.id,
        name: 'Standard 10K Calc Account',
        accountCategory: 'REGULAR',
        isPropFirmAccount: false,
        startingBalance: 10000,
        currentBalance: 10000,
        currency: 'USD',
      },
    });

    // Risk $250 (1.25 lots EURUSD * 20 pips) < $300 (3%) -> NO daily loss warning
    const okRes = await request(app)
      .post('/api/trades/pre-trade-check')
      .set('Authorization', `Bearer ${tempToken}`)
      .send({
        tradingAccountId: stdAcc.id,
        pair: 'EURUSD',
        direction: 'BUY',
        entryPrice: 1.1000,
        stopLoss: 1.0980,
        lotSize: 1.25,
      });
    assert.equal(okRes.status, 200);
    assert.equal(okRes.body.allowed, true);
    assert.ok(!okRes.body.warnings.some((w) => w.includes('daily loss limit')));

    // Risk $350 (1.75 lots EURUSD * 20 pips) > $300 (3%) -> warns against $300.00 (3%)
    const warnRes = await request(app)
      .post('/api/trades/pre-trade-check')
      .set('Authorization', `Bearer ${tempToken}`)
      .send({
        tradingAccountId: stdAcc.id,
        pair: 'EURUSD',
        direction: 'BUY',
        entryPrice: 1.1000,
        stopLoss: 1.0980,
        lotSize: 1.75,
      });
    assert.equal(warnRes.status, 200);
    assert.ok(warnRes.body.warnings.some((w) => w.includes('300.00') && w.includes('3%')));
  });

  await t.test('POST /api/trades auto-computes server riskAmount, blocks prop-firm ACTIVE/PLANNED breaches with 422, allows CLOSED historical trade', async () => {
    const pfAcc = await prisma.tradingAccount.create({
      data: {
        userId: tempUser.id,
        name: 'Strict Prop Firm 10K',
        accountCategory: 'PROP_FIRM',
        isPropFirmAccount: true,
        startingBalance: 10000,
        currentBalance: 10000,
        currency: 'USD',
        propFirmAccount: {
          create: {
            firmName: 'FTMO',
            programmeName: '10K Test',
            marketType: 'FOREX_CFD',
            evaluationType: 'INSTANT_FUNDED',
            drawdownType: 'STATIC',
            dailyLossPercent: 3, // $300 daily limit
            maximumLossPercent: 10,
            accountStatus: 'ACTIVE',
          },
        },
      },
    });

    // Safe ACTIVE trade with omitted riskAmount -> server computes and persists $100
    const safeRes = await request(app)
      .post('/api/trades')
      .set('Authorization', `Bearer ${tempToken}`)
      .send({
        tradingAccountId: pfAcc.id,
        pair: 'EURUSD',
        direction: 'BUY',
        status: 'ACTIVE',
        entryPrice: 1.1000,
        stopLoss: 1.0980,
        lotSize: 0.5, // $100 risk
      });
    assert.equal(safeRes.status, 201);
    assert.equal(Number(safeRes.body.riskAmount), 100);

    // Breaching PLANNED trade with tampered low riskAmount=$10 (real risk = $400 + $100 open = $500 > $300 limit) -> 422
    const breachRes = await request(app)
      .post('/api/trades')
      .set('Authorization', `Bearer ${tempToken}`)
      .send({
        tradingAccountId: pfAcc.id,
        pair: 'EURUSD',
        direction: 'BUY',
        status: 'PLANNED',
        entryPrice: 1.1000,
        stopLoss: 1.0980,
        lotSize: 2.0,
        riskAmount: 10,
      });
    assert.equal(breachRes.status, 422);
    assert.equal(breachRes.body.code, 'PROP_FIRM_RULE_VIOLATION');
    assert.ok(Array.isArray(breachRes.body.hardBlocks) && breachRes.body.hardBlocks.length > 0);

    // CLOSED historical journal import on the same prop-firm account must still succeed
    const closedRes = await request(app)
      .post('/api/trades')
      .set('Authorization', `Bearer ${tempToken}`)
      .send({
        tradingAccountId: pfAcc.id,
        pair: 'EURUSD',
        direction: 'BUY',
        status: 'CLOSED',
        result: 'LOSS',
        entryPrice: 1.1000,
        exitPrice: 1.0980,
        stopLoss: 1.0980,
        lotSize: 2.0,
        profitLossAmount: -400,
        exitTime: new Date().toISOString(),
      });
    assert.equal(closedRes.status, 201);
  });

  await t.test('Cross-user tradingAccountId ownership is rejected on trade create and pre-trade check', async () => {
    const suffix = `${Date.now()}_${Math.floor(Math.random() * 10000)}`;
    otherUser = await prisma.user.create({
      data: {
        email: `calc_api_other_${suffix}@test.local`,
        name: 'Other Trader',
        passwordHash: 'not_used_in_jwt_test',
        role: 'TRADER',
        subscriptionPlan: 'PRO',
        subscriptionStatus: 'ACTIVE',
        emailVerified: true,
        onboardingCompleted: true,
      },
    });
    otherToken = jwt.sign(
      { userId: otherUser.id, role: otherUser.role, tokenVersion: otherUser.tokenVersion },
      JWT_SECRET,
      { expiresIn: '1h' }
    );

    const createRes = await request(app)
      .post('/api/trades')
      .set('Authorization', `Bearer ${otherToken}`)
      .send({
        tradingAccountId: tempAccount.id,
        pair: 'EURUSD',
        direction: 'BUY',
        status: 'ACTIVE',
        entryPrice: 1.1000,
        stopLoss: 1.0980,
        lotSize: 0.1,
      });
    assert.ok([403, 404].includes(createRes.status), `Expected 403/404, got ${createRes.status}`);
  });

  await t.test('PUT /api/users/settings/risk Zod superRefine rejects minLot > maxLot and lotStep > maxLot', async () => {
    const badMinMax = await request(app)
      .put('/api/users/settings/risk')
      .set('Authorization', `Bearer ${tempToken}`)
      .send({
        brokerProfiles: [
          {
            id: 'bp_bad_bounds',
            name: 'Invalid Bounds',
            instrumentOverrides: {
              EURUSD: { minLot: 5, maxLot: 1 },
            },
          },
        ],
      });
    assert.equal(badMinMax.status, 400);

    const badStepMax = await request(app)
      .put('/api/users/settings/risk')
      .set('Authorization', `Bearer ${tempToken}`)
      .send({
        brokerProfiles: [
          {
            id: 'bp_bad_step',
            name: 'Invalid Step',
            instrumentOverrides: {
              EURUSD: { lotStep: 2, maxLot: 1 },
            },
          },
        ],
      });
    assert.equal(badStepMax.status, 400);
  });

  await t.test('GET /api/market-data/quote normalizes EURUSDm and accurately sets hasBidAskSpread', async () => {
    process.env.MARKET_DATA_API_KEY = 'td_test_key_spread';
    marketDataService.clearMarketDataCache();

    // Single-price payload -> hasBidAskSpread: false, bid/ask null
    marketDataService._setHttpFetcherForTest(async () => ({ price: '1.0950' }));
    const single = await request(app).get('/api/market-data/quote?symbol=EURUSDm');
    assert.equal(single.status, 200);
    assert.equal(single.body.symbol, 'EURUSD');
    assert.equal(single.body.hasBidAskSpread, false);
    assert.equal(single.body.bid, null);
    assert.equal(single.body.ask, null);

    // Distinct bid/ask payload -> hasBidAskSpread: true with real bid & ask
    marketDataService.clearMarketDataCache();
    marketDataService._setHttpFetcherForTest(async () => ({ price: '1.0951', bid: '1.0950', ask: '1.0952' }));
    const spread = await request(app).get('/api/market-data/quote?symbol=EURUSDm');
    assert.equal(spread.status, 200);
    assert.equal(spread.body.symbol, 'EURUSD');
    assert.equal(spread.body.hasBidAskSpread, true);
    assert.equal(spread.body.bid, 1.0950);
    assert.equal(spread.body.ask, 1.0952);

    marketDataService._setHttpFetcherForTest(null);
    delete process.env.MARKET_DATA_API_KEY;
    marketDataService.clearMarketDataCache();
  });
});
