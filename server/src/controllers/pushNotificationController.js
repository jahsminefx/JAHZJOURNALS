const pushNotificationService = require('../services/pushNotificationService');
const reminderSchedulerService = require('../services/reminderSchedulerService');
const { logAudit } = require('../services/auditService');
const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

exports.getPublicKey = async (req, res) => {
    try {
        const publicKey = pushNotificationService.getVapidPublicKey();
        if (!publicKey) {
            return res.status(500).json({ error: 'Push notification VAPID keys not configured.' });
        }
        res.json({ publicKey });
    } catch (err) {
        console.error('Push public key error:', err);
        res.status(500).json({ error: 'Failed to retrieve public key', message: 'Failed to retrieve push configuration.' });
    }
};

exports.getStatus = async (req, res) => {
    try {
        const userId = req.user.id;
        const subscriptions = await prisma.pushSubscription.findMany({
            where: { userId },
            select: {
                id: true,
                userAgent: true,
                createdAt: true,
                updatedAt: true,
            }
        });

        res.json({
            subscribed: subscriptions.length > 0,
            deviceCount: subscriptions.length,
            devices: subscriptions
        });
    } catch (err) {
        console.error('Push status error:', err);
        res.status(500).json({ error: 'Server Error', message: 'Failed to check push notification status.' });
    }
};

exports.subscribe = async (req, res) => {
    try {
        const userId = req.user.id;
        const subscriptionData = req.body;
        const userAgent = req.headers['user-agent'] || '';

        if (!subscriptionData || !subscriptionData.endpoint || !subscriptionData.keys) {
            return res.status(400).json({ error: 'Bad Request', message: 'Invalid push subscription payload.' });
        }

        const record = await pushNotificationService.subscribeUser(userId, subscriptionData, userAgent);
        res.status(201).json({ message: 'Push notification subscription active.', subscription: record });
    } catch (err) {
        console.error('Push subscribe error:', err);
        res.status(err.statusCode || 500).json({
          error: err.statusCode === 403 ? 'Forbidden' : 'Server Error',
          message: err.statusCode ? err.message : 'Failed to save push subscription.',
        });
    }
};

exports.unsubscribe = async (req, res) => {
    try {
        const { endpoint } = req.body;
        if (!endpoint) {
            return res.status(400).json({ error: 'Bad Request', message: 'Endpoint is required.' });
        }

        const result = await pushNotificationService.unsubscribeUser(endpoint, req.user.id);
        if (result?.count === 0) {
            return res.status(404).json({ error: 'Not Found', message: 'Push subscription not found for your account.' });
        }
        res.json({ message: 'Push subscription removed successfully.' });
    } catch (err) {
        console.error('Push unsubscribe error:', err);
        res.status(500).json({ error: 'Server Error', message: 'Failed to remove push subscription.' });
    }
};

exports.sendTest = async (req, res) => {
    try {
        const userId = req.user.id;
        const result = await pushNotificationService.sendPushToUser(userId, {
            title: '🎉 Desktop & Mobile Push Active!',
            message: 'Your device is configured to receive instant trade alerts, MT sync updates, and daily trading discipline check-ins.',
            url: '/dashboard',
            category: 'TEST',
            timestamp: new Date().toISOString()
        });

        // Record in-app notification + recipient row using valid schema models
        try {
            const notif = await prisma.notification.create({
                data: {
                    type: 'SYSTEM_ALERT',
                    category: 'SYSTEM',
                    title: '🎉 Desktop & Mobile Push Active!',
                    message: 'Your device is successfully linked to receive instant push alerts.',
                    actionUrl: '/settings',
                    isGlobal: false,
                    targetUsers: [userId],
                }
            });
            await prisma.notificationRecipient.create({
                data: {
                    notificationId: notif.id,
                    userId,
                    status: 'UNREAD',
                }
            });
        } catch (dbErr) {
            console.error('Failed to log test notification to DB:', dbErr);
        }

        if (result.count === 0) {
            return res.status(400).json({
                error: 'No Active Subscription',
                message: 'No active push subscriptions found for your account in the database. Please click "Enable Push Notifications" on this device first.'
            });
        }

        if (result.sent === 0) {
            return res.status(502).json({
                error: 'Delivery Failed',
                message: `Failed to deliver push to your device (${result.error || 'Push gateway rejected subscription'}). Stale keys were cleared; please click "Send Test Notification" again to verify.`
            });
        }

        res.json({ message: 'Test notification sent to your device and logged in-app!', result });
    } catch (err) {
        console.error('Push test send error:', err);
        res.status(500).json({ error: 'Server Error', message: 'Failed to send test push notification.' });
    }
};

exports.triggerDailyReminders = async (req, res) => {
    try {
        const { title, message } = req.body;
        const result = await reminderSchedulerService.triggerDailyRemindersNow(title, message);
        await logAudit({
            adminId: req.user.id,
            action: 'TRIGGER_DAILY_PUSH_REMINDERS',
            resource: 'PushNotification',
            resourceId: null,
            oldValue: null,
            newValue: {
                title: title || null,
                sentCount: result?.sent ?? result?.count ?? 0,
            },
            ipAddress: req.ip,
        });
        res.json({ message: 'Daily trading reminders dispatched successfully.', result });
    } catch (err) {
        console.error('Push trigger daily reminders error:', err);
        res.status(500).json({ error: 'Server Error', message: 'Failed to dispatch daily trading reminders.' });
    }
};
