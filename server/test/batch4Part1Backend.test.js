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

const authRoutes = require('../src/routes/authRoutes');
const tradeRoutes = require('../src/routes/tradeRoutes');
const tradingAccountRoutes = require('../src/routes/tradingAccountRoutes');
const mentorRoutes = require('../src/routes/mentorRoutes');
const adminRoutes = require('../src/routes/adminRoutes');
const miscRoutes = require('../src/routes/miscRoutes');
const economicAlertService = require('../src/services/economicAlertService');
const emailCampaignService = require('../src/services/communications/emailCampaignService');

const buildBatch4TestApp = () => {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '5mb' }));
  app.use(cookieParser());

  app.use('/api/auth', authRoutes);
  app.use('/api/trades', tradeRoutes);
  app.use('/api/accounts', tradingAccountRoutes);
  app.use('/api/mentors', mentorRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api', miscRoutes);

  app.use((err, req, res, next) => {
    const status = err.statusCode || 500;
    res.status(status).json({ message: status < 500 ? err.message : 'Server error' });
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

test('Batch 4 Part 1 Backend Hardening: Analytics, Trade Filters/CSV/Import, Auth Beta, Mentor/Support Privacy, & Admin Controls', async (t) => {
  const app = buildBatch4TestApp();
  const suffix = `${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  const passwordHash = await bcrypt.hash('Batch4Backend2026!', 10);

  const createdUserIds = [];
  const createdGroupIds = [];
  const createdShareIds = [];
  const createdContactIds = [];
  const createdBlogIds = [];
  const createdPromoIds = [];
  const createdCampaignIds = [];
  const createdSystemConfigKeys = [];

  const createTempUser = async (tag, overrides = {}) => {
    const u = await prisma.user.create({
      data: {
        email: `b4p1_${tag}_${suffix}@jahztest.local`,
        name: `B4P1 ${tag}`,
        passwordHash,
        emailVerified: true,
        role: 'TRADER',
        subscriptionPlan: 'PRO',
        subscriptionStatus: 'ACTIVE',
        ...overrides,
      },
    });
    createdUserIds.push(u.id);
    await prisma.userSettings.create({ data: { userId: u.id } });
    return u;
  };

  t.after(async () => {
    if (createdCampaignIds.length > 0) {
      await prisma.emailCampaign.deleteMany({ where: { id: { in: createdCampaignIds } } }).catch(() => {});
    }
    if (createdBlogIds.length > 0) {
      await prisma.blogPost.deleteMany({ where: { id: { in: createdBlogIds } } }).catch(() => {});
    }
    if (createdContactIds.length > 0) {
      await prisma.contactInternalNote.deleteMany({ where: { contactMessageId: { in: createdContactIds } } }).catch(() => {});
      await prisma.contactThread.deleteMany({ where: { contactMessageId: { in: createdContactIds } } }).catch(() => {});
      await prisma.contactMessage.deleteMany({ where: { id: { in: createdContactIds } } }).catch(() => {});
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
    if (createdPromoIds.length > 0) {
      await prisma.promotion.deleteMany({ where: { id: { in: createdPromoIds } } }).catch(() => {});
    }
    if (createdSystemConfigKeys.length > 0) {
      await prisma.systemConfig.deleteMany({ where: { key: { in: createdSystemConfigKeys } } }).catch(() => {});
    }
    if (createdUserIds.length > 0) {
      await prisma.auditLog.deleteMany({ where: { OR: [{ adminId: { in: createdUserIds } }, { resourceId: { in: createdUserIds } }] } }).catch(() => {});
      await prisma.trade.deleteMany({ where: { tradingAccount: { userId: { in: createdUserIds } } } }).catch(() => {});
      await prisma.accountTransaction.deleteMany({ where: { userId: { in: createdUserIds } } }).catch(() => {});
      await prisma.tradingAccount.deleteMany({ where: { userId: { in: createdUserIds } } }).catch(() => {});
      await prisma.userSettings.deleteMany({ where: { userId: { in: createdUserIds } } }).catch(() => {});
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } }).catch(() => {});
    }
    await prisma.$disconnect();
  });

  await t.test('1. getEquityCurve mixed legacy + ledger opening baseline and date-filtered all-time balance (15000 / 16700)', async () => {
    const trader = await createTempUser('equity');
    const tok = signToken(trader);

    // Legacy $5k account (no OPENING_BALANCE tx)
    const legacyAcc = await request(app)
      .post('/api/accounts')
      .set('Authorization', `Bearer ${tok}`)
      .send({ name: 'Legacy Equity Acc', startingBalance: 5000, currency: 'USD' });
    assert.equal(legacyAcc.status, 201);
    await prisma.accountTransaction.deleteMany({ where: { tradingAccountId: legacyAcc.body.id } });

    // Ledger $10k account + $1k deposit + Jan +$500 trade + Nov +$200 trade
    const ledgerAcc = await request(app)
      .post('/api/accounts')
      .set('Authorization', `Bearer ${tok}`)
      .send({ name: 'Ledger Equity Acc', startingBalance: 10000, currency: 'USD' });
    assert.equal(ledgerAcc.status, 201);

    await request(app)
      .post(`/api/accounts/${ledgerAcc.body.id}/transactions`)
      .set('Authorization', `Bearer ${tok}`)
      .send({ type: 'DEPOSIT', amount: 1000, occurredAt: '2026-11-05T10:00:00.000Z', note: 'Top up' });

    await request(app)
      .post('/api/trades')
      .set('Authorization', `Bearer ${tok}`)
      .send({
        tradingAccountId: ledgerAcc.body.id,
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

    await request(app)
      .post('/api/trades')
      .set('Authorization', `Bearer ${tok}`)
      .send({
        tradingAccountId: ledgerAcc.body.id,
        pair: 'GBPUSD',
        direction: 'BUY',
        entryPrice: 1.25,
        exitPrice: 1.26,
        lotSize: 1,
        profitLossAmount: 200,
        status: 'CLOSED',
        result: 'WIN',
        entryTime: '2026-11-15T10:00:00.000Z',
        exitTime: '2026-11-15T12:00:00.000Z',
      });

    const curve = await request(app)
      .get('/api/analytics/equity-curve?startDate=2026-11-01&endDate=2026-11-30')
      .set('Authorization', `Bearer ${tok}`);
    assert.equal(curve.status, 200);
    assert.equal(curve.body.metrics.openingBalance, 15000);
    assert.equal(curve.body.metrics.tradingPnl, 200);
    assert.equal(curve.body.metrics.deposits, 1000);
    assert.equal(curve.body.metrics.currentAccountBalance, 16700);
  });

  await t.test('2. ?date= trade filter, safe CSV formula neutralization (preserving negative P&L), and intra-file CSV dedup', async () => {
    const trader = await createTempUser('trades_csv');
    const tok = signToken(trader);

    const acc = await request(app)
      .post('/api/accounts')
      .set('Authorization', `Bearer ${tok}`)
      .send({ name: 'CSV Test Acc', startingBalance: 10000, currency: 'USD' });
    assert.equal(acc.status, 201);

    await request(app)
      .post('/api/trades')
      .set('Authorization', `Bearer ${tok}`)
      .send({
        tradingAccountId: acc.body.id,
        pair: 'XAUUSD',
        direction: 'SELL',
        entryPrice: 2600,
        exitPrice: 2610,
        lotSize: 1,
        profitLossAmount: -125.5,
        status: 'CLOSED',
        result: 'LOSS',
        entryReason: "=cmd|' /C calc'!A0",
        entryTime: '2026-11-12T10:00:00.000Z',
        exitTime: '2026-11-12T11:00:00.000Z',
      });

    const matchDay = await request(app)
      .get('/api/trades?date=2026-11-12')
      .set('Authorization', `Bearer ${tok}`);
    assert.equal(matchDay.status, 200);
    assert.equal(matchDay.body.length, 1);

    const wrongDay = await request(app)
      .get('/api/trades?date=2099-01-01')
      .set('Authorization', `Bearer ${tok}`);
    assert.equal(wrongDay.status, 200);
    assert.equal(wrongDay.body.length, 0);

    const csvRes = await request(app)
      .get('/api/trades/export-csv')
      .set('Authorization', `Bearer ${tok}`);
    assert.equal(csvRes.status, 200);
    assert.equal(csvRes.text.includes(",=cmd|' /C calc'!A0,"), false);
    assert.equal(csvRes.text.includes("'=cmd|' /C calc'!A0"), true);
    assert.equal(csvRes.text.includes(',-125.5,'), true, 'Negative numeric P&L must remain an unprefixed number');

    const csvPayload = [
      'pair,direction,entryPrice,exitPrice,lotSize,profitLossAmount,status,entryTime,exitTime',
      'EURUSD,BUY,1.1000,1.1020,0.5,100,CLOSED,2026-11-18T10:00:00Z,2026-11-18T11:00:00Z',
      'EURUSD,BUY,1.1000,1.1020,0.5,100,CLOSED,2026-11-18T10:00:00Z,2026-11-18T11:00:00Z',
    ].join('\n');

    const importRes = await request(app)
      .post('/api/trades/import')
      .set('Authorization', `Bearer ${tok}`)
      .field('accountId', acc.body.id)
      .attach('file', Buffer.from(csvPayload, 'utf8'), { filename: 'dupes.csv', contentType: 'text/csv' });
    assert.equal(importRes.status, 201);
    assert.equal(importRes.body.importedCount, 1);
  });

  await t.test('3. Registration password min-length 8, LAUNCH_SETTINGS Closed Beta + Promotion.slug, & calendar label', async () => {
    assert.equal(economicAlertService.formatLeadTimeString(1440), '24 hours');

    // Weak password rejected without querying Closed Beta / creating user
    const weakRes = await request(app).post('/api/auth/register').send({
      name: 'Weak Pw',
      email: `b4p1_weak_${suffix}@jahztest.local`,
      password: 'short',
    });
    assert.equal(weakRes.status, 400);

    // Enable Closed Beta via LAUNCH_SETTINGS temporarily
    const existingLaunch = await prisma.systemConfig.findUnique({ where: { key: 'LAUNCH_SETTINGS' } });
    try {
      await prisma.systemConfig.upsert({
        where: { key: 'LAUNCH_SETTINGS' },
        update: { value: { launchMode: 'CLOSED_BETA', registrationEnabled: false, maintenanceMode: false } },
        create: { key: 'LAUNCH_SETTINGS', value: { launchMode: 'CLOSED_BETA', registrationEnabled: false, maintenanceMode: false } },
      });

      const blockedNoCode = await request(app).post('/api/auth/register').send({
        name: 'Beta Blocked',
        email: `b4p1_blocked_${suffix}@jahztest.local`,
        password: 'ValidBetaPassword2026!',
      });
      assert.equal(blockedNoCode.status, 403);

      const betaSlug = `beta-invite-${suffix}`.toLowerCase();
      const promo = await prisma.promotion.create({
        data: {
          slug: betaSlug,
          name: `Beta Promo ${suffix}`,
          category: 'BETA',
          planGranted: 'PRO',
          isActive: true,
        },
      });
      createdPromoIds.push(promo.id);

      // Invalid invite code returns 403 cleanly (no 500 crash from Promotion.code)
      const badCode = await request(app).post('/api/auth/register').send({
        name: 'Beta Bad Code',
        email: `b4p1_badcode_${suffix}@jahztest.local`,
        password: 'ValidBetaPassword2026!',
        promoCode: 'NONEXISTENT_BETA_CODE',
      });
      assert.equal(badCode.status, 403);

      // Valid Promotion.slug permits registration cleanly
      const validBetaEmail = `b4p1_beta_ok_${suffix}@jahztest.local`;
      const goodCode = await request(app).post('/api/auth/register').send({
        name: 'Beta Welcome',
        email: validBetaEmail,
        password: 'ValidBetaPassword2026!',
        promoCode: betaSlug.toUpperCase(),
      });
      assert.equal(goodCode.status, 201);
      if (goodCode.body?.id) createdUserIds.push(goodCode.body.id);
    } finally {
      if (existingLaunch) {
        await prisma.systemConfig.update({ where: { key: 'LAUNCH_SETTINGS' }, data: { value: existingLaunch.value } });
      } else {
        await prisma.systemConfig.deleteMany({ where: { key: 'LAUNCH_SETTINGS' } });
      }
    }
  });

  await t.test('4. Mentor privacy/share status/quota & Support thread staff email/internal-thread redaction', async () => {
    const mentor = await createTempUser('mentor', { role: 'MENTOR', subscriptionPlan: 'MENTOR', mentorTier: 'MEGA_PRO_SYNC' });
    const freeStudent = await createTempUser('student', { role: 'TRADER', subscriptionPlan: 'FREE' });
    const adminStaff = await createTempUser('staff', { role: 'SUPER_ADMIN', subscriptionPlan: 'PRO' });

    const tokMentor = signToken(mentor);
    const tokStudent = signToken(freeStudent);

    const group = await prisma.mentorGroup.create({
      data: { mentorId: mentor.id, name: `B4 Cohort ${suffix}`, price: 0 },
    });
    createdGroupIds.push(group.id);
    await prisma.mentorStudent.create({
      data: { mentorGroupId: group.id, studentId: freeStudent.id, status: 'ACTIVE' },
    });

    const privateAcc = await prisma.tradingAccount.create({
      data: {
        userId: freeStudent.id,
        name: 'Hidden Private Acc',
        startingBalance: 50000,
        currentBalance: 55000,
        currency: 'USD',
        isSharedWithMentor: false,
      },
    });
    const sharedAcc = await prisma.tradingAccount.create({
      data: {
        userId: freeStudent.id,
        name: 'Shared Cohort Acc',
        startingBalance: 10000,
        currentBalance: 10000,
        currency: 'USD',
        isSharedWithMentor: true,
      },
    });

    // With default shareTradesWithMentor=false, even sharedAcc is hidden
    const hiddenRes = await request(app)
      .get('/api/mentors/groups')
      .set('Authorization', `Bearer ${tokMentor}`);
    assert.equal(hiddenRes.status, 200);
    const hiddenEnrolled = hiddenRes.body.groups.find((g) => g.id === group.id).students.find((s) => s.student.id === freeStudent.id);
    assert.equal(hiddenEnrolled.student.tradingAccounts.length, 0);

    // Enable shareTradesWithMentor=true -> sharedAcc appears while privateAcc remains hidden
    await prisma.userSettings.update({
      where: { userId: freeStudent.id },
      data: { shareTradesWithMentor: true },
    });

    const groupsRes = await request(app)
      .get('/api/mentors/groups')
      .set('Authorization', `Bearer ${tokMentor}`);
    assert.equal(groupsRes.status, 200);
    const enrolled = groupsRes.body.groups.find((g) => g.id === group.id).students.find((s) => s.student.id === freeStudent.id);
    assert.equal(enrolled.student.tradingAccounts.some((a) => a.id === privateAcc.id), false);
    assert.equal(enrolled.student.tradingAccounts.some((a) => a.id === sharedAcc.id), true);

    // Draft share rejected 404 for student; Published share blocked 403 at 20/20 trade limit
    const share = await prisma.cohortTradeShare.create({
      data: {
        mentorId: mentor.id,
        title: 'Cohort Idea',
        status: 'DRAFT',
        tradeSnapshot: { pair: 'EURUSD', direction: 'BUY', entryPrice: 1.1, stopLoss: 1.095, takeProfit: 1.11 },
        targets: { create: [{ mentorGroupId: group.id }] },
      },
    });
    createdShareIds.push(share.id);

    const draftRead = await request(app)
      .get(`/api/mentors/cohort-trade-shares/${share.id}`)
      .set('Authorization', `Bearer ${tokStudent}`);
    assert.equal(draftRead.status, 404);

    // Max out student 20 trades
    const now = new Date();
    for (let i = 0; i < 20; i++) {
      await prisma.trade.create({
        data: { tradingAccountId: sharedAcc.id, pair: 'EURUSD', direction: 'BUY', lotSize: 0.1, status: 'PLANNED', entryTime: now },
      });
    }
    await prisma.cohortTradeShare.update({ where: { id: share.id }, data: { status: 'PUBLISHED', publishedAt: now } });

    const capBlocked = await request(app)
      .post(`/api/mentors/cohort-trade-shares/${share.id}/log-to-journal`)
      .set('Authorization', `Bearer ${tokStudent}`)
      .send({ tradingAccountId: sharedAcc.id });
    assert.equal(capBlocked.status, 403);

    // Support thread redaction on BOTH /api/support/my-thread and /api/support/threads/:id
    const contactMsg = await prisma.contactMessage.create({
      data: {
        userId: freeStudent.id,
        assignedToId: adminStaff.id,
        name: freeStudent.name,
        email: freeStudent.email,
        subject: '[AUDIT] Support Thread Redaction',
        message: 'Customer message',
        status: 'OPEN',
      },
    });
    createdContactIds.push(contactMsg.id);
    await prisma.contactThread.createMany({
      data: [
        {
          contactMessageId: contactMsg.id,
          senderType: 'ADMIN',
          senderId: adminStaff.id,
          senderName: adminStaff.name,
          senderEmail: adminStaff.email,
          message: 'Public staff answer',
          isInternal: false,
        },
        {
          contactMessageId: contactMsg.id,
          senderType: 'ADMIN',
          senderId: adminStaff.id,
          senderName: adminStaff.name,
          senderEmail: adminStaff.email,
          message: 'Hidden internal reply row',
          isInternal: true,
        },
      ],
    });

    for (const url of ['/api/support/my-thread', `/api/support/threads/${contactMsg.id}`]) {
      const res = await request(app).get(url).set('Authorization', `Bearer ${tokStudent}`);
      assert.equal(res.status, 200);
      assert.equal(res.body.internalNotes, undefined);
      assert.equal(res.body.assignedTo?.email, undefined);
      assert.equal((res.body.threads || []).some((th) => th.isInternal === true), false);
      const staffTh = (res.body.threads || []).find((th) => th.senderType === 'ADMIN');
      assert.ok(staffTh);
      assert.equal(staffTh.senderEmail, undefined);
      assert.equal(staffTh.senderId, undefined);
    }
  });

  await t.test('5. Admin platform allowlist, PATCH /users/:id/status disable+tokenVersion, Blog AuditLog, dead stub gone, & Campaign opt-out', async () => {
    const sa = await createTempUser('sa', { role: 'SUPER_ADMIN', subscriptionPlan: 'PRO' });
    const admin = await createTempUser('adm', { role: 'ADMIN', subscriptionPlan: 'PRO' });
    const targetUser = await createTempUser('target', { role: 'TRADER', subscriptionPlan: 'FREE' });

    const tokSa = signToken(sa);
    const tokAdmin = signToken(admin);
    const tokTarget = signToken(targetUser);

    // 5a. platform/config & /export omit idemp: and reject unknown keys
    const leakedKey = `idemp:${targetUser.id}:leak-${suffix}`;
    createdSystemConfigKeys.push(leakedKey);
    await prisma.systemConfig.upsert({
      where: { key: leakedKey },
      update: { value: { secret: 'trade' } },
      create: { key: leakedKey, value: { secret: 'trade' } },
    });

    const cfgRes = await request(app).get('/api/admin/platform/config').set('Authorization', `Bearer ${tokSa}`);
    assert.equal(cfgRes.status, 200);
    assert.equal(Object.prototype.hasOwnProperty.call(cfgRes.body, leakedKey), false);
    assert.equal(Object.prototype.hasOwnProperty.call(cfgRes.body, 'TIER_WAITLISTS'), false);

    const exportCfgRes = await request(app).get('/api/admin/platform/config/export').set('Authorization', `Bearer ${tokSa}`);
    assert.equal(exportCfgRes.status, 200);
    assert.equal(exportCfgRes.body.configs.some((c) => c.key === leakedKey), false);

    const badCfgPut = await request(app)
      .put('/api/admin/platform/config')
      .set('Authorization', `Bearer ${tokSa}`)
      .send({ key: 'ARBITRARY_KEY', value: { hack: true } });
    assert.equal(badCfgPut.status, 400);

    // 5b. PATCH /api/admin/users/:id/status
    const nonSaDisable = await request(app)
      .patch(`/api/admin/users/${targetUser.id}/status`)
      .set('Authorization', `Bearer ${tokAdmin}`)
      .send({ isDisabled: true });
    assert.equal(nonSaDisable.status, 403);

    const selfDisable = await request(app)
      .patch(`/api/admin/users/${sa.id}/status`)
      .set('Authorization', `Bearer ${tokSa}`)
      .send({ isDisabled: true });
    assert.equal(selfDisable.status, 400);

    const saDisable = await request(app)
      .patch(`/api/admin/users/${targetUser.id}/status`)
      .set('Authorization', `Bearer ${tokSa}`)
      .send({ isDisabled: true });
    assert.equal(saDisable.status, 200);
    assert.equal(saDisable.body.user.isDisabled, true);

    const dbTarget = await prisma.user.findUnique({ where: { id: targetUser.id } });
    assert.equal(dbTarget.isDisabled, true);
    assert.equal(dbTarget.tokenVersion, targetUser.tokenVersion + 1);

    // Target's existing JWT must fail immediately (testing via admin/dashboard or protected route)
    const targetBlocked = await request(app)
      .get('/api/accounts')
      .set('Authorization', `Bearer ${tokTarget}`);
    assert.equal(targetBlocked.status, 401);

    const disableAudit = await prisma.auditLog.findFirst({
      where: { adminId: sa.id, resourceId: targetUser.id, action: 'DISABLE_USER' },
    });
    assert.ok(disableAudit);

    // 5c. Blog create writes AuditLog
    const blogRes = await request(app)
      .post('/api/admin/blog/articles')
      .set('Authorization', `Bearer ${tokAdmin}`)
      .send({
        title: `Audit Blog ${suffix}`,
        slug: `audit-b4-${suffix}`,
        summary: 'Summary',
        excerpt: 'Excerpt',
        content: '<p>Safe content</p>',
        category: 'Mindset',
        status: 'DRAFT',
      });
    assert.equal(blogRes.status, 201);
    createdBlogIds.push(blogRes.body.article.id);
    const blogAudit = await prisma.auditLog.findFirst({
      where: { adminId: admin.id, resourceId: blogRes.body.article.id, action: 'CREATE_BLOG_ARTICLE' },
    });
    assert.ok(blogAudit);

    // 5d. Dead unprotected /api/mentor/dashboard stub removed -> 404
    const deadStubRes = await request(app)
      .get('/api/mentor/dashboard')
      .set('Authorization', `Bearer ${tokSa}`);
    assert.equal(deadStubRes.status, 404);

    // 5e. emailCampaignService MENTOR segment honors productUpdates opt-out
    const optedInMentor = await createTempUser('mentor_optin', {
      role: 'MENTOR',
      subscriptionPlan: 'MENTOR',
    });
    await prisma.userSettings.update({
      where: { userId: optedInMentor.id },
      data: { productUpdates: true },
    });
    const optedOutMentor = await createTempUser('mentor_optout', {
      role: 'MENTOR',
      subscriptionPlan: 'MENTOR',
    });
    await prisma.userSettings.update({
      where: { userId: optedOutMentor.id },
      data: { productUpdates: false },
    });

    const matchedMentorRecipients = await prisma.user.findMany({
      where: emailCampaignService.buildCampaignRecipientWhere('MENTOR'),
      select: { id: true },
    });
    const matchedIds = new Set(matchedMentorRecipients.map((u) => u.id));
    assert.equal(matchedIds.has(optedInMentor.id), true, 'Opted-in mentor must match MENTOR campaign segment');
    assert.equal(matchedIds.has(optedOutMentor.id), false, 'Opted-out mentor must be excluded by productUpdates=false');
  });
});
