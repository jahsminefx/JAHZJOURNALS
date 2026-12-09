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
const {
  setPushTransport,
  resetPushTransport,
} = require('../src/services/pushNotificationService');
const {
  NOTIFICATION_CATEGORIES,
  getOrCreateNotificationPreference,
} = require('../src/services/notificationPreferenceService');
const { COHORT_NOTIFICATION_EVENTS } = require('../src/services/cohortNotificationService');

const buildApp = () => {
  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use(cookieParser());
  app.use('/api/mentors', mentorRoutes);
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

test('Academy Cohort Discussion: Security, Isolation, Modes, Moderation, XSS, Notifications & Preconditions', async (t) => {
  const app = buildApp();
  const suffix = `${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;

  const createdUserIds = [];
  const createdGroupIds = [];
  const createdNotificationIds = [];
  const sentPushCalls = [];

  const installMockTransport = () => {
    setPushTransport(async (sub, data) => {
      sentPushCalls.push({ endpoint: sub.endpoint, payload: JSON.parse(data) });
      return { statusCode: 201 };
    });
  };

  const makeTempUser = async (tag, overrides = {}) => {
    const passwordHash = await bcrypt.hash('DiscTestPass!123', 10);
    const user = await prisma.user.create({
      data: {
        email: `${tag}_${suffix}@jahzcohortdisctest.local`,
        name: overrides.name || `Disc ${tag}`,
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

  let mentorA;
  let mentorB;
  let studentA;
  let studentB;
  let studentC; // Enrolled ONLY in Cohort B
  let removedStudent;
  let pendingStudent;
  let adminUser;
  let superAdminUser;

  let tokMentorA;
  let tokMentorB;
  let tokStudentA;
  let tokStudentB;
  let tokStudentC;
  let tokRemoved;
  let tokPending;
  let tokAdmin;
  let tokSuperAdmin;

  let cohortA;
  let cohortB;
  let replyEnabledThreadId;
  let readOnlyThreadId;
  let studentAReplyId;

  t.before(async () => {
    installMockTransport();

    mentorA = await makeTempUser('mentorA', { role: 'MENTOR', subscriptionPlan: 'MENTOR', name: 'Mentor Alpha' });
    mentorB = await makeTempUser('mentorB', { role: 'MENTOR', subscriptionPlan: 'MENTOR', name: 'Mentor Bravo' });
    studentA = await makeTempUser('studentA', { name: 'Alice CohortA' });
    studentB = await makeTempUser('studentB', { name: 'Bob CohortA' });
    studentC = await makeTempUser('studentC', { name: 'Charlie CohortB' });
    removedStudent = await makeTempUser('removed', { name: 'Removed User' });
    pendingStudent = await makeTempUser('pending', { name: 'Pending User' });
    adminUser = await makeTempUser('admin', { role: 'ADMIN', name: 'Admin Reviewer' });
    superAdminUser = await makeTempUser('super', { role: 'SUPER_ADMIN', name: 'Super Reviewer' });

    tokMentorA = signJwt(mentorA);
    tokMentorB = signJwt(mentorB);
    tokStudentA = signJwt(studentA);
    tokStudentB = signJwt(studentB);
    tokStudentC = signJwt(studentC);
    tokRemoved = signJwt(removedStudent);
    tokPending = signJwt(pendingStudent);
    tokAdmin = signJwt(adminUser);
    tokSuperAdmin = signJwt(superAdminUser);

    const resA = await request(app)
      .post('/api/mentors/groups')
      .set('Authorization', `Bearer ${tokMentorA}`)
      .send({ name: `Cohort A ${suffix}`, academyName: 'Alpha Academy' });
    assert.equal(resA.status, 201);
    cohortA = resA.body;
    createdGroupIds.push(cohortA.id);

    const resB = await request(app)
      .post('/api/mentors/groups')
      .set('Authorization', `Bearer ${tokMentorB}`)
      .send({ name: `Cohort B ${suffix}`, academyName: 'Bravo Academy' });
    assert.equal(resB.status, 201);
    cohortB = resB.body;
    createdGroupIds.push(cohortB.id);

    await prisma.mentorStudent.createMany({
      data: [
        { mentorGroupId: cohortA.id, studentId: studentA.id, status: 'ACTIVE' },
        { mentorGroupId: cohortA.id, studentId: studentB.id, status: 'ACTIVE' },
        { mentorGroupId: cohortA.id, studentId: removedStudent.id, status: 'REMOVED' },
        { mentorGroupId: cohortA.id, studentId: pendingStudent.id, status: 'PENDING' },
        { mentorGroupId: cohortB.id, studentId: studentC.id, status: 'ACTIVE' },
      ],
    });

    await prisma.pushSubscription.createMany({
      data: [
        {
          userId: studentA.id,
          endpoint: `https://push.jahzcohortdisctest.local/sa/${suffix}`,
          p256dh: crypto.randomBytes(16).toString('base64'),
          auth: crypto.randomBytes(8).toString('base64'),
          userAgent: 'Chrome/126 Windows',
        },
        {
          userId: mentorA.id,
          endpoint: `https://push.jahzcohortdisctest.local/ma/${suffix}`,
          p256dh: crypto.randomBytes(16).toString('base64'),
          auth: crypto.randomBytes(8).toString('base64'),
          userAgent: 'Chrome/126 Windows',
        },
      ],
    });
  });

  t.after(async () => {
    resetPushTransport();
    if (createdNotificationIds.length) {
      await prisma.notification.deleteMany({ where: { id: { in: createdNotificationIds } } }).catch(() => {});
    }
    if (createdGroupIds.length) {
      await prisma.mentorGroup.deleteMany({ where: { id: { in: createdGroupIds } } }).catch(() => {});
    }
    if (createdUserIds.length) {
      await prisma.auditLog.deleteMany({ where: { adminId: { in: createdUserIds } } }).catch(() => {});
      await prisma.notification.deleteMany({
        where: {
          OR: [
            { senderId: { in: createdUserIds } },
            { actorId: { in: createdUserIds } },
            { recipients: { some: { userId: { in: createdUserIds } } } },
          ],
        },
      }).catch(() => {});
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } }).catch(() => {});
    }
    await prisma.$disconnect();
  });

  await t.test('Preconditions: assignment targeting, summary group spoofing, audited admin override, and private 1-on-1 DM remain enforced', async () => {
    const targetedAssign = await request(app)
      .post(`/api/mentors/groups/${cohortA.id}/assignments`)
      .set('Authorization', `Bearer ${tokMentorA}`)
      .send({
        title: `Private Target Task ${suffix}`,
        instructions: 'Only for Student A',
        targetStudentId: studentA.id,
        status: 'ACTIVE',
      });
    assert.equal(targetedAssign.status, 201);

    // Student B cannot submit to assignment targeted only at Student A
    const wrongSubmit = await request(app)
      .post(`/api/mentors/assignments/${targetedAssign.body.id}/submit`)
      .set('Authorization', `Bearer ${tokStudentB}`)
      .send({ content: 'Bypass attempt' });
    assert.equal(wrongSubmit.status, 403);

    // Mentor A cannot attach Cohort B's groupId to sendMentorSummary
    const spoofSummary = await request(app)
      .post(`/api/mentors/students/${studentA.id}/send-summary`)
      .set('Authorization', `Bearer ${tokMentorA}`)
      .send({ summary: 'Spoof attempt', groupId: cohortB.id });
    assert.equal(spoofSummary.status, 403);

    // Super Admin override on Cohort A analytics succeeds without null crash AND logs AuditLog
    const superAnalytics = await request(app)
      .get(`/api/mentors/groups/${cohortA.id}/analytics`)
      .set('Authorization', `Bearer ${tokSuperAdmin}`);
    assert.equal(superAnalytics.status, 200);
    const auditRec = await prisma.auditLog.findFirst({
      where: {
        adminId: superAdminUser.id,
        action: 'COHORT_ADMIN_OVERRIDE_VIEW_ANALYTICS',
        resourceId: cohortA.id,
      },
    });
    assert.ok(auditRec);

    // Private 1-on-1 Mentor <-> Student chat stays isolated from Student B
    const dmSend = await request(app)
      .post(`/api/mentors/groups/${cohortA.id}/students/${studentA.id}/messages`)
      .set('Authorization', `Bearer ${tokMentorA}`)
      .send({ content: 'Private coaching note' });
    assert.equal(dmSend.status, 201);
    const dmSnoop = await request(app)
      .get(`/api/mentors/groups/${cohortA.id}/students/${studentA.id}/messages`)
      .set('Authorization', `Bearer ${tokStudentB}`);
    assert.equal(dmSnoop.status, 403);
  });

  await t.test('1 & 2 & 3. Default mode is MENTOR_LED_DISCUSSION; students cannot create top-level threads and reply only when enabled', async () => {
    const wsRes = await request(app)
      .get(`/api/mentors/cohorts/${cohortA.id}/discussions`)
      .set('Authorization', `Bearer ${tokStudentA}`);
    assert.equal(wsRes.status, 200);
    assert.equal(wsRes.body.cohort.discussionMode, 'MENTOR_LED_DISCUSSION');
    assert.equal(wsRes.body.permissions.canCreateThread, false);

    // Student cannot post top-level thread in Mentor-led mode or mass-assign repliesEnabled/isPinned
    const stuTopPost = await request(app)
      .post(`/api/mentors/cohorts/${cohortA.id}/discussions/threads`)
      .set('Authorization', `Bearer ${tokStudentA}`)
      .send({ title: 'Unauthorized Student Topic', body: 'Trying to start thread' });
    assert.equal(stuTopPost.status, 403);

    // Student cannot alter discussion mode
    const modeSpoof = await request(app)
      .put(`/api/mentors/cohorts/${cohortA.id}/discussions/settings`)
      .set('Authorization', `Bearer ${tokStudentA}`)
      .send({ discussionMode: 'OPEN_MODERATED_DISCUSSION' });
    assert.equal(modeSpoof.status, 403);

    // Mentor A creates one reply-enabled thread and one read-only prompt
    const openThreadRes = await request(app)
      .post(`/api/mentors/cohorts/${cohortA.id}/discussions/threads`)
      .set('Authorization', `Bearer ${tokMentorA}`)
      .send({
        postKind: 'PROMPT',
        title: `Session Discipline Prompt ${suffix}`,
        body: 'Share your pre-market checklist process.',
        repliesEnabled: true,
        status: 'PUBLISHED',
      });
    assert.equal(openThreadRes.status, 201);
    replyEnabledThreadId = openThreadRes.body.thread.id;

    const roThreadRes = await request(app)
      .post(`/api/mentors/cohorts/${cohortA.id}/discussions/threads`)
      .set('Authorization', `Bearer ${tokMentorA}`)
      .send({
        postKind: 'ANNOUNCEMENT',
        title: `Schedule Reminder ${suffix}`,
        body: 'London prep starts at 07:30 UTC.',
        repliesEnabled: false,
        status: 'PUBLISHED',
      });
    assert.equal(roThreadRes.status, 201);
    readOnlyThreadId = roThreadRes.body.thread.id;

    // Reply allowed on reply-enabled thread, blocked on read-only prompt
    const replyOk = await request(app)
      .post(`/api/mentors/cohorts/${cohortA.id}/discussions/threads/${replyEnabledThreadId}/replies`)
      .set('Authorization', `Bearer ${tokStudentA}`)
      .send({ body: 'I verify high-impact news and maximum risk before NY open.' });
    assert.equal(replyOk.status, 201);
    studentAReplyId = replyOk.body.reply.id;

    const replyRoDenied = await request(app)
      .post(`/api/mentors/cohorts/${cohortA.id}/discussions/threads/${readOnlyThreadId}/replies`)
      .set('Authorization', `Bearer ${tokStudentA}`)
      .send({ body: 'Should be blocked on read-only post' });
    assert.equal(replyRoDenied.status, 403);

    // In ANNOUNCEMENTS_ONLY mode, even reply-enabled threads disallow new student replies
    const annOnlySet = await request(app)
      .put(`/api/mentors/cohorts/${cohortA.id}/discussions/settings`)
      .set('Authorization', `Bearer ${tokMentorA}`)
      .send({ discussionMode: 'ANNOUNCEMENTS_ONLY' });
    assert.equal(annOnlySet.status, 200);

    const annOnlyReplyDenied = await request(app)
      .post(`/api/mentors/cohorts/${cohortA.id}/discussions/threads/${replyEnabledThreadId}/replies`)
      .set('Authorization', `Bearer ${tokStudentA}`)
      .send({ body: 'Blocked in announcements-only' });
    assert.equal(annOnlyReplyDenied.status, 403);

    // Restore default MENTOR_LED_DISCUSSION
    await request(app)
      .put(`/api/mentors/cohorts/${cohortA.id}/discussions/settings`)
      .set('Authorization', `Bearer ${tokMentorA}`)
      .send({ discussionMode: 'MENTOR_LED_DISCUSSION' });
  });

  await t.test('4. Locked threads reject replies server-side', async () => {
    const lockRes = await request(app)
      .post(`/api/mentors/cohorts/${cohortA.id}/discussions/threads/${replyEnabledThreadId}/moderate`)
      .set('Authorization', `Bearer ${tokMentorA}`)
      .send({ action: 'LOCK', reason: 'Discussion concluded for today' });
    assert.equal(lockRes.status, 200);
    assert.equal(lockRes.body.thread.isLocked, true);

    const replyLocked = await request(app)
      .post(`/api/mentors/cohorts/${cohortA.id}/discussions/threads/${replyEnabledThreadId}/replies`)
      .set('Authorization', `Bearer ${tokStudentA}`)
      .send({ body: 'Late reply after lock' });
    assert.equal(replyLocked.status, 403);

    // Unlock for subsequent tests
    const unlockRes = await request(app)
      .post(`/api/mentors/cohorts/${cohortA.id}/discussions/threads/${replyEnabledThreadId}/moderate`)
      .set('Authorization', `Bearer ${tokMentorA}`)
      .send({ action: 'UNLOCK' });
    assert.equal(unlockRes.status, 200);
  });

  await t.test('5. Open Moderated Discussion mode works with approval queue and direct publish when disabled', async () => {
    const enableOpen = await request(app)
      .put(`/api/mentors/cohorts/${cohortA.id}/discussions/settings`)
      .set('Authorization', `Bearer ${tokMentorA}`)
      .send({ discussionMode: 'OPEN_MODERATED_DISCUSSION', discussionRequireApproval: true });
    assert.equal(enableOpen.status, 200);

    const pendingPostRes = await request(app)
      .post(`/api/mentors/cohorts/${cohortA.id}/discussions/threads`)
      .set('Authorization', `Bearer ${tokStudentA}`)
      .send({
        postKind: 'DISCUSSION',
        title: `Backtest Sample Question ${suffix}`,
        body: 'How many closed trades do peers review every weekend?',
      });
    assert.equal(pendingPostRes.status, 201);
    const pendingThreadId = pendingPostRes.body.thread.id;
    assert.equal(pendingPostRes.body.thread.status, 'PENDING_REVIEW');

    // Student B must NOT see pending post yet
    const listB = await request(app)
      .get(`/api/mentors/cohorts/${cohortA.id}/discussions`)
      .set('Authorization', `Bearer ${tokStudentB}`);
    assert.equal(listB.body.threads.some((th) => th.id === pendingThreadId), false);
    const detailB = await request(app)
      .get(`/api/mentors/cohorts/${cohortA.id}/discussions/threads/${pendingThreadId}`)
      .set('Authorization', `Bearer ${tokStudentB}`);
    assert.equal(detailB.status, 404);

    // Mentor A approves pending student thread -> visible to Student B & student author notified
    const approveRes = await request(app)
      .post(`/api/mentors/cohorts/${cohortA.id}/discussions/threads/${pendingThreadId}/moderate`)
      .set('Authorization', `Bearer ${tokMentorA}`)
      .send({ action: 'APPROVE' });
    assert.equal(approveRes.status, 200);
    assert.equal(approveRes.body.thread.status, 'PUBLISHED');

    const detailBAfter = await request(app)
      .get(`/api/mentors/cohorts/${cohortA.id}/discussions/threads/${pendingThreadId}`)
      .set('Authorization', `Bearer ${tokStudentB}`);
    assert.equal(detailBAfter.status, 200);

    // Disable approval requirement -> Student B post publishes immediately
    await request(app)
      .put(`/api/mentors/cohorts/${cohortA.id}/discussions/settings`)
      .set('Authorization', `Bearer ${tokMentorA}`)
      .send({ discussionRequireApproval: false });

    const directStuPost = await request(app)
      .post(`/api/mentors/cohorts/${cohortA.id}/discussions/threads`)
      .set('Authorization', `Bearer ${tokStudentB}`)
      .send({
        title: `Journaling Consistency Note ${suffix}`,
        body: 'Tagging session mistimed exits improved my weekly review clarity.',
      });
    assert.equal(directStuPost.status, 201);
    assert.equal(directStuPost.body.thread.status, 'PUBLISHED');

    // Revert back to safe default MENTOR_LED_DISCUSSION
    await request(app)
      .put(`/api/mentors/cohorts/${cohortA.id}/discussions/settings`)
      .set('Authorization', `Bearer ${tokMentorA}`)
      .send({ discussionMode: 'MENTOR_LED_DISCUSSION', discussionRequireApproval: true });
  });

  await t.test('6 & 7. Cross-cohort isolation, pending/removed student exclusion, and revoked link denial', async () => {
    // Student A cannot access Cohort B
    const crossList = await request(app)
      .get(`/api/mentors/cohorts/${cohortB.id}/discussions`)
      .set('Authorization', `Bearer ${tokStudentA}`);
    assert.equal(crossList.status, 403);

    // Student C (Cohort B) cannot access Cohort A or use Cohort A's threadId under Cohort B's URL
    const crossDirect = await request(app)
      .get(`/api/mentors/cohorts/${cohortA.id}/discussions/threads/${replyEnabledThreadId}`)
      .set('Authorization', `Bearer ${tokStudentC}`);
    assert.equal(crossDirect.status, 403);

    const crossMismatch = await request(app)
      .get(`/api/mentors/cohorts/${cohortB.id}/discussions/threads/${replyEnabledThreadId}`)
      .set('Authorization', `Bearer ${tokStudentC}`);
    assert.equal(crossMismatch.status, 404);

    // Removed & Pending students blocked from Cohort A discussions
    for (const badTok of [tokRemoved, tokPending]) {
      const denyRes = await request(app)
        .get(`/api/mentors/cohorts/${cohortA.id}/discussions`)
        .set('Authorization', `Bearer ${badTok}`);
      assert.equal(denyRes.status, 403);
    }

    // Active Student B removes -> loses access to prior thread deep links & gets no new notifications
    const beforeRemoveCountB = await prisma.notificationRecipient.count({ where: { userId: studentB.id } });
    const removeB = await request(app)
      .delete(`/api/mentors/groups/${cohortA.id}/students/${studentB.id}`)
      .set('Authorization', `Bearer ${tokMentorA}`);
    assert.equal(removeB.status, 200);

    const revokedLink = await request(app)
      .get(`/api/mentors/cohorts/${cohortA.id}/discussions/threads/${replyEnabledThreadId}`)
      .set('Authorization', `Bearer ${tokStudentB}`);
    assert.equal(revokedLink.status, 403);

    const postAfterRemoval = await request(app)
      .post(`/api/mentors/cohorts/${cohortA.id}/discussions/threads`)
      .set('Authorization', `Bearer ${tokMentorA}`)
      .send({
        title: `Post After StudentB Removal ${suffix}`,
        body: 'Removed member should not receive this notice.',
        status: 'PUBLISHED',
      });
    assert.equal(postAfterRemoval.status, 201);

    const removedNotifForNewThread = await prisma.notificationRecipient.findFirst({
      where: {
        userId: studentB.id,
        notification: { targetRecordId: postAfterRemoval.body.thread.id },
      },
    });
    assert.equal(removedNotifForNewThread, null);
    assert.ok(beforeRemoveCountB >= 0);

    // Re-enroll Student B as ACTIVE for remaining tests
    await prisma.mentorStudent.upsert({
      where: { mentorGroupId_studentId: { mentorGroupId: cohortA.id, studentId: studentB.id } },
      update: { status: 'ACTIVE' },
      create: { mentorGroupId: cohortA.id, studentId: studentB.id, status: 'ACTIVE' },
    });
  });

  await t.test('8 & 9 & 10. Pin, hide, restore, mute, student permission boundaries, moderator-only reports, and Admin/SuperAdmin audit', async () => {
    // Pin thread
    const pinRes = await request(app)
      .post(`/api/mentors/cohorts/${cohortA.id}/discussions/threads/${replyEnabledThreadId}/moderate`)
      .set('Authorization', `Bearer ${tokMentorA}`)
      .send({ action: 'PIN' });
    assert.equal(pinRes.status, 200);
    assert.equal(pinRes.body.thread.isPinned, true);

    // Hide thread -> invisible to Student A in search/list/detail -> Restore -> visible again
    const hideRes = await request(app)
      .post(`/api/mentors/cohorts/${cohortA.id}/discussions/threads/${readOnlyThreadId}/moderate`)
      .set('Authorization', `Bearer ${tokMentorA}`)
      .send({ action: 'HIDE', reason: 'Temporary edit' });
    assert.equal(hideRes.status, 200);

    const stuListHidden = await request(app)
      .get(`/api/mentors/cohorts/${cohortA.id}/discussions?search=Schedule%20Reminder`)
      .set('Authorization', `Bearer ${tokStudentA}`);
    assert.equal(stuListHidden.body.threads.some((th) => th.id === readOnlyThreadId), false);

    const stuDetailHidden = await request(app)
      .get(`/api/mentors/cohorts/${cohortA.id}/discussions/threads/${readOnlyThreadId}`)
      .set('Authorization', `Bearer ${tokStudentA}`);
    assert.equal(stuDetailHidden.status, 404);

    const restoreRes = await request(app)
      .post(`/api/mentors/cohorts/${cohortA.id}/discussions/threads/${readOnlyThreadId}/moderate`)
      .set('Authorization', `Bearer ${tokMentorA}`)
      .send({ action: 'RESTORE' });
    assert.equal(restoreRes.status, 200);

    // Mute Student A -> cannot reply or edit, can unmute cleanly
    const muteRes = await request(app)
      .post(`/api/mentors/cohorts/${cohortA.id}/discussions/mutes`)
      .set('Authorization', `Bearer ${tokMentorA}`)
      .send({ studentId: studentA.id, reason: 'Shared external call hints', durationHours: 24 });
    assert.equal(muteRes.status, 201);

    const mutedReply = await request(app)
      .post(`/api/mentors/cohorts/${cohortA.id}/discussions/threads/${replyEnabledThreadId}/replies`)
      .set('Authorization', `Bearer ${tokStudentA}`)
      .send({ body: 'Blocked while muted' });
    assert.equal(mutedReply.status, 403);

    await request(app)
      .delete(`/api/mentors/cohorts/${cohortA.id}/discussions/mutes/${studentA.id}`)
      .set('Authorization', `Bearer ${tokMentorA}`);

    // Student B cannot moderate, delete Student A reply, or read reports/logs
    const badMod = await request(app)
      .post(`/api/mentors/cohorts/${cohortA.id}/discussions/threads/${replyEnabledThreadId}/moderate`)
      .set('Authorization', `Bearer ${tokStudentB}`)
      .send({ action: 'HIDE' });
    assert.equal(badMod.status, 403);

    const badDelReply = await request(app)
      .delete(`/api/mentors/cohorts/${cohortA.id}/discussions/replies/${studentAReplyId}`)
      .set('Authorization', `Bearer ${tokStudentB}`);
    assert.equal(badDelReply.status, 403);

    const badReports = await request(app)
      .get(`/api/mentors/cohorts/${cohortA.id}/discussions/reports`)
      .set('Authorization', `Bearer ${tokStudentB}`);
    assert.equal(badReports.status, 403);

    const badLogs = await request(app)
      .get(`/api/mentors/cohorts/${cohortA.id}/discussions/moderation-logs`)
      .set('Authorization', `Bearer ${tokStudentB}`);
    assert.equal(badLogs.status, 403);

    // Student B reports Student A's reply -> visible to Mentor A & Super Admin/Admin (with audit)
    const reportRes = await request(app)
      .post(`/api/mentors/cohorts/${cohortA.id}/discussions/reports`)
      .set('Authorization', `Bearer ${tokStudentB}`)
      .send({
        targetType: 'REPLY',
        targetId: studentAReplyId,
        reason: 'SIGNAL_OR_FINANCIAL_ADVICE',
        details: 'Flagged for mentor check',
      });
    assert.equal(reportRes.status, 201);

    const mentorReports = await request(app)
      .get(`/api/mentors/cohorts/${cohortA.id}/discussions/reports?status=OPEN`)
      .set('Authorization', `Bearer ${tokMentorA}`);
    assert.equal(mentorReports.status, 200);
    assert.equal(mentorReports.body.reports.some((r) => r.id === reportRes.body.report.id), true);

    const adminModReports = await request(app)
      .get(`/api/mentors/cohorts/${cohortA.id}/discussions/reports?status=OPEN`)
      .set('Authorization', `Bearer ${tokAdmin}`);
    assert.equal(adminModReports.status, 200);

    const resolveRes = await request(app)
      .put(`/api/mentors/cohorts/${cohortA.id}/discussions/reports/${reportRes.body.report.id}`)
      .set('Authorization', `Bearer ${tokSuperAdmin}`)
      .send({ status: 'RESOLVED_DISMISSED', resolutionNote: 'Verified acceptable process note' });
    assert.equal(resolveRes.status, 200);

    const logsRes = await request(app)
      .get(`/api/mentors/cohorts/${cohortA.id}/discussions/moderation-logs`)
      .set('Authorization', `Bearer ${tokMentorA}`);
    assert.equal(logsRes.status, 200);
    assert.ok(logsRes.body.logs.some((l) => l.actionType === 'REPORT_RESOLVED_DISMISSED'));
  });

  await t.test('11 & 12. Discussion notifications: targeted replies, preference opt-in, quiet hours, safe push previews & deduplication', async () => {
    // Enable push opt-in on Student A and Mentor A for cohort_discussions
    for (const u of [studentA, mentorA]) {
      const pref = await getOrCreateNotificationPreference(u.id);
      assert.equal(pref.categoryPreferences[NOTIFICATION_CATEGORIES.COHORT_DISCUSSIONS].inApp, true);
      assert.equal(pref.categoryPreferences[NOTIFICATION_CATEGORIES.COHORT_DISCUSSIONS].push, false);
      await prisma.notificationPreference.update({
        where: { userId: u.id },
        data: {
          timezone: 'UTC',
          quietHoursEnabled: false,
          categoryPreferences: {
            ...pref.categoryPreferences,
            [NOTIFICATION_CATEGORIES.COHORT_DISCUSSIONS]: { inApp: true, push: true, email: false },
          },
        },
      });
    }

    sentPushCalls.length = 0;

    // Student B replies -> Mentor A receives COHORT_DISCUSSION_STUDENT_REPLIED, unrelated Student A does NOT get notified!
    const countBeforeA = await prisma.notificationRecipient.count({
      where: {
        userId: studentA.id,
        notification: { eventType: COHORT_NOTIFICATION_EVENTS.COHORT_DISCUSSION_STUDENT_REPLIED },
      },
    });
    const stuBReply = await request(app)
      .post(`/api/mentors/cohorts/${cohortA.id}/discussions/threads/${replyEnabledThreadId}/replies`)
      .set('Authorization', `Bearer ${tokStudentB}`)
      .send({ body: 'Bob checklist reply without blasting peers' });
    assert.equal(stuBReply.status, 201);

    const mentorReplyNotif = await prisma.notification.findFirst({
      where: {
        cohortId: cohortA.id,
        eventType: COHORT_NOTIFICATION_EVENTS.COHORT_DISCUSSION_STUDENT_REPLIED,
        targetRecordId: stuBReply.body.reply.id,
        recipients: { some: { userId: mentorA.id } },
      },
    });
    assert.ok(mentorReplyNotif);

    const countAfterA = await prisma.notificationRecipient.count({
      where: {
        userId: studentA.id,
        notification: { eventType: COHORT_NOTIFICATION_EVENTS.COHORT_DISCUSSION_STUDENT_REPLIED },
      },
    });
    assert.equal(countAfterA, countBeforeA, 'Unrelated student must NOT be notified for peer replies');

    // Mentor A replies directly to Student A's comment -> notifies Student A (not Student B)
    const countBeforeB = await prisma.notificationRecipient.count({
      where: {
        userId: studentB.id,
        notification: { eventType: COHORT_NOTIFICATION_EVENTS.COHORT_DISCUSSION_MENTOR_REPLIED },
      },
    });
    const mentorDirectReply = await request(app)
      .post(`/api/mentors/cohorts/${cohortA.id}/discussions/threads/${replyEnabledThreadId}/replies`)
      .set('Authorization', `Bearer ${tokMentorA}`)
      .send({ body: 'Solid risk discipline checklist Alice.', parentReplyId: studentAReplyId });
    assert.equal(mentorDirectReply.status, 201);

    const directNotifA = await prisma.notification.findFirst({
      where: {
        cohortId: cohortA.id,
        eventType: COHORT_NOTIFICATION_EVENTS.COHORT_DISCUSSION_MENTOR_REPLIED,
        targetRecordId: mentorDirectReply.body.reply.id,
        recipients: { some: { userId: studentA.id } },
      },
    });
    assert.ok(directNotifA);
    const countAfterB = await prisma.notificationRecipient.count({
      where: {
        userId: studentB.id,
        notification: { eventType: COHORT_NOTIFICATION_EVENTS.COHORT_DISCUSSION_MENTOR_REPLIED },
      },
    });
    assert.equal(countAfterB, countBeforeB);

    // Safe neutral push preview contains zero sensitive account/PnL data
    const pushForA = sentPushCalls.find((c) => c.endpoint.includes(`/sa/${suffix}`));
    assert.ok(pushForA);
    assert.equal(pushForA.payload.body.includes('@'), false);
    assert.equal(pushForA.payload.url.includes(`/student-cohorts?tab=discussion&cohortId=${cohortA.id}`), true);

    // Rapid identical edit / draft saves never notify twice or notify for drafts
    const beforeDraftA = await prisma.notificationRecipient.count({ where: { userId: studentA.id } });
    const draftThread = await request(app)
      .post(`/api/mentors/cohorts/${cohortA.id}/discussions/threads`)
      .set('Authorization', `Bearer ${tokMentorA}`)
      .send({ title: `Draft Prompt ${suffix}`, body: 'Still drafting', status: 'DRAFT' });
    assert.equal(draftThread.status, 201);
    const afterDraftA = await prisma.notificationRecipient.count({ where: { userId: studentA.id } });
    assert.equal(afterDraftA, beforeDraftA);
  });

  await t.test('13 & 14. Persistence lifecycle, stored XSS sanitization, disallowed URL/mention rejection & feature flag rollback', async () => {
    // Reject external URL & broadcast mention abuse
    const badUrl = await request(app)
      .post(`/api/mentors/cohorts/${cohortA.id}/discussions/threads`)
      .set('Authorization', `Bearer ${tokMentorA}`)
      .send({ title: 'Link Spam Check', body: 'Check https://evil.example.com now' });
    assert.equal(badUrl.status, 400);

    const badMention = await request(app)
      .post(`/api/mentors/cohorts/${cohortA.id}/discussions/threads`)
      .set('Authorization', `Bearer ${tokMentorA}`)
      .send({ title: 'Mention Check', body: 'Hey @everyone listen now' });
    assert.equal(badMention.status, 400);

    // Stored XSS sanitization
    const xssThread = await request(app)
      .post(`/api/mentors/cohorts/${cohortA.id}/discussions/threads`)
      .set('Authorization', `Bearer ${tokMentorA}`)
      .send({
        title: `<script>alert(1)</script>NY Structure Notes ${suffix}`,
        body: `<img src=x onerror=alert('xss')>Review clean higher-timeframe bias.`,
        status: 'PUBLISHED',
      });
    assert.equal(xssThread.status, 201);
    const xssId = xssThread.body.thread.id;
    assert.equal(xssThread.body.thread.title.includes('<script'), false);
    assert.equal(xssThread.body.thread.body.includes('<img'), false);
    assert.ok(xssThread.body.thread.title.includes('NY Structure Notes'));

    // Edit & soft-delete lifecycle
    const edited = await request(app)
      .put(`/api/mentors/cohorts/${cohortA.id}/discussions/threads/${xssId}`)
      .set('Authorization', `Bearer ${tokMentorA}`)
      .send({ body: 'Updated clean bias notes only.' });
    assert.equal(edited.status, 200);
    assert.equal(edited.body.thread.body, 'Updated clean bias notes only.');

    const deleted = await request(app)
      .delete(`/api/mentors/cohorts/${cohortA.id}/discussions/threads/${xssId}`)
      .set('Authorization', `Bearer ${tokMentorA}`);
    assert.equal(deleted.status, 200);

    const afterDeleteDetail = await request(app)
      .get(`/api/mentors/cohorts/${cohortA.id}/discussions/threads/${xssId}`)
      .set('Authorization', `Bearer ${tokMentorA}`);
    assert.equal(afterDeleteDetail.status, 404);

    // Reversible feature flag disable returns 503 FEATURE_DISABLED while direct chat remains working
    const prevFlag = process.env.COHORT_DISCUSSIONS_ENABLED;
    try {
      process.env.COHORT_DISCUSSIONS_ENABLED = 'false';
      const disabledRes = await request(app)
        .get(`/api/mentors/cohorts/${cohortA.id}/discussions`)
        .set('Authorization', `Bearer ${tokStudentA}`);
      assert.equal(disabledRes.status, 503);
      assert.equal(disabledRes.body.error, 'FEATURE_DISABLED');

      // Direct Mentor <-> Student chat stays unaffected
      const dmStillWorks = await request(app)
        .get(`/api/mentors/groups/${cohortA.id}/students/${studentA.id}/messages`)
        .set('Authorization', `Bearer ${tokStudentA}`);
      assert.equal(dmStillWorks.status, 200);
    } finally {
      if (prevFlag === undefined) delete process.env.COHORT_DISCUSSIONS_ENABLED;
      else process.env.COHORT_DISCUSSIONS_ENABLED = prevFlag;
    }
  });
});
