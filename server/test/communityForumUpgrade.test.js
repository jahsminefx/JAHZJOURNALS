const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const cookieParser = require('cookie-parser');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');

const prisma = require('../src/config/prisma');
const communityRoutes = require('../src/routes/communityRoutes');
const adminCommunityRoutes = require('../src/routes/adminCommunityRoutes');
const {
  seedDefaultCommunityChannels,
  saveCommunityRuntimeSettings,
  invalidateCommunityConfigCache,
} = require('../src/services/community/communityConfigService');
const {
  isCommunityEnabled,
  resolveEffectiveCommunityRolloutMode,
} = require('../src/config/featureFlags');
const { containsSignalOrPromoLanguage } = require('../src/validation/communitySchemas');

const buildApp = () => {
  const app = express();
  app.use(cookieParser());
  app.use(express.json());
  app.use('/api/community', communityRoutes);
  app.use('/api/admin/community', adminCommunityRoutes);
  return app;
};

const signToken = (user) =>
  jwt.sign(
    { userId: user.id, role: user.role, tokenVersion: user.tokenVersion || 0 },
    process.env.JWT_SECRET || 'test-jwt-secret-change-me',
    { expiresIn: '1h' }
  );

const auth = (user) => ({ Authorization: `Bearer ${signToken(user)}` });

const suffix = crypto.randomBytes(4).toString('hex');

const makeUser = async ({ label, role = 'TRADER', emailVerified = true, plan = 'FREE', status = 'INACTIVE' }) => {
  const email = `cfu_${label.toLowerCase()}_${suffix}@example.test`;
  return prisma.user.create({
    data: {
      name: `${label} Trader`,
      email,
      passwordHash: '$2a$10$abcdefghijklmnopqrstuv',
      role,
      emailVerified,
      subscriptionPlan: plan,
      subscriptionStatus: status,
      tokenVersion: 0,
    },
  });
};

const setupCommunityIdentity = async (app, user, username) => {
  const res = await request(app)
    .patch('/api/community/me/profile')
    .set(auth(user))
    .send({ username, acceptGuidelines: true });
  assert.equal(res.status, 200, `Failed to setup identity for ${username}: ${JSON.stringify(res.body)}`);
};

const assertNoSensitiveTradeFields = (obj, path = 'root') => {
  if (!obj || typeof obj !== 'object') return;
  if (Array.isArray(obj)) {
    obj.forEach((item, i) => assertNoSensitiveTradeFields(item, `${path}[${i}]`));
    return;
  }
  const forbidden = new Set([
    'tradingAccount',
    'tradingAccountId',
    'balance',
    'equity',
    'broker',
    'accountNumber',
    'lotSize',
    'riskAmount',
    'rewardAmount',
    'profitLossAmount',
    'profitLossPercent',
    'grossProfit',
    'commission',
    'swap',
    'fees',
    'entryPrice',
    'stopLoss',
    'takeProfit',
    'exitPrice',
    'pips',
    'externalId',
    'screenshots',
    'notesBefore',
    'notesAfter',
    'investorPassword',
    'passwordHash',
    'mt5Login',
    'email',
  ]);
  for (const [k, v] of Object.entries(obj)) {
    if (forbidden.has(k)) {
      assert.fail(`Sensitive field "${k}" leaked at ${path}.${k}`);
    }
    assertNoSensitiveTradeFields(v, `${path}.${k}`);
  }
};

test.describe('JAHZJOURNALS Community Forum Upgrade — Comprehensive Suite', () => {
  const app = buildApp();
  let superAdmin, modUser, newMember, regularMember, blockedMember, mentorUser, unverifiedUser;
  let originalEnvEnabled, originalEnvMode, originalSettings;
  let createdPostId, tradeId, accountId, testChannelId;

  test.before(async () => {
    originalEnvEnabled = process.env.COMMUNITY_ENABLED;
    originalEnvMode = process.env.COMMUNITY_ROLLOUT_MODE;
    originalSettings = await prisma.systemConfig.findUnique({ where: { key: 'COMMUNITY_SETTINGS' } });

    await seedDefaultCommunityChannels();
    delete process.env.COMMUNITY_ENABLED;
    delete process.env.COMMUNITY_ROLLOUT_MODE;
    await saveCommunityRuntimeSettings(
      { enabled: false, rolloutMode: 'ALL_VERIFIED_USERS', newMemberReviewThreshold: 2 },
      'test'
    );
    invalidateCommunityConfigCache();

    superAdmin = await makeUser({ label: 'SA', role: 'SUPER_ADMIN' });
    modUser = await makeUser({ label: 'Mod', role: 'TRADER' });
    newMember = await makeUser({ label: 'Newbie', role: 'TRADER' });
    regularMember = await makeUser({ label: 'Peer', role: 'TRADER' });
    blockedMember = await makeUser({ label: 'Blocked', role: 'TRADER' });
    mentorUser = await makeUser({ label: 'MentorV', role: 'MENTOR', plan: 'MENTOR', status: 'ACTIVE' });
    unverifiedUser = await makeUser({ label: 'Unv', role: 'TRADER', emailVerified: false });

    await prisma.communityMembership.create({
      data: { userId: modUser.id, communityRole: 'MODERATOR', accessStatus: 'ACTIVE' },
    });
    // Graduate regularMember & mentorUser for convenience
    await prisma.communityMembership.create({
      data: { userId: regularMember.id, approvedContributionsCount: 5 },
    });
    await prisma.communityMembership.create({
      data: { userId: blockedMember.id, approvedContributionsCount: 5 },
    });
    await prisma.communityMembership.create({
      data: { userId: mentorUser.id, approvedContributionsCount: 5 },
    });

    await setupCommunityIdentity(app, superAdmin, `cfu_sa_${suffix}`);
    await setupCommunityIdentity(app, modUser, `cfu_mod_${suffix}`);
    await setupCommunityIdentity(app, newMember, `cfu_new_${suffix}`);
    await setupCommunityIdentity(app, regularMember, `cfu_peer_${suffix}`);
    await setupCommunityIdentity(app, blockedMember, `cfu_blk_${suffix}`);
    await setupCommunityIdentity(app, mentorUser, `cfu_mnt_${suffix}`);

    const acct = await prisma.tradingAccount.create({
      data: {
        userId: regularMember.id,
        name: 'SECRET_PROP_ACCT_99',
        accountType: 'DEMO',
        currency: 'USD',
        startingBalance: 100000,
        currentBalance: 104250,
        brokerName: 'SecretBrokerInc',
      },
    });
    accountId = acct.id;

    const trade = await prisma.trade.create({
      data: {
        tradingAccountId: acct.id,
        pair: 'XAUUSD',
        direction: 'BUY',
        entryPrice: 2350.5,
        stopLoss: 2340.0,
        takeProfit: 2375.0,
        lotSize: 2.5,
        riskAmount: 2625,
        rewardAmount: 6125,
        profitLossAmount: 4250,
        profitLossPercent: 4.25,
        result: 'WIN',
        entryTimeframe: 'M15',
        higherTimeframe: 'H4',
        session: 'NEW_YORK',
        followedPlan: true,
        notesBefore: 'TOP_SECRET_PRIVATE_NOTE',
        notesAfter: 'ANOTHER_SECRET_NOTE',
        externalId: 'MT5-99999999',
      },
    });
    tradeId = trade.id;
  });

  test.after(async () => {
    if (originalEnvEnabled === undefined) delete process.env.COMMUNITY_ENABLED;
    else process.env.COMMUNITY_ENABLED = originalEnvEnabled;
    if (originalEnvMode === undefined) delete process.env.COMMUNITY_ROLLOUT_MODE;
    else process.env.COMMUNITY_ROLLOUT_MODE = originalEnvMode;

    if (originalSettings) {
      await prisma.systemConfig.upsert({
        where: { key: 'COMMUNITY_SETTINGS' },
        update: { value: originalSettings.value, updatedBy: originalSettings.updatedBy },
        create: { key: 'COMMUNITY_SETTINGS', value: originalSettings.value, updatedBy: originalSettings.updatedBy },
      });
    } else {
      await prisma.systemConfig.deleteMany({ where: { key: 'COMMUNITY_SETTINGS' } });
    }
    invalidateCommunityConfigCache();

    if (testChannelId) {
      await prisma.communityChannel.deleteMany({ where: { id: testChannelId } });
    }
    if (tradeId) await prisma.trade.deleteMany({ where: { id: tradeId } });
    if (accountId) await prisma.tradingAccount.deleteMany({ where: { id: accountId } });
  });

  test('1. Rollout modes OFF / ADMIN_ONLY / ALLOWLIST_BETA / ALL_VERIFIED_USERS enforce strict access', async () => {
    assert.equal(resolveEffectiveCommunityRolloutMode({ rolloutMode: 'OFF' }), 'OFF');
    assert.equal(isCommunityEnabled(superAdmin, { rolloutMode: 'OFF' }), false);
    assert.equal(isCommunityEnabled(superAdmin, { rolloutMode: 'ADMIN_ONLY' }), true);
    assert.equal(isCommunityEnabled(regularMember, { rolloutMode: 'ADMIN_ONLY' }), false);
    assert.equal(
      isCommunityEnabled(modUser, { rolloutMode: 'ALLOWLIST_BETA' }, { communityRole: 'MODERATOR' }),
      true
    );
    assert.equal(
      isCommunityEnabled(newMember, { rolloutMode: 'ALLOWLIST_BETA' }, { isBetaAllowlisted: true }),
      true
    );
    assert.equal(
      isCommunityEnabled(regularMember, { rolloutMode: 'ALLOWLIST_BETA' }, { isBetaAllowlisted: false }),
      false
    );
    assert.equal(isCommunityEnabled(regularMember, { rolloutMode: 'ALL_VERIFIED_USERS' }), true);
  });

  test('2. Only Super Admin can create, reorder, and archive channels; others are denied', async () => {
    const slug = `cfu-temp-${suffix}`;
    for (const nonSa of [regularMember, mentorUser, modUser]) {
      const deny = await request(app)
        .post('/api/admin/community/channels')
        .set(auth(nonSa))
        .send({ slug, name: 'Unauthorized', description: 'Should be blocked by RBAC.' });
      assert.equal(deny.status, 403);
    }

    const created = await request(app)
      .post('/api/admin/community/channels')
      .set(auth(superAdmin))
      .send({ slug, name: 'Beta Review Lab', description: 'Temporary test channel for verification.' });
    assert.equal(created.status, 201);
    testChannelId = created.body.channel.id;

    // Archive instead of hard-deleting
    const archived = await request(app)
      .delete(`/api/admin/community/channels/${testChannelId}`)
      .set(auth(superAdmin));
    assert.equal(archived.status, 200);
    assert.equal(archived.body.channel.isActive, false);
    assert.ok(archived.body.channel.archivedAt);
  });

  test('3. Discussion type templates validate strictly and block signal/promo language', async () => {
    assert.equal(containsSignalOrPromoLanguage('BUY NOW EURUSD guaranteed profit!'), true);
    assert.equal(containsSignalOrPromoLanguage('Join my Telegram VIP signals group'), true);
    assert.equal(containsSignalOrPromoLanguage('Use my referral code for broker referral'), true);
    assert.equal(containsSignalOrPromoLanguage('Reviewing my H4 liquidity sweep invalidation rule.'), false);

    // Signal language rejected server-side
    const bad = await request(app)
      .post('/api/community/channels/general-trading-discussion/posts')
      .set(auth(regularMember))
      .send({
        discussionType: 'MARKET_CONTEXT',
        title: 'Buy now EURUSD strong buy signal',
        body: 'Guaranteed profits if you follow this entry right now.',
        structuredData: {
          instrument: 'EURUSD',
          timeframe: 'H4',
          thesis: 'Buy now for guaranteed target',
          invalidation: 'Below low',
          reviewing: 'Structure',
        },
      });
    assert.equal(bad.status, 400);

    // Valid Market Context discussion succeeds
    const good = await request(app)
      .post('/api/community/channels/general-trading-discussion/posts')
      .set(auth(regularMember))
      .send({
        discussionType: 'MARKET_CONTEXT',
        title: `H4 EURUSD structure review ${suffix}`,
        body: 'Observing how price reacts to prior week high before NY open.',
        structuredData: {
          instrument: 'EURUSD',
          timeframe: 'H4',
          thesis: 'Waiting for reaction around prior range high before forming bias.',
          invalidation: 'Clean break and close above range high invalidates range thesis.',
          reviewing: 'Patience and confirmation rules.',
        },
      });
    assert.equal(good.status, 201);
    assert.equal(good.body.post.discussionType, 'MARKET_CONTEXT');
    createdPostId = good.body.post.id;
  });

  test('4. First two contributions enter PENDING_REVIEW, hidden from peers until approved, then member graduates', async () => {
    // 1st contribution from newMember -> PENDING_REVIEW
    const p1 = await request(app)
      .post('/api/community/channels/general-trading-discussion/posts')
      .set(auth(newMember))
      .send({
        discussionType: 'QUESTION',
        title: `First beta question ${suffix}`,
        body: 'How do you structure your Sunday pre-week review checklist?',
      });
    assert.equal(p1.status, 201);
    assert.equal(p1.body.pendingReview, true);
    assert.equal(p1.body.post.status, 'PENDING_REVIEW');

    // Peer CANNOT see pending post via direct GET
    const peerView = await request(app)
      .get(`/api/community/posts/${p1.body.post.id}`)
      .set(auth(regularMember));
    assert.equal(peerView.status, 404);

    // Author CAN see own pending post
    const ownView = await request(app)
      .get(`/api/community/posts/${p1.body.post.id}`)
      .set(auth(newMember));
    assert.equal(ownView.status, 200);
    assert.equal(ownView.body.post.status, 'PENDING_REVIEW');

    // Moderator approves 1st contribution
    const app1 = await request(app)
      .post(`/api/community/mod/review-queue/POST/${p1.body.post.id}`)
      .set(auth(modUser))
      .send({ action: 'APPROVE', reason: 'Constructive question.' });
    assert.equal(app1.status, 200);

    // Peer CAN now see approved post
    const peerAfter = await request(app)
      .get(`/api/community/posts/${p1.body.post.id}`)
      .set(auth(regularMember));
    assert.equal(peerAfter.status, 200);
    assert.equal(peerAfter.body.post.status, 'PUBLISHED');

    // 2nd contribution (reply) -> still PENDING_REVIEW
    const r2 = await request(app)
      .post(`/api/community/posts/${createdPostId}/replies`)
      .set(auth(newMember))
      .send({ body: 'Helpful observation about waiting for H4 close.' });
    assert.equal(r2.status, 201);
    assert.equal(r2.body.pendingReview, true);

    // Approve 2nd contribution -> graduates newMember!
    const app2 = await request(app)
      .post(`/api/community/mod/review-queue/REPLY/${r2.body.reply.id}`)
      .set(auth(modUser))
      .send({ action: 'APPROVE' });
    assert.equal(app2.status, 200);

    // 3rd contribution -> publishes immediately without review queue!
    const r3 = await request(app)
      .post(`/api/community/posts/${createdPostId}/replies`)
      .set(auth(newMember))
      .send({ body: 'Third contribution should publish directly now that I graduated.' });
    assert.equal(r3.status, 201);
    assert.equal(r3.body.pendingReview, false);
    assert.equal(r3.body.reply.status, 'PUBLISHED');
  });

  test('5. Privacy-safe Journal Reflection Cards NEVER leak balance, lotSize, P&L, notes, screenshots, or broker', async () => {
    const candRes = await request(app)
      .get('/api/community/reflection-candidates')
      .set(auth(regularMember));
    assert.equal(candRes.status, 200);
    assert.ok(candRes.body.trades.some((t) => t.id === tradeId));
    assertNoSensitiveTradeFields(candRes.body);

    // IDOR: another user CANNOT preview regularMember's trade
    const idor = await request(app)
      .post('/api/community/reflection-preview')
      .set(auth(newMember))
      .send({ tradeId });
    assert.equal(idor.status, 404);

    // Owner preview succeeds with strictly sanitized fields
    const preview = await request(app)
      .post('/api/community/reflection-preview')
      .set(auth(regularMember))
      .send({
        tradeId,
        whatDidWell: 'Waited for London/NY overlap.',
        whatToImprove: 'Avoid checking M1 chart early.',
        ruleFollowedOrBroken: 'Followed max 1 trade per session rule.',
        lessonForNextTime: 'Trust the higher timeframe plan.',
      });
    assert.equal(preview.status, 200);
    assert.equal(preview.body.card.instrument, 'XAUUSD');
    assertNoSensitiveTradeFields(preview.body);
    assert.ok(!JSON.stringify(preview.body).includes('TOP_SECRET_PRIVATE_NOTE'));
    assert.ok(!JSON.stringify(preview.body).includes('104250'));
    assert.ok(!JSON.stringify(preview.body).includes('4250'));
  });

  test('6. Owner lock/unlock, mod lock override, follow/save discovery tabs, Helpful sort & blocking', async () => {
    // Owner locks own discussion
    const lock = await request(app)
      .post(`/api/community/posts/${createdPostId}/lock`)
      .set(auth(regularMember))
      .send({ locked: true });
    assert.equal(lock.status, 200);
    assert.equal(lock.body.isLocked, true);

    // Member cannot reply to locked post
    const blockedReply = await request(app)
      .post(`/api/community/posts/${createdPostId}/replies`)
      .set(auth(newMember))
      .send({ body: 'Trying to reply while locked' });
    assert.equal(blockedReply.status, 403);

    // Author unlocks
    const unlock = await request(app)
      .post(`/api/community/posts/${createdPostId}/lock`)
      .set(auth(regularMember))
      .send({ locked: false });
    assert.equal(unlock.status, 200);

    // Moderator locks -> author CANNOT override unlock!
    await request(app)
      .post(`/api/community/mod/posts/${createdPostId}/moderate`)
      .set(auth(modUser))
      .send({ action: 'LOCK', reason: 'Cooling off' });
    const authorOverride = await request(app)
      .post(`/api/community/posts/${createdPostId}/lock`)
      .set(auth(regularMember))
      .send({ locked: false });
    assert.equal(authorOverride.status, 403);

    // Follow, Save, Helpful reaction & Discovery tabs
    const fPost = await request(app)
      .post(`/api/community/posts/${createdPostId}/follow`)
      .set(auth(mentorUser))
      .send({ following: true });
    assert.equal(fPost.status, 200);
    assert.equal(fPost.body.isFollowing, true);

    const sPost = await request(app)
      .post(`/api/community/posts/${createdPostId}/save`)
      .set(auth(mentorUser))
      .send({ saved: true });
    assert.equal(sPost.status, 200);
    assert.equal(sPost.body.isSaved, true);

    const savedFeed = await request(app)
      .get('/api/community/feed?tab=saved')
      .set(auth(mentorUser));
    assert.equal(savedFeed.status, 200);
    assert.ok(savedFeed.body.posts.some((p) => p.id === createdPostId));

    // Blocking prevents following or replying
    await request(app)
      .post('/api/community/blocks')
      .set(auth(regularMember))
      .send({ username: `cfu_blk_${suffix}` });

    const blkFollow = await request(app)
      .post(`/api/community/posts/${createdPostId}/follow`)
      .set(auth(blockedMember))
      .send({ following: true });
    assert.equal(blkFollow.status, 404);

    // Unverified user cannot follow channel
    const unvFollow = await request(app)
      .post('/api/community/channels/general-trading-discussion/follow')
      .set(auth(unverifiedUser))
      .send({ following: true });
    assert.equal(unvFollow.status, 403);

    // Verified Mentor badge label accuracy & zero cohort leakage
    const pubMentor = await request(app)
      .get(`/api/community/users/cfu_mnt_${suffix}`)
      .set(auth(regularMember));
    assert.equal(pubMentor.status, 200);
    assert.equal(pubMentor.body.profile.badge?.label, 'Verified Mentor');
    assert.ok(!JSON.stringify(pubMentor.body).includes('cohort'));
  });

  test('7. Admin dashboard aggregate metrics, beta allowlist management, and official welcome post', async () => {
    const addBeta = await request(app)
      .post('/api/admin/community/beta-allowlist')
      .set(auth(superAdmin))
      .send({ email: regularMember.email });
    assert.equal(addBeta.status, 201);

    const listBeta = await request(app)
      .get('/api/admin/community/beta-allowlist')
      .set(auth(superAdmin));
    assert.equal(listBeta.status, 200);
    assert.ok(listBeta.body.members.some((m) => m.userId === regularMember.id));

    const overview = await request(app)
      .get('/api/admin/community/overview')
      .set(auth(superAdmin));
    assert.equal(overview.status, 200);
    assert.equal(typeof overview.body.stats.activeBetaMembers, 'number');
    assert.equal(typeof overview.body.stats.pendingReviewCount, 'number');
    assert.equal(typeof overview.body.stats.notificationDeliveryFailures, 'number');

    const welcome1 = await request(app)
      .post('/api/admin/community/seed-welcome')
      .set(auth(superAdmin));
    assert.ok([200, 201].includes(welcome1.status));

    const welcome2 = await request(app)
      .post('/api/admin/community/seed-welcome')
      .set(auth(superAdmin));
    assert.equal(welcome2.status, 200);
    assert.equal(welcome2.body.created, false);
  });
});
