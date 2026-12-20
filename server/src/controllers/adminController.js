const prisma = require('../config/prisma');
const { logAudit } = require('../services/auditService');
const { z } = require('zod');
const { canonicalizeSubscriptionPlan } = require('../utils/planNormalization');
const updateUserRoleSchema = z.object({
  role: z.enum(['TRADER', 'MENTOR', 'MODERATOR', 'SUPPORT', 'ADMIN', 'SUPER_ADMIN']),
}).strict();

const updateUserStatusSchema = z.object({
  isDisabled: z.boolean(),
}).strict();

// Use this safely since emailQueue might not be available
let emailQueue;
try {
  const queues = require('../queues');
  emailQueue = queues.emailQueue;
} catch (e) {
  console.log('BullMQ queues not loaded in adminController');
}

const getDashboardMetrics = async (req, res) => {
  try {
    const now = new Date();
    const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate());

    const [
      totalUsers,
      activeUsers,
      newUsersToday,
      freeUsers,
      starterUsers,
      proUsers,
      proSyncUsers,
      mentorUsers,
      privateCohortMentors,
      growthCommunityMentors,
      megaAcademyMentors,
      totalTrades,
      tradesToday,
      totalPromotions,
      activePromotions,
      expiredPromotions,
      totalMentorCohorts,
      paidMentorCohorts,
      totalCohortStudents,
      recentMentorCohorts,
      allMentorStudentPayments
    ] = await Promise.all([
      prisma.user.count(),
      prisma.user.count({ where: { isDisabled: false } }),
      prisma.user.count({ where: { createdAt: { gte: startOfDay } } }),
      prisma.user.count({ where: { subscriptionPlan: 'FREE' } }),
      prisma.user.count({ where: { subscriptionPlan: 'STARTER' } }),
      prisma.user.count({ where: { subscriptionPlan: 'PRO' } }),
      prisma.user.count({ where: { subscriptionPlan: 'PRO_SYNC' } }),
      prisma.user.count({ where: { OR: [{ subscriptionPlan: 'MENTOR' }, { role: 'MENTOR' }] } }),
      prisma.user.count({ where: { role: 'MENTOR', OR: [{ mentorTier: 'PRIVATE_COHORT' }, { mentorTier: null }] } }),
      prisma.user.count({ where: { role: 'MENTOR', mentorTier: { in: ['GROWTH', 'GROWTH_COMMUNITY'] } } }),
      prisma.user.count({ where: { role: 'MENTOR', mentorTier: { in: ['MEGA', 'MEGA_ACADEMY'] } } }),
      prisma.trade.count(),
      prisma.trade.count({
        where: {
          OR: [
            { createdAt: { gte: startOfDay } },
            { entryTime: { gte: startOfDay } }
          ]
        }
      }),
      prisma.promotion.count(),
      prisma.promotion.count({
        where: {
          isActive: true,
          OR: [{ startsAt: null }, { startsAt: { lte: now } }],
          AND: [{ OR: [{ endsAt: null }, { endsAt: { gte: now } }] }]
        }
      }),
      prisma.promotion.count({
        where: {
          OR: [
            { isActive: false },
            { endsAt: { lt: now, not: null } }
          ]
        }
      }),
      prisma.mentorGroup.count(),
      prisma.mentorGroup.count({ where: { isPaid: true } }),
      prisma.mentorStudent.count(),
      prisma.mentorGroup.findMany({
        take: 6,
        orderBy: { createdAt: 'desc' },
        include: {
          mentor: { select: { id: true, name: true, email: true } },
          _count: { select: { students: true } }
        }
      }),
      prisma.mentorStudent.findMany({
        where: { paidAmount: { gt: 0 } },
        select: {
          paidAmount: true,
          platformFeeAmount: true,
          mentorPayoutAmount: true,
          currency: true
        }
      })
    ]);

    const foundingTraders = await prisma.subscription.count({
      where: {
        source: 'PROMOTION',
        status: 'ACTIVE',
      }
    });

    // Calculate Mentorship Revenue & 1.5% Platform Fees
    let grossVolumeUsd = 0;
    let grossVolumeNgn = 0;
    let platformFeeUsd = 0;
    let platformFeeNgn = 0;
    let mentorPayoutsUsd = 0;
    let mentorPayoutsNgn = 0;

    for (const p of allMentorStudentPayments) {
      const gross = p.paidAmount || 0;
      const fee = p.platformFeeAmount || (gross * 0.015);
      const payout = p.mentorPayoutAmount || (gross * 0.985);

      if (p.currency === 'NGN') {
        grossVolumeNgn += gross;
        platformFeeNgn += fee;
        mentorPayoutsNgn += payout;
      } else {
        grossVolumeUsd += gross;
        platformFeeUsd += fee;
        mentorPayoutsUsd += payout;
      }
    }

    let queueMetrics = { waiting: 0, active: 0, failed: 0 };
    if (emailQueue) {
      try {
        const waiting = await emailQueue.getWaitingCount();
        const active = await emailQueue.getActiveCount();
        const failed = await emailQueue.getFailedCount();
        queueMetrics = { waiting, active, failed };
      } catch (e) {}
    }

    res.json({
      users: { totalUsers, activeUsers, newUsersToday },
      subscriptions: {
        freeUsers,
        starterUsers,
        proUsers,
        proSyncUsers,
        mentorUsers,
        privateCohortMentors,
        growthCommunityMentors,
        megaAcademyMentors,
        foundingTraders,
        totalPaidSubscribers: starterUsers + proUsers + proSyncUsers + mentorUsers
      },
      mentorship: {
        totalMentors: mentorUsers,
        privateCohortMentors,
        growthCommunityMentors,
        megaAcademyMentors,
        totalCohorts: totalMentorCohorts,
        paidCohorts: paidMentorCohorts,
        totalStudentsEnrolled: totalCohortStudents,
        grossVolumeUsd,
        grossVolumeNgn,
        platformFeeUsd,
        platformFeeNgn,
        mentorPayoutsUsd,
        mentorPayoutsNgn,
        recentCohorts: recentMentorCohorts.map((c) => ({
          id: c.id,
          name: c.name,
          academyName: c.academyName,
          mentorName: c.mentor?.name || 'Mentor',
          mentorEmail: c.mentor?.email || '',
          studentCount: c._count?.students || 0,
          isPaid: c.isPaid,
          price: c.price,
          currency: c.currency,
          createdAt: c.createdAt
        }))
      },
      promotions: {
        total: totalPromotions,
        active: activePromotions,
        expired: expiredPromotions
      },
      trading: { totalTrades, tradesToday },
      queues: queueMetrics,
      infrastructure: {
        database: 'Healthy',
        redis: emailQueue ? 'Healthy' : 'Warning'
      }
    });
  } catch (error) {
    console.error('Error fetching admin dashboard metrics:', error);
    res.status(500).json({ message: 'Failed to fetch metrics' });
  }
};

const getUsers = async (req, res) => {
  try {
    const { search, page = 1, limit = 50, plan, role } = req.query;
    const skip = (page - 1) * limit;
    
    const where = {};
    const andConditions = [];
    if (search) {
      andConditions.push({
        OR: [
          { name: { contains: search, mode: 'insensitive' } },
          { email: { contains: search, mode: 'insensitive' } },
        ],
      });
    }
    if (plan) {
      if (plan === 'MENTOR_PRIVATE_COHORT') {
        andConditions.push(
          { OR: [{ role: 'MENTOR' }, { subscriptionPlan: 'MENTOR' }] },
          { OR: [{ mentorTier: 'PRIVATE_COHORT' }, { mentorTier: null }] }
        );
      } else if (plan === 'MENTOR_GROWTH') {
        andConditions.push(
          { OR: [{ role: 'MENTOR' }, { subscriptionPlan: 'MENTOR' }] },
          { mentorTier: { in: ['GROWTH', 'GROWTH_COMMUNITY'] } }
        );
      } else if (plan === 'MENTOR_MEGA') {
        andConditions.push(
          { OR: [{ role: 'MENTOR' }, { subscriptionPlan: 'MENTOR' }] },
          { mentorTier: { in: ['MEGA', 'MEGA_ACADEMY', 'MEGA_PRO_SYNC'] } }
        );
      } else if (plan === 'MENTOR') {
        andConditions.push({ OR: [{ role: 'MENTOR' }, { subscriptionPlan: 'MENTOR' }] });
      } else {
        const canonicalPlan = canonicalizeSubscriptionPlan(plan);
        if (canonicalPlan) where.subscriptionPlan = canonicalPlan;
      }
    }
    if (role) {
      where.role = role;
    }
    if (andConditions.length > 0) {
      where.AND = andConditions;
    }

    const [users, total] = await Promise.all([
      prisma.user.findMany({
        where,
        skip: parseInt(skip),
        take: parseInt(limit),
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          subscriptionPlan: true,
          subscriptionStatus: true,
          mentorTier: true,
          mentorMaxStudents: true,
          mentorMaxCohorts: true,
          createdAt: true,
          isDisabled: true
        },
        orderBy: { createdAt: 'desc' }
      }),
      prisma.user.count({ where })
    ]);

    res.json({
      users,
      total,
      page: parseInt(page),
      totalPages: Math.ceil(total / limit)
    });
  } catch (error) {
    res.status(500).json({ message: 'Failed to fetch users' });
  }
};

const updateUserRole = async (req, res) => {
  try {
    const { id } = req.params;
    const parsed = updateUserRoleSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ message: 'Invalid role payload supplied.' });
    }
    const { role } = parsed.data;

    if (id === req.user.id) {
      return res.status(400).json({ message: 'Cannot modify your own role' });
    }

    const previousData = await prisma.user.findUnique({ where: { id }, select: { role: true, email: true } });
    if (!previousData) return res.status(404).json({ message: 'User not found' });

    if (previousData.role === 'SUPER_ADMIN' && role !== 'SUPER_ADMIN') {
      const activeSuperAdmins = await prisma.user.count({
        where: { role: 'SUPER_ADMIN', isDisabled: false },
      });
      if (activeSuperAdmins <= 1) {
        return res.status(400).json({ message: 'Cannot demote the last active Super Admin.' });
      }
    }

    const user = await prisma.user.update({
      where: { id },
      data: {
        role,
        tokenVersion: { increment: 1 },
      },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        subscriptionPlan: true,
        subscriptionStatus: true,
        isDisabled: true,
        updatedAt: true,
      },
    });

    await logAudit({
      adminId: req.user.id,
      action: 'UPDATE_USER_ROLE',
      resource: 'User',
      resourceId: id,
      oldValue: previousData.role,
      newValue: role,
      ipAddress: req.ip
    });

    res.json({ message: 'User role updated successfully', user });
  } catch (error) {
    res.status(500).json({ message: 'Failed to update user role' });
  }
};

const updateUserStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const parsed = updateUserStatusSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ message: 'Invalid status payload supplied.' });
    }
    const { isDisabled } = parsed.data;

    if (id === req.user.id) {
      return res.status(400).json({ message: 'Cannot change your own account status.' });
    }

    const previousData = await prisma.user.findUnique({
      where: { id },
      select: { role: true, isDisabled: true, email: true },
    });
    if (!previousData) {
      return res.status(404).json({ message: 'User not found' });
    }

    if (previousData.role === 'SUPER_ADMIN' && isDisabled) {
      const activeSuperAdmins = await prisma.user.count({
        where: { role: 'SUPER_ADMIN', isDisabled: false },
      });
      if (activeSuperAdmins <= 1) {
        return res.status(400).json({ message: 'Cannot disable the last active Super Admin.' });
      }
    }

    const user = await prisma.user.update({
      where: { id },
      data: {
        isDisabled,
        tokenVersion: { increment: 1 },
      },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        subscriptionPlan: true,
        subscriptionStatus: true,
        isDisabled: true,
        updatedAt: true,
      },
    });

    await logAudit({
      adminId: req.user.id,
      action: isDisabled ? 'DISABLE_USER' : 'ENABLE_USER',
      resource: 'User',
      resourceId: id,
      oldValue: String(previousData.isDisabled),
      newValue: String(isDisabled),
      ipAddress: req.ip,
    });

    if (isDisabled) {
      try {
        const { disconnectUserStreams } = require('../services/community/communityRealtimeService');
        disconnectUserStreams(id, 'ACCOUNT_DISABLED');
      } catch (_) {}
    }

    res.json({
      message: isDisabled ? 'User account disabled successfully' : 'User account enabled successfully',
      user,
    });
  } catch (error) {
    res.status(500).json({ message: 'Failed to update user status' });
  }
};

const getSystemHealth = async (req, res) => {
  try {
    // Attempt small query DB
    await prisma.$queryRaw`SELECT 1`;
    let redisHealth = 'Healthy';
    if (!emailQueue) redisHealth = 'Warning - BullMQ Failed';
    
    res.json({
      database: 'Healthy',
      redis: redisHealth,
      aiProvider: 'Healthy',
      emailService: 'Healthy'
    });
  } catch(e) {
    res.status(500).json({ message: 'System health check failed' });
  }
};

const getAuditLogs = async (req, res) => {
  try {
    const { page = 1, limit = 50 } = req.query;
    const skip = (page - 1) * limit;

    const [logs, total] = await Promise.all([
      prisma.auditLog.findMany({
        skip: parseInt(skip),
        take: parseInt(limit),
        orderBy: { createdAt: 'desc' }
      }),
      prisma.auditLog.count()
    ]);

    // Fetch related admin user names if possible (manual join for safety)
    const adminIds = [...new Set(logs.map(l => l.adminId).filter(Boolean))];
    const admins = await prisma.user.findMany({
      where: { id: { in: adminIds } },
      select: { id: true, name: true, email: true }
    });

    const enrichedLogs = logs.map(log => ({
      ...log,
      admin: admins.find(a => a.id === log.adminId) || { name: 'System', email: 'system' }
    }));

    res.json({ logs: enrichedLogs, total, page: parseInt(page), totalPages: Math.ceil(total / limit) });
  } catch (error) {
    res.status(500).json({ message: 'Failed to fetch audit logs' });
  }
};

const testAdminEmail = async (req, res) => {
  try {
    const { to } = req.body;
    const recipient = to || process.env.ADMIN_EMAIL || 'jahzjournals@gmail.com';
    const { sendEmail } = require('../services/emailService');

    const result = await sendEmail({
      to: recipient,
      subject: 'JAHZJOURNALS Admin Email Test',
      html: `
        <div style="background-color: #0b0f17; padding: 32px; color: #e2e8f0; font-family: sans-serif; border-radius: 12px;">
          <h2 style="color: #10b981; margin-top: 0;">JAHZJOURNALS Transactional Email Test</h2>
          <p>This is a test transactional email dispatched from the JAHZJOURNALS Admin Console.</p>
          <p>Timestamp: ${new Date().toISOString()}</p>
          <p>Requested by: ${req.user.name} (${req.user.email})</p>
        </div>
      `,
      text: `JAHZJOURNALS Admin Email Test dispatched at ${new Date().toISOString()} by ${req.user.email}`,
    });

    if (req.user?.id) {
      await logAudit({
        adminId: req.user.id,
        action: 'ADMIN_TEST_EMAIL',
        resource: 'Communications',
        resourceId: recipient,
        newValue: JSON.stringify({ success: result.success, recipient }),
        ipAddress: req.ip,
      });
    }

    res.json({
      success: result.success,
      provider: result.provider,
      messageId: result.messageId,
      errorCode: result.errorCode || null,
      message: result.success ? `Test email dispatched successfully to ${recipient}` : `Email test failed: ${result.error || 'Check server logs'}`,
    });
  } catch (err) {
    console.error('[Admin Email Test Error]', err);
    res.status(500).json({ success: false, message: 'Failed to dispatch test email.' });
  }
};

const getExecutiveDigestPreview = async (req, res) => {
  try {
    const { getExecutiveDigestMetrics } = require('../services/executiveDigestService');
    const metrics = await getExecutiveDigestMetrics();
    const recipient = process.env.ADMIN_EMAIL || 'jahzjournals@gmail.com';
    res.json({ success: true, recipient, metrics });
  } catch (err) {
    console.error('[Admin Executive Digest Preview Error]', err);
    res.status(500).json({ success: false, message: 'Failed to generate digest metrics.' });
  }
};

const sendExecutiveDigestNow = async (req, res) => {
  try {
    const { to } = req.body || {};
    const recipient = to || process.env.ADMIN_EMAIL || 'jahzjournals@gmail.com';
    const { sendWeeklyExecutiveDigest } = require('../services/executiveDigestService');
    const result = await sendWeeklyExecutiveDigest({ targetEmail: recipient, isManual: true });

    if (req.user?.id) {
      await logAudit({
        adminId: req.user.id,
        action: 'DISPATCH_EXECUTIVE_DIGEST',
        resource: 'Communications',
        resourceId: recipient,
        newValue: JSON.stringify({ success: result.success, recipient }),
        ipAddress: req.ip,
      });
    }

    res.json({
      success: result.success,
      recipient,
      period: result.period,
      metrics: result.metrics,
      message: result.success
        ? `Executive digest dispatched successfully to ${recipient}`
        : `Executive digest failed: ${result.error || 'Check server logs'}`,
      error: result.error || null,
    });
  } catch (err) {
    console.error('[Admin Executive Digest Send Error]', err);
    res.status(500).json({ success: false, message: 'Failed to dispatch executive digest.' });
  }
};

module.exports = {
  getDashboardMetrics,
  getUsers,
  updateUserRole,
  updateUserStatus,
  getSystemHealth,
  getAuditLogs,
  testAdminEmail,
  getExecutiveDigestPreview,
  sendExecutiveDigestNow,
};
