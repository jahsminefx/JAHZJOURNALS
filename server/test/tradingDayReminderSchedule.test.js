const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const express = require('express');
const cookieParser = require('cookie-parser');
const request = require('supertest');
const jwt = require('jsonwebtoken');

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
  } else {
    process.env.DATABASE_URL = 'postgresql://postgres:postgres@localhost:5432/jahzjournals_test';
  }
  process.env.NODE_ENV = 'test';
  process.env.EMAIL_PROVIDER = 'mock';
  process.env.NOTIFICATION_PUSH_DRY_RUN = 'false';
})();

const prisma = require('../src/config/prisma');
const userNotificationRoutes = require('../src/routes/userNotificationRoutes');
const {
  setPushTransport,
  resetPushTransport,
} = require('../src/services/pushNotificationService');
const {
  getOrCreateNotificationPreference,
  getUserLocalClock,
} = require('../src/services/notificationPreferenceService');
const {
  buildLocalDateBoundsUtc,
  sendDailyJournalReminderForUser,
  sendSundayPlanningReminderForUser,
  sendWeeklyReviewReminderForUser,
  dispatchScheduledReviewReminders,
} = require('../src/services/reviewReminderNotificationService');
const {
  initDailyReminderScheduler,
  isDailyReminderSchedulerRunning,
  stopDailyReminderScheduler,
} = require('../src/services/reminderSchedulerService');
const { notifyCohortAnnouncementPublished } = require('../src/services/cohortNotificationService');
const { notifyAiTradeReviewCompleted } = require('../src/services/aiNotificationService');
const { notifyPropFirmRuleViolation } = require('../src/services/propFirmNotificationService');
const contactService = require('../src/services/communications/contactService');
const {
  notifyBillingPaymentStatus,
  notifySecurityNewLogin,
} = require('../src/services/securityBillingNotificationService');

const buildTestApp = () => {
  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use(cookieParser());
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

test('Trading-Day Reminder Schedule & Opt-In Sunday Planning Suite', async (t) => {
  const app = buildTestApp();
  const suffix = `${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;

  const createdUserIds = [];
  const createdNotificationIds = [];
  const createdGroupIds = [];
  const createdAccountIds = [];
  const createdContactIds = [];
  const sentPushCalls = [];

  const installMockPush = () => {
    setPushTransport(async (sub, data) => {
      sentPushCalls.push({
        endpoint: sub.endpoint,
        payload: JSON.parse(data),
      });
      return { statusCode: 201 };
    });
  };

  const createTestUser = async (label, { role = 'TRADER', timezone = 'UTC' } = {}) => {
    const user = await prisma.user.create({
      data: {
        email: `tdsched_${label}_${suffix}@jahzjournal.test`,
        name: `${label} Trader`,
        passwordHash: 'hashed_test_only',
        role,
        timezone,
      },
    });
    createdUserIds.push(user.id);
    await prisma.pushSubscription.create({
      data: {
        userId: user.id,
        endpoint: `https://push.test.local/${label}/${suffix}`,
        p256dh: `p256_${label}`,
        auth: `auth_${label}`,
        deviceLabel: `Test ${label}`,
      },
    });
    return user;
  };

  installMockPush();

  t.after(async () => {
    stopDailyReminderScheduler();
    resetPushTransport();
    if (createdContactIds.length > 0) {
      await prisma.contactMessage.deleteMany({ where: { id: { in: createdContactIds } } });
    }
    if (createdGroupIds.length > 0) {
      await prisma.cohortAnnouncement.deleteMany({ where: { mentorGroupId: { in: createdGroupIds } } });
      await prisma.mentorStudent.deleteMany({ where: { mentorGroupId: { in: createdGroupIds } } });
      await prisma.mentorGroup.deleteMany({ where: { id: { in: createdGroupIds } } });
    }
    if (createdAccountIds.length > 0) {
      await prisma.tradingAccount.deleteMany({ where: { id: { in: createdAccountIds } } });
    }
    if (createdNotificationIds.length > 0) {
      await prisma.notification.deleteMany({ where: { id: { in: createdNotificationIds } } });
    }
    if (createdUserIds.length > 0) {
      await prisma.notification.deleteMany({ where: { targetUsers: { hasSome: createdUserIds } } });
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
  });

  await t.test('1. Monday-Friday delivery occurs once at selected local time', async () => {
    const user = await createTestUser('monfri', { timezone: 'UTC' });
    const token = signJwt(user);

    const prefRes = await request(app)
      .get('/api/notifications/preferences')
      .set('Authorization', `Bearer ${token}`);
    assert.equal(prefRes.status, 200);
    assert.equal(prefRes.body.preferences.dailyReminderEnabled, true);
    assert.equal(prefRes.body.preferences.dailyReminderTime, '08:00');
    assert.deepEqual(prefRes.body.preferences.dailyReminderDays, [1, 2, 3, 4, 5]);
    assert.equal(prefRes.body.preferences.sundayPlanningReminderEnabled, false);

    // Before window (Mon 07:50 UTC) & after window (Mon 08:15 UTC) do not send
    const tooEarly = await sendDailyJournalReminderForUser(user.id, {
      now: new Date('2026-12-07T07:50:00Z'),
    });
    assert.equal(tooEarly.skipped, true);
    assert.equal(tooEarly.reason, 'OUTSIDE_SCHEDULE_WINDOW');

    const tooLate = await sendDailyJournalReminderForUser(user.id, {
      now: new Date('2026-12-07T08:15:00Z'),
    });
    assert.equal(tooLate.skipped, true);
    assert.equal(tooLate.reason, 'OUTSIDE_SCHEDULE_WINDOW');

    sentPushCalls.length = 0;
    const weekdaysIso = [
      '2026-12-07T08:00:00Z', // Monday
      '2026-12-08T08:05:00Z', // Tuesday
      '2026-12-09T08:10:00Z', // Wednesday
      '2026-12-10T08:00:00Z', // Thursday
      '2026-12-11T08:10:00Z', // Friday
    ];

    for (const iso of weekdaysIso) {
      const ts = new Date(iso);
      const first = await sendDailyJournalReminderForUser(user.id, { now: ts });
      assert.ok(first?.notification?.id, `Expected notification on ${iso}`);
      assert.notEqual(first.deduplicated, true);
      assert.equal(first.notification.title, 'Daily Trading Sanctuary Check-in');
      assert.equal(first.notification.message, 'Good morning, Trader! Plan your trade.');
      createdNotificationIds.push(first.notification.id);

      // Same day second run inside window deduplicates
      const retryTs = new Date(ts.getTime() + 60 * 1000);
      const second = await sendDailyJournalReminderForUser(user.id, { now: retryTs });
      assert.equal(second.deduplicated, true);
    }

    assert.equal(sentPushCalls.length, 5, 'Push should fire strictly once per Mon-Fri day');
  });

  await t.test('2. Saturday and Sunday daily trading reminders are not created or sent by default', async () => {
    const user = await createTestUser('weekend_default', { timezone: 'UTC' });
    sentPushCalls.length = 0;

    // Saturday 08:00 UTC, Saturday 18:00 UTC, Sunday 08:00 UTC, Sunday 18:00 UTC
    const weekendInstants = [
      '2026-12-12T08:00:00Z',
      '2026-12-12T18:00:00Z',
      '2026-12-13T08:00:00Z',
      '2026-12-13T18:00:00Z',
    ];

    for (const iso of weekendInstants) {
      const now = new Date(iso);
      const daily = await sendDailyJournalReminderForUser(user.id, { now });
      assert.equal(daily.skipped, true);
      assert.equal(daily.reason, 'INACTIVE_REMINDER_DAY');

      const sundayPlan = await sendSundayPlanningReminderForUser(user.id, { now });
      assert.equal(sundayPlan.skipped, true);
      assert.equal(sundayPlan.reason, 'SUNDAY_PLANNING_DISABLED');

      const weekly = await sendWeeklyReviewReminderForUser(user.id, { now });
      assert.equal(weekly.skipped, true);

      const sweep = await dispatchScheduledReviewReminders({ now, userIds: [user.id] });
      assert.equal(sweep.dailySent, 0);
      assert.equal(sweep.sundayPlanningSent, 0);
      assert.equal(sweep.weeklySent, 0);
    }

    const totalNotifs = await prisma.notification.count({
      where: { targetUsers: { has: user.id } },
    });
    assert.equal(totalNotifs, 0);
    assert.equal(sentPushCalls.length, 0);
  });

  await t.test('3. Opted-in Sunday weekly-planning reminder sends only when enabled', async () => {
    const user = await createTestUser('sunday_optin', { timezone: 'UTC' });
    const token = signJwt(user);

    // Disabled by default -> skipped on Sunday 18:00 UTC
    const beforeOptIn = await sendSundayPlanningReminderForUser(user.id, {
      now: new Date('2026-12-13T18:05:00Z'),
    });
    assert.equal(beforeOptIn.skipped, true);
    assert.equal(beforeOptIn.reason, 'SUNDAY_PLANNING_DISABLED');

    // Explicitly opt in via API
    const updateRes = await request(app)
      .put('/api/notifications/preferences')
      .set('Authorization', `Bearer ${token}`)
      .send({
        sundayPlanningReminderEnabled: true,
        sundayPlanningReminderTime: '18:00',
      });
    assert.equal(updateRes.status, 200);
    assert.equal(updateRes.body.preferences.sundayPlanningReminderEnabled, true);
    assert.equal(updateRes.body.preferences.sundayPlanningReminderTime, '18:00');
    assert.deepEqual(updateRes.body.preferences.dailyReminderDays, [1, 2, 3, 4, 5]);

    // Does not send on weekday (Monday 18:00)
    const monCheck = await sendSundayPlanningReminderForUser(user.id, {
      now: new Date('2026-12-14T18:00:00Z'),
    });
    assert.equal(monCheck.skipped, true);
    assert.equal(monCheck.reason, 'INACTIVE_REMINDER_DAY');

    // Does not send on Sunday before 18:00
    const earlyCheck = await sendSundayPlanningReminderForUser(user.id, {
      now: new Date('2026-12-13T17:45:00Z'),
    });
    assert.equal(earlyCheck.skipped, true);
    assert.equal(earlyCheck.reason, 'OUTSIDE_SCHEDULE_WINDOW');

    // Sends once on Sunday 18:05 UTC with neutral planning copy (no signal / advice language)
    sentPushCalls.length = 0;
    const sunRes = await sendSundayPlanningReminderForUser(user.id, {
      now: new Date('2026-12-13T18:05:00Z'),
    });
    assert.ok(sunRes?.notification?.id);
    assert.equal(sunRes.notification.type, 'SUNDAY_WEEKLY_PLANNING_REMINDER');
    assert.equal(sunRes.notification.title, 'Plan your trading week');
    assert.equal(
      sunRes.notification.message,
      'Review last week and prepare your rules for the week ahead.'
    );
    assert.doesNotMatch(
      `${sunRes.notification.title} ${sunRes.notification.message}`,
      /\b(buy|sell|signal|signals|financial advice|profit guaranteed)\b/i
    );
    createdNotificationIds.push(sunRes.notification.id);
    assert.equal(sentPushCalls.length, 1);

    // Repeat call on same Sunday deduplicates
    const sunDup = await sendSundayPlanningReminderForUser(user.id, {
      now: new Date('2026-12-13T18:10:00Z'),
    });
    assert.equal(sunDup.deduplicated, true);
  });

  await t.test('4. Users in different timezones receive the reminder on the correct local day', async () => {
    const userTokyo = await createTestUser('tz_tokyo', { timezone: 'Asia/Tokyo' });
    const userLagos = await createTestUser('tz_lagos', { timezone: 'Africa/Lagos' });
    const userNy = await createTestUser('tz_ny', { timezone: 'America/New_York' });

    // Instant 1: 2026-12-06T23:05:00Z -> Tokyo is already Monday 2026-12-07 08:05 JST (weekday 1)!
    // Meanwhile New York is Sunday 2026-12-06 18:05 EST (weekday 0), Lagos is Monday 00:05 WAT.
    const tokyoMonMorningUtc = new Date('2026-12-06T23:05:00Z');
    assert.equal(getUserLocalClock(tokyoMonMorningUtc, 'Asia/Tokyo').weekday, 1);
    assert.equal(getUserLocalClock(tokyoMonMorningUtc, 'America/New_York').weekday, 0);

    const t1 = await sendDailyJournalReminderForUser(userTokyo.id, { now: tokyoMonMorningUtc });
    const n1 = await sendDailyJournalReminderForUser(userNy.id, { now: tokyoMonMorningUtc });
    const l1 = await sendDailyJournalReminderForUser(userLagos.id, { now: tokyoMonMorningUtc });

    assert.ok(t1?.notification?.id, 'Tokyo user must receive Monday morning reminder at 23:05Z Sunday');
    createdNotificationIds.push(t1.notification.id);
    assert.equal(t1.notification.metadata.localDate, '2026-12-07');
    assert.equal(n1.skipped, true);
    assert.equal(n1.reason, 'INACTIVE_REMINDER_DAY');
    assert.equal(l1.skipped, true);
    assert.equal(l1.reason, 'OUTSIDE_SCHEDULE_WINDOW');

    // Instant 2: 2026-12-11T07:05:00Z -> Lagos is Friday 08:05 WAT; NY is Friday 02:05 EST; Tokyo is Friday 16:05 JST
    const lagosFriMorningUtc = new Date('2026-12-11T07:05:00Z');
    const l2 = await sendDailyJournalReminderForUser(userLagos.id, { now: lagosFriMorningUtc });
    const n2 = await sendDailyJournalReminderForUser(userNy.id, { now: lagosFriMorningUtc });
    assert.ok(l2?.notification?.id);
    createdNotificationIds.push(l2.notification.id);
    assert.equal(l2.notification.metadata.localDate, '2026-12-11');
    assert.equal(n2.skipped, true);
    assert.equal(n2.reason, 'OUTSIDE_SCHEDULE_WINDOW');

    // Instant 3: 2026-12-11T13:05:00Z -> NY is Friday 08:05 EST (still Friday!); Tokyo is 22:05 Friday
    const nyFriMorningUtc = new Date('2026-12-11T13:05:00Z');
    const n3 = await sendDailyJournalReminderForUser(userNy.id, { now: nyFriMorningUtc });
    assert.ok(n3?.notification?.id);
    createdNotificationIds.push(n3.notification.id);
    assert.equal(n3.notification.metadata.localDate, '2026-12-11');

    // Instant 4: 2026-12-11T23:05:00Z -> Tokyo is already Saturday 2026-12-12 08:05 JST (weekend!) -> skipped
    const tokyoSatMorningUtc = new Date('2026-12-11T23:05:00Z');
    assert.equal(getUserLocalClock(tokyoSatMorningUtc, 'Asia/Tokyo').weekday, 6);
    const tSat = await sendDailyJournalReminderForUser(userTokyo.id, { now: tokyoSatMorningUtc });
    assert.equal(tSat.skipped, true);
    assert.equal(tSat.reason, 'INACTIVE_REMINDER_DAY');
  });

  await t.test('5. Quiet hours suppress reminders with zero delayed catch-up after quiet hours end', async () => {
    const user = await createTestUser('quiet_nocatchup', { timezone: 'UTC' });
    const token = signJwt(user);

    // Reminder scheduled at 06:50 inside 22:00-07:00 quiet hours
    const prefRes = await request(app)
      .put('/api/notifications/preferences')
      .set('Authorization', `Bearer ${token}`)
      .send({
        timezone: 'UTC',
        quietHoursEnabled: true,
        quietHoursStart: '22:00',
        quietHoursEnd: '07:00',
        dailyReminderTime: '06:50',
        sundayPlanningReminderEnabled: true,
        sundayPlanningReminderTime: '23:00',
      });
    assert.equal(prefRes.status, 200);
    sentPushCalls.length = 0;

    // Test ticks during quiet hours AND right after quiet hours end (07:00, 07:02, 07:10, 08:00) on Monday 2026-12-21
    const mondayTicks = [
      '2026-12-21T06:50:00Z',
      '2026-12-21T06:55:00Z',
      '2026-12-21T07:00:00Z',
      '2026-12-21T07:02:00Z',
      '2026-12-21T07:10:00Z',
      '2026-12-21T08:00:00Z',
    ];
    for (const iso of mondayTicks) {
      const res = await sendDailyJournalReminderForUser(user.id, { now: new Date(iso) });
      assert.equal(res.skipped, true, `Tick ${iso} must not create delayed catch-up reminder`);
    }

    // Sunday planning scheduled inside quiet hours (23:00 inside 22:00-07:00) also does not catch up
    const sunDuringQuiet = await sendSundayPlanningReminderForUser(user.id, {
      now: new Date('2026-12-20T23:05:00Z'),
    });
    assert.equal(sunDuringQuiet.skipped, true);
    assert.equal(sunDuringQuiet.reason, 'QUIET_HOURS_SUPPRESSED');

    assert.equal(sentPushCalls.length, 0);
    assert.equal(
      await prisma.notification.count({ where: { targetUsers: { has: user.id } } }),
      0
    );

    // Moving dailyReminderTime to 07:00 (when quiet hours end at 07:00) delivers normally on Tuesday
    await request(app)
      .put('/api/notifications/preferences')
      .set('Authorization', `Bearer ${token}`)
      .send({ dailyReminderTime: '07:00' });

    const tueAtSeven = await sendDailyJournalReminderForUser(user.id, {
      now: new Date('2026-12-22T07:05:00Z'),
    });
    assert.ok(tueAtSeven?.notification?.id);
    createdNotificationIds.push(tueAtSeven.notification.id);
  });

  await t.test('6. Cron retries, concurrent workers, DST fallback transition & singleton scheduler prevent duplicates', async () => {
    // Verify singleton scheduler init never registers duplicate cron tasks
    stopDailyReminderScheduler();
    const task1 = initDailyReminderScheduler();
    const task2 = initDailyReminderScheduler();
    assert.strictEqual(task1, task2, 'initDailyReminderScheduler must reuse singleton cron task');
    assert.equal(isDailyReminderSchedulerRunning(), true);
    stopDailyReminderScheduler();
    assert.equal(isDailyReminderSchedulerRunning(), false);

    // Concurrent workers race on Monday 2026-12-28 08:05 UTC
    const workerUser = await createTestUser('concurrent', { timezone: 'UTC' });
    sentPushCalls.length = 0;

    const monTs = new Date('2026-12-28T08:05:00Z');
    const raceResults = await Promise.all(
      [1, 2, 3, 4, 5, 6].map(() => sendDailyJournalReminderForUser(workerUser.id, { now: monTs }))
    );
    const createdOnes = raceResults.filter((r) => !r.skipped && !r.deduplicated);
    assert.equal(createdOnes.length, 1, 'Strictly 1 notification created under 6 concurrent workers');
    createdNotificationIds.push(createdOnes[0].notification.id);

    // Cron retry calls later within the same window (08:09 and 08:13 UTC)
    const r1 = await sendDailyJournalReminderForUser(workerUser.id, {
      now: new Date('2026-12-28T08:09:00Z'),
    });
    const r2 = await sendDailyJournalReminderForUser(workerUser.id, {
      now: new Date('2026-12-28T08:13:00Z'),
    });
    assert.equal(r1.deduplicated, true);
    assert.equal(r2.deduplicated, true);
    assert.equal(sentPushCalls.length, 1);

    // DST Fall-Back repeated local hour in America/New_York on 2026-11-01 (Sunday 01:00 repeated EDT -> EST)
    const dstUser = await createTestUser('dst_ny', { timezone: 'America/New_York' });
    const dstToken = signJwt(dstUser);
    await request(app)
      .put('/api/notifications/preferences')
      .set('Authorization', `Bearer ${dstToken}`)
      .send({
        timezone: 'America/New_York',
        dailyReminderDays: [0, 1, 2, 3, 4, 5],
        dailyReminderTime: '01:30',
      });

    // Verify DST-safe 25-hour local day bounds on fall-back date
    const { start, end } = buildLocalDateBoundsUtc(
      new Date('2026-11-01T12:00:00Z'),
      'America/New_York'
    );
    assert.equal(end.getTime() - start.getTime(), 25 * 60 * 60 * 1000);

    // 05:35Z = 01:35 EDT (first occurrence); 06:35Z = 01:35 EST (repeated occurrence 1 hour later)
    const edtOccurrence = await sendDailyJournalReminderForUser(dstUser.id, {
      now: new Date('2026-11-01T05:35:00Z'),
    });
    assert.ok(edtOccurrence?.notification?.id);
    createdNotificationIds.push(edtOccurrence.notification.id);

    const estRepeatedHour = await sendDailyJournalReminderForUser(dstUser.id, {
      now: new Date('2026-11-01T06:35:00Z'),
    });
    assert.equal(
      estRepeatedHour.deduplicated,
      true,
      'Repeated wall-clock hour during DST fall-back must not create a second daily reminder'
    );
  });

  await t.test('7. Changing notification preferences takes effect immediately for future scheduled reminders', async () => {
    const user = await createTestUser('immediate_pref', { timezone: 'UTC' });
    const token = signJwt(user);

    // Toggle dailyReminderEnabled off -> next tick immediately skips
    const offRes = await request(app)
      .put('/api/notifications/preferences')
      .set('Authorization', `Bearer ${token}`)
      .send({ dailyReminderEnabled: false });
    assert.equal(offRes.status, 200);
    assert.equal(offRes.body.preferences.dailyReminderEnabled, false);

    const skippedOff = await sendDailyJournalReminderForUser(user.id, {
      now: new Date('2026-12-07T08:05:00Z'),
    });
    assert.equal(skippedOff.skipped, true);
    assert.equal(skippedOff.reason, 'DAILY_REMINDER_DISABLED');

    // Re-enable, set active days to Tue-Fri [2, 3, 4, 5] and time 10:00
    const customRes = await request(app)
      .put('/api/notifications/preferences')
      .set('Authorization', `Bearer ${token}`)
      .send({
        dailyReminderEnabled: true,
        dailyReminderDays: [2, 3, 4, 5],
        dailyReminderTime: '10:00',
      });
    assert.equal(customRes.status, 200);
    assert.deepEqual(customRes.body.preferences.dailyReminderDays, [2, 3, 4, 5]);
    assert.equal(customRes.body.preferences.dailyReminderTime, '10:00');

    // Monday 10:05 now skips immediately; Tuesday 08:05 skips; Tuesday 10:05 dispatches
    const mon10 = await sendDailyJournalReminderForUser(user.id, {
      now: new Date('2026-12-07T10:05:00Z'),
    });
    assert.equal(mon10.skipped, true);
    assert.equal(mon10.reason, 'INACTIVE_REMINDER_DAY');

    const tue08 = await sendDailyJournalReminderForUser(user.id, {
      now: new Date('2026-12-08T08:05:00Z'),
    });
    assert.equal(tue08.skipped, true);
    assert.equal(tue08.reason, 'OUTSIDE_SCHEDULE_WINDOW');

    const tue10 = await sendDailyJournalReminderForUser(user.id, {
      now: new Date('2026-12-08T10:05:00Z'),
    });
    assert.ok(tue10?.notification?.id);
    createdNotificationIds.push(tue10.notification.id);

    const loaded = await getOrCreateNotificationPreference(user.id);
    assert.deepEqual(loaded.dailyReminderDays, [2, 3, 4, 5]);
  });

  await t.test('8. Existing cohort, AI, prop-firm, support, billing, and security notifications are unaffected', async () => {
    const mentor = await createTestUser('nonreg_mentor', { role: 'MENTOR', timezone: 'UTC' });
    const trader = await createTestUser('nonreg_trader', { role: 'TRADER', timezone: 'UTC' });

    const group = await prisma.mentorGroup.create({
      data: {
        name: `NonReg Cohort ${suffix}`,
        academyName: 'NonReg Academy',
        mentorId: mentor.id,
        students: {
          create: {
            studentId: trader.id,
            status: 'ACTIVE',
          },
        },
      },
    });
    createdGroupIds.push(group.id);

    const announcement = await prisma.cohortAnnouncement.create({
      data: {
        mentorId: mentor.id,
        mentorGroupId: group.id,
        title: `Weekend Prep ${suffix}`,
        content: 'Agenda for next week.',
        status: 'PUBLISHED',
        publishedAt: new Date('2026-12-12T10:00:00Z'),
      },
    });

    const acc = await prisma.tradingAccount.create({
      data: {
        userId: trader.id,
        name: `NonReg Prop ${suffix}`,
        startingBalance: 50000,
        currentBalance: 48000,
        accountType: 'PROP_FIRM',
        accountCategory: 'PROP_FIRM',
        isPropFirmAccount: true,
      },
    });
    createdAccountIds.push(acc.id);

    const ticket = await prisma.contactMessage.create({
      data: {
        userId: trader.id,
        name: trader.name,
        email: trader.email,
        subject: `Support Ticket ${suffix}`,
        message: 'Question about timezone settings.',
        status: 'OPEN',
      },
    });
    createdContactIds.push(ticket.id);

    // Saturday morning: daily reminder skips, while all other notification families continue working
    const satMorning = new Date('2026-12-12T08:05:00Z');
    const dailyOnSat = await sendDailyJournalReminderForUser(trader.id, { now: satMorning });
    assert.equal(dailyOnSat.skipped, true);

    const [cohortRes, aiRes, propRes, supportReplyRes, billingRes, securityRes] = await Promise.all([
      notifyCohortAnnouncementPublished({
        cohortId: group.id,
        actorId: mentor.id,
        actorRole: 'MENTOR',
        announcement,
        actorName: mentor.name,
      }),
      notifyAiTradeReviewCompleted({
        userId: trader.id,
        requestId: `ai_${suffix}`,
        tradeId: `tr_${suffix}`,
        pair: 'EURUSD',
      }),
      notifyPropFirmRuleViolation({
        userId: trader.id,
        tradingAccountId: acc.id,
        ruleTitle: 'Daily Drawdown Guard',
        violationId: `viol_${suffix}`,
      }),
      contactService.addReply(ticket.id, mentor.id, 'Here is your timezone update.'),
      notifyBillingPaymentStatus({
        userId: trader.id,
        reference: `bill_${suffix}`,
        status: 'SUCCEEDED',
        planName: 'PRO',
      }),
      notifySecurityNewLogin({
        userId: trader.id,
        sessionKey: `sec_${suffix}`,
        userAgentLabel: 'Chrome on Windows',
      }),
    ]);

    assert.equal(cohortRes.notified, 1);
    assert.ok(aiRes?.notification?.id);
    assert.ok(propRes?.notification?.id);
    assert.equal(supportReplyRes.type, 'THREAD');
    assert.ok(billingRes?.notification?.id);
    assert.ok(securityRes?.notification?.id);
    createdNotificationIds.push(aiRes.notification.id, propRes.notification.id, billingRes.notification.id, securityRes.notification.id);

    // Allow micro-delay for contactService async support notification persist
    await new Promise((resolve) => setTimeout(resolve, 150));

    const traderNotifs = await prisma.notification.findMany({
      where: { targetUsers: { has: trader.id } },
      select: { id: true, type: true },
    });
    for (const n of traderNotifs) createdNotificationIds.push(n.id);

    const types = new Set(traderNotifs.map((n) => n.type));
    assert.equal(types.has('DAILY_JOURNAL_REMINDER'), false);
    assert.equal(types.has('COHORT_ANNOUNCEMENT_PUBLISHED'), true);
    assert.equal(types.has('AI_TRADE_REVIEW_COMPLETED'), true);
    assert.equal(types.has('PROP_FIRM_RULE_VIOLATION'), true);
    assert.equal(types.has('SUPPORT_REPLY'), true);
    assert.equal(types.has('BILLING_PAYMENT_SUCCEEDED'), true);
    assert.equal(types.has('SECURITY_NEW_LOGIN'), true);
  });
});
