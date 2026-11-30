const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();
const { logAudit } = require('../services/auditService');
const { syncPaystackTransactions, getPaystackSecret } = require('./subscriptionController');
const {
  STAFF_ROLES,
  canonicalizeSubscriptionPlan,
  extractMentorTierFromPlan,
} = require('../utils/planNormalization');

const VALID_SUBSCRIPTION_STATUSES = new Set(['ACTIVE', 'INACTIVE', 'EXPIRED', 'CANCELLED']);

const resolveMentorTierLimits = (rawTier) => {
  if (!rawTier) return null;
  const upper = String(rawTier).trim().toUpperCase();
  if (upper === 'MEGA_PRO_SYNC') {
    return { mentorTier: 'MEGA_PRO_SYNC', mentorMaxStudents: 1000, mentorMaxCohorts: 999 };
  }
  if (upper === 'MEGA' || upper === 'MEGA_ACADEMY') {
    return { mentorTier: 'MEGA', mentorMaxStudents: 1000, mentorMaxCohorts: 999 };
  }
  if (upper === 'GROWTH' || upper === 'GROWTH_COMMUNITY') {
    return { mentorTier: 'GROWTH', mentorMaxStudents: 200, mentorMaxCohorts: 5 };
  }
  return { mentorTier: 'PRIVATE_COHORT', mentorMaxStudents: 80, mentorMaxCohorts: 2 };
};

const getSubscriptions = async (req, res) => {
  try {
    const { search, page = 1, limit = 50, plan, status, source } = req.query;
    const skip = (page - 1) * limit;

    const where = {};
    const andConditions = [];
    if (plan) {
      if (plan === 'MENTOR_PRIVATE_COHORT') {
        where.plan = 'MENTOR';
        andConditions.push({ user: { OR: [{ mentorTier: 'PRIVATE_COHORT' }, { mentorTier: null }] } });
      } else if (plan === 'MENTOR_GROWTH') {
        where.plan = 'MENTOR';
        andConditions.push({ user: { mentorTier: { in: ['GROWTH', 'GROWTH_COMMUNITY'] } } });
      } else if (plan === 'MENTOR_MEGA') {
        where.plan = 'MENTOR';
        andConditions.push({ user: { mentorTier: { in: ['MEGA', 'MEGA_ACADEMY', 'MEGA_PRO_SYNC'] } } });
      } else {
        const canonicalFilterPlan = canonicalizeSubscriptionPlan(plan);
        if (canonicalFilterPlan) where.plan = canonicalFilterPlan;
      }
    }
    if (status) where.status = status;
    if (source) where.source = source;
    if (search) {
      andConditions.push({
        user: {
          OR: [
            { name: { contains: search, mode: 'insensitive' } },
            { email: { contains: search, mode: 'insensitive' } }
          ]
        }
      });
    }
    if (andConditions.length > 0) {
      where.AND = andConditions;
    }

    const [subscriptions, total] = await Promise.all([
      prisma.subscription.findMany({
        where,
        skip: parseInt(skip),
        take: parseInt(limit),
        include: {
          user: { select: { id: true, name: true, email: true, createdAt: true, role: true, subscriptionPlan: true, subscriptionStatus: true, mentorTier: true, mentorMaxStudents: true, mentorMaxCohorts: true } },
          promotion: { select: { name: true, badge: { select: { name: true } } } }
        },
        orderBy: { updatedAt: 'desc' }
      }),
      prisma.subscription.count({ where })
    ]);

    res.json({
      subscriptions,
      total,
      page: parseInt(page),
      totalPages: Math.ceil(total / limit)
    });
  } catch (error) {
    console.error('getSubscriptions error:', error);
    res.status(500).json({ message: 'Failed to fetch subscriptions' });
  }
};

const getSubscriptionMetrics = async (req, res) => {
  try {
    const totalSubs = await prisma.subscription.count();
    
    // Group active subscriptions by plan
    const activePlanGroups = await prisma.subscription.groupBy({
      by: ['plan'],
      where: { status: 'ACTIVE' },
      _count: { plan: true }
    });
    
    const statusGroups = await prisma.subscription.groupBy({
      by: ['status'],
      _count: { status: true }
    });
    
    const sourceGroups = await prisma.subscription.groupBy({
      by: ['source'],
      where: { status: 'ACTIVE' },
      _count: { source: true }
    });

    // Group users by subscriptionPlan
    const userPlanGroups = await prisma.user.groupBy({
      by: ['subscriptionPlan'],
      _count: { subscriptionPlan: true }
    });

    const [privateCohortCount, growthCommunityCount, megaAcademyCount] = await Promise.all([
      prisma.user.count({ where: { role: 'MENTOR', OR: [{ mentorTier: 'PRIVATE_COHORT' }, { mentorTier: null }] } }),
      prisma.user.count({ where: { role: 'MENTOR', mentorTier: { in: ['GROWTH', 'GROWTH_COMMUNITY'] } } }),
      prisma.user.count({ where: { role: 'MENTOR', mentorTier: { in: ['MEGA', 'MEGA_ACADEMY'] } } })
    ]);

    const userPlans = {
      FREE: 0,
      STARTER: 0,
      PRO: 0,
      STARTER_SYNC: 0,
      PRO_SYNC: 0,
      MENTOR: 0
    };
    userPlanGroups.forEach(g => {
      userPlans[g.subscriptionPlan] = g._count.subscriptionPlan;
    });

    const plans = {
      FREE: userPlans.FREE || 0,
      STARTER: userPlans.STARTER || 0,
      PRO: userPlans.PRO || 0,
      STARTER_SYNC: (userPlans.STARTER_SYNC || 0) + (userPlans.SYNC_PLUS || 0),
      PRO_SYNC: userPlans.PRO_SYNC || 0,
      MENTOR: userPlans.MENTOR || 0,
      ...activePlanGroups.reduce((acc, curr) => ({ ...acc, [curr.plan]: curr._count.plan }), {})
    };

    res.json({
      totalSubs,
      plans,
      userPlans,
      mentorTiers: {
        PRIVATE_COHORT: privateCohortCount,
        GROWTH: growthCommunityCount,
        MEGA: megaAcademyCount
      },
      statuses: statusGroups.reduce((acc, curr) => ({ ...acc, [curr.status]: curr._count.status }), {}),
      sources: sourceGroups.reduce((acc, curr) => ({ ...acc, [curr.source]: curr._count.source }), {}),
    });
  } catch (error) {
    console.error('getSubscriptionMetrics error:', error);
    res.status(500).json({ message: 'Failed to fetch subscription metrics' });
  }
};

const getSubscriptionDetails = async (req, res) => {
  try {
    const { id } = req.params;
    
    const subscription = await prisma.subscription.findUnique({
      where: { id },
      include: {
        user: { select: { id: true, name: true, email: true, role: true, createdAt: true, subscriptionPlan: true, subscriptionStatus: true, mentorTier: true, mentorMaxStudents: true, mentorMaxCohorts: true } },
        promotion: true
      }
    });

    if (!subscription) return res.status(404).json({ message: 'Subscription not found' });

    const [history, payments] = await Promise.all([
      prisma.subscriptionHistory.findMany({
        where: { userId: subscription.userId },
        include: { promotion: { select: { name: true } } },
        orderBy: { createdAt: 'desc' }
      }),
      prisma.payment.findMany({
        where: { userId: subscription.userId },
        orderBy: { createdAt: 'desc' }
      })
    ]);

    res.json({ subscription, history, payments });
  } catch (error) {
    res.status(500).json({ message: 'Failed to fetch subscription details' });
  }
};

const updateSubscription = async (req, res) => {
  try {
    const { id } = req.params;
    const { plan, status, source, expiresAt, autoRenew, paymentReference, promotionId, reason, mentorTier } = req.body;

    const currentSub = await prisma.subscription.findUnique({
      where: { id },
      include: {
        user: {
          select: { id: true, role: true, email: true, subscriptionPlan: true, subscriptionStatus: true }
        }
      }
    });
    if (!currentSub) return res.status(404).json({ message: 'Subscription not found' });

    if (STAFF_ROLES.has(currentSub.user?.role) && req.user.role !== 'SUPER_ADMIN') {
      return res.status(403).json({ message: 'Only Super Admins can modify privileged staff subscriptions.' });
    }

    let newPlan = currentSub.plan;
    let inferredTier = null;
    if (plan !== undefined && plan !== null) {
      const canonical = canonicalizeSubscriptionPlan(plan);
      if (!canonical) {
        return res.status(400).json({ message: 'Invalid subscription plan specified.' });
      }
      newPlan = canonical;
      inferredTier = extractMentorTierFromPlan(plan);
    }

    let newStatus = currentSub.status;
    if (status !== undefined && status !== null) {
      const mappedStatus = String(status).trim().toUpperCase() === 'SUSPENDED'
        ? 'INACTIVE'
        : String(status).trim().toUpperCase();
      if (!VALID_SUBSCRIPTION_STATUSES.has(mappedStatus)) {
        return res.status(400).json({ message: 'Invalid subscription status specified.' });
      }
      newStatus = mappedStatus;
    }

    const VALID_REASONS = ['PROMOTION_EXPIRED', 'ADMIN_GRANTED', 'PAYMENT_COMPLETED', 'PAYMENT_FAILED', 'PROMOTION_REDEEMED', 'REFERRAL_REWARD', 'INITIAL_SIGNUP'];
    const isEnumReason = reason && VALID_REASONS.includes(reason);
    const historyReason = isEnumReason ? reason : 'ADMIN_GRANTED';
    const historyNotes = typeof reason === 'string' && reason.trim() ? reason.trim() : null;

    const newSource = source || (currentSub.source === 'PROMOTION' && newPlan !== currentSub.plan ? 'ADMIN' : currentSub.source);
    const newPromotionId = promotionId !== undefined ? promotionId : (newSource !== 'PROMOTION' ? null : currentSub.promotionId);
    const resolvedExpiresAt = expiresAt !== undefined ? (expiresAt ? new Date(expiresAt) : null) : currentSub.expiresAt;

    const tierLimits = (newPlan === 'MENTOR' || mentorTier || inferredTier)
      ? resolveMentorTierLimits(mentorTier || inferredTier || 'PRIVATE_COHORT')
      : null;

    const shouldRevokeSessions = newStatus === 'CANCELLED' || newStatus === 'EXPIRED' || newStatus === 'INACTIVE';
    const userDataToUpdate = {
      subscriptionPlan: newPlan,
      subscriptionStatus: newStatus,
      ...(tierLimits || {}),
      ...(shouldRevokeSessions ? { tokenVersion: { increment: 1 } } : {}),
    };

    const { updatedSub, updatedUser } = await prisma.$transaction(async (tx) => {
      await tx.subscriptionHistory.create({
        data: {
          userId: currentSub.userId,
          previousPlan: currentSub.plan,
          newPlan,
          source: newSource,
          reason: historyReason,
          notes: historyNotes,
          promotionId: newPromotionId,
          paymentReference: paymentReference || currentSub.paymentReference,
          changedBy: req.user.email
        }
      });

      const nextSub = await tx.subscription.update({
        where: { id },
        data: {
          plan: newPlan,
          status: newStatus,
          source: newSource,
          expiresAt: resolvedExpiresAt,
          ...(autoRenew !== undefined && { autoRenew: Boolean(autoRenew) }),
          ...(paymentReference !== undefined && { paymentReference }),
          promotionId: newPromotionId
        }
      });

      const nextUser = await tx.user.update({
        where: { id: currentSub.userId },
        data: userDataToUpdate,
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          subscriptionPlan: true,
          subscriptionStatus: true,
          mentorTier: true,
          mentorMaxStudents: true,
          mentorMaxCohorts: true
        }
      });

      return { updatedSub: nextSub, updatedUser: nextUser };
    });

    // Write to generic Audit log as well
    await logAudit({
      adminId: req.user.id,
      action: 'ADMIN_UPDATE_SUBSCRIPTION',
      resource: 'Subscription',
      resourceId: id,
      oldValue: JSON.stringify(currentSub),
      newValue: JSON.stringify(updatedSub),
      ipAddress: req.ip
    });

    res.json({ message: 'Subscription updated successfully', subscription: updatedSub, user: updatedUser });
  } catch (error) {
    console.error('updateSubscription error:', error);
    res.status(500).json({ message: 'Failed to update subscription' });
  }
};

const updateUserSubscriptionDirect = async (req, res) => {
  try {
    const { id } = req.params; // userId
    const { plan, status = 'ACTIVE', notes, mentorTier } = req.body;

    const canonicalPlan = canonicalizeSubscriptionPlan(plan);
    if (!canonicalPlan) {
      return res.status(400).json({ message: 'Invalid subscription plan specified.' });
    }

    const mappedStatus = String(status || 'ACTIVE').trim().toUpperCase() === 'SUSPENDED'
      ? 'INACTIVE'
      : String(status || 'ACTIVE').trim().toUpperCase();
    if (!VALID_SUBSCRIPTION_STATUSES.has(mappedStatus)) {
      return res.status(400).json({ message: 'Invalid subscription status specified.' });
    }

    const user = await prisma.user.findUnique({
      where: { id },
      include: {
        subscriptions: {
          orderBy: { createdAt: 'desc' }
        }
      }
    });

    if (!user) {
      return res.status(404).json({ message: 'User not found.' });
    }

    if (STAFF_ROLES.has(user.role) && req.user.role !== 'SUPER_ADMIN') {
      return res.status(403).json({ message: 'Only Super Admins can modify privileged staff subscriptions.' });
    }

    const previousPlan = user.subscriptionPlan;
    const activeSub = user.subscriptions.find(s => s.status === 'ACTIVE') || user.subscriptions[0];
    const inferredTier = extractMentorTierFromPlan(plan);
    const tierLimits = (canonicalPlan === 'MENTOR' || mentorTier || inferredTier)
      ? resolveMentorTierLimits(mentorTier || inferredTier || 'PRIVATE_COHORT')
      : null;

    const shouldPreserveStaffRole = STAFF_ROLES.has(user.role);
    const shouldRevokeSessions = mappedStatus === 'CANCELLED' || mappedStatus === 'EXPIRED' || mappedStatus === 'INACTIVE';

    const userDataToUpdate = {
      subscriptionPlan: canonicalPlan,
      subscriptionStatus: mappedStatus,
      ...(tierLimits || {}),
      ...(!shouldPreserveStaffRole && (canonicalPlan === 'MENTOR' || mentorTier) ? { role: 'MENTOR' } : {}),
      ...(canonicalPlan === 'MENTOR' ? { mentorTrialExpiresAt: null } : {}),
      ...(shouldRevokeSessions ? { tokenVersion: { increment: 1 } } : {}),
    };

    const { subscription, updatedUser } = await prisma.$transaction(async (tx) => {
      const nextSub = activeSub
        ? await tx.subscription.update({
            where: { id: activeSub.id },
            data: {
              plan: canonicalPlan,
              status: mappedStatus,
              source: 'ADMIN',
              promotionId: null,
              expiresAt: null
            }
          })
        : await tx.subscription.create({
            data: {
              userId: user.id,
              plan: canonicalPlan,
              status: mappedStatus,
              source: 'ADMIN',
              expiresAt: null
            }
          });

      const nextUser = await tx.user.update({
        where: { id },
        data: userDataToUpdate,
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          subscriptionPlan: true,
          subscriptionStatus: true,
          mentorTier: true,
          mentorMaxStudents: true,
          mentorMaxCohorts: true
        }
      });

      await tx.subscriptionHistory.create({
        data: {
          userId: id,
          previousPlan,
          newPlan: canonicalPlan,
          source: 'ADMIN',
          reason: 'ADMIN_GRANTED',
          notes: notes || `Direct admin update from ${previousPlan} to ${canonicalPlan}`,
          changedBy: req.user.email
        }
      });

      return { subscription: nextSub, updatedUser: nextUser };
    });

    await logAudit({
      adminId: req.user.id,
      action: 'ADMIN_SET_USER_PLAN',
      resource: 'User',
      resourceId: id,
      oldValue: previousPlan,
      newValue: canonicalPlan,
      ipAddress: req.ip
    });

    res.json({
      message: `User subscription successfully updated to ${canonicalPlan}.`,
      user: updatedUser,
      subscription
    });
  } catch (error) {
    console.error('updateUserSubscriptionDirect error:', error);
    res.status(500).json({ message: 'Failed to update user subscription plan.' });
  }
};

const getAdminPayments = async (req, res) => {
  try {
    const { status, search, sync } = req.query;
    if (sync === 'true') {
      await syncPaystackTransactions();
    }

    const where = {};
    if (status) {
      where.status = status.toUpperCase();
    }
    if (search) {
      where.OR = [
        { reference: { contains: search, mode: 'insensitive' } },
        { user: { name: { contains: search, mode: 'insensitive' } } },
        { user: { email: { contains: search, mode: 'insensitive' } } },
      ];
    }

    const payments = await prisma.payment.findMany({
      where,
      include: {
        user: {
          select: {
            id: true,
            name: true,
            email: true,
            subscriptionPlan: true,
            subscriptionStatus: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });

    const allPayments = await prisma.payment.findMany({
      select: { amount: true, currency: true, status: true },
    });

    let totalRevenueNgn = 0;
    let totalRevenueUsd = 0;
    let successCount = 0;
    let abandonedCount = 0;
    let pendingCount = 0;

    for (const p of allPayments) {
      const st = (p.status || '').toUpperCase();
      if (st === 'SUCCESS' || st === 'PAID') {
        successCount++;
        if (p.currency === 'USD') {
          totalRevenueUsd += p.amount || 0;
        } else {
          totalRevenueNgn += p.amount || 0;
        }
      } else if (st === 'ABANDONED') {
        abandonedCount++;
      } else if (st === 'PENDING') {
        pendingCount++;
      }
    }

    const secret = getPaystackSecret();
    const paystackMode = !secret ? 'UNCONFIGURED' : secret.startsWith('sk_live_') ? 'LIVE' : 'TEST';

    res.json({
      payments,
      summary: {
        totalCount: allPayments.length,
        successCount,
        abandonedCount,
        pendingCount,
        totalRevenueNgn,
        totalRevenueUsd,
        paystackMode,
      },
    });
  } catch (error) {
    console.error('getAdminPayments error:', error);
    res.status(500).json({ message: 'Failed to fetch payment records.' });
  }
};

const syncAdminPaystack = async (req, res) => {
  try {
    const syncInfo = await syncPaystackTransactions();
    await logAudit({
      adminId: req.user.id,
      action: 'SYNC_ADMIN_PAYSTACK',
      resource: 'Subscription',
      newValue: JSON.stringify({ synced: syncInfo.synced || 0, mode: syncInfo.mode }),
      ipAddress: req.ip,
    });
    res.json({
      message: `Synchronized ${syncInfo.synced || 0} transaction(s) from Paystack (${syncInfo.mode} mode).`,
      ...syncInfo,
    });
  } catch (error) {
    console.error('syncAdminPaystack error:', error);
    res.status(500).json({ message: 'Failed to sync transactions with Paystack.' });
  }
};

module.exports = {
  getSubscriptions,
  getSubscriptionMetrics,
  getSubscriptionDetails,
  updateSubscription,
  updateUserSubscriptionDirect,
  getAdminPayments,
  syncAdminPaystack,
};


