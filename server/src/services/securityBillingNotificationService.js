const { dispatchToUser, dispatchBroadcast } = require('./notificationOrchestratorService');
const { NOTIFICATION_CATEGORIES } = require('./notificationPreferenceService');

const CATEGORY = NOTIFICATION_CATEGORIES.SECURITY_BILLING_SUPPORT;

const notifySecurityNewLogin = async ({
  userId,
  sessionKey = null,
  userAgentLabel = 'Web Browser',
}) => {
  if (!userId) return null;
  return dispatchToUser({
    userId,
    type: 'SECURITY_NEW_LOGIN',
    preferenceCategory: CATEGORY,
    category: 'SECURITY',
    title: 'New Sign-In Detected',
    message: `A new sign-in to your JAHZJOURNALS account occurred from ${userAgentLabel}. If this was not you, change your password immediately.`,
    pushTitle: 'New Account Sign-In',
    pushPreview: 'A new sign-in to your JAHZJOURNALS account was detected.',
    actionUrl: '/settings?tab=security',
    channels: ['IN_APP', 'PUSH'],
    idempotencyKey: sessionKey ? `sec_login_${sessionKey}` : null,
    cooldownMinutes: 30,
    cooldownKey: `sec_login_${userId}`,
    isCriticalSecurity: true,
    bypassQuietHours: true,
  });
};

const notifyPasswordChanged = async ({ userId, eventKey = null }) => {
  if (!userId) return null;
  return dispatchToUser({
    userId,
    type: 'SECURITY_PASSWORD_CHANGED',
    preferenceCategory: CATEGORY,
    category: 'SECURITY',
    title: 'Account Password Changed',
    message:
      'Your JAHZJOURNALS password was updated and older active sessions were signed out for your protection.',
    pushTitle: 'Password Updated',
    pushPreview: 'Your JAHZJOURNALS account password was recently changed.',
    actionUrl: '/settings?tab=security',
    channels: ['IN_APP', 'PUSH'],
    idempotencyKey: eventKey ? `sec_pw_change_${eventKey}` : null,
    isCriticalSecurity: true,
    bypassQuietHours: true,
  });
};

const notifyPasswordReset = async ({ userId, eventKey = null }) => {
  if (!userId) return null;
  return dispatchToUser({
    userId,
    type: 'SECURITY_PASSWORD_RESET',
    preferenceCategory: CATEGORY,
    category: 'SECURITY',
    title: 'Password Reset Completed',
    message:
      'Your JAHZJOURNALS password reset succeeded. If you did not request this reset, contact support immediately.',
    pushTitle: 'Password Reset Completed',
    pushPreview: 'Your JAHZJOURNALS account password was reset.',
    actionUrl: '/settings?tab=security',
    channels: ['IN_APP', 'PUSH'],
    idempotencyKey: eventKey ? `sec_pw_reset_${eventKey}` : null,
    isCriticalSecurity: true,
    bypassQuietHours: true,
  });
};

const notifyBillingPaymentStatus = async ({
  userId,
  reference = null,
  status = 'SUCCEEDED',
  planName = 'Subscription',
}) => {
  if (!userId) return null;
  const upper = String(status || 'SUCCEEDED').toUpperCase();
  const isFailure = upper === 'FAILED' || upper === 'ACTION_REQUIRED';
  const type =
    upper === 'SUCCEEDED'
      ? 'BILLING_PAYMENT_SUCCEEDED'
      : upper === 'ACTION_REQUIRED'
        ? 'BILLING_ACTION_REQUIRED'
        : 'BILLING_PAYMENT_FAILED';

  return dispatchToUser({
    userId,
    type,
    preferenceCategory: CATEGORY,
    category: isFailure ? 'ALERT' : 'PAYMENT',
    title: isFailure
      ? `Subscription Payment ${upper === 'ACTION_REQUIRED' ? 'Requires Attention' : 'Failed'}`
      : 'Subscription Payment Confirmed',
    message: isFailure
      ? `We could not process your ${planName} payment. Please review your billing method in Settings to prevent interruption.`
      : `Your ${planName} billing payment succeeded and your plan entitlement is active.`,
    pushTitle: isFailure ? 'Billing Attention Needed' : 'Billing Update',
    pushPreview: isFailure
      ? 'Your JAHZJOURNALS subscription payment requires attention.'
      : 'Your JAHZJOURNALS subscription status has been updated.',
    actionUrl: '/settings?tab=billing',
    channels: ['IN_APP', 'PUSH'],
    idempotencyKey: reference ? `billing_${type}_${reference}` : null,
    isCriticalSecurity: isFailure,
  });
};

const notifySubscriptionRenewalReminder = async ({
  userId,
  subscriptionId,
  renewalDate,
  planName = 'Subscription',
}) => {
  if (!userId || !subscriptionId || !renewalDate) return null;
  const dateKey = new Date(renewalDate).toISOString().slice(0, 10);
  return dispatchToUser({
    userId,
    type: 'BILLING_RENEWAL_REMINDER',
    preferenceCategory: CATEGORY,
    category: 'PAYMENT',
    title: 'Upcoming Subscription Renewal',
    message: `Your ${planName} plan is scheduled to renew on ${dateKey}. Review or manage your plan anytime in Billing Settings.`,
    pushTitle: 'Subscription Renewal Reminder',
    pushPreview: 'Your JAHZJOURNALS subscription renews soon.',
    actionUrl: '/settings?tab=billing',
    channels: ['IN_APP', 'PUSH'],
    idempotencyKey: `billing_renew_${subscriptionId}_${dateKey}`,
  });
};

const notifyServiceStatusAlert = async ({
  incidentKey,
  title = 'Service Status Update',
  message,
  isMaintenance = false,
  actionUrl = '/notifications',
}) => {
  if (!incidentKey || !message) return null;
  return dispatchBroadcast({
    senderId: 'SYSTEM',
    type: 'SERVICE_STATUS',
    preferenceCategory: CATEGORY,
    category: 'SERVICE_STATUS',
    title,
    message,
    pushTitle: isMaintenance ? 'Scheduled Maintenance' : 'Service Status Alert',
    pushPreview: isMaintenance
      ? 'JAHZJOURNALS scheduled maintenance update available.'
      : 'Important JAHZJOURNALS service status notice.',
    actionUrl,
    isGlobal: true,
    idempotencyKey: `service_status_${incidentKey}`,
    isMandatoryServiceAlert: true,
    sendPush: true,
  });
};

module.exports = {
  notifySecurityNewLogin,
  notifyPasswordChanged,
  notifyPasswordReset,
  notifyBillingPaymentStatus,
  notifySubscriptionRenewalReminder,
  notifyServiceStatusAlert,
};
