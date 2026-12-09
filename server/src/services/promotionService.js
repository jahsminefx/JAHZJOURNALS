const prisma = require('../config/prisma');
const { sendPromotionNotificationEmail } = require('./emailService');
const { dispatchToUser } = require('./notificationOrchestratorService');
const { NOTIFICATION_CATEGORIES } = require('./notificationPreferenceService');

/**
 * Service helper to dispatch strictly opt-in notifications for live promotions.
 */
const dispatchPromotionNotifications = async (promotion, options = {}) => {
  const { notifyInApp = true, notifyEmail = false } = options;

  if (!notifyInApp && !notifyEmail) return { totalNotified: 0 };
  if (!promotion || !promotion.isActive) return { totalNotified: 0 };

  try {
    const targetWhere = {
      isDisabled: false,
      notificationPreference: {
        is: { marketingUpdatesEnabled: true },
      },
    };
    if (promotion.planGranted === 'PRO' || promotion.planGranted === 'STARTER') {
      targetWhere.subscriptionPlan = 'FREE';
    }

    const eligibleUsers = await prisma.user.findMany({
      where: targetWhere,
      select: { id: true, email: true, name: true },
    });

    if (eligibleUsers.length === 0) return { totalNotified: 0 };

    const channels = [];
    if (notifyInApp) {
      channels.push('IN_APP', 'PUSH');
    }
    if (notifyEmail) {
      channels.push('EMAIL');
    }

    let totalNotified = 0;
    for (const user of eligibleUsers) {
      try {
        const res = await dispatchToUser({
          userId: user.id,
          type: 'PROMOTION',
          preferenceCategory: NOTIFICATION_CATEGORIES.MARKETING_UPDATES,
          category: 'INFO',
          title: promotion.name,
          message:
            promotion.description ||
            `Special promotion live! Use code ${promotion.slug.toUpperCase()} for ${promotion.planGranted} access.`,
          pushTitle: 'New Promotion Available',
          pushPreview: 'A new JAHZJOURNALS promotion is live on your account.',
          actionUrl: `/promotions/${promotion.id}`,
          channels,
          idempotencyKey: `promo_${promotion.id}_${user.id}`,
          senderId: 'SYSTEM',
          emailHandler: notifyEmail
            ? (target) => sendPromotionNotificationEmail(target, promotion)
            : null,
        });
        if (!res.skipped) totalNotified++;
      } catch (err) {
        console.error(`[Promotion Notification Error] Failed user ${user.id}:`, err.message);
      }
    }

    return { totalNotified };
  } catch (error) {
    console.error('[Promotion Notification Service Error]:', error);
    return { totalNotified: 0 };
  }
};

module.exports = {
  dispatchPromotionNotifications,
};
