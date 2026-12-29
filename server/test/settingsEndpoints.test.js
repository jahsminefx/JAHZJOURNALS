const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const cookieParser = require('cookie-parser');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');

const prisma = require('../src/config/prisma');
const userRoutes = require('../src/routes/userRoutes');

const JWT_SECRET = process.env.JWT_SECRET || 'your_jwt_secret_key_change_in_production';

const app = express();
app.use(express.json());
app.use(cookieParser());
app.use('/api/users', userRoutes);

const makeToken = (user) =>
  jwt.sign({ userId: user.id, role: user.role, tokenVersion: user.tokenVersion || 0 }, JWT_SECRET, {
    expiresIn: '1h',
  });

test('Settings endpoints — scoped account export & password-verified delete journal data', async (t) => {
  const stamp = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const password = 'ValidPassword123!';
  let userA, userB, tokenA, accA1, accA2, accB;

  t.before(async () => {
    const hash = await bcrypt.hash(password, 10);
    userA = await prisma.user.create({
      data: {
        email: `settings-a-${stamp}@example.com`,
        name: 'Settings A',
        passwordHash: hash,
        role: 'TRADER',
        subscriptionPlan: 'PRO',
        subscriptionStatus: 'ACTIVE',
      },
    });
    userB = await prisma.user.create({
      data: {
        email: `settings-b-${stamp}@example.com`,
        name: 'Settings B',
        passwordHash: hash,
        role: 'TRADER',
        subscriptionPlan: 'FREE',
        subscriptionStatus: 'ACTIVE',
      },
    });
    await prisma.userSettings.create({ data: { userId: userA.id } });
    tokenA = makeToken(userA);

    accA1 = await prisma.tradingAccount.create({
      data: { userId: userA.id, name: 'Acc A1', accountCategory: 'REGULAR', startingBalance: 5000, currentBalance: 5100, currency: 'USD' },
    });
    accA2 = await prisma.tradingAccount.create({
      data: { userId: userA.id, name: 'Acc A2', accountCategory: 'REGULAR', startingBalance: 10000, currentBalance: 10000, currency: 'USD' },
    });
    accB = await prisma.tradingAccount.create({
      data: { userId: userB.id, name: 'Acc B', accountCategory: 'REGULAR', startingBalance: 2000, currentBalance: 2000, currency: 'USD' },
    });

    await prisma.trade.create({
      data: { tradingAccountId: accA1.id, pair: 'EURUSD', direction: 'BUY', status: 'CLOSED', result: 'WIN', profitLossAmount: 100 },
    });
    await prisma.tradeRule.create({ data: { userId: userA.id, name: 'Max 1% risk', active: true } });
    await prisma.tradingGoal.create({ data: { userId: userA.id, periodType: 'WEEKLY', profitTarget: 500 } });
  });

  t.after(async () => {
    const ids = [userA?.id, userB?.id].filter(Boolean);
    if (ids.length > 0) {
      await prisma.tradingGoal.deleteMany({ where: { userId: { in: ids } } }).catch(() => {});
      await prisma.tradeRule.deleteMany({ where: { userId: { in: ids } } }).catch(() => {});
      await prisma.trade.deleteMany({ where: { tradingAccount: { userId: { in: ids } } } }).catch(() => {});
      await prisma.tradingAccount.deleteMany({ where: { userId: { in: ids } } }).catch(() => {});
      await prisma.userSettings.deleteMany({ where: { userId: { in: ids } } }).catch(() => {});
      await prisma.user.deleteMany({ where: { id: { in: ids } } }).catch(() => {});
    }
  });

  await t.test('1. Scoped account export returns only selected owned account and blocks cross-user access', async () => {
    const res = await request(app)
      .get(`/api/users/profile/export?accountId=${accA1.id}`)
      .set('Authorization', `Bearer ${tokenA}`);
    assert.equal(res.status, 200);
    const parsed = JSON.parse(res.text);
    assert.equal(parsed.account.id, accA1.id);
    assert.equal(parsed.account.trades.length, 1);
    assert.equal(parsed.account.syncToken, undefined);

    const crossRes = await request(app)
      .get(`/api/users/profile/export?accountId=${accB.id}`)
      .set('Authorization', `Bearer ${tokenA}`);
    assert.equal(crossRes.status, 404);
  });

  await t.test('2. DELETE /api/users/journal-data rejects wrong/missing password and wipes only journal data', async () => {
    const noPw = await request(app)
      .delete('/api/users/journal-data')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({});
    assert.equal(noPw.status, 400);

    const wrongPw = await request(app)
      .delete('/api/users/journal-data')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ currentPassword: 'WrongPassword!' });
    assert.equal(wrongPw.status, 401);

    // Ensure nothing was deleted on failed password
    assert.equal(await prisma.tradingAccount.count({ where: { userId: userA.id } }), 2);

    const okRes = await request(app)
      .delete('/api/users/journal-data')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ currentPassword: password });
    assert.equal(okRes.status, 200);
    assert.equal(okRes.body.deletedAccounts, 2);

    // Journal records wiped
    assert.equal(await prisma.tradingAccount.count({ where: { userId: userA.id } }), 0);
    assert.equal(await prisma.tradeRule.count({ where: { userId: userA.id } }), 0);
    assert.equal(await prisma.tradingGoal.count({ where: { userId: userA.id } }), 0);

    // User login, settings, subscription, and User B data remain untouched
    const remainingUser = await prisma.user.findUnique({ where: { id: userA.id } });
    assert.ok(remainingUser);
    assert.equal(remainingUser.subscriptionPlan, 'PRO');
    assert.equal(await prisma.userSettings.count({ where: { userId: userA.id } }), 1);
    assert.equal(await prisma.tradingAccount.count({ where: { userId: userB.id } }), 1);
    assert.ok(accA2.id);
  });
});
