const cron = require('node-cron');
const prisma = require('../config/prisma');
const { sendSubscriptionExpiryEmail } = require('./emailService');

/**
 * Sweeps and force-downgrades users whose promotional subscriptions or promotions have expired.
 * Can be called programmatically on startup, via cron, or via Super Admin API action.
 * @param {Object} [options]
 * @param {string[]|null} [options.userIds] - Optional userId allowlist (used by isolated tests)
 */
const sweepAndDowngradeExpiredPromotions = async (options = {}) => {
  const userIds = Array.isArray(options?.userIds) && options.userIds.length > 0 ? options.userIds : null;
  const now = new Date();
  console.log(`[SUBSCRIPTION-SWEEPER] Starting expired promotion & subscription check at ${now.toISOString()}...`);

  let expiredSubsCount = 0;
  let downgradedUsersCount = 0;
  const processedUsers = new Set();
  const summaryDetails = [];

  try {
    const STAFF_ROLES = new Set(['SUPER_ADMIN', 'ADMIN', 'SUPPORT', 'MODERATOR']);

    // 1. Find all ACTIVE subscriptions with source 'PROMOTION' or 'PAYMENT'
    // that have expired either by explicit expiresAt OR because the linked promotion has ended/deactivated
    const candidateSubs = await prisma.subscription.findMany({
      where: {
        status: 'ACTIVE',
        source: { in: ['PROMOTION', 'PAYMENT'] },
        ...(userIds ? { userId: { in: userIds } } : {})
      },
      include: {
        user: true,
        promotion: true
      }
    });

    for (const sub of candidateSubs) {
      let isExpired = false;

      // 12-Hour Grace Period for Mentor Free Trials only
      const isMentorTrial = sub.plan === 'MENTOR' && sub.source === 'PROMOTION';
      const GRACE_PERIOD_MS = isMentorTrial ? (12 * 60 * 60 * 1000) : 0;

      // Check explicit expiresAt (with 12-hour grace buffer for mentor trials)
      if (sub.expiresAt) {
        const cutoffTime = new Date(new Date(sub.expiresAt).getTime() + GRACE_PERIOD_MS);
        if (now > cutoffTime) {
          isExpired = true;
        }
      }
      // Check linked promotion endsAt
      else if (sub.source === 'PROMOTION' && sub.promotion && sub.promotion.endsAt && new Date(sub.promotion.endsAt) <= now) {
        isExpired = true;
      }
      // Check linked promotion active status
      else if (sub.source === 'PROMOTION' && sub.promotion && sub.promotion.isActive === false) {
        isExpired = true;
      }

      if (isExpired) {
        // Check if the user has any other active non-promotional (PAYMENT or ADMIN) subscription that hasn't expired
        const activeNonPromotionalSub = await prisma.subscription.findFirst({
          where: {
            userId: sub.userId,
            id: { not: sub.id },
            status: 'ACTIVE',
            source: { in: ['PAYMENT', 'ADMIN'] },
            OR: [
              { expiresAt: null },
              { expiresAt: { gt: now } }
            ]
          }
        });

        await prisma.$transaction(async (tx) => {
          // Mark this subscription as EXPIRED
          await tx.subscription.update({
            where: { id: sub.id },
            data: { status: 'EXPIRED' }
          });

          // If user does not have another active non-expired subscription, downgrade them to FREE
          if (!activeNonPromotionalSub) {
            await tx.subscriptionHistory.create({
              data: {
                userId: sub.userId,
                previousPlan: sub.plan,
                newPlan: 'FREE',
                source: sub.source,
                reason: 'PROMOTION_EXPIRED',
                notes: sub.source === 'PAYMENT' ? 'Billing cycle expired without renewal' : null,
                promotionId: sub.promotionId,
                changedBy: 'SYSTEM'
              }
            });

            const existingRole = sub.user?.role || 'TRADER';
            const revertRole = STAFF_ROLES.has(existingRole)
              ? existingRole
              : (existingRole === 'MENTOR' ? 'TRADER' : existingRole);

            await tx.user.update({
              where: { id: sub.userId },
              data: {
                subscriptionPlan: 'FREE',
                subscriptionStatus: 'EXPIRED',
                role: revertRole,
              }
            });

            // If promotion specifies badge revocation on expiry
            if (sub.promotion?.revokeBadgeOnExpiry && sub.promotion?.badgeId) {
              await tx.userBadge.deleteMany({
                where: {
                  userId: sub.userId,
                  badgeId: sub.promotion.badgeId
                }
              }).catch(() => {});
            }

            downgradedUsersCount++;
            processedUsers.add(sub.userId);
            summaryDetails.push({
              userId: sub.userId,
              userEmail: sub.user?.email,
              previousPlan: sub.plan,
              promotionName: sub.promotion?.name || (sub.source === 'PAYMENT' ? 'Paid Subscription' : 'Promotional Upgrade')
            });
          }
        });

        expiredSubsCount++;

        // Send friendly notification email and immediately pause MT4/MT5 Cloud Sync on downgrade
        if (sub.user && !activeNonPromotionalSub) {
          const { pauseCloudSyncForUser } = require('../controllers/mtCloudSyncController');
          pauseCloudSyncForUser(sub.userId).catch((err) => {
            console.warn(`[SUBSCRIPTION-SWEEPER] Failed to pause cloud sync for ${sub.user.email}:`, err?.message || err);
          });
          sendSubscriptionExpiryEmail(sub.user, sub.plan).catch((err) => {
            console.warn(`[SUBSCRIPTION-SWEEPER] Failed to send expiry email to ${sub.user.email}:`, err?.message || err);
          });
        }
      }
    }

    // 2. Normalize orphaned active plan states safely (never convert cancelled/expired users into permanent ADMIN grants)
    const upgradedUsers = await prisma.user.findMany({
      where: {
        subscriptionStatus: 'ACTIVE',
        subscriptionPlan: { in: ['STARTER', 'PRO', 'SYNC_PLUS', 'PRO_SYNC', 'ELITE', 'MENTOR'] },
        role: { notIn: ['SUPER_ADMIN', 'ADMIN', 'SUPPORT', 'MODERATOR'] },
        ...(userIds ? { id: { in: userIds } } : {})
      },
      include: {
        subscriptions: {
          where: { status: 'ACTIVE' },
          include: { promotion: true }
        }
      }
    });

    for (const u of upgradedUsers) {
      if (processedUsers.has(u.id)) continue;

      const hasValidActiveSub = u.subscriptions.some((s) => {
        if (s.source === 'PAYMENT' || s.source === 'ADMIN') {
          return !s.expiresAt || new Date(s.expiresAt) > now;
        }
        if (s.source === 'PROMOTION') {
          const promoExpired = s.promotion && ((s.promotion.endsAt && new Date(s.promotion.endsAt) <= now) || s.promotion.isActive === false);
          const isMentorTrial = s.plan === 'MENTOR';
          const GRACE_PERIOD_MS = isMentorTrial ? (12 * 60 * 60 * 1000) : 0;
          const subExpired = s.expiresAt && (now.getTime() > (new Date(s.expiresAt).getTime() + GRACE_PERIOD_MS));
          return !promoExpired && !subExpired;
        }
        return false;
      });

      if (!hasValidActiveSub) {
        const priorInactiveSub = await prisma.subscription.findFirst({
          where: { userId: u.id, status: { in: ['CANCELLED', 'EXPIRED', 'INACTIVE'] } },
          select: { id: true }
        });

        // Never resurrect cancelled/expired users via permanent ADMIN backfill; normalize to FREE/EXPIRED
        if (priorInactiveSub) {
          await prisma.user.update({
            where: { id: u.id },
            data: {
              subscriptionPlan: 'FREE',
              subscriptionStatus: 'EXPIRED',
              role: u.role === 'MENTOR' ? 'TRADER' : u.role,
            }
          });
          downgradedUsersCount++;
        } else if (u.subscriptions.length === 0) {
          await prisma.subscription.create({
            data: {
              userId: u.id,
              plan: u.subscriptionPlan,
              status: 'ACTIVE',
              source: 'ADMIN'
            }
          });
        }
      }
    }

    console.log(`[SUBSCRIPTION-SWEEPER] Completed sweep. Expired ${expiredSubsCount} subscription(s), downgraded ${downgradedUsersCount} trader(s) back to FREE.`);
    return {
      success: true,
      expiredSubscriptionsCount: expiredSubsCount,
      downgradedUsersCount: downgradedUsersCount,
      details: summaryDetails,
      timestamp: new Date().toISOString()
    };
  } catch (error) {
    console.error('[SUBSCRIPTION-SWEEPER] Error during subscription expiry sweep:', error);
    return {
      success: false,
      error: error.message,
      expiredSubscriptionsCount: expiredSubsCount,
      downgradedUsersCount: downgradedUsersCount
    };
  }
};

/**
 * Sweeps active auto-renewing subscriptions expiring within 3 days and triggers idempotent renewal reminders.
 */
const sweepUpcomingSubscriptionRenewals = async (options = {}) => {
  const now = options.now instanceof Date ? options.now : new Date();
  const windowEnd = new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000);
  let remindedCount = 0;

  try {
    const renewingSubs = await prisma.subscription.findMany({
      where: {
        status: 'ACTIVE',
        autoRenew: true,
        source: 'PAYMENT',
        expiresAt: { gt: now, lte: windowEnd },
      },
      select: {
        id: true,
        userId: true,
        plan: true,
        expiresAt: true,
      },
    });

    const { notifySubscriptionRenewalReminder } = require('./securityBillingNotificationService');
    for (const sub of renewingSubs) {
      const res = await notifySubscriptionRenewalReminder({
        userId: sub.userId,
        subscriptionId: sub.id,
        renewalDate: sub.expiresAt,
        planName: sub.plan,
      });
      if (res && !res.skipped && !res.deduplicated) {
        remindedCount++;
      }
    }
  } catch (err) {
    console.warn('[SUBSCRIPTION-CRON] Renewal reminder sweep warning:', err?.message || err);
  }

  return { remindedCount };
};

/**
 * Starts automated cron job for subscription & promotion expiration checks.
 * Runs every 10 minutes to catch promotions the moment they expire.
 */
const startSubscriptionCron = () => {
  // Initial sweep upon server boot
  sweepAndDowngradeExpiredPromotions().catch((err) => {
    console.warn('[SUBSCRIPTION-CRON] Initial boot sweep warning:', err?.message || err);
  });

  // Schedule to run every 10 minutes: '*/10 * * * *'
  cron.schedule('*/10 * * * *', async () => {
    try {
      await sweepAndDowngradeExpiredPromotions();
    } catch (e) {
      console.error('[SUBSCRIPTION-CRON] Error in recurring subscription sweep:', e);
    }
  });

  // Daily upcoming renewal reminder check at 09:00 UTC
  cron.schedule('0 9 * * *', async () => {
    try {
      await sweepUpcomingSubscriptionRenewals();
    } catch (e) {
      console.error('[SUBSCRIPTION-CRON] Error in upcoming renewal reminder sweep:', e);
    }
  });

  console.log('[SUBSCRIPTION-CRON] Recurring promotion expiry sweeper initialized (every 10m).');
};

module.exports = {
  startSubscriptionCron,
  sweepAndDowngradeExpiredPromotions,
  sweepUpcomingSubscriptionRenewals,
};
