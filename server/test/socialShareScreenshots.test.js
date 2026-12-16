const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const express = require('express');
const cookieParser = require('cookie-parser');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();
const socialShareRoutes = require('../src/routes/socialShareRoutes');
const { mountUploadRoutes } = require('../src/middleware/screenshotUploadAccess');

const TINY_PNG_BUFFER = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

const buildShareTestApp = () => {
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  mountUploadRoutes(app);
  app.use('/api/shared', socialShareRoutes);
  return app;
};

test('Public share screenshot endpoints stream allowed shares while keeping /uploads/screenshots protected', async (t) => {
  const ts = Date.now();
  const app = buildShareTestApp();
  const hash = await bcrypt.hash('ShareShot!2026', 10);

  const user = await prisma.user.create({
    data: {
      email: `share_shot_test_${ts}@example.test`,
      name: 'Share Shot Tester',
      passwordHash: hash,
      role: 'TRADER',
      subscriptionPlan: 'PRO',
      emailVerified: true,
      onboardingCompleted: true,
    },
  });

  const account = await prisma.tradingAccount.create({
    data: {
      userId: user.id,
      name: 'Share Shot Account',
      brokerName: 'MetaTrader 5',
      startingBalance: 10000,
      currentBalance: 10200,
      currency: 'USD',
    },
  });

  const shotDir = path.resolve(__dirname, '..', 'uploads', 'screenshots', user.id);
  await fsp.mkdir(shotDir, { recursive: true });
  const shotFile = `share-test-${ts}.png`;
  const shotPath = path.join(shotDir, shotFile);
  await fsp.writeFile(shotPath, TINY_PNG_BUFFER);
  const rawImageUrl = `/uploads/screenshots/${user.id}/${shotFile}`;

  const reviewDay = new Date('2026-12-10T00:00:00.000Z');
  const trade = await prisma.trade.create({
    data: {
      tradingAccountId: account.id,
      pair: 'EURUSD',
      direction: 'BUY',
      status: 'CLOSED',
      result: 'WIN',
      profitLossAmount: 200,
      entryTime: new Date('2026-12-10T10:00:00.000Z'),
      exitTime: new Date('2026-12-10T11:00:00.000Z'),
      screenshots: {
        create: [{ screenshotType: 'ENTRY', imageUrl: rawImageUrl, format: 'png' }],
      },
    },
  });

  const activeToken = `share_shot_active_${ts}`;
  const hiddenShotToken = `share_shot_hidden_${ts}`;
  const revokedToken = `share_shot_revoked_${ts}`;

  await prisma.sharedTrade.createMany({
    data: [
      { tradeId: trade.id, userId: user.id, shareToken: activeToken, isActive: true, includeScreenshot: true },
      { tradeId: trade.id, userId: user.id, shareToken: hiddenShotToken, isActive: true, includeScreenshot: false },
      { tradeId: trade.id, userId: user.id, shareToken: revokedToken, isActive: false, includeScreenshot: true },
    ],
  });

  const dailyReview = await prisma.dailyReview.create({
    data: {
      userId: user.id,
      tradingAccountId: account.id,
      scopeKey: account.id,
      reviewDate: reviewDay,
      status: 'COMPLETED',
    },
  });
  const dailyToken = `share_daily_active_${ts}`;
  await prisma.sharedDailyReview.create({
    data: {
      dailyReviewId: dailyReview.id,
      userId: user.id,
      shareToken: dailyToken,
      isActive: true,
      includeScreenshots: true,
    },
  });

  t.after(async () => {
    await fsp.rm(shotDir, { recursive: true, force: true }).catch(() => {});
    await prisma.user.delete({ where: { id: user.id } }).catch(() => {});
    await prisma.$disconnect();
  });

  // 1. Direct unauthenticated access to /uploads/screenshots must stay 401
  const rawRes = await request(app).get(rawImageUrl);
  assert.equal(rawRes.status, 401);

  // 2. Public trade DTO rewrites local upload path to token-scoped shared screenshot endpoint
  const dtoRes = await request(app).get(`/api/shared/trade/${activeToken}`);
  assert.equal(dtoRes.status, 200);
  assert.equal(dtoRes.body.data.screenshotUrl, `/api/shared/trade/${activeToken}/screenshot`);

  // 3. Active trade share screenshot returns 200 image
  const imgRes = await request(app).get(`/api/shared/trade/${activeToken}/screenshot`);
  assert.equal(imgRes.status, 200);
  assert.match(imgRes.headers['content-type'] || '', /^image\//);

  // 4. Hidden screenshot flag or revoked share returns 404
  const hiddenRes = await request(app).get(`/api/shared/trade/${hiddenShotToken}/screenshot`);
  assert.equal(hiddenRes.status, 404);
  const revokedRes = await request(app).get(`/api/shared/trade/${revokedToken}/screenshot`);
  assert.equal(revokedRes.status, 404);

  // 5. Daily review share DTO rewrites screenshot URL and streams only trades belonging to that review
  const dailyDtoRes = await request(app).get(`/api/shared/daily-review/${dailyToken}`);
  assert.equal(dailyDtoRes.status, 200);
  assert.equal(dailyDtoRes.body.data.trades[0].screenshotUrl, `/api/shared/daily-review/${dailyToken}/screenshots/${trade.id}`);

  const dailyImgRes = await request(app).get(`/api/shared/daily-review/${dailyToken}/screenshots/${trade.id}`);
  assert.equal(dailyImgRes.status, 200);

  const wrongTradeImgRes = await request(app).get(`/api/shared/daily-review/${dailyToken}/screenshots/00000000-0000-0000-0000-000000000000`);
  assert.equal(wrongTradeImgRes.status, 404);
});
