const webpush = require('web-push');
const fs = require('fs');
const path = require('path');
const prisma = require('../config/prisma');
const { isNotificationPushDryRun } = require('../config/featureFlags');

// Load VAPID keys securely from environment variables or local gitignored config file
const keyFilePath = path.join(__dirname, '../../config/vapid_keys.json');

let vapidKeys = {
  publicKey: process.env.VAPID_PUBLIC_KEY || '',
  privateKey: process.env.VAPID_PRIVATE_KEY || '',
};

if (!vapidKeys.publicKey || !vapidKeys.privateKey) {
  if (fs.existsSync(keyFilePath)) {
    try {
      const saved = JSON.parse(fs.readFileSync(keyFilePath, 'utf8'));
      if (saved.publicKey && saved.privateKey) {
        vapidKeys.publicKey = saved.publicKey;
        vapidKeys.privateKey = saved.privateKey;
      }
    } catch (e) {
      console.error('Failed to read saved VAPID keys:', e);
    }
  }
}

// Never generate or persist keys on disk during automated tests
if ((!vapidKeys.publicKey || !vapidKeys.privateKey) && process.env.NODE_ENV !== 'test') {
  try {
    const generated = webpush.generateVAPIDKeys();
    vapidKeys.publicKey = generated.publicKey;
    vapidKeys.privateKey = generated.privateKey;
    const configDir = path.dirname(keyFilePath);
    if (!fs.existsSync(configDir)) {
      fs.mkdirSync(configDir, { recursive: true });
    }
    fs.writeFileSync(keyFilePath, JSON.stringify(vapidKeys, null, 2), 'utf8');
    console.log('Generated and saved new VAPID keys to local config');
  } catch (e) {
    console.error('Failed to generate fallback VAPID keys:', e);
  }
}

const contactEmail = process.env.CONTACT_EMAIL || 'support@jahzjournal.com';
if (vapidKeys.publicKey && vapidKeys.privateKey) {
  webpush.setVapidDetails(
    `mailto:${contactEmail}`,
    vapidKeys.publicKey,
    vapidKeys.privateKey
  );
}

// Pluggable transport for isolated unit/integration testing without hitting push gateways
let activePushTransport = (pushSubscription, pushData) =>
  webpush.sendNotification(pushSubscription, pushData);

function setPushTransport(fn) {
  if (typeof fn !== 'function') {
    throw new Error('Push transport must be a function');
  }
  activePushTransport = fn;
}

function resetPushTransport() {
  activePushTransport = (pushSubscription, pushData) =>
    webpush.sendNotification(pushSubscription, pushData);
}

function getVapidPublicKey() {
  return vapidKeys.publicKey;
}

const deriveDeviceLabel = (userAgent = '') => {
  const ua = String(userAgent || '');
  if (!ua) return 'Browser Device';

  let os = 'Desktop';
  if (/iphone/i.test(ua)) os = 'iPhone';
  else if (/ipad/i.test(ua)) os = 'iPad';
  else if (/android/i.test(ua)) os = 'Android';
  else if (/windows/i.test(ua)) os = 'Windows';
  else if (/mac os x|macintosh/i.test(ua)) os = 'Mac';
  else if (/linux/i.test(ua)) os = 'Linux';

  let browser = 'Browser';
  if (/edg\//i.test(ua)) browser = 'Edge';
  else if (/opr\//i.test(ua) || /opera/i.test(ua)) browser = 'Opera';
  else if (/chrome|crios/i.test(ua)) browser = 'Chrome';
  else if (/firefox|fxios/i.test(ua)) browser = 'Firefox';
  else if (/safari/i.test(ua)) browser = 'Safari';

  return `${browser} on ${os}`;
};

const isSafeRelativeUrl = (value) => {
  if (!value || typeof value !== 'string') return false;
  const trimmed = value.trim();
  return /^\/(?!\/)/.test(trimmed);
};

const getAllowedUrlOrigins = () => {
  const origins = new Set([
    'https://jahzjournal.com',
    'https://www.jahzjournal.com',
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    'http://localhost:3000',
    'http://127.0.0.1:3000',
  ]);
  if (process.env.FRONTEND_URL) {
    try {
      origins.add(new URL(process.env.FRONTEND_URL).origin);
    } catch {
      // ignore invalid FRONTEND_URL
    }
  }
  return origins;
};

const sanitizeActionUrl = (url, fallback = '/notifications') => {
  if (isSafeRelativeUrl(url)) return url.trim();
  if (typeof url === 'string') {
    try {
      const parsed = new URL(url);
      if (getAllowedUrlOrigins().has(parsed.origin) && parsed.pathname && parsed.pathname.startsWith('/')) {
        return `${parsed.pathname}${parsed.search || ''}${parsed.hash || ''}`;
      }
    } catch {
      // Ignore malformed external URL
    }
  }
  return fallback;
};

/**
 * Strips lock-screen unsafe data (P&L amounts, currency figures, emails, account numbers,
 * tokens, lot sizes, or raw message quotes) from push notification titles and bodies.
 */
const scrubSensitivePushText = (text = '', fallback = 'Open JAHZJOURNALS to view details.') => {
  let clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return fallback;

  // Mask emails
  clean = clean.replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '[redacted email]');
  // Mask bearer / JWT / hex secrets
  clean = clean.replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, '[redacted]');
  clean = clean.replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9._-]+\.[A-Za-z0-9._-]+\b/g, '[redacted]');
  // Mask explicit P&L labels, currency symbols with numbers, or currency amounts
  clean = clean.replace(/P\s*&\s*L\s*:?\s*[+-]?[\s$€£₦\d,]+(?:\.\d+)?/gi, 'trade outcome updated');
  clean = clean.replace(/[+-]?\s*(?:[$€£₦])\s*[\d,]+(?:\.\d+)?/g, '[amount]');
  clean = clean.replace(/\b(?:NGN|USD|EUR|GBP|CAD|AUD|JPY|CHF)\s*[\d,]+(?:\.\d+)?\b/gi, '[amount]');
  clean = clean.replace(/\b[+-]?[\d,]+(?:\.\d+)?\s*(?:NGN|USD|EUR|GBP|CAD|AUD|JPY|CHF)\b/gi, '[amount]');
  // Mask account numbers or 6+ digit identifiers
  clean = clean.replace(/\b(?:acct|account|id|login|ticket)\s*#?\s*:?\s*\d{4,}\b/gi, '[account]');
  clean = clean.replace(/\b\d{6,}\b/g, '[number]');
  // Mask explicit lot sizes
  clean = clean.replace(/\b\d+(?:\.\d+)?\s*(?:lots?|lot size)\b/gi, 'position');

  clean = clean.replace(/\s+/g, ' ').trim();
  if (clean.length > 140) {
    clean = `${clean.slice(0, 137).trimEnd()}...`;
  }
  return clean || fallback;
};

/**
 * Produces a privacy-safe, lock-screen neutral Web Push payload.
 */
const sanitizePushPayload = (rawPayload = {}) => {
  const input = typeof rawPayload === 'string' ? { body: rawPayload } : rawPayload || {};
  const titleSource = input.pushTitle || input.title || 'JAHZJOURNALS';
  const bodySource = input.pushPreview || input.body || input.message || 'Open JAHZJOURNALS to view details.';

  const safeTitle = scrubSensitivePushText(titleSource, 'JAHZJOURNALS').slice(0, 80);
  const safeBody = scrubSensitivePushText(bodySource, 'Open JAHZJOURNALS to view this update.');
  const safeUrl = sanitizeActionUrl(input.url || input.actionUrl || '/notifications');

  return {
    title: safeTitle,
    body: safeBody,
    url: safeUrl,
    tag: input.tag ? String(input.tag).slice(0, 64) : undefined,
    notificationId: input.notificationId ? String(input.notificationId) : undefined,
    category: input.category ? String(input.category) : undefined,
    requireInteraction: Boolean(input.requireInteraction),
  };
};

async function subscribeUser(userId, subscriptionData, userAgent = '', deviceLabel = null) {
  if (!userId) {
    const err = new Error('Authentication required');
    err.statusCode = 401;
    throw err;
  }

  if (!subscriptionData || !subscriptionData.endpoint || !subscriptionData.keys) {
    const err = new Error('Invalid push subscription format');
    err.statusCode = 400;
    throw err;
  }

  const { endpoint, keys } = subscriptionData;
  const { p256dh, auth } = keys;

  if (!p256dh || !auth) {
    const err = new Error('Missing encryption keys (p256dh or auth)');
    err.statusCode = 400;
    throw err;
  }

  const existing = await prisma.pushSubscription.findUnique({ where: { endpoint } });
  if (existing && existing.userId !== userId) {
    const err = new Error('This device push endpoint is already bound to another account.');
    err.statusCode = 403;
    throw err;
  }

  const computedLabel =
    typeof deviceLabel === 'string' && deviceLabel.trim()
      ? deviceLabel.trim().slice(0, 80)
      : deriveDeviceLabel(userAgent);

  return prisma.pushSubscription.upsert({
    where: { endpoint },
    update: {
      userId,
      p256dh,
      auth,
      userAgent: userAgent || null,
      deviceLabel: computedLabel,
      failureCount: 0,
      updatedAt: new Date(),
    },
    create: {
      userId,
      endpoint,
      p256dh,
      auth,
      userAgent: userAgent || null,
      deviceLabel: computedLabel,
    },
  });
}

async function listUserPushSubscriptions(userId) {
  if (!userId) return [];
  return prisma.pushSubscription.findMany({
    where: { userId },
    select: {
      id: true,
      endpoint: true,
      userAgent: true,
      deviceLabel: true,
      lastSuccessAt: true,
      lastFailureAt: true,
      failureCount: true,
      createdAt: true,
      updatedAt: true,
    },
    orderBy: { updatedAt: 'desc' },
  });
}

/**
 * Unsubscribes ONLY a subscription owned by the authenticated userId (by endpoint or subscriptionId).
 */
async function unsubscribeUser(endpoint, userId) {
  if (!userId) {
    const err = new Error('Authenticated userId is required to remove a push subscription.');
    err.statusCode = 403;
    throw err;
  }
  if (!endpoint) {
    return { count: 0 };
  }

  return prisma.pushSubscription.deleteMany({
    where: {
      endpoint: String(endpoint),
      userId: String(userId),
    },
  });
}

async function unsubscribeById(subscriptionId, userId) {
  if (!userId) {
    const err = new Error('Authenticated userId is required to remove a push subscription.');
    err.statusCode = 403;
    throw err;
  }
  if (!subscriptionId) {
    return { count: 0 };
  }

  return prisma.pushSubscription.deleteMany({
    where: {
      id: String(subscriptionId),
      userId: String(userId),
    },
  });
}

const isPermanentPushFailure = (err) => {
  const status = Number(err?.statusCode);
  // 404 Not Found / 410 Gone always indicate unregistered/expired endpoint
  if (status === 404 || status === 410) return true;
  // 400 Invalid endpoint/token ONLY (never 401/403 which indicate server VAPID config issues)
  if (status === 400) {
    const msg = `${err?.body || ''} ${err?.message || ''}`.toLowerCase();
    return /invalid|unregistered|expired|vapid|bad_jwt|baddevicetoken/.test(msg);
  }
  return false;
};

const isRetryablePushFailure = (err) => {
  const status = Number(err?.statusCode);
  if (status === 429 || status >= 500) return true;
  const code = String(err?.code || '').toUpperCase();
  return ['ETIMEDOUT', 'ECONNRESET', 'EAI_AGAIN', 'ENETUNREACH'].includes(code);
};

const sleepMs = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const sendSingleSubscriptionWithRetry = async (sub, pushData, maxRetries = 2) => {
  const pushSubscription = {
    endpoint: sub.endpoint,
    keys: {
      p256dh: sub.p256dh,
      auth: sub.auth,
    },
  };

  let attempt = 0;
  let lastError = null;

  while (attempt <= maxRetries) {
    attempt++;
    try {
      await activePushTransport(pushSubscription, pushData);
      return { ok: true, attempt, providerStatus: 201 };
    } catch (err) {
      lastError = err;
      const permanent = isPermanentPushFailure(err);
      if (permanent || !isRetryablePushFailure(err) || attempt > maxRetries) {
        return {
          ok: false,
          attempt,
          permanent,
          providerStatus: Number(err?.statusCode) || null,
          errorCode: err?.code ? String(err.code) : String(err?.statusCode || 'PUSH_ERROR'),
          errorMessage: String(err?.message || 'Push delivery failed').slice(0, 300),
        };
      }
      const backoff = process.env.NODE_ENV === 'test' ? 5 : 150 * attempt;
      await sleepMs(backoff);
    }
  }

  return {
    ok: false,
    attempt,
    permanent: isPermanentPushFailure(lastError),
    providerStatus: Number(lastError?.statusCode) || null,
    errorCode: String(lastError?.statusCode || 'PUSH_ERROR'),
    errorMessage: String(lastError?.message || 'Push delivery failed').slice(0, 300),
  };
};

/**
 * Sends sanitized push payload across all subscriptions for a single user,
 * recording optional delivery attempts and removing ONLY confirmed permanent failures owned by that user.
 */
async function deliverPushToUserSubscriptions(userId, rawPayload, options = {}) {
  if (!userId) return { count: 0, sent: 0, failed: 0, removed: 0, dryRun: false, attempts: [] };

  const safePayload = sanitizePushPayload(rawPayload);
  const dryRun = Boolean(options.dryRun ?? isNotificationPushDryRun());
  const notificationId = options.notificationId || null;
  const idempotencyKey = options.idempotencyKey || null;

  const subscriptions = await prisma.pushSubscription.findMany({
    where: { userId },
  });

  if (!subscriptions || subscriptions.length === 0) {
    if (notificationId) {
      await prisma.notificationDeliveryAttempt
        .create({
          data: {
            notificationId,
            userId,
            channel: 'PUSH',
            idempotencyKey,
            status: 'SKIPPED',
            errorCode: 'NO_SUBSCRIPTIONS',
            errorMessage: 'User has no registered push subscriptions.',
          },
        })
        .catch(() => {});
    }
    return { count: 0, sent: 0, failed: 0, removed: 0, dryRun, attempts: [] };
  }

  const pushData = JSON.stringify(safePayload);
  let sentCount = 0;
  let failedCount = 0;
  let removedCount = 0;
  let lastError = null;
  const attempts = [];

  for (const sub of subscriptions) {
    if (dryRun) {
      sentCount++;
      const attemptRecord = {
        subscriptionId: sub.id,
        status: 'DRY_RUN',
        providerStatus: 201,
      };
      attempts.push(attemptRecord);
      if (notificationId) {
        await prisma.notificationDeliveryAttempt
          .create({
            data: {
              notificationId,
              userId,
              channel: 'PUSH',
              subscriptionId: sub.id,
              idempotencyKey,
              attemptNumber: 1,
              status: 'DRY_RUN',
              providerStatus: 201,
              deliveredAt: new Date(),
              metadata: { deviceLabel: sub.deviceLabel || null },
            },
          })
          .catch(() => {});
      }
      continue;
    }

    const res = await sendSingleSubscriptionWithRetry(sub, pushData);

    if (res.ok) {
      sentCount++;
      await prisma.pushSubscription
        .updateMany({
          where: { id: sub.id, userId },
          data: { lastSuccessAt: new Date(), failureCount: 0 },
        })
        .catch(() => {});

      if (notificationId) {
        await prisma.notificationDeliveryAttempt
          .create({
            data: {
              notificationId,
              userId,
              channel: 'PUSH',
              subscriptionId: sub.id,
              idempotencyKey,
              attemptNumber: res.attempt,
              status: 'DELIVERED',
              providerStatus: res.providerStatus,
              deliveredAt: new Date(),
            },
          })
          .catch(() => {});
      }
      attempts.push({ subscriptionId: sub.id, status: 'DELIVERED', attempt: res.attempt });
    } else {
      failedCount++;
      lastError = res.errorMessage;
      const statusLabel = res.permanent ? 'PERMANENT_FAILURE' : 'FAILED';

      if (res.permanent) {
        const deleted = await prisma.pushSubscription
          .deleteMany({
            where: { id: sub.id, userId },
          })
          .catch(() => ({ count: 0 }));
        removedCount += deleted.count || 0;
      } else {
        await prisma.pushSubscription
          .updateMany({
            where: { id: sub.id, userId },
            data: {
              lastFailureAt: new Date(),
              failureCount: { increment: 1 },
            },
          })
          .catch(() => {});
      }

      if (notificationId) {
        await prisma.notificationDeliveryAttempt
          .create({
            data: {
              notificationId,
              userId,
              channel: 'PUSH',
              subscriptionId: sub.id,
              idempotencyKey,
              attemptNumber: res.attempt,
              status: statusLabel,
              providerStatus: res.providerStatus,
              errorCode: res.errorCode,
              errorMessage: res.errorMessage,
            },
          })
          .catch(() => {});
      }
      attempts.push({
        subscriptionId: sub.id,
        status: statusLabel,
        providerStatus: res.providerStatus,
        permanent: res.permanent,
      });
    }
  }

  return {
    count: subscriptions.length,
    sent: sentCount,
    failed: failedCount,
    removed: removedCount,
    dryRun,
    error: lastError,
    attempts,
  };
}

async function sendPushToUser(userId, payload, options = {}) {
  try {
    return await deliverPushToUserSubscriptions(userId, payload, options);
  } catch (err) {
    console.error('Error sending push to user:', err);
    return { count: 0, sent: 0, failed: 0, removed: 0, error: 'Push dispatch failed' };
  }
}

async function sendPushToAll(payload, targetUserIds = [], options = {}) {
  try {
    let userIds = Array.isArray(targetUserIds) ? [...new Set(targetUserIds)] : [];
    if (userIds.length === 0) {
      const subs = await prisma.pushSubscription.findMany({
        select: { userId: true },
        distinct: ['userId'],
      });
      userIds = subs.map((s) => s.userId);
    }

    if (userIds.length === 0) return { count: 0, sent: 0, failed: 0, removed: 0 };

    let totalCount = 0;
    let totalSent = 0;
    let totalFailed = 0;
    let totalRemoved = 0;
    let lastError = null;

    for (const uid of userIds) {
      const r = await deliverPushToUserSubscriptions(uid, payload, options);
      totalCount += r.count || 0;
      totalSent += r.sent || 0;
      totalFailed += r.failed || 0;
      totalRemoved += r.removed || 0;
      if (r.error) lastError = r.error;
    }

    return {
      count: totalCount,
      sent: totalSent,
      failed: totalFailed,
      removed: totalRemoved,
      error: lastError,
    };
  } catch (err) {
    console.error('Error sending push broadcast:', err);
    return { count: 0, sent: 0, failed: 0, removed: 0, error: 'Push broadcast failed' };
  }
}

module.exports = {
  getVapidPublicKey,
  subscribeUser,
  unsubscribeUser,
  unsubscribeById,
  listUserPushSubscriptions,
  sendPushToUser,
  sendPushToAll,
  deliverPushToUserSubscriptions,
  sanitizePushPayload,
  sanitizeActionUrl,
  scrubSensitivePushText,
  deriveDeviceLabel,
  isPermanentPushFailure,
  setPushTransport,
  resetPushTransport,
};
