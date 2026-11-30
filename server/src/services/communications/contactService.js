const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

const sanitizeCustomerContactMessage = (msg) => {
  if (!msg || typeof msg !== 'object') return msg;
  const { internalNotes: _internalNotes, ...safeMsg } = msg;

  if (safeMsg.assignedTo) {
    safeMsg.assignedTo = {
      id: safeMsg.assignedTo.id,
      name: safeMsg.assignedTo.name,
      role: safeMsg.assignedTo.role,
    };
  }

  if (Array.isArray(safeMsg.threads)) {
    safeMsg.threads = safeMsg.threads
      .filter((t) => t && t.isInternal !== true)
      .map((t) => {
        if (t.senderType && t.senderType !== 'USER') {
          const { senderEmail: _senderEmail, senderId: _senderId, ...safeThread } = t;
          return {
            ...safeThread,
            senderName: safeThread.senderName || 'JAHZ Support',
          };
        }
        return t;
      });
  }

  return safeMsg;
};

const contactService = {
  sanitizeCustomerContactMessage,
  // Query threads for Admin Portal with filters & search
  async getMessages(filters = {}) {
    const { status, search, assignedToId, priority, category } = filters;
    
    const whereClause = {};

    if (status && status !== 'ALL') {
      if (status === 'UNASSIGNED') {
        whereClause.assignedToId = null;
      } else {
        whereClause.status = status;
      }
    }

    if (assignedToId) {
      whereClause.assignedToId = assignedToId;
    }

    if (priority) {
      whereClause.priority = priority;
    }

    if (category) {
      whereClause.category = category;
    }

    if (search && search.trim()) {
      const q = search.trim();
      whereClause.OR = [
        { subject: { contains: q, mode: 'insensitive' } },
        { email: { contains: q, mode: 'insensitive' } },
        { name: { contains: q, mode: 'insensitive' } },
        { message: { contains: q, mode: 'insensitive' } },
      ];
    }

    return prisma.contactMessage.findMany({
      where: whereClause,
      include: {
        assignedTo: { select: { id: true, name: true, email: true, role: true } },
        user: { select: { id: true, name: true, email: true, avatarUrl: true } },
        _count: { select: { threads: true, internalNotes: true } }
      },
      orderBy: [
        { lastMessageAt: 'desc' },
        { createdAt: 'desc' }
      ]
    });
  },

  // Query threads submitted by a specific user
  async getUserMessages(userId) {
    const messages = await prisma.contactMessage.findMany({
      where: { userId },
      include: {
        assignedTo: { select: { id: true, name: true, role: true } },
        threads: {
          where: { isInternal: false },
          orderBy: { createdAt: 'asc' }
        }
      },
      orderBy: { lastMessageAt: 'desc' }
    });
    return messages.map(sanitizeCustomerContactMessage);
  },

  // Get full thread conversation & internal staff notes
  async getMessageThread(id) {
    const message = await prisma.contactMessage.findUnique({
      where: { id },
      include: {
        threads: { 
          orderBy: { createdAt: 'asc' } 
        },
        internalNotes: {
          include: { 
            author: { select: { id: true, name: true, email: true, role: true } } 
          },
          orderBy: { createdAt: 'asc' }
        },
        assignedTo: { select: { id: true, name: true, email: true, role: true } },
        user: { select: { id: true, name: true, email: true, avatarUrl: true } }
      }
    });

    if (!message) return null;

    // Self-healing check: If initial thread record wasn't created yet, create it automatically
    if (message.threads.length === 0 && message.message) {
      const initialThread = await prisma.contactThread.create({
        data: {
          contactMessageId: message.id,
          senderType: 'USER',
          senderId: message.userId || null,
          senderName: message.name,
          senderEmail: message.email,
          message: message.message,
          createdAt: message.createdAt
        }
      });
      message.threads = [initialThread];
    }

    return message;
  },

  // Create new contact / support thread (from Contact Page or Floating Widget)
  async createMessage(data) {
    const { name, email, subject, message, userId, category = 'GENERAL', priority = 'NORMAL', attachments = [] } = data;

    const contact = await prisma.contactMessage.create({
      data: {
        name,
        email,
        subject,
        message,
        category,
        priority,
        userId: userId || null,
        status: 'OPEN',
        unreadForAdmin: 1,
        unreadForUser: 0,
        lastMessageAt: new Date(),
      }
    });

    // Create the initial thread message record
    await prisma.contactThread.create({
      data: {
        contactMessageId: contact.id,
        senderType: 'USER',
        senderId: userId || null,
        senderName: name,
        senderEmail: email,
        message,
        attachments: Array.isArray(attachments) ? attachments : [],
      }
    });

    // Notify admins / support staff about new inquiry
    try {
      const supportStaff = await prisma.user.findMany({
        where: { role: { in: ['SUPER_ADMIN', 'ADMIN', 'SUPPORT'] } },
        select: { id: true }
      });

      if (supportStaff.length > 0) {
        const staffIds = supportStaff.map(s => s.id);
        const notif = await prisma.notification.create({
          data: {
            type: 'SUPPORT_NEW',
            category: 'INFO',
            title: `New Support Inquiry: ${subject}`,
            message: `From ${name} (${email}): "${message.substring(0, 100)}..."`,
            actionUrl: `/support?threadId=${contact.id}`,
          }
        });

        await prisma.notificationRecipient.createMany({
          data: staffIds.map(uid => ({
            notificationId: notif.id,
            userId: uid,
            status: 'UNREAD'
          })),
          skipDuplicates: true
        });

        const { sendPushToAll } = require('../pushNotificationService');
        sendPushToAll({
          title: `💬 New Support Inquiry: ${name}`,
          message: message.length > 150 ? message.substring(0, 150) + '...' : message,
          url: `/support?threadId=${contact.id}`,
          category: 'SUPPORT_NEW'
        }, staffIds).catch(err => console.error('Admin support push error:', err));
      }
    } catch (err) {
      console.error('Error dispatching new support thread notification:', err);
    }

    return contact;
  },

  // Add Admin response OR Internal Staff Note
  async addReply(contactMessageId, adminId, message, attachments = [], isInternal = false) {
    const contact = await prisma.contactMessage.findUnique({
      where: { id: contactMessageId },
      include: { user: { select: { id: true, email: true, name: true } } }
    });

    if (!contact) {
      throw new Error('Contact thread not found');
    }

    const adminUser = await prisma.user.findUnique({
      where: { id: adminId },
      select: { name: true, email: true }
    });

    // Handle Internal Staff Note
    if (isInternal) {
      const note = await prisma.contactInternalNote.create({
        data: {
          contactMessageId,
          authorId: adminId,
          content: message,
        },
        include: {
          author: { select: { id: true, name: true, email: true, role: true } }
        }
      });
      return { type: 'NOTE', data: note };
    }

    // Public response to customer
    const thread = await prisma.contactThread.create({
      data: {
        contactMessageId,
        senderType: 'ADMIN',
        senderId: adminId,
        senderName: adminUser?.name || 'JAHZ Support',
        senderEmail: adminUser?.email || 'jahzjournals@gmail.com',
        message,
        attachments: Array.isArray(attachments) ? attachments : [],
        isInternal: false,
      }
    });

    // Update conversation metadata
    await prisma.contactMessage.update({
      where: { id: contactMessageId },
      data: {
        status: 'WAITING_FOR_USER',
        unreadForUser: { increment: 1 },
        lastMessageAt: new Date(),
      }
    });

    // Dispatch In-App Notification to User
    try {
      let targetUserId = contact.userId;
      if (!targetUserId && contact.email) {
        const matchingUser = await prisma.user.findUnique({ where: { email: contact.email } });
        if (matchingUser) targetUserId = matchingUser.id;
      }

      if (targetUserId) {
        const notif = await prisma.notification.create({
          data: {
            type: 'SUPPORT_REPLY',
            category: 'INFO',
            title: `Support Reply: ${contact.subject || 'Support Chat'}`,
            message: message.length > 150 ? message.substring(0, 150) + '...' : message,
            actionUrl: `/support?threadId=${contactMessageId}`,
            senderId: adminId,
          }
        });

        await prisma.notificationRecipient.create({
          data: {
            notificationId: notif.id,
            userId: targetUserId,
            status: 'UNREAD',
          }
        });

        // Trigger Web Push Notification
        const { sendPushToUser } = require('../pushNotificationService');
        sendPushToUser(targetUserId, {
          title: `💬 JAHZ Support Reply`,
          message: message.length > 150 ? message.substring(0, 150) + '...' : message,
          url: `/support?threadId=${contactMessageId}`,
          category: 'SUPPORT_REPLY'
        }).catch(err => console.error('Support reply push error:', err));
      }
    } catch (notifErr) {
      console.error('Error generating notification for contact reply:', notifErr);
    }

    return { type: 'THREAD', data: thread };
  },

  // User replies to an existing thread
  async addUserReply(contactMessageId, userId, message, attachments = []) {
    const contact = await prisma.contactMessage.findUnique({
      where: { id: contactMessageId }
    });

    if (!contact) {
      throw new Error('Contact thread not found');
    }

    if (!contact.userId || contact.userId !== userId) {
      throw new Error('Unauthorized to reply to this thread');
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { name: true, email: true }
    });

    const thread = await prisma.contactThread.create({
      data: {
        contactMessageId,
        senderType: 'USER',
        senderId: userId,
        senderName: user?.name || contact.name,
        senderEmail: user?.email || contact.email,
        message,
        attachments: Array.isArray(attachments) ? attachments : [],
      }
    });

    // Reopen thread if it was resolved/closed & increment unread counter for admin
    await prisma.contactMessage.update({
      where: { id: contactMessageId },
      data: {
        status: 'OPEN',
        unreadForAdmin: { increment: 1 },
        lastMessageAt: new Date(),
        closedAt: null,
      }
    });

    // Notify admins / support staff about user reply
    try {
      const supportStaff = await prisma.user.findMany({
        where: { role: { in: ['SUPER_ADMIN', 'ADMIN', 'SUPPORT'] } },
        select: { id: true }
      });

      if (supportStaff.length > 0) {
        const staffIds = supportStaff.map(s => s.id);
        const senderDisplayName = user?.name || contact.name || 'Trader';
        const notif = await prisma.notification.create({
          data: {
            type: 'SUPPORT_NEW',
            category: 'INFO',
            title: `Support Message from ${senderDisplayName}`,
            message: message.length > 150 ? message.substring(0, 150) + '...' : message,
            actionUrl: `/support?threadId=${contactMessageId}`,
            senderId: userId,
          }
        });

        await prisma.notificationRecipient.createMany({
          data: staffIds.map(uid => ({
            notificationId: notif.id,
            userId: uid,
            status: 'UNREAD'
          })),
          skipDuplicates: true
        });

        const { sendPushToAll } = require('../pushNotificationService');
        sendPushToAll({
          title: `💬 Support Message: ${senderDisplayName}`,
          message: message.length > 150 ? message.substring(0, 150) + '...' : message,
          url: `/support?threadId=${contactMessageId}`,
          category: 'SUPPORT_NEW'
        }, staffIds).catch(err => console.error('Admin push error on user reply:', err));
      }
    } catch (notifErr) {
      console.error('Error dispatching admin notification for user reply:', notifErr);
    }

    return thread;
  },

  // Clear unread counter when opening thread
  async markThreadAsRead(contactMessageId, readerType = 'ADMIN') {
    if (readerType === 'ADMIN') {
      return prisma.contactMessage.update({
        where: { id: contactMessageId },
        data: { unreadForAdmin: 0 }
      });
    } else {
      return prisma.contactMessage.update({
        where: { id: contactMessageId },
        data: { unreadForUser: 0 }
      });
    }
  },

  // Update status (OPEN, IN_PROGRESS, WAITING_FOR_USER, RESOLVED, CLOSED)
  async updateStatus(id, status) {
    const isClosed = status === 'RESOLVED' || status === 'CLOSED';
    return prisma.contactMessage.update({
      where: { id },
      data: { 
        status,
        closedAt: isClosed ? new Date() : null,
      }
    });
  },

  // Assign thread to support staff member
  async assignStaff(id, adminId) {
    return prisma.contactMessage.update({
      where: { id },
      data: { assignedToId: adminId || null }
    });
  },

  // Update priority (LOW, NORMAL, HIGH, URGENT)
  async updatePriority(id, priority) {
    return prisma.contactMessage.update({
      where: { id },
      data: { priority }
    });
  },

  // Update category (GENERAL, TECHNICAL, BILLING, FEATURE_REQUEST, BUG_REPORT)
  async updateCategory(id, category) {
    return prisma.contactMessage.update({
      where: { id },
      data: { category }
    });
  },

  // Perform bulk status or assignment actions
  async bulkAction(ids, actionType, payload) {
    if (!Array.isArray(ids) || ids.length === 0) return;

    if (actionType === 'UPDATE_STATUS') {
      return prisma.contactMessage.updateMany({
        where: { id: { in: ids } },
        data: { 
          status: payload.status,
          closedAt: (payload.status === 'RESOLVED' || payload.status === 'CLOSED') ? new Date() : null,
        }
      });
    }

    if (actionType === 'ASSIGN_STAFF') {
      return prisma.contactMessage.updateMany({
        where: { id: { in: ids } },
        data: { assignedToId: payload.assignedToId || null }
      });
    }

    if (actionType === 'UPDATE_PRIORITY') {
      return prisma.contactMessage.updateMany({
        where: { id: { in: ids } },
        data: { priority: payload.priority }
      });
    }
  },

  // Get active support conversation for a logged-in user, or initialize one with a welcome greeting
  async getOrCreateUserSupportThread(userId) {
    if (!userId) throw new Error('User ID required');

    const userThreads = await prisma.contactMessage.findMany({
      where: { userId },
      include: {
        assignedTo: { select: { id: true, name: true, role: true } },
        threads: {
          where: { isInternal: false },
          orderBy: { createdAt: 'asc' }
        }
      },
      orderBy: { lastMessageAt: 'desc' },
      take: 1
    });

    if (userThreads.length > 0) {
      const active = userThreads[0];
      if (active.threads.length === 0 && active.message) {
        const initial = await prisma.contactThread.create({
          data: {
            contactMessageId: active.id,
            senderType: 'USER',
            senderId: active.userId,
            senderName: active.name,
            senderEmail: active.email,
            message: active.message,
            createdAt: active.createdAt
          }
        });
        active.threads = [initial];
      }
      return sanitizeCustomerContactMessage(active);
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, name: true, email: true, role: true, subscriptionPlan: true }
    });

    const contact = await prisma.contactMessage.create({
      data: {
        userId,
        name: user?.name || 'Trader',
        email: user?.email || '',
        subject: 'Direct 1-on-1 Support',
        message: 'Direct support channel opened.',
        category: 'SUPPORT',
        status: 'WAITING_FOR_USER',
        unreadForUser: 0,
        unreadForAdmin: 0,
        lastMessageAt: new Date(),
      }
    });

    const welcomeThread = await prisma.contactThread.create({
      data: {
        contactMessageId: contact.id,
        senderType: 'ADMIN',
        senderId: null,
        senderName: 'JAHZ Support',
        senderEmail: 'jahzjournals@gmail.com',
        message: `Hello ${user?.name || 'there'}! Welcome to your direct 1-on-1 support channel with Super Admin. How can we assist you with your trading journal, prop firm tracking, MT5 broker sync, or account today?`,
      }
    });

    contact.threads = [welcomeThread];
    return sanitizeCustomerContactMessage(contact);
  },
};

module.exports = contactService;
