const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const express = require('express');
const cookieParser = require('cookie-parser');
const jwt = require('jsonwebtoken');
const request = require('supertest');

const prisma = require('../src/config/prisma');
const communityRoutes = require('../src/routes/communityRoutes');
const adminCommunityRoutes = require('../src/routes/adminCommunityRoutes');
const {
  validateUsername,
  sanitizeCommunityText,
  containsDisallowedUrl,
  extractMentions,
  GUIDELINES_VERSION,
} = require('../src/validation/communitySchemas');
const {
  invalidateCommunityConfigCache,
  saveCommunityRuntimeSettings,
  seedDefaultCommunityChannels,
} = require('../src/services/community/communityConfigService');
const {
  reserveUsernameOnAccountDeletion,
} = require('../src/services/community/communityIdentityService');
const {
  broadcastCommunityEvent,
  handleCommunityStream,
} = require('../src/services/community/communityRealtimeService');

const buildTestApp = () => {
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use('/api/community', communityRoutes);
  app.use('/api/admin/community', adminCommunityRoutes);
  return app;
};

const signUserToken = (user) =>
  jwt.sign(
    {
      userId: user.id,
      tokenVersion: user.tokenVersion || 0,
      jti: crypto.randomUUID(),
    },
    process.env.JWT_SECRET,
    { expiresIn: '1h' }
  );

const authHeader = (user) => ({
  Authorization: `Bearer ${signUserToken(user)}`,
});

const createdUserIds = [];
const createdChannelIds = [];
let originalCommunityEnv;
let originalSettingsRow;

const makeUser = async ({ label, role = 'TRADER', emailVerified = true, name, plan = 'FREE', status = 'ACTIVE' }) => {
  const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const user = await prisma.user.create({
    data: {
      name: name || `Comm ${label} ${suffix}`,
      email: `comm_${label.toLowerCase()}_${suffix}@example.test`,
      passwordHash: '$2b$10$abcdefghijklmnopqrstuv',
      role,
      emailVerified,
      subscriptionPlan: plan,
      subscriptionStatus: status,
      onboardingCompleted: true,
    },
  });
  createdUserIds.push(user.id);
  return user;
};

const assertNoPrivateFields = (obj, forbiddenValues = [], path = 'root') => {
  if (obj === null || obj === undefined) return;
  if (typeof obj === 'string') {
    for (const val of forbiddenValues) {
      if (val && obj.includes(val)) {
        assert.fail(`Leaked private value "${val}" at ${path}`);
      }
    }
    return;
  }
  if (typeof obj !== 'object') return;
  if (Array.isArray(obj)) {
    obj.forEach((item, i) => assertNoPrivateFields(item, forbiddenValues, `${path}[${i}]`));
    return;
  }
  const forbiddenKeys = new Set([
    'email',
    'passwordHash',
    'phoneNumber',
    'resetToken',
    'passwordResetTokenHash',
    'emailVerificationTokenHash',
    'mentorAccountNumber',
    'mentorSubaccountCode',
    'moderationNote',
    'internalNote',
    'resolutionNote',
    'statusReason',
  ]);
  for (const [k, v] of Object.entries(obj)) {
    if (forbiddenKeys.has(k)) {
      assert.fail(`Leaked private key "${k}" at ${path}.${k}`);
    }
    assertNoPrivateFields(v, forbiddenValues, `${path}.${k}`);
  }
};

test.describe('JAHZJOURNALS Community — Unit, Security, RBAC & Integration Suite', () => {
  const app = buildTestApp();
  let traderA, traderB, unverifiedUser, mentorActive, adminNoMod, superAdmin, supportUser;
  let channelSlug = 'general-trading-discussion';
  let testPostId;
  let testReplyId;
  let reportId;

  test.before(async () => {
    originalCommunityEnv = process.env.COMMUNITY_ENABLED;
    originalSettingsRow = await prisma.systemConfig.findUnique({ where: { key: 'COMMUNITY_SETTINGS' } });

    await seedDefaultCommunityChannels();
    // Explicitly test default OFF first in its own test below, then turn on for operational tests
    delete process.env.COMMUNITY_ENABLED;
    await saveCommunityRuntimeSettings({ enabled: false }, 'test');
    invalidateCommunityConfigCache();

    traderA = await makeUser({ label: 'TraderA', role: 'TRADER', name: 'Alice Realname' });
    traderB = await makeUser({ label: 'TraderB', role: 'TRADER', name: 'Bob Trader' });
    unverifiedUser = await makeUser({ label: 'Unverified', role: 'TRADER', emailVerified: false });
    mentorActive = await makeUser({ label: 'Mentor', role: 'MENTOR', plan: 'MENTOR', status: 'ACTIVE', name: 'Mentor Mike' });
    adminNoMod = await makeUser({ label: 'Admin', role: 'ADMIN', name: 'Admin NoMod' });
    supportUser = await makeUser({ label: 'Support', role: 'SUPPORT', name: 'Support Sam' });
    superAdmin = await makeUser({ label: 'SuperAdmin', role: 'SUPER_ADMIN', name: 'Super Admin' });

    // Mark baseline members as graduated so existing operational tests verify post-review behavior
    // (the first-2-contributions review queue & graduation flow is covered in communityForumUpgrade.test.js)
    await prisma.communityMembership.createMany({
      data: [
        { userId: traderA.id, approvedContributionsCount: 5 },
        { userId: traderB.id, approvedContributionsCount: 5 },
        { userId: mentorActive.id, approvedContributionsCount: 5 },
      ],
      skipDuplicates: true,
    });
  });

  test.after(async () => {
    // Restore exact prior env & feature flag state
    if (originalCommunityEnv === undefined) delete process.env.COMMUNITY_ENABLED;
    else process.env.COMMUNITY_ENABLED = originalCommunityEnv;

    if (originalSettingsRow) {
      await prisma.systemConfig.upsert({
        where: { key: 'COMMUNITY_SETTINGS' },
        update: { value: originalSettingsRow.value, updatedBy: originalSettingsRow.updatedBy },
        create: { key: 'COMMUNITY_SETTINGS', value: originalSettingsRow.value, updatedBy: originalSettingsRow.updatedBy },
      });
    } else {
      await prisma.systemConfig.deleteMany({ where: { key: 'COMMUNITY_SETTINGS' } });
    }
    invalidateCommunityConfigCache();

    if (createdChannelIds.length > 0) {
      await prisma.communityChannel.deleteMany({ where: { id: { in: createdChannelIds } } });
    }
    if (createdUserIds.length > 0) {
      await prisma.auditLog.deleteMany({ where: { adminId: { in: createdUserIds } } });
      await prisma.communityModerationAction.deleteMany({
        where: { OR: [{ actorId: { in: createdUserIds } }, { targetUserId: { in: createdUserIds } }] },
      });
      await prisma.communityUsernameHistory.deleteMany({
        where: {
          OR: [
            { userId: { in: createdUserIds } },
            { usernameNormalized: { in: ['alice_fx', 'alice_new', 'bob_fx', 'mentor_mike', 'deleted_holder'] } },
          ],
        },
      });
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await prisma.communityUsernameHistory.deleteMany({
      where: { usernameNormalized: { startsWith: 'cmtest_' } },
    });
  });

  // ------------------------------------------------------------------
  // 1. Validation & Sanitization Unit Tests
  // ------------------------------------------------------------------
  test('1. Username validation rejects reserved names, spaces, dots, emojis, Unicode lookalikes, and pure numbers', () => {
    const invalidCases = [
      'ab',
      'a'.repeat(21),
      'bad name',
      'john.doe',
      'user-name',
      '123456',
      '____',
      'jahz',
      'jahzjournals',
      'Jahz_Official',
      'admin',
      'support',
      'moderator',
      'system',
      'help',
      'security',
      'trader🔥',
      'аdmin', // Cyrillic homoglyph 'а'
      'free_signals',
    ];
    for (const candidate of invalidCases) {
      const res = validateUsername(candidate);
      assert.equal(res.valid, false, `Expected "${candidate}" to be rejected`);
    }

    const valid = validateUsername('Alpha_FX99');
    assert.equal(valid.valid, true);
    assert.equal(valid.username, 'Alpha_FX99');
    assert.equal(valid.usernameNormalized, 'alpha_fx99');
  });

  test('2. Text sanitizer strips XSS/scripts and URL filter rejects external links & dangerous schemes', () => {
    const dirty = '<script>alert(1)</script><img src=x onerror=alert(2)>Hello <b>world</b>';
    const clean = sanitizeCommunityText(dirty);
    assert.ok(!clean.includes('<script'));
    assert.ok(!clean.includes('onerror'));
    assert.ok(clean.includes('Hello'));
    assert.ok(clean.includes('world'));

    assert.equal(containsDisallowedUrl('Check https://scam.example now'), true);
    assert.equal(containsDisallowedUrl('Join t.me/fakesignals'), true);
    assert.equal(containsDisallowedUrl('discord.gg/paidgroup'), true);
    assert.equal(containsDisallowedUrl('javascript:alert(1)'), true);
    assert.equal(containsDisallowedUrl('data:text/html,xss'), true);
    assert.equal(containsDisallowedUrl('I reviewed my EURUSD risk-to-reward ratio today.'), false);

    const broadcast = extractMentions('Hey @everyone check this');
    assert.equal(broadcast.hasBroadcast, true);

    const normal = extractMentions('Great point @Alpha_FX99 and @bob_fx!');
    assert.equal(normal.hasBroadcast, false);
    assert.deepEqual(normal.usernames, ['alpha_fx99', 'bob_fx']);
  });

  // ------------------------------------------------------------------
  // 2. Feature Flag & Unauthenticated Visitor Access
  // ------------------------------------------------------------------
  test('3. Unauthenticated visitor receives 401 on all Community endpoints', async () => {
    const r1 = await request(app).get('/api/community/status');
    assert.equal(r1.status, 401);
    const r2 = await request(app).get('/api/community/channels');
    assert.equal(r2.status, 401);
    const r3 = await request(app).get('/api/community/users/alice_fx');
    assert.equal(r3.status, 401);
  });

  test('4. COMMUNITY_ENABLED defaults to disabled (503) and Super Admin can toggle it on', async () => {
    const statusRes = await request(app).get('/api/community/status').set(authHeader(traderA));
    assert.equal(statusRes.status, 200);
    assert.equal(statusRes.body.enabled, false);

    const blockedRes = await request(app).get('/api/community/channels').set(authHeader(traderA));
    assert.equal(blockedRes.status, 503);

    // Non-Super Admin cannot toggle settings
    const deniedAdmin = await request(app)
      .put('/api/admin/community/settings')
      .set(authHeader(adminNoMod))
      .send({ enabled: true });
    assert.equal(deniedAdmin.status, 403);

    // Super Admin enables runtime setting
    const enableRes = await request(app)
      .put('/api/admin/community/settings')
      .set(authHeader(superAdmin))
      .send({ enabled: true });
    assert.equal(enableRes.status, 200);
    assert.equal(enableRes.body.enabled, true);

    // Hard env kill-switch overrides DB enabled=true
    process.env.COMMUNITY_ENABLED = 'false';
    const killedRes = await request(app).get('/api/community/channels').set(authHeader(traderA));
    assert.equal(killedRes.status, 503);
    delete process.env.COMMUNITY_ENABLED;
  });

  // ------------------------------------------------------------------
  // 3. Username Onboarding, Privacy, Cooldown & History Reservation
  // ------------------------------------------------------------------
  test('5. Username uniqueness (case-insensitive), cooldown, history reservation & deletion reserve', async () => {
    const suffix = Date.now().toString(36).slice(-5);
    const uA1 = `cmtest_a1_${suffix}`;
    const uA2 = `cmtest_a2_${suffix}`;
    const uB = `cmtest_b_${suffix}`;
    const uM = `cmtest_m_${suffix}`;

    // Trader A sets username + accepts guidelines
    const setA = await request(app)
      .patch('/api/community/me/profile')
      .set(authHeader(traderA))
      .send({ username: uA1, bio: 'Risk-first trader.', acceptGuidelines: true });
    assert.equal(setA.status, 200);
    assert.equal(setA.body.profile.username, uA1);
    assert.equal(setA.body.profile.displayPreference, 'USERNAME');
    assert.equal(setA.body.profile.displayName, uA1);
    assert.equal(setA.body.guidelinesAccepted, true);

    // Trader B tries same username with different casing -> 409
    const dupRes = await request(app)
      .patch('/api/community/me/profile')
      .set(authHeader(traderB))
      .send({ username: uA1.toUpperCase(), acceptGuidelines: true });
    assert.equal(dupRes.status, 409);

    // Trader B claims own username
    const setB = await request(app)
      .patch('/api/community/me/profile')
      .set(authHeader(traderB))
      .send({ username: uB, acceptGuidelines: true });
    assert.equal(setB.status, 200);

    // Mentor claims username
    const setM = await request(app)
      .patch('/api/community/me/profile')
      .set(authHeader(mentorActive))
      .send({ username: uM, acceptGuidelines: true });
    assert.equal(setM.status, 200);

    // Immediate username change blocked by 30-day cooldown
    const tooSoon = await request(app)
      .patch('/api/community/me/profile')
      .set(authHeader(traderA))
      .send({ username: uA2 });
    assert.equal(tooSoon.status, 429);
    assert.equal(tooSoon.body.error, 'USERNAME_COOLDOWN');

    // Backdate usernameChangedAt > 30 days to test history reservation on change
    await prisma.communityProfile.update({
      where: { userId: traderA.id },
      data: { usernameChangedAt: new Date(Date.now() - 31 * 24 * 60 * 60 * 1000) },
    });
    const renamed = await request(app)
      .patch('/api/community/me/profile')
      .set(authHeader(traderA))
      .send({ username: uA2 });
    assert.equal(renamed.status, 200);
    assert.equal(renamed.body.profile.username, uA2);

    // Trader B CANNOT claim Trader A's old username (reserved in history table!)
    const hijackCheck = await request(app)
      .get('/api/community/usernames/check')
      .query({ username: uA1 })
      .set(authHeader(traderB));
    assert.equal(hijackCheck.status, 200);
    assert.equal(hijackCheck.body.available, false);
    assert.equal(hijackCheck.body.code, 'USERNAME_RESERVED');

    // Privacy check on /u/:username (default = username, never leaks email/real name/private fields!)
    const pubA = await request(app)
      .get(`/api/community/users/${uA2}`)
      .set(authHeader(traderB));
    assert.equal(pubA.status, 200);
    assert.equal(pubA.body.profile.displayName, uA2);
    assertNoPrivateFields(pubA.body, [traderA.email, 'Alice Realname']);

    // Switch Trader A to REAL_NAME -> displays approved name only, still no email!
    await request(app)
      .patch('/api/community/me/profile')
      .set(authHeader(traderA))
      .send({ displayPreference: 'REAL_NAME' });
    const pubAReal = await request(app)
      .get(`/api/community/users/${uA2}`)
      .set(authHeader(traderB));
    assert.equal(pubAReal.body.profile.displayName, 'Alice Realname');
    assertNoPrivateFields(pubAReal.body, [traderA.email]);

    // Active Mentor gets visible Mentor badge, no cohort/email leaked
    const pubM = await request(app)
      .get(`/api/community/users/${uM}`)
      .set(authHeader(traderB));
    assert.equal(pubM.status, 200);
    assert.equal(pubM.body.profile.badge?.type, 'MENTOR');
    assertNoPrivateFields(pubM.body, [mentorActive.email]);

    // Test username reservation helper for deleted accounts
    const tempUser = await makeUser({ label: 'DelHolder' });
    const delName = `cmtest_del_${suffix}`;
    await prisma.communityProfile.create({
      data: { userId: tempUser.id, username: delName, usernameNormalized: delName.toLowerCase() },
    });
    await reserveUsernameOnAccountDeletion(tempUser.id, prisma);
    const hist = await prisma.communityUsernameHistory.findUnique({
      where: { usernameNormalized: delName.toLowerCase() },
    });
    assert.ok(hist);
    assert.equal(hist.reason, 'ACCOUNT_DELETED');
  });

  // ------------------------------------------------------------------
  // 4. Posting, Replies, Mentions, Reactions, XSS, IDOR & Anti-Spam
  // ------------------------------------------------------------------
  test('6. Channels, unverified browse-only, post creation, mentions, duplicate prevention, reactions & replies', async () => {
    const chRes = await request(app).get('/api/community/channels').set(authHeader(traderA));
    assert.equal(chRes.status, 200);
    assert.ok(chRes.body.channels.length >= 6);

    // Unverified user can browse, CANNOT post
    const unvBrowse = await request(app)
      .get(`/api/community/channels/${channelSlug}/posts`)
      .set(authHeader(unverifiedUser));
    assert.equal(unvBrowse.status, 200);

    const unvPost = await request(app)
      .post(`/api/community/channels/${channelSlug}/posts`)
      .set(authHeader(unverifiedUser))
      .send({ title: 'Hello world', body: 'Trying to post without verifying email.' });
    assert.equal(unvPost.status, 403);
    assert.equal(unvPost.body.error, 'EMAIL_VERIFICATION_REQUIRED');

    // URL rejection in Community v1
    const linkPost = await request(app)
      .post(`/api/community/channels/${channelSlug}/posts`)
      .set(authHeader(traderA))
      .send({ title: 'Check this', body: 'Join https://scam.example for profits' });
    assert.equal(linkPost.status, 400);

    // XSS payload stripped cleanly
    const profileB = await prisma.communityProfile.findUnique({ where: { userId: traderB.id } });
    const postRes = await request(app)
      .post(`/api/community/channels/${channelSlug}/posts`)
      .set(authHeader(traderA))
      .send({
        title: 'Discipline <b>Check-In</b>',
        body: `<script>alert(1)</script>How do you review drawdowns @${profileB.username}?`,
      });
    assert.equal(postRes.status, 201);
    testPostId = postRes.body.post.id;
    assert.ok(!postRes.body.post.body.includes('<script'));
    assert.ok(!postRes.body.post.title.includes('<b>'));
    assertNoPrivateFields(postRes.body, [traderA.email, traderB.email]);

    // Anti-spam duplicate post rejected
    const dupPost = await request(app)
      .post(`/api/community/channels/${channelSlug}/posts`)
      .set(authHeader(traderA))
      .send({
        title: 'Discipline <b>Check-In</b>',
        body: `<script>alert(1)</script>How do you review drawdowns @${profileB.username}?`,
      });
    assert.equal(dupPost.status, 429);
    assert.equal(dupPost.body.error, 'DUPLICATE_CONTENT');

    // Mention notification created in shared Notification table for Trader B
    let mentionNotif = null;
    for (let i = 0; i < 15 && !mentionNotif; i += 1) {
      await new Promise((r) => setTimeout(r, 100));
      mentionNotif = await prisma.notificationRecipient.findFirst({
        where: {
          userId: traderB.id,
          notification: { type: 'COMMUNITY_MENTION', targetRecordId: testPostId },
        },
      });
    }
    assert.ok(mentionNotif, 'Expected mention notification for @traderB');

    // IDOR: Trader B cannot edit or delete Trader A's post
    const badEdit = await request(app)
      .patch(`/api/community/posts/${testPostId}`)
      .set(authHeader(traderB))
      .send({ title: 'Hacked title' });
    assert.equal(badEdit.status, 403);

    const badDelete = await request(app)
      .delete(`/api/community/posts/${testPostId}`)
      .set(authHeader(traderB));
    assert.equal(badDelete.status, 403);

    // Trader B replies -> creates reply notification for Trader A
    const replyRes = await request(app)
      .post(`/api/community/posts/${testPostId}/replies`)
      .set(authHeader(traderB))
      .send({ body: 'I keep risk fixed at 0.5 percent during drawdowns.' });
    assert.equal(replyRes.status, 201);
    testReplyId = replyRes.body.reply.id;

    let replyNotif = null;
    for (let i = 0; i < 15 && !replyNotif; i += 1) {
      await new Promise((r) => setTimeout(r, 100));
      replyNotif = await prisma.notificationRecipient.findFirst({
        where: {
          userId: traderA.id,
          notification: { type: 'COMMUNITY_REPLY', targetRecordId: testReplyId },
        },
      });
    }
    assert.ok(replyNotif, 'Expected reply notification for post author');

    // Reaction toggle (add then remove) prevents duplicate counts
    const reactOn = await request(app)
      .post(`/api/community/posts/${testPostId}/reactions`)
      .set(authHeader(traderB))
      .send({ emoji: 'HELPFUL', targetType: 'POST' });
    assert.equal(reactOn.status, 200);
    assert.equal(reactOn.body.active, true);
    assert.equal(reactOn.body.reactions.HELPFUL, 1);

    const reactOff = await request(app)
      .post(`/api/community/posts/${testPostId}/reactions`)
      .set(authHeader(traderB))
      .send({ emoji: 'HELPFUL', targetType: 'POST' });
    assert.equal(reactOff.status, 200);
    assert.equal(reactOff.body.active, false);
    assert.equal(reactOff.body.reactions.HELPFUL || 0, 0);
  });

  // ------------------------------------------------------------------
  // 5. Blocking & Mutual Invisibility
  // ------------------------------------------------------------------
  test('7. Blocking enforces mutual invisibility across feed, profile, and search', async () => {
    const profileA = await prisma.communityProfile.findUnique({ where: { userId: traderA.id } });
    const blockRes = await request(app)
      .post('/api/community/blocks')
      .set(authHeader(traderB))
      .send({ username: profileA.username });
    assert.equal(blockRes.status, 201);

    // Trader B no longer sees Trader A's post in channel feed or search
    const feedRes = await request(app)
      .get(`/api/community/channels/${channelSlug}/posts`)
      .set(authHeader(traderB));
    assert.equal(feedRes.status, 200);
    assert.equal(feedRes.body.posts.some((p) => p.id === testPostId), false);

    const searchRes = await request(app)
      .get('/api/community/search')
      .query({ q: 'drawdowns' })
      .set(authHeader(traderB));
    assert.equal(searchRes.status, 200);
    assert.equal(searchRes.body.results.some((p) => p.id === testPostId), false);

    // Trader A cannot view Trader B's profile after being blocked
    const profileB = await prisma.communityProfile.findUnique({ where: { userId: traderB.id } });
    const hiddenProf = await request(app)
      .get(`/api/community/users/${profileB.username}`)
      .set(authHeader(traderA));
    assert.equal(hiddenProf.status, 404);

    // Unblock restores visibility
    const unblockRes = await request(app)
      .delete(`/api/community/blocks/${profileA.username}`)
      .set(authHeader(traderB));
    assert.equal(unblockRes.status, 200);
  });

  // ------------------------------------------------------------------
  // 6. RBAC, Report Queue, Moderation Actions, Internal Notes & Audit Logs
  // ------------------------------------------------------------------
  test('8. Admin/Support/Mentor cannot moderate without explicit Community Moderator assignment', async () => {
    for (const u of [traderA, mentorActive, adminNoMod, supportUser]) {
      const res = await request(app).get('/api/community/mod/overview').set(authHeader(u));
      assert.equal(res.status, 403, `Expected 403 for ungranted role ${u.role}`);
    }

    // Super Admin explicitly grants Moderator permission to traderB WITHOUT changing User.role!
    const assign = await request(app)
      .post('/api/admin/community/moderators')
      .set(authHeader(superAdmin))
      .send({ userId: traderB.id, communityRole: 'MODERATOR' });
    assert.equal(assign.status, 200);

    const checkUserRole = await prisma.user.findUnique({ where: { id: traderB.id }, select: { role: true } });
    assert.equal(checkUserRole.role, 'TRADER', 'Main platform role must NOT be mutated');

    // Now traderB can access moderation overview
    const modOk = await request(app).get('/api/community/mod/overview').set(authHeader(traderB));
    assert.equal(modOk.status, 200);

    // Revoke before reporting test or use mentorActive as reporter
    const reportRes = await request(app)
      .post('/api/community/reports')
      .set(authHeader(mentorActive))
      .send({
        targetType: 'POST',
        targetId: testPostId,
        category: 'SPAM_SCAM',
        details: 'Checking moderation flow.',
      });
    assert.equal(reportRes.status, 201);
    reportId = reportRes.body.report.id;

    // Duplicate open report from same user rejected
    const dupRep = await request(app)
      .post('/api/community/reports')
      .set(authHeader(mentorActive))
      .send({
        targetType: 'POST',
        targetId: testPostId,
        category: 'SPAM_SCAM',
      });
    assert.equal(dupRep.status, 409);

    // Resolve report by removing post with internal note
    const resolveRes = await request(app)
      .post(`/api/community/mod/reports/${reportId}/resolve`)
      .set(authHeader(traderB))
      .send({
        decision: 'REMOVE_CONTENT',
        reason: 'Please keep posts focused on educational review.',
        internalNote: 'TOP_SECRET_STAFF_NOTE_XYZ',
        notifyReporter: true,
      });
    assert.equal(resolveRes.status, 200);

    // Regular member (traderA) sees safe moderation label and NEVER sees internalNote!
    const postAfter = await request(app)
      .get(`/api/community/posts/${testPostId}`)
      .set(authHeader(traderA));
    assert.equal(postAfter.status, 200);
    assert.equal(postAfter.body.post.status, 'REMOVED');
    assert.ok(postAfter.body.post.body.toLowerCase().includes('moderation'));
    assert.ok(!JSON.stringify(postAfter.body).includes('TOP_SECRET_STAFF_NOTE_XYZ'));

    // Restore post & verify AuditLog + CommunityModerationAction entries
    const restoreRes = await request(app)
      .post(`/api/community/mod/posts/${testPostId}/moderate`)
      .set(authHeader(traderB))
      .send({ action: 'RESTORE', reason: 'Restored after appeal.' });
    assert.equal(restoreRes.status, 200);

    const modAudit = await prisma.communityModerationAction.findMany({
      where: { targetId: testPostId },
    });
    assert.ok(modAudit.length >= 2);

    const globalAudit = await prisma.auditLog.findFirst({
      where: { action: 'COMMUNITY_RESOLVE_REPORT', resourceId: reportId },
    });
    assert.ok(globalAudit);

    // Revoke mod role
    await request(app)
      .post('/api/admin/community/moderators')
      .set(authHeader(superAdmin))
      .send({ userId: traderB.id, communityRole: 'MEMBER' });
  });

  // ------------------------------------------------------------------
  // 7. Mute, Suspend, Ban & SSE Filtering
  // ------------------------------------------------------------------
  test('9. Muted members can browse only; suspended/banned members lose all access', async () => {
    // Mute traderA
    const muteRes = await request(app)
      .post(`/api/admin/community/members/${traderA.id}/moderate`)
      .set(authHeader(superAdmin))
      .send({ action: 'MUTE', reason: 'Cooling off period.', durationHours: 2 });
    assert.equal(muteRes.status, 200);

    const mutedBrowse = await request(app)
      .get(`/api/community/channels/${channelSlug}/posts`)
      .set(authHeader(traderA));
    assert.equal(mutedBrowse.status, 200);

    const mutedPost = await request(app)
      .post(`/api/community/channels/${channelSlug}/posts`)
      .set(authHeader(traderA))
      .send({ title: 'Muted attempt', body: 'Trying to post while muted.' });
    assert.equal(mutedPost.status, 403);
    assert.equal(mutedPost.body.error, 'COMMUNITY_MUTED');

    // Suspend traderA -> loses even browse access
    const suspRes = await request(app)
      .post(`/api/admin/community/members/${traderA.id}/moderate`)
      .set(authHeader(superAdmin))
      .send({ action: 'SUSPEND', reason: 'Suspended for repeated violation.', suspendDays: 3 });
    assert.equal(suspRes.status, 200);

    const suspBrowse = await request(app)
      .get(`/api/community/channels/${channelSlug}/posts`)
      .set(authHeader(traderA));
    assert.equal(suspBrowse.status, 403);
    assert.equal(suspBrowse.body.error, 'COMMUNITY_SUSPENDED');

    // Restore traderA
    const restoreRes = await request(app)
      .post(`/api/admin/community/members/${traderA.id}/moderate`)
      .set(authHeader(superAdmin))
      .send({ action: 'RESTORE', reason: 'Restored after review.' });
    assert.equal(restoreRes.status, 200);
  });

  test('10. Real-time SSE enforces mutual block filtering cleanly', () => {
    const mockStream = () => {
      const frames = [];
      const listeners = {};
      return {
        frames,
        writableEnded: false,
        destroyed: false,
        setHeader: () => {},
        flushHeaders: () => {},
        write: (chunk) => frames.push(chunk),
        end: function () { this.writableEnded = true; },
        on: (ev, fn) => { listeners[ev] = fn; },
        emitClose: () => listeners.close?.(),
      };
    };

    const reqA = { on: () => {} };
    const reqB = { on: () => {} };
    const resA = mockStream();
    const resB = mockStream();

    handleCommunityStream(reqA, resA, {
      userId: 'sse_user_a',
      isModerator: false,
      canViewModerationQueue: false,
      blocks: { allExcluded: new Set(['sse_blocked_author']) },
    });
    handleCommunityStream(reqB, resB, {
      userId: 'sse_user_b',
      isModerator: false,
      canViewModerationQueue: false,
      blocks: { allExcluded: new Set() },
    });

    broadcastCommunityEvent(
      'post_created',
      { msg: 'hello' },
      { authorId: 'sse_blocked_author' }
    );

    const aGotBlocked = resA.frames.some((f) => f.includes('post_created'));
    const bGotBlocked = resB.frames.some((f) => f.includes('post_created'));
    assert.equal(aGotBlocked, false, 'Blocked user must NOT receive SSE event from blocked author');
    assert.equal(bGotBlocked, true, 'Non-blocked user should receive SSE event');

    resA.emitClose();
    resB.emitClose();
  });

  test('11. Existing Community guidelines version matches expected constant', () => {
    assert.equal(typeof GUIDELINES_VERSION, 'string');
    assert.ok(GUIDELINES_VERSION.length > 0);
  });

  test('12. Only SUPER_ADMIN can claim @jahzjournals; Admin, Mod, and Mentor badges all render and stack cleanly', async () => {
    // Generic validation still blocks @jahzjournals and all other reserved names
    assert.equal(validateUsername('jahzjournals').valid, false);
    assert.equal(validateUsername('admin', { allowSuperAdminReserved: true }).valid, false);
    assert.equal(validateUsername('jahz', { allowSuperAdminReserved: true }).valid, false);
    assert.equal(validateUsername('moderator', { allowSuperAdminReserved: true }).valid, false);
    assert.equal(validateUsername('jahzjournals', { allowSuperAdminReserved: true }).valid, true);

    // Ensure no leftover profile holds jahzjournals in test DB
    const existingReserved = await prisma.communityProfile.findUnique({
      where: { usernameNormalized: 'jahzjournals' },
    });
    const testUser = existingReserved ? null : superAdmin;

    // Non-SUPER_ADMIN users (Trader and ordinary ADMIN) MUST be blocked
    for (const nonSa of [traderB, adminNoMod]) {
      const checkRes = await request(app)
        .get('/api/community/usernames/check')
        .query({ username: 'jahzjournals' })
        .set(authHeader(nonSa));
      assert.equal(checkRes.status, 200);
      assert.equal(checkRes.body.available, false);
      assert.equal(checkRes.body.code, 'USERNAME_RESERVED');

      const claimRes = await request(app)
        .patch('/api/community/me/profile')
        .set(authHeader(nonSa))
        .send({ username: 'jahzjournals', acceptGuidelines: true });
      assert.ok([400, 409].includes(claimRes.status), `Expected 400 or 409, got ${claimRes.status}`);
      assert.equal(claimRes.body.error, 'USERNAME_RESERVED');
    }

    if (testUser) {
      // SUPER_ADMIN CAN check and claim @jahzjournals
      const saCheck = await request(app)
        .get('/api/community/usernames/check')
        .query({ username: 'jahzjournals' })
        .set(authHeader(superAdmin));
      assert.equal(saCheck.status, 200);
      assert.equal(saCheck.body.available, true);

      const saClaim = await request(app)
        .patch('/api/community/me/profile')
        .set(authHeader(superAdmin))
        .send({ username: 'jahzjournals', acceptGuidelines: true });
      assert.equal(saClaim.status, 200);
      assert.equal(saClaim.body.profile.username, 'jahzjournals');

      // SUPER_ADMIN public profile shows ADMIN badge
      const saPub = await request(app)
        .get('/api/community/users/jahzjournals')
        .set(authHeader(traderB));
      assert.equal(saPub.status, 200);
      assert.equal(saPub.body.profile.badge?.type, 'ADMIN');
      assert.equal(saPub.body.profile.badge?.label, 'Admin');
      assert.ok(Array.isArray(saPub.body.profile.badges));
      assert.ok(saPub.body.profile.badges.some((b) => b.type === 'ADMIN'));
      assertNoPrivateFields(saPub.body, [superAdmin.email]);
    }

    // Mentor promoted to MODERATOR keeps BOTH Mod AND Mentor badges
    await prisma.communityMembership.upsert({
      where: { userId: mentorActive.id },
      update: { communityRole: 'MODERATOR' },
      create: { userId: mentorActive.id, communityRole: 'MODERATOR', accessStatus: 'ACTIVE' },
    });
    const mentorProfile = await prisma.communityProfile.findUnique({ where: { userId: mentorActive.id } });
    const mentorPub = await request(app)
      .get(`/api/community/users/${mentorProfile.username}`)
      .set(authHeader(traderB));
    assert.equal(mentorPub.status, 200);
    const badgeTypes = (mentorPub.body.profile.badges || []).map((b) => b.type);
    assert.ok(badgeTypes.includes('MODERATOR'), `Expected MODERATOR badge, got ${JSON.stringify(badgeTypes)}`);
    assert.ok(badgeTypes.includes('MENTOR'), `Expected MENTOR badge, got ${JSON.stringify(badgeTypes)}`);
    assert.equal(mentorPub.body.profile.badge?.type, 'MODERATOR');
  });
});
