const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const express = require('express');
const cookieParser = require('cookie-parser');
const request = require('supertest');
const jwt = require('jsonwebtoken');

// Safety barrier: always bind this test suite to isolated local test DB & mock transports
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
  process.env.NOTIFICATION_PUSH_DRY_RUN = 'true';
})();

const prisma = require('../src/config/prisma');
const feedbackSurveyRoutes = require('../src/routes/feedbackSurveyRoutes');
const adminRoutes = require('../src/routes/adminRoutes');
const {
  getPendingSurveyForUser,
  dispatchScheduledSurveyInvites,
} = require('../src/services/feedbackSurveyService');
const { classifySurveyThemes } = require('../src/services/feedbackSurveyDefinitions');

const buildTestApp = () => {
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());
  app.use('/api/surveys', feedbackSurveyRoutes);
  app.use('/api/admin', adminRoutes);
  app.use((err, req, res, _next) => {
    res.status(err.statusCode || 500).json({ message: err.message || 'Server error' });
  });
  return app;
};

const signJwt = (user, extra = {}) => {
  const secret = process.env.JWT_SECRET || 'dev_test_secret_not_prod';
  if (!process.env.JWT_SECRET) process.env.JWT_SECRET = secret;
  return jwt.sign(
    { userId: user.id, tokenVersion: user.tokenVersion || 0, ...extra },
    secret,
    { expiresIn: '2h' }
  );
};

test('User Feedback Survey System - Timing, 12h Snooze, Idempotency, Classification, Invites, & Admin RBAC', async (t) => {
  const app = buildTestApp();
  const suffix = `${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const createdUserIds = [];

  const createUser = async ({
    role = 'TRADER',
    onboardingCompleted = true,
    hoursOld = 0,
    emailVerified = true,
    plan = 'FREE',
  } = {}) => {
    const createdAt = new Date(Date.now() - hoursOld * 60 * 60 * 1000);
    const email = `survey_test_${role.toLowerCase()}_${suffix}_${createdUserIds.length}@example.com`;
    const user = await prisma.user.create({
      data: {
        name: `Test ${role} ${createdUserIds.length}`,
        email,
        passwordHash: '$2b$10$invalidhashjustfortesting000000000000000000000000000',
        role,
        onboardingCompleted,
        emailVerified,
        subscriptionPlan: plan,
        createdAt,
      },
    });
    createdUserIds.push(user.id);
    return user;
  };

  t.after(async () => {
    if (createdUserIds.length > 0) {
      await prisma.notification.deleteMany({
        where: {
          OR: createdUserIds.map((uid) => ({
            idempotencyKey: { startsWith: 'feedback_survey_invite_', endsWith: `_${uid}` },
          })),
        },
      });
      await prisma.auditLog.deleteMany({
        where: { adminId: { in: createdUserIds } },
      });
      await prisma.user.deleteMany({
        where: { id: { in: createdUserIds } },
      });
    }
    await prisma.$disconnect();
  });

  // Shared privileged and regular test users
  const traderUser = await createUser({ role: 'TRADER', hoursOld: 28, plan: 'PRO' });
  const supportUser = await createUser({ role: 'SUPPORT', hoursOld: 200 });
  const adminUser = await createUser({ role: 'ADMIN', hoursOld: 200 });
  const superAdminUser = await createUser({ role: 'SUPER_ADMIN', hoursOld: 200 });

  await t.test('1. Timing & Role Eligibility for NEW_USER and INACTIVE_USER surveys', async () => {
    const brandNew = await createUser({ role: 'TRADER', hoursOld: 2 });
    const brandNewRes = await request(app)
      .get('/api/surveys/pending')
      .set('Authorization', `Bearer ${signJwt(brandNew)}`);
    assert.equal(brandNewRes.status, 200);
    assert.equal(brandNewRes.body.survey, null);

    const incompleteOnboarding = await createUser({
      role: 'TRADER',
      hoursOld: 28,
      onboardingCompleted: false,
    });
    const incompleteRes = await request(app)
      .get('/api/surveys/pending')
      .set('Authorization', `Bearer ${signJwt(incompleteOnboarding)}`);
    assert.equal(incompleteRes.status, 200);
    assert.equal(incompleteRes.body.survey, null);
    assert.equal(incompleteRes.body.reason, 'ONBOARDING_INCOMPLETE');

    const adminRes = await request(app)
      .get('/api/surveys/pending')
      .set('Authorization', `Bearer ${signJwt(adminUser)}`);
    assert.equal(adminRes.status, 200);
    assert.equal(adminRes.body.survey, null);
    assert.equal(adminRes.body.reason, 'INELIGIBLE_ROLE');

    const impersonatingRes = await request(app)
      .get('/api/surveys/pending')
      .set(
        'Authorization',
        `Bearer ${signJwt(traderUser, {
          isImpersonating: true,
          impersonatorId: superAdminUser.id,
          impersonatorTokenVersion: superAdminUser.tokenVersion ?? 0,
        })}`
      );
    assert.equal(impersonatingRes.status, 200);
    assert.equal(impersonatingRes.body.survey, null);
    assert.equal(impersonatingRes.body.reason, 'IMPERSONATION_SESSION');

    // 28h old trader with onboarding complete gets NEW_USER with 4 exact questions
    const eligibleNewRes = await request(app)
      .get('/api/surveys/pending')
      .set('Authorization', `Bearer ${signJwt(traderUser)}`);
    assert.equal(eligibleNewRes.status, 200);
    assert.equal(eligibleNewRes.body.survey.type, 'NEW_USER');
    assert.equal(eligibleNewRes.body.survey.questions.length, 4);
    assert.equal(eligibleNewRes.body.survey.questions[1].options.length, 6);

    // 6-day-old user with 0 trades and NEW_USER already completed gets INACTIVE_USER
    const inactiveTrader = await createUser({ role: 'TRADER', hoursOld: 144 });
    await prisma.userSurveyState.create({
      data: {
        userId: inactiveTrader.id,
        surveyType: 'NEW_USER',
        status: 'COMPLETED',
        completedAt: new Date(),
      },
    });

    const inactiveRes = await request(app)
      .get('/api/surveys/pending')
      .set('Authorization', `Bearer ${signJwt(inactiveTrader)}`);
    assert.equal(inactiveRes.status, 200);
    assert.equal(inactiveRes.body.survey.type, 'INACTIVE_USER');
    assert.equal(inactiveRes.body.survey.questions.length, 4);

    // Once user logs a trade, INACTIVE_USER no longer appears
    const acct = await prisma.tradingAccount.create({
      data: {
        userId: inactiveTrader.id,
        name: 'Gold Evaluation',
        startingBalance: 10000,
        currentBalance: 10000,
      },
    });
    await prisma.trade.create({
      data: {
        tradingAccountId: acct.id,
        pair: 'XAUUSD',
        direction: 'BUY',
      },
    });

    const afterTradeRes = await request(app)
      .get('/api/surveys/pending')
      .set('Authorization', `Bearer ${signJwt(inactiveTrader)}`);
    assert.equal(afterTradeRes.status, 200);
    assert.equal(afterTradeRes.body.survey, null);
  });

  await t.test('2. 12-hour Remind-Me-Later snooze & dismiss work on BOTH surveys', async () => {
    const token = signJwt(traderUser);

    // Snooze NEW_USER
    const beforeMs = Date.now();
    const snoozeRes = await request(app)
      .post('/api/surveys/NEW_USER/snooze')
      .set('Authorization', `Bearer ${token}`);
    assert.equal(snoozeRes.status, 200);
    assert.equal(snoozeRes.body.snoozeHours, 12);
    const snoozedUntilMs = new Date(snoozeRes.body.snoozedUntil).getTime();
    assert.ok(snoozedUntilMs >= beforeMs + 11.9 * 3600 * 1000);
    assert.ok(snoozedUntilMs <= beforeMs + 12.1 * 3600 * 1000);

    // Immediately suppressed
    const blockedRes = await request(app)
      .get('/api/surveys/pending')
      .set('Authorization', `Bearer ${token}`);
    assert.equal(blockedRes.status, 200);
    assert.equal(blockedRes.body.survey, null);
    assert.equal(blockedRes.body.reason, 'SNOOZED');

    // Direct email/notification link still opens while snoozed
    const directRes = await request(app)
      .get('/api/surveys/pending?type=NEW_USER')
      .set('Authorization', `Bearer ${token}`);
    assert.equal(directRes.status, 200);
    assert.equal(directRes.body.survey.type, 'NEW_USER');
    assert.equal(directRes.body.openedDirectly, true);

    // Reappears cleanly after 12 hours + 1 minute
    const after12h = await getPendingSurveyForUser(traderUser.id, {
      now: new Date(snoozedUntilMs + 60 * 1000),
    });
    assert.equal(after12h.survey.type, 'NEW_USER');

    // Same 12h snooze + permanent dismiss cycle on INACTIVE_USER
    const snoozeUser2 = await createUser({ role: 'TRADER', hoursOld: 144 });
    const token2 = signJwt(snoozeUser2);

    const snoozeInactiveRes = await request(app)
      .post('/api/surveys/INACTIVE_USER/snooze')
      .set('Authorization', `Bearer ${token2}`);
    assert.equal(snoozeInactiveRes.status, 200);
    assert.equal(snoozeInactiveRes.body.snoozeHours, 12);

    const inactiveBlocked = await request(app)
      .get('/api/surveys/pending')
      .set('Authorization', `Bearer ${token2}`);
    assert.equal(inactiveBlocked.body.survey, null);
    assert.equal(inactiveBlocked.body.reason, 'SNOOZED');

    const inactiveAfter12h = await getPendingSurveyForUser(snoozeUser2.id, {
      now: new Date(Date.now() + 12 * 3600 * 1000 + 60 * 1000),
    });
    assert.equal(inactiveAfter12h.survey.type, 'INACTIVE_USER');

    const dismissRes = await request(app)
      .post('/api/surveys/INACTIVE_USER/dismiss')
      .set('Authorization', `Bearer ${token2}`);
    assert.equal(dismissRes.status, 200);
    assert.equal(dismissRes.body.status, 'DISMISSED');

    const afterDismiss = await getPendingSurveyForUser(snoozeUser2.id, {
      now: new Date(Date.now() + 24 * 3600 * 1000),
    });
    assert.notEqual(afterDismiss.survey?.type, 'INACTIVE_USER');
  });

  let createdNewUserSurveyId = null;

  await t.test('3. Validation, Submission, Idempotency & Theme Classification', async () => {
    const token = signJwt(traderUser);

    // Reject unknown extra properties (.strict())
    const extraPropRes = await request(app)
      .post('/api/surveys/NEW_USER/submit')
      .set('Authorization', `Bearer ${token}`)
      .send({
        broughtYou: 'YouTube Shorts',
        mainGoal: 'Prop-firm preparation',
        role: 'SUPER_ADMIN',
      });
    assert.equal(extraPropRes.status, 400);

    // Reject invalid mainGoal option
    const badGoalRes = await request(app)
      .post('/api/surveys/NEW_USER/submit')
      .set('Authorization', `Bearer ${token}`)
      .send({
        broughtYou: 'TikTok',
        mainGoal: 'Get Free Signals',
      });
    assert.equal(badGoalRes.status, 400);

    // Valid NEW_USER submission
    const submitRes = await request(app)
      .post('/api/surveys/NEW_USER/submit')
      .set('Authorization', `Bearer ${token}`)
      .send({
        broughtYou: 'YouTube Shorts',
        mainGoal: 'Prop-firm preparation',
        signupHesitation: 'Worried about the monthly pricing on the pro plan',
        firstWeekImprovement: 'Add MT5 auto-sync tutorial for funded accounts',
        submittedVia: 'EMAIL_LINK',
      });
    assert.equal(submitRes.status, 201);
    assert.equal(submitRes.body.alreadySubmitted, false);
    createdNewUserSurveyId = submitRes.body.response.id;

    // Verify persisted DB record + themes + acquisition source
    const saved = await prisma.feedbackSurveyResponse.findUnique({
      where: { id: createdNewUserSurveyId },
    });
    assert.equal(saved.acquisitionSource, 'YouTube Shorts');
    assert.equal(saved.primaryGoal, 'Prop-firm preparation');
    assert.ok(saved.themes.includes('PRICING_CONCERN'));
    assert.ok(saved.themes.includes('MISSING_FEATURE'));

    // Duplicate double-submit returns idempotent 200 without creating a second row
    const dupRes = await request(app)
      .post('/api/surveys/NEW_USER/submit')
      .set('Authorization', `Bearer ${token}`)
      .send({
        broughtYou: 'Instagram',
        mainGoal: 'Trading discipline',
      });
    assert.equal(dupRes.status, 200);
    assert.equal(dupRes.body.alreadySubmitted, true);

    const rowCount = await prisma.feedbackSurveyResponse.count({
      where: { userId: traderUser.id, surveyType: 'NEW_USER' },
    });
    assert.equal(rowCount, 1);

    // Completed direct link check
    const completedDirect = await request(app)
      .get('/api/surveys/pending?type=NEW_USER')
      .set('Authorization', `Bearer ${token}`);
    assert.equal(completedDirect.status, 200);
    assert.equal(completedDirect.body.survey, null);
    assert.equal(completedDirect.body.alreadyCompleted, true);

    // INACTIVE_USER submission & classifier checks
    const inactiveSubmitUser = await createUser({ role: 'TRADER', hoursOld: 140 });
    const inactiveRes = await request(app)
      .post('/api/surveys/INACTIVE_USER/submit')
      .set('Authorization', `Bearer ${signJwt(inactiveSubmitUser)}`)
      .send({
        stoppedGettingStarted: '=CMD("calc") Couldn\'t figure out how to start',
        expectedFirstAction: 'Import my MT4 trades',
        unclearOrDifficult: 'Confused about where to add my account',
        returnValue: 'A quick onboarding walkthrough video',
      });
    assert.equal(inactiveRes.status, 201);
    const savedInactive = await prisma.feedbackSurveyResponse.findUnique({
      where: { id: inactiveRes.body.response.id },
    });
    assert.equal(savedInactive.primaryTheme, 'ONBOARDING_FRICTION');

    // Positive smooth classification check
    const positiveClassification = classifySurveyThemes('NEW_USER', {
      broughtYou: 'YouTube',
      mainGoal: 'Trading discipline',
      signupHesitation: 'Nothing — signup felt smooth',
      firstWeekImprovement: 'Everything felt easy so far',
    });
    assert.equal(positiveClassification.primaryTheme, 'POSITIVE_SMOOTH');
  });

  await t.test('4. Scheduled Invite Dispatcher (24-36h & 5-7d zero-trade windows, zero duplicates)', async () => {
    const inviteNewUser = await createUser({
      role: 'TRADER',
      hoursOld: 26,
      emailVerified: true,
    });
    const inviteInactiveUser = await createUser({
      role: 'TRADER',
      hoursOld: 140,
      emailVerified: true,
    });
    const activeOldUser = await createUser({
      role: 'TRADER',
      hoursOld: 140,
      emailVerified: true,
    });
    const acct = await prisma.tradingAccount.create({
      data: {
        userId: activeOldUser.id,
        name: 'Live Forex',
        startingBalance: 5000,
        currentBalance: 5000,
      },
    });
    await prisma.trade.create({
      data: { tradingAccountId: acct.id, pair: 'EURUSD', direction: 'BUY' },
    });

    const firstSweep = await dispatchScheduledSurveyInvites({ sendEmails: true });
    assert.ok(firstSweep.newUserNotified >= 1);
    assert.ok(firstSweep.inactiveUserNotified >= 1);

    const [newState, inactiveState, activeInactiveState, newNotif, inactiveNotif] =
      await Promise.all([
        prisma.userSurveyState.findUnique({
          where: { userId_surveyType: { userId: inviteNewUser.id, surveyType: 'NEW_USER' } },
        }),
        prisma.userSurveyState.findUnique({
          where: {
            userId_surveyType: { userId: inviteInactiveUser.id, surveyType: 'INACTIVE_USER' },
          },
        }),
        prisma.userSurveyState.findUnique({
          where: {
            userId_surveyType: { userId: activeOldUser.id, surveyType: 'INACTIVE_USER' },
          },
        }),
        prisma.notification.findUnique({
          where: { idempotencyKey: `feedback_survey_invite_NEW_USER_${inviteNewUser.id}` },
        }),
        prisma.notification.findUnique({
          where: {
            idempotencyKey: `feedback_survey_invite_INACTIVE_USER_${inviteInactiveUser.id}`,
          },
        }),
      ]);

    assert.ok(newState?.inviteNotificationAt);
    assert.ok(newState?.inviteEmailSentAt);
    assert.ok(inactiveState?.inviteNotificationAt);
    assert.ok(inactiveState?.inviteEmailSentAt);
    assert.equal(activeInactiveState, null);
    assert.equal(newNotif.actionUrl, '/dashboard?survey=NEW_USER');
    assert.equal(inactiveNotif.actionUrl, '/dashboard?survey=INACTIVE_USER');

    // Second sweep immediately sends 0 invites for these already-invited users
    const secondSweep = await dispatchScheduledSurveyInvites({ sendEmails: true });
    assert.equal(secondSweep.newUserNotified, 0);
    assert.equal(secondSweep.inactiveUserNotified, 0);
  });

  await t.test('5. Security, Admin RBAC, Manual Theme Tagging & Formula-Safe CSV Export', async () => {
    // Unauthenticated denied
    const unauthUserRes = await request(app).get('/api/surveys/pending');
    assert.equal(unauthUserRes.status, 401);

    const unauthAdminRes = await request(app).get('/api/admin/support/surveys');
    assert.equal(unauthAdminRes.status, 401);

    // Trader denied from admin survey endpoints
    const traderToken = signJwt(traderUser);
    const traderAdminGet = await request(app)
      .get('/api/admin/support/surveys')
      .set('Authorization', `Bearer ${traderToken}`);
    assert.equal(traderAdminGet.status, 403);

    const traderAdminPut = await request(app)
      .put(`/api/admin/support/surveys/${createdNewUserSurveyId}`)
      .set('Authorization', `Bearer ${traderToken}`)
      .send({ reviewStatus: 'ACTIONED' });
    assert.equal(traderAdminPut.status, 403);

    const traderExport = await request(app)
      .get('/api/admin/support/surveys/export')
      .set('Authorization', `Bearer ${traderToken}`);
    assert.equal(traderExport.status, 403);

    // SUPPORT, ADMIN, SUPER_ADMIN allowed & DTO has zero secret fields
    for (const staff of [supportUser, adminUser, superAdminUser]) {
      const staffRes = await request(app)
        .get('/api/admin/support/surveys')
        .set('Authorization', `Bearer ${signJwt(staff)}`);
      assert.equal(staffRes.status, 200);
      assert.ok(Array.isArray(staffRes.body.responses));
      assert.ok(staffRes.body.responses.length >= 2);
      const sampleUser = staffRes.body.responses[0].user;
      assert.equal(sampleUser.passwordHash, undefined);
      assert.equal(sampleUser.tokenVersion, undefined);
      assert.equal(sampleUser.passwordResetTokenHash, undefined);
    }

    // Reject nested Prisma injection / unknown keys on admin PUT
    const adminToken = signJwt(adminUser);
    const nestedInjection = await request(app)
      .put(`/api/admin/support/surveys/${createdNewUserSurveyId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        reviewStatus: 'REVIEWED',
        user: { update: { role: 'SUPER_ADMIN' } },
      });
    assert.equal(nestedInjection.status, 400);

    // Valid manual theme update + AuditLog verification
    const validUpdate = await request(app)
      .put(`/api/admin/support/surveys/${createdNewUserSurveyId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        primaryTheme: 'PROP_FIRM_NEEDS',
        themes: ['PROP_FIRM_NEEDS', 'MISSING_FEATURE'],
        reviewStatus: 'ACTIONED',
        staffNote: 'Added to onboarding MT5 prop video checklist.',
      });
    assert.equal(validUpdate.status, 200);
    assert.equal(validUpdate.body.primaryTheme, 'PROP_FIRM_NEEDS');
    assert.equal(validUpdate.body.themeSource, 'MANUAL');
    assert.equal(validUpdate.body.reviewStatus, 'ACTIONED');

    const auditEntry = await prisma.auditLog.findFirst({
      where: {
        adminId: adminUser.id,
        action: 'UPDATE_FEEDBACK_SURVEY',
        resourceId: createdNewUserSurveyId,
      },
    });
    assert.ok(auditEntry);

    // CSV Export formula injection neutralization check
    const csvRes = await request(app)
      .get('/api/admin/support/surveys/export')
      .set('Authorization', `Bearer ${signJwt(superAdminUser)}`);
    assert.equal(csvRes.status, 200);
    assert.match(csvRes.headers['content-type'], /text\/csv/);
    assert.ok(csvRes.text.includes("'=CMD"));
  });
});
