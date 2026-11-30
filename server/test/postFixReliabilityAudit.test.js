const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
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
const aiRoutes = require('../src/routes/aiRoutes');
const mentorRoutes = require('../src/routes/mentorRoutes');
const strategyRoutes = require('../src/routes/strategyRoutes');
const setupRoutes = require('../src/routes/setupRoutes');
const calendarRoutes = require('../src/routes/calendarRoutes');
const miscRoutes = require('../src/routes/miscRoutes');
const economicAlertService = require('../src/services/economicAlertService');

const { mountUploadRoutes } = require('../src/middleware/screenshotUploadAccess');

const buildPostFixApp = () => {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '5mb' }));
  app.use(cookieParser());
  mountUploadRoutes(app);

  app.use('/api/auth', authRoutes);
  app.use('/api/users', userRoutes);
  app.use('/api/users/settings', settingsRoutes);
  app.use('/api/accounts', tradingAccountRoutes);
  app.use('/api/prop-firm-phases', propFirmPhaseRoutes);
  app.use('/api/trades', tradeRoutes);
  app.use('/api/daily-reviews', dailyReviewRoutes);
  app.use('/api/ai', aiRoutes);
  app.use('/api/mentors', mentorRoutes);
  app.use('/api/strategies', strategyRoutes);
  app.use('/api/setups', setupRoutes);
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
  if (!secret) throw new Error('JWT_SECRET must be set');
  return jwt.sign({ userId: user.id, tokenVersion: user.tokenVersion || 0 }, secret, { expiresIn: '1h' });
};

test('JAHZJOURNALS Post-Fix Reliability & Persistence Audit (Local PostgreSQL)', async (t) => {
  const app = buildPostFixApp();
  const suffix = `${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  const passwordHash = await bcrypt.hash('AuditReliability2026!', 10);

  const createdUserIds = [];
  const createdGroupIds = [];
  const createdShareIds = [];
  const createdSystemConfigKeys = [];
  const tempDiskPaths = [];

  const createTempUser = async (tag, overrides = {}) => {
    const u = await prisma.user.create({
      data: {
        email: `rel_${tag}_${suffix}@jahzaudit.local`,
        name: `Rel ${tag}`,
        passwordHash,
        emailVerified: true,
        onboardingCompleted: true,
        subscriptionStatus: 'ACTIVE',
        ...overrides,
      },
    });
    createdUserIds.push(u.id);
    await prisma.userSettings.create({ data: { userId: u.id } });
    return u;
  };

  try {
    const freeUser = await createTempUser('free', { role: 'TRADER', subscriptionPlan: 'FREE' });
    const proUserA = await createTempUser('proA', { role: 'TRADER', subscriptionPlan: 'PRO' });
    const proUserB = await createTempUser('proB', { role: 'TRADER', subscriptionPlan: 'PRO' });
    const mentorUser = await createTempUser('mentor', {
      role: 'MENTOR',
      subscriptionPlan: 'MENTOR',
      mentorTier: 'MEGA_PRO_SYNC',
      mentorMaxStudents: 250,
      mentorMaxCohorts: 25,
    });

    const tokFree = signToken(freeUser);
    const tokA = signToken(proUserA);
    const tokB = signToken(proUserB);
    const tokMentor = signToken(mentorUser);

    await t.test('1. Auth & verification backend: weak registration password rejected [FIXED P2-11], email verification API works cleanly', async () => {
      const regEmail = `rel_shortpw_${suffix}@jahzaudit.local`;
      const badRegRes = await request(app).post('/api/auth/register').send({
        name: 'Short Pw',
        email: regEmail,
        password: '123456', // 6 chars (< 8)
      });
      assert.equal(badRegRes.status, 400, '[FIXED P2-11] Backend must reject <8-char registration password');

      const regRes = await request(app).post('/api/auth/register').send({
        name: 'Valid Pw',
        email: regEmail,
        password: 'ValidRelPassword2026!',
      });
      assert.equal(regRes.status, 201, 'Valid >=8-char registration succeeds');
      const created = await prisma.user.findUnique({ where: { email: regEmail }, select: { id: true, emailVerified: true } });
      createdUserIds.push(created.id);
      assert.equal(created.emailVerified, false);

      // Email verification backend endpoint itself works cleanly
      const verifyReq = await request(app)
        .post('/api/auth/verify-email/request')
        .set('Authorization', `Bearer ${signToken({ id: created.id, tokenVersion: 0 })}`);
      assert.equal(verifyReq.status, 200);
      const afterReq = await prisma.user.findUnique({ where: { id: created.id }, select: { emailVerificationTokenHash: true } });
      assert.ok(afterReq.emailVerificationTokenHash);
    });

    await t.test('2. Accounts, Cash Flow, and Analytics Equity Curve defects ([P2] dateFilter + mixed opening baseline)', async () => {
      // Legacy account without OPENING_BALANCE transaction
      const legAcc = await request(app)
        .post('/api/accounts')
        .set('Authorization', `Bearer ${tokA}`)
        .send({ name: 'Legacy Acc', startingBalance: 5000, currency: 'USD' });
      assert.equal(legAcc.status, 201);
      await prisma.accountTransaction.deleteMany({ where: { tradingAccountId: legAcc.body.id } });

      // Newer account with OPENING_BALANCE transaction + cash flow DEPOSIT
      const newAcc = await request(app)
        .post('/api/accounts')
        .set('Authorization', `Bearer ${tokA}`)
        .send({ name: 'Ledger Acc', startingBalance: 10000, currency: 'USD' });
      assert.equal(newAcc.status, 201);

      const depTx = await request(app)
        .post(`/api/accounts/${newAcc.body.id}/transactions`)
        .set('Authorization', `Bearer ${tokA}`)
        .send({ type: 'DEPOSIT', amount: 1000, occurredAt: '2026-11-05T10:00:00.000Z', note: 'Curve cashflow' });
      assert.equal(depTx.status, 201);

      // Older trade before date filter window
      const oldTrade = await request(app)
        .post('/api/trades')
        .set('Authorization', `Bearer ${tokA}`)
        .send({
          tradingAccountId: newAcc.body.id,
          pair: 'EURUSD',
          direction: 'BUY',
          entryPrice: 1.1,
          exitPrice: 1.11,
          lotSize: 1,
          profitLossAmount: 500,
          status: 'CLOSED',
          result: 'WIN',
          entryTime: '2026-01-10T10:00:00.000Z',
          exitTime: '2026-01-10T12:00:00.000Z',
        });
      assert.equal(oldTrade.status, 201);

      // Newer trade inside filter window
      const newTrade = await request(app)
        .post('/api/trades')
        .set('Authorization', `Bearer ${tokA}`)
        .send({
          tradingAccountId: newAcc.body.id,
          pair: 'GBPUSD',
          direction: 'BUY',
          entryPrice: 1.25,
          exitPrice: 1.26,
          lotSize: 1,
          profitLossAmount: 200,
          status: 'CLOSED',
          result: 'WIN',
          entryTime: '2026-11-20T10:00:00.000Z',
          exitTime: '2026-11-20T12:00:00.000Z',
        });
      assert.equal(newTrade.status, 201);

      // [FIXED P2-1] getEquityCurve preserves mixed legacy+ledger openingBalance (15000) and all-time currentAccountBalance (16700)
      const curveRes = await request(app)
        .get('/api/analytics/equity-curve?startDate=2026-11-01&endDate=2026-11-30')
        .set('Authorization', `Bearer ${tokA}`);
      assert.equal(curveRes.status, 200);
      assert.equal(curveRes.body.metrics.openingBalance, 15000, '[FIXED P2-1] Multi-account getEquityCurve preserves legacy + ledger openingBalance');
      assert.equal(curveRes.body.metrics.currentAccountBalance, 16700, '[FIXED P2-1] Date-filtered getEquityCurve includes prior Jan +500 trade and legacy $5000');
    });

    await t.test('3. Trades filter ?date= ignored [P2], CSV formula injection [P2], CSV intra-file duplicates [P2], & /uploads cross-user IDOR [P1]', async () => {
      const accB = await request(app)
        .post('/api/accounts')
        .set('Authorization', `Bearer ${tokB}`)
        .send({ name: 'Trades Defect B', startingBalance: 10000, currency: 'USD' });
      assert.equal(accB.status, 201);

      const formulaTrade = await request(app)
        .post('/api/trades')
        .set('Authorization', `Bearer ${tokB}`)
        .send({
          tradingAccountId: accB.body.id,
          pair: 'XAUUSD',
          direction: 'BUY',
          entryPrice: 2500,
          exitPrice: 2510,
          lotSize: 1,
          profitLossAmount: 100,
          status: 'CLOSED',
          result: 'WIN',
          entryReason: "=cmd|' /C calc'!A0",
          entryTime: '2026-10-05T10:00:00.000Z',
          exitTime: '2026-10-05T11:00:00.000Z',
        });
      assert.equal(formulaTrade.status, 201);

      // [FIXED P2-2] GET /api/trades?date=YYYY-MM-DD filters strictly to that UTC day
      const dateFilterRes = await request(app)
        .get('/api/trades?date=2099-01-01')
        .set('Authorization', `Bearer ${tokB}`);
      assert.equal(dateFilterRes.status, 200);
      assert.equal(dateFilterRes.body.length, 0, '[FIXED P2-2] GET /api/trades honors ?date= filter param');

      // [FIXED P2-3] CSV export neutralizes leading formula characters while keeping plain output safe
      const csvExport = await request(app)
        .get('/api/trades/export-csv')
        .set('Authorization', `Bearer ${tokB}`);
      assert.equal(csvExport.status, 200);
      assert.equal(csvExport.text.includes(",=cmd|' /C calc'!A0,"), false, '[FIXED P2-3] CSV export must neutralize raw formula');
      assert.equal(csvExport.text.includes("'=cmd|' /C calc'!A0"), true, '[FIXED P2-3] CSV export prefixes formula with apostrophe');

      // [FIXED P2-4] CSV import deduplicates intra-file identical rows in single upload
      const csvPayload = [
        'pair,direction,entryPrice,exitPrice,lotSize,profitLossAmount,status,entryTime,exitTime',
        'EURUSD,BUY,1.1000,1.1020,0.5,100,CLOSED,2026-11-18T10:00:00Z,2026-11-18T11:00:00Z',
        'EURUSD,BUY,1.1000,1.1020,0.5,100,CLOSED,2026-11-18T10:00:00Z,2026-11-18T11:00:00Z',
      ].join('\n');
      const csvImpRes = await request(app)
        .post('/api/trades/import')
        .set('Authorization', `Bearer ${tokB}`)
        .field('accountId', accB.body.id)
        .attach('file', Buffer.from(csvPayload, 'utf8'), { filename: 'dupes.csv', contentType: 'text/csv' });
      assert.equal(csvImpRes.status, 201);
      assert.equal(csvImpRes.body.importedCount, 1, '[FIXED P2-4] CSV import deduplicated intra-file duplicate row');

      // [FIXED P1] Private /uploads/screenshots requires auth/ownership & confirm-save rejects foreign local upload path
      const probeDir = path.join(__dirname, '..', 'uploads', 'screenshots', proUserA.id);
      const probeFile = path.join(probeDir, `audit_${suffix}.png`);
      await fs.mkdir(probeDir, { recursive: true });
      await fs.writeFile(probeFile, Buffer.from('audit-png-placeholder'));
      tempDiskPaths.push(probeFile);

      const unauthStatic = await request(app).get(`/uploads/screenshots/${proUserA.id}/audit_${suffix}.png`);
      assert.equal(unauthStatic.status, 401, '[FIXED P1] Private /uploads/screenshots denies unauthenticated requests with 401');

      const otherUserStatic = await request(app)
        .get(`/uploads/screenshots/${proUserA.id}/audit_${suffix}.png`)
        .set('Authorization', `Bearer ${tokB}`);
      assert.equal(otherUserStatic.status, 403, '[FIXED P1] Private /uploads/screenshots denies other trader with 403');

      const ownerStatic = await request(app)
        .get(`/uploads/screenshots/${proUserA.id}/audit_${suffix}.png`)
        .set('Authorization', `Bearer ${tokA}`);
      assert.equal(ownerStatic.status, 200, '[FIXED P1] Owner can fetch own screenshot');

      const foreignUrl = `/uploads/screenshots/${proUserA.id}/audit_${suffix}.png`;
      const hijackKey = `hijack-${suffix}`;
      createdSystemConfigKeys.push(`idemp:${proUserB.id}:${hijackKey}`);
      const crossImgSave = await request(app)
        .post('/api/ai/trade-capture/confirm-save')
        .set('Authorization', `Bearer ${tokB}`)
        .set('X-Idempotency-Key', hijackKey)
        .send({
          trade: {
            tradingAccountId: accB.body.id,
            pair: 'USDCHF',
            direction: 'BUY',
            entryPrice: 0.88,
            lotSize: 1,
            status: 'ACTIVE',
            imageUrl: foreignUrl,
          },
        });
      assert.equal(crossImgSave.status, 400, '[FIXED P1] confirm-save rejects foreign userId /uploads screenshot path');
    });

    await t.test('4. AI Protection checks: Log with AI idempotent save clean; ungated screenshot capture [P1]; psychology quota/dupe [P2]', async () => {
      const accB = await request(app)
        .post('/api/accounts')
        .set('Authorization', `Bearer ${tokB}`)
        .send({ name: 'AI Quota Check Acc', startingBalance: 5000, currency: 'USD' });
      assert.equal(accB.status, 201);

      const idempKey = `ai-once-${suffix}`;
      createdSystemConfigKeys.push(`idemp:${proUserB.id}:${idempKey}`);
      const firstSave = await request(app)
        .post('/api/ai/trade-capture/confirm-save')
        .set('Authorization', `Bearer ${tokB}`)
        .set('X-Idempotency-Key', idempKey)
        .send({
          trade: {
            tradingAccountId: accB.body.id,
            pair: 'USDCAD',
            direction: 'SELL',
            entryPrice: 1.40,
            exitPrice: 1.39,
            lotSize: 1,
            profitLossAmount: 300,
            status: 'CLOSED',
            result: 'WIN',
          },
        });
      assert.equal(firstSave.status, 201);
      const retrySave = await request(app)
        .post('/api/ai/trade-capture/confirm-save')
        .set('Authorization', `Bearer ${tokB}`)
        .set('X-Idempotency-Key', idempKey)
        .send({
          trade: {
            tradingAccountId: accB.body.id,
            pair: 'USDCAD',
            direction: 'SELL',
            entryPrice: 1.40,
            exitPrice: 1.39,
            lotSize: 1,
            profitLossAmount: 300,
            status: 'CLOSED',
            result: 'WIN',
          },
        });
      assert.equal(retrySave.status, 200);
      const accAfterAi = await prisma.tradingAccount.findUnique({ where: { id: accB.body.id } });
      assert.equal(accAfterAi.currentBalance, 5300, 'AI trade capture idempotent retry must apply balance delta once only');

      // [FIXED P1] POST /api/trades/capture-screenshot enforces Pro gate (403 for FREE)
      const freeCaptureProbe = await request(app)
        .post('/api/trades/capture-screenshot')
        .set('Authorization', `Bearer ${tokFree}`)
        .send({});
      assert.equal(freeCaptureProbe.status, 403, '[FIXED P1] FREE user blocked with 403 on /api/trades/capture-screenshot');

      // [FIXED P2-5] POST /api/ai/psychology stores PSYCHOLOGY_INSIGHTS and deduplicates rapid concurrent clicks (409)
      const [p1, p2] = await Promise.all([
        request(app).post('/api/ai/psychology').set('Authorization', `Bearer ${tokA}`),
        request(app).post('/api/ai/psychology').set('Authorization', `Bearer ${tokA}`),
      ]);
      const statuses = [p1.status, p2.status].sort((a, b) => a - b);
      assert.deepEqual(statuses, [200, 409], '[FIXED P2-5] Concurrent POST /api/ai/psychology must allow one 200 and reject duplicate with 409');
      const psychRows = await prisma.aiRequest.findMany({
        where: { userId: proUserA.id },
        select: { featureType: true },
      });
      assert.equal(psychRows.length, 1);
      assert.equal(psychRows[0].featureType, 'PSYCHOLOGY_INSIGHTS', '[FIXED P2-5] Psychology must use dedicated PSYCHOLOGY_INSIGHTS featureType');
    });

    await t.test('5. Mentor privacy/quota protections [FIXED P2-13] & Economic Calendar label [FIXED P3-2]', async () => {
      // Calendar formatLeadTimeString(1440) fix
      assert.equal(economicAlertService.formatLeadTimeString(1440), '24 hours', '[FIXED P3-2] 1440 minutes formatted cleanly as "24 hours"');

      // Setup cohort + student enrollment + unshared account + DRAFT share + maxed-out free student (20/20 trades)
      const group = await prisma.mentorGroup.create({
        data: { mentorId: mentorUser.id, name: `Audit Cohort ${suffix}`, price: 0 },
      });
      createdGroupIds.push(group.id);

      await prisma.mentorStudent.create({
        data: { mentorGroupId: group.id, studentId: freeUser.id, status: 'ACTIVE' },
      });

      const unsharedAcc = await prisma.tradingAccount.create({
        data: {
          userId: freeUser.id,
          name: 'Student Secret Private Acc',
          startingBalance: 25000,
          currentBalance: 27500,
          currency: 'USD',
          isSharedWithMentor: false,
        },
      });

      // Seed 20 trades in current UTC month so FREE user is at monthly limit (20/20)
      const now = new Date();
      for (let i = 0; i < 20; i++) {
        await prisma.trade.create({
          data: {
            tradingAccountId: unsharedAcc.id,
            pair: 'EURUSD',
            direction: 'BUY',
            lotSize: 0.1,
            status: 'PLANNED',
            entryTime: now,
          },
        });
      }

      // [FIXED P2-13] Mentor getMyGroups excludes student's unshared accounts
      const groupsRes = await request(app)
        .get('/api/mentors/groups')
        .set('Authorization', `Bearer ${tokMentor}`);
      assert.equal(groupsRes.status, 200);
      const grp = groupsRes.body.groups.find((g) => g.id === group.id);
      const studentEntry = grp.students.find((s) => s.student.id === freeUser.id);
      const leakedPrivateAcc = studentEntry.student.tradingAccounts.find((a) => a.id === unsharedAcc.id);
      assert.equal(leakedPrivateAcc, undefined, '[FIXED P2-13] Mentor getMyGroups must omit accounts with isSharedWithMentor=false');

      // [FIXED P2-13] Student cannot read DRAFT cohort trade share (404) & cannot bypass 20-trade monthly limit on log-to-journal (403)
      const draftShare = await prisma.cohortTradeShare.create({
        data: {
          mentorId: mentorUser.id,
          title: 'Unpublished Draft Idea',
          status: 'DRAFT',
          tradeSnapshot: { pair: 'GBPUSD', direction: 'BUY', entryPrice: 1.25, stopLoss: 1.245, takeProfit: 1.26 },
          targets: { create: [{ mentorGroupId: group.id }] },
        },
      });
      createdShareIds.push(draftShare.id);

      const studentDraftRead = await request(app)
        .get(`/api/mentors/cohort-trade-shares/${draftShare.id}`)
        .set('Authorization', `Bearer ${tokFree}`);
      assert.equal(studentDraftRead.status, 404, '[FIXED P2-13] Student must receive 404 for DRAFT cohort trade share');

      await prisma.cohortTradeShare.update({
        where: { id: draftShare.id },
        data: { status: 'PUBLISHED', publishedAt: new Date() },
      });

      const freeLimitBypass = await request(app)
        .post(`/api/mentors/cohort-trade-shares/${draftShare.id}/log-to-journal`)
        .set('Authorization', `Bearer ${tokFree}`)
        .send({ tradingAccountId: unsharedAcc.id });
      assert.equal(freeLimitBypass.status, 403, '[FIXED P2-13] FREE user at 20/20 cap blocked from logging 21st trade via log-to-journal');
    });
  } finally {
    for (const p of tempDiskPaths) {
      await fs.unlink(p).catch(() => {});
      await fs.rmdir(path.dirname(p)).catch(() => {});
    }
    if (createdSystemConfigKeys.length > 0) {
      await prisma.systemConfig.deleteMany({ where: { key: { in: createdSystemConfigKeys } } }).catch(() => {});
    }
    if (createdShareIds.length > 0) {
      await prisma.cohortFeedReadState.deleteMany({ where: { tradeShareId: { in: createdShareIds } } }).catch(() => {});
      await prisma.cohortTradeShareTarget.deleteMany({ where: { shareId: { in: createdShareIds } } }).catch(() => {});
      await prisma.cohortTradeShare.deleteMany({ where: { id: { in: createdShareIds } } }).catch(() => {});
    }
    if (createdGroupIds.length > 0) {
      await prisma.mentorStudent.deleteMany({ where: { mentorGroupId: { in: createdGroupIds } } }).catch(() => {});
      await prisma.mentorGroup.deleteMany({ where: { id: { in: createdGroupIds } } }).catch(() => {});
    }
    if (createdUserIds.length > 0) {
      await prisma.aiRequest.deleteMany({ where: { userId: { in: createdUserIds } } }).catch(() => {});
      await prisma.tradeScreenshot.deleteMany({ where: { trade: { tradingAccount: { userId: { in: createdUserIds } } } } }).catch(() => {});
      await prisma.trade.deleteMany({ where: { tradingAccount: { userId: { in: createdUserIds } } } }).catch(() => {});
      await prisma.accountTransaction.deleteMany({ where: { userId: { in: createdUserIds } } }).catch(() => {});
      await prisma.tradingAccount.deleteMany({ where: { userId: { in: createdUserIds } } }).catch(() => {});
      await prisma.userSettings.deleteMany({ where: { userId: { in: createdUserIds } } }).catch(() => {});
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } }).catch(() => {});
    }
    await prisma.$disconnect();
  }
});
