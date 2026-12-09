const prisma = require('../config/prisma');
const { dispatchToUser } = require('./notificationOrchestratorService');
const { NOTIFICATION_CATEGORIES } = require('./notificationPreferenceService');

const ADMIN_ALERT_EVENTS = {
  ADMIN_NEW_USER_SIGNUP: 'ADMIN_NEW_USER_SIGNUP',
  ADMIN_SUBSCRIPTION_PAID: 'ADMIN_SUBSCRIPTION_PAID',
  ADMIN_PAYMENT_FAILED: 'ADMIN_PAYMENT_FAILED',
  ADMIN_SUPPORT_TICKET_CREATED: 'ADMIN_SUPPORT_TICKET_CREATED',
  ADMIN_BUG_REPORT_CREATED: 'ADMIN_BUG_REPORT_CREATED',
  ADMIN_FEATURE_REQUEST_CREATED: 'ADMIN_FEATURE_REQUEST_CREATED',
};

const getSafeDisplayLabel = (user, fallback = 'A JAHZJOURNALS trader') => {
  const cleaned = String(user?.name || '').trim();
  if (!cleaned) return fallback;
  return cleaned.split(/\s+/)[0] || fallback;
};

/**
 * Dispatches an operational notification strictly to active staff users in `roles`.
 * Uses `category: 'ADMIN_OPS'` and `preferenceCategory: 'admin_operations'` so it:
 *   1. Honors each admin's `admin_operations` channel toggles & quiet hours,
 *   2. Never consumes a personal trader's `maxDailyPushCount`, and
 *   3. Never notifies regular traders or exposes PII / amounts in lock-screen pushes.
 */
const dispatchToAdminRoles = async ({
  roles = ['SUPER_ADMIN'],
  eventType,
  title,
  message,
  pushTitle,
  pushPreview,
  actionUrl = '/admin',
  targetRecordId = null,
  actorId = null,
  idempotencyPrefix,
  metadata = {},
}) => {
  if (!Array.isArray(roles) || roles.length === 0 || !eventType || !idempotencyPrefix) {
    return { skipped: true, reason: 'INVALID_ADMIN_ALERT_ARGS', notified: 0 };
  }

  const admins = await prisma.user.findMany({
    where: {
      role: { in: roles },
      isDisabled: false,
    },
    select: { id: true },
  });

  if (admins.length === 0) {
    return { skipped: true, reason: 'NO_ADMIN_RECIPIENTS', notified: 0 };
  }

  let notified = 0;
  let deduplicated = 0;
  const results = [];

  for (const admin of admins) {
    // Avoid notifying an admin about their own test action only? No — founders often test with an account
    // or verify operational alerts on the same device, so still deliver to authorized admins.
    const res = await dispatchToUser({
      userId: admin.id,
      senderId: actorId || null,
      actorId: actorId || null,
      type: eventType,
      eventType,
      category: 'ADMIN_OPS',
      preferenceCategory: NOTIFICATION_CATEGORIES.ADMIN_OPERATIONS,
      targetRecordId: targetRecordId || null,
      title,
      message,
      pushTitle,
      pushPreview,
      actionUrl,
      channels: ['IN_APP', 'PUSH'],
      bypassRateLimit: true,
      idempotencyKey: `${idempotencyPrefix}_${admin.id}`,
      metadata: {
        ...metadata,
        targetRecordId: targetRecordId || null,
        adminAlert: true,
      },
    });

    results.push(res);
    if (res?.deduplicated) deduplicated++;
    else if (!res?.skipped) notified++;
  }

  return {
    skipped: false,
    notified,
    deduplicated,
    recipientCount: admins.length,
    results,
  };
};

/**
 * Notifies SUPER_ADMIN when a new trader completes registration.
 */
const notifyAdminNewUserSignup = async ({ user }) => {
  if (!user?.id) {
    return { skipped: true, reason: 'MISSING_USER', notified: 0 };
  }

  const firstName = getSafeDisplayLabel(user, 'A new member');
  return dispatchToAdminRoles({
    roles: ['SUPER_ADMIN'],
    eventType: ADMIN_ALERT_EVENTS.ADMIN_NEW_USER_SIGNUP,
    title: 'New Trader Registered',
    message: `${firstName} created a JAHZJOURNALS account.`,
    pushTitle: 'New Trader Signup',
    pushPreview: 'A new trader registered on JAHZJOURNALS.',
    actionUrl: '/admin/users',
    targetRecordId: user.id,
    actorId: user.id,
    idempotencyPrefix: `admin_signup_${user.id}`,
    metadata: {
      signupUserId: user.id,
    },
  });
};

/**
 * Notifies SUPER_ADMIN when a subscription payment succeeds.
 */
const notifyAdminSubscriptionPaid = async ({
  user,
  planName = 'PRO',
  reference,
  provider = 'CHECKOUT',
}) => {
  const safeRef = String(reference || user?.id || '').trim();
  if (!safeRef) {
    return { skipped: true, reason: 'MISSING_REFERENCE', notified: 0 };
  }

  const firstName = getSafeDisplayLabel(user, 'A trader');
  const cleanPlan = String(planName || 'Paid').toUpperCase();
  const cleanProvider = String(provider || 'CHECKOUT').toUpperCase();

  return dispatchToAdminRoles({
    roles: ['SUPER_ADMIN'],
    eventType: ADMIN_ALERT_EVENTS.ADMIN_SUBSCRIPTION_PAID,
    title: `Subscription Activated (${cleanPlan})`,
    message: `${firstName} upgraded to ${cleanPlan} via ${cleanProvider}.`,
    pushTitle: 'New Paid Subscription',
    pushPreview: 'A subscription payment was confirmed on JAHZJOURNALS.',
    actionUrl: '/admin/subscriptions',
    targetRecordId: safeRef,
    actorId: user?.id || null,
    idempotencyPrefix: `admin_sub_paid_${safeRef}`,
    metadata: {
      subscriberId: user?.id || null,
      planName: cleanPlan,
      provider: cleanProvider,
      reference: safeRef,
    },
  });
};

/**
 * Notifies SUPER_ADMIN when a subscription payment fails or requires action.
 */
const notifyAdminPaymentFailed = async ({
  userId = null,
  planName = 'Subscription',
  reference,
  provider = 'GATEWAY',
}) => {
  const safeRef = String(reference || userId || '').trim();
  if (!safeRef) {
    return { skipped: true, reason: 'MISSING_REFERENCE', notified: 0 };
  }

  const cleanPlan = String(planName || 'Subscription').toUpperCase();
  const cleanProvider = String(provider || 'GATEWAY').toUpperCase();

  return dispatchToAdminRoles({
    roles: ['SUPER_ADMIN'],
    eventType: ADMIN_ALERT_EVENTS.ADMIN_PAYMENT_FAILED,
    title: `Payment Failure Alert (${cleanPlan})`,
    message: `A ${cleanPlan} billing attempt failed on ${cleanProvider} and requires review.`,
    pushTitle: 'Payment Failure Alert',
    pushPreview: 'A subscription payment failed and requires review.',
    actionUrl: '/admin/subscriptions',
    targetRecordId: safeRef,
    actorId: userId || null,
    idempotencyPrefix: `admin_pay_fail_${safeRef}`,
    metadata: {
      affectedUserId: userId || null,
      planName: cleanPlan,
      provider: cleanProvider,
      reference: safeRef,
    },
  });
};

/**
 * Notifies SUPER_ADMIN, ADMIN, and SUPPORT when a new support ticket is submitted.
 */
const notifyAdminSupportTicket = async ({ ticket, user = null }) => {
  if (!ticket?.id) {
    return { skipped: true, reason: 'MISSING_TICKET', notified: 0 };
  }

  const ticketRef = ticket.ticketNumber || ticket.id;
  const senderLabel = getSafeDisplayLabel(user, 'A member');

  return dispatchToAdminRoles({
    roles: ['SUPER_ADMIN', 'ADMIN', 'SUPPORT'],
    eventType: ADMIN_ALERT_EVENTS.ADMIN_SUPPORT_TICKET_CREATED,
    title: `New Support Ticket ${ticketRef}`,
    message: `${senderLabel} opened a support ticket: ${String(ticket.subject || 'Support request').slice(0, 120)}`,
    pushTitle: 'New Support Ticket',
    pushPreview: 'A new support ticket was opened in the queue.',
    actionUrl: '/admin/support',
    targetRecordId: ticket.id,
    actorId: user?.id || ticket.userId || null,
    idempotencyPrefix: `admin_ticket_${ticket.id}`,
    metadata: {
      ticketId: ticket.id,
      ticketNumber: ticket.ticketNumber || null,
      priority: ticket.priority || 'MEDIUM',
    },
  });
};

/**
 * Notifies SUPER_ADMIN, ADMIN, and SUPPORT when a bug report is filed.
 */
const notifyAdminBugReport = async ({ bugReport, ticket = null, user = null }) => {
  if (!bugReport?.id) {
    return { skipped: true, reason: 'MISSING_BUG_REPORT', notified: 0 };
  }

  const senderLabel = getSafeDisplayLabel(user, 'A member');
  const moduleLabel = String(bugReport.relatedModule || ticket?.subject || 'Platform').slice(0, 120);

  return dispatchToAdminRoles({
    roles: ['SUPER_ADMIN', 'ADMIN', 'SUPPORT'],
    eventType: ADMIN_ALERT_EVENTS.ADMIN_BUG_REPORT_CREATED,
    title: 'New Bug Report Submitted',
    message: `${senderLabel} reported an issue in "${moduleLabel}".`,
    pushTitle: 'New Bug Report',
    pushPreview: 'A member submitted a new bug report.',
    actionUrl: '/admin/bugs',
    targetRecordId: bugReport.id,
    actorId: user?.id || bugReport.reporterId || null,
    idempotencyPrefix: `admin_bug_${bugReport.id}`,
    metadata: {
      bugReportId: bugReport.id,
      ticketId: ticket?.id || null,
      severity: bugReport.severity || 'MEDIUM',
    },
  });
};

/**
 * Notifies SUPER_ADMIN, ADMIN, and SUPPORT when a feature request is submitted.
 */
const notifyAdminFeatureRequest = async ({ featureRequest, user = null }) => {
  if (!featureRequest?.id) {
    return { skipped: true, reason: 'MISSING_FEATURE_REQUEST', notified: 0 };
  }

  const senderLabel = getSafeDisplayLabel(user, 'A member');
  const summaryLine = String(featureRequest.description || '').split('\n')[0].trim().slice(0, 120);

  return dispatchToAdminRoles({
    roles: ['SUPER_ADMIN', 'ADMIN', 'SUPPORT'],
    eventType: ADMIN_ALERT_EVENTS.ADMIN_FEATURE_REQUEST_CREATED,
    title: 'New Feature Request',
    message: `${senderLabel} requested a feature${summaryLine ? `: "${summaryLine}"` : '.'}`,
    pushTitle: 'New Feature Request',
    pushPreview: 'A member submitted a new feature request.',
    actionUrl: '/admin/features',
    targetRecordId: featureRequest.id,
    actorId: user?.id || featureRequest.userId || null,
    idempotencyPrefix: `admin_feat_${featureRequest.id}`,
    metadata: {
      featureRequestId: featureRequest.id,
      category: featureRequest.category || 'GENERAL',
    },
  });
};

module.exports = {
  ADMIN_ALERT_EVENTS,
  dispatchToAdminRoles,
  notifyAdminNewUserSignup,
  notifyAdminSubscriptionPaid,
  notifyAdminPaymentFailed,
  notifyAdminSupportTicket,
  notifyAdminBugReport,
  notifyAdminFeatureRequest,
};
