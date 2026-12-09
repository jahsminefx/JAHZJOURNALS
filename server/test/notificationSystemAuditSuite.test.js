const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const express = require('express');
const cookieParser = require('cookie-parser');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');

// Safety barrier: always bind this test suite to isolated local test DB & mock transports before loading prisma
(() => {
  const raw = process.env.DATABASE_URL;
  if (raw) {
    const u = new URL(raw);
    if (u.hostname !== 'localhost' && u.hostname !== '127.0.0.1') {
      throw new Error(`Refusing non-local database host in test suite: ${u.hostname}`);
    }
    u.pathname = '/jahzjournals_test';
    process.env.DATABASE_URL = u.toString();
  }
  process.env.NODE_ENV = 'test';
  process.env.EMAIL_PROVIDER = 'mock';
  process.env.NOTIFICATION_PUSH_DRY_RUN = 'false';
})();

const prisma = require('../src/config/prisma');
const userNotificationRoutes = require('../src/routes/userNotificationRoutes');
const pushNotificationRoutes = require('../src/routes/pushNotificationRoutes');
const adminRoutes = require('../src/routes/adminRoutes');
const miscRoutes = require('../src/routes/miscRoutes');

const {
  setPushTransport,
  resetPushTransport,
  sanitizePushPayload,
  sanitizeActionUrl,
} = require('../src/services/pushNotificationService');
const {
  NOTIFICATION_CATEGORIES,
  getOrCreateNotificationPreference,
  isWithinQuietHours,
  getUserLocalClock,
} = require('../src/services/notificationPreferenceService');
const { dispatchToUser, dispatchBroadcast } = require('../src/services/notificationOrchestratorService');
const { dispatchPromotionNotifications } = require('../src/services/promotionService');
const {
  sendNewBlogPostNotification,
  dispatchUnreadBlogPostReminders,
  markBlogPostRead,
} = require('../src/services/blogNotificationService');
const emailCampaignService = require('../src/services/communications/emailCampaignService');
const {
  dispatchAlertToUser,
  dispatchEventActualReleasedAlert,
  dispatchCalendarRevisionOrDelayNotice,
} = require('../src/services/economicAlertService');
const {
  evaluateAndNotifyPropFirmRisk,
  notifyPropFirmRuleViolation,
  notifyPropFirmPhaseMilestone,
  notifyPropFirmPayoutEvent,
} = require('../src/services/propFirmNotificationService');
const {
  notifyAiTradeCaptureCompleted,
  notifyAiTradeCaptureFailed,
  notifyAiTradeReviewCompleted,
  notifyAiWeeklyCoachCompleted,
  notifyAiVisionAnalysisCompleted,
  notifyAiEdgeFinderCompleted,
  notifyAiEdgeFinderNeedsTrades,
  notifyAiDailyReviewCompleted,
} = require('../src/services/aiNotificationService');
const {
  notifyManualTransactionRecorded,
  notifyBrokerCashflowImport,
  notifyAccountSyncIssue,
} = require('../src/services/accountNotificationService');
const {
  notifySecurityNewLogin,
  notifyPasswordChanged,
  notifyBillingPaymentStatus,
  notifyServiceStatusAlert,
} = require('../src/services/securityBillingNotificationService');
const {
  sendDailyJournalReminderForUser,
  sendWeeklyReviewReminderForUser,
} = require('../src/services/reviewReminderNotificationService');

const buildTestApp = () => {
  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use(cookieParser());
  app.use('/api/notifications', userNotificationRoutes);
  app.use('/api/push-notifications', pushNotificationRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api', miscRoutes);
  app.use((err, req, res, _next) => {
    res.status(err.statusCode || 500).json({ message: err.message || 'Server error' });
  });
  return app;
};

const signJwt = (user) => {
  const secret = process.env.JWT_SECRET || 'dev_test_secret_not_prod';
  if (!process.env.JWT_SECRET) process.env.JWT_SECRET = secret;
  return jwt.sign(
    { userId: user.id, tokenVersion: user.tokenVersion || 0 },
    secret,
    { expiresIn: '2h' }
  );
};

test('Notification System Complete Security, Persistence, Preferences & Multi-Channel Audit Suite', async (t) => {
  const app = buildTestApp();
  const suffix = `${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;

  const createdUserIds = [];
  const createdNotificationIds = [];
  const createdAnnouncementIds = [];
  const createdAccountIds = [];
  const createdPromoIds = [];
  const createdBlogIds = [];
  const createdCampaignIds = [];
  const sentPushCalls = [];

  const installMockTransport = (handler = null) => {
    setPushTransport(async (sub, data) => {
      const parsed = JSON.parse(data);
      sentPushCalls.push({ endpoint: sub.endpoint, payload: parsed });
      if (typeof handler === 'function') {
        await handler(sub, parsed);
      }
      return { statusCode: 201 };
    });
  };

  const makeTempUser = async (tag, overrides = {}) => {
    const passwordHash = await bcrypt.hash('NotifAuditPass!123', 10);
    const user = await prisma.user.create({
      data: {
        email: `${tag}_${suffix}@jahznotiftest.local`,
        name: `Test ${tag}`,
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

  let userA;
  let userB;
  let supportUser;
  let adminUser;
  let superAdmin;
  let tokenA;
  let tokenB;
  let tokenSupport;
  let tokenAdmin;
  let tokenSuperAdmin;

  await test.before(async () => {
    installMockTransport();
    userA = await makeTempUser('tradera');
    userB = await makeTempUser('traderb');
    supportUser = await makeTempUser('support', { role: 'SUPPORT' });
    adminUser = await makeTempUser('admin', { role: 'ADMIN' });
    superAdmin = await makeTempUser('superadmin', { role: 'SUPER_ADMIN' });

    tokenA = signJwt(userA);
    tokenB = signJwt(userB);
    tokenSupport = signJwt(supportUser);
    tokenAdmin = signJwt(adminUser);
    tokenSuperAdmin = signJwt(superAdmin);
  });

  await test.after(async () => {
    resetPushTransport();
    if (createdCampaignIds.length) {
      await prisma.emailCampaign.deleteMany({ where: { id: { in: createdCampaignIds } } }).catch(() => {});
    }
    if (createdPromoIds.length) {
      await prisma.promotion.deleteMany({ where: { id: { in: createdPromoIds } } }).catch(() => {});
    }
    if (createdBlogIds.length) {
      await prisma.blogPost.deleteMany({ where: { id: { in: createdBlogIds } } }).catch(() => {});
    }
    if (createdAnnouncementIds.length) {
      await prisma.announcement.deleteMany({ where: { id: { in: createdAnnouncementIds } } }).catch(() => {});
    }
    if (createdNotificationIds.length) {
      await prisma.notification.deleteMany({ where: { id: { in: createdNotificationIds } } }).catch(() => {});
    }
    if (createdAccountIds.length) {
      await prisma.tradingAccount.deleteMany({ where: { id: { in: createdAccountIds } } }).catch(() => {});
    }
    if (createdUserIds.length) {
      await prisma.auditLog.deleteMany({ where: { adminId: { in: createdUserIds } } }).catch(() => {});
      await prisma.notification.deleteMany({ where: { senderId: { in: createdUserIds } } }).catch(() => {});
      await prisma.notification.deleteMany({ where: { targetUsers: { hasSome: createdUserIds } } }).catch(() => {});
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } }).catch(() => {});
    }
    await prisma.$disconnect();
  });

  await t.test('1. Push subscription creation, update, and authorized unsubscribe (by ID and endpoint)', async () => {
    const endpointA = `https://push.test.local/devA/${suffix}`;
    const sub1Res = await request(app)
      .post('/api/push-notifications/subscribe')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('User-Agent', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/124.0.0.0')
      .send({
        subscription: {
          endpoint: endpointA,
          keys: { p256dh: 'key_p256_1', auth: 'auth_1' },
        },
      });
    assert.equal(sub1Res.status, 201);
    const subId = sub1Res.body.subscription.id;
    assert.ok(subId);
    assert.match(sub1Res.body.subscription.deviceLabel, /Chrome on Windows/);

    // Re-subscribe updates existing endpoint cleanly
    const subUpdateRes = await request(app)
      .post('/api/push-notifications/subscribe')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        subscription: {
          endpoint: endpointA,
          keys: { p256dh: 'key_p256_2', auth: 'auth_2' },
        },
      });
    assert.equal(subUpdateRes.status, 201);
    assert.equal(subUpdateRes.body.subscription.id, subId);

    const statusRes = await request(app)
      .get('/api/push-notifications/status')
      .set('Authorization', `Bearer ${tokenA}`);
    assert.equal(statusRes.status, 200);
    assert.equal(statusRes.body.count, 1);

    // Authorized delete by subscription ID
    const delById = await request(app)
      .delete(`/api/push-notifications/subscriptions/${subId}`)
      .set('Authorization', `Bearer ${tokenA}`);
    assert.equal(delById.status, 200);
    assert.equal(delById.body.removed, 1);

    // Re-create & authorized unsubscribe by endpoint
    await request(app)
      .post('/api/push-notifications/subscribe')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        subscription: {
          endpoint: endpointA,
          keys: { p256dh: 'key_p256_3', auth: 'auth_3' },
        },
      });
    const unsubEp = await request(app)
      .post('/api/push-notifications/unsubscribe')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ endpoint: endpointA });
    assert.equal(unsubEp.status, 200);
    assert.equal(unsubEp.body.removed, 1);
  });

  await t.test('2. Cross-user unsubscribe attempts (endpoint, subscriptionId, spoofed userId) are rejected cleanly', async () => {
    const endpointA = `https://push.test.local/idor/${suffix}`;
    const createRes = await request(app)
      .post('/api/push-notifications/subscribe')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        subscription: {
          endpoint: endpointA,
          keys: { p256dh: 'idor_p256', auth: 'idor_auth' },
        },
      });
    assert.equal(createRes.status, 201);
    const subAId = createRes.body.subscription.id;

    // Cross-user endpoint attempt -> 404
    const crossEp = await request(app)
      .post('/api/push-notifications/unsubscribe')
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ endpoint: endpointA });
    assert.equal(crossEp.status, 404);

    // Cross-user subscriptionId in POST body -> 404
    const crossIdBody = await request(app)
      .post('/api/push-notifications/unsubscribe')
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ subscriptionId: subAId });
    assert.equal(crossIdBody.status, 404);

    // Spoofed userId in POST body -> 403
    const crossSpoofUserId = await request(app)
      .post('/api/push-notifications/unsubscribe')
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ userId: userA.id, endpoint: endpointA });
    assert.equal(crossSpoofUserId.status, 403);

    // Cross-user DELETE /subscriptions/:id -> 404
    const crossDelId = await request(app)
      .delete(`/api/push-notifications/subscriptions/${subAId}`)
      .set('Authorization', `Bearer ${tokenB}`);
    assert.equal(crossDelId.status, 404);

    // Original subscription MUST still exist
    const stillExists = await prisma.pushSubscription.findUnique({ where: { id: subAId } });
    assert.ok(stillExists);
    assert.equal(stillExists.userId, userA.id);
  });

  await t.test('3. Read, unread, archive, unarchive & dismiss persist across reloads and re-login', async () => {
    const baseRes = await request(app)
      .get('/api/notifications/unread-count')
      .set('Authorization', `Bearer ${tokenA}`);
    assert.equal(baseRes.status, 200);
    const baselineUnread = baseRes.body.unreadCount;

    const d = await dispatchToUser({
      userId: userA.id,
      type: 'SYSTEM',
      preferenceCategory: NOTIFICATION_CATEGORIES.SECURITY_BILLING_SUPPORT,
      category: 'INFO',
      title: `Persistence Check ${suffix}`,
      message: 'Check state transitions across sessions',
      channels: ['IN_APP'],
      idempotencyKey: `persist_${suffix}`,
    });
    createdNotificationIds.push(d.notification.id);
    const recId = d.recipient.id;

    // Mark Read -> check under fresh JWT re-login
    const readRes = await request(app)
      .put(`/api/notifications/${recId}/read`)
      .set('Authorization', `Bearer ${tokenA}`);
    assert.equal(readRes.status, 200);
    assert.equal(readRes.body.unreadCount, baselineUnread);

    const tokenARelogin = signJwt(userA);
    const listAfterRead = await request(app)
      .get('/api/notifications?status=READ')
      .set('Authorization', `Bearer ${tokenARelogin}`);
    assert.ok(listAfterRead.body.notifications.some((r) => r.id === recId && r.status === 'READ'));

    // Mark Unread -> persists
    const unreadRes = await request(app)
      .put(`/api/notifications/${recId}/unread`)
      .set('Authorization', `Bearer ${tokenARelogin}`);
    assert.equal(unreadRes.status, 200);
    assert.equal(unreadRes.body.unreadCount, baselineUnread + 1);

    // Archive -> excluded from Inbox, visible under ARCHIVED, unreadCount decrements
    const archRes = await request(app)
      .put(`/api/notifications/${recId}/archive`)
      .set('Authorization', `Bearer ${tokenARelogin}`);
    assert.equal(archRes.status, 200);
    assert.equal(archRes.body.unreadCount, baselineUnread);

    const inboxList = await request(app)
      .get('/api/notifications')
      .set('Authorization', `Bearer ${tokenARelogin}`);
    assert.equal(inboxList.body.notifications.some((r) => r.id === recId), false);

    const archList = await request(app)
      .get('/api/notifications?status=ARCHIVED')
      .set('Authorization', `Bearer ${tokenARelogin}`);
    assert.equal(archList.body.notifications.some((r) => r.id === recId), true);

    // Restore then Dismiss permanently
    await request(app)
      .put(`/api/notifications/${recId}/unarchive`)
      .set('Authorization', `Bearer ${tokenARelogin}`);
    const dismissRes = await request(app)
      .delete(`/api/notifications/${recId}`)
      .set('Authorization', `Bearer ${tokenARelogin}`);
    assert.equal(dismissRes.status, 200);

    const listFinal = await request(app)
      .get('/api/notifications?status=ANY')
      .set('Authorization', `Bearer ${signJwt(userA)}`);
    assert.equal(listFinal.body.notifications.some((r) => r.id === recId), false);
  });

  await t.test('4. Global notification and announcement dismissals preserve global definitions for other users', async () => {
    const globalNotif = await prisma.notification.create({
      data: {
        type: 'ANNOUNCEMENT',
        category: 'INFO',
        title: `Shared Global Notice ${suffix}`,
        message: 'Important shared info',
        isGlobal: true,
        status: 'SENT',
      },
    });
    createdNotificationIds.push(globalNotif.id);

    const globalAnn = await prisma.announcement.create({
      data: {
        title: `Shared Global Banner ${suffix}`,
        content: 'Shared banner content',
        targetAudiences: ['ALL'],
        displayLocations: ['DASHBOARD'],
        status: 'PUBLISHED',
      },
    });
    createdAnnouncementIds.push(globalAnn.id);

    // User A loads and dismisses BOTH
    await request(app)
      .get('/api/notifications')
      .set('Authorization', `Bearer ${tokenA}`);
    const dismissNotifA = await request(app)
      .delete(`/api/notifications/${globalNotif.id}`)
      .set('Authorization', `Bearer ${tokenA}`);
    assert.equal(dismissNotifA.status, 200);

    const dismissAnnA = await request(app)
      .post(`/api/announcements/${globalAnn.id}/dismiss`)
      .set('Authorization', `Bearer ${tokenA}`);
    assert.equal(dismissAnnA.status, 200);

    // User A refresh still hides both
    const notifA2 = await request(app)
      .get('/api/notifications')
      .set('Authorization', `Bearer ${signJwt(userA)}`);
    assert.equal(notifA2.body.notifications.some((r) => r.notificationId === globalNotif.id), false);

    const annA2 = await request(app)
      .get('/api/announcements?location=DASHBOARD')
      .set('Authorization', `Bearer ${signJwt(userA)}`);
    assert.equal(annA2.body.announcements.some((a) => a.id === globalAnn.id), false);

    // Global source definitions STILL EXIST and User B still receives BOTH
    const sourceNotif = await prisma.notification.findUnique({ where: { id: globalNotif.id } });
    const sourceAnn = await prisma.announcement.findUnique({ where: { id: globalAnn.id } });
    assert.ok(sourceNotif);
    assert.ok(sourceAnn);

    const notifB = await request(app)
      .get('/api/notifications')
      .set('Authorization', `Bearer ${tokenB}`);
    assert.equal(notifB.body.notifications.some((r) => r.notificationId === globalNotif.id), true);

    const annB = await request(app)
      .get('/api/announcements?location=DASHBOARD')
      .set('Authorization', `Bearer ${tokenB}`);
    assert.equal(annB.body.announcements.some((a) => a.id === globalAnn.id), true);
  });

  await t.test('5. Role restrictions & AuditLogs for broadcasts, reminders, and edit/retry/cancel/delete actions', async () => {
    // SUPPORT blocked from communications notifications & triggers
    const supGet = await request(app)
      .get('/api/admin/communications/notifications')
      .set('Authorization', `Bearer ${tokenSupport}`);
    assert.equal(supGet.status, 403);

    const supSend = await request(app)
      .post('/api/admin/communications/notifications')
      .set('Authorization', `Bearer ${tokenSupport}`)
      .send({ title: 'No', message: 'Denied', userIds: [userA.id] });
    assert.equal(supSend.status, 403);

    // ADMIN blocked from global broadcasts, SYSTEM_ALERT, role broadcasts, daily reminders & blog reminders
    const adminGlobal = await request(app)
      .post('/api/admin/communications/notifications')
      .set('Authorization', `Bearer ${tokenAdmin}`)
      .send({ title: 'All', message: 'Forbidden', isGlobal: true });
    assert.equal(adminGlobal.status, 403);

    const adminSysAlert = await request(app)
      .post('/api/admin/communications/notifications')
      .set('Authorization', `Bearer ${tokenAdmin}`)
      .send({ title: 'Alert', message: 'Forbidden', category: 'SYSTEM_ALERT', userIds: [userA.id] });
    assert.equal(adminSysAlert.status, 403);

    const adminRoleCast = await request(app)
      .post('/api/admin/communications/notifications')
      .set('Authorization', `Bearer ${tokenAdmin}`)
      .send({ title: 'Role', message: 'Forbidden', targetRoles: ['TRADER'] });
    assert.equal(adminRoleCast.status, 403);

    const adminDaily = await request(app)
      .post('/api/push-notifications/trigger-daily-reminders')
      .set('Authorization', `Bearer ${tokenAdmin}`);
    assert.equal(adminDaily.status, 403);

    const adminBlogRemind = await request(app)
      .post('/api/admin/blog/remind-unread')
      .set('Authorization', `Bearer ${tokenAdmin}`);
    assert.equal(adminBlogRemind.status, 403);

    // ADMIN allowed scoped single-user send + AuditLog
    const adminScoped = await request(app)
      .post('/api/admin/communications/notifications')
      .set('Authorization', `Bearer ${tokenAdmin}`)
      .send({ title: 'Scoped Notice', message: 'Hello trader A', userIds: [userA.id], category: 'INFO' });
    assert.equal(adminScoped.status, 201);
    const scopedId = adminScoped.body.notification.id;
    createdNotificationIds.push(scopedId);

    // ADMIN cannot delete or cancel notification definition
    const adminCancel = await request(app)
      .post(`/api/admin/communications/notifications/${scopedId}/cancel`)
      .set('Authorization', `Bearer ${tokenAdmin}`);
    assert.equal(adminCancel.status, 403);

    // SUPER_ADMIN can send global/role, edit, retry, cancel & delete with AuditLogs
    const saSend = await request(app)
      .post('/api/admin/communications/notifications')
      .set('Authorization', `Bearer ${tokenSuperAdmin}`)
      .send({ title: `SA Broadcast ${suffix}`, message: 'Platform note', targetRoles: ['TRADER'], category: 'SYSTEM_ALERT' });
    assert.equal(saSend.status, 201);
    const saNotifId = saSend.body.notification.id;
    createdNotificationIds.push(saNotifId);

    const saEdit = await request(app)
      .put(`/api/admin/communications/notifications/${saNotifId}`)
      .set('Authorization', `Bearer ${tokenSuperAdmin}`)
      .send({ title: `SA Edited ${suffix}` });
    assert.equal(saEdit.status, 200);

    const saRetry = await request(app)
      .post(`/api/admin/communications/notifications/${saNotifId}/retry`)
      .set('Authorization', `Bearer ${tokenSuperAdmin}`);
    assert.equal(saRetry.status, 200);

    const saCancel = await request(app)
      .post(`/api/admin/communications/notifications/${saNotifId}/cancel`)
      .set('Authorization', `Bearer ${tokenSuperAdmin}`);
    assert.equal(saCancel.status, 200);

    const saDelete = await request(app)
      .delete(`/api/admin/communications/notifications/${saNotifId}`)
      .set('Authorization', `Bearer ${tokenSuperAdmin}`);
    assert.equal(saDelete.status, 200);

    const logs = await prisma.auditLog.findMany({
      where: { adminId: superAdmin.id, resourceId: saNotifId },
    });
    const actions = new Set(logs.map((l) => l.action));
    assert.ok(actions.has('SEND_ADMIN_NOTIFICATION'));
    assert.ok(actions.has('UPDATE_ADMIN_NOTIFICATION'));
    assert.ok(actions.has('RETRY_ADMIN_NOTIFICATION'));
    assert.ok(actions.has('CANCEL_ADMIN_NOTIFICATION'));
    assert.ok(actions.has('DELETE_ADMIN_NOTIFICATION'));
  });

  await t.test('6. Duplicate-send protection: concurrent idempotency race, cooldowns, and daily push caps', async () => {
    sentPushCalls.length = 0;
    const raceKey = `race_idem_${suffix}`;
    const results = await Promise.all(
      [1, 2, 3, 4, 5].map(() =>
        dispatchToUser({
          userId: userA.id,
          type: 'AI_TRADE_REVIEW_COMPLETED',
          preferenceCategory: NOTIFICATION_CATEGORIES.AI_ANALYSIS,
          category: 'SUCCESS',
          title: 'Concurrent Review Done',
          message: 'Only one record should be created.',
          channels: ['IN_APP', 'PUSH'],
          idempotencyKey: raceKey,
        })
      )
    );
    const createdOnes = results.filter((r) => !r.deduplicated);
    assert.equal(createdOnes.length, 1);
    if (createdOnes[0]?.notification?.id) createdNotificationIds.push(createdOnes[0].notification.id);
    assert.equal(sentPushCalls.length, 1, 'Only 1 push sent across 5 concurrent calls');

    // Cooldown window check
    const firstCooldown = await dispatchToUser({
      userId: userA.id,
      type: 'COOL_TEST',
      preferenceCategory: NOTIFICATION_CATEGORIES.ACCOUNT_TRANSACTIONS,
      title: 'Sync Issue 1',
      message: 'First notice',
      channels: ['IN_APP'],
      cooldownMinutes: 120,
      cooldownKey: `cool_${suffix}`,
    });
    createdNotificationIds.push(firstCooldown.notification.id);
    const secondCooldown = await dispatchToUser({
      userId: userA.id,
      type: 'COOL_TEST',
      preferenceCategory: NOTIFICATION_CATEGORIES.ACCOUNT_TRANSACTIONS,
      title: 'Sync Issue 2',
      message: 'Should be suppressed',
      channels: ['IN_APP'],
      cooldownMinutes: 120,
      cooldownKey: `cool_${suffix}`,
    });
    assert.equal(secondCooldown.skipped, true);
    assert.equal(secondCooldown.reason, 'COOLDOWN_ACTIVE');

    // Daily push cap check
    const setCapLow = await request(app)
      .put('/api/notifications/preferences')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ maxDailyPushCount: 1 });
    assert.equal(setCapLow.status, 200);
    sentPushCalls.length = 0;
    const capRes = await dispatchToUser({
      userId: userA.id,
      type: 'CAP_TEST',
      preferenceCategory: NOTIFICATION_CATEGORIES.AI_ANALYSIS,
      title: 'Over Cap',
      message: 'Push should skip cleanly when daily cap exceeded',
      channels: ['IN_APP', 'PUSH'],
      idempotencyKey: `cap_${suffix}`,
    });
    createdNotificationIds.push(capRes.notification.id);
    assert.equal(capRes.policy.allowPush, true);
    assert.equal(capRes.deliveredChannels.includes('IN_APP'), true);
    assert.equal(capRes.deliveredChannels.includes('PUSH'), false);

    // Restore generous push cap for subsequent tests
    const restoreCap = await request(app)
      .put('/api/notifications/preferences')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ maxDailyPushCount: 50 });
    assert.equal(restoreCap.status, 200);
  });

  await t.test('7. Quiet hours (overnight wrap-around + normal window) & IANA timezone calculations', async () => {
    // Normal daytime window 13:00-15:00 in America/New_York
    // 2026-06-15T18:00:00Z = 14:00 EDT in New York (EDT is UTC-4 in June)
    const insideNormal = isWithinQuietHours(new Date('2026-06-15T18:00:00Z'), {
      quietHoursEnabled: true,
      quietHoursStart: '13:00',
      quietHoursEnd: '15:00',
      timezone: 'America/New_York',
    });
    assert.equal(insideNormal.inQuietHours, true);

    const outsideNormal = isWithinQuietHours(new Date('2026-06-15T20:00:00Z'), {
      quietHoursEnabled: true,
      quietHoursStart: '13:00',
      quietHoursEnd: '15:00',
      timezone: 'America/New_York',
    });
    assert.equal(outsideNormal.inQuietHours, false);

    // Overnight wrap-around 22:00-07:00 in Asia/Tokyo (UTC+9)
    // 2026-06-15T14:30:00Z = 23:30 JST (inside)
    // 2026-06-15T20:30:00Z = 05:30 JST next morning (inside)
    // 2026-06-15T23:30:00Z = 08:30 JST next morning (outside)
    const lateNightTokyo = isWithinQuietHours(new Date('2026-06-15T14:30:00Z'), {
      quietHoursEnabled: true,
      quietHoursStart: '22:00',
      quietHoursEnd: '07:00',
      timezone: 'Asia/Tokyo',
    });
    assert.equal(lateNightTokyo.inQuietHours, true);

    const earlyMorningTokyo = isWithinQuietHours(new Date('2026-06-15T20:30:00Z'), {
      quietHoursEnabled: true,
      quietHoursStart: '22:00',
      quietHoursEnd: '07:00',
      timezone: 'Asia/Tokyo',
    });
    assert.equal(earlyMorningTokyo.inQuietHours, true);

    const morningAwakeTokyo = isWithinQuietHours(new Date('2026-06-15T23:30:00Z'), {
      quietHoursEnabled: true,
      quietHoursStart: '22:00',
      quietHoursEnd: '07:00',
      timezone: 'Asia/Tokyo',
    });
    assert.equal(morningAwakeTokyo.inQuietHours, false);

    // Suppresses push end-to-end when now is within quiet hours
    await request(app)
      .put('/api/notifications/preferences')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        timezone: 'Asia/Tokyo',
        quietHoursEnabled: true,
        quietHoursStart: '22:00',
        quietHoursEnd: '07:00',
      });

    sentPushCalls.length = 0;
    const quietDispatch = await dispatchToUser({
      userId: userA.id,
      type: 'QUIET_CHECK',
      preferenceCategory: NOTIFICATION_CATEGORIES.AI_ANALYSIS,
      title: 'Quiet Suppression Test',
      message: 'In-App saved, push muted during quiet hours',
      channels: ['IN_APP', 'PUSH'],
      idempotencyKey: `quiet_${suffix}`,
      now: new Date('2026-06-15T14:30:00Z'),
    });
    createdNotificationIds.push(quietDispatch.notification.id);
    assert.equal(quietDispatch.deliveredChannels.includes('IN_APP'), true);
    assert.equal(quietDispatch.deliveredChannels.includes('PUSH'), false);
    assert.equal(sentPushCalls.length, 0);

    // Reset quiet hours
    await request(app)
      .put('/api/notifications/preferences')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ quietHoursEnabled: false, timezone: 'UTC' });
  });

  await t.test('8. Preference opt-in/opt-out enforcement (strict marketing default OFF + per-category channels)', async () => {
    // userA never opted in to marketing
    const prefA = await getOrCreateNotificationPreference(userA.id);
    assert.equal(prefA.marketingUpdatesEnabled, false);
    assert.deepEqual(prefA.categoryPreferences.marketing_updates, {
      inApp: false,
      push: false,
      email: false,
    });

    // userB explicitly opts in via API
    const optInB = await request(app)
      .put('/api/notifications/preferences')
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ marketingUpdatesEnabled: true });
    assert.equal(optInB.status, 200);
    assert.equal(optInB.body.preferences.marketingUpdatesEnabled, true);

    // Create blog post, promotion, and campaign -> verify strictly opt-in userB gets it, userA does NOT
    const blog = await prisma.blogPost.create({
      data: {
        slug: `optin-blog-${suffix}`,
        title: `OptIn Blog ${suffix}`,
        summary: 'Summary',
        excerpt: 'Excerpt',
        content: '<p>Body</p>',
        category: 'Trading Psychology',
        status: 'PUBLISHED',
        publishedAt: new Date(),
      },
    });
    createdBlogIds.push(blog.id);
    const blogNotif = await sendNewBlogPostNotification(blog);
    createdNotificationIds.push(blogNotif.id);

    const recAForBlog = await prisma.notificationRecipient.findUnique({
      where: { notificationId_userId: { notificationId: blogNotif.id, userId: userA.id } },
    });
    const recBForBlog = await prisma.notificationRecipient.findUnique({
      where: { notificationId_userId: { notificationId: blogNotif.id, userId: userB.id } },
    });
    assert.equal(recAForBlog, null, 'Default opted-out userA must NOT receive blog notification');
    assert.ok(recBForBlog, 'Opted-in userB MUST receive blog notification');

    // Campaign recipient filter strictly checks marketingUpdatesEnabled
    const camp = await prisma.emailCampaign.create({
      data: {
        title: `OptIn Camp ${suffix}`,
        subject: 'Product News',
        contentHtml: '<p>Hi {{user.name}}</p>',
        segment: 'ALL',
      },
    });
    createdCampaignIds.push(camp.id);
    const whereCamp = emailCampaignService.buildCampaignRecipientWhere('ALL');
    const matched = await prisma.user.findMany({
      where: { ...whereCamp, id: { in: [userA.id, userB.id] } },
      select: { id: true },
    });
    assert.deepEqual(matched.map((u) => u.id), [userB.id]);

    // Turn off push on prop_firm_risk for userA, keep inApp on
    await request(app)
      .put('/api/notifications/preferences')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        categoryPreferences: {
          prop_firm_risk: { inApp: true, push: false, email: false },
        },
      });
    sentPushCalls.length = 0;
    const pfOptOutRes = await dispatchToUser({
      userId: userA.id,
      type: 'PROP_FIRM_MILESTONE',
      preferenceCategory: NOTIFICATION_CATEGORIES.PROP_FIRM_RISK,
      title: 'Push Disabled Check',
      message: 'InApp yes, push no',
      channels: ['IN_APP', 'PUSH'],
      idempotencyKey: `pf_push_off_${suffix}`,
    });
    createdNotificationIds.push(pfOptOutRes.notification.id);
    assert.equal(pfOptOutRes.deliveredChannels.includes('IN_APP'), true);
    assert.equal(pfOptOutRes.deliveredChannels.includes('PUSH'), false);
    assert.equal(sentPushCalls.length, 0);

    // Re-enable prop_firm_risk push
    await request(app)
      .put('/api/notifications/preferences')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        categoryPreferences: {
          prop_firm_risk: { inApp: true, push: true, email: false },
        },
      });
  });

  await t.test('9. Expired/invalid push-subscription cleanup (410/404 removed, 401 retained, 500 retried)', async () => {
    const subB = await prisma.pushSubscription.create({
      data: {
        userId: userB.id,
        endpoint: `https://push.test.local/keepB/${suffix}`,
        p256dh: 'p256_b',
        auth: 'auth_b',
      },
    });
    const subExpired = await prisma.pushSubscription.create({
      data: {
        userId: userA.id,
        endpoint: `https://push.test.local/expired410/${suffix}`,
        p256dh: 'p256_exp',
        auth: 'auth_exp',
      },
    });
    const sub401 = await prisma.pushSubscription.create({
      data: {
        userId: userA.id,
        endpoint: `https://push.test.local/vapid401/${suffix}`,
        p256dh: 'p256_401',
        auth: 'auth_401',
      },
    });
    const subFlaky = await prisma.pushSubscription.create({
      data: {
        userId: userA.id,
        endpoint: `https://push.test.local/retry500/${suffix}`,
        p256dh: 'p256_500',
        auth: 'auth_500',
      },
    });

    let retryCounter = 0;
    installMockTransport(async (sub) => {
      if (sub.endpoint.includes('expired410')) {
        const err = new Error('Gone');
        err.statusCode = 410;
        throw err;
      }
      if (sub.endpoint.includes('vapid401')) {
        const err = new Error('Unauthorized VAPID');
        err.statusCode = 401;
        throw err;
      }
      if (sub.endpoint.includes('retry500')) {
        retryCounter++;
        if (retryCounter < 3) {
          const err = new Error('Transient 500');
          err.statusCode = 500;
          throw err;
        }
      }
    });

    const d = await dispatchToUser({
      userId: userA.id,
      type: 'PUSH_RELIABILITY_TEST',
      preferenceCategory: NOTIFICATION_CATEGORIES.AI_ANALYSIS,
      title: 'Push Status Test',
      message: 'Testing 410 cleanup, 401 retention, and 500 retry',
      channels: ['IN_APP', 'PUSH'],
      idempotencyKey: `push_err_${suffix}`,
    });
    createdNotificationIds.push(d.notification.id);

    // 410 deleted ONLY from userA
    assert.equal(await prisma.pushSubscription.findUnique({ where: { id: subExpired.id } }), null);
    // 401 NOT deleted!
    const kept401 = await prisma.pushSubscription.findUnique({ where: { id: sub401.id } });
    assert.ok(kept401);
    assert.equal(kept401.failureCount, 1);
    // 500 retried to success
    assert.equal(retryCounter, 3);
    // User B untouched
    assert.ok(await prisma.pushSubscription.findUnique({ where: { id: subB.id } }));

    // Clean up 401/flaky subs so following tests remain deterministic
    await prisma.pushSubscription.deleteMany({
      where: { id: { in: [sub401.id, subFlaky.id, subB.id] } },
    });
    installMockTransport();
  });

  await t.test('10. High-impact economic calendar alerts (push + timing + release + revision notice)', async () => {
    const subA = await prisma.pushSubscription.create({
      data: {
        userId: userA.id,
        endpoint: `https://push.test.local/econ/${suffix}`,
        p256dh: 'econ_p256',
        auth: 'econ_auth',
      },
    });
    await prisma.economicNewsAlertPreference.upsert({
      where: { userId: userA.id },
      create: {
        userId: userA.id,
        isEnabled: true,
        currencies: ['USD'],
        impactLevels: ['HIGH'],
        leadTimesMinutes: [15],
        notifyOnRelease: true,
        notifyOnRevision: true,
      },
      update: {
        isEnabled: true,
        currencies: ['USD'],
        impactLevels: ['HIGH'],
        leadTimesMinutes: [15],
        notifyOnRelease: true,
        notifyOnRevision: true,
      },
    });

    sentPushCalls.length = 0;
    const event = {
      title: `US Core CPI ${suffix}`,
      country: 'USD',
      impact: 'High',
      date: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
      actual: '3.2%',
      forecast: '3.1%',
    };
    const res = await dispatchAlertToUser({
      user: { id: userA.id, timezone: 'UTC' },
      preference: { isEnabled: true, currencies: ['USD'], impactLevels: ['HIGH'] },
      event,
      matchResult: {
        eventCurrency: 'USD',
        eventImpact: 'HIGH',
        matchedCurrencies: ['USD'],
        matchedPairs: ['EURUSD'],
      },
      leadMinutes: 15,
    });

    assert.ok(res.some((r) => r.channel === 'IN_APP' && r.success));
    assert.ok(res.some((r) => r.channel === 'PUSH' && r.success));
    assert.ok(sentPushCalls.some((c) => c.payload.url === '/calendar'));

    const rel = await dispatchEventActualReleasedAlert(event);
    assert.ok(rel.sent >= 1);
    const rev = await dispatchCalendarRevisionOrDelayNotice({ event, statusType: 'REVISED' });
    assert.ok(rev.sent >= 1);

    await prisma.pushSubscription.delete({ where: { id: subA.id } }).catch(() => {});
  });

  await t.test('11. Prop-firm risk alerts, compliance disclaimer, violation, milestone & payout tracking', async () => {
    await prisma.pushSubscription.create({
      data: {
        userId: userA.id,
        endpoint: `https://push.test.local/pf/${suffix}`,
        p256dh: 'pf_p256',
        auth: 'pf_auth',
      },
    });
    const tradingAcc = await prisma.tradingAccount.create({
      data: {
        userId: userA.id,
        name: `PF Funded ${suffix}`,
        startingBalance: 100000,
        currentBalance: 91000,
        accountType: 'PROP_FIRM',
        accountCategory: 'PROP_FIRM',
        isPropFirmAccount: true,
        propFirmAccount: {
          create: {
            firmName: 'Test Prop',
            programmeName: '2-Step Evaluation',
            marketType: 'FOREX_CFD',
            evaluationType: 'TWO_STEP',
            accountStatus: 'ACTIVE',
            currentPhaseNumber: 1,
            dailyLossEnabled: true,
            dailyLossPercent: 5,
            maximumLossPercent: 10,
            drawdownType: 'STATIC',
            phases: {
              create: {
                phaseNumber: 1,
                name: 'Phase 1',
                status: 'ACTIVE',
                profitTargetPercent: 8,
              },
            },
          },
        },
      },
    });
    createdAccountIds.push(tradingAcc.id);

    // Log a losing trade today (-$9,000 = 180% daily loss >=100%, plus cumulative drawdown 90% >=75%)
    await prisma.trade.create({
      data: {
        tradingAccountId: tradingAcc.id,
        pair: 'EURUSD',
        direction: 'BUY',
        entryPrice: 1.1,
        stopLoss: 1.09,
        takeProfit: 1.12,
        exitPrice: 1.092,
        profitLossAmount: -9000,
        result: 'LOSS',
        status: 'CLOSED',
        entryTime: new Date(),
        exitTime: new Date(),
      },
    });

    sentPushCalls.length = 0;
    const evalRes = await evaluateAndNotifyPropFirmRisk({
      tradingAccountId: tradingAcc.id,
      userId: userA.id,
      referenceDate: new Date(),
    });
    assert.equal(evalRes.checked, true);
    assert.ok(evalRes.dispatched.length >= 2);
    for (const d of evalRes.dispatched) {
      if (d.result?.notification?.id) createdNotificationIds.push(d.result.notification.id);
      assert.match(d.result.notification.message, /not financial advice/i);
    }

    // Also cover violation, milestone, payout request (IN_APP only) & payout paid
    const vRes = await notifyPropFirmRuleViolation({
      userId: userA.id,
      tradingAccountId: tradingAcc.id,
      ruleTitle: 'Stop Loss Required',
      violationId: `viol_${suffix}`,
    });
    createdNotificationIds.push(vRes.notification.id);
    const mRes = await notifyPropFirmPhaseMilestone({
      userId: userA.id,
      tradingAccountId: tradingAcc.id,
      phaseNumber: 1,
      newStatus: 'PHASE_ADVANCED',
    });
    createdNotificationIds.push(mRes.notification.id);
    const pReq = await notifyPropFirmPayoutEvent({
      userId: userA.id,
      tradingAccountId: tradingAcc.id,
      payoutId: `payout_${suffix}`,
      status: 'REQUESTED',
      isManualRequest: true,
    });
    createdNotificationIds.push(pReq.notification.id);
    assert.equal(pReq.deliveredChannels.includes('PUSH'), false, 'Manual payout request must not spam push');
    const pPaid = await notifyPropFirmPayoutEvent({
      userId: userA.id,
      tradingAccountId: tradingAcc.id,
      payoutId: `payout_${suffix}`,
      status: 'PAID',
      isManualRequest: false,
    });
    createdNotificationIds.push(pPaid.notification.id);
    assert.equal(pPaid.deliveredChannels.includes('PUSH'), true);

    // Category A check: userA already logged a trade today -> daily reminder skips; userB has no activity -> dispatches once then deduplicates
    const skipDailyA = await sendDailyJournalReminderForUser(userA.id, { force: true });
    assert.equal(skipDailyA.skipped, true);
    assert.equal(skipDailyA.reason, 'ACTIVITY_ALREADY_LOGGED_TODAY');

    const dailyB1 = await sendDailyJournalReminderForUser(userB.id, { force: true });
    assert.ok(dailyB1?.notification?.id);
    assert.notEqual(dailyB1.skipped, true);
    assert.notEqual(dailyB1.deduplicated, true);
    createdNotificationIds.push(dailyB1.notification.id);

    const dailyB2 = await sendDailyJournalReminderForUser(userB.id, { force: true });
    assert.equal(dailyB2.deduplicated, true);

    const weeklyB1 = await sendWeeklyReviewReminderForUser(userB.id, { force: true });
    assert.ok(weeklyB1?.notification?.id);
    assert.notEqual(weeklyB1.skipped, true);
    assert.notEqual(weeklyB1.deduplicated, true);
    createdNotificationIds.push(weeklyB1.notification.id);

    const weeklyB2 = await sendWeeklyReviewReminderForUser(userB.id, { force: true });
    assert.equal(weeklyB2.deduplicated, true);

    await prisma.pushSubscription.deleteMany({ where: { userId: userA.id } });
  });

  await t.test('12. AI completion and failure notification dispatches with safe neutral lock-screen previews', async () => {
    await prisma.pushSubscription.create({
      data: {
        userId: userA.id,
        endpoint: `https://push.test.local/ai/${suffix}`,
        p256dh: 'ai_p256',
        auth: 'ai_auth',
      },
    });
    sentPushCalls.length = 0;

    const results = await Promise.all([
      notifyAiTradeCaptureCompleted({ userId: userA.id, requestId: `r1_${suffix}`, importedCount: 2 }),
      notifyAiTradeCaptureFailed({ userId: userA.id, requestId: `r2_${suffix}` }),
      notifyAiTradeReviewCompleted({ userId: userA.id, requestId: `r3_${suffix}`, tradeId: 'tr_1', pair: 'EURUSD' }),
      notifyAiWeeklyCoachCompleted({ userId: userA.id, requestId: `r4_${suffix}`, weeklyReviewId: 'wr_1' }),
      notifyAiVisionAnalysisCompleted({ userId: userA.id, requestId: `r5_${suffix}`, tradeId: 'tr_1', screenshotId: 'sc_1' }),
      notifyAiEdgeFinderCompleted({ userId: userA.id, requestId: `r6_${suffix}` }),
      notifyAiEdgeFinderNeedsTrades({ userId: userA.id, closedTradeCount: 4, requiredCount: 10 }),
      notifyAiDailyReviewCompleted({ userId: userA.id, requestId: `r7_${suffix}`, dailyReviewId: 'dr_1' }),
    ]);

    for (const r of results) {
      assert.ok(r?.notification?.id);
      createdNotificationIds.push(r.notification.id);
    }
    assert.ok(sentPushCalls.length >= 6);
    await prisma.pushSubscription.deleteMany({ where: { userId: userA.id } });
  });

  await t.test('13 & 15 & 16. Deep-link origin safety, Lock-screen privacy scrubbing, and Multi-device single-recipient delivery', async () => {
    // 13. External deep links rejected cleanly
    assert.equal(sanitizeActionUrl('https://evil.example.com/steal'), '/notifications');
    assert.equal(sanitizeActionUrl('//evil.example.com/phish'), '/notifications');
    assert.equal(sanitizeActionUrl('javascript:alert(1)'), '/notifications');
    assert.equal(sanitizeActionUrl('/prop-firm?accountId=123'), '/prop-firm?accountId=123');

    // 15. Lock-screen privacy scrubbing removes currency/P&L/emails/accounts/tokens/lots
    const unsafePayload = sanitizePushPayload({
      title: 'Trade Alert acct #99887766',
      message: 'User trader@private.com closed 2.50 lots P&L: +$1,450.25 NGN 50000 Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.abc.def',
      url: 'https://evil.test/steal',
    });
    assert.equal(unsafePayload.url, '/notifications');
    assert.ok(!unsafePayload.body.includes('1,450.25'));
    assert.ok(!unsafePayload.body.includes('$'));
    assert.ok(!unsafePayload.body.includes('trader@private.com'));
    assert.ok(!unsafePayload.body.includes('99887766'));
    assert.ok(!unsafePayload.body.includes('2.50 lots'));
    assert.ok(!unsafePayload.body.includes('eyJ'));

    // Also test Account & Security dispatchers respect manual IN_APP only vs security critical
    const txRes = await notifyManualTransactionRecorded({
      userId: userA.id,
      accountId: 'acc_manual',
      transactionId: `tx_${suffix}`,
      transactionType: 'DEPOSIT',
      accountName: 'Main USD',
    });
    createdNotificationIds.push(txRes.notification.id);
    assert.equal(txRes.deliveredChannels.includes('PUSH'), false, 'Manual deposit must be IN_APP only');

    const secRes = await notifySecurityNewLogin({ userId: userA.id, sessionKey: `sess_${suffix}`, userAgentLabel: 'Chrome on Windows' });
    const pwRes = await notifyPasswordChanged({ userId: userA.id, eventKey: `pw_${suffix}` });
    const billRes = await notifyBillingPaymentStatus({ userId: userA.id, reference: `ref_${suffix}`, status: 'FAILED', planName: 'PRO' });
    const svcRes = await notifyServiceStatusAlert({ incidentKey: `inc_${suffix}`, title: 'Status', message: 'Planned upgrade window' });
    createdNotificationIds.push(
      secRes.notification.id,
      pwRes.notification.id,
      billRes.notification.id,
      svcRes.notification.id
    );

    // 16. Multi-device delivery: 2 push subscriptions -> 1 NotificationRecipient & 2 DeliveryAttempts
    const dev1 = await prisma.pushSubscription.create({
      data: { userId: userB.id, endpoint: `https://push.test.local/d1/${suffix}`, p256dh: 'd1', auth: 'a1' },
    });
    const dev2 = await prisma.pushSubscription.create({
      data: { userId: userB.id, endpoint: `https://push.test.local/d2/${suffix}`, p256dh: 'd2', auth: 'a2' },
    });

    sentPushCalls.length = 0;
    const multiRes = await dispatchToUser({
      userId: userB.id,
      type: 'MULTI_DEV_CHECK',
      preferenceCategory: NOTIFICATION_CATEGORIES.AI_ANALYSIS,
      title: 'Multi-Device Single Record',
      message: 'Delivered to 2 devices cleanly',
      channels: ['IN_APP', 'PUSH'],
      idempotencyKey: `multi_dev_${suffix}`,
    });
    createdNotificationIds.push(multiRes.notification.id);

    const recipientsCount = await prisma.notificationRecipient.count({
      where: { notificationId: multiRes.notification.id, userId: userB.id },
    });
    const pushAttemptCount = await prisma.notificationDeliveryAttempt.count({
      where: { notificationId: multiRes.notification.id, userId: userB.id, channel: 'PUSH' },
    });
    assert.equal(recipientsCount, 1, 'Multi-device push must create only 1 in-app NotificationRecipient');
    assert.equal(pushAttemptCount, 2, 'Multi-device push must record 1 delivery attempt per subscription');
    assert.equal(sentPushCalls.length, 2);

    await prisma.pushSubscription.deleteMany({ where: { id: { in: [dev1.id, dev2.id] } } });
  });
});
