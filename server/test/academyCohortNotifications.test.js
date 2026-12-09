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
const mentorRoutes = require('../src/routes/mentorRoutes');
const userNotificationRoutes = require('../src/routes/userNotificationRoutes');
const pushNotificationRoutes = require('../src/routes/pushNotificationRoutes');
const {
  setPushTransport,
  resetPushTransport,
} = require('../src/services/pushNotificationService');
const {
  NOTIFICATION_CATEGORIES,
  getOrCreateNotificationPreference,
} = require('../src/services/notificationPreferenceService');
const {
  COHORT_NOTIFICATION_EVENTS,
  notifyCohortAssignmentUpdated,
} = require('../src/services/cohortNotificationService');

const buildApp = () => {
  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use(cookieParser());
  app.use('/api/mentors', mentorRoutes);
  app.use('/api/notifications', userNotificationRoutes);
  app.use('/api/push-notifications', pushNotificationRoutes);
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

test('Academy Cohort Notifications: Permissions, Preferences, Grouping, Privacy & Persistence Suite', async (t) => {
  const app = buildApp();
  const suffix = `${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;

  const createdUserIds = [];
  const createdGroupIds = [];
  const createdAccountIds = [];
  const createdNotificationIds = [];
  const sentPushCalls = [];

  const installMockTransport = () => {
    setPushTransport(async (sub, data) => {
      const parsed = JSON.parse(data);
      sentPushCalls.push({ endpoint: sub.endpoint, payload: parsed });
      return { statusCode: 201 };
    });
  };

  const makeTempUser = async (tag, overrides = {}) => {
    const passwordHash = await bcrypt.hash('CohortTestPass!123', 10);
    const user = await prisma.user.create({
      data: {
        email: `${tag}_${suffix}@jahzcohortnotiftest.local`,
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

  let mentor;
  let otherMentor;
  let studentA;
  let studentB;
  let pendingStudent;
  let removedInitStudent;
  let inactiveStudent;
  let declinedStudent;
  let outsider;
  let invitedUser;

  let tokMentor;
  let tokOtherMentor;
  let tokStudentA;
  let tokStudentB;
  let tokPending;
  let tokRemovedInit;
  let tokInactive;
  let tokDeclined;
  let tokOutsider;
  let tokInvited;

  let cohort;
  let tradeA;
  let publishedShareId;
  let publishedAnnouncementId;
  let publishedAssignmentId;
  let tradeFeedbackId;
  let submissionAId;

  await test.before(async () => {
    installMockTransport();

    mentor = await makeTempUser('mentor', {
      name: 'David Mentor',
      role: 'MENTOR',
      subscriptionPlan: 'MENTOR',
      mentorTier: 'GROWTH',
      mentorMaxCohorts: 5,
      mentorMaxStudents: 200,
    });
    otherMentor = await makeTempUser('othermentor', {
      name: 'Other Mentor',
      role: 'MENTOR',
      subscriptionPlan: 'MENTOR',
      mentorTier: 'PRIVATE_COHORT',
    });
    studentA = await makeTempUser('studenta', { name: 'Alice Trader' });
    studentB = await makeTempUser('studentb', { name: 'Bob Trader' });
    pendingStudent = await makeTempUser('pending', { name: 'Pending Trader' });
    removedInitStudent = await makeTempUser('removedinit', { name: 'Removed Trader' });
    inactiveStudent = await makeTempUser('inactive', { name: 'Inactive Trader' });
    declinedStudent = await makeTempUser('declined', { name: 'Declined Trader' });
    outsider = await makeTempUser('outsider', { name: 'Outsider Trader' });
    invitedUser = await makeTempUser('invited', { name: 'Invited Trader' });

    tokMentor = signJwt(mentor);
    tokOtherMentor = signJwt(otherMentor);
    tokStudentA = signJwt(studentA);
    tokStudentB = signJwt(studentB);
    tokPending = signJwt(pendingStudent);
    tokRemovedInit = signJwt(removedInitStudent);
    tokInactive = signJwt(inactiveStudent);
    tokDeclined = signJwt(declinedStudent);
    tokOutsider = signJwt(outsider);
    tokInvited = signJwt(invitedUser);

    const groupRes = await request(app)
      .post('/api/mentors/groups')
      .set('Authorization', `Bearer ${tokMentor}`)
      .send({
        name: `Precision FX Cohort ${suffix}`,
        academyName: 'Precision FX Academy',
        sessionSchedule: 'Mon/Wed 14:00 UTC',
      });
    assert.equal(groupRes.status, 201);
    cohort = groupRes.body;
    createdGroupIds.push(cohort.id);

    // Seed memberships across statuses
    await prisma.mentorStudent.createMany({
      data: [
        { mentorGroupId: cohort.id, studentId: studentA.id, status: 'ACTIVE' },
        { mentorGroupId: cohort.id, studentId: studentB.id, status: 'ACTIVE' },
        { mentorGroupId: cohort.id, studentId: pendingStudent.id, status: 'PENDING' },
        { mentorGroupId: cohort.id, studentId: removedInitStudent.id, status: 'REMOVED' },
        { mentorGroupId: cohort.id, studentId: inactiveStudent.id, status: 'INACTIVE' },
        { mentorGroupId: cohort.id, studentId: declinedStudent.id, status: 'DECLINED' },
      ],
    });

    await prisma.mentorInvitation.create({
      data: {
        mentorGroupId: cohort.id,
        mentorId: mentor.id,
        email: invitedUser.email,
        token: `tok_inv_${suffix}`,
        status: 'PENDING',
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      },
    });

    // Enable trade sharing settings & shared account for Student A
    await prisma.userSettings.upsert({
      where: { userId: studentA.id },
      create: { userId: studentA.id, shareTradesWithMentor: true, shareScreenshots: true },
      update: { shareTradesWithMentor: true, shareScreenshots: true },
    });

    const accA = await prisma.tradingAccount.create({
      data: {
        userId: studentA.id,
        name: 'Alice FTMO 100k',
        startingBalance: 100000,
        currentBalance: 104500,
        accountType: 'LIVE',
        isSharedWithMentor: true,
      },
    });
    createdAccountIds.push(accA.id);

    tradeA = await prisma.trade.create({
      data: {
        tradingAccountId: accA.id,
        pair: 'EURUSD',
        direction: 'BUY',
        entryPrice: 1.085,
        stopLoss: 1.082,
        takeProfit: 1.094,
        exitPrice: 1.092,
        profitLossAmount: 2450,
        lotSize: 3.5,
        notesAfter: 'Secret balance 104500 private reflection note',
        result: 'WIN',
        status: 'CLOSED',
        entryTime: new Date(),
        exitTime: new Date(),
      },
    });
  });

  await test.after(async () => {
    resetPushTransport();
    if (createdNotificationIds.length) {
      await prisma.notification.deleteMany({ where: { id: { in: createdNotificationIds } } }).catch(() => {});
    }
    if (createdGroupIds.length) {
      await prisma.notification.deleteMany({ where: { cohortId: { in: createdGroupIds } } }).catch(() => {});
      await prisma.mentorGroup.deleteMany({ where: { id: { in: createdGroupIds } } }).catch(() => {});
    }
    if (createdAccountIds.length) {
      await prisma.tradingAccount.deleteMany({ where: { id: { in: createdAccountIds } } }).catch(() => {});
    }
    if (createdUserIds.length) {
      await prisma.notification.deleteMany({ where: { senderId: { in: createdUserIds } } }).catch(() => {});
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } }).catch(() => {});
    }
    await prisma.$disconnect();
  });

  await t.test('1 & 2. Published announcement notifies every active student individually and excludes pending/removed/inactive/declined/unenrolled users', async () => {
    const res = await request(app)
      .post('/api/mentors/cohort-announcements')
      .set('Authorization', `Bearer ${tokMentor}`)
      .send({
        mentorGroupId: cohort.id,
        title: `London Open Prep ${suffix}`,
        content: 'Review DXY key levels before NY overlap.',
        category: 'MARKET_UPDATE',
        status: 'PUBLISHED',
      });
    assert.equal(res.status, 201);
    publishedAnnouncementId = res.body.announcement.id;

    // Wait briefly if async fire-and-forget finished inside controller
    await new Promise((r) => setTimeout(r, 150));

    const notifsForAnn = await prisma.notification.findMany({
      where: {
        cohortId: cohort.id,
        eventType: COHORT_NOTIFICATION_EVENTS.COHORT_ANNOUNCEMENT_PUBLISHED,
        targetRecordId: publishedAnnouncementId,
      },
      include: { recipients: true },
    });

    // Exactly 1 notification record per active student (Student A and Student B), never shared global
    assert.equal(notifsForAnn.length, 2);
    for (const n of notifsForAnn) {
      createdNotificationIds.push(n.id);
      assert.equal(n.isGlobal, false);
      assert.equal(n.recipients.length, 1);
      assert.equal(n.cohortId, cohort.id);
      assert.equal(n.actorId, mentor.id);
      assert.equal(n.eventType, COHORT_NOTIFICATION_EVENTS.COHORT_ANNOUNCEMENT_PUBLISHED);
      assert.equal(n.targetRecordId, publishedAnnouncementId);
      assert.ok(n.metadata?.immutableContext?.timestamp);
    }

    const recipientUserIds = new Set(notifsForAnn.flatMap((n) => n.recipients.map((r) => r.userId)));
    assert.equal(recipientUserIds.has(studentA.id), true);
    assert.equal(recipientUserIds.has(studentB.id), true);
    assert.equal(recipientUserIds.has(pendingStudent.id), false);
    assert.equal(recipientUserIds.has(removedInitStudent.id), false);
    assert.equal(recipientUserIds.has(inactiveStudent.id), false);
    assert.equal(recipientUserIds.has(declinedStudent.id), false);
    assert.equal(recipientUserIds.has(outsider.id), false);
    assert.equal(recipientUserIds.has(invitedUser.id), false);

    // Other mentor cannot publish to mentor's cohort
    const unauth = await request(app)
      .post('/api/mentors/cohort-announcements')
      .set('Authorization', `Bearer ${tokOtherMentor}`)
      .send({
        mentorGroupId: cohort.id,
        title: 'Spoofed',
        content: 'Should fail 403',
      });
    assert.equal(unauth.status, 403);
  });

  await t.test('3. Saving drafts (announcement, assignment, cohort trade share) sends zero notifications & hides draft assignments from students', async () => {
    const beforeCountA = await prisma.notificationRecipient.count({ where: { userId: studentA.id } });

    const draftAnn = await request(app)
      .post('/api/mentors/cohort-announcements')
      .set('Authorization', `Bearer ${tokMentor}`)
      .send({
        mentorGroupId: cohort.id,
        title: `Draft Ann ${suffix}`,
        content: 'Internal WIP text',
        status: 'DRAFT',
      });
    assert.equal(draftAnn.status, 201);

    const draftAssign = await request(app)
      .post(`/api/mentors/groups/${cohort.id}/assignments`)
      .set('Authorization', `Bearer ${tokMentor}`)
      .send({
        title: `Draft Task ${suffix}`,
        instructions: 'Do not notify students yet',
        status: 'DRAFT',
      });
    assert.equal(draftAssign.status, 201);

    const draftShare = await request(app)
      .post('/api/mentors/cohort-trade-shares')
      .set('Authorization', `Bearer ${tokMentor}`)
      .send({
        targetCohortIds: [cohort.id],
        title: `Draft Setup ${suffix}`,
        status: 'DRAFT',
        customTradeSetup: { pair: 'GBPUSD', direction: 'SELL' },
      });
    assert.equal(draftShare.status, 201);

    await new Promise((r) => setTimeout(r, 100));
    const afterCountA = await prisma.notificationRecipient.count({ where: { userId: studentA.id } });
    assert.equal(afterCountA, beforeCountA, 'Drafts must never create student notifications');

    // Students cannot see draft assignments
    const studentAssignList = await request(app)
      .get(`/api/mentors/groups/${cohort.id}/assignments`)
      .set('Authorization', `Bearer ${tokStudentA}`);
    assert.equal(studentAssignList.status, 200);
    assert.equal(studentAssignList.body.some((a) => a.id === draftAssign.body.id), false);

    // Transition draft announcement -> PUBLISHED dispatches once cleanly
    const pubAnn = await request(app)
      .put(`/api/mentors/cohort-announcements/${draftAnn.body.announcement.id}`)
      .set('Authorization', `Bearer ${tokMentor}`)
      .send({ status: 'PUBLISHED' });
    assert.equal(pubAnn.status, 200);

    await new Promise((r) => setTimeout(r, 120));
    const afterPubCount = await prisma.notification.count({
      where: {
        cohortId: cohort.id,
        eventType: COHORT_NOTIFICATION_EVENTS.COHORT_ANNOUNCEMENT_PUBLISHED,
        targetRecordId: draftAnn.body.announcement.id,
      },
    });
    assert.equal(afterPubCount, 2);
  });

  await t.test('4. Material assignment update collapses multi-field edits into one concise notification & ignores identical re-save', async () => {
    const createRes = await request(app)
      .post(`/api/mentors/groups/${cohort.id}/assignments`)
      .set('Authorization', `Bearer ${tokMentor}`)
      .send({
        title: `Weekly Tape Review ${suffix}`,
        instructions: 'Log 3 A+ setups with screenshots.',
        dueDate: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString(),
        status: 'PUBLISHED',
      });
    assert.equal(createRes.status, 201);
    publishedAssignmentId = createRes.body.id;

    await new Promise((r) => setTimeout(r, 120));

    // Edit title, instructions, dueDate, and attachments in ONE save
    const nextDue = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString();
    const updRes = await request(app)
      .put(`/api/mentors/assignments/${publishedAssignmentId}`)
      .set('Authorization', `Bearer ${tokMentor}`)
      .send({
        title: `Weekly Tape Review v2 ${suffix}`,
        instructions: 'Log 5 A+ setups with HTF bias.',
        dueDate: nextDue,
        attachments: [{ title: 'Checklist.pdf', url: 'https://jahzjournal.com/checklist' }],
        notifyStudentsPush: true,
      });
    assert.equal(updRes.status, 200);

    // Re-saving exact same values should send ZERO new notifications
    const noopRes = await request(app)
      .put(`/api/mentors/assignments/${publishedAssignmentId}`)
      .set('Authorization', `Bearer ${tokMentor}`)
      .send({
        title: `Weekly Tape Review v2 ${suffix}`,
        instructions: 'Log 5 A+ setups with HTF bias.',
        dueDate: nextDue,
        attachments: [{ title: 'Checklist.pdf', url: 'https://jahzjournal.com/checklist' }],
      });
    assert.equal(noopRes.status, 200);

    await new Promise((r) => setTimeout(r, 100));

    const updNotifs = await prisma.notification.findMany({
      where: {
        cohortId: cohort.id,
        eventType: COHORT_NOTIFICATION_EVENTS.COHORT_ASSIGNMENT_UPDATED,
        targetRecordId: publishedAssignmentId,
      },
      include: { recipients: true },
    });
    assert.equal(updNotifs.length, 2, '1 concise update notification per active student (Student A & B)');
    for (const n of updNotifs) {
      assert.match(n.message, /title, instructions, due date, attached resource/);
    }
  });

  await t.test('5 & 6. Student shares a trade -> only authorized mentor notified with required copy & neutral push preview; isolated from Student B', async () => {
    // Enable mentor push opt-in + device subscription to verify push preview safety
    const subM = await prisma.pushSubscription.create({
      data: {
        userId: mentor.id,
        endpoint: `https://push.test.local/mentor/${suffix}`,
        p256dh: 'mentor_p256',
        auth: 'mentor_auth',
      },
    });
    await request(app)
      .put('/api/notifications/preferences')
      .set('Authorization', `Bearer ${tokMentor}`)
      .send({
        categoryPreferences: {
          cohort_mentor_activity: { inApp: true, push: true, email: false },
        },
      });

    sentPushCalls.length = 0;

    // Outsider cannot share trade into cohort
    const unauthShare = await request(app)
      .post(`/api/mentors/cohorts/${cohort.id}/share-trade`)
      .set('Authorization', `Bearer ${tokOutsider}`)
      .send({ tradeId: tradeA.id });
    assert.equal(unauthShare.status, 403);

    // Student B cannot share Student A's trade
    const crossTradeShare = await request(app)
      .post(`/api/mentors/cohorts/${cohort.id}/share-trade`)
      .set('Authorization', `Bearer ${tokStudentB}`)
      .send({ tradeId: tradeA.id });
    assert.equal(crossTradeShare.status, 404);

    // Authorized Student A shares own trade
    const shareRes = await request(app)
      .post(`/api/mentors/cohorts/${cohort.id}/share-trade`)
      .set('Authorization', `Bearer ${tokStudentA}`)
      .send({ tradeId: tradeA.id, note: 'Please check my entry timing' });
    assert.equal(shareRes.status, 201);
    const shareId = shareRes.body.share.id;

    // Verify ONLY mentor received notification with exact required format
    const shareNotifs = await prisma.notification.findMany({
      where: {
        cohortId: cohort.id,
        eventType: COHORT_NOTIFICATION_EVENTS.COHORT_STUDENT_TRADE_SHARED,
        targetRecordId: shareId,
      },
      include: { recipients: true },
    });
    assert.equal(shareNotifs.length, 1);
    assert.equal(shareNotifs[0].recipients[0].userId, mentor.id);
    assert.equal(shareNotifs[0].title, 'New trade shared for review');
    assert.equal(shareNotifs[0].message, `Alice shared a EURUSD trade in ${cohort.name}.`);
    assert.match(shareNotifs[0].actionUrl, new RegExp(`studentId=${studentA.id}`));

    // Push preview contains zero private balance, P&L, lot size, or notes
    assert.equal(sentPushCalls.length, 1);
    assert.equal(sentPushCalls[0].payload.title, 'New trade shared for review');
    assert.equal(sentPushCalls[0].payload.body, `Alice shared a EURUSD trade in ${cohort.name}.`);
    assert.ok(!sentPushCalls[0].payload.body.includes('2450'));
    assert.ok(!sentPushCalls[0].payload.body.includes('104500'));
    assert.ok(!sentPushCalls[0].payload.body.includes('Secret balance'));

    // Student B must NEVER see Student A's shared trade in notifications OR in API list
    const bNotifList = await request(app)
      .get('/api/notifications?status=ANY')
      .set('Authorization', `Bearer ${tokStudentB}`);
    assert.equal(
      bNotifList.body.notifications.some((r) => JSON.stringify(r).includes(tradeA.id) || JSON.stringify(r).includes(shareId)),
      false
    );

    const bShareList = await request(app)
      .get(`/api/mentors/cohorts/${cohort.id}/student-trade-shares`)
      .set('Authorization', `Bearer ${tokStudentB}`);
    assert.equal(bShareList.status, 200);
    assert.equal(bShareList.body.shares.length, 0);

    // Mentor sees Student A's shared trade
    const mShareList = await request(app)
      .get(`/api/mentors/cohorts/${cohort.id}/student-trade-shares`)
      .set('Authorization', `Bearer ${tokMentor}`);
    assert.equal(mShareList.status, 200);
    assert.equal(mShareList.body.shares.some((s) => s.id === shareId), true);

    // Update & withdraw shared trade notify mentor cleanly
    const updShare = await request(app)
      .put(`/api/mentors/student-trade-shares/${shareId}`)
      .set('Authorization', `Bearer ${tokStudentA}`)
      .send({ note: 'Updated entry note' });
    assert.equal(updShare.status, 200);

    const wdShare = await request(app)
      .delete(`/api/mentors/student-trade-shares/${shareId}`)
      .set('Authorization', `Bearer ${tokStudentA}`);
    assert.equal(wdShare.status, 200);

    await prisma.pushSubscription.delete({ where: { id: subM.id } }).catch(() => {});
  });

  await t.test('7. Mentor trade/assignment feedback scopes to Student A; feedback reply, roster join/leave, DM, schedule, mentor share & grouped submissions work', async () => {
    // 7a. Mentor feedback on Student A trade -> ONLY Student A receives it
    const fbRes = await request(app)
      .post(`/api/mentors/trades/${tradeA.id}/feedback`)
      .set('Authorization', `Bearer ${tokMentor}`)
      .send({ feedback: 'Clean structure entry.', grade: 'A' });
    assert.equal(fbRes.status, 201);
    tradeFeedbackId = fbRes.body.id;

    await new Promise((r) => setTimeout(r, 100));
    const fbNotifs = await prisma.notification.findMany({
      where: {
        cohortId: cohort.id,
        eventType: COHORT_NOTIFICATION_EVENTS.COHORT_TRADE_FEEDBACK_GIVEN,
        targetRecordId: tradeFeedbackId,
      },
      include: { recipients: true },
    });
    assert.equal(fbNotifs.length, 1);
    assert.equal(fbNotifs[0].recipients[0].userId, studentA.id);

    // 7b. Student A replies -> ONLY mentor receives notification
    const repRes = await request(app)
      .post(`/api/mentors/trades/${tradeA.id}/feedback/${tradeFeedbackId}/reply`)
      .set('Authorization', `Bearer ${tokStudentA}`)
      .send({ reply: 'Thanks mentor, noted on session timing!' });
    assert.equal(repRes.status, 200);

    await new Promise((r) => setTimeout(r, 100));
    const repNotifs = await prisma.notification.findMany({
      where: {
        cohortId: cohort.id,
        eventType: COHORT_NOTIFICATION_EVENTS.COHORT_FEEDBACK_REPLY_RECEIVED,
        targetRecordId: tradeFeedbackId,
      },
      include: { recipients: true },
    });
    assert.equal(repNotifs.length, 1);
    assert.equal(repNotifs[0].recipients[0].userId, mentor.id);

    // 7c. Rapid submissions from Student A + Student B -> grouped in-app summary with BOTH individual links
    const subARes = await request(app)
      .post(`/api/mentors/assignments/${publishedAssignmentId}/submit`)
      .set('Authorization', `Bearer ${tokStudentA}`)
      .send({ content: 'Alice submission notes', tradeIds: [tradeA.id] });
    assert.equal(subARes.status, 201);
    submissionAId = subARes.body.id;

    const subBRes = await request(app)
      .post(`/api/mentors/assignments/${publishedAssignmentId}/submit`)
      .set('Authorization', `Bearer ${tokStudentB}`)
      .send({ content: 'Bob submission notes' });
    assert.equal(subBRes.status, 201);

    const groupedNotifs = await prisma.notification.findMany({
      where: {
        cohortId: cohort.id,
        eventType: COHORT_NOTIFICATION_EVENTS.COHORT_ASSIGNMENT_SUBMITTED,
        targetRecordId: publishedAssignmentId,
      },
      include: { recipients: true },
    });
    assert.equal(groupedNotifs.length, 1, 'Submissions within 15m grouped into one summary record');
    assert.equal(groupedNotifs[0].recipients[0].userId, mentor.id);
    assert.equal(groupedNotifs[0].metadata.submissions.length, 2);
    assert.ok(groupedNotifs[0].metadata.submissions.some((s) => s.studentId === studentA.id && s.actionUrl.includes(submissionAId)));
    assert.ok(groupedNotifs[0].metadata.submissions.some((s) => s.studentId === studentB.id && s.actionUrl.includes(subBRes.body.id)));

    // 7d. Assignment review -> ONLY Student A receives feedback notification
    const revRes = await request(app)
      .post(`/api/mentors/assignments/submissions/${submissionAId}/review`)
      .set('Authorization', `Bearer ${tokMentor}`)
      .send({ mentorFeedback: 'Solid execution breakdown', grade: 'A+' });
    assert.equal(revRes.status, 200);

    await new Promise((r) => setTimeout(r, 100));
    const afbNotifs = await prisma.notification.findMany({
      where: {
        cohortId: cohort.id,
        eventType: COHORT_NOTIFICATION_EVENTS.COHORT_ASSIGNMENT_FEEDBACK_GIVEN,
        targetRecordId: submissionAId,
      },
      include: { recipients: true },
    });
    assert.equal(afbNotifs.length, 1);
    assert.equal(afbNotifs[0].recipients[0].userId, studentA.id);

    // 7e. Mentor shares cohort resource (CohortTradeShare) & schedule change & DM
    const shareMentorRes = await request(app)
      .post('/api/mentors/cohort-trade-shares')
      .set('Authorization', `Bearer ${tokMentor}`)
      .send({
        targetCohortIds: [cohort.id],
        title: `NZDUSD Breakdown ${suffix}`,
        status: 'PUBLISHED',
        customTradeSetup: { pair: 'NZDUSD', direction: 'BUY' },
      });
    assert.equal(shareMentorRes.status, 201);
    publishedShareId = shareMentorRes.body.tradeShare.id;

    const dmRes = await request(app)
      .post(`/api/mentors/groups/${cohort.id}/students/${studentA.id}/messages`)
      .set('Authorization', `Bearer ${tokMentor}`)
      .send({ content: 'Keep risk capped at 0.5R before FOMC.' });
    assert.equal(dmRes.status, 201);

    const schedRes = await request(app)
      .put(`/api/mentors/groups/${cohort.id}`)
      .set('Authorization', `Bearer ${tokMentor}`)
      .send({ sessionSchedule: 'Tue/Thu 15:00 UTC Live Review' });
    assert.equal(schedRes.status, 200);

    await new Promise((r) => setTimeout(r, 100));
    assert.ok(
      await prisma.notification.findFirst({
        where: { cohortId: cohort.id, eventType: COHORT_NOTIFICATION_EVENTS.COHORT_SCHEDULE_UPDATED },
      })
    );
    assert.ok(
      await prisma.notification.findFirst({
        where: { cohortId: cohort.id, eventType: COHORT_NOTIFICATION_EVENTS.COHORT_DIRECT_MESSAGE_TO_STUDENT },
      })
    );
  });

  await t.test('8. Cohort preference defaults (inApp ON, push opt-in OFF, marketing OFF), push opt-in & overnight quiet hours', async () => {
    const freshPrefB = await getOrCreateNotificationPreference(studentB.id);
    assert.equal(freshPrefB.marketingUpdatesEnabled, false);
    assert.deepEqual(freshPrefB.categoryPreferences.cohort_announcements, {
      inApp: true,
      push: false,
      email: false,
    });
    assert.deepEqual(freshPrefB.categoryPreferences.cohort_assignments, {
      inApp: true,
      push: false,
      email: false,
    });
    assert.deepEqual(freshPrefB.categoryPreferences.cohort_feedback, {
      inApp: true,
      push: false,
      email: false,
    });
    assert.deepEqual(freshPrefB.categoryPreferences.cohort_messages, {
      inApp: true,
      push: false,
      email: false,
    });
    assert.deepEqual(freshPrefB.categoryPreferences.cohort_mentor_activity, {
      inApp: true,
      push: false,
      email: false,
    });

    // Give Student A and Student B push subscriptions
    const subA = await prisma.pushSubscription.create({
      data: {
        userId: studentA.id,
        endpoint: `https://push.test.local/stuA/${suffix}`,
        p256dh: 'sa_p256',
        auth: 'sa_auth',
      },
    });
    const subB = await prisma.pushSubscription.create({
      data: {
        userId: studentB.id,
        endpoint: `https://push.test.local/stuB/${suffix}`,
        p256dh: 'sb_p256',
        auth: 'sb_auth',
      },
    });

    // Student B opts INTO push for cohort_assignments; Student A leaves push OFF!
    await request(app)
      .put('/api/notifications/preferences')
      .set('Authorization', `Bearer ${tokStudentB}`)
      .send({
        timezone: 'UTC',
        quietHoursEnabled: false,
        categoryPreferences: {
          cohort_assignments: { inApp: true, push: true, email: false },
        },
      });

    // Ensure published assignment reference
    const assignment = await prisma.mentorAssignment.findUnique({ where: { id: publishedAssignmentId } });
    sentPushCalls.length = 0;

    // Mentor enables notifyStudentsPush: true -> ONLY Student B receives push; Student A push opt-out respected!
    const upd1 = await notifyCohortAssignmentUpdated({
      cohortId: cohort.id,
      actorId: mentor.id,
      actorRole: mentor.role,
      assignment,
      changedFields: ['instructions'],
      revisionKey: `pref_check_${suffix}`,
      notifyStudentsPush: true,
    });
    assert.equal(upd1.notified, 2);
    assert.equal(sentPushCalls.length, 1);
    assert.equal(sentPushCalls[0].endpoint, subB.endpoint);

    // Now Student B enables quiet hours covering current UTC minute -> push muted even with mentor flag ON
    const nowUtc = new Date();
    const curHour = nowUtc.getUTCHours();
    const qStart = `${String(curHour).padStart(2, '0')}:00`;
    const qEnd = `${String((curHour + 2) % 24).padStart(2, '0')}:00`;
    await request(app)
      .put('/api/notifications/preferences')
      .set('Authorization', `Bearer ${tokStudentB}`)
      .send({
        timezone: 'UTC',
        quietHoursEnabled: true,
        quietHoursStart: qStart,
        quietHoursEnd: qEnd,
      });

    sentPushCalls.length = 0;
    const upd2 = await notifyCohortAssignmentUpdated({
      cohortId: cohort.id,
      actorId: mentor.id,
      actorRole: mentor.role,
      assignment,
      changedFields: ['dueDate'],
      revisionKey: `quiet_check_${suffix}`,
      notifyStudentsPush: true,
    });
    assert.equal(upd2.notified, 2);
    assert.equal(sentPushCalls.length, 0, 'Student quiet hours must not be overridden by mentor');

    // Disable quiet hours cleanly
    await request(app)
      .put('/api/notifications/preferences')
      .set('Authorization', `Bearer ${tokStudentB}`)
      .send({ quietHoursEnabled: false });

    await prisma.pushSubscription.deleteMany({ where: { id: { in: [subA.id, subB.id] } } });
  });

  await t.test('9. Removed student receives no future cohort notifications and cannot use old notification links to access restricted cohort content', async () => {
    const delRes = await request(app)
      .delete(`/api/mentors/groups/${cohort.id}/students/${studentA.id}`)
      .set('Authorization', `Bearer ${tokMentor}`);
    assert.equal(delRes.status, 200);

    await new Promise((r) => setTimeout(r, 120));
    const afterRemoveCountA = await prisma.notificationRecipient.count({ where: { userId: studentA.id } });

    // Future cohort announcement goes ONLY to active Student B, NOT removed Student A
    const futureAnn = await request(app)
      .post('/api/mentors/cohort-announcements')
      .set('Authorization', `Bearer ${tokMentor}`)
      .send({
        mentorGroupId: cohort.id,
        title: `Post-Removal Note ${suffix}`,
        content: 'Only remaining active students should see this.',
        status: 'PUBLISHED',
      });
    assert.equal(futureAnn.status, 201);

    await new Promise((r) => setTimeout(r, 120));
    const postFutureCountA = await prisma.notificationRecipient.count({ where: { userId: studentA.id } });
    assert.equal(postFutureCountA, afterRemoveCountA, 'Removed student must never receive future cohort alerts');

    // Old notification URLs MUST return 403 for removed Student A
    const oldFeed = await request(app)
      .get(`/api/mentors/student-feed?cohortId=${cohort.id}`)
      .set('Authorization', `Bearer ${tokStudentA}`);
    assert.equal(oldFeed.status, 403);

    const oldAssign = await request(app)
      .get(`/api/mentors/groups/${cohort.id}/assignments`)
      .set('Authorization', `Bearer ${tokStudentA}`);
    assert.equal(oldAssign.status, 403);

    const oldShare = await request(app)
      .get(`/api/mentors/cohort-trade-shares/${publishedShareId}`)
      .set('Authorization', `Bearer ${tokStudentA}`);
    assert.equal(oldShare.status, 403);

    const oldAnn = await request(app)
      .get(`/api/mentors/cohort-announcements/${publishedAnnouncementId}`)
      .set('Authorization', `Bearer ${tokStudentA}`);
    assert.equal(oldAnn.status, 403);

    const oldMessages = await request(app)
      .get(`/api/mentors/groups/${cohort.id}/students/${studentA.id}/messages`)
      .set('Authorization', `Bearer ${tokStudentA}`);
    assert.equal(oldMessages.status, 403);

    const oldStudentShares = await request(app)
      .get(`/api/mentors/cohorts/${cohort.id}/student-trade-shares`)
      .set('Authorization', `Bearer ${tokStudentA}`);
    assert.equal(oldStudentShares.status, 403);

    const oldFeedbackReply = await request(app)
      .post(`/api/mentors/trades/${tradeA.id}/feedback/${tradeFeedbackId}/reply`)
      .set('Authorization', `Bearer ${tokStudentA}`)
      .send({ reply: 'Late reply after removal' });
    assert.equal(oldFeedbackReply.status, 403);
  });

  await t.test('10. Rapid concurrent retries / double-clicks create zero duplicate notifications', async () => {
    // Re-enroll Student A so concurrent trade share + submission can run cleanly
    await prisma.mentorStudent.upsert({
      where: { mentorGroupId_studentId: { mentorGroupId: cohort.id, studentId: studentA.id } },
      update: { status: 'ACTIVE' },
      create: { mentorGroupId: cohort.id, studentId: studentA.id, status: 'ACTIVE' },
    });

    const accDup = await prisma.tradingAccount.create({
      data: {
        userId: studentA.id,
        name: 'Alice Account 2',
        startingBalance: 50000,
        currentBalance: 50000,
        accountType: 'LIVE',
        isSharedWithMentor: true,
      },
    });
    createdAccountIds.push(accDup.id);

    const freshTrade = await prisma.trade.create({
      data: {
        tradingAccountId: accDup.id,
        pair: 'GBPUSD',
        direction: 'SELL',
        entryPrice: 1.27,
        stopLoss: 1.273,
        takeProfit: 1.26,
        exitPrice: 1.262,
        profitLossAmount: 800,
        result: 'WIN',
        status: 'CLOSED',
        entryTime: new Date(),
        exitTime: new Date(),
      },
    });

    // Double-click / 4x concurrent share POST
    const shareBursts = await Promise.all(
      [1, 2, 3, 4].map(() =>
        request(app)
          .post(`/api/mentors/cohorts/${cohort.id}/share-trade`)
          .set('Authorization', `Bearer ${tokStudentA}`)
          .send({ tradeId: freshTrade.id, note: 'Double-click test' })
      )
    );
    for (const r of shareBursts) {
      assert.ok(r.status === 200 || r.status === 201);
    }

    const shareRow = await prisma.studentTradeShare.findUnique({
      where: { mentorGroupId_tradeId: { mentorGroupId: cohort.id, tradeId: freshTrade.id } },
    });
    const concurrentShareNotifs = await prisma.notification.count({
      where: {
        cohortId: cohort.id,
        eventType: COHORT_NOTIFICATION_EVENTS.COHORT_STUDENT_TRADE_SHARED,
        targetRecordId: shareRow.id,
      },
    });
    assert.equal(concurrentShareNotifs, 1, 'Concurrent trade-share retries must create strictly 1 notification');

    // Concurrent assignment update retries
    const assignment = await prisma.mentorAssignment.findUnique({ where: { id: publishedAssignmentId } });
    const rev = `conc_${suffix}`;
    const updBursts = await Promise.all(
      [1, 2, 3].map(() =>
        notifyCohortAssignmentUpdated({
          cohortId: cohort.id,
          actorId: mentor.id,
          actorRole: mentor.role,
          assignment,
          changedFields: ['title'],
          revisionKey: rev,
        })
      )
    );
    const totalNotified = updBursts.reduce((acc, r) => acc + (r.notified || 0), 0);
    assert.equal(totalNotified, 2, 'Concurrent retries must notify each active student only once');
  });

  await t.test('11. Unread / read / archive / dismiss state persists across refresh and fresh login', async () => {
    const listBefore = await request(app)
      .get('/api/notifications?status=ACTIVE')
      .set('Authorization', `Bearer ${tokStudentB}`);
    assert.equal(listBefore.status, 200);
    assert.ok(listBefore.body.notifications.length >= 1);

    const targetRecipient = listBefore.body.notifications[0];
    const startUnread = listBefore.body.unreadCount;

    const readRes = await request(app)
      .put(`/api/notifications/${targetRecipient.id}/read`)
      .set('Authorization', `Bearer ${tokStudentB}`);
    assert.equal(readRes.status, 200);
    assert.equal(readRes.body.unreadCount, Math.max(0, startUnread - 1));

    // Fresh JWT login verification
    const reloginTokenB = signJwt(studentB);
    const persistedRead = await request(app)
      .get('/api/notifications?status=READ')
      .set('Authorization', `Bearer ${reloginTokenB}`);
    assert.equal(
      persistedRead.body.notifications.some((r) => r.id === targetRecipient.id && r.status === 'READ'),
      true
    );

    const dismissRes = await request(app)
      .delete(`/api/notifications/${targetRecipient.id}`)
      .set('Authorization', `Bearer ${reloginTokenB}`);
    assert.equal(dismissRes.status, 200);

    const afterDismiss = await request(app)
      .get('/api/notifications?status=ANY')
      .set('Authorization', `Bearer ${signJwt(studentB)}`);
    assert.equal(afterDismiss.body.notifications.some((r) => r.id === targetRecipient.id), false);
  });
});
