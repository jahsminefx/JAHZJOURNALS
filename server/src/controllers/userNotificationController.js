const prisma = require('../config/prisma');
const {
  getOrCreateNotificationPreference,
  updateNotificationPreference,
} = require('../services/notificationPreferenceService');

const buildActiveNotificationFilter = (now = new Date()) => ({
  status: 'SENT',
  OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
});

/**
 * Backfills eligible shared/global/role/target notifications into NotificationRecipient
 * using skipDuplicates so DISMISSED / ARCHIVED / READ rows are never modified or deleted.
 */
const syncEligibleBroadcastRecipients = async (userId, userRole, now = new Date()) => {
  const pref = await getOrCreateNotificationPreference(userId);
  const orConditions = [{ isGlobal: true }, { targetUsers: { has: userId } }];
  if (userRole) {
    orConditions.push({ targetRoles: { has: userRole } });
  }

  const eligibleNotifications = await prisma.notification.findMany({
    where: {
      status: 'SENT',
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      AND: [{ OR: orConditions }],
    },
    select: {
      id: true,
      type: true,
      metadata: true,
    },
    orderBy: { createdAt: 'desc' },
    take: 100,
  });

  if (eligibleNotifications.length === 0) return;

  const filteredIds = eligibleNotifications
    .filter((n) => {
      const prefCat = n.metadata?.preferenceCategory;
      const upperType = String(n.type || '').toUpperCase();
      const isMandatory = upperType === 'SYSTEM_ALERT' || upperType === 'SERVICE_STATUS';
      if (isMandatory) return true;

      const isMarketing =
        prefCat === 'marketing_updates' ||
        upperType === 'PROMOTION' ||
        upperType === 'BLOG_POST' ||
        upperType === 'PRODUCT_UPDATE' ||
        upperType === 'NEWSLETTER';
      if (isMarketing && !pref.marketingUpdatesEnabled) {
        return false;
      }
      if (prefCat && pref.categoryPreferences?.[prefCat]?.inApp === false) {
        return false;
      }
      return true;
    })
    .map((n) => n.id);

  if (filteredIds.length === 0) return;

  await prisma.notificationRecipient.createMany({
    data: filteredIds.map((notificationId) => ({
      notificationId,
      userId,
      status: 'UNREAD',
      deliveryState: 'DELIVERED',
      deliveredChannels: ['IN_APP'],
    })),
    skipDuplicates: true,
  });
};

const resolveRecipientForUser = async (userId, idOrNotificationId) => {
  let rec = await prisma.notificationRecipient.findFirst({
    where: { id: idOrNotificationId, userId },
    include: { notification: true },
  });
  if (rec) return rec;

  rec = await prisma.notificationRecipient.findUnique({
    where: {
      notificationId_userId: {
        notificationId: idOrNotificationId,
        userId,
      },
    },
    include: { notification: true },
  });
  return rec;
};

const computeUnreadCount = async (userId, now = new Date()) =>
  prisma.notificationRecipient.count({
    where: {
      userId,
      status: 'UNREAD',
      notification: buildActiveNotificationFilter(now),
    },
  });

// Fetch paginated notifications for current authenticated user
exports.getUserNotifications = async (req, res) => {
  try {
    const userId = req.user.id;
    const userRole = req.user.role;
    const now = new Date();

    await syncEligibleBroadcastRecipients(userId, userRole, now);

    const page = Math.max(1, parseInt(req.query?.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query?.limit, 10) || 25));
    const statusParam = String(req.query?.status || 'ACTIVE').toUpperCase();
    const categoryParam = req.query?.category ? String(req.query.category).trim() : null;
    const prefCategoryParam = req.query?.preferenceCategory
      ? String(req.query.preferenceCategory).trim()
      : null;
    const searchParam = req.query?.search ? String(req.query.search).trim() : null;

    let statusFilter;
    if (statusParam === 'UNREAD') {
      statusFilter = 'UNREAD';
    } else if (statusParam === 'READ') {
      statusFilter = 'READ';
    } else if (statusParam === 'ARCHIVED') {
      statusFilter = 'ARCHIVED';
    } else if (statusParam === 'ANY') {
      statusFilter = { in: ['UNREAD', 'READ', 'ARCHIVED'] };
    } else {
      // 'ALL' / 'ACTIVE': inbox view excludes DISMISSED and ARCHIVED
      statusFilter = { in: ['UNREAD', 'READ'] };
    }

    const notificationWhere = {
      ...buildActiveNotificationFilter(now),
      ...(categoryParam && categoryParam !== 'ALL' ? { category: categoryParam } : {}),
      ...(prefCategoryParam && prefCategoryParam !== 'ALL'
        ? { metadata: { path: ['preferenceCategory'], equals: prefCategoryParam } }
        : {}),
      ...(searchParam
        ? {
            OR: [
              { title: { contains: searchParam, mode: 'insensitive' } },
              { message: { contains: searchParam, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const recipientWhere = {
      userId,
      status: statusFilter,
      notification: notificationWhere,
    };

    const [total, recipients, unreadCount] = await Promise.all([
      prisma.notificationRecipient.count({ where: recipientWhere }),
      prisma.notificationRecipient.findMany({
        where: recipientWhere,
        include: { notification: true },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      computeUnreadCount(userId, now),
    ]);

    const totalPages = Math.max(1, Math.ceil(total / limit));

    return res.json({
      notifications: recipients,
      unreadCount,
      total,
      page,
      limit,
      totalPages,
      hasMore: page < totalPages,
    });
  } catch (err) {
    console.error('getUserNotifications error:', err);
    return res.status(500).json({ message: 'Failed to retrieve notifications' });
  }
};

exports.getUnreadCount = async (req, res) => {
  try {
    const userId = req.user.id;
    const now = new Date();
    await syncEligibleBroadcastRecipients(userId, req.user.role, now);
    const unreadCount = await computeUnreadCount(userId, now);
    return res.json({ unreadCount });
  } catch (err) {
    console.error('getUnreadCount error:', err);
    return res.status(500).json({ message: 'Failed to retrieve unread notification count' });
  }
};

exports.markNotificationRead = async (req, res) => {
  try {
    const userId = req.user.id;
    const { id } = req.params;

    const existing = await resolveRecipientForUser(userId, id);
    let updated;

    if (existing) {
      updated = await prisma.notificationRecipient.update({
        where: { id: existing.id },
        data: {
          status: existing.status === 'ARCHIVED' ? 'ARCHIVED' : 'READ',
          readAt: existing.readAt || new Date(),
        },
        include: { notification: true },
      });
    } else {
      // Allow marking an eligible global/targeted notification read directly by notificationId
      const notif = await prisma.notification.findFirst({
        where: {
          id,
          status: 'SENT',
          OR: [
            { isGlobal: true },
            { targetUsers: { has: userId } },
            ...(req.user.role ? [{ targetRoles: { has: req.user.role } }] : []),
          ],
        },
      });
      if (!notif) {
        return res.status(404).json({ message: 'Notification not found' });
      }
      updated = await prisma.notificationRecipient.create({
        data: {
          notificationId: notif.id,
          userId,
          status: 'READ',
          readAt: new Date(),
        },
        include: { notification: true },
      });
    }

    const unreadCount = await computeUnreadCount(userId);
    return res.json({ notification: updated, unreadCount });
  } catch (err) {
    console.error('markNotificationRead error:', err);
    return res.status(500).json({ message: 'Failed to mark notification as read' });
  }
};

exports.markNotificationUnread = async (req, res) => {
  try {
    const userId = req.user.id;
    const { id } = req.params;
    const existing = await resolveRecipientForUser(userId, id);
    if (!existing) {
      return res.status(404).json({ message: 'Notification not found' });
    }

    const updated = await prisma.notificationRecipient.update({
      where: { id: existing.id },
      data: {
        status: 'UNREAD',
        readAt: null,
        archivedAt: null,
      },
      include: { notification: true },
    });

    const unreadCount = await computeUnreadCount(userId);
    return res.json({ notification: updated, unreadCount });
  } catch (err) {
    console.error('markNotificationUnread error:', err);
    return res.status(500).json({ message: 'Failed to mark notification as unread' });
  }
};

exports.markAllNotificationsRead = async (req, res) => {
  try {
    const userId = req.user.id;
    await syncEligibleBroadcastRecipients(userId, req.user.role);

    const result = await prisma.notificationRecipient.updateMany({
      where: { userId, status: 'UNREAD' },
      data: { status: 'READ', readAt: new Date() },
    });

    const unreadCount = await computeUnreadCount(userId);
    return res.json({
      message: 'All notifications marked as read',
      count: result.count,
      unreadCount,
    });
  } catch (err) {
    console.error('markAllNotificationsRead error:', err);
    return res.status(500).json({ message: 'Failed to mark all notifications as read' });
  }
};

exports.archiveNotification = async (req, res) => {
  try {
    const userId = req.user.id;
    const { id } = req.params;
    const existing = await resolveRecipientForUser(userId, id);
    if (!existing) {
      return res.status(404).json({ message: 'Notification not found' });
    }

    const updated = await prisma.notificationRecipient.update({
      where: { id: existing.id },
      data: {
        status: 'ARCHIVED',
        readAt: existing.readAt || new Date(),
        archivedAt: new Date(),
      },
      include: { notification: true },
    });

    const unreadCount = await computeUnreadCount(userId);
    return res.json({ notification: updated, unreadCount });
  } catch (err) {
    console.error('archiveNotification error:', err);
    return res.status(500).json({ message: 'Failed to archive notification' });
  }
};

exports.unarchiveNotification = async (req, res) => {
  try {
    const userId = req.user.id;
    const { id } = req.params;
    const existing = await resolveRecipientForUser(userId, id);
    if (!existing) {
      return res.status(404).json({ message: 'Notification not found' });
    }

    const updated = await prisma.notificationRecipient.update({
      where: { id: existing.id },
      data: {
        status: 'READ',
        archivedAt: null,
      },
      include: { notification: true },
    });

    const unreadCount = await computeUnreadCount(userId);
    return res.json({ notification: updated, unreadCount });
  } catch (err) {
    console.error('unarchiveNotification error:', err);
    return res.status(500).json({ message: 'Failed to unarchive notification' });
  }
};

/**
 * Dismisses a notification ONLY for the authenticated recipient.
 * Never deletes the shared/global Notification definition row.
 */
exports.deleteNotification = async (req, res) => {
  try {
    const userId = req.user.id;
    const { id } = req.params;
    const existing = await resolveRecipientForUser(userId, id);

    if (existing) {
      await prisma.notificationRecipient.update({
        where: { id: existing.id },
        data: {
          status: 'DISMISSED',
          dismissedAt: new Date(),
          readAt: existing.readAt || new Date(),
        },
      });
    } else {
      const notif = await prisma.notification.findFirst({
        where: {
          id,
          OR: [
            { isGlobal: true },
            { targetUsers: { has: userId } },
            ...(req.user.role ? [{ targetRoles: { has: req.user.role } }] : []),
          ],
        },
      });
      if (!notif) {
        return res.status(404).json({ message: 'Notification not found' });
      }
      await prisma.notificationRecipient.upsert({
        where: {
          notificationId_userId: { notificationId: notif.id, userId },
        },
        create: {
          notificationId: notif.id,
          userId,
          status: 'DISMISSED',
          dismissedAt: new Date(),
          readAt: new Date(),
        },
        update: {
          status: 'DISMISSED',
          dismissedAt: new Date(),
          readAt: new Date(),
        },
      });
    }

    const unreadCount = await computeUnreadCount(userId);
    return res.json({ message: 'Notification dismissed', unreadCount });
  } catch (err) {
    console.error('deleteNotification error:', err);
    return res.status(500).json({ message: 'Failed to dismiss notification' });
  }
};

exports.getNotificationPreferences = async (req, res) => {
  try {
    const preferences = await getOrCreateNotificationPreference(req.user.id);
    return res.json({ preferences });
  } catch (err) {
    console.error('getNotificationPreferences error:', err);
    return res.status(500).json({ message: 'Failed to retrieve notification preferences' });
  }
};

exports.updateNotificationPreferences = async (req, res) => {
  try {
    const preferences = await updateNotificationPreference(req.user.id, req.body || {});
    return res.json({
      message: 'Notification preferences updated',
      preferences,
    });
  } catch (err) {
    console.error('updateNotificationPreferences error:', err);
    return res.status(err.statusCode || 500).json({
      message: err.statusCode ? err.message : 'Failed to update notification preferences',
    });
  }
};
