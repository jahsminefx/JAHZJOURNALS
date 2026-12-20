const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fsp = require('node:fs/promises');
const path = require('path');
const express = require('express');
const cookieParser = require('cookie-parser');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const prisma = require('../src/config/prisma');

const authRoutes = require('../src/routes/authRoutes');
const tradeRoutes = require('../src/routes/tradeRoutes');
const accountRoutes = require('../src/routes/tradingAccountRoutes');
const adminRoutes = require('../src/routes/adminRoutes');
const mentorRoutes = require('../src/routes/mentorRoutes');
const subscriptionRoutes = require('../src/routes/subscriptionRoutes');
const traderPromotionRoutes = require('../src/routes/traderPromotionRoutes');
const socialShareRoutes = require('../src/routes/socialShareRoutes');
const settingsRoutes = require('../src/routes/settingsRoutes');
const pushNotificationRoutes = require('../src/routes/pushNotificationRoutes');
const { getHealthStatus } = require('../src/controllers/healthController');
const { maintenanceMiddleware, clearMaintenanceCache } = require('../src/middleware/maintenanceMiddleware');
const { handleSharedOpenGraphMeta } = require('../src/middleware/openGraphMiddleware');
const { sweepAndDowngradeExpiredPromotions } = require('../src/services/subscriptionCron');
const { checkAiAllowance, getQuotaSummary } = require('../src/services/entitlementService');

const TINY_PNG_BUFFER = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

const buildSecurityVerificationApp = ({ withMaintenance = false } = {}) => {
  const app = express();
  app.set('trust proxy', 1);
  app.use(
    express.json({
      limit: '5mb',
      verify: (req, _res, buf) => {
        req.rawBody = buf;
      },
    })
  );
  app.use(cookieParser());

  if (withMaintenance) {
    app.use('/api', maintenanceMiddleware);
  }

  app.get('/api/health', getHealthStatus);
  app.use(handleSharedOpenGraphMeta);

  app.use('/api/auth', authRoutes);
  app.use('/api/trades', tradeRoutes);
  app.use('/api/accounts', accountRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/mentors', mentorRoutes);
  app.use('/api/subscriptions', subscriptionRoutes);
  app.use('/api/promotions', traderPromotionRoutes);
  app.use('/api/shared', socialShareRoutes);
  app.use('/api/users/settings', settingsRoutes);
  app.use('/api/push-notifications', pushNotificationRoutes);

  app.use((err, _req, res, _next) => {
    const status = Number.isInteger(err?.statusCode) && err.statusCode >= 400 && err.statusCode < 500
      ? err.statusCode
      : 500;
    res.status(status).json({
      message: status < 500 ? err.message : 'Internal server error',
    });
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

test('Security Fix Verification Suite (Stages 1 & 2)', async (t) => {
  const app = buildSecurityVerificationApp();
  const maintApp = buildSecurityVerificationApp({ withMaintenance: true });
  const suffix = `${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  const passwordPlain = 'SecVerify2026!';
  const passwordHash = await bcrypt.hash(passwordPlain, 10);

  const createdUserIds = [];
  const createdPromoIds = [];
  const createdGroupIds = [];
  const createdTicketIds = [];
  const createdShareTokens = [];
  const createdWebhookEventIds = [];
  const createdPathsToRemove = [];

  const createTempUser = async (tag, overrides = {}) => {
    const u = await prisma.user.create({
      data: {
        email: `secver_${tag}_${suffix}_${createdUserIds.length}@jahztest.local`,
        name: `SecVer ${tag}`,
        passwordHash,
        role: 'TRADER',
        subscriptionPlan: 'FREE',
        subscriptionStatus: 'ACTIVE',
        emailVerified: true,
        onboardingCompleted: true,
        ...overrides,
      },
    });
    createdUserIds.push(u.id);
    return u;
  };

  const existingLaunchCfg = await prisma.systemConfig.findUnique({ where: { key: 'LAUNCH_SETTINGS' } });
  const existingAiCfg = await prisma.systemConfig.findUnique({ where: { key: 'AI_CONFIG' } });

  t.after(async () => {
    clearMaintenanceCache();
    if (existingLaunchCfg) {
      await prisma.systemConfig.upsert({
        where: { key: 'LAUNCH_SETTINGS' },
        update: { value: existingLaunchCfg.value },
        create: { key: 'LAUNCH_SETTINGS', value: existingLaunchCfg.value },
      });
    } else {
      await prisma.systemConfig.deleteMany({ where: { key: 'LAUNCH_SETTINGS' } });
    }
    if (existingAiCfg) {
      await prisma.systemConfig.upsert({
        where: { key: 'AI_CONFIG' },
        update: { value: existingAiCfg.value },
        create: { key: 'AI_CONFIG', value: existingAiCfg.value },
      });
    } else {
      await prisma.systemConfig.deleteMany({ where: { key: 'AI_CONFIG' } });
    }

    for (const p of createdPathsToRemove) {
      await fsp.rm(p, { recursive: true, force: true }).catch(() => {});
    }
    if (createdShareTokens.length > 0) {
      await prisma.sharedTrade.deleteMany({ where: { shareToken: { in: createdShareTokens } } }).catch(() => {});
      await prisma.sharedDailyReview.deleteMany({ where: { shareToken: { in: createdShareTokens } } }).catch(() => {});
    }
    if (createdTicketIds.length > 0) {
      await prisma.supportTicket.deleteMany({ where: { id: { in: createdTicketIds } } }).catch(() => {});
    }
    if (createdGroupIds.length > 0) {
      await prisma.mentorGroup.deleteMany({ where: { id: { in: createdGroupIds } } }).catch(() => {});
    }
    if (createdPromoIds.length > 0) {
      await prisma.promotion.deleteMany({ where: { id: { in: createdPromoIds } } }).catch(() => {});
    }
    if (createdWebhookEventIds.length > 0) {
      await prisma.webhookEvent.deleteMany({ where: { eventId: { in: createdWebhookEventIds } } }).catch(() => {});
    }
    if (createdUserIds.length > 0) {
      await prisma.auditLog.deleteMany({ where: { adminId: { in: createdUserIds } } }).catch(() => {});
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } }).catch(() => {});
    }
  });

  await t.test('1. GET /api/trades/:id strips cloudInvestorPassword & syncToken from tradingAccount DTO', async () => {
    const trader = await createTempUser('trade_dto', { subscriptionPlan: 'PRO' });
    const account = await prisma.tradingAccount.create({
      data: {
        userId: trader.id,
        name: 'MT5 Secret Acc',
        startingBalance: 10000,
        currentBalance: 10000,
        currency: 'USD',
        cloudInvestorPassword: 'enc_secret_investor_pw',
        syncToken: 'jj_mt_secret_sync_token',
      },
    });
    const trade = await prisma.trade.create({
      data: {
        tradingAccountId: account.id,
        pair: 'XAUUSD',
        direction: 'BUY',
        status: 'CLOSED',
        result: 'WIN',
        profitLossAmount: 250,
        entryTime: new Date(),
        exitTime: new Date(),
      },
    });

    const res = await request(app)
      .get(`/api/trades/${trade.id}`)
      .set('Authorization', `Bearer ${signToken(trader)}`);

    assert.equal(res.status, 200);
    assert.equal(res.body.tradingAccount.cloudInvestorPassword, undefined);
    assert.equal(res.body.tradingAccount.syncToken, undefined);
    assert.equal(res.body.tradingAccount.hasCloudInvestorPassword, true);
    assert.equal(res.body.tradingAccount.hasSyncToken, true);
  });

  await t.test('2. Cancelled/expired MEGA & MEGA_PRO_SYNC mentors are blocked from MT5 Cloud Sync routes', async () => {
    const cancelledMega = await createTempUser('cancelled_mega', {
      role: 'MENTOR',
      subscriptionPlan: 'MENTOR',
      subscriptionStatus: 'CANCELLED',
      mentorTier: 'MEGA',
    });
    const expiredMegaPro = await createTempUser('expired_mega_pro', {
      role: 'MENTOR',
      subscriptionPlan: 'MENTOR',
      subscriptionStatus: 'EXPIRED',
      mentorTier: 'MEGA_PRO_SYNC',
    });
    const activeMega = await createTempUser('active_mega', {
      role: 'MENTOR',
      subscriptionPlan: 'MENTOR',
      subscriptionStatus: 'ACTIVE',
      mentorTier: 'MEGA',
    });

    const accCancelled = await prisma.tradingAccount.create({
      data: { userId: cancelledMega.id, name: 'Cancelled Mega', startingBalance: 5000, currentBalance: 5000 },
    });
    const accExpired = await prisma.tradingAccount.create({
      data: { userId: expiredMegaPro.id, name: 'Expired MegaPro', startingBalance: 5000, currentBalance: 5000 },
    });
    const accActive = await prisma.tradingAccount.create({
      data: { userId: activeMega.id, name: 'Active Mega', startingBalance: 5000, currentBalance: 5000 },
    });

    const r1 = await request(app)
      .post(`/api/accounts/${accCancelled.id}/sync-token`)
      .set('Authorization', `Bearer ${signToken(cancelledMega)}`);
    assert.equal(r1.status, 403);

    const r2 = await request(app)
      .post(`/api/accounts/${accExpired.id}/sync-token`)
      .set('Authorization', `Bearer ${signToken(expiredMegaPro)}`);
    assert.equal(r2.status, 403);

    const r3 = await request(app)
      .post(`/api/accounts/${accActive.id}/sync-token`)
      .set('Authorization', `Bearer ${signToken(activeMega)}`);
    assert.equal(r3.status, 200);
    assert.ok(r3.body.syncToken);
  });

  await t.test('3. Impersonation mid-session revocation & fail-closed revert + trailing-slash maintenance normalization', async () => {
    const sa = await createTempUser('imp_sa', { role: 'SUPER_ADMIN', subscriptionPlan: 'PRO', tokenVersion: 1 });
    const victimAdmin = await createTempUser('imp_target_admin', { role: 'ADMIN', subscriptionPlan: 'PRO' });

    const impRes = await request(app)
      .post(`/api/admin/impersonate/${victimAdmin.id}`)
      .set('Authorization', `Bearer ${signToken(sa)}`)
      .send({ reason: 'Security revocation test' });
    assert.equal(impRes.status, 200);

    const setCookies = impRes.headers['set-cookie'] || [];
    const jwtCookie = setCookies.find((c) => c.startsWith('jwt='));
    assert.ok(jwtCookie);
    const impToken = jwtCookie.split(';')[0].slice(4);

    // Valid impersonation session works before SA logout/disable
    const okRes = await request(app)
      .get('/api/users/settings')
      .set('Authorization', `Bearer ${impToken}`);
    assert.equal(okRes.status, 200);

    // Simulate SA logging out / bumping tokenVersion
    await prisma.user.update({ where: { id: sa.id }, data: { tokenVersion: 2 } });

    const revokedRes = await request(app)
      .get('/api/users/settings')
      .set('Authorization', `Bearer ${impToken}`);
    assert.equal(revokedRes.status, 401);

    // Maintenance mode must block revoked impersonated ADMIN and normalize trailing slashes on recovery paths
    await prisma.systemConfig.upsert({
      where: { key: 'LAUNCH_SETTINGS' },
      update: { value: { launchMode: true, registrationEnabled: true, maintenanceMode: true } },
      create: { key: 'LAUNCH_SETTINGS', value: { launchMode: true, registrationEnabled: true, maintenanceMode: true } },
    });
    clearMaintenanceCache();

    const maintBlocked = await request(maintApp)
      .get('/api/admin/dashboard')
      .set('Authorization', `Bearer ${impToken}`);
    assert.equal(maintBlocked.status, 503);

    // Restore SA tokenVersion and verify trailing slash on /api/auth/me/ is permitted
    await prisma.user.update({ where: { id: sa.id }, data: { tokenVersion: 1 } });
    const meTrailing = await request(maintApp)
      .get('/api/auth/me/')
      .set('Authorization', `Bearer ${signToken(sa, { tokenVersion: 1 })}`);
    assert.notEqual(meTrailing.status, 503);

    // Revert token lacking impersonatorTokenVersion fails closed (401)
    const missingVerToken = signToken(victimAdmin, {
      isImpersonating: true,
      impersonatorId: sa.id,
    });
    const revertFail = await request(app)
      .post('/api/auth/revert-impersonation')
      .set('Authorization', `Bearer ${missingVerToken}`);
    assert.equal(revertFail.status, 401);

    await prisma.systemConfig.upsert({
      where: { key: 'LAUNCH_SETTINGS' },
      update: { value: { launchMode: true, registrationEnabled: true, maintenanceMode: false } },
      create: { key: 'LAUNCH_SETTINGS', value: { launchMode: true, registrationEnabled: true, maintenanceMode: false } },
    });
    clearMaintenanceCache();
  });

  await t.test('4. LAUNCH_SETTINGS.launchMode=true permits public signup while CLOSED_BETA strictly requires BETA/invite promo with atomic cap', async () => {
    // Platform Live boolean must NOT lock out public registration
    await prisma.systemConfig.upsert({
      where: { key: 'LAUNCH_SETTINGS' },
      update: { value: { launchMode: true, registrationEnabled: true, maintenanceMode: false } },
      create: { key: 'LAUNCH_SETTINGS', value: { launchMode: true, registrationEnabled: true, maintenanceMode: false } },
    });

    const liveSignup = await request(app).post('/api/auth/register').send({
      name: 'Live Signup',
      email: `secver_live_${suffix}@jahztest.local`,
      password: 'ValidLivePassword2026!',
    });
    assert.equal(liveSignup.status, 201);
    createdUserIds.push(liveSignup.body.id);

    // Enable Closed Beta
    await prisma.systemConfig.upsert({
      where: { key: 'LAUNCH_SETTINGS' },
      update: { value: { launchMode: 'CLOSED_BETA', registrationEnabled: false, maintenanceMode: false } },
      create: { key: 'LAUNCH_SETTINGS', value: { launchMode: 'CLOSED_BETA', registrationEnabled: false, maintenanceMode: false } },
    });

    // Regular marketing promo cannot bypass Closed Beta
    const mktPromo = await prisma.promotion.create({
      data: {
        slug: `mkt-nobypass-${suffix}`,
        name: 'Marketing Only',
        category: 'MARKETING',
        planGranted: 'PRO',
        isActive: true,
        requiresInvite: false,
      },
    });
    createdPromoIds.push(mktPromo.id);

    const bypassAttempt = await request(app).post('/api/auth/register').send({
      name: 'Marketing Bypass',
      email: `secver_bypass_${suffix}@jahztest.local`,
      password: 'ValidLivePassword2026!',
      promoCode: mktPromo.slug,
    });
    assert.equal(bypassAttempt.status, 403);

    // BETA promo with maxRedemptions=1 increments atomically on 1st signup and rejects 2nd
    const betaPromo = await prisma.promotion.create({
      data: {
        slug: `beta-cap1-${suffix}`,
        name: 'Capped Beta',
        category: 'BETA',
        planGranted: 'PRO',
        isActive: true,
        maxRedemptions: 1,
        currentRedemptions: 0,
      },
    });
    createdPromoIds.push(betaPromo.id);

    const firstBeta = await request(app).post('/api/auth/register').send({
      name: 'First Beta',
      email: `secver_beta1_${suffix}@jahztest.local`,
      password: 'ValidLivePassword2026!',
      promoCode: betaPromo.slug,
    });
    assert.equal(firstBeta.status, 201);
    createdUserIds.push(firstBeta.body.id);

    const refreshedPromo = await prisma.promotion.findUnique({ where: { id: betaPromo.id } });
    assert.equal(refreshedPromo.currentRedemptions, 1);

    const secondBeta = await request(app).post('/api/auth/register').send({
      name: 'Second Beta',
      email: `secver_beta2_${suffix}@jahztest.local`,
      password: 'ValidLivePassword2026!',
      promoCode: betaPromo.slug,
    });
    assert.equal(secondBeta.status, 403);
  });

  await t.test('5. inviteStudent (registered user) & prop-firm addProgressSnapshot succeed without ReferenceError', async () => {
    const mentor = await createTempUser('ref_mentor', { role: 'MENTOR', subscriptionPlan: 'MENTOR', mentorTier: 'GROWTH' });
    const invitee = await createTempUser('ref_invitee', { role: 'TRADER', subscriptionPlan: 'FREE' });

    const group = await prisma.mentorGroup.create({
      data: { mentorId: mentor.id, name: `RefTest Cohort ${suffix}` },
    });
    createdGroupIds.push(group.id);

    const inviteRes = await request(app)
      .post(`/api/mentors/groups/${group.id}/invite`)
      .set('Authorization', `Bearer ${signToken(mentor)}`)
      .send({ email: invitee.email });
    assert.equal(inviteRes.status, 201);

    const proTrader = await createTempUser('ref_pro', { role: 'TRADER', subscriptionPlan: 'PRO' });
    const pfAcc = await prisma.tradingAccount.create({
      data: {
        userId: proTrader.id,
        name: 'FTMO RefTest',
        startingBalance: 10000,
        currentBalance: 10200,
        accountType: 'PROP_FIRM',
        propFirmAccount: {
          create: {
            firmName: 'FTMO',
            programmeName: 'Standard 10K',
            marketType: 'FOREX_CFD',
            evaluationType: 'TWO_STEP',
            dailyLossAmount: 500,
            maximumLossAmount: 1000,
          },
        },
      },
    });

    const snapRes = await request(app)
      .post(`/api/accounts/prop-firm/${pfAcc.id}/progress-snapshots`)
      .set('Authorization', `Bearer ${signToken(proTrader)}`)
      .send({ balance: 10250, equity: 10250, completedTradingDays: 2, profitableDays: 2 });
    assert.equal(snapRes.status, 201);
  });

  await t.test('6. Public shares & OpenGraph normalize absolute local screenshot URLs without leaking userId/tradeId', async () => {
    const owner = await createTempUser('og_owner', { subscriptionPlan: 'PRO' });
    const otherUser = await createTempUser('og_other', { subscriptionPlan: 'PRO' });

    const acc = await prisma.tradingAccount.create({
      data: { userId: owner.id, name: 'Share OG Acc', startingBalance: 5000, currentBalance: 5100 },
    });

    const ownerShotDir = path.resolve(__dirname, '..', 'uploads', 'screenshots', owner.id, 'tr_og');
    createdPathsToRemove.push(path.resolve(__dirname, '..', 'uploads', 'screenshots', owner.id));
    await fsp.mkdir(ownerShotDir, { recursive: true });
    await fsp.writeFile(path.join(ownerShotDir, 'shot.png'), TINY_PNG_BUFFER);

    const absoluteLocalUrl = `https://jahzjournal.com/uploads/screenshots/${owner.id}/tr_og/shot.png`;
    const trade = await prisma.trade.create({
      data: {
        tradingAccountId: acc.id,
        pair: 'GBPUSD',
        direction: 'BUY',
        status: 'CLOSED',
        result: 'WIN',
        profitLossAmount: 100,
        entryTime: new Date('2026-12-12T10:00:00.000Z'),
        exitTime: new Date('2026-12-12T11:00:00.000Z'),
        screenshots: {
          create: [{ screenshotType: 'ENTRY', imageUrl: absoluteLocalUrl, format: 'png' }],
        },
      },
    });

    const token = `og_share_${suffix}`;
    createdShareTokens.push(token);
    await prisma.sharedTrade.create({
      data: {
        tradeId: trade.id,
        userId: owner.id,
        shareToken: token,
        isActive: true,
        includeScreenshot: true,
      },
    });

    // Public trade DTO must rewrite absolute local URL to token-scoped route
    const dtoRes = await request(app).get(`/api/shared/trade/${token}`);
    assert.equal(dtoRes.status, 200);
    assert.equal(dtoRes.body.data.screenshotUrl, `/api/shared/trade/${token}/screenshot`);
    assert.equal(JSON.stringify(dtoRes.body).includes(owner.id), false);

    // Token-scoped image endpoint serves the image bytes cleanly
    const imgRes = await request(app).get(`/api/shared/trade/${token}/screenshot`);
    assert.equal(imgRes.status, 200);
    assert.match(imgRes.headers['content-type'] || '', /^image\//);

    // OpenGraph crawler metadata must not leak raw userId/tradeId URL
    const ogRes = await request(app)
      .get(`/shared/trade/${token}`)
      .set('User-Agent', 'facebookexternalhit/1.1');
    assert.equal(ogRes.status, 200);
    assert.equal(ogRes.text.includes(`/api/shared/trade/${token}/screenshot`), true);
    assert.equal(ogRes.text.includes(owner.id), false);
    assert.equal(ogRes.text.includes('tr_og'), false);

    // Cross-owner tampered path inside screenshot row returns 404
    const foreignDir = path.resolve(__dirname, '..', 'uploads', 'screenshots', otherUser.id, 'tr_other');
    createdPathsToRemove.push(path.resolve(__dirname, '..', 'uploads', 'screenshots', otherUser.id));
    await fsp.mkdir(foreignDir, { recursive: true });
    await fsp.writeFile(path.join(foreignDir, 'secret.png'), TINY_PNG_BUFFER);

    const badTrade = await prisma.trade.create({
      data: {
        tradingAccountId: acc.id,
        pair: 'USDJPY',
        direction: 'SELL',
        status: 'CLOSED',
        result: 'WIN',
        profitLossAmount: 50,
        entryTime: new Date(),
        exitTime: new Date(),
        screenshots: {
          create: [{ screenshotType: 'ENTRY', imageUrl: `/uploads/screenshots/${otherUser.id}/tr_other/secret.png` }],
        },
      },
    });
    const badToken = `og_cross_${suffix}`;
    createdShareTokens.push(badToken);
    await prisma.sharedTrade.create({
      data: { tradeId: badTrade.id, userId: owner.id, shareToken: badToken, isActive: true, includeScreenshot: true },
    });
    const crossOwnerShotRes = await request(app).get(`/api/shared/trade/${badToken}/screenshot`);
    assert.equal(crossOwnerShotRes.status, 404);
  });

  await t.test('7. Public GET /api/health returns minimal status payload without internal diagnostics', async () => {
    const res = await request(app).get('/api/health');
    assert.equal([200, 503].includes(res.status), true);
    assert.ok(['ok', 'degraded'].includes(res.body.status));
    assert.ok(res.body.timestamp);
    assert.equal(res.body.services, undefined);
    assert.equal(res.body.memoryUsage, undefined);
    assert.equal(res.body.diskSpace, undefined);
    assert.equal(res.body.environment, undefined);
  });

  await t.test('8. Admin Support & AI Config .strict() validation, SUPPORT SA-note block, and missing AuditLogs', async () => {
    const sa = await createTempUser('adm_sa', { role: 'SUPER_ADMIN', subscriptionPlan: 'PRO' });
    const support = await createTempUser('adm_sup', { role: 'SUPPORT', subscriptionPlan: 'FREE' });
    const trader = await createTempUser('adm_trd', { role: 'TRADER', subscriptionPlan: 'FREE' });

    const ticket = await prisma.supportTicket.create({
      data: {
        userId: trader.id,
        subject: 'Help with setup',
        description: 'Need guidance',
        status: 'OPEN',
        priority: 'NORMAL',
      },
    });
    createdTicketIds.push(ticket.id);

    // Unknown field rejected on support ticket update
    const badTicket = await request(app)
      .put(`/api/admin/support/tickets/${ticket.id}`)
      .set('Authorization', `Bearer ${signToken(support)}`)
      .send({ status: 'RESOLVED', user: { update: { role: 'SUPER_ADMIN' } } });
    assert.equal(badTicket.status, 400);

    // Missing ticket returns 404 cleanly
    const missingTicket = await request(app)
      .put('/api/admin/support/tickets/00000000-0000-0000-0000-000000000000')
      .set('Authorization', `Bearer ${signToken(support)}`)
      .send({ status: 'RESOLVED' });
    assert.equal(missingTicket.status, 404);

    // SUPPORT blocked from creating internal notes on SUPER_ADMIN
    const noteOnSa = await request(app)
      .post('/api/admin/support/notes')
      .set('Authorization', `Bearer ${signToken(support)}`)
      .send({ userId: sa.id, content: 'Should not attach to SA' });
    assert.equal(noteOnSa.status, 403);

    // AI Config rejects unknown/arbitrary keys and accepts valid config
    const badAiCfg = await request(app)
      .put('/api/admin/ai/config')
      .set('Authorization', `Bearer ${signToken(sa)}`)
      .send({ activeProvider: 'openrouter', evilKey: 'xss' });
    assert.equal(badAiCfg.status, 400);

    const goodAiCfg = await request(app)
      .put('/api/admin/ai/config')
      .set('Authorization', `Bearer ${signToken(sa)}`)
      .send({ activeProvider: 'openrouter', limits: { maxTokens: 6000 } });
    assert.equal(goodAiCfg.status, 200);

    // Error log dismiss records AuditLog entry
    const dismissRes = await request(app)
      .delete('/api/admin/infrastructure/logs/99999')
      .set('Authorization', `Bearer ${signToken(sa)}`);
    assert.equal(dismissRes.status, 200);
    const dismissAudit = await prisma.auditLog.findFirst({
      where: { adminId: sa.id, action: 'DISMISS_INFRASTRUCTURE_ERROR_LOG', resourceId: '99999' },
    });
    assert.ok(dismissAudit);

    // Blog image upload records AuditLog entry (force local disk fallback cleanly)
    const prevCloudName = process.env.CLOUDINARY_CLOUD_NAME;
    delete process.env.CLOUDINARY_CLOUD_NAME;
    try {
      const blogImgRes = await request(app)
        .post('/api/admin/blog/upload-image')
        .set('Authorization', `Bearer ${signToken(sa)}`)
        .attach('image', TINY_PNG_BUFFER, { filename: 'audit-cover.png', contentType: 'image/png' });
      assert.equal(blogImgRes.status, 200);
      if (blogImgRes.body.fileName) {
        createdPathsToRemove.push(path.resolve(__dirname, '..', 'uploads', 'blog', blogImgRes.body.fileName));
      }
      const uploadAudit = await prisma.auditLog.findFirst({
        where: { adminId: sa.id, action: 'UPLOAD_BLOG_COVER_IMAGE' },
      });
      assert.ok(uploadAudit);
    } finally {
      if (prevCloudName !== undefined) process.env.CLOUDINARY_CLOUD_NAME = prevCloudName;
    }
  });

  await t.test('9. Billing, cron, promo slug privacy, feed read auth, settings ownership, URL schemes & 500 redaction', async () => {
    const trader = await createTempUser('b9_trader', { subscriptionPlan: 'FREE' });
    const otherUser = await createTempUser('b9_other', { subscriptionPlan: 'PRO' });
    const mentor = await createTempUser('b9_mentor', { role: 'MENTOR', subscriptionPlan: 'MENTOR' });

    // A. initializeSubscription rejects uninvited requiresInvite discount promo
    const inviteDiscountPromo = await prisma.promotion.create({
      data: {
        slug: `vip-discount-${suffix}`,
        name: 'VIP Invite Only',
        planGranted: 'PRO',
        applicablePlans: ['PRO'],
        discountType: 'PERCENTAGE_DISCOUNT',
        discountPercent: 50,
        requiresInvite: true,
        isActive: true,
      },
    });
    createdPromoIds.push(inviteDiscountPromo.id);

    const initBlocked = await request(app)
      .post('/api/subscriptions/initialize')
      .set('Authorization', `Bearer ${signToken(trader)}`)
      .send({ plan: 'PRO', priceId: 'price_ngn_pro_monthly', country: 'NG', promoCode: inviteDiscountPromo.slug });
    assert.equal(initBlocked.status, 403);

    // B. GET /api/promotions/:slug returns 404 for uninvited requiresInvite promo
    const promoEnum = await request(app)
      .get(`/api/promotions/${inviteDiscountPromo.slug}`)
      .set('Authorization', `Bearer ${signToken(trader)}`);
    assert.equal(promoEnum.status, 404);

    // C. Expired mentor trial respected by entitlementService (resolveUser includes hasUsedMentorTrial)
    const expiredTrialMentor = await createTempUser('exp_trial_mentor', {
      role: 'MENTOR',
      subscriptionPlan: 'MENTOR',
      subscriptionStatus: 'ACTIVE',
      hasUsedMentorTrial: true,
      mentorTrialExpiresAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
    });
    const allowance = await checkAiAllowance(expiredTrialMentor.id, 'EDGE_FINDER');
    const quota = await getQuotaSummary(expiredTrialMentor.id);
    assert.equal(quota.plan, 'FREE');
    assert.equal(allowance.allowed, false);

    // D. subscriptionCron downgrades ACTIVE user with prior INACTIVE subscription instead of granting ADMIN backfill
    const orphanedInactive = await createTempUser('cron_inactive', {
      subscriptionPlan: 'PRO',
      subscriptionStatus: 'ACTIVE',
    });
    await prisma.subscription.create({
      data: { userId: orphanedInactive.id, plan: 'PRO', status: 'INACTIVE', source: 'PAYMENT' },
    });
    await sweepAndDowngradeExpiredPromotions({ userIds: [orphanedInactive.id] });
    const afterCron = await prisma.user.findUnique({ where: { id: orphanedInactive.id } });
    assert.equal(afterCron.subscriptionPlan, 'FREE');
    assert.equal(afterCron.subscriptionStatus, 'EXPIRED');

    // E. Paystack COHORT_ENROLLMENT webhook rejects underpaid enrollment
    const paidGroup = await prisma.mentorGroup.create({
      data: { mentorId: mentor.id, name: `Paid Webhook Cohort ${suffix}`, isPaid: true, price: 25000, currency: 'NGN' },
    });
    createdGroupIds.push(paidGroup.id);

    const oldPaystackSecret = process.env.PAYSTACK_SECRET_KEY;
    process.env.PAYSTACK_SECRET_KEY = 'sk_test_webhook_verify_key';
    try {
      const underpaidRef = `underpaid_${suffix}`;
      createdWebhookEventIds.push(`paystack_charge.success_${underpaidRef}`);
      const webhookPayload = JSON.stringify({
        event: 'charge.success',
        data: {
          reference: underpaidRef,
          amount: 10000, // ₦100 instead of ₦25,000
          currency: 'NGN',
          metadata: { paymentType: 'COHORT_ENROLLMENT', groupId: paidGroup.id, studentId: trader.id },
        },
      });
      const sig = crypto.createHmac('sha512', process.env.PAYSTACK_SECRET_KEY).update(webhookPayload).digest('hex');
      const whRes = await request(app)
        .post('/api/subscriptions/webhook')
        .set('x-paystack-signature', sig)
        .set('Content-Type', 'application/json')
        .send(webhookPayload);
      assert.equal(whRes.status, 200);
      const createdEnrollment = await prisma.mentorStudent.findFirst({
        where: { mentorGroupId: paidGroup.id, studentId: trader.id },
      });
      assert.equal(createdEnrollment, null);
    } finally {
      if (oldPaystackSecret !== undefined) process.env.PAYSTACK_SECRET_KEY = oldPaystackSecret;
      else delete process.env.PAYSTACK_SECRET_KEY;
    }

    // F. Non-member blocked from marking another cohort announcement as read (403)
    const privAnn = await prisma.cohortAnnouncement.create({
      data: { mentorGroupId: paidGroup.id, mentorId: mentor.id, title: 'Private', content: 'Members only' },
    });
    const readRes = await request(app)
      .post(`/api/mentors/feed/ANNOUNCEMENT/${privAnn.id}/read`)
      .set('Authorization', `Bearer ${signToken(trader)}`);
    assert.equal(readRes.status, 403);

    // G. settingsController rejects foreign defaultTradingAccountId (400)
    const foreignAcc = await prisma.tradingAccount.create({
      data: { userId: otherUser.id, name: 'Foreign Acc', startingBalance: 5000, currentBalance: 5000 },
    });
    const badSettingsRes = await request(app)
      .put('/api/users/settings/trading')
      .set('Authorization', `Bearer ${signToken(trader)}`)
      .send({ defaultTradingAccountId: foreignAcc.id });
    assert.equal(badSettingsRes.status, 400);

    // H. javascript: URL rejected on MentorGroup & PropFirmPayout certificateUrl
    const badGroupUrl = await request(app)
      .post('/api/mentors/groups')
      .set('Authorization', `Bearer ${signToken(mentor)}`)
      .send({ name: 'XSS Cohort', telegramLink: 'javascript:alert(1)' });
    assert.equal(badGroupUrl.status, 400);

    const proPayoutUser = await createTempUser('payout_xss', { subscriptionPlan: 'PRO' });
    const pfAcc = await prisma.tradingAccount.create({
      data: {
        userId: proPayoutUser.id,
        name: 'Funded Acc',
        startingBalance: 10000,
        currentBalance: 10500,
        accountType: 'PROP_FIRM',
        propFirmAccount: {
          create: {
            firmName: 'Funded',
            programmeName: 'Instant 10K',
            marketType: 'FOREX_CFD',
            evaluationType: 'INSTANT_FUNDED',
            accountStatus: 'FUNDED',
          },
        },
      },
      include: { propFirmAccount: true },
    });
    const payout = await prisma.propFirmPayout.create({
      data: {
        propFirmAccountId: pfAcc.propFirmAccount.id,
        amountRequested: 200,
        profitSplitPercent: 80,
        netTraderPayout: 160,
        status: 'REQUESTED',
      },
    });
    const badCertRes = await request(app)
      .put(`/api/accounts/prop-firm/${pfAcc.id}/payouts/${payout.id}`)
      .set('Authorization', `Bearer ${signToken(proPayoutUser)}`)
      .send({ certificateUrl: 'javascript:alert(document.cookie)' });
    assert.equal(badCertRes.status, 400);

    // I. Push notification & cohort discussion 500 errors redact internal DB error strings
    const origSubscribe = prisma.pushSubscription.upsert;
    prisma.pushSubscription.upsert = async () => {
      throw new Error('SELECT * FROM internal_secret_table failed');
    };
    try {
      const pushErrRes = await request(app)
        .post('/api/push-notifications/subscribe')
        .set('Authorization', `Bearer ${signToken(trader)}`)
        .send({ endpoint: 'https://push.example/sub1', keys: { p256dh: 'k1', auth: 'k2' } });
      assert.equal(pushErrRes.status, 500);
      assert.equal(pushErrRes.body.message, 'Failed to save push subscription');
      assert.equal(JSON.stringify(pushErrRes.body).includes('internal_secret_table'), false);
    } finally {
      prisma.pushSubscription.upsert = origSubscribe;
    }

    const origGroupFindUnique = prisma.mentorGroup.findUnique;
    prisma.mentorGroup.findUnique = async () => {
      const dbErr = new Error('Prisma raw host 10.0.0.5 connection reset');
      dbErr.code = 'P1001';
      throw dbErr;
    };
    try {
      const discErrRes = await request(app)
        .get(`/api/mentors/cohorts/${paidGroup.id}/discussions`)
        .set('Authorization', `Bearer ${signToken(mentor)}`);
      assert.equal(discErrRes.status, 500);
      assert.equal(discErrRes.body.message, 'Failed to load cohort discussion.');
      assert.equal(discErrRes.body.error, undefined);
      assert.equal(JSON.stringify(discErrRes.body).includes('10.0.0.5'), false);
    } finally {
      prisma.mentorGroup.findUnique = origGroupFindUnique;
    }
  });
});
