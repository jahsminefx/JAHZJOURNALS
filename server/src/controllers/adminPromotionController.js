const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();
const { logAudit } = require('../services/auditService');
const { dispatchPromotionNotifications } = require('../services/promotionService');
const { sweepAndDowngradeExpiredPromotions } = require('../services/subscriptionCron');

const getPromotions = async (req, res) => {
  try {
    const { search, page = 1, limit = 50, category, status } = req.query;
    const skip = (page - 1) * limit;

    const now = new Date();
    const andConditions = [];
    const where = {};
    if (category) where.category = category;
    if (search) {
      andConditions.push({
        OR: [
          { name: { contains: search, mode: 'insensitive' } },
          { slug: { contains: search, mode: 'insensitive' } }
        ]
      });
    }
    if (status === 'ACTIVE') {
      where.isActive = true;
      andConditions.push(
        { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
        { OR: [{ endsAt: null }, { endsAt: { gte: now } }] }
      );
    } else if (status === 'EXPIRED') {
      andConditions.push({
        OR: [{ endsAt: { lt: now, not: null } }, { isActive: false }]
      });
    } else if (status === 'SCHEDULED') {
      where.startsAt = { gt: now };
      where.isActive = true;
    }
    if (andConditions.length > 0) {
      where.AND = andConditions;
    }

    const [promotions, total] = await Promise.all([
      prisma.promotion.findMany({
        where,
        skip: parseInt(skip),
        take: parseInt(limit),
        orderBy: { createdAt: 'desc' }
      }),
      prisma.promotion.count({ where })
    ]);

    res.json({ promotions, total, page: parseInt(page), totalPages: Math.ceil(total / limit) });
  } catch (error) {
    res.status(500).json({ message: 'Failed to fetch promotions' });
  }
};

const getPromotionMetrics = async (req, res) => {
  try {
    const now = new Date();
    const total = await prisma.promotion.count();
    const active = await prisma.promotion.count({
      where: {
        isActive: true,
        AND: [
          { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
          { OR: [{ endsAt: null }, { endsAt: { gte: now } }] }
        ]
      }
    });

    const scheduled = await prisma.promotion.count({
      where: { isActive: true, startsAt: { gt: now } }
    });

    const expired = await prisma.promotion.count({
      where: { OR: [{ endsAt: { lt: now, not: null } }, { isActive: false }] }
    });

    const totalRedemptionsRes = await prisma.promotion.aggregate({ _sum: { currentRedemptions: true } });
    const totalRedeemed = totalRedemptionsRes._sum.currentRedemptions || 0;

    res.json({
      total,
      active,
      scheduled,
      expired,
      totalRedemptions: totalRedeemed
    });
  } catch (error) {
    res.status(500).json({ message: 'Failed to fetch promotion metrics' });
  }
};

const getPromotion = async (req, res) => {
  try {
    const { id } = req.params;
    const promotion = await prisma.promotion.findUnique({
      where: { id },
      include: { badge: true }
    });
    
    if (!promotion) return res.status(404).json({ message: 'Promotion not found' });
    res.json(promotion);
  } catch (error) {
    res.status(500).json({ message: 'Failed to fetch promotion' });
  }
};

const { canonicalizeSubscriptionPlan } = require('../utils/planNormalization');

const createPromotion = async (req, res) => {
  try {
    const { name, slug, description, planGranted, applicablePlans, category, benefits, isActive, startsAt, endsAt, requiresInvite, maxRedemptions, autoActivate, autoExpire, revokeBadgeOnExpiry, discountPercent, discountType } = req.body;
    
    if (!name || !slug) {
      return res.status(400).json({ message: 'Name and slug are required.' });
    }

    let parsedApplicablePlans = [];
    if (Array.isArray(applicablePlans)) {
      parsedApplicablePlans = [...new Set(applicablePlans.map(canonicalizeSubscriptionPlan).filter(Boolean))];
    } else if (typeof applicablePlans === 'string') {
      const canonicalSingle = canonicalizeSubscriptionPlan(applicablePlans);
      if (canonicalSingle) parsedApplicablePlans = [canonicalSingle];
    }

    if (parsedApplicablePlans.length === 0 && planGranted) {
      const canonicalGranted = canonicalizeSubscriptionPlan(planGranted);
      if (canonicalGranted) parsedApplicablePlans = [canonicalGranted];
    }
    if (parsedApplicablePlans.length === 0) {
      parsedApplicablePlans = ['FREE'];
    }

    const primaryPlanGranted =
      canonicalizeSubscriptionPlan(parsedApplicablePlans[parsedApplicablePlans.length - 1] || planGranted) || 'FREE';

    if (maxRedemptions !== null && maxRedemptions !== undefined && parseInt(maxRedemptions) <= 0) {
      return res.status(400).json({ message: 'Max redemptions must be greater than 0.' });
    }

    const parsedDiscountPercent = discountPercent !== undefined && discountPercent !== null && discountPercent !== '' ? parseInt(discountPercent) : null;
    if (parsedDiscountPercent !== null && (isNaN(parsedDiscountPercent) || parsedDiscountPercent < 1 || parsedDiscountPercent > 100)) {
      return res.status(400).json({ message: 'Discount percentage must be between 1 and 100.' });
    }

    const startDate = startsAt ? new Date(startsAt) : null;
    const endDate = endsAt ? new Date(endsAt) : null;

    if (startDate && endDate && endDate <= startDate) {
      return res.status(400).json({ message: 'Expiration date must be after start date.' });
    }

    const cleanSlug = slug.toLowerCase().replace(/\s+/g, '-');
    const existing = await prisma.promotion.findUnique({ where: { slug: cleanSlug } });
    if (existing) return res.status(400).json({ message: 'Promotion slug already exists.' });

    const promotion = await prisma.promotion.create({
      data: {
        name,
        slug: cleanSlug,
        description,
        planGranted: primaryPlanGranted,
        applicablePlans: parsedApplicablePlans,
        category: category || 'MARKETING',
        benefits: benefits || [],
        isActive: isActive !== undefined ? isActive : true,
        startsAt: startDate,
        endsAt: endDate,
        requiresInvite: !!requiresInvite,
        maxRedemptions: maxRedemptions ? parseInt(maxRedemptions) : null,
        autoActivate: !!autoActivate,
        autoExpire: !!autoExpire,
        revokeBadgeOnExpiry: !!revokeBadgeOnExpiry,
        discountType: discountType || (parsedDiscountPercent ? 'PERCENTAGE_DISCOUNT' : 'FULL_GRANT'),
        discountPercent: parsedDiscountPercent
      }
    });

    await logAudit({
      adminId: req.user.id,
      action: 'CREATE_PROMOTION',
      resource: 'Promotion',
      resourceId: promotion.id,
      newValue: JSON.stringify(promotion),
      ipAddress: req.ip
    });

    const { notifyInApp = true, notifyEmail = false } = req.body;
    if (promotion.isActive) {
      dispatchPromotionNotifications(promotion, { notifyInApp, notifyEmail }).catch(err => {
        console.error('Failed dispatching promotion notifications:', err);
      });
    }

    res.status(201).json(promotion);
  } catch (error) {
    console.error('createPromotion error:', error);
    res.status(500).json({ message: 'Failed to create promotion.' });
  }
};

const updatePromotion = async (req, res) => {
  try {
    const { id } = req.params;
    const {
      name,
      slug,
      description,
      planGranted,
      applicablePlans,
      category,
      benefits,
      isActive,
      startsAt,
      endsAt,
      requiresInvite,
      maxRedemptions,
      autoActivate,
      autoExpire,
      revokeBadgeOnExpiry,
      discountPercent,
      discountType,
      badgeId,
    } = req.body;

    const oldPromo = await prisma.promotion.findUnique({ where: { id } });
    if (!oldPromo) return res.status(404).json({ message: 'Promotion not found' });

    const updateData = {};
    if (name !== undefined) updateData.name = String(name).trim();
    if (slug !== undefined) updateData.slug = String(slug).toLowerCase().trim().replace(/\s+/g, '-');
    if (description !== undefined) updateData.description = description;
    if (category !== undefined) updateData.category = category;
    if (benefits !== undefined && Array.isArray(benefits)) updateData.benefits = benefits;
    if (isActive !== undefined) updateData.isActive = Boolean(isActive);
    if (requiresInvite !== undefined) updateData.requiresInvite = Boolean(requiresInvite);
    if (autoActivate !== undefined) updateData.autoActivate = Boolean(autoActivate);
    if (autoExpire !== undefined) updateData.autoExpire = Boolean(autoExpire);
    if (revokeBadgeOnExpiry !== undefined) updateData.revokeBadgeOnExpiry = Boolean(revokeBadgeOnExpiry);
    if (discountType !== undefined) updateData.discountType = discountType;
    if (badgeId !== undefined) updateData.badgeId = badgeId || null;

    if (applicablePlans !== undefined) {
      let normalizedPlans = [];
      if (Array.isArray(applicablePlans)) {
        normalizedPlans = [...new Set(applicablePlans.map(canonicalizeSubscriptionPlan).filter(Boolean))];
      } else if (typeof applicablePlans === 'string') {
        const canonicalSingle = canonicalizeSubscriptionPlan(applicablePlans);
        if (canonicalSingle) normalizedPlans = [canonicalSingle];
      }
      updateData.applicablePlans = normalizedPlans;
      if (normalizedPlans.length > 0) {
        updateData.planGranted = normalizedPlans[normalizedPlans.length - 1];
      }
    }
    if (planGranted !== undefined) {
      const canonicalGranted = canonicalizeSubscriptionPlan(planGranted);
      if (!canonicalGranted) {
        return res.status(400).json({ message: 'Invalid planGranted value.' });
      }
      updateData.planGranted = canonicalGranted;
    }

    if (maxRedemptions !== undefined && maxRedemptions !== null && maxRedemptions !== '' && parseInt(maxRedemptions, 10) <= 0) {
      return res.status(400).json({ message: 'Max redemptions must be greater than 0.' });
    }

    if (discountPercent !== undefined && discountPercent !== null && discountPercent !== '') {
      const dp = parseInt(discountPercent, 10);
      if (isNaN(dp) || dp < 1 || dp > 100) {
        return res.status(400).json({ message: 'Discount percentage must be between 1 and 100.' });
      }
      updateData.discountPercent = dp;
    } else if (discountPercent === '') {
      updateData.discountPercent = null;
    }

    const startDate = startsAt ? new Date(startsAt) : oldPromo.startsAt;
    const endDate = endsAt ? new Date(endsAt) : oldPromo.endsAt;

    if (startDate && endDate && endDate <= startDate) {
      return res.status(400).json({ message: 'Expiration date must be after start date.' });
    }

    if (startsAt !== undefined) updateData.startsAt = startsAt ? new Date(startsAt) : null;
    if (endsAt !== undefined) updateData.endsAt = endsAt ? new Date(endsAt) : null;
    if (maxRedemptions !== undefined) {
      updateData.maxRedemptions = maxRedemptions ? parseInt(maxRedemptions, 10) : null;
    }

    const promotion = await prisma.promotion.update({
      where: { id },
      data: updateData
    });

    await logAudit({
      adminId: req.user.id,
      action: 'UPDATE_PROMOTION',
      resource: 'Promotion',
      resourceId: id,
      oldValue: JSON.stringify(oldPromo),
      newValue: JSON.stringify(promotion),
      ipAddress: req.ip
    });

    // Auto-trigger background sweep in case promo was deactivated or expired
    sweepAndDowngradeExpiredPromotions().catch(() => {});

    res.json(promotion);
  } catch (error) {
    console.error('updatePromotion error:', error);
    res.status(500).json({ message: 'Failed to update promotion.' });
  }
};

const deletePromotion = async (req, res) => {
  try {
    const { id } = req.params;
    const promo = await prisma.promotion.findUnique({ where: { id } });
    
    if (!promo) return res.status(404).json({ message: 'Promotion not found' });
    if (promo.currentRedemptions > 0) {
       const archived = await prisma.promotion.update({
         where: { id },
         data: { isActive: false, endsAt: new Date() }
       });
       
       await logAudit({ adminId: req.user.id, action: 'ARCHIVE_PROMOTION', resource: 'Promotion', resourceId: id, ipAddress: req.ip });
       sweepAndDowngradeExpiredPromotions().catch(() => {});
       return res.json({ message: 'Promotion has redemptions and was ARCHIVED securely.', promotion: archived });
    }

    await prisma.promotion.delete({ where: { id } });
    await logAudit({ adminId: req.user.id, action: 'DELETE_PROMOTION_EMPTY', resource: 'Promotion', resourceId: id, ipAddress: req.ip });
    sweepAndDowngradeExpiredPromotions().catch(() => {});
    
    res.json({ message: 'Unused promotion wiped.' });
  } catch(error) {
    res.status(500).json({ message: 'Failed to delete promotion.' });
  }
};

const grantPromotion = async (req, res) => {
  try {
    const { userId, promotionId, reason } = req.body;
    if (!userId || !promotionId) {
      return res.status(400).json({ message: 'User ID and Promotion ID are required.' });
    }

    const result = await prisma.$transaction(async (tx) => {
      const promotion = await tx.promotion.findUnique({ where: { id: promotionId } });
      const user = await tx.user.findUnique({
        where: { id: userId },
        include: { subscriptions: { where: { status: 'ACTIVE' } } }
      });

      if (!promotion || !user) {
        throw new Error('NOT_FOUND');
      }

      if (!promotion.isActive) {
        throw new Error('PROMOTION_INACTIVE');
      }

      if (promotion.endsAt && new Date(promotion.endsAt) < new Date()) {
        throw new Error('PROMOTION_EXPIRED');
      }

      if (promotion.startsAt && new Date(promotion.startsAt) > new Date()) {
        throw new Error('PROMOTION_FUTURE');
      }

      if (promotion.maxRedemptions && promotion.currentRedemptions >= promotion.maxRedemptions) {
        throw new Error('LIMIT_EXCEEDED');
      }

      let activeSub = user.subscriptions[0];
      if (!activeSub) {
        activeSub = await tx.subscription.create({
          data: {
            userId,
            plan: user.subscriptionPlan || 'FREE',
            status: 'ACTIVE',
            source: 'ADMIN'
          }
        });
      }

      const updatedSub = await tx.subscription.update({
        where: { id: activeSub.id },
        data: {
          plan: promotion.planGranted,
          source: 'PROMOTION',
          promotionId: promotion.id,
          ...(promotion.autoExpire && promotion.endsAt && { expiresAt: promotion.endsAt })
        }
      });

      await tx.subscriptionHistory.create({
        data: {
          userId,
          previousPlan: activeSub.plan,
          newPlan: promotion.planGranted,
          source: 'PROMOTION',
          reason: 'PROMOTION_REDEEMED',
          promotionId: promotion.id,
          changedBy: req.user.email
        }
      });

      await tx.promotion.update({
        where: { id: promotion.id },
        data: { currentRedemptions: { increment: 1 } }
      });

      await tx.user.update({
        where: { id: userId },
        data: { subscriptionPlan: promotion.planGranted }
      });

      if (promotion.badgeId) {
        await tx.userBadge.create({
          data: { userId, badgeId: promotion.badgeId }
        }).catch(() => {});
      }

      return updatedSub;
    });

    await logAudit({
      adminId: req.user.id,
      action: 'MANUAL_GRANT_PROMOTION',
      resource: 'Subscription',
      resourceId: result.id,
      newValue: JSON.stringify(result),
      ipAddress: req.ip
    });

    res.json({ message: 'Promotion successfully assigned.', subscription: result });
  } catch (e) {
    if (e.message === 'NOT_FOUND') {
      return res.status(404).json({ message: 'User or Promotion missing' });
    }
    if (e.message === 'PROMOTION_INACTIVE') {
      return res.status(400).json({ message: 'Promotion is currently inactive.' });
    }
    if (e.message === 'PROMOTION_EXPIRED') {
      return res.status(400).json({ message: 'Promotion has expired.' });
    }
    if (e.message === 'PROMOTION_FUTURE') {
      return res.status(400).json({ message: 'Promotion has not started yet.' });
    }
    if (e.message === 'LIMIT_EXCEEDED') {
      return res.status(400).json({ message: 'Promotion max redemptions reached.' });
    }
    console.error('grantPromotion error:', e);
    res.status(500).json({ message: 'Engine failure evaluating assignment hook' });
  }
};

const getGranteesByPromotion = async (req, res) => {
   try {
     const { id } = req.params;
     const { page = 1, limit = 50 } = req.query;
     
     const [grants, total] = await Promise.all([
       prisma.subscriptionHistory.findMany({
         where: { promotionId: id, source: 'PROMOTION' },
         include: { user: { select: { id: true, name: true, email: true, subscriptionPlan: true } } },
         orderBy: { createdAt: 'desc' },
         skip: (page - 1) * limit, take: parseInt(limit)
       }),
       prisma.subscriptionHistory.count({ where: { promotionId: id, source: 'PROMOTION' } })
     ]);

     res.json({ grants, total, page: parseInt(page), totalPages: Math.ceil(total/limit) });
   } catch(e) {
     res.status(500).json({ message: 'Failed isolating historical grants' });
   }
};

const awardBadge = async (req, res) => {
  try {
    const { userId, badgeName, badgeId } = req.body;
    if (!userId || (!badgeName && !badgeId)) {
      return res.status(400).json({ message: 'userId and badgeName or badgeId are required.' });
    }

    let targetBadge = null;
    if (badgeId) {
      targetBadge = await prisma.badge.findUnique({ where: { id: badgeId } });
    } else {
      targetBadge = await prisma.badge.upsert({
        where: { name: badgeName },
        update: {},
        create: { name: badgeName, color: 'gold', description: `${badgeName} Awarded Badge` }
      });
    }

    if (!targetBadge) {
      return res.status(404).json({ message: 'Badge not found' });
    }

    const userBadge = await prisma.userBadge.upsert({
      where: {
        userId_badgeId: { userId, badgeId: targetBadge.id }
      },
      update: {},
      create: { userId, badgeId: targetBadge.id }
    });

    await logAudit({
      adminId: req.user.id,
      action: 'AWARD_BADGE',
      resource: 'UserBadge',
      resourceId: userBadge.id,
      newValue: JSON.stringify(userBadge),
      ipAddress: req.ip
    });

    res.json({ message: 'Badge successfully awarded.', userBadge });
  } catch (error) {
    console.error('awardBadge error:', error);
    res.status(500).json({ message: 'Failed to award badge' });
  }
};

const revokeBadge = async (req, res) => {
  try {
    const { userId, badgeId } = req.body;
    if (!userId || !badgeId) {
      return res.status(400).json({ message: 'userId and badgeId are required.' });
    }

    await prisma.userBadge.deleteMany({
      where: { userId, badgeId }
    });

    await logAudit({
      adminId: req.user.id,
      action: 'REVOKE_BADGE',
      resource: 'UserBadge',
      resourceId: `${userId}:${badgeId}`,
      ipAddress: req.ip
    });

    res.json({ message: 'Badge successfully revoked.' });
  } catch (error) {
    console.error('revokeBadge error:', error);
    res.status(500).json({ message: 'Failed to revoke badge' });
  }
};

const sweepExpiredPromotions = async (req, res) => {
  try {
    const result = await sweepAndDowngradeExpiredPromotions();
    await logAudit({
      adminId: req.user.id,
      action: 'SWEEP_EXPIRED_PROMOTIONS',
      resource: 'Subscription',
      newValue: JSON.stringify(result),
      ipAddress: req.ip
    });
    res.json({
      message: `Promotion sweep completed: ${result.downgradedUsersCount} expired upgrade(s) downgraded back to Free.`,
      result
    });
  } catch (error) {
    console.error('sweepExpiredPromotions error:', error);
    res.status(500).json({ message: 'Failed to execute promotion expiry sweep.' });
  }
};

module.exports = {
  getPromotions,
  getPromotionMetrics,
  getPromotion,
  createPromotion,
  updatePromotion,
  deletePromotion,
  grantPromotion,
  getGranteesByPromotion,
  awardBadge,
  revokeBadge,
  sweepExpiredPromotions
};

