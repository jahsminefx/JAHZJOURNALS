const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const express = require('express');
const request = require('supertest');

// Strict local test DB guard before loading Prisma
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
const {
  setPushTransport,
  resetPushTransport,
} = require('../src/services/pushNotificationService');
const {
  dispatchAlertToUser,
  processEconomicAlerts,
  processActualUpdateBatch,
} = require('../src/services/economicAlertService');
const { createCanonicalHostMiddleware } = require('../src/middleware/canonicalHostMiddleware');

test('Economic Alert Anti-Spam Batching, Calm Copy & Canonical Host Redirect Suite', async (t) => {
  const suffix = `${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const createdUserIds = [];
  const createdNotificationIds = [];
  const sentPushCalls = [];

  setPushTransport(async (sub, data) => {
    sentPushCalls.push({ endpoint: sub.endpoint, payload: JSON.parse(data) });
    return { statusCode: 201 };
  });

  const makeTestUser = async (label) => {
    const user = await prisma.user.create({
      data: {
        email: `econ_antispam_${label}_${suffix}@jahzjournal.test`,
        name: `Econ ${label}`,
        passwordHash: 'hashed_test_only',
        role: 'TRADER',
        timezone: 'UTC',
      },
    });
    createdUserIds.push(user.id);
    await prisma.pushSubscription.create({
      data: {
        userId: user.id,
        endpoint: `https://push.test.local/${label}/${suffix}`,
        p256dh: `p256_${label}`,
        auth: `auth_${label}`,
        deviceLabel: `Android Chrome (${label})`,
      },
    });
    await prisma.economicNewsAlertPreference.create({
      data: {
        userId: user.id,
        isEnabled: true,
        currencies: ['USD'],
        impactLevels: ['HIGH'],
        leadTimesMinutes: [30],
        notifyOnRelease: true,
        notifyOnRevision: true,
      },
    });
    return user;
  };

  t.after(async () => {
    resetPushTransport();
    if (createdNotificationIds.length > 0) {
      await prisma.notification.deleteMany({ where: { id: { in: createdNotificationIds } } });
    }
    if (createdUserIds.length > 0) {
      await prisma.economicNewsAlertLog.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.notification.deleteMany({ where: { targetUsers: { hasSome: createdUserIds } } });
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
  });

  await t.test('1. Multiple simultaneous USD CPI events produce 1 calm grouped push, 1 Notification, and 0 duplicates on retry', async () => {
    const user = await makeTestUser('cpi_batch');
    sentPushCalls.length = 0;

    const now = new Date('2026-12-16T14:00:00Z');
    const cpiSlot = new Date('2026-12-16T14:30:00Z').toISOString();
    const events = [
      { title: `CPI m/m ${suffix}`, country: 'USD', impact: 'High', date: cpiSlot },
      { title: `CPI y/y ${suffix}`, country: 'USD', impact: 'High', date: cpiSlot },
      { title: `Core CPI m/m ${suffix}`, country: 'USD', impact: 'High', date: cpiSlot },
    ];

    const first = await processEconomicAlerts(now, { userIds: [user.id], events });
    assert.equal(first.dispatchedAlerts, 2, '1 grouped alert delivered across 2 channels (IN_APP + PUSH)');
    assert.equal(sentPushCalls.length, 1, 'Must send strictly 1 push notification instead of a 3-push burst');

    const push = sentPushCalls[0].payload;
    assert.equal(push.title, 'Upcoming USD Calendar (3 Events)');
    assert.match(push.body, /other USD releases scheduled in 30 minutes\./);
    assert.doesNotMatch(push.title, /Economic Alert:/i);
    assert.doesNotMatch(push.body, /\bHIGH\b/);
    assert.equal(push.requireInteraction, false);

    const inAppNotifs = await prisma.notification.findMany({
      where: { targetUsers: { has: user.id } },
    });
    assert.equal(inAppNotifs.length, 1);
    createdNotificationIds.push(inAppNotifs[0].id);

    const logs = await prisma.economicNewsAlertLog.findMany({
      where: { userId: user.id, channel: 'IN_APP' },
    });
    assert.equal(logs.length, 3, 'All 3 events must be logged individually for deduplication');

    // Immediate repeat sweep must produce zero extra notifications or pushes
    sentPushCalls.length = 0;
    const retry = await processEconomicAlerts(new Date(now.getTime() + 60 * 1000), {
      userIds: [user.id],
      events,
    });
    assert.equal(retry.dispatchedAlerts, 0);
    assert.equal(sentPushCalls.length, 0);
  });

  await t.test('2. Single economic event uses calm copy without ALL-CAPS severity or Alert prefix', async () => {
    const user = await makeTestUser('single_calm');
    sentPushCalls.length = 0;

    const res = await dispatchAlertToUser({
      user,
      preference: { isEnabled: true, currencies: ['USD'], impactLevels: ['HIGH'] },
      event: {
        title: `FOMC Statement ${suffix}`,
        country: 'USD',
        impact: 'High',
        date: new Date('2026-12-16T19:00:00Z').toISOString(),
      },
      matchResult: {
        eventCurrency: 'USD',
        eventImpact: 'HIGH',
        matchedCurrencies: ['USD'],
        matchedPairs: ['EURUSD'],
      },
      leadMinutes: 30,
    });

    assert.ok(res.some((r) => r.channel === 'PUSH' && r.success));
    assert.equal(sentPushCalls.length, 1);
    assert.equal(sentPushCalls[0].payload.title, 'Upcoming USD Calendar Event');
    assert.equal(
      sentPushCalls[0].payload.body,
      `FOMC Statement ${suffix} is scheduled in 30 minutes. Open Calendar to review.`
    );
    assert.doesNotMatch(sentPushCalls[0].payload.body, /\bHIGH\b/);

    const notif = await prisma.notification.findFirst({ where: { targetUsers: { has: user.id } } });
    if (notif) createdNotificationIds.push(notif.id);
  });

  await t.test('3. Simultaneous actual-release updates batch into 1 push per user', async () => {
    const user = await makeTestUser('actual_batch');
    sentPushCalls.length = 0;

    const releaseTime = new Date('2026-12-16T14:30:00Z').toISOString();
    const batch = [
      { title: `CPI m/m Actual ${suffix}`, country: 'USD', impact: 'High', date: releaseTime, actual: '0.3%' },
      { title: `CPI y/y Actual ${suffix}`, country: 'USD', impact: 'High', date: releaseTime, actual: '2.9%' },
      { title: `Core CPI Actual ${suffix}`, country: 'USD', impact: 'High', date: releaseTime, actual: '0.2%' },
    ];

    const res = await processActualUpdateBatch(batch);
    assert.ok(res.sent >= 1);

    const userPushes = sentPushCalls.filter((c) => c.endpoint.includes('actual_batch'));
    assert.equal(userPushes.length, 1, 'User must receive 1 grouped actual-release push');
    assert.equal(userPushes[0].payload.title, 'Calendar Releases: USD');
    assert.match(userPushes[0].payload.body, /and 2 other actual figures posted/);

    // Repeat call with identical batch must deduplicate
    sentPushCalls.length = 0;
    await processActualUpdateBatch(batch);
    const repeatUserPushes = sentPushCalls.filter((c) => c.endpoint.includes('actual_batch'));
    assert.equal(repeatUserPushes.length, 0);
  });

  await t.test('4. Canonical host middleware redirects www.jahzjournal.com page requests to https://jahzjournal.com cleanly', async () => {
    const app = express();
    app.use(
      createCanonicalHostMiddleware({
        canonicalOrigin: 'https://jahzjournal.com',
        redirectHosts: ['www.jahzjournal.com'],
        enabled: true,
      })
    );
    app.get('/calendar', (_req, res) => res.status(200).send('calendar'));
    app.get('/sw-push.js', (_req, res) => res.status(200).send('sw'));
    app.get('/api/health', (_req, res) => res.status(200).json({ ok: true }));
    app.post('/api/notifications/preferences', (_req, res) => res.status(200).json({ ok: true }));

    // 1. Page navigation on www -> 301 to apex https://jahzjournal.com preserving path & query
    const wwwPage = await request(app)
      .get('/calendar?view=today')
      .set('Host', 'www.jahzjournal.com');
    assert.equal(wwwPage.status, 301);
    assert.equal(wwwPage.headers.location, 'https://jahzjournal.com/calendar?view=today');

    // 2. Service worker assets and API routes are never redirected
    const wwwSw = await request(app)
      .get('/sw-push.js')
      .set('Host', 'www.jahzjournal.com');
    assert.equal(wwwSw.status, 200);

    const wwwHealth = await request(app)
      .get('/api/health')
      .set('Host', 'www.jahzjournal.com');
    assert.equal(wwwHealth.status, 200);

    const wwwApiPost = await request(app)
      .post('/api/notifications/preferences')
      .set('Host', 'www.jahzjournal.com');
    assert.equal(wwwApiPost.status, 200);

    // 3. Canonical host jahzjournal.com serves normally
    const apexPage = await request(app)
      .get('/calendar?view=today')
      .set('Host', 'jahzjournal.com');
    assert.equal(apexPage.status, 200);
  });
});
