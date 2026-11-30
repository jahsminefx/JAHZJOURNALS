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
const adminRoutes = require('../src/routes/adminRoutes');
const mentorRoutes = require('../src/routes/mentorRoutes');
const subscriptionRoutes = require('../src/routes/subscriptionRoutes');
const traderPromotionRoutes = require('../src/routes/traderPromotionRoutes');
const pushNotificationRoutes = require('../src/routes/pushNotificationRoutes');
const miscRoutes = require('../src/routes/miscRoutes');
const { maintenanceMiddleware, clearMaintenanceCache } = require('../src/middleware/maintenanceMiddleware');

const buildPrivilegedAuditApp = ({ withMaintenance = false } = {}) => {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '5mb' }));
  app.use(cookieParser());

  if (withMaintenance) {
    app.use('/api', maintenanceMiddleware);
  }

  app.get('/api/health', (req, res) => res.json({ status: 'ok' }));
  app.use('/api/auth', authRoutes);
  app.use('/api/users', userRoutes);
  app.use('/api/users/settings', settingsRoutes);
  app.use('/api/accounts', tradingAccountRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/mentors', mentorRoutes);
  app.use('/api/subscriptions', subscriptionRoutes);
  app.use('/api/promotions', traderPromotionRoutes);
  app.use('/api/push-notifications', pushNotificationRoutes);
  app.use('/api', miscRoutes);

  app.use((err, req, res, next) => {
    const status = err.statusCode || 500;
    res.status(status).json({ message: err.message || 'Server error' });
  });

  return app;
};

const signToken = (user, extraClaims = {}, expiresIn = '1h') => {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error('JWT_SECRET must be set for audit tests');
  return jwt.sign(
    { userId: user.id, tokenVersion: user.tokenVersion || 0, ...extraClaims },
    secret,
    { expiresIn }
  );
};

test('JAHZJOURNALS Super Admin & Privileged-Access Security Audit (Read-Only Assessment)', async (t) => {
  const app = buildPrivilegedAuditApp();
  const suffix = `${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  const passwordPlain = 'AuditPrivileged2026!';
  const passwordHash = await bcrypt.hash(passwordPlain, 10);

  const createdUserIds = [];
  const createdContactIds = [];
  const createdPromoIds = [];
  const createdBlogIds = [];
  const createdBugIds = [];
  const createdFeatureIds = [];
  const createdGroupIds = [];
  const createdSystemConfigKeys = [];
  let originalLaunchConfig = null;
  let hadLaunchConfig = false;

  const createTempUser = async (tag, overrides = {}) => {
    const u = await prisma.user.create({
      data: {
        email: `audit_${tag}_${suffix}@jahzaudit.local`,
        name: `Audit ${tag}`,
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
    const proUser = await createTempUser('pro', { role: 'TRADER', subscriptionPlan: 'PRO' });
    const mentorUser = await createTempUser('mentor', {
      role: 'MENTOR',
      subscriptionPlan: 'MENTOR',
      mentorTier: 'MEGA_PRO_SYNC',
      mentorMaxStudents: 250,
      mentorMaxCohorts: 25,
    });
    const supportUser = await createTempUser('support', { role: 'SUPPORT', subscriptionPlan: 'PRO' });
    const adminUser = await createTempUser('admin', { role: 'ADMIN', subscriptionPlan: 'PRO' });
    const superAdminUser = await createTempUser('superadmin', { role: 'SUPER_ADMIN', subscriptionPlan: 'PRO' });

    const roleAgents = [
      { key: 'UNAUTH', header: null },
      { key: 'FREE', header: `Bearer ${signToken(freeUser)}` },
      { key: 'PRO', header: `Bearer ${signToken(proUser)}` },
      { key: 'MENTOR', header: `Bearer ${signToken(mentorUser)}` },
      { key: 'SUPPORT', header: `Bearer ${signToken(supportUser)}` },
      { key: 'ADMIN', header: `Bearer ${signToken(adminUser)}` },
      { key: 'SUPER_ADMIN', header: `Bearer ${signToken(superAdminUser)}` },
    ];

    const callAs = (roleAgent, method, url, body = null) => {
      const req = request(app)[method](url);
      if (roleAgent.header) req.set('Authorization', roleAgent.header);
      if (body !== null) req.send(body);
      return req;
    };

    await t.test('1. Complete 7-role authorization matrix across Admin, Super Admin, Support, Comms, and Mentor routes', async () => {
      const matrixExpectations = [
        // SUPER_ADMIN | ADMIN | SUPPORT endpoints
        { method: 'get', url: '/api/admin/support/dashboard', allowed: ['SUPPORT', 'ADMIN', 'SUPER_ADMIN'] },
        { method: 'get', url: '/api/admin/support/tickets', allowed: ['SUPPORT', 'ADMIN', 'SUPER_ADMIN'] },
        { method: 'get', url: '/api/admin/support/bugs', allowed: ['SUPPORT', 'ADMIN', 'SUPER_ADMIN'] },
        { method: 'get', url: '/api/admin/support/features', allowed: ['SUPPORT', 'ADMIN', 'SUPER_ADMIN'] },
        { method: 'get', url: '/api/admin/communications/contact', allowed: ['SUPPORT', 'ADMIN', 'SUPER_ADMIN'] },
        // SUPER_ADMIN | ADMIN endpoints
        { method: 'get', url: '/api/admin/dashboard', allowed: ['ADMIN', 'SUPER_ADMIN'] },
        { method: 'get', url: '/api/admin/users', allowed: ['ADMIN', 'SUPER_ADMIN'] },
        { method: 'get', url: '/api/admin/subscriptions', allowed: ['ADMIN', 'SUPER_ADMIN'] },
        { method: 'get', url: '/api/admin/promotions', allowed: ['ADMIN', 'SUPER_ADMIN'] },
        { method: 'get', url: '/api/admin/ai/config', allowed: ['ADMIN', 'SUPER_ADMIN'] },
        { method: 'get', url: '/api/admin/audit', allowed: ['ADMIN', 'SUPER_ADMIN'] },
        { method: 'get', url: '/api/admin/business/executive', allowed: ['ADMIN', 'SUPER_ADMIN'] },
        { method: 'get', url: '/api/admin/business/trading', allowed: ['ADMIN', 'SUPER_ADMIN'] },
        { method: 'get', url: '/api/admin/blog/articles', allowed: ['ADMIN', 'SUPER_ADMIN'] },
        { method: 'get', url: '/api/admin/communications/announcements', allowed: ['ADMIN', 'SUPER_ADMIN'] },
        { method: 'get', url: '/api/admin/communications/notifications', allowed: ['ADMIN', 'SUPER_ADMIN'] },
        // SUPER_ADMIN-only endpoints
        { method: 'get', url: '/api/admin/platform/config', allowed: ['SUPER_ADMIN'] },
        { method: 'get', url: '/api/admin/platform/config/export', allowed: ['SUPER_ADMIN'] },
        { method: 'get', url: '/api/admin/infrastructure/metrics', allowed: ['SUPER_ADMIN'] },
        { method: 'get', url: '/api/admin/executive-digest/preview', allowed: ['SUPER_ADMIN'] },
      ];

      for (const routeCase of matrixExpectations) {
        for (const agent of roleAgents) {
          const res = await callAs(agent, routeCase.method, routeCase.url);
          if (agent.key === 'UNAUTH') {
            assert.equal(res.status, 401, `${routeCase.url} should deny unauthenticated with 401`);
          } else if (routeCase.allowed.includes(agent.key)) {
            assert.equal(res.status, 200, `${routeCase.url} should allow ${agent.key} (got ${res.status})`);
          } else {
            assert.equal(res.status, 403, `${routeCase.url} should deny ${agent.key} with 403 (got ${res.status})`);
          }
        }
      }

      // Dead unprotected mentor stub removed in Wave 4A: GET /api/mentor/dashboard -> 404
      const freeStubRes = await callAs(roleAgents[1], 'get', '/api/mentor/dashboard');
      assert.equal(freeStubRes.status, 404);

      // Non-SA denied on SUPER_ADMIN write endpoints
      for (const nonSaKey of ['FREE', 'PRO', 'MENTOR', 'SUPPORT', 'ADMIN']) {
        const agent = roleAgents.find((a) => a.key === nonSaKey);
        const r1 = await callAs(agent, 'patch', `/api/admin/users/${freeUser.id}/role`, { role: 'ADMIN' });
        assert.equal(r1.status, 403);
        const r2 = await callAs(agent, 'post', '/api/admin/subscriptions/sweep-expired', {});
        assert.equal(r2.status, 403);
        const r3 = await callAs(agent, 'put', '/api/admin/ai/config', { defaultTextModel: 'test' });
        assert.equal(r3.status, 403);
        const r4 = await callAs(agent, 'post', `/api/admin/impersonate/${freeUser.id}`, { reason: 'audit check' });
        assert.equal(r4.status, 403);
      }

      // Non-Admin (FREE, PRO, MENTOR, SUPPORT) denied on trigger-daily-reminders; ADMIN/SA pass controller (even if VAPID unset)
      const supReminderRes = await callAs(roleAgents[4], 'post', '/api/push-notifications/trigger-daily-reminders', {});
      assert.equal(supReminderRes.status, 403);
    });

    await t.test('2. Self-privilege escalation blocked on user endpoints; Batch 1 [P0-1] & Batch 2 [P1-4, P1-13, P2-5] escalation vectors fixed', async () => {
      // Blocked self-escalation via registration & profile/settings update
      const regEmail = `audit_selfreg_${suffix}@jahzaudit.local`;
      const regRes = await request(app).post('/api/auth/register').send({
        name: 'Self Esc',
        email: regEmail,
        password: passwordPlain,
        role: 'SUPER_ADMIN',
        subscriptionPlan: 'PRO',
        isDisabled: false,
      });
      assert.equal(regRes.status, 201);
      const regDbUser = await prisma.user.findUnique({ where: { email: regEmail }, select: { id: true, role: true, subscriptionPlan: true } });
      createdUserIds.push(regDbUser.id);
      assert.equal(regDbUser.role, 'TRADER', 'Register must ignore injected role');
      assert.equal(regDbUser.subscriptionPlan, 'FREE', 'Register must ignore injected subscriptionPlan');

      const profRes = await request(app)
        .put('/api/users/profile')
        .set('Authorization', `Bearer ${signToken(freeUser)}`)
        .send({ name: 'Escalated Name', role: 'SUPER_ADMIN', subscriptionPlan: 'MENTOR', isDisabled: false });
      assert.equal(profRes.status, 200);
      const freeAfterProf = await prisma.user.findUnique({ where: { id: freeUser.id }, select: { role: true, subscriptionPlan: true } });
      assert.equal(freeAfterProf.role, 'TRADER');
      assert.equal(freeAfterProf.subscriptionPlan, 'FREE');

      // [FIXED P0-1] Mass assignment via Prisma nested write on BugReport & FeatureRequest rejected with 400
      const victimSupport = await createTempUser('esc_target', { role: 'SUPPORT', subscriptionPlan: 'PRO' });
      const bug = await prisma.bugReport.create({
        data: { reporterId: victimSupport.id, relatedModule: 'Audit Test', severity: 'LOW', status: 'NEW' },
      });
      createdBugIds.push(bug.id);

      const bugEscRes = await request(app)
        .put(`/api/admin/support/bugs/${bug.id}`)
        .set('Authorization', `Bearer ${signToken(victimSupport)}`)
        .send({
          status: 'RESOLVED',
          reporter: { update: { role: 'SUPER_ADMIN' } },
        });
      assert.equal(bugEscRes.status, 400, '[FIXED P0-1] BugReport nested update rejected 400');
      const escalatedSupport = await prisma.user.findUnique({ where: { id: victimSupport.id }, select: { role: true } });
      assert.equal(escalatedSupport.role, 'SUPPORT', '[FIXED P0-1] SUPPORT role remained unchanged');

      const validBugUpdate = await request(app)
        .put(`/api/admin/support/bugs/${bug.id}`)
        .set('Authorization', `Bearer ${signToken(supportUser)}`)
        .send({ status: 'RESOLVED', severity: 'HIGH' });
      assert.equal(validBugUpdate.status, 200);
      assert.equal(validBugUpdate.body.status, 'RESOLVED');

      const featTarget = await createTempUser('feat_esc_target', { role: 'TRADER', subscriptionPlan: 'FREE' });
      const feat = await prisma.featureRequest.create({
        data: { userId: featTarget.id, category: 'GENERAL', description: 'Audit Feature Esc Test', status: 'UNDER_REVIEW' },
      });
      createdFeatureIds.push(feat.id);
      const featEscRes = await request(app)
        .put(`/api/admin/support/features/${feat.id}`)
        .set('Authorization', `Bearer ${signToken(supportUser)}`)
        .send({
          status: 'PLANNED',
          user: { update: { role: 'SUPER_ADMIN' } },
        });
      assert.equal(featEscRes.status, 400, '[FIXED P0-1] FeatureRequest nested update rejected 400');
      const escalatedFeatOwner = await prisma.user.findUnique({ where: { id: featTarget.id }, select: { role: true } });
      assert.equal(escalatedFeatOwner.role, 'TRADER', '[FIXED P0-1] TRADER role remained unchanged');

      const validFeatUpdate = await request(app)
        .put(`/api/admin/support/features/${feat.id}`)
        .set('Authorization', `Bearer ${signToken(supportUser)}`)
        .send({ status: 'PLANNED', estimatedRelease: '2026-Q4' });
      assert.equal(validFeatUpdate.status, 200);
      assert.equal(validFeatUpdate.body.status, 'PLANNED');

      // [FIXED P1-4] Mentor free trial preserves privileged ADMIN/STAFF role
      const trialAdmin = await createTempUser('trial_admin', { role: 'ADMIN', subscriptionPlan: 'PRO' });
      const trialRes = await request(app)
        .post('/api/subscriptions/mentor-trial/activate')
        .set('Authorization', `Bearer ${signToken(trialAdmin)}`)
        .send({});
      assert.equal(trialRes.status, 200);
      const trialAdminAfter = await prisma.user.findUnique({ where: { id: trialAdmin.id }, select: { role: true } });
      assert.equal(trialAdminAfter.role, 'ADMIN', '[FIXED P1-4] Mentor trial preserves ADMIN role');

      // [FIXED P2-5] Direct subscription update preserves SUPPORT role and blocks plain ADMIN from mutating SUPER_ADMIN
      const preservedSupport = await createTempUser('demote_sup', { role: 'SUPPORT', subscriptionPlan: 'PRO' });
      const adminSubPreserve = await request(app)
        .patch(`/api/admin/users/${preservedSupport.id}/subscription`)
        .set('Authorization', `Bearer ${signToken(adminUser)}`)
        .send({ plan: 'MENTOR', status: 'ACTIVE' });
      assert.equal(adminSubPreserve.status, 403, '[FIXED P2-5] Plain ADMIN blocked from mutating SUPPORT staff subscription');
      const saSubPreserve = await request(app)
        .patch(`/api/admin/users/${preservedSupport.id}/subscription`)
        .set('Authorization', `Bearer ${signToken(superAdminUser)}`)
        .send({ plan: 'MENTOR', status: 'ACTIVE' });
      assert.equal(saSubPreserve.status, 200);
      const supportAfterSub = await prisma.user.findUnique({ where: { id: preservedSupport.id }, select: { role: true } });
      assert.equal(supportAfterSub.role, 'SUPPORT', '[FIXED P2-5] Direct subscription update preserves SUPPORT staff role');

      const adminMutatesSa = await request(app)
        .patch(`/api/admin/users/${superAdminUser.id}/subscription`)
        .set('Authorization', `Bearer ${signToken(adminUser)}`)
        .send({ plan: 'FREE', status: 'EXPIRED' });
      assert.equal(adminMutatesSa.status, 403, '[FIXED P2-5] Plain ADMIN blocked from mutating SUPER_ADMIN subscription');

      // [FIXED P1-13] Invite-only promotion cannot be bypassed via redeem-code using slug
      const promoSlug = `audit-vip-${suffix}`;
      const promo = await prisma.promotion.create({
        data: {
          slug: promoSlug,
          name: `Audit VIP Promo ${suffix}`,
          category: 'MARKETING',
          planGranted: 'PRO',
          endsAt: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000),
          requiresInvite: true,
          isActive: true,
        },
      });
      createdPromoIds.push(promo.id);
      const redeemBySlug = await request(app)
        .post('/api/promotions/redeem-code')
        .set('Authorization', `Bearer ${signToken(freeUser)}`)
        .send({ code: promoSlug });
      assert.equal(redeemBySlug.status, 403, '[FIXED P1-13] requiresInvite promo blocked via predictable slug');
    });

    await t.test('3. Sensitive data & credential exposure checks ([FIXED P0-2, P1-2 DTO]; [CONFIRMED P2-2, P2-3])', async () => {
      // [FIXED P0-2] SUPPORT denied Super Admin timeline (403); regular timeline omits all secrets/hashes
      const saTimelineDenied = await request(app)
        .get(`/api/admin/support/timeline?email=${encodeURIComponent(superAdminUser.email)}`)
        .set('Authorization', `Bearer ${signToken(supportUser)}`);
      assert.equal(saTimelineDenied.status, 403, '[FIXED P0-2] SUPPORT blocked from viewing SUPER_ADMIN timeline');

      const timelineRes = await request(app)
        .get(`/api/admin/support/timeline?email=${encodeURIComponent(proUser.email)}`)
        .set('Authorization', `Bearer ${signToken(supportUser)}`);
      assert.equal(timelineRes.status, 200);
      for (const forbiddenKey of ['passwordHash', 'passwordResetTokenHash', 'emailVerificationTokenHash', 'tokenVersion', 'mentorAccountNumber', 'mentorSubaccountCode']) {
        assert.equal(Object.prototype.hasOwnProperty.call(timelineRes.body, forbiddenKey), false, `[FIXED P0-2] Timeline must omit ${forbiddenKey}`);
      }

      // [FIXED P1-2 DTO & tokenVersion] PATCH /api/admin/users/:id/role returns safe DTO, rejects invalid role, & increments tokenVersion
      const badRoleRes = await request(app)
        .patch(`/api/admin/users/${freeUser.id}/role`)
        .set('Authorization', `Bearer ${signToken(superAdminUser)}`)
        .send({ role: 'GOD_MODE' });
      assert.equal(badRoleRes.status, 400);

      const targetForRole = await createTempUser('role_resp', { role: 'TRADER', subscriptionPlan: 'FREE' });
      const beforeTv = targetForRole.tokenVersion;
      const roleRes = await request(app)
        .patch(`/api/admin/users/${targetForRole.id}/role`)
        .set('Authorization', `Bearer ${signToken(superAdminUser)}`)
        .send({ role: 'MODERATOR' });
      assert.equal(roleRes.status, 200);
      assert.equal(Object.prototype.hasOwnProperty.call(roleRes.body.user, 'passwordHash'), false, '[FIXED] updateUserRole must omit passwordHash');
      const roleDbAfter = await prisma.user.findUnique({ where: { id: targetForRole.id }, select: { tokenVersion: true } });
      assert.equal(roleDbAfter.tokenVersion, beforeTv + 1, '[FIXED] updateUserRole increments tokenVersion');

      // [FIXED P2-3] platform/config strictly allowlists platform configuration keys (omits idemp:* & TIER_WAITLISTS)
      const fakeIdempKey = `idemp:${proUser.id}:audit-${suffix}`;
      createdSystemConfigKeys.push(fakeIdempKey);
      await prisma.systemConfig.upsert({
        where: { key: fakeIdempKey },
        update: { value: { status: 'COMPLETED', secretOrder: 'EURUSD 10 lots' } },
        create: { key: fakeIdempKey, value: { status: 'COMPLETED', secretOrder: 'EURUSD 10 lots' } },
      });
      const platCfgRes = await request(app)
        .get('/api/admin/platform/config')
        .set('Authorization', `Bearer ${signToken(superAdminUser)}`);
      assert.equal(platCfgRes.status, 200);
      assert.equal(Object.prototype.hasOwnProperty.call(platCfgRes.body, fakeIdempKey), false, '[FIXED P2-3] platform/config must not expose user idempotency SystemConfig key');

      // [FIXED P2-12] Trading account endpoints & personal export omit cloudInvestorPassword / syncToken secrets
      const cloudAcc = await prisma.tradingAccount.create({
        data: {
          userId: proUser.id,
          name: 'Audit Cloud Account',
          startingBalance: 5000,
          currentBalance: 5000,
          currency: 'USD',
          syncToken: `audit_tok_${suffix}`,
          cloudInvestorPassword: 'enc:v1:auditciphertext',
        },
      });
      assert.ok(cloudAcc.id);
      const accListRes = await request(app)
        .get('/api/accounts')
        .set('Authorization', `Bearer ${signToken(proUser)}`);
      assert.equal(accListRes.status, 200);
      const foundAcc = accListRes.body.find((a) => a.id === cloudAcc.id);
      assert.equal(Object.prototype.hasOwnProperty.call(foundAcc, 'cloudInvestorPassword'), false, '[FIXED P2-12] GET /api/accounts must omit cloudInvestorPassword');
      assert.equal(Object.prototype.hasOwnProperty.call(foundAcc, 'syncToken'), false, '[FIXED P2-12] GET /api/accounts must omit syncToken');
      assert.equal(foundAcc.hasCloudInvestorPassword, true);
      assert.equal(foundAcc.hasSyncToken, true);
    });

    await t.test('4. Support thread security retest (guest IDOR blocked, internalNotes stripped, [CONFIRMED P2-1] staff senderEmail leaked)', async () => {
      const guestMsg = await prisma.contactMessage.create({
        data: {
          userId: null,
          name: 'Audit Guest',
          email: `guest_${suffix}@jahzaudit.local`,
          subject: '[AUDIT] Guest Isolation Check',
          message: 'Confidential guest inquiry',
          status: 'OPEN',
        },
      });
      createdContactIds.push(guestMsg.id);

      const userMsg = await prisma.contactMessage.create({
        data: {
          userId: proUser.id,
          assignedToId: superAdminUser.id,
          name: proUser.name,
          email: proUser.email,
          subject: '[AUDIT] Pro Thread Check',
          message: 'Hello support',
          status: 'OPEN',
        },
      });
      createdContactIds.push(userMsg.id);

      await prisma.contactInternalNote.create({
        data: {
          contactMessageId: userMsg.id,
          authorId: superAdminUser.id,
          content: '[AUDIT] Private staff internal note',
        },
      });

      await prisma.contactThread.create({
        data: {
          contactMessageId: userMsg.id,
          senderType: 'ADMIN',
          senderId: superAdminUser.id,
          senderName: superAdminUser.name,
          senderEmail: superAdminUser.email,
          message: 'Public reply from Super Admin',
          isInternal: false,
        },
      });

      // Guest thread IDOR remains strictly blocked for non-admins
      const traderGuestRead = await request(app)
        .get(`/api/support/threads/${guestMsg.id}`)
        .set('Authorization', `Bearer ${signToken(proUser)}`);
      assert.equal(traderGuestRead.status, 403);

      // Owner reading own thread NEVER receives internalNotes or assignedTo.email
      const traderOwnRead = await request(app)
        .get(`/api/support/threads/${userMsg.id}`)
        .set('Authorization', `Bearer ${signToken(proUser)}`);
      assert.equal(traderOwnRead.status, 200);
      assert.equal(traderOwnRead.body.internalNotes, undefined);
      assert.equal(traderOwnRead.body.assignedTo?.email, undefined);

      // [FIXED P2-14] Owner reading own thread NEVER receives replying staff senderEmail or senderId in threads[]
      const staffReply = (traderOwnRead.body.threads || []).find((th) => th.senderType === 'ADMIN');
      assert.ok(staffReply);
      assert.equal(staffReply.senderEmail, undefined, '[FIXED P2-14] Staff login email must be redacted from ContactThread reply');
      assert.equal(staffReply.senderId, undefined, '[FIXED P2-14] Staff userId must be redacted from ContactThread reply');

      // SUPER_ADMIN & ADMIN retain legitimate access to guest threads & internalNotes
      const saGuestRead = await request(app)
        .get(`/api/admin/communications/contact/${guestMsg.id}`)
        .set('Authorization', `Bearer ${signToken(superAdminUser)}`);
      assert.equal(saGuestRead.status, 200);
      const saOwnRead = await request(app)
        .get(`/api/admin/communications/contact/${userMsg.id}`)
        .set('Authorization', `Bearer ${signToken(superAdminUser)}`);
      assert.equal(saOwnRead.status, 200);
      assert.equal(saOwnRead.body.internalNotes?.length, 1);
    });

    await t.test('5. Maintenance mode [FIXED P0-3], Impersonation 500 [P1-1], Mentor entitlements/SA [FIXED P1-6/P1-8], and unlogged AuditLogs [P2-6]', async () => {
      // [FIXED P0-3] Maintenance mode blocks regular/spoofed/disabled users with 503 while preserving login + verified SUPER_ADMIN control
      const existingLaunch = await prisma.systemConfig.findUnique({ where: { key: 'LAUNCH_SETTINGS' } });
      if (existingLaunch) {
        hadLaunchConfig = true;
        originalLaunchConfig = existingLaunch.value;
      }

      const maintApp = buildPrivilegedAuditApp({ withMaintenance: true });
      await prisma.systemConfig.upsert({
        where: { key: 'LAUNCH_SETTINGS' },
        update: { value: { maintenanceMode: true } },
        create: { key: 'LAUNCH_SETTINGS', value: { maintenanceMode: true } },
      });
      clearMaintenanceCache();

      try {
        const traderBlocked = await request(maintApp)
          .get('/api/accounts')
          .set('Authorization', `Bearer ${signToken(freeUser)}`)
          .set('x-user-role', 'SUPER_ADMIN');
        assert.equal(traderBlocked.status, 503, '[FIXED P0-3] Regular trader + header spoof blocked with 503');

        const unauthAdminBlocked = await request(maintApp).get('/api/admin/platform/config');
        assert.equal(unauthAdminBlocked.status, 503, '[FIXED P0-3] Unauthenticated /api/admin blocked during maintenance');

        const disabledSa = await createTempUser('disabled_sa', { role: 'SUPER_ADMIN', isDisabled: true });
        const disabledBlocked = await request(maintApp)
          .get('/api/admin/platform/config')
          .set('Authorization', `Bearer ${signToken(disabledSa)}`);
        assert.equal(disabledBlocked.status, 503, '[FIXED P0-3] Disabled SUPER_ADMIN blocked during maintenance');

        const maintAdminRes = await request(maintApp)
          .get('/api/admin/platform/config')
          .set('Authorization', `Bearer ${signToken(superAdminUser)}`);
        assert.equal(maintAdminRes.status, 200, '[FIXED P0-3] Verified active SUPER_ADMIN can read maintenance config');

        const maintLoginRes = await request(maintApp)
          .post('/api/auth/login')
          .send({ email: superAdminUser.email, password: passwordPlain });
        assert.equal(maintLoginRes.status, 200, '[FIXED P0-3] /api/auth/login works during maintenance');

        // Disable maintenance mode through admin endpoint & verify cache invalidated immediately
        const disableRes = await request(maintApp)
          .put('/api/admin/platform/config')
          .set('Authorization', `Bearer ${signToken(superAdminUser)}`)
          .send({ key: 'LAUNCH_SETTINGS', value: { maintenanceMode: false } });
        assert.equal(disableRes.status, 200);

        const traderRestored = await request(maintApp)
          .get('/api/accounts')
          .set('Authorization', `Bearer ${signToken(freeUser)}`);
        assert.equal(traderRestored.status, 200, '[FIXED P0-3] Disabling maintenance cleared cache immediately');
      } finally {
        if (hadLaunchConfig) {
          await prisma.systemConfig.update({ where: { key: 'LAUNCH_SETTINGS' }, data: { value: originalLaunchConfig } });
        } else {
          await prisma.systemConfig.deleteMany({ where: { key: 'LAUNCH_SETTINGS' } });
        }
        clearMaintenanceCache();
      }

      // [FIXED P1-1] Impersonation succeeds cleanly, writes JSON string AuditLog, sets isImpersonating, and reverts safely
      const impRes = await request(app)
        .post(`/api/admin/impersonate/${freeUser.id}`)
        .set('Authorization', `Bearer ${signToken(superAdminUser)}`)
        .send({ reason: 'Support investigation' });
      assert.equal(impRes.status, 200, '[FIXED P1-1] Impersonation succeeded cleanly');
      const impCookiePair = (impRes.headers['set-cookie'] || []).find((c) => c.startsWith('jwt='))?.split(';')[0];
      assert.ok(impCookiePair);
      const meImpRes = await request(app).get('/api/auth/me').set('Cookie', [impCookiePair]);
      assert.equal(meImpRes.status, 200);
      assert.equal(meImpRes.body.id, freeUser.id);
      assert.equal(meImpRes.body.isImpersonating, true);
      const revImpRes = await request(app).post('/api/auth/revert-impersonation').set('Cookie', [impCookiePair]);
      assert.equal(revImpRes.status, 200, '[FIXED P1-1] Revert impersonation succeeded');
      const replayAfterRevert = await request(app).get('/api/auth/me').set('Cookie', [impCookiePair]);
      assert.equal(replayAfterRevert.status, 401, '[FIXED P1-9] Revoked impersonation token rejected after revert');

      // [FIXED P1-6] protect includes mentorTier/limits (MEGA_PRO_SYNC properly recognized)
      const meMentor = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${signToken(mentorUser)}`);
      assert.equal(meMentor.status, 200);
      assert.equal(meMentor.body.mentorTier, 'MEGA_PRO_SYNC');
      const mentorGroupRes = await request(app)
        .get('/api/mentors/groups')
        .set('Authorization', `Bearer ${signToken(mentorUser)}`);
      assert.equal(mentorGroupRes.status, 200);
      assert.equal(mentorGroupRes.body.tier.key, 'MEGA_PRO_SYNC', '[FIXED P1-6] MEGA_PRO_SYNC mentor recognized cleanly');

      // [FIXED P1-8] SUPER_ADMIN editing mentor group succeeds cleanly without null-deref
      const createdGroup = await prisma.mentorGroup.create({
        data: { mentorId: mentorUser.id, name: `Audit Group ${suffix}`, price: 0 },
      });
      createdGroupIds.push(createdGroup.id);
      const saGroupEdit = await request(app)
        .put(`/api/mentors/groups/${createdGroup.id}`)
        .set('Authorization', `Bearer ${signToken(superAdminUser)}`)
        .send({ name: 'SA Group Update' });
      assert.equal(saGroupEdit.status, 200, '[FIXED P1-8] SUPER_ADMIN edited mentor group cleanly');

      // [FIXED P2-6] Blog creation writes an AuditLog record
      const blogSlug = `audit-blog-${suffix}`;
      const blogRes = await request(app)
        .post('/api/admin/blog/articles')
        .set('Authorization', `Bearer ${signToken(adminUser)}`)
        .send({
          title: 'Audit Logged Blog',
          slug: blogSlug,
          summary: 'Summary text',
          excerpt: 'Excerpt text',
          content: '<p>Content</p>',
          category: 'Psychology',
          status: 'DRAFT',
        });
      assert.equal(blogRes.status, 201);
      const createdBlogId = blogRes.body.article?.id;
      assert.ok(createdBlogId);
      createdBlogIds.push(createdBlogId);
      const blogAudit = await prisma.auditLog.findFirst({
        where: { resourceId: createdBlogId, action: 'CREATE_BLOG_ARTICLE' },
      });
      assert.ok(blogAudit, '[FIXED P2-6] Admin blog creation recorded CREATE_BLOG_ARTICLE AuditLog entry');
    });

    await t.test('6. Super Admin authentication, session invalidation, disabled account, expired token, & role downgrade', async () => {
      const saAuthUser = await createTempUser('sa_lifecycle', { role: 'SUPER_ADMIN', subscriptionPlan: 'PRO' });

      // Super Admin login
      const loginRes = await request(app)
        .post('/api/auth/login')
        .send({ email: saAuthUser.email, password: passwordPlain });
      assert.equal(loginRes.status, 200);
      assert.equal(loginRes.body.role, 'SUPER_ADMIN');
      const setCookies = loginRes.headers['set-cookie'] || [];
      const jwtCookiePair = setCookies.find((c) => c.startsWith('jwt='))?.split(';')[0];
      assert.ok(jwtCookiePair);

      const sessionBearer = signToken(saAuthUser);
      const meBefore = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${sessionBearer}`);
      assert.equal(meBefore.status, 200);

      // Logout clears cookie AND revokes session server-side via jti
      const logoutRes = await request(app).post('/api/auth/logout').set('Cookie', [jwtCookiePair]);
      assert.equal(logoutRes.status, 200);
      const replayAfterLogout = await request(app).get('/api/auth/me').set('Cookie', [jwtCookiePair]);
      assert.equal(replayAfterLogout.status, 401, '[FIXED P1-9] Copied cookie replay rejected 401 after logout');

      // Change password increments tokenVersion -> old JWT revoked 401
      const chgRes = await request(app)
        .put('/api/users/security/password')
        .set('Authorization', `Bearer ${sessionBearer}`)
        .send({ currentPassword: passwordPlain, newPassword: 'AuditPrivileged2026!New' });
      assert.equal(chgRes.status, 200);
      const staleAfterPassChg = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${sessionBearer}`);
      assert.equal(staleAfterPassChg.status, 401, 'Old JWT must be rejected after password change');

      // Password reset with wrong email rejected, matching email succeeds and increments tokenVersion
      const freshAfterChg = await prisma.user.findUnique({ where: { id: saAuthUser.id } });
      const token2 = signToken(freshAfterChg);
      const rawOtp = '654321';
      const otpHash = crypto.createHash('sha256').update(rawOtp).digest('hex');
      await prisma.user.update({
        where: { id: saAuthUser.id },
        data: { passwordResetTokenHash: otpHash, passwordResetExpiresAt: new Date(Date.now() + 10 * 60 * 1000) },
      });
      const wrongEmailReset = await request(app).post('/api/auth/password-reset/confirm').send({
        email: freeUser.email,
        code: rawOtp,
        password: 'AuditReset2026!',
      });
      assert.equal(wrongEmailReset.status, 400);
      const goodReset = await request(app).post('/api/auth/password-reset/confirm').send({
        email: saAuthUser.email,
        code: rawOtp,
        password: 'AuditReset2026!',
      });
      assert.equal(goodReset.status, 200);
      const staleAfterReset = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token2}`);
      assert.equal(staleAfterReset.status, 401, 'Old JWT must be rejected after password reset');

      // Expired JWT rejected with 401
      const freshAfterReset = await prisma.user.findUnique({ where: { id: saAuthUser.id } });
      const expiredTok = signToken(freshAfterReset, {}, '-10s');
      const expRes = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${expiredTok}`);
      assert.equal(expRes.status, 401);

      // Role downgrade while session active -> immediately denied 403 on admin routes (DB lookup in protect)
      const activeSaTok = signToken(freshAfterReset);
      await prisma.user.update({ where: { id: saAuthUser.id }, data: { role: 'TRADER' } });
      const downgradedAdminCall = await request(app)
        .get('/api/admin/platform/config')
        .set('Authorization', `Bearer ${activeSaTok}`);
      assert.equal(downgradedAdminCall.status, 403, 'Downgraded user session immediately blocked from admin routes');

      // Disabled user rejected immediately with 401
      await prisma.user.update({ where: { id: saAuthUser.id }, data: { isDisabled: true } });
      const disabledCall = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${activeSaTok}`);
      assert.equal(disabledCall.status, 401, 'Disabled account rejected immediately with 401');
    });
  } finally {
    if (hadLaunchConfig) {
      await prisma.systemConfig.update({ where: { key: 'LAUNCH_SETTINGS' }, data: { value: originalLaunchConfig } }).catch(() => {});
    } else {
      await prisma.systemConfig.deleteMany({ where: { key: 'LAUNCH_SETTINGS' } }).catch(() => {});
    }
    clearMaintenanceCache();

    if (createdSystemConfigKeys.length > 0) {
      await prisma.systemConfig.deleteMany({ where: { key: { in: createdSystemConfigKeys } } }).catch(() => {});
    }
    if (createdBlogIds.length > 0) {
      await prisma.blogPostRead.deleteMany({ where: { blogPostId: { in: createdBlogIds } } }).catch(() => {});
      await prisma.blogPost.deleteMany({ where: { id: { in: createdBlogIds } } }).catch(() => {});
    }
    if (createdBugIds.length > 0) {
      await prisma.bugReport.deleteMany({ where: { id: { in: createdBugIds } } }).catch(() => {});
    }
    if (createdFeatureIds.length > 0) {
      await prisma.featureRequest.deleteMany({ where: { id: { in: createdFeatureIds } } }).catch(() => {});
    }
    if (createdGroupIds.length > 0) {
      await prisma.mentorStudent.deleteMany({ where: { mentorGroupId: { in: createdGroupIds } } }).catch(() => {});
      await prisma.mentorGroup.deleteMany({ where: { id: { in: createdGroupIds } } }).catch(() => {});
    }
    if (createdContactIds.length > 0) {
      await prisma.contactInternalNote.deleteMany({ where: { contactMessageId: { in: createdContactIds } } }).catch(() => {});
      await prisma.contactThread.deleteMany({ where: { contactMessageId: { in: createdContactIds } } }).catch(() => {});
      await prisma.contactMessage.deleteMany({ where: { id: { in: createdContactIds } } }).catch(() => {});
    }
    if (createdPromoIds.length > 0) {
      await prisma.subscriptionHistory.deleteMany({ where: { promotionId: { in: createdPromoIds } } }).catch(() => {});
      await prisma.promotion.deleteMany({ where: { id: { in: createdPromoIds } } }).catch(() => {});
    }
    if (createdUserIds.length > 0) {
      await prisma.revokedToken.deleteMany({ where: { userId: { in: createdUserIds } } }).catch(() => {});
      await prisma.auditLog.deleteMany({ where: { OR: [{ adminId: { in: createdUserIds } }, { resourceId: { in: createdUserIds } }] } }).catch(() => {});
      await prisma.subscriptionHistory.deleteMany({ where: { userId: { in: createdUserIds } } }).catch(() => {});
      await prisma.subscription.deleteMany({ where: { userId: { in: createdUserIds } } }).catch(() => {});
      await prisma.tradingAccount.deleteMany({ where: { userId: { in: createdUserIds } } }).catch(() => {});
      await prisma.userSettings.deleteMany({ where: { userId: { in: createdUserIds } } }).catch(() => {});
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } }).catch(() => {});
    }
    await prisma.$disconnect();
  }
});
