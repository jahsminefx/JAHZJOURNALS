const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const express = require('express');
const cookieParser = require('cookie-parser');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');

// Strict local test DB guard before loading Prisma
(() => {
  const raw = process.env.DATABASE_URL;
  if (raw) {
    const u = new URL(raw);
    if (u.hostname !== 'localhost' && u.hostname !== '127.0.0.1') {
      throw new Error(`Refusing non-local database host: ${u.hostname}`);
    }
    u.pathname = '/jahzjournals_test';
    process.env.DATABASE_URL = u.toString();
  }
  process.env.NODE_ENV = 'test';
  process.env.EMAIL_PROVIDER = 'mock';
  process.env.NOTIFICATION_PUSH_DRY_RUN = 'false';
})();

const prisma = require('../src/config/prisma');
const authRoutes = require('../src/routes/authRoutes');
const miscRoutes = require('../src/routes/miscRoutes');
const pushNotificationRoutes = require('../src/routes/pushNotificationRoutes');
const userNotificationRoutes = require('../src/routes/userNotificationRoutes');
const {
  setPushTransport,
  resetPushTransport,
} = require('../src/services/pushNotificationService');
const {
  NOTIFICATION_CATEGORIES,
  getOrCreateNotificationPreference,
} = require('../src/services/notificationPreferenceService');
const { dispatchToUser } = require('../src/services/notificationOrchestratorService');
const {
  ADMIN_ALERT_EVENTS,
  notifyAdminSubscriptionPaid,
  notifyAdminPaymentFailed,
} = require('../src/services/adminAlertNotificationService');
const { notifyBillingPaymentStatus } = require('../src/services/securityBillingNotificationService');

const buildApp = () => {
  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use(cookieParser());
  app.use('/api/auth', authRoutes);
  app.use('/api/misc', miscRoutes);
  app.use('/api/push-notifications', pushNotificationRoutes);
  app.use('/api/notifications', userNotificationRoutes);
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

test('Super Admin Operational Push Alerts & Trader Notification Isolation Suite', async (t) => {
  const app = buildApp();
  const suffix = `${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;

  const createdUserIds = [];
  const createdNotificationIds = [];
  const sentPushCalls = [];
  let prevLaunchConfig = null;
  let hadLaunchConfig = false;

  const installMockTransport = () => {
    setPushTransport(async (sub, data) => {
      const parsed = JSON.parse(data);
      sentPushCalls.push({ endpoint: sub.endpoint, payload: parsed });
      return { statusCode: 201 };
    });
  };

  const makeTempUser = async (tag, overrides = {}) => {
    const passwordHash = await bcrypt.hash('AdminAlertTest!123', 10);
    const user = await prisma.user.create({
      data: {
        email: `${tag}_${suffix}@jahzadminalerttest.local`,
        name: overrides.name || `Test ${tag}`,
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

  const subscribeUserEndpoint = async (userId, tag) => {
    return prisma.pushSubscription.create({
      data: {
        userId,
        endpoint: `https://push.jahzadminalerttest.local/${tag}/${suffix}`,
        p256dh: crypto.randomBytes(16).toString('base64'),
        auth: crypto.randomBytes(8).toString('base64'),
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126.0',
        deviceLabel: `Device ${tag}`,
      },
    });
  };

  let superAdmin;
  let supportStaff;
  let trader;
  let registeredTraderEmail;

  t.before(async () => {
    installMockTransport();

    prevLaunchConfig = await prisma.systemConfig.findUnique({ where: { key: 'LAUNCH_SETTINGS' } });
    hadLaunchConfig = Boolean(prevLaunchConfig);
    await prisma.systemConfig.upsert({
      where: { key: 'LAUNCH_SETTINGS' },
      update: { value: { launchMode: 'PUBLIC', registrationEnabled: true } },
      create: { key: 'LAUNCH_SETTINGS', value: { launchMode: 'PUBLIC', registrationEnabled: true } },
    });

    superAdmin = await makeTempUser('superadmin', { role: 'SUPER_ADMIN', name: 'Founder Admin' });
    supportStaff = await makeTempUser('support', { role: 'SUPPORT', name: 'Support Agent' });
    trader = await makeTempUser('trader', { role: 'TRADER', name: 'Regular Trader' });

    await subscribeUserEndpoint(superAdmin.id, 'super');
    await subscribeUserEndpoint(supportStaff.id, 'support');
    await subscribeUserEndpoint(trader.id, 'trader');
  });

  t.after(async () => {
    resetPushTransport();
    if (hadLaunchConfig && prevLaunchConfig) {
      await prisma.systemConfig.update({
        where: { key: 'LAUNCH_SETTINGS' },
        data: { value: prevLaunchConfig.value },
      }).catch(() => {});
    } else {
      await prisma.systemConfig.deleteMany({ where: { key: 'LAUNCH_SETTINGS' } }).catch(() => {});
    }

    if (createdNotificationIds.length) {
      await prisma.notification.deleteMany({ where: { id: { in: createdNotificationIds } } }).catch(() => {});
    }
    if (createdUserIds.length) {
      await prisma.notification.deleteMany({
        where: {
          OR: [
            { senderId: { in: createdUserIds } },
            { actorId: { in: createdUserIds } },
            { recipients: { some: { userId: { in: createdUserIds } } } },
          ],
        },
      }).catch(() => {});
      await prisma.bugReport.deleteMany({ where: { reporterId: { in: createdUserIds } } }).catch(() => {});
      await prisma.supportTicket.deleteMany({ where: { userId: { in: createdUserIds } } }).catch(() => {});
      await prisma.featureRequest.deleteMany({ where: { userId: { in: createdUserIds } } }).catch(() => {});
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } }).catch(() => {});
    }
    await prisma.$disconnect();
  });

  await t.test('1. New trader signup notifies SUPER_ADMIN with neutral push preview and excludes regular traders', async () => {
    sentPushCalls.length = 0;
    registeredTraderEmail = `signup_${suffix}@jahzadminalerttest.local`;

    const res = await request(app)
      .post('/api/auth/register')
      .send({
        name: 'Alice Signup',
        email: registeredTraderEmail,
        password: 'StrongPassword!123',
      });
    assert.equal(res.status, 201);
    createdUserIds.push(res.body.id);

    const signupNotifs = await prisma.notification.findMany({
      where: {
        type: ADMIN_ALERT_EVENTS.ADMIN_NEW_USER_SIGNUP,
        targetRecordId: res.body.id,
      },
      include: { recipients: true },
    });
    assert.ok(signupNotifs.length >= 1, 'At least the temp SUPER_ADMIN should receive the signup notification');

    const superRecipientNotif = signupNotifs.find((n) => n.recipients.some((r) => r.userId === superAdmin.id));
    assert.ok(superRecipientNotif, 'Temp SUPER_ADMIN must receive signup notification');
    assert.equal(superRecipientNotif.category, 'ADMIN_OPS');
    assert.equal(superRecipientNotif.actionUrl, '/admin/users');

    // Never notify regular traders or support staff on signup alerts
    const traderNotified = signupNotifs.some((n) => n.recipients.some((r) => r.userId === trader.id));
    const supportNotified = signupNotifs.some((n) => n.recipients.some((r) => r.userId === supportStaff.id));
    assert.equal(traderNotified, false);
    assert.equal(supportNotified, false);

    // Push preview sent to SUPER_ADMIN must contain zero email PII
    const superPush = sentPushCalls.find((c) => c.endpoint.includes(`/super/${suffix}`));
    assert.ok(superPush, 'Mock push transport should receive signup push for SUPER_ADMIN');
    assert.equal(superPush.payload.title, 'New Trader Signup');
    assert.equal(superPush.payload.body.includes('@'), false);
    assert.equal(superPush.payload.body.includes(registeredTraderEmail), false);
    assert.equal(superPush.payload.url, '/admin/users');
  });

  await t.test('2. Paid subscription & payment failure notify SUPER_ADMIN once (deduplicated) without affecting trader billing alerts', async () => {
    sentPushCalls.length = 0;
    const paidRef = `ref_paid_${suffix}`;
    const failRef = `ref_fail_${suffix}`;

    // Dispatch both admin paid alert and trader's personal billing alert
    await notifyBillingPaymentStatus({
      userId: trader.id,
      reference: paidRef,
      status: 'SUCCEEDED',
      planName: 'PRO',
    });
    const firstPaid = await notifyAdminSubscriptionPaid({
      user: trader,
      planName: 'PRO',
      reference: paidRef,
      provider: 'PAYSTACK',
    });
    const dupPaid = await notifyAdminSubscriptionPaid({
      user: trader,
      planName: 'PRO',
      reference: paidRef,
      provider: 'PAYSTACK',
    });

    assert.ok(firstPaid.notified >= 1);
    assert.equal(dupPaid.notified, 0);
    assert.ok(dupPaid.deduplicated >= 1);

    await notifyAdminPaymentFailed({
      userId: trader.id,
      planName: 'PRO',
      reference: failRef,
      provider: 'STRIPE',
    });

    const superPaidNotif = await prisma.notification.findFirst({
      where: {
        type: ADMIN_ALERT_EVENTS.ADMIN_SUBSCRIPTION_PAID,
        targetRecordId: paidRef,
        recipients: { some: { userId: superAdmin.id } },
      },
    });
    const superFailNotif = await prisma.notification.findFirst({
      where: {
        type: ADMIN_ALERT_EVENTS.ADMIN_PAYMENT_FAILED,
        targetRecordId: failRef,
        recipients: { some: { userId: superAdmin.id } },
      },
    });
    assert.ok(superPaidNotif);
    assert.ok(superFailNotif);

    const traderBillingNotif = await prisma.notification.findFirst({
      where: {
        type: 'BILLING_PAYMENT_SUCCEEDED',
        recipients: { some: { userId: trader.id } },
      },
    });
    assert.ok(traderBillingNotif, 'Trader still receives their own personal billing confirmation');

    const superPushes = sentPushCalls.filter((c) => c.endpoint.includes(`/super/${suffix}`));
    assert.equal(superPushes.length, 2, 'Expected 1 paid push + 1 payment-failure push (deduplicated)');
  });

  await t.test('3. Support ticket, bug report (single notification), and feature request notify staff and never traders', async () => {
    const tokTrader = signJwt(trader);

    const bugRes = await request(app)
      .post('/api/misc/feedback')
      .set('Authorization', `Bearer ${tokTrader}`)
      .send({
        type: 'BUG',
        subject: `Chart scaling glitch ${suffix}`,
        description: 'Y-axis flickers on mobile resize.',
      });
    assert.equal(bugRes.status, 201);

    const featRes = await request(app)
      .post('/api/misc/feedback')
      .set('Authorization', `Bearer ${tokTrader}`)
      .send({
        type: 'FEATURE',
        subject: `Cohort polls ${suffix}`,
        description: 'Allow quick polls inside cohort announcements.',
      });
    assert.equal(featRes.status, 201);

    const ticketRes = await request(app)
      .post('/api/misc/feedback')
      .set('Authorization', `Bearer ${tokTrader}`)
      .send({
        type: 'SUPPORT',
        subject: `Account limit question ${suffix}`,
        description: 'Can I connect a 4th demo account?',
      });
    assert.equal(ticketRes.status, 201);

    const feedbackNotifsForSuper = await prisma.notification.findMany({
      where: {
        actorId: trader.id,
        category: 'ADMIN_OPS',
        type: {
          in: [
            ADMIN_ALERT_EVENTS.ADMIN_BUG_REPORT_CREATED,
            ADMIN_ALERT_EVENTS.ADMIN_FEATURE_REQUEST_CREATED,
            ADMIN_ALERT_EVENTS.ADMIN_SUPPORT_TICKET_CREATED,
          ],
        },
        recipients: { some: { userId: superAdmin.id } },
      },
    });
    assert.equal(feedbackNotifsForSuper.length, 3, 'BUG creates 1 bug alert, FEATURE creates 1, SUPPORT creates 1');

    // Support staff should also receive these feedback alerts
    const feedbackNotifsForSupport = await prisma.notification.findMany({
      where: {
        actorId: trader.id,
        category: 'ADMIN_OPS',
        recipients: { some: { userId: supportStaff.id } },
      },
    });
    assert.equal(feedbackNotifsForSupport.length, 3);

    // Regular trader must receive ZERO admin alerts
    const traderAdminAlerts = await prisma.notificationRecipient.count({
      where: {
        userId: trader.id,
        notification: { category: 'ADMIN_OPS' },
      },
    });
    assert.equal(traderAdminAlerts, 0);
  });

  await t.test('4. Same-account isolation: ADMIN_OPS pushes never exhaust trader daily push cap or share toggle state', async () => {
    const pref = await getOrCreateNotificationPreference(superAdmin.id);
    const updatedCats = {
      ...(pref.categoryPreferences || {}),
      [NOTIFICATION_CATEGORIES.ADMIN_OPERATIONS]: { inApp: true, push: true, email: false },
      [NOTIFICATION_CATEGORIES.REVIEW_REMINDERS]: { inApp: true, push: true, email: false },
    };
    await prisma.notificationPreference.update({
      where: { userId: superAdmin.id },
      data: {
        timezone: 'UTC',
        quietHoursEnabled: false,
        maxDailyPushCount: 2,
        categoryPreferences: updatedCats,
      },
    });

    // Send 4 ADMIN_OPS pushes (exceeds maxDailyPushCount = 2 if not excluded)
    sentPushCalls.length = 0;
    for (let i = 0; i < 4; i++) {
      await notifyAdminPaymentFailed({
        userId: trader.id,
        planName: 'PRO',
        reference: `cap_admin_${i}_${suffix}`,
        provider: 'PAYSTACK',
      });
    }
    assert.equal(
      sentPushCalls.filter((c) => c.endpoint.includes(`/super/${suffix}`)).length,
      4,
      'ADMIN_OPS alerts must bypass trader push cap cleanly'
    );

    // Now send a personal trader notification on the EXACT SAME superAdmin account
    const traderReminder = await dispatchToUser({
      userId: superAdmin.id,
      type: 'DAILY_CHECK_IN',
      preferenceCategory: NOTIFICATION_CATEGORIES.REVIEW_REMINDERS,
      category: 'REVIEW_REMINDER',
      title: 'Daily Trading Discipline Check-In',
      message: 'Remember to log your session setups before markets close.',
      pushTitle: 'Daily Check-In',
      pushPreview: 'Time for your daily trading discipline check-in.',
      actionUrl: '/daily-review',
      channels: ['IN_APP', 'PUSH'],
      idempotencyKey: `trader_cap_check_${suffix}`,
    });
    createdNotificationIds.push(traderReminder.notification.id);

    const personalPushSent = sentPushCalls.some(
      (c) => c.endpoint.includes(`/super/${suffix}`) && c.payload.title === 'Daily Check-In'
    );
    assert.equal(personalPushSent, true, 'Personal trader push must NOT be blocked by ADMIN_OPS push volume');

    // Disabling admin_operations.push suppresses ONLY admin pushes, keeping personal trader pushes enabled
    await prisma.notificationPreference.update({
      where: { userId: superAdmin.id },
      data: {
        categoryPreferences: {
          ...updatedCats,
          [NOTIFICATION_CATEGORIES.ADMIN_OPERATIONS]: { inApp: true, push: false, email: false },
        },
      },
    });

    sentPushCalls.length = 0;
    await notifyAdminPaymentFailed({
      userId: trader.id,
      planName: 'PRO',
      reference: `toggle_off_${suffix}`,
      provider: 'STRIPE',
    });
    const adminPushWhenDisabled = sentPushCalls.some((c) => c.endpoint.includes(`/super/${suffix}`));
    assert.equal(adminPushWhenDisabled, false, 'Turning off admin_operations.push suppresses admin push');

    const traderReminder2 = await dispatchToUser({
      userId: superAdmin.id,
      type: 'DAILY_CHECK_IN',
      preferenceCategory: NOTIFICATION_CATEGORIES.REVIEW_REMINDERS,
      category: 'REVIEW_REMINDER',
      title: 'Evening Journal Check-In',
      message: 'Review your afternoon trades.',
      pushTitle: 'Evening Check-In',
      pushPreview: 'Review your afternoon journal notes.',
      actionUrl: '/daily-review',
      channels: ['IN_APP', 'PUSH'],
      idempotencyKey: `trader_toggle_check_${suffix}`,
    });
    createdNotificationIds.push(traderReminder2.notification.id);
    const personalPushWhenAdminOff = sentPushCalls.some(
      (c) => c.endpoint.includes(`/super/${suffix}`) && c.payload.title === 'Evening Check-In'
    );
    assert.equal(personalPushWhenAdminOff, true, 'Trader push remains active even when admin_operations push is disabled');
  });

  await t.test('5. Quiet hours suppress ADMIN_OPS pushes during sleeping hours while keeping in-app inbox intact', async () => {
    const pref = await getOrCreateNotificationPreference(superAdmin.id);
    const now = new Date();
    const startH = String((now.getUTCHours() + 23) % 24).padStart(2, '0');
    const endH = String((now.getUTCHours() + 2) % 24).padStart(2, '0');

    await prisma.notificationPreference.update({
      where: { userId: superAdmin.id },
      data: {
        timezone: 'UTC',
        quietHoursEnabled: true,
        quietHoursStart: `${startH}:00`,
        quietHoursEnd: `${endH}:00`,
        categoryPreferences: {
          ...(pref.categoryPreferences || {}),
          [NOTIFICATION_CATEGORIES.ADMIN_OPERATIONS]: { inApp: true, push: true, email: false },
        },
      },
    });

    sentPushCalls.length = 0;
    const quietRef = `quiet_admin_${suffix}`;
    await notifyAdminPaymentFailed({
      userId: trader.id,
      planName: 'MENTOR',
      reference: quietRef,
      provider: 'PAYSTACK',
    });

    const pushSentDuringQuiet = sentPushCalls.some((c) => c.endpoint.includes(`/super/${suffix}`));
    assert.equal(pushSentDuringQuiet, false, 'Quiet hours must suppress ADMIN_OPS browser push');

    const storedInApp = await prisma.notificationRecipient.findFirst({
      where: {
        userId: superAdmin.id,
        notification: { targetRecordId: quietRef, category: 'ADMIN_OPS' },
      },
    });
    assert.ok(storedInApp, 'In-App notification stays queued in inbox during quiet hours');
    assert.equal(storedInApp.status, 'UNREAD');
  });
});
