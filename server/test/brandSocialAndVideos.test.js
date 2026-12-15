const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');
const express = require('express');
const cookieParser = require('cookie-parser');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');

require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

// Safety barrier: strictly target isolated local test DB before loading prisma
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
})();

const prisma = require('../src/config/prisma');
const adminRoutes = require('../src/routes/adminRoutes');
const miscRoutes = require('../src/routes/miscRoutes');
const { seedBlogPosts } = require('../src/scripts/seedBlogPosts');
const {
  BRAND_SOCIAL_LINKS_KEY,
  FEATURE_PAGE_VIDEOS_KEY,
  invalidateBrandMediaCache,
} = require('../src/services/brandMediaService');

const buildTestApp = () => {
  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use(cookieParser());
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

test('Brand & Social Links + Separate YouTube Videos Security, Validation, Audit & Blog Suite', async (t) => {
  const app = buildTestApp();
  const suffix = `${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  const createdUserIds = [];
  const createdBlogIds = [];
  const testBlogSlug = `yt-video-test-guide-${suffix}`;

  const prevConfigs = await prisma.systemConfig.findMany({
    where: { key: { in: [BRAND_SOCIAL_LINKS_KEY, FEATURE_PAGE_VIDEOS_KEY] } },
  });

  const makeTempUser = async (role) => {
    const passwordHash = await bcrypt.hash('BrandSocialTest!123', 10);
    const user = await prisma.user.create({
      data: {
        email: `${role.toLowerCase()}_${suffix}@jahzbrandtest.local`,
        name: `Temp ${role}`,
        passwordHash,
        emailVerified: true,
        role,
        subscriptionPlan: 'PRO',
        subscriptionStatus: 'ACTIVE',
      },
    });
    createdUserIds.push(user.id);
    return { user, token: signJwt(user) };
  };

  t.after(async () => {
    await prisma.blogPost.deleteMany({ where: { id: { in: createdBlogIds } } }).catch(() => {});
    await prisma.blogPost.deleteMany({ where: { slug: testBlogSlug } }).catch(() => {});
    await prisma.auditLog.deleteMany({ where: { adminId: { in: createdUserIds } } }).catch(() => {});
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } }).catch(() => {});

    await prisma.systemConfig.deleteMany({
      where: { key: { in: [BRAND_SOCIAL_LINKS_KEY, FEATURE_PAGE_VIDEOS_KEY] } },
    }).catch(() => {});

    for (const prev of prevConfigs) {
      await prisma.systemConfig.create({
        data: { key: prev.key, value: prev.value, updatedBy: prev.updatedBy },
      }).catch(() => {});
    }
    invalidateBrandMediaCache();
    await prisma.$disconnect();
  });

  const trader = await makeTempUser('TRADER');
  const mentor = await makeTempUser('MENTOR');
  const support = await makeTempUser('SUPPORT');
  const admin = await makeTempUser('ADMIN');
  const superAdmin = await makeTempUser('SUPER_ADMIN');

  await t.test('1. RBAC: Unauthenticated, TRADER, MENTOR, SUPPORT, and ADMIN cannot read or change Brand & Social settings', async () => {
    const endpoints = [
      { method: 'get', url: '/api/admin/brand-social' },
      { method: 'put', url: '/api/admin/brand-social', body: { youtube: { url: 'https://www.youtube.com/@jahzjournals', enabled: true } } },
      { method: 'put', url: '/api/admin/brand-social/videos', body: { calculator: { url: 'https://youtu.be/dQw4w9WgXcQ', enabled: true } } },
      { method: 'get', url: '/api/admin/brand-social/history' },
    ];

    // Unauthenticated -> 401
    for (const ep of endpoints) {
      const req = ep.method === 'get'
        ? request(app).get(ep.url)
        : request(app).put(ep.url).send(ep.body);
      const res = await req;
      assert.equal(res.status, 401, `Expected 401 for unauthenticated ${ep.method.toUpperCase()} ${ep.url}`);
    }

    // Non-SuperAdmin roles -> 403
    for (const actor of [trader, mentor, support, admin]) {
      for (const ep of endpoints) {
        const req = ep.method === 'get'
          ? request(app).get(ep.url).set('Authorization', `Bearer ${actor.token}`)
          : request(app).put(ep.url).set('Authorization', `Bearer ${actor.token}`).send(ep.body);
        const res = await req;
        assert.equal(res.status, 403, `Expected 403 for ${actor.user.role} on ${ep.method.toUpperCase()} ${ep.url}`);
      }
    }

    // Super Admin can read -> 200
    const saRes = await request(app)
      .get('/api/admin/brand-social')
      .set('Authorization', `Bearer ${superAdmin.token}`);
    assert.equal(saRes.status, 200);
    assert.equal(saRes.body.success, true);
  });

  await t.test('2. Strict official domain & protocol validation + no raw body updates', async () => {
    const invalidPayloads = [
      { label: 'http protocol', body: { youtube: { url: 'http://www.youtube.com/@jahzjournals', enabled: true } } },
      { label: 'phishing subdomain suffix', body: { youtube: { url: 'https://youtube.com.evil.example/@jahz', enabled: true } } },
      { label: 'non-official domain', body: { tiktok: { url: 'https://vimeo.com/jahzjournals', enabled: true } } },
      { label: 'link redirector', body: { instagram: { url: 'https://l.instagram.com/?u=https://evil.com', enabled: true } } },
      { label: 'javascript scheme', body: { x: { url: 'javascript:alert(1)', enabled: true } } },
      { label: 'embedded credentials', body: { x: { url: 'https://user:pass@x.com/jahzjournals', enabled: true } } },
      { label: 'root domain with no handle path', body: { youtube: { url: 'https://www.youtube.com/', enabled: true } } },
      { label: 'enabled with empty URL', body: { instagram: { url: '', enabled: true } } },
      { label: 'invalid domain even when disabled', body: { x: { url: 'https://notx.example/jahz', enabled: false } } },
      { label: 'youtube redirect path', body: { youtube: { url: 'https://www.youtube.com/redirect?q=https://evil.com', enabled: true } } },
    ];

    for (const tc of invalidPayloads) {
      const res = await request(app)
        .put('/api/admin/brand-social')
        .set('Authorization', `Bearer ${superAdmin.token}`)
        .send(tc.body);
      assert.equal(res.status, 400, `Expected 400 rejection for ${tc.label}, got ${res.status}`);
    }

    // Generic platform config must refuse BRAND_SOCIAL_LINKS and FEATURE_PAGE_VIDEOS
    for (const protectedKey of [BRAND_SOCIAL_LINKS_KEY, FEATURE_PAGE_VIDEOS_KEY]) {
      const genericRes = await request(app)
        .put('/api/admin/platform/config')
        .set('Authorization', `Bearer ${superAdmin.token}`)
        .send({ key: protectedKey, value: { hacked: true } });
      assert.equal(genericRes.status, 400, `Generic platform config must reject ${protectedKey}`);
    }

    // Valid save strips injected unrecognized fields
    const validRes = await request(app)
      .put('/api/admin/brand-social')
      .set('Authorization', `Bearer ${superAdmin.token}`)
      .send({
        youtube: { url: 'https://www.youtube.com/@jahzjournals/', enabled: true },
        tiktok: { url: 'https://www.tiktok.com/@jahzjournals', enabled: false },
        x: { url: 'https://x.com/jahzjournals', enabled: true },
        instagram: { url: '', enabled: false },
        linkedin: { url: 'https://www.linkedin.com/company/evil', enabled: true },
        injectedAdminFlag: true,
      });

    assert.equal(validRes.status, 200);
    assert.equal(validRes.body.socialLinks.youtube.url, 'https://www.youtube.com/@jahzjournals');
    assert.equal(validRes.body.socialLinks.youtube.enabled, true);
    assert.equal(validRes.body.socialLinks.tiktok.enabled, false);
    assert.equal(validRes.body.socialLinks.x.enabled, true);
    assert.equal(validRes.body.socialLinks.instagram.url, '');
    assert.equal(Object.prototype.hasOwnProperty.call(validRes.body.socialLinks, 'linkedin'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(validRes.body.socialLinks, 'injectedAdminFlag'), false);
  });

  await t.test('3. Public endpoint exposes ONLY enabled valid links and hides disabled or empty platforms', async () => {
    const pubRes = await request(app).get('/api/public/brand-media');
    assert.equal(pubRes.status, 200);
    assert.equal(pubRes.body.success, true);

    const ids = pubRes.body.socialLinks.map((item) => item.id);
    assert.deepEqual(ids, ['youtube', 'x'], 'Only enabled valid platforms should be returned publicly');
    assert.equal(pubRes.body.socialByPlatform.youtube.url, 'https://www.youtube.com/@jahzjournals');
    assert.equal(pubRes.body.socialByPlatform.x.url, 'https://x.com/jahzjournals');
    assert.equal(pubRes.body.socialByPlatform.tiktok, undefined, 'Disabled TikTok link must not appear publicly');
    assert.equal(pubRes.body.socialByPlatform.instagram, undefined, 'Empty Instagram link must not appear publicly');

    // Disable X and confirm public view updates immediately
    const disableRes = await request(app)
      .put('/api/admin/brand-social')
      .set('Authorization', `Bearer ${superAdmin.token}`)
      .send({
        x: { url: 'https://x.com/jahzjournals', enabled: false },
      });
    assert.equal(disableRes.status, 200);

    const pubAfterDisable = await request(app).get('/api/public/brand-media');
    assert.equal(pubAfterDisable.status, 200);
    assert.deepEqual(
      pubAfterDisable.body.socialLinks.map((i) => i.id),
      ['youtube'],
      'Disabled platform must vanish from public response immediately'
    );
  });

  await t.test('4. Feature Page YouTube Videos stay separate from central YouTube channel & validate IDs cleanly', async () => {
    // Reject invalid non-YouTube URL or channel URL without video ID
    const badVidRes = await request(app)
      .put('/api/admin/brand-social/videos')
      .set('Authorization', `Bearer ${superAdmin.token}`)
      .send({
        calculator: {
          enabled: true,
          youtubeUrl: 'https://www.youtube.com/@jahzjournals',
          title: 'Channel instead of video',
        },
      });
    assert.equal(badVidRes.status, 400);

    // Save calculator (enabled) + psychology (saved draft/disabled) + propFirmTracker (enabled shorts URL)
    const vidSaveRes = await request(app)
      .put('/api/admin/brand-social/videos')
      .set('Authorization', `Bearer ${superAdmin.token}`)
      .send({
        calculator: {
          enabled: true,
          youtubeUrl: 'https://youtu.be/dQw4w9WgXcQ?t=12',
          title: 'Position Size Walkthrough',
          caption: 'Compute exact Forex and XAUUSD lot sizes.',
        },
        psychology: {
          enabled: false,
          youtubeUrl: 'https://www.youtube.com/watch?v=M7lc1UVf-VE',
          title: 'Overcoming Revenge Trading',
          caption: 'Hidden until enabled.',
        },
        propFirmTracker: {
          enabled: true,
          youtubeUrl: 'https://www.youtube.com/shorts/aqz-KE-bpKQ',
          title: 'Prop Firm Drawdown Rules',
          caption: 'Protect funded challenges.',
        },
        unknownFeature: { enabled: true, youtubeUrl: 'https://youtu.be/dQw4w9WgXcQ' },
      });

    assert.equal(vidSaveRes.status, 200);
    assert.equal(vidSaveRes.body.featureVideos.calculator.videoId, 'dQw4w9WgXcQ');
    assert.equal(vidSaveRes.body.featureVideos.propFirmTracker.videoId, 'aqz-KE-bpKQ');
    assert.equal(Object.prototype.hasOwnProperty.call(vidSaveRes.body.featureVideos, 'unknownFeature'), false);

    // Confirm central YouTube channel link was untouched
    const adminCheck = await request(app)
      .get('/api/admin/brand-social')
      .set('Authorization', `Bearer ${superAdmin.token}`);
    assert.equal(adminCheck.body.socialLinks.youtube.url, 'https://www.youtube.com/@jahzjournals');

    // Public API exposes ONLY enabled feature page videos with youtube-nocookie.com embed URL
    const pubRes = await request(app).get('/api/public/brand-media');
    assert.equal(pubRes.status, 200);
    assert.equal(pubRes.body.featureVideos.calculator.videoId, 'dQw4w9WgXcQ');
    assert.equal(
      pubRes.body.featureVideos.calculator.embedUrl,
      'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0&modestbranding=1'
    );
    assert.equal(pubRes.body.featureVideos.psychology, undefined, 'Disabled psychology video must be omitted publicly');
    assert.equal(pubRes.body.featureVideos.propFirmTracker.videoId, 'aqz-KE-bpKQ');
  });

  await t.test('5. Audit Trail records Super Admin actor, changed fields, before/after state, and timestamps', async () => {
    const histRes = await request(app)
      .get('/api/admin/brand-social/history')
      .set('Authorization', `Bearer ${superAdmin.token}`);
    assert.equal(histRes.status, 200);
    assert.equal(histRes.body.success, true);
    assert.ok(histRes.body.history.length >= 2, 'Expected both social link and feature video audit records');

    const socialEntry = histRes.body.history.find((h) => h.action === 'BRAND_SOCIAL_LINKS_UPDATED');
    assert.ok(socialEntry, 'BRAND_SOCIAL_LINKS_UPDATED audit log present');
    assert.equal(socialEntry.actor.id, superAdmin.user.id);
    assert.equal(socialEntry.actor.email, superAdmin.user.email);
    assert.ok(socialEntry.createdAt);
    assert.ok(Array.isArray(socialEntry.changes) && socialEntry.changes.length > 0);
  });

  await t.test('6. Blog Post optional YouTube video persistence, validation & seed preservation', async () => {
    // Reject invalid blog video domain
    const badBlogRes = await request(app)
      .post('/api/admin/blog/articles')
      .set('Authorization', `Bearer ${admin.token}`)
      .send({
        title: 'Blog With Bad Video',
        slug: testBlogSlug,
        content: '<h2>Intro</h2><p>Valid guide content here with sufficient length for publishing test.</p>',
        category: 'Risk Management',
        status: 'PUBLISHED',
        youtubeVideo: {
          enabled: true,
          url: 'https://evil-video.example/watch?v=dQw4w9WgXcQ',
        },
      });
    assert.equal(badBlogRes.status, 400);

    // Create blog post with valid optional YouTube video
    const createRes = await request(app)
      .post('/api/admin/blog/articles')
      .set('Authorization', `Bearer ${superAdmin.token}`)
      .send({
        title: 'Blog With Companion YouTube Walkthrough',
        slug: testBlogSlug,
        content: '<h2>Guide Section</h2><p>Step by step walkthrough explaining lot size control and stop loss sizing.</p>',
        category: 'Risk Management',
        status: 'PUBLISHED',
        youtubeVideo: {
          enabled: true,
          url: 'https://www.youtube.com/watch?v=M7lc1UVf-VE',
          title: 'Watch Lot Sizing Walkthrough',
          caption: 'Practical EURUSD & XAUUSD demonstration.',
        },
      });

    assert.equal(createRes.status, 201);
    const articleId = createRes.body.article.id;
    createdBlogIds.push(articleId);
    assert.equal(createRes.body.article.youtubeVideo.videoId, 'M7lc1UVf-VE');

    // Public blog slug endpoint returns embedded YouTube metadata
    const publicBlogRes = await request(app).get(`/api/blog/posts/${testBlogSlug}`);
    assert.equal(publicBlogRes.status, 200);
    assert.equal(publicBlogRes.body.post.youtubeVideo.videoId, 'M7lc1UVf-VE');
    assert.equal(publicBlogRes.body.post.youtubeVideo.title, 'Watch Lot Sizing Walkthrough');

    // Seed script must preserve custom DB youtubeVideo on existing published articles
    await seedBlogPosts();
    const targetSlug = 'how-to-calculate-lot-size-in-forex-and-gold';
    const existingSeeded = await prisma.blogPost.findUnique({ where: { slug: targetSlug } });
    assert.ok(existingSeeded, 'Seeded lot size article should exist');
    const originalYoutubeVideo = existingSeeded.youtubeVideo;

    await prisma.blogPost.update({
      where: { id: existingSeeded.id },
      data: {
        youtubeVideo: {
          enabled: true,
          url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
          videoId: 'dQw4w9WgXcQ',
          title: 'Preserved Test Video',
          caption: '',
        },
      },
    });
    await seedBlogPosts();
    const afterReseed = await prisma.blogPost.findUnique({ where: { id: existingSeeded.id } });
    assert.equal(afterReseed.youtubeVideo?.videoId, 'dQw4w9WgXcQ', 'seedBlogPosts must preserve existing DB youtubeVideo');

    // Restore seeded article original youtubeVideo
    await prisma.blogPost.update({
      where: { id: existingSeeded.id },
      data: { youtubeVideo: originalYoutubeVideo },
    });
  });
});
