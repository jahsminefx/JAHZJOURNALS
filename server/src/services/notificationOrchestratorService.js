const prisma = require('../config/prisma');
const {
  NOTIFICATION_CATEGORIES,
  getUserLocalClock,
  resolveEffectiveChannelPolicy,
} = require('./notificationPreferenceService');
const {
  deliverPushToUserSubscriptions,
  sanitizePushPayload,
  sanitizeActionUrl,
} = require('./pushNotificationService');

const buildLocalDayStart = (now = new Date(), timezone = 'UTC') => {
  // Approximate rolling local day window via current timezone offset
  const clock = getUserLocalClock(now, timezone);
  const msIntoLocalDay = (clock.hour * 60 + clock.minute) * 60 * 1000 + now.getUTCSeconds() * 1000;
  return new Date(now.getTime() - msIntoLocalDay);
};

const buildRecipientSummaryState = ({
  allowInApp,
  allowPush,
  allowEmail,
  pushResult,
  emailOk,
  pushReason,
}) => {
  const deliveredChannels = [];
  if (allowInApp) deliveredChannels.push('IN_APP');

  const pushDelivered = Boolean(allowPush && pushResult && pushResult.sent > 0);
  if (pushDelivered) deliveredChannels.push('PUSH');

  if (allowEmail && emailOk) deliveredChannels.push('EMAIL');

  const pushFailed = Boolean(
    allowPush && pushResult && pushResult.count > 0 && pushResult.sent === 0
  );

  let deliveryState = 'DELIVERED';
  if (deliveredChannels.length === 0) {
    deliveryState = pushFailed ? 'FAILED' : 'SKIPPED';
  } else if (pushFailed || (allowPush && pushReason === 'QUIET_HOURS_ACTIVE')) {
    deliveryState = allowInApp ? 'PARTIAL' : 'SKIPPED';
  }

  return { deliveryState, deliveredChannels };
};

/**
 * Central idempotent multi-channel notification dispatcher for a single user.
 * Enforces category preferences, marketing opt-in, quiet hours, cooldowns, daily caps,
 * privacy-safe push previews, and delivery attempt telemetry.
 */
const dispatchToUser = async ({
  userId,
  type = 'SYSTEM',
  preferenceCategory = NOTIFICATION_CATEGORIES.SECURITY_BILLING_SUPPORT,
  category = 'INFO',
  title,
  message,
  pushTitle = null,
  pushPreview = null,
  actionUrl = '/notifications',
  metadata = null,
  cohortId = null,
  actorId = null,
  eventType = null,
  targetRecordId = null,
  channels = ['IN_APP'],
  idempotencyKey = null,
  cooldownMinutes = 0,
  cooldownKey = null,
  maxDailyForType = null,
  isCriticalSecurity = false,
  isMandatoryServiceAlert = false,
  bypassQuietHours = false,
  bypassRateLimit = false,
  senderId = null,
  expiresAt = null,
  emailHandler = null,
  dryRun = undefined,
  now = new Date(),
}) => {
  if (!userId || !title || !message) {
    throw new Error('dispatchToUser requires userId, title, and message');
  }

  const safeActionUrl = sanitizeActionUrl(actionUrl || '/notifications');
  const safePushPayload = sanitizePushPayload({
    title: pushTitle || title,
    pushPreview: pushPreview || message,
    url: safeActionUrl,
    tag: idempotencyKey || `${type}_${userId}`,
    category,
  });

  // 1. Pre-check explicit idempotencyKey before starting channel delivery
  if (idempotencyKey) {
    const existing = await prisma.notification.findUnique({
      where: { idempotencyKey },
      include: {
        recipients: { where: { userId } },
      },
    });
    if (existing) {
      return {
        deduplicated: true,
        notification: existing,
        recipient: existing.recipients[0] || null,
      };
    }
  }

  // 2. Resolve user channel preferences, marketing opt-in & quiet hours
  const policy = await resolveEffectiveChannelPolicy({
    userId,
    category: preferenceCategory,
    requestedChannels: channels,
    isCriticalSecurity,
    isMandatoryServiceAlert,
    bypassQuietHours,
    now,
  });

  let { allowInApp, allowPush, allowEmail } = policy;
  const reasons = { ...policy.reasons };

  // 3. Enforce cooldowns & daily push caps (never suppress mandatory security/service items unless explicit idempotency)
  if (!bypassRateLimit && !isCriticalSecurity && !isMandatoryServiceAlert) {
    if (cooldownMinutes > 0 && (allowInApp || allowPush)) {
      const cutoff = new Date(now.getTime() - cooldownMinutes * 60 * 1000);
      const recent = await prisma.notificationRecipient.findFirst({
        where: {
          userId,
          createdAt: { gte: cutoff },
          notification: {
            type,
            status: 'SENT',
            ...(cooldownKey
              ? { metadata: { path: ['cooldownKey'], equals: cooldownKey } }
              : {}),
          },
        },
        select: { id: true },
      });

      if (recent) {
        return {
          skipped: true,
          reason: 'COOLDOWN_ACTIVE',
          reasons: { ...reasons, cooldown: `Cooldown ${cooldownMinutes}m active` },
        };
      }
    }

    if (maxDailyForType && Number(maxDailyForType) > 0) {
      const dayStart = buildLocalDayStart(now, policy.preference.timezone);
      const countToday = await prisma.notificationRecipient.count({
        where: {
          userId,
          createdAt: { gte: dayStart },
          notification: { type, status: 'SENT' },
        },
      });
      if (countToday >= Number(maxDailyForType)) {
        return {
          skipped: true,
          reason: 'TYPE_DAILY_CAP_REACHED',
          reasons: { ...reasons, dailyCap: `Max ${maxDailyForType}/day reached` },
        };
      }
    }

    if (allowPush) {
      const dayStart = buildLocalDayStart(now, policy.preference.timezone);
      const pushCountToday = await prisma.notificationDeliveryAttempt.count({
        where: {
          userId,
          channel: 'PUSH',
          status: { in: ['DELIVERED', 'DRY_RUN'] },
          createdAt: { gte: dayStart },
          // Super Admin operational pushes never consume a trader's personal daily push allowance
          notification: {
            category: { not: 'ADMIN_OPS' },
          },
        },
      });
      if (pushCountToday >= policy.preference.maxDailyPushCount) {
        allowPush = false;
        reasons.push = 'DAILY_PUSH_CAP_REACHED';
      }
    }
  }

  if (!allowInApp && !allowPush && !allowEmail) {
    return {
      skipped: true,
      reason: reasons.inApp || reasons.push || reasons.email || 'PREFERENCES_DISABLED',
      reasons,
    };
  }

  // 4. Create Notification + SINGLE NotificationRecipient atomically (race-safe on idempotencyKey)
  const resolvedActorId = actorId || senderId || null;
  const resolvedEventType = eventType || type;
  const resolvedTimestamp = now instanceof Date ? now.toISOString() : new Date().toISOString();
  const baseMetadata = metadata && typeof metadata === 'object' ? { ...metadata } : {};
  const immutableContext = {
    cohortId: cohortId || baseMetadata.cohortId || null,
    actorId: resolvedActorId,
    recipientId: userId,
    eventType: resolvedEventType,
    targetRecordId: targetRecordId || baseMetadata.targetRecordId || null,
    timestamp: resolvedTimestamp,
  };

  let notification;
  let recipient;
  try {
    notification = await prisma.notification.create({
      data: {
        type,
        category,
        title: String(title).slice(0, 200),
        message: String(message),
        actionUrl: safeActionUrl,
        targetUsers: [userId],
        targetRoles: [],
        isGlobal: false,
        senderId: senderId || resolvedActorId,
        cohortId: immutableContext.cohortId,
        actorId: immutableContext.actorId,
        eventType: immutableContext.eventType,
        targetRecordId: immutableContext.targetRecordId,
        expiresAt: expiresAt ? new Date(expiresAt) : null,
        idempotencyKey: idempotencyKey || null,
        pushTitle: safePushPayload.title,
        pushPreview: safePushPayload.body,
        metadata: {
          ...baseMetadata,
          preferenceCategory,
          immutableContext,
          ...(cooldownKey ? { cooldownKey } : {}),
        },
        status: 'SENT',
        recipients: {
          create: {
            userId,
            status: allowInApp ? 'UNREAD' : 'DISMISSED',
            dismissedAt: allowInApp ? null : new Date(),
            deliveryState: 'DELIVERED',
            deliveredChannels: allowInApp ? ['IN_APP'] : [],
          },
        },
      },
      include: {
        recipients: true,
      },
    });
    recipient = notification.recipients[0];
  } catch (err) {
    if (err.code === 'P2002' && idempotencyKey) {
      const existing = await prisma.notification.findUnique({
        where: { idempotencyKey },
        include: { recipients: { where: { userId } } },
      });
      return {
        deduplicated: true,
        notification: existing,
        recipient: existing?.recipients?.[0] || null,
      };
    }
    throw err;
  }

  // 5. Record IN_APP attempt telemetry
  await prisma.notificationDeliveryAttempt
    .create({
      data: {
        notificationId: notification.id,
        userId,
        channel: 'IN_APP',
        idempotencyKey: idempotencyKey || null,
        status: allowInApp ? 'DELIVERED' : 'SKIPPED',
        errorCode: allowInApp ? null : reasons.inApp,
        deliveredAt: allowInApp ? new Date() : null,
      },
    })
    .catch(() => {});

  // 6. Execute PUSH across all user subscriptions cleanly (single recipient record preserved)
  let pushResult = null;
  if (allowPush) {
    pushResult = await deliverPushToUserSubscriptions(
      userId,
      {
        ...safePushPayload,
        notificationId: notification.id,
      },
      {
        notificationId: notification.id,
        idempotencyKey: idempotencyKey || null,
        dryRun,
      }
    );
  } else if (reasons.push) {
    await prisma.notificationDeliveryAttempt
      .create({
        data: {
          notificationId: notification.id,
          userId,
          channel: 'PUSH',
          idempotencyKey: idempotencyKey || null,
          status: 'SKIPPED',
          errorCode: reasons.push,
          errorMessage: `Push skipped: ${reasons.push}`,
        },
      })
      .catch(() => {});
  }

  // 7. Execute EMAIL callback if requested and permitted
  let emailOk = false;
  if (allowEmail && typeof emailHandler === 'function') {
    try {
      const userRecord = await prisma.user.findUnique({
        where: { id: userId },
        select: { id: true, email: true, name: true, timezone: true },
      });
      if (userRecord?.email) {
        const res = await emailHandler(userRecord, policy.preference);
        emailOk = res !== false && !res?.error;
        await prisma.notificationDeliveryAttempt
          .create({
            data: {
              notificationId: notification.id,
              userId,
              channel: 'EMAIL',
              idempotencyKey: idempotencyKey || null,
              status: emailOk ? 'DELIVERED' : 'FAILED',
              errorCode: emailOk ? null : 'EMAIL_PROVIDER_ERROR',
              errorMessage: res?.error ? String(res.error).slice(0, 250) : null,
              deliveredAt: emailOk ? new Date() : null,
            },
          })
          .catch(() => {});
      }
    } catch (err) {
      await prisma.notificationDeliveryAttempt
        .create({
          data: {
            notificationId: notification.id,
            userId,
            channel: 'EMAIL',
            idempotencyKey: idempotencyKey || null,
            status: 'FAILED',
            errorCode: 'EMAIL_EXCEPTION',
            errorMessage: String(err?.message || 'Email send failed').slice(0, 250),
          },
        })
        .catch(() => {});
    }
  }

  // 8. Finalize recipient delivery summary state
  const summary = buildRecipientSummaryState({
    allowInApp,
    allowPush,
    allowEmail,
    pushResult,
    emailOk,
    pushReason: reasons.push,
  });

  if (recipient) {
    recipient = await prisma.notificationRecipient
      .update({
        where: { id: recipient.id },
        data: {
          deliveryState: summary.deliveryState,
          deliveredChannels: summary.deliveredChannels,
        },
      })
      .catch(() => recipient);
  }

  return {
    deduplicated: false,
    notification,
    recipient,
    policy,
    pushResult,
    emailOk,
    deliveryState: summary.deliveryState,
    deliveredChannels: summary.deliveredChannels,
  };
};

/**
 * Broadcasts a global, role-targeted, or multi-user notification with idempotency,
 * preference filtering (strict marketing opt-in), quiet hours push suppression,
 * and per-recipient telemetry without overwriting global records on dismissal.
 */
const dispatchBroadcast = async ({
  senderId = null,
  type = 'SYSTEM',
  preferenceCategory = NOTIFICATION_CATEGORIES.MARKETING_UPDATES,
  category = 'INFO',
  title,
  message,
  pushTitle = null,
  pushPreview = null,
  actionUrl = '/notifications',
  targetUsers = [],
  targetRoles = [],
  isGlobal = false,
  idempotencyKey = null,
  sendPush = true,
  isCriticalSecurity = false,
  isMandatoryServiceAlert = false,
  metadata = null,
  expiresAt = null,
  dryRun = undefined,
}) => {
  if (!title || !message) {
    throw new Error('Title and message are required for dispatchBroadcast');
  }

  if (idempotencyKey) {
    const existing = await prisma.notification.findUnique({ where: { idempotencyKey } });
    if (existing) {
      return { deduplicated: true, notification: existing, recipientCount: 0, pushSent: 0 };
    }
  }

  const safeActionUrl = sanitizeActionUrl(actionUrl || '/notifications');
  const safePushPayload = sanitizePushPayload({
    title: pushTitle || title,
    pushPreview: pushPreview || message,
    url: safeActionUrl,
    category,
  });

  const whereClause = { isDisabled: false };
  if (Array.isArray(targetUsers) && targetUsers.length > 0) {
    whereClause.id = { in: targetUsers };
  } else if (Array.isArray(targetRoles) && targetRoles.length > 0) {
    whereClause.role = { in: targetRoles };
  }

  // If marketing category broadcast, filter strictly to opted-in users when materializing recipients
  const candidateUsers = await prisma.user.findMany({
    where: whereClause,
    select: {
      id: true,
      role: true,
      notificationPreference: {
        select: { marketingUpdatesEnabled: true },
      },
    },
  });

  let notification;
  try {
    notification = await prisma.notification.create({
      data: {
        senderId: senderId || null,
        type,
        category,
        title: String(title).slice(0, 200),
        message: String(message),
        actionUrl: safeActionUrl,
        targetUsers: Array.isArray(targetUsers) ? targetUsers : [],
        targetRoles: Array.isArray(targetRoles) ? targetRoles : [],
        isGlobal: Boolean(isGlobal),
        expiresAt: expiresAt ? new Date(expiresAt) : null,
        idempotencyKey: idempotencyKey || null,
        pushTitle: safePushPayload.title,
        pushPreview: safePushPayload.body,
        metadata: {
          ...(metadata && typeof metadata === 'object' ? metadata : {}),
          preferenceCategory,
        },
        status: 'SENT',
      },
    });
  } catch (err) {
    if (err.code === 'P2002' && idempotencyKey) {
      const existing = await prisma.notification.findUnique({ where: { idempotencyKey } });
      return { deduplicated: true, notification: existing, recipientCount: 0, pushSent: 0 };
    }
    throw err;
  }

  const requestedChannels = sendPush ? ['IN_APP', 'PUSH'] : ['IN_APP'];
  let recipientCount = 0;
  let pushSent = 0;

  for (const user of candidateUsers) {
    try {
      if (
        preferenceCategory === NOTIFICATION_CATEGORIES.MARKETING_UPDATES &&
        !user.notificationPreference?.marketingUpdatesEnabled
      ) {
        continue;
      }

      const policy = await resolveEffectiveChannelPolicy({
        userId: user.id,
        category: preferenceCategory,
        requestedChannels,
        isCriticalSecurity,
        isMandatoryServiceAlert,
      });

      if (!policy.allowInApp && !policy.allowPush) {
        continue;
      }

      let pushRes = null;
      if (policy.allowPush) {
        pushRes = await deliverPushToUserSubscriptions(
          user.id,
          {
            ...safePushPayload,
            notificationId: notification.id,
          },
          {
            notificationId: notification.id,
            idempotencyKey,
            dryRun,
          }
        );
        pushSent += pushRes.sent || 0;
      }

      const summary = buildRecipientSummaryState({
        allowInApp: policy.allowInApp,
        allowPush: policy.allowPush,
        allowEmail: false,
        pushResult: pushRes,
        emailOk: false,
        pushReason: policy.reasons.push,
      });

      await prisma.notificationRecipient
        .upsert({
          where: {
            notificationId_userId: {
              notificationId: notification.id,
              userId: user.id,
            },
          },
          update: {},
          create: {
            notificationId: notification.id,
            userId: user.id,
            status: policy.allowInApp ? 'UNREAD' : 'DISMISSED',
            dismissedAt: policy.allowInApp ? null : new Date(),
            deliveryState: summary.deliveryState,
            deliveredChannels: summary.deliveredChannels,
          },
        })
        .catch(() => {});

      recipientCount++;
    } catch (recipientErr) {
      console.warn(
        '[NotificationOrchestrator] Broadcast recipient skipped:',
        user.id,
        recipientErr?.message || recipientErr
      );
      continue;
    }
  }

  return {
    deduplicated: false,
    notification,
    recipientCount,
    pushSent,
  };
};

/**
 * Re-attempts Web Push delivery for failed/partial recipients on an existing non-cancelled notification.
 */
const retryFailedNotificationDeliveries = async (notificationId, options = {}) => {
  const notification = await prisma.notification.findUnique({
    where: { id: notificationId },
    include: {
      recipients: {
        where: {
          deliveryState: { in: ['FAILED', 'PARTIAL'] },
        },
      },
    },
  });

  if (!notification) {
    const err = new Error('Notification not found');
    err.statusCode = 404;
    throw err;
  }

  if (notification.status === 'CANCELLED') {
    const err = new Error('Cannot retry a cancelled notification');
    err.statusCode = 400;
    throw err;
  }

  const prefCategory =
    notification.metadata?.preferenceCategory || NOTIFICATION_CATEGORIES.SECURITY_BILLING_SUPPORT;
  const safePayload = sanitizePushPayload({
    title: notification.pushTitle || notification.title,
    pushPreview: notification.pushPreview || notification.message,
    url: notification.actionUrl || '/notifications',
    notificationId: notification.id,
    category: notification.category,
  });

  let retried = 0;
  let succeeded = 0;

  for (const rec of notification.recipients) {
    const policy = await resolveEffectiveChannelPolicy({
      userId: rec.userId,
      category: prefCategory,
      requestedChannels: ['IN_APP', 'PUSH'],
    });
    if (!policy.allowPush) continue;

    retried++;
    const res = await deliverPushToUserSubscriptions(rec.userId, safePayload, {
      notificationId: notification.id,
      dryRun: options.dryRun,
    });

    if (res.sent > 0) {
      succeeded++;
      const nextChannels = Array.from(new Set([...(rec.deliveredChannels || []), 'PUSH']));
      await prisma.notificationRecipient
        .update({
          where: { id: rec.id },
          data: {
            deliveryState: 'DELIVERED',
            deliveredChannels: nextChannels,
          },
        })
        .catch(() => {});
    }
  }

  return { notificationId: notification.id, retried, succeeded };
};

module.exports = {
  dispatchToUser,
  dispatchBroadcast,
  retryFailedNotificationDeliveries,
  buildLocalDayStart,
};
