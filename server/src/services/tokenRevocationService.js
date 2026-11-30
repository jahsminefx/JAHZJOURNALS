const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

// Bounded in-memory positive revocation cache so repeated checks avoid DB queries
const revokedCache = new Map();
const MAX_CACHE_ENTRIES = 5000;

const pruneCache = (nowMs) => {
  for (const [key, expMs] of revokedCache.entries()) {
    if (expMs <= nowMs) {
      revokedCache.delete(key);
    }
  }
  while (revokedCache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = revokedCache.keys().next().value;
    if (!oldestKey) break;
    revokedCache.delete(oldestKey);
  }
};

const revokeToken = async ({ jti, userId = null, expiresAt = null }) => {
  if (!jti || typeof jti !== 'string') return false;

  const fallbackExpiry = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const resolvedExpiry = expiresAt ? new Date(expiresAt) : fallbackExpiry;
  const expiryMs = resolvedExpiry.getTime();
  const nowMs = Date.now();

  if (Number.isNaN(expiryMs) || expiryMs <= nowMs) {
    return true;
  }

  revokedCache.set(jti, expiryMs);
  if (revokedCache.size > MAX_CACHE_ENTRIES) {
    pruneCache(nowMs);
  }

  await prisma.revokedToken.upsert({
    where: { jti },
    update: { expiresAt: resolvedExpiry, userId: userId || undefined },
    create: {
      jti,
      userId: userId || null,
      expiresAt: resolvedExpiry,
    },
  });

  // Opportunistic expired cleanup (non-blocking)
  if (Math.random() < 0.05) {
    prisma.revokedToken.deleteMany({
      where: { expiresAt: { lte: new Date() } },
    }).catch(() => {});
  }

  return true;
};

const isTokenRevoked = async (jti) => {
  if (!jti || typeof jti !== 'string') return false;

  const nowMs = Date.now();
  const cachedExpMs = revokedCache.get(jti);
  if (cachedExpMs !== undefined) {
    if (cachedExpMs > nowMs) {
      return true;
    }
    revokedCache.delete(jti);
  }

  const record = await prisma.revokedToken.findUnique({
    where: { jti },
    select: { expiresAt: true },
  });

  if (!record) return false;

  const expMs = new Date(record.expiresAt).getTime();
  if (expMs <= nowMs) {
    prisma.revokedToken.delete({ where: { jti } }).catch(() => {});
    return false;
  }

  revokedCache.set(jti, expMs);
  return true;
};

module.exports = {
  revokeToken,
  isTokenRevoked,
};
