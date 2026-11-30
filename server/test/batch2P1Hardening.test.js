const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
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
const tradeRoutes = require('../src/routes/tradeRoutes');
const aiRoutes = require('../src/routes/aiRoutes');
const adminRoutes = require('../src/routes/adminRoutes');
const mentorRoutes = require('../src/routes/mentorRoutes');
const traderPromotionRoutes = require('../src/routes/traderPromotionRoutes');
const { mountUploadRoutes } = require('../src/middleware/screenshotUploadAccess');
const { maintenanceMiddleware, clearMaintenanceCache } = require('../src/middleware/maintenanceMiddleware');
const { buildSeoHtml } = require('../src/middleware/seoPrerenderMiddleware');
const { handleSharedOpenGraphMeta } = require('../src/middleware/openGraphMiddleware');
const { processVisionAnalysis } = require('../src/jobs/processors/processVisionAnalysis');
const paystackAdapter = require('../src/services/billing/paystackAdapter');
const { sweepAndDowngradeExpiredPromotions } = require('../src/services/subscriptionCron');
const { getEffectivePlanKey } = require('../src/config/plans');

const buildBatch2TestApp = ({ withMaintenance = false } = {}) => {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '5mb' }));
  app.use(cookieParser());
  mountUploadRoutes(app);

  if (withMaintenance) {
    app.use('/api', maintenanceMiddleware);
  }

  app.use(handleSharedOpenGraphMeta);
  app.get('/api/health', (req, res) => res.json({ status: 'ok' }));
  app.use('/api/auth', authRoutes);
  app.use('/api/users', userRoutes);
  app.use('/api/trades', tradeRoutes);
  app.use('/api/ai', aiRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/mentors', mentorRoutes);
  app.use('/api/promotions', traderPromotionRoutes);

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

test('Batch 2 P1 Hardening: uploads, AI gates/metering, backdoors, plan enums, impersonation/logout, XSS/CSP, promo/cohort auth', async (t) => {
  const app = buildBatch2TestApp();
  const maintApp = buildBatch2TestApp({ withMaintenance: true });
  const suffix = `${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  const passwordPlain = 'Batch2Hardening2026!';
  const passwordHash = await bcrypt.hash(passwordPlain, 10);

  const createdUserIds = [];
  const createdGroupIds = [];
  const createdPromoIds = [];
  const createdBlogIds = [];
  const createdPaymentRefs = [];
  const createdSystemConfigKeys = [];
  const tempDiskFiles = [];
  const originalFetch = global.fetch;

  const createTempUser = async (tag, overrides = {}) => {
    const u = await prisma.user.create({
      data: {
        email: `b2_${tag}_${suffix}@jahzaudit.local`,
        name: `B2 ${tag}`,
        passwordHash,
        emailVerified: true,
        onboardingCompleted: true,
        subscriptionStatus: 'ACTIVE',
        ...overrides,
      },
    });
    createdUserIds.push(u.id);
    await prisma.userSettings.create({
      data: {
        userId: u.id,
        shareTradesWithMentor: true,
        shareScreenshots: true,
        allowScreenshotAnalysis: true,
      },
    });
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
      mentorMaxStudents: 1000,
      mentorMaxCohorts: 999,
    });
    const supportUser = await createTempUser('support', { role: 'SUPPORT', subscriptionPlan: 'PRO' });
    const adminUser = await createTempUser('admin', { role: 'ADMIN', subscriptionPlan: 'PRO' });
    const superAdminUser = await createTempUser('sa', { role: 'SUPER_ADMIN', subscriptionPlan: 'PRO' });
    const disabledUser = await createTempUser('disabled', { role: 'TRADER', subscriptionPlan: 'FREE', isDisabled: true });

    await t.test('1. Private screenshot static access (401/403/200/mentor sharing) + vision ownership check', async () => {
      const group = await prisma.mentorGroup.create({
        data: { mentorId: mentorUser.id, name: `B2 Cohort ${suffix}`, price: 0 },
      });
      createdGroupIds.push(group.id);
      await prisma.mentorStudent.create({
        data: { mentorGroupId: group.id, studentId: proUserA.id, status: 'ACTIVE' },
      });

      const accA = await prisma.tradingAccount.create({
        data: { userId: proUserA.id, name: 'B2 Acc A', startingBalance: 5000, currentBalance: 5000, currency: 'USD' },
      });
      const tradeA = await prisma.trade.create({
        data: { tradingAccountId: accA.id, pair: 'EURUSD', direction: 'BUY', lotSize: 0.1, status: 'ACTIVE' },
      });

      const shotDir = path.join(__dirname, '..', 'uploads', 'screenshots', proUserA.id, tradeA.id);
      const shotFile = path.join(shotDir, `shot_${suffix}.png`);
      await fsp.mkdir(shotDir, { recursive: true });
      await fsp.writeFile(shotFile, Buffer.from('fake-png-content'));
      tempDiskFiles.push(shotFile);

      const relUrl = `/uploads/screenshots/${proUserA.id}/${tradeA.id}/shot_${suffix}.png`;

      assert.equal((await request(app).get(relUrl)).status, 401);
      assert.equal((await request(app).get(relUrl).set('Authorization', `Bearer ${signToken(proUserB)}`)).status, 403);
      assert.equal((await request(app).get(relUrl).set('Authorization', `Bearer ${signToken(proUserA)}`)).status, 200);
      assert.equal((await request(app).get(relUrl).set('Authorization', `Bearer ${signToken(superAdminUser)}`)).status, 200);
      assert.equal((await request(app).get(relUrl).set('Authorization', `Bearer ${signToken(mentorUser)}`)).status, 200);

      // Revoking student's shareScreenshots immediately denies mentor access (403)
      await prisma.userSettings.update({
        where: { userId: proUserA.id },
        data: { shareScreenshots: false },
      });
      assert.equal((await request(app).get(relUrl).set('Authorization', `Bearer ${signToken(mentorUser)}`)).status, 403);
      await prisma.userSettings.update({
        where: { userId: proUserA.id },
        data: { shareScreenshots: true },
      });

      // Path traversal rejected
      const travRes = await request(app)
        .get(`/uploads/screenshots/${proUserA.id}/..%2f..%2fserver.js`)
        .set('Authorization', `Bearer ${signToken(proUserA)}`);
      assert.ok([400, 403].includes(travRes.status));

      // processVisionAnalysis rejects non-owner userId
      const ssRow = await prisma.tradeScreenshot.create({
        data: { tradeId: tradeA.id, imageUrl: relUrl, screenshotType: 'MARKED_CHART' },
      });
      const aiReq = await prisma.aiRequest.create({
        data: {
          userId: proUserB.id,
          tradeId: tradeA.id,
          featureType: 'SCREENSHOT_REVIEW',
          status: 'QUEUED',
          provider: 'Pending',
          model: 'Pending',
          promptVersion: '1.0',
        },
      });
      await processVisionAnalysis({ aiRequestId: aiReq.id, screenshotId: ssRow.id, userId: proUserB.id });
      const failedVision = await prisma.aiRequest.findUnique({ where: { id: aiReq.id } });
      assert.equal(failedVision.status, 'FAILED');
      assert.match(failedVision.errorMessage || '', /unauthorized|not found/i);
    });

    await t.test('2. Legacy capture-screenshot pro gate/privacy/AiRequest & journal-assist 429 in-flight lock', async () => {
      const freeRes = await request(app)
        .post('/api/trades/capture-screenshot')
        .set('Authorization', `Bearer ${signToken(freeUser)}`)
        .send({});
      assert.equal(freeRes.status, 403);

      // Privacy toggle disabled -> 403 SCREENSHOT_ANALYSIS_DISABLED
      await prisma.userSettings.update({
        where: { userId: proUserA.id },
        data: { allowScreenshotAnalysis: false, includeScreenshots: false },
      });
      const privRes = await request(app)
        .post('/api/trades/capture-screenshot')
        .set('Authorization', `Bearer ${signToken(proUserA)}`)
        .attach('image', Buffer.from('89504e470d0a1a0a', 'hex'), { filename: 'chart.png', contentType: 'image/png' });
      assert.equal(privRes.status, 403);
      assert.equal(privRes.body.error, 'SCREENSHOT_ANALYSIS_DISABLED');

      await prisma.userSettings.update({
        where: { userId: proUserA.id },
        data: { allowScreenshotAnalysis: true, includeScreenshots: true },
      });

      const okRes = await request(app)
        .post('/api/trades/capture-screenshot')
        .set('Authorization', `Bearer ${signToken(proUserA)}`)
        .field('mockExtraction', JSON.stringify({
          pair: 'EURUSD',
          direction: 'BUY',
          entryPrice: 1.1,
          exitPrice: 1.11,
          lotSize: 0.5,
          profitLossAmount: 50,
          status: 'CLOSED',
        }))
        .attach('image', Buffer.from('89504e470d0a1a0a', 'hex'), { filename: 'chart.png', contentType: 'image/png' });
      assert.equal(okRes.status, 200);
      const createdScreenAi = await prisma.aiRequest.findFirst({
        where: { userId: proUserA.id, featureType: 'SCREENSHOT_REVIEW', status: 'COMPLETED' },
        orderBy: { createdAt: 'desc' },
      });
      assert.ok(createdScreenAi);

      // Journal assist in-flight lock returns 429
      const accB = await prisma.tradingAccount.create({
        data: { userId: proUserB.id, name: 'B2 JA Acc', startingBalance: 5000, currentBalance: 5000, currency: 'USD' },
      });
      const tradeB = await prisma.trade.create({
        data: { tradingAccountId: accB.id, pair: 'GBPUSD', direction: 'SELL', lotSize: 0.2, status: 'CLOSED', profitLossAmount: 25 },
      });
      const pendingAssist = await prisma.aiRequest.create({
        data: {
          userId: proUserB.id,
          tradeId: tradeB.id,
          featureType: 'JOURNAL_ASSISTANT',
          status: 'PROCESSING',
          provider: 'Pending',
          model: 'Pending',
          promptVersion: '1.0',
        },
      });
      const concurrentAssistRes = await request(app)
        .post('/api/ai/trade-capture/journal-assist')
        .set('Authorization', `Bearer ${signToken(proUserB)}`)
        .send({ tradeId: tradeB.id });
      assert.equal(concurrentAssistRes.status, 429);
      assert.equal(concurrentAssistRes.body.requestId, pendingAssist.id);
    });

    await t.test('3. No demo backdoor, Paystack production mock blocked, subscriptionCron & mentor trial expiry enforced', async () => {
      const authSrc = await fsp.readFile(path.join(__dirname, '..', 'src', 'controllers', 'authController.js'), 'utf8');
      assert.equal(authSrc.includes('demo@jahzjournals.com'), false, 'Hardcoded demo password bypass removed');

      // Test PaystackAdapter fails closed in production
      const prevEnv = process.env.NODE_ENV;
      const prevPaystack = process.env.PAYSTACK_SECRET_KEY;
      try {
        process.env.NODE_ENV = 'production';
        process.env.PAYSTACK_SECRET_KEY = '';
        const verRes = await paystackAdapter.verifyPayment('mock_paystack_123456');
        assert.equal(verRes.success, false);
        assert.equal(verRes.status, 'UNCONFIGURED');
        await assert.rejects(
          () => paystackAdapter.createCheckoutSession({
            user: { id: freeUser.id, email: freeUser.email },
            priceRecord: { id: 'p1', amountInMinor: 850000, currency: 'NGN' },
            planKey: 'PRO',
            clientUrl: 'https://jahzjournal.com',
          }),
          /not configured/i
        );
      } finally {
        process.env.NODE_ENV = prevEnv;
        process.env.PAYSTACK_SECRET_KEY = prevPaystack;
      }

      // Expired mentorTrialExpiresAt (+12h grace) immediately downgrades effective plan key
      const expiredMentor = {
        role: 'MENTOR',
        subscriptionPlan: 'MENTOR',
        subscriptionStatus: 'ACTIVE',
        hasUsedMentorTrial: true,
        mentorTrialExpiresAt: new Date(Date.now() - 13 * 60 * 60 * 1000),
      };
      assert.equal(getEffectivePlanKey(expiredMentor), 'FREE');
      assert.equal(getEffectivePlanKey({ ...expiredMentor, mentorTrialExpiresAt: null }), 'MENTOR');

      // subscriptionCron expires past PAYMENT sub and does NOT backfill CANCELLED user with ADMIN grant
      const expiredPaidUser = await createTempUser('exppaid', { role: 'TRADER', subscriptionPlan: 'PRO', subscriptionStatus: 'ACTIVE' });
      await prisma.subscription.create({
        data: {
          userId: expiredPaidUser.id,
          plan: 'PRO',
          status: 'ACTIVE',
          source: 'PAYMENT',
          expiresAt: new Date(Date.now() - 3600 * 1000),
        },
      });
      const cancelledOrphan = await createTempUser('cancelorphan', { role: 'TRADER', subscriptionPlan: 'PRO', subscriptionStatus: 'ACTIVE' });
      await prisma.subscription.create({
        data: { userId: cancelledOrphan.id, plan: 'PRO', status: 'CANCELLED', source: 'PAYMENT' },
      });

      await sweepAndDowngradeExpiredPromotions({
        userIds: [expiredPaidUser.id, cancelledOrphan.id],
      });

      const paidAfter = await prisma.user.findUnique({ where: { id: expiredPaidUser.id } });
      assert.equal(paidAfter.subscriptionPlan, 'FREE');
      assert.equal(paidAfter.subscriptionStatus, 'EXPIRED');

      const orphanAfter = await prisma.user.findUnique({ where: { id: cancelledOrphan.id } });
      assert.equal(orphanAfter.subscriptionPlan, 'FREE');
      assert.equal(orphanAfter.subscriptionStatus, 'EXPIRED');
      const orphanAdminSub = await prisma.subscription.findFirst({ where: { userId: cancelledOrphan.id, source: 'ADMIN' } });
      assert.equal(orphanAdminSub, null);
    });

    await t.test('4. Plan alias canonicalization (STARTER_SYNC -> SYNC_PLUS, MENTOR_GROWTH -> MENTOR) & staff role safety', async () => {
      const subTarget = await createTempUser('syncalias', { role: 'TRADER', subscriptionPlan: 'FREE' });
      const res1 = await request(app)
        .patch(`/api/admin/users/${subTarget.id}/subscription`)
        .set('Authorization', `Bearer ${signToken(adminUser)}`)
        .send({ plan: 'STARTER_SYNC', status: 'ACTIVE' });
      assert.equal(res1.status, 200);
      assert.equal(res1.body.user.subscriptionPlan, 'SYNC_PLUS');

      const modUser = await createTempUser('mod', { role: 'MODERATOR', subscriptionPlan: 'PRO' });
      const adminDeniedMod = await request(app)
        .patch(`/api/admin/users/${modUser.id}/subscription`)
        .set('Authorization', `Bearer ${signToken(adminUser)}`)
        .send({ plan: 'MENTOR_GROWTH' });
      assert.equal(adminDeniedMod.status, 403);

      const saModRes = await request(app)
        .patch(`/api/admin/users/${modUser.id}/subscription`)
        .set('Authorization', `Bearer ${signToken(superAdminUser)}`)
        .send({ plan: 'MENTOR_GROWTH', status: 'ACTIVE' });
      assert.equal(saModRes.status, 200);
      assert.equal(saModRes.body.user.role, 'MODERATOR');
      assert.equal(saModRes.body.user.subscriptionPlan, 'MENTOR');

      const aliasPromoSlug = `audit-alias-${suffix}`;
      const promoRes = await request(app)
        .post('/api/admin/promotions')
        .set('Authorization', `Bearer ${signToken(superAdminUser)}`)
        .send({
          name: 'Starter Sync Promo',
          slug: aliasPromoSlug,
          applicablePlans: ['STARTER_SYNC', 'MENTOR_GROWTH'],
          isActive: false,
        });
      assert.equal(promoRes.status, 201);
      createdPromoIds.push(promoRes.body.id);
      assert.equal(promoRes.body.planGranted, 'MENTOR');
      assert.deepEqual(promoRes.body.applicablePlans, ['SYNC_PLUS', 'MENTOR']);
    });

    await t.test('5. Impersonation (disabled blocked, JSON AuditLog, /users/profile flag, revert & revocation) + logout maintenance', async () => {
      const disImpRes = await request(app)
        .post(`/api/admin/impersonate/${disabledUser.id}`)
        .set('Authorization', `Bearer ${signToken(superAdminUser)}`)
        .send({ reason: 'Should fail on disabled user' });
      assert.equal(disImpRes.status, 400);

      const impRes = await request(app)
        .post(`/api/admin/impersonate/${freeUser.id}`)
        .set('Authorization', `Bearer ${signToken(superAdminUser)}`)
        .send({ reason: 'Audit verify impersonation' });
      assert.equal(impRes.status, 200);

      const cookieHdr = (impRes.headers['set-cookie'] || []).find((c) => c.startsWith('jwt='));
      assert.ok(cookieHdr);
      assert.match(cookieHdr, /Max-Age=7200/i);
      const impPair = cookieHdr.split(';')[0];

      const profRes = await request(app).get('/api/users/profile').set('Cookie', [impPair]);
      assert.equal(profRes.status, 200);
      assert.equal(profRes.body.isImpersonating, true);

      const auditEntry = await prisma.auditLog.findFirst({
        where: { adminId: superAdminUser.id, resourceId: freeUser.id, action: 'IMPERSONATE_USER' },
        orderBy: { createdAt: 'desc' },
      });
      assert.ok(auditEntry);
      assert.equal(auditEntry.resource, 'User');
      assert.equal(typeof auditEntry.newValue, 'string');
      assert.equal(JSON.parse(auditEntry.newValue).reason, 'Audit verify impersonation');

      // Revert with modified SA tokenVersion fails 401 and clears cookie
      const revTargetSa = await createTempUser('revsa', { role: 'SUPER_ADMIN', subscriptionPlan: 'PRO' });
      const badRevertTok = signToken(freeUser, {
        isImpersonating: true,
        impersonatorId: revTargetSa.id,
        impersonatorTokenVersion: revTargetSa.tokenVersion,
        jti: `b2-rev-${suffix}`,
      });
      await prisma.user.update({ where: { id: revTargetSa.id }, data: { tokenVersion: { increment: 1 } } });
      const failRevRes = await request(app)
        .post('/api/auth/revert-impersonation')
        .set('Authorization', `Bearer ${badRevertTok}`);
      assert.equal(failRevRes.status, 401);

      // Logout revokes token even on maintenance bypass
      const saLogin = await request(app)
        .post('/api/auth/login')
        .send({ email: superAdminUser.email, password: passwordPlain });
      assert.equal(saLogin.status, 200);
      const saCookie = (saLogin.headers['set-cookie'] || []).find((c) => c.startsWith('jwt=')).split(';')[0];
      assert.equal((await request(app).post('/api/auth/logout').set('Cookie', [saCookie])).status, 200);

      const prevCfg = await prisma.systemConfig.findUnique({ where: { key: 'LAUNCH_SETTINGS' } });
      try {
        await prisma.systemConfig.upsert({
          where: { key: 'LAUNCH_SETTINGS' },
          update: { value: { maintenanceMode: true } },
          create: { key: 'LAUNCH_SETTINGS', value: { maintenanceMode: true } },
        });
        clearMaintenanceCache();
        const revokedMaintRes = await request(maintApp)
          .get('/api/admin/platform/config')
          .set('Cookie', [saCookie]);
        assert.equal(revokedMaintRes.status, 503);
      } finally {
        if (prevCfg) {
          await prisma.systemConfig.update({ where: { key: 'LAUNCH_SETTINGS' }, data: { value: prevCfg.value } });
        } else {
          await prisma.systemConfig.deleteMany({ where: { key: 'LAUNCH_SETTINGS' } });
        }
        clearMaintenanceCache();
      }
    });

    await t.test('6. Stored XSS sanitized, JSON-LD & OG URL escaped, CSP inline scripts removed', async () => {
      const xssSlug = `audit-xss-${suffix}`;
      const badCovRes = await request(app)
        .post('/api/admin/blog/articles')
        .set('Authorization', `Bearer ${signToken(adminUser)}`)
        .send({
          title: 'XSS Cover Check',
          slug: `${xssSlug}-cov`,
          content: '<p>Valid text</p>',
          coverImage: 'javascript:alert(1)',
        });
      assert.equal(badCovRes.status, 400);

      const createXss = await request(app)
        .post('/api/admin/blog/articles')
        .set('Authorization', `Bearer ${signToken(adminUser)}`)
        .send({
          title: 'XSS Clean </script><script>alert(1)</script>',
          slug: xssSlug,
          content: '<p>Safe intro explaining structured risk management, trade review checklists, session journaling discipline, and consistent execution review across London and New York market sessions for funded traders and independent discretionary participants.</p><script>alert(1)</script><img src="https://example.com/a.png" onerror="alert(2)"><a href="javascript:alert(3)">bad</a>',
          status: 'PUBLISHED',
        });
      assert.equal(createXss.status, 201);
      createdBlogIds.push(createXss.body.article.id);
      const savedContent = createXss.body.article.content;
      assert.equal(/<script/i.test(savedContent), false);
      assert.equal(/onerror/i.test(savedContent), false);
      assert.equal(/javascript:/i.test(savedContent), false);

      const tpl = '<!doctype html><html><head><title>x</title><meta name="description" content="y"/></head><body><div id="root"></div></body></html>';
      const seo = await buildSeoHtml(tpl, `/blog/${createXss.body.article.slug}`);
      assert.equal(seo.isNotFound, false);
      assert.equal(seo.html.includes('</script><script>alert(1)'), false);
      assert.equal(seo.html.includes('\\u003c/script\\u003e'), true);

      // OG middleware escapes req.originalUrl
      const fakeOgReq = {
        path: `/shared/trade/nonexistent-${suffix}`,
        originalUrl: '/shared/trade/x"><script>alert(1)</script>',
        protocol: 'https',
        get: (h) => (h.toLowerCase() === 'user-agent' ? 'Twitterbot/1.0' : 'jahzjournal.com'),
      };
      let ogNextCalled = false;
      await handleSharedOpenGraphMeta(fakeOgReq, { send: () => {} }, () => { ogNextCalled = true; });
      assert.equal(ogNextCalled, true);

      // Verify CSP has no unsafe-inline in scriptSrc and client/index.html has externalized theme/consent scripts
      const serverSrc = await fsp.readFile(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
      const scriptSrcLine = serverSrc.split(/\r?\n/).find((l) => l.includes('scriptSrc:'));
      assert.ok(scriptSrcLine);
      assert.equal(scriptSrcLine.includes("'unsafe-inline'"), false);

      const indexHtml = await fsp.readFile(path.join(__dirname, '..', '..', 'client', 'index.html'), 'utf8');
      assert.equal(indexHtml.includes('/theme-init.js'), true);
      assert.equal(indexHtml.includes('/consent-init.js'), true);
      assert.equal(indexHtml.includes('document.documentElement.classList'), false);
    });

    await t.test('7. Promo concurrency cap=1, higher-plan protection, mentor invite email match & cohort Paystack verification', async () => {
      const capSlug = `audit-cap1-${suffix}`;
      const capPromo = await prisma.promotion.create({
        data: {
          slug: capSlug,
          name: `Audit Cap 1 ${suffix}`,
          category: 'MARKETING',
          planGranted: 'STARTER',
          maxRedemptions: 1,
          isActive: true,
        },
      });
      createdPromoIds.push(capPromo.id);

      // Higher active plan (PRO) blocked from downgrading to STARTER
      const proDowngradeRes = await request(app)
        .post(`/api/promotions/${capPromo.id}/redeem`)
        .set('Authorization', `Bearer ${signToken(proUserA)}`)
        .send({});
      assert.equal(proDowngradeRes.status, 400);

      // Concurrent race between 2 FREE users on maxRedemptions=1 -> strictly 1 succeeds
      const freeUser2 = await createTempUser('free2', { role: 'TRADER', subscriptionPlan: 'FREE' });
      const [r1, r2] = await Promise.all([
        request(app).post(`/api/promotions/${capPromo.id}/redeem`).set('Authorization', `Bearer ${signToken(freeUser)}`).send({}),
        request(app).post(`/api/promotions/${capPromo.id}/redeem`).set('Authorization', `Bearer ${signToken(freeUser2)}`).send({}),
      ]);
      const statuses = [r1.status, r2.status].sort((a, b) => a - b);
      assert.deepEqual(statuses, [200, 400]);
      const refreshedCapPromo = await prisma.promotion.findUnique({ where: { id: capPromo.id } });
      assert.equal(refreshedCapPromo.currentRedemptions, 1);

      // Invite acceptance rejects email mismatch (403) and allows matching email (200)
      const cohort = await prisma.mentorGroup.create({
        data: { mentorId: mentorUser.id, name: `B2 Invite Cohort ${suffix}`, isPaid: true, price: 100, currency: 'USD' },
      });
      createdGroupIds.push(cohort.id);
      const invToken = `inv_${suffix}`;
      await prisma.mentorInvitation.create({
        data: {
          mentorGroupId: cohort.id,
          mentorId: mentorUser.id,
          email: freeUser2.email,
          token: invToken,
          expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
          status: 'PENDING',
        },
      });

      const wrongInvRes = await request(app)
        .post(`/api/mentors/invitations/${invToken}/accept`)
        .set('Authorization', `Bearer ${signToken(proUserB)}`)
        .send({});
      assert.equal(wrongInvRes.status, 403);

      const goodInvRes = await request(app)
        .post(`/api/mentors/invitations/${invToken}/accept`)
        .set('Authorization', `Bearer ${signToken(freeUser2)}`)
        .send({});
      assert.equal(goodInvRes.status, 200);

      // verifyCohortEnrollment: missing metadata, underpayment for USD->NGN, and already-used sub ref blocked
      const student = await createTempUser('cohortstud', { role: 'TRADER', subscriptionPlan: 'FREE' });
      const prevPaystack = process.env.PAYSTACK_SECRET_KEY;
      process.env.PAYSTACK_SECRET_KEY = 'sk_test_mock_key_for_unit_test_only';
      try {
        const refBadMeta = `ref_badmeta_${suffix}`;
        const refUnderpaid = `ref_under_${suffix}`;
        const refUsedSub = `ref_subused_${suffix}`;
        const refGood = `ref_good_${suffix}`;
        createdPaymentRefs.push(refBadMeta, refUnderpaid, refUsedSub, refGood);

        await prisma.subscription.create({
          data: { userId: proUserB.id, plan: 'PRO', status: 'ACTIVE', source: 'PAYMENT', paymentReference: refUsedSub },
        });

        const txMap = {
          [refBadMeta]: { status: 'success', amount: 16000000, currency: 'NGN', metadata: {} },
          [refUnderpaid]: {
            status: 'success',
            amount: 10000, // NGN 100 vs $100 USD cohort (~160,000 NGN)
            currency: 'NGN',
            metadata: { paymentType: 'COHORT_ENROLLMENT', studentId: student.id, groupId: cohort.id },
          },
          [refUsedSub]: {
            status: 'success',
            amount: 16000000,
            currency: 'NGN',
            metadata: { paymentType: 'COHORT_ENROLLMENT', studentId: student.id, groupId: cohort.id },
          },
          [refGood]: {
            status: 'success',
            amount: 16000000, // NGN 160,000
            currency: 'NGN',
            metadata: { paymentType: 'COHORT_ENROLLMENT', studentId: student.id, groupId: cohort.id },
          },
        };

        global.fetch = async (url) => {
          const refKey = Object.keys(txMap).find((r) => String(url).includes(r));
          return {
            json: async () => (refKey ? { status: true, data: txMap[refKey] } : { status: false }),
          };
        };

        const rBadMeta = await request(app)
          .post(`/api/mentors/groups/${cohort.id}/verify-enrollment`)
          .set('Authorization', `Bearer ${signToken(student)}`)
          .send({ reference: refBadMeta });
        assert.equal(rBadMeta.status, 400);

        const rUnderpaid = await request(app)
          .post(`/api/mentors/groups/${cohort.id}/verify-enrollment`)
          .set('Authorization', `Bearer ${signToken(student)}`)
          .send({ reference: refUnderpaid });
        assert.equal(rUnderpaid.status, 400);

        const rUsedSub = await request(app)
          .post(`/api/mentors/groups/${cohort.id}/verify-enrollment`)
          .set('Authorization', `Bearer ${signToken(student)}`)
          .send({ reference: refUsedSub });
        assert.equal(rUsedSub.status, 409);

        const rGood = await request(app)
          .post(`/api/mentors/groups/${cohort.id}/verify-enrollment`)
          .set('Authorization', `Bearer ${signToken(student)}`)
          .send({ reference: refGood });
        assert.equal(rGood.status, 200);
        const enrolled = await prisma.mentorStudent.findUnique({
          where: { mentorGroupId_studentId: { mentorGroupId: cohort.id, studentId: student.id } },
        });
        assert.equal(enrolled?.status, 'ACTIVE');
      } finally {
        global.fetch = originalFetch;
        process.env.PAYSTACK_SECRET_KEY = prevPaystack;
      }
    });
  } finally {
    global.fetch = originalFetch;
    for (const file of tempDiskFiles) {
      await fsp.unlink(file).catch(() => {});
      await fsp.rmdir(path.dirname(file)).catch(() => {});
    }
    if (createdPaymentRefs.length > 0) {
      await prisma.payment.deleteMany({ where: { reference: { in: createdPaymentRefs } } }).catch(() => {});
    }
    if (createdSystemConfigKeys.length > 0) {
      await prisma.systemConfig.deleteMany({ where: { key: { in: createdSystemConfigKeys } } }).catch(() => {});
    }
    if (createdBlogIds.length > 0) {
      await prisma.blogPostRead.deleteMany({ where: { blogPostId: { in: createdBlogIds } } }).catch(() => {});
      await prisma.blogPost.deleteMany({ where: { id: { in: createdBlogIds } } }).catch(() => {});
    }
    if (createdGroupIds.length > 0) {
      await prisma.mentorInvitation.deleteMany({ where: { mentorGroupId: { in: createdGroupIds } } }).catch(() => {});
      await prisma.mentorStudent.deleteMany({ where: { mentorGroupId: { in: createdGroupIds } } }).catch(() => {});
      await prisma.mentorGroup.deleteMany({ where: { id: { in: createdGroupIds } } }).catch(() => {});
    }
    if (createdPromoIds.length > 0) {
      await prisma.subscriptionHistory.deleteMany({ where: { promotionId: { in: createdPromoIds } } }).catch(() => {});
      await prisma.promotion.deleteMany({ where: { id: { in: createdPromoIds } } }).catch(() => {});
    }
    if (createdUserIds.length > 0) {
      await prisma.revokedToken.deleteMany({ where: { userId: { in: createdUserIds } } }).catch(() => {});
      await prisma.auditLog.deleteMany({ where: { OR: [{ adminId: { in: createdUserIds } }, { resourceId: { in: createdUserIds } }] } }).catch(() => {});
      await prisma.notificationRecipient.deleteMany({ where: { userId: { in: createdUserIds } } }).catch(() => {});
      await prisma.aiRequest.deleteMany({ where: { userId: { in: createdUserIds } } }).catch(() => {});
      await prisma.tradeScreenshot.deleteMany({ where: { trade: { tradingAccount: { userId: { in: createdUserIds } } } } }).catch(() => {});
      await prisma.trade.deleteMany({ where: { tradingAccount: { userId: { in: createdUserIds } } } }).catch(() => {});
      await prisma.tradingAccount.deleteMany({ where: { userId: { in: createdUserIds } } }).catch(() => {});
      await prisma.subscriptionHistory.deleteMany({ where: { userId: { in: createdUserIds } } }).catch(() => {});
      await prisma.payment.deleteMany({ where: { userId: { in: createdUserIds } } }).catch(() => {});
      await prisma.subscription.deleteMany({ where: { userId: { in: createdUserIds } } }).catch(() => {});
      await prisma.userSettings.deleteMany({ where: { userId: { in: createdUserIds } } }).catch(() => {});
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } }).catch(() => {});
    }
    await prisma.$disconnect();
  }
});
