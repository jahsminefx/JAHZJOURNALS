const { z } = require('zod');
const prisma = require('../config/prisma');
const { logAudit } = require('../services/auditService');

const updateBugReportSchema = z.object({
  status: z.enum(['NEW', 'TRIAGED', 'IN_PROGRESS', 'RESOLVED', 'CLOSED', 'WONT_FIX']).optional(),
  severity: z.enum(['LOW', 'NORMAL', 'MEDIUM', 'HIGH', 'CRITICAL']).optional(),
  assignedTo: z.string().trim().max(120).nullable().optional(),
  relatedModule: z.string().trim().max(120).nullable().optional(),
}).strict();

const updateFeatureRequestSchema = z.object({
  status: z.enum(['UNDER_REVIEW', 'PLANNED', 'IN_PROGRESS', 'SHIPPED', 'DECLINED', 'COMPLETED']).optional(),
  category: z.string().trim().max(80).optional(),
  estimatedRelease: z.string().trim().max(80).nullable().optional(),
}).strict();

const updateSupportTicketSchema = z.object({
  status: z.enum(['NEW', 'OPEN', 'PENDING', 'WAITING_ON_USER', 'RESOLVED', 'CLOSED']).optional(),
  priority: z.enum(['LOW', 'NORMAL', 'HIGH', 'URGENT', 'CRITICAL']).optional(),
  assignedTo: z.string().trim().max(120).nullable().optional(),
  rating: z.coerce.number().int().min(1).max(5).nullable().optional(),
  feedback: z.string().trim().max(2000).nullable().optional(),
}).strict();

const createInternalNoteSchema = z.object({
  userId: z.string().trim().min(1).max(120),
  content: z.string().trim().min(1).max(2000),
}).strict();

// Dashboard KPIs
const getSupportDashboard = async (req, res) => {
  try {
    const totalOpenTickets = await prisma.supportTicket.count({ where: { status: 'OPEN' } });
    const waitingAdmin = await prisma.supportTicket.count({ where: { status: 'PENDING' } });
    const waitingUser = await prisma.supportTicket.count({ where: { status: 'WAITING_ON_USER' } });
    const resolved = await prisma.supportTicket.count({ where: { status: 'RESOLVED' } });

    const newContacts = await prisma.contactMessage.count({ where: { status: 'NEW' } });
    const newBugs = await prisma.bugReport.count({ where: { status: 'NEW' } });
    const newFeatures = await prisma.featureRequest.count({ where: { status: 'UNDER_REVIEW' } });
    const newSurveyResponses = await prisma.feedbackSurveyResponse.count({ where: { reviewStatus: 'NEW' } });

    // Aggregate Ratings natively
    const ratedTickets = await prisma.supportTicket.aggregate({
      where: { rating: { not: null } },
      _avg: { rating: true }
    });

    res.json({
      kpis: {
        totalOpenTickets, waitingAdmin, waitingUser, resolved,
        newContacts, newBugs, newFeatures, newSurveyResponses,
        averageSatisfaction: ratedTickets._avg.rating || 0
      }
    });
  } catch (error) {
    res.status(500).json({ message: 'Dashboard generation failed' });
  }
};

// Ticket Management
const getSupportTickets = async (req, res) => {
  try {
    const { page = 1, limit = 50, status, search } = req.query;
    const skip = (page - 1) * limit;

    const where = {};
    if (status) where.status = status;
    if (search) {
       where.OR = [
          { ticketNumber: { contains: search, mode: 'insensitive' } },
          { subject: { contains: search, mode: 'insensitive' } },
          { user: { email: { contains: search, mode: 'insensitive' } } }
       ];
    }

    const [tickets, total] = await Promise.all([
      prisma.supportTicket.findMany({
        where, skip: parseInt(skip), take: parseInt(limit),
        orderBy: { createdAt: 'desc' },
        include: { user: { select: { id: true, name: true, email: true, subscriptionPlan: true } } }
      }),
      prisma.supportTicket.count({ where })
    ]);

    res.json({ tickets, total, page: parseInt(page), totalPages: Math.ceil(total / limit) });
  } catch (err) {
    res.status(500).json({ message: 'Tickets retrieval failed' });
  }
};

const updateSupportTicket = async (req, res) => {
  try {
    const { id } = req.params;
    const parsed = updateSupportTicketSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ message: 'Invalid support ticket update fields.' });
    }
    if (Object.keys(parsed.data).length === 0) {
      return res.status(400).json({ message: 'No valid update fields supplied.' });
    }

    const oldTicket = await prisma.supportTicket.findUnique({ where: { id } });
    if (!oldTicket) {
      return res.status(404).json({ message: 'Support ticket not found.' });
    }

    const ticket = await prisma.supportTicket.update({
      where: { id },
      data: parsed.data,
    });

    await logAudit({
      adminId: req.user.id,
      action: 'UPDATE_SUPPORT_TICKET',
      resource: 'SupportTicket',
      resourceId: id,
      oldValue: oldTicket.status,
      newValue: JSON.stringify(parsed.data),
      ipAddress: req.ip
    });

    res.json(ticket);
  } catch (e) {
    res.status(500).json({ message: 'Ticket update failed' });
  }
};

// Bug Reports
const getBugReports = async (req, res) => {
  try {
    const { page = 1, limit = 50, status } = req.query;
    const where = status ? { status } : {};
    
    const [bugs, total] = await Promise.all([
      prisma.bugReport.findMany({
        where, skip: (page - 1) * limit, take: parseInt(limit), orderBy: { createdAt: 'desc' },
        include: { reporter: { select: { id: true, name: true, email: true } } }
      }),
      prisma.bugReport.count({ where })
    ]);
    res.json({ bugs, total, page: parseInt(page), totalPages: Math.ceil(total / limit) });
  } catch (e) {
    res.status(500).json({ message: 'Failed fetching bug reports' });
  }
};

const updateBugReport = async (req, res) => {
  try {
    const parsed = updateBugReportSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ message: 'Invalid bug report update fields.' });
    }
    if (Object.keys(parsed.data).length === 0) {
      return res.status(400).json({ message: 'No valid update fields supplied.' });
    }

    const updated = await prisma.bugReport.update({
      where: { id: req.params.id },
      data: parsed.data
    });
    
    await logAudit({
      adminId: req.user.id,
      action: 'UPDATE_BUG_REPORT',
      resource: 'BugReport',
      resourceId: req.params.id,
      newValue: JSON.stringify(parsed.data),
      ipAddress: req.ip
    });

    res.json(updated);
  } catch(e) {
     res.status(500).json({ message: 'Failed mutating bug report' });
  }
};

// Feature Requests
const getFeatureRequests = async (req, res) => {
  try {
    const { page = 1, limit = 50, status } = req.query;
    const where = status ? { status } : {};
    const [features, total] = await Promise.all([
      prisma.featureRequest.findMany({
        where, skip: (page - 1) * limit, take: parseInt(limit), orderBy: { votes: 'desc' },
        include: { user: { select: { name: true, email: true } } }
      }),
      prisma.featureRequest.count({ where })
    ]);
    res.json({ features, total, page: parseInt(page), totalPages: Math.ceil(total / limit) });
  } catch (e) {
    res.status(500).json({ message: 'Failed fetching feature requests' });
  }
};

const updateFeatureRequest = async (req, res) => {
  try {
    const parsed = updateFeatureRequestSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ message: 'Invalid feature request update fields.' });
    }
    if (Object.keys(parsed.data).length === 0) {
      return res.status(400).json({ message: 'No valid update fields supplied.' });
    }

    const updated = await prisma.featureRequest.update({
      where: { id: req.params.id },
      data: parsed.data
    });
    
    await logAudit({
      adminId: req.user.id,
      action: 'UPDATE_FEATURE_REQUEST',
      resource: 'FeatureRequest',
      resourceId: req.params.id,
      newValue: JSON.stringify(parsed.data),
      ipAddress: req.ip
    });

    res.json(updated);
  } catch(e) {
     res.status(500).json({ message: 'Failed mutating feature request' });
  }
};

// Contact Messages mapped securely
const getContactMessages = async (req, res) => {
   try {
     const { page = 1, limit = 50 } = req.query;
     const [messages, total] = await Promise.all([
        prisma.contactMessage.findMany({ skip: (page - 1) * limit, take: parseInt(limit), orderBy: { createdAt: 'desc' } }),
        prisma.contactMessage.count()
     ]);
     res.json({ messages, total, page: parseInt(page), totalPages: Math.ceil(total / limit) });
   } catch (e) {
      res.status(500).json({ message: 'Failed tracking contact nodes' });
   }
};

// Internal Timelines & Notes
const getInternalUserTimeline = async (req, res) => {
   try {
      const email = String(req.query.email || '').trim().toLowerCase();
      if (!email) {
        return res.status(400).json({ message: 'Email query parameter is required.' });
      }
      const user = await prisma.user.findUnique({
         where: { email },
         select: {
            id: true,
            name: true,
            email: true,
            role: true,
            subscriptionPlan: true,
            subscriptionStatus: true,
            isDisabled: true,
            emailVerified: true,
            createdAt: true,
            updatedAt: true,
            internalNotes: { orderBy: { createdAt: 'desc' } },
            supportTickets: { orderBy: { createdAt: 'desc' }, take: 15 },
            subscriptionHistories: { orderBy: { createdAt: 'desc' }, take: 10 }
         }
      });
      if (!user) return res.status(404).json({ message: 'Target not found' });
      if (req.user.role === 'SUPPORT' && user.role === 'SUPER_ADMIN') {
        return res.status(403).json({ message: 'Insufficient permissions to view Super Admin timeline.' });
      }
      res.json(user);
   } catch(e) {
      res.status(500).json({ message: 'Timeline parsing crashed' });
   }
};

const createInternalNote = async (req, res) => {
   try {
      const parsed = createInternalNoteSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({ message: 'Valid userId and non-empty note content are required.' });
      }
      const { userId, content } = parsed.data;

      const targetUser = await prisma.user.findUnique({
        where: { id: userId },
        select: { id: true, role: true },
      });
      if (!targetUser) {
        return res.status(404).json({ message: 'User profile unavailable' });
      }
      if (req.user.role === 'SUPPORT' && targetUser.role === 'SUPER_ADMIN') {
        return res.status(403).json({ message: 'Insufficient permissions to append notes to a Super Admin profile.' });
      }

      const note = await prisma.internalNote.create({
         data: {
            userId,
            content,
            authorId: req.user.id
         }
      });
      await logAudit({
        adminId: req.user.id,
        action: 'CREATE_INTERNAL_NOTE',
        resource: 'InternalNote',
        resourceId: note.id,
        newValue: JSON.stringify({ targetUserId: userId }),
        ipAddress: req.ip,
      });
      res.json(note);
   } catch(e) {
      res.status(500).json({ message: 'Internal Note isolation rejected' });
   }
};

module.exports = {
  getSupportDashboard,
  getSupportTickets,
  updateSupportTicket,
  getBugReports,
  updateBugReport,
  getFeatureRequests,
  updateFeatureRequest,
  getContactMessages,
  getInternalUserTimeline,
  createInternalNote
};
