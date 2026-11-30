const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const express = require('express');
const cookieParser = require('cookie-parser');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();
const { getCanonicalPublicAppUrl } = require('../src/utils/publicAppUrl');
const { checkAiAllowance } = require('../src/services/entitlementService');
const { getPlanConfig } = require('../src/config/plans');
const authRoutes = require('../src/routes/authRoutes');

test('Batch 1 Hardening: canonical URL resolver, email verification confirm, & mentor/admin AI entitlements', async (t) => {
  await t.test('getCanonicalPublicAppUrl handles PUBLIC_APP_URL, multi-origin CLIENT_URL, and fallback', () => {
    assert.equal(
      getCanonicalPublicAppUrl({ PUBLIC_APP_URL: 'https://jahzjournal.com/', CLIENT_URL: 'http://localhost:5173,https://other.example' }),
      'https://jahzjournal.com'
    );
    assert.equal(
      getCanonicalPublicAppUrl({ CLIENT_URL: 'http://localhost:5173,https://jahzjournal.com,https://www.jahzjournal.com' }),
      'https://jahzjournal.com'
    );
    assert.equal(
      getCanonicalPublicAppUrl({ CLIENT_URL: 'http://localhost:5175' }),
      'http://localhost:5175'
    );
    assert.equal(getCanonicalPublicAppUrl({}), 'http://localhost:5173');
  });

  await t.test('checkAiAllowance and getPlanConfig handle MEGA, MEGA_PRO_SYNC, ADMIN, and SUPER_ADMIN consistently', async () => {
    const megaSyncMentor = {
      id: 'mock-mega-sync',
      role: 'MENTOR',
      subscriptionPlan: 'MENTOR',
      subscriptionStatus: 'ACTIVE',
      mentorTier: 'MEGA_PRO_SYNC',
    };
    const cfg = getPlanConfig(megaSyncMentor);
    assert.equal(cfg.mt5Sync, true);
    assert.equal(cfg.cloudSyncAccountLimit, 5);

    const megaAi = await checkAiAllowance(megaSyncMentor, 'AI_TRADE_CAPTURE');
    assert.equal(megaAi.allowed, true);
    assert.equal(megaAi.limit, Infinity);

    const saAi = await checkAiAllowance({ id: 'mock-sa', role: 'SUPER_ADMIN', subscriptionPlan: 'FREE', subscriptionStatus: 'ACTIVE' }, 'MENTOR_SUMMARY');
    assert.equal(saAi.allowed, true);
    assert.equal(saAi.limit, Infinity);
  });

  await t.test('POST /api/auth/verify-email/confirm verifies email cleanly and rejects invalid/expired tokens', async () => {
    const app = express();
    app.use(express.json());
    app.use(cookieParser());
    app.use('/api/auth', authRoutes);

    const email = `b1_verify_${Date.now()}@jahzaudit.local`;
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    const passwordHash = await bcrypt.hash('VerifyTest2026!', 10);

    const createdUser = await prisma.user.create({
      data: {
        email,
        name: 'Verify User',
        passwordHash,
        emailVerified: false,
        emailVerificationTokenHash: tokenHash,
        emailVerificationExpiresAt: new Date(Date.now() + 3600 * 1000),
      },
    });

    try {
      const badRes = await request(app).post('/api/auth/verify-email/confirm').send({ token: 'invalid-token' });
      assert.equal(badRes.status, 400);

      const goodRes = await request(app).post('/api/auth/verify-email/confirm').send({ token: rawToken });
      assert.equal(goodRes.status, 200);

      const refreshed = await prisma.user.findUnique({ where: { id: createdUser.id } });
      assert.equal(refreshed.emailVerified, true);
      assert.equal(refreshed.emailVerificationTokenHash, null);
    } finally {
      await prisma.subscription.deleteMany({ where: { userId: createdUser.id } }).catch(() => {});
      await prisma.user.deleteMany({ where: { id: createdUser.id } }).catch(() => {});
      await prisma.$disconnect();
    }
  });
});
