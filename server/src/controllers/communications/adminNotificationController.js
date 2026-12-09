const notificationService = require('../../services/communications/notificationService');
const { logAudit } = require('../../services/auditService');
const { NOTIFICATION_CATEGORIES } = require('../../services/notificationPreferenceService');

const PRIVILEGED_CATEGORIES = new Set(['SYSTEM_ALERT', 'SERVICE_STATUS', 'SECURITY']);

exports.getAdminNotifications = async (req, res) => {
  try {
    const alerts = await notificationService.getAdminNotifications();
    return res.json(alerts);
  } catch (error) {
    console.error('Error fetching notifications:', error);
    return res.status(500).json({ error: 'Failed to fetch notifications' });
  }
};

exports.sendNotification = async (req, res) => {
  try {
    const adminId = req.user.id;
    const role = req.user.role;
    const {
      title,
      message,
      category = 'INFO',
      userIds = [],
      targetRoles = [],
      isGlobal,
      actionUrl = '/notifications',
      idempotencyKey = null,
      sendPush = true,
      preferenceCategory = null,
      pushPreview = null,
    } = req.body || {};

    if (!title || !message) {
      return res.status(400).json({ error: 'Title and message are required' });
    }

    const targets = Array.isArray(userIds) ? userIds.filter(Boolean) : [];
    const roles = Array.isArray(targetRoles) ? targetRoles.filter(Boolean) : [];
    const requestedGlobal =
      isGlobal !== undefined ? Boolean(isGlobal) : targets.length === 0 && roles.length === 0;
    const upperCategory = String(category || 'INFO').toUpperCase();

    // Enforce strict RBAC scoping: only SUPER_ADMIN can broadcast globally, by role, or send SYSTEM_ALERT / SERVICE_STATUS
    if (role !== 'SUPER_ADMIN') {
      if (requestedGlobal || roles.length > 0 || PRIVILEGED_CATEGORIES.has(upperCategory)) {
        return res.status(403).json({
          error:
            'Forbidden: Only Super Admins may broadcast globally, target roles, or send system/service alerts.',
        });
      }
      if (targets.length === 0 || targets.length > 50) {
        return res.status(403).json({
          error:
            'Forbidden: Admins must specify between 1 and 50 explicit target users.',
        });
      }
    }

    const effectivePrefCategory =
      preferenceCategory ||
      (upperCategory === 'PROMOTION' || upperCategory === 'MARKETING'
        ? NOTIFICATION_CATEGORIES.MARKETING_UPDATES
        : NOTIFICATION_CATEGORIES.SECURITY_BILLING_SUPPORT);

    const notification = await notificationService.sendManualNotification(
      title,
      message,
      targets,
      upperCategory,
      adminId,
      actionUrl,
      {
        targetRoles: roles,
        isGlobal: requestedGlobal,
        idempotencyKey,
        sendPush: sendPush !== false,
        preferenceCategory: effectivePrefCategory,
        pushPreview: pushPreview || undefined,
        isMandatoryServiceAlert: PRIVILEGED_CATEGORIES.has(upperCategory),
      }
    );

    await logAudit({
      adminId,
      action: 'SEND_ADMIN_NOTIFICATION',
      resource: 'Notification',
      resourceId: notification?.id || null,
      newValue: {
        title,
        category: upperCategory,
        isGlobal: requestedGlobal,
        targetCount: targets.length,
        targetRoles: roles,
        actionUrl,
      },
      ipAddress: req.ip,
    });

    return res.status(201).json({
      message: 'Notification dispatched safely',
      notification,
    });
  } catch (error) {
    console.error('Failed pushing manual notification', error);
    return res.status(500).json({ error: 'Failed dispatching notification' });
  }
};

exports.updateNotification = async (req, res) => {
  try {
    const { id } = req.params;
    const existing = await notificationService.getNotificationById(id);
    if (!existing) {
      return res.status(404).json({ error: 'Notification not found' });
    }

    const updated = await notificationService.updateNotification(id, req.body || {});
    await logAudit({
      adminId: req.user.id,
      action: 'UPDATE_ADMIN_NOTIFICATION',
      resource: 'Notification',
      resourceId: id,
      oldValue: { title: existing.title, category: existing.category, actionUrl: existing.actionUrl },
      newValue: { title: updated.title, category: updated.category, actionUrl: updated.actionUrl },
      ipAddress: req.ip,
    });

    return res.json({ message: 'Notification updated', notification: updated });
  } catch (error) {
    console.error('Failed updating notification:', error);
    return res.status(500).json({ error: 'Failed updating notification' });
  }
};

exports.cancelNotification = async (req, res) => {
  try {
    const { id } = req.params;
    const existing = await notificationService.getNotificationById(id);
    if (!existing) {
      return res.status(404).json({ error: 'Notification not found' });
    }

    const cancelled = await notificationService.cancelNotification(id, req.user.id);
    await logAudit({
      adminId: req.user.id,
      action: 'CANCEL_ADMIN_NOTIFICATION',
      resource: 'Notification',
      resourceId: id,
      oldValue: { status: existing.status },
      newValue: { status: cancelled.status, cancelledAt: cancelled.cancelledAt },
      ipAddress: req.ip,
    });

    return res.json({ message: 'Notification cancelled', notification: cancelled });
  } catch (error) {
    console.error('Failed cancelling notification:', error);
    return res.status(500).json({ error: 'Failed cancelling notification' });
  }
};

exports.retryNotification = async (req, res) => {
  try {
    const { id } = req.params;
    const result = await notificationService.retryNotification(id, req.user.id);
    await logAudit({
      adminId: req.user.id,
      action: 'RETRY_ADMIN_NOTIFICATION',
      resource: 'Notification',
      resourceId: id,
      newValue: result,
      ipAddress: req.ip,
    });

    return res.json({ message: 'Notification delivery retry complete', result });
  } catch (error) {
    console.error('Failed retrying notification:', error);
    return res.status(error.statusCode || 500).json({
      error: error.statusCode ? error.message : 'Failed retrying notification',
    });
  }
};

exports.deleteNotification = async (req, res) => {
  try {
    const { id } = req.params;
    const existing = await notificationService.getNotificationById(id);
    if (!existing) {
      return res.status(404).json({ error: 'Notification not found' });
    }

    await notificationService.deleteNotificationDefinition(id);
    await logAudit({
      adminId: req.user.id,
      action: 'DELETE_ADMIN_NOTIFICATION',
      resource: 'Notification',
      resourceId: id,
      oldValue: { title: existing.title, type: existing.type, category: existing.category },
      ipAddress: req.ip,
    });

    return res.json({ message: 'Notification deleted' });
  } catch (error) {
    console.error('Failed deleting notification:', error);
    return res.status(500).json({ error: 'Failed deleting notification' });
  }
};
