const prisma = require('../../config/prisma');
const {
  dispatchToUser,
  dispatchBroadcast,
  retryFailedNotificationDeliveries,
} = require('../notificationOrchestratorService');
const { NOTIFICATION_CATEGORIES } = require('../notificationPreferenceService');

const inferPreferenceCategory = (type, category) => {
  const upperCat = String(category || '').toUpperCase();
  const upperType = String(type || '').toUpperCase();

  if (
    upperCat === 'PROMOTION' ||
    upperCat === 'MARKETING' ||
    upperCat === 'PRODUCT_UPDATE' ||
    upperCat === 'BLOG_POST' ||
    upperCat === 'NEWSLETTER' ||
    upperType === 'PROMOTION' ||
    upperType === 'MARKETING' ||
    upperType === 'PRODUCT_UPDATE' ||
    upperType === 'BLOG_POST' ||
    upperType === 'NEWSLETTER'
  ) {
    return NOTIFICATION_CATEGORIES.MARKETING_UPDATES;
  }
  if (upperCat === 'PAYMENT') {
    return NOTIFICATION_CATEGORIES.SECURITY_BILLING_SUPPORT;
  }
  return NOTIFICATION_CATEGORIES.SECURITY_BILLING_SUPPORT;
};

const notificationService = {
  async getAdminNotifications() {
    return prisma.notification.findMany({
      orderBy: { createdAt: 'desc' },
      take: 150,
      include: {
        _count: {
          select: { recipients: true, deliveries: true },
        },
      },
    });
  },

  async getNotificationById(id) {
    return prisma.notification.findUnique({ where: { id } });
  },

  /**
   * Backward-compatible manual/broadcast helper routed through the central orchestrator
   * for privacy scrubbing, preference enforcement, idempotency, and telemetry.
   */
  async sendManualNotification(
    title,
    message,
    userIds = [],
    category = 'INFO',
    senderId = null,
    actionUrl = null,
    options = {}
  ) {
    const targets = Array.isArray(userIds) ? userIds.filter(Boolean) : [];
    const targetRoles = Array.isArray(options.targetRoles) ? options.targetRoles.filter(Boolean) : [];
    const isGlobal =
      options.isGlobal !== undefined
        ? Boolean(options.isGlobal)
        : targets.length === 0 && targetRoles.length === 0;

    const upperCat = String(category || 'INFO').toUpperCase();
    const isMandatoryServiceAlert =
      Boolean(options.isMandatoryServiceAlert) ||
      upperCat === 'SYSTEM_ALERT' ||
      upperCat === 'SERVICE_STATUS';

    const prefCategory =
      options.preferenceCategory ||
      inferPreferenceCategory(options.type || (isGlobal ? 'ANNOUNCEMENT' : 'MANUAL'), upperCat);

    // Single targeted user routes cleanly through dispatchToUser (supports idempotency & cooldowns cleanly)
    if (!isGlobal && targetRoles.length === 0 && targets.length === 1) {
      const result = await dispatchToUser({
        userId: targets[0],
        type: options.type || 'MANUAL',
        preferenceCategory: prefCategory,
        category: upperCat,
        title,
        message,
        pushTitle: options.pushTitle || title,
        pushPreview: options.pushPreview || message,
        actionUrl: actionUrl || '/notifications',
        channels: options.sendPush === false ? ['IN_APP'] : ['IN_APP', 'PUSH'],
        idempotencyKey: options.idempotencyKey || null,
        isCriticalSecurity: Boolean(options.isCriticalSecurity),
        isMandatoryServiceAlert,
        bypassQuietHours: Boolean(options.bypassQuietHours),
        bypassRateLimit: Boolean(options.bypassRateLimit),
        senderId: senderId || null,
        expiresAt: options.expiresAt || null,
        metadata: options.metadata || null,
      });

      if (result.notification) return result.notification;

      // Fallback metadata record only if caller explicitly skipped preferences isn't applicable; return null-safe stub or create skipped notification
      return null;
    }

    const broadcastResult = await dispatchBroadcast({
      senderId: senderId || null,
      type: options.type || (isGlobal ? 'ANNOUNCEMENT' : 'MANUAL'),
      preferenceCategory: prefCategory,
      category: upperCat,
      title,
      message,
      pushTitle: options.pushTitle || title,
      pushPreview: options.pushPreview || message,
      actionUrl: actionUrl || '/notifications',
      targetUsers: targets,
      targetRoles,
      isGlobal,
      idempotencyKey: options.idempotencyKey || null,
      sendPush: options.sendPush !== false,
      isCriticalSecurity: Boolean(options.isCriticalSecurity),
      isMandatoryServiceAlert,
      expiresAt: options.expiresAt || null,
      metadata: options.metadata || null,
    });

    return broadcastResult.notification;
  },

  async updateNotification(id, patch = {}) {
    const allowed = {};
    if (patch.title !== undefined) allowed.title = String(patch.title).trim().slice(0, 200);
    if (patch.message !== undefined) allowed.message = String(patch.message);
    if (patch.category !== undefined) allowed.category = String(patch.category);
    if (patch.actionUrl !== undefined) allowed.actionUrl = patch.actionUrl || null;
    if (patch.expiresAt !== undefined) {
      allowed.expiresAt = patch.expiresAt ? new Date(patch.expiresAt) : null;
    }

    return prisma.notification.update({
      where: { id },
      data: allowed,
    });
  },

  async cancelNotification(id, adminId) {
    return prisma.notification.update({
      where: { id },
      data: {
        status: 'CANCELLED',
        cancelledAt: new Date(),
        cancelledBy: adminId || null,
      },
    });
  },

  async deleteNotificationDefinition(id) {
    return prisma.notification.delete({
      where: { id },
    });
  },

  async retryNotification(id, adminId) {
    return retryFailedNotificationDeliveries(id, { adminId });
  },

  async systemAlert(title, message, category = 'SYSTEM_ALERT', options = {}) {
    const admins = await prisma.user.findMany({
      where: { role: { in: ['ADMIN', 'SUPER_ADMIN'] }, isDisabled: false },
      select: { id: true },
    });

    return this.sendManualNotification(
      title,
      message,
      admins.map((a) => a.id),
      category,
      'SYSTEM',
      options.actionUrl || '/admin',
      {
        ...options,
        type: 'SYSTEM_ALERT',
        preferenceCategory: NOTIFICATION_CATEGORIES.SECURITY_BILLING_SUPPORT,
        isMandatoryServiceAlert: true,
        isGlobal: false,
      }
    );
  },
};

module.exports = notificationService;
