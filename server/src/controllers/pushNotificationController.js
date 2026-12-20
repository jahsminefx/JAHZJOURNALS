const pushService = require('../services/pushNotificationService');
const reminderScheduler = require('../services/reminderSchedulerService');
const auditService = require('../services/auditService');

exports.getPublicKey = (req, res) => {
  const publicKey = pushService.getVapidPublicKey();
  if (!publicKey) {
    return res.status(503).json({
      message: 'Web push notifications are not configured on this server.',
    });
  }
  return res.json({ publicKey });
};

exports.getStatus = async (req, res) => {
  try {
    const subscriptions = await pushService.listUserPushSubscriptions(req.user.id);
    const publicKey = pushService.getVapidPublicKey();

    return res.json({
      subscribed: subscriptions.length > 0,
      count: subscriptions.length,
      vapidConfigured: Boolean(publicKey),
      subscriptions: subscriptions.map((s) => {
        let host = 'Registered browser';
        try {
          host = new URL(s.endpoint).hostname;
        } catch {
          // ignore
        }
        return {
          id: s.id,
          deviceLabel: s.deviceLabel || pushService.deriveDeviceLabel(s.userAgent),
          endpointHost: host,
          userAgent: s.userAgent,
          lastSuccessAt: s.lastSuccessAt,
          lastFailureAt: s.lastFailureAt,
          failureCount: s.failureCount || 0,
          createdAt: s.createdAt,
          updatedAt: s.updatedAt,
        };
      }),
    });
  } catch (err) {
    console.error('Error getting push status:', err);
    return res.status(500).json({ message: 'Failed to retrieve push notification status' });
  }
};

exports.listSubscriptions = exports.getStatus;

exports.subscribe = async (req, res) => {
  try {
    const body = req.body || {};
    const subscription = body.subscription && body.subscription.endpoint ? body.subscription : body;
    const deviceLabel = body.deviceLabel || null;
    if (!subscription || !subscription.endpoint) {
      return res.status(400).json({ message: 'Subscription object is required' });
    }

    const userAgent = req.headers['user-agent'] || '';
    const record = await pushService.subscribeUser(
      req.user.id,
      subscription,
      userAgent,
      deviceLabel
    );

    return res.status(201).json({
      success: true,
      message: 'Device subscribed to push notifications successfully',
      subscription: {
        id: record.id,
        deviceLabel: record.deviceLabel,
        createdAt: record.createdAt,
        updatedAt: record.updatedAt,
      },
    });
  } catch (err) {
    console.error('Error in subscribe controller:', err);
    if (Number.isInteger(err?.statusCode) && err.statusCode >= 400 && err.statusCode < 500) {
      return res.status(err.statusCode).json({ message: err.message });
    }
    return res.status(500).json({ message: 'Failed to save push subscription' });
  }
};

exports.unsubscribe = async (req, res) => {
  try {
    const { endpoint, subscriptionId, id, userId: bodyUserId } = req.body || {};

    // Reject explicit cross-user spoofing attempts while scoping strictly to req.user.id
    if (bodyUserId && String(bodyUserId) !== String(req.user.id)) {
      return res.status(403).json({
        message: 'Forbidden: you cannot unsubscribe another user push subscription.',
      });
    }

    const targetId = subscriptionId || id || null;
    if (!endpoint && !targetId) {
      return res.status(400).json({ message: 'Subscription endpoint or subscriptionId is required' });
    }

    let result;
    if (targetId && !endpoint) {
      result = await pushService.unsubscribeById(targetId, req.user.id);
    } else if (targetId && endpoint) {
      // Must satisfy both id and endpoint owned by req.user.id
      const prisma = require('../config/prisma');
      result = await prisma.pushSubscription.deleteMany({
        where: {
          id: String(targetId),
          endpoint: String(endpoint),
          userId: req.user.id,
        },
      });
    } else {
      result = await pushService.unsubscribeUser(endpoint, req.user.id);
    }

    if (!result || result.count === 0) {
      return res.status(404).json({
        message: 'Push subscription not found on your account.',
      });
    }

    return res.json({
      success: true,
      removed: result.count,
      message: 'Unsubscribed from push notifications successfully',
    });
  } catch (err) {
    console.error('Error in unsubscribe controller:', err);
    return res.status(err.statusCode || 500).json({
      message: err.statusCode ? err.message : 'Failed to remove push subscription',
    });
  }
};

exports.deleteSubscriptionById = async (req, res) => {
  try {
    const { id } = req.params;
    if (!id) {
      return res.status(400).json({ message: 'Subscription ID is required' });
    }

    const result = await pushService.unsubscribeById(id, req.user.id);
    if (!result || result.count === 0) {
      return res.status(404).json({
        message: 'Push subscription not found on your account.',
      });
    }

    return res.json({
      success: true,
      removed: result.count,
      message: 'Device push subscription removed.',
    });
  } catch (err) {
    console.error('Error deleting subscription by id:', err);
    return res.status(err.statusCode || 500).json({
      message: err.statusCode ? err.message : 'Failed to remove push subscription',
    });
  }
};

exports.sendTest = async (req, res) => {
  try {
    const result = await pushService.sendPushToUser(req.user.id, {
      title: 'JAHZJOURNALS Push Test',
      body: 'Desktop and mobile push notifications are active on this device.',
      url: '/settings?tab=notifications',
      tag: 'jahzjournal-test-notification',
      category: 'TEST',
    });

    if (result.count === 0) {
      return res.status(400).json({
        message:
          'No active push subscriptions found for your account. Please enable notifications in this browser first.',
      });
    }

    if (result.sent === 0) {
      return res.status(502).json({
        message:
          'Push delivery did not succeed for your registered device(s). Try re-enabling browser notifications.',
      });
    }

    return res.json({
      success: true,
      dryRun: Boolean(result.dryRun),
      message: `Test push sent to ${result.sent} of ${result.count} registered device(s).`,
    });
  } catch (err) {
    console.error('Error in sendTest push controller:', err);
    return res.status(500).json({ message: 'Failed to dispatch test push notification' });
  }
};

exports.triggerDailyReminders = async (req, res) => {
  try {
    if (!req.user || req.user.role !== 'SUPER_ADMIN') {
      return res.status(403).json({
        message: 'Access denied: Super Admin privileges required to trigger global daily reminders.',
      });
    }

    const stats = await reminderScheduler.triggerDailyRemindersNow({
      force: Boolean(req.body?.force),
      triggeredBy: req.user.id,
    });

    await auditService.logAudit({
      adminId: req.user.id,
      action: 'TRIGGER_DAILY_REMINDERS',
      resource: 'NOTIFICATION',
      newValue: stats,
      ipAddress: req.ip,
    });

    return res.json({
      success: true,
      message: 'Daily check-in notifications processed safely.',
      stats,
    });
  } catch (err) {
    console.error('Error triggering daily reminders manually:', err);
    return res.status(500).json({ message: 'Failed to dispatch daily reminders' });
  }
};
