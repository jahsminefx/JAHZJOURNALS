const contactService = require('../../services/communications/contactService');
const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();
const { logAudit } = require('../../services/auditService');

exports.getContactMessages = async (req, res) => {
  try {
    const { status, search, assignedToId, priority, category } = req.query;
    const messages = await contactService.getMessages({ status, search, assignedToId, priority, category });
    res.json(messages);
  } catch (error) {
    console.error('Error fetching contact messages:', error);
    res.status(500).json({ error: 'Failed to fetch contact messages' });
  }
};

exports.getContactThread = async (req, res) => {
  try {
    const { id } = req.params;
    const details = await contactService.getMessageThread(id);
    if (!details) return res.status(404).json({ error: 'Message not found' });
    
    // Clear unread counter for admin when thread is opened
    await contactService.markThreadAsRead(id, 'ADMIN');

    res.json(details);
  } catch (error) {
    console.error('Error fetching contact thread:', error);
    res.status(500).json({ error: 'Failed to fetch contact thread' });
  }
};

exports.replyToMessage = async (req, res) => {
  try {
    const { id } = req.params;
    const { message, attachments, isInternal } = req.body;
    const adminId = req.user.id;

    if (!message || !message.trim()) {
      return res.status(400).json({ error: 'Reply text is required' });
    }

    const result = await contactService.addReply(
      id, 
      adminId, 
      message.trim(), 
      attachments || [], 
      Boolean(isInternal)
    );

    await logAudit({
      adminId,
      action: isInternal ? 'CREATE_SUPPORT_INTERNAL_NOTE' : 'REPLY_CONTACT_THREAD',
      resource: 'ContactMessage',
      resourceId: id,
      newValue: JSON.stringify({ isInternal: Boolean(isInternal) }),
      ipAddress: req.ip,
    });

    res.json({ message: isInternal ? 'Internal note added' : 'Reply sent successfully', data: result });
  } catch (error) {
    console.error('Error sending reply:', error);
    res.status(500).json({ error: 'Failed to send reply' });
  }
};

exports.updateMessageStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;
    
    if (!status) return res.status(400).json({ error: 'Status is required' });

    const updated = await contactService.updateStatus(id, status);
    await logAudit({
      adminId: req.user.id,
      action: 'UPDATE_CONTACT_STATUS',
      resource: 'ContactMessage',
      resourceId: id,
      newValue: String(status),
      ipAddress: req.ip,
    });
    res.json({ message: 'Status updated successfully', data: updated });
  } catch (error) {
    console.error('Error updating status:', error);
    res.status(500).json({ error: 'Failed to update status' });
  }
};

exports.updateMessagePriority = async (req, res) => {
  try {
    const { id } = req.params;
    const { priority } = req.body;

    if (!priority) return res.status(400).json({ error: 'Priority is required' });

    const updated = await contactService.updatePriority(id, priority);
    await logAudit({
      adminId: req.user.id,
      action: 'UPDATE_CONTACT_PRIORITY',
      resource: 'ContactMessage',
      resourceId: id,
      newValue: String(priority),
      ipAddress: req.ip,
    });
    res.json({ message: 'Priority updated successfully', data: updated });
  } catch (error) {
    console.error('Error updating priority:', error);
    res.status(500).json({ error: 'Failed to update priority' });
  }
};

exports.updateMessageCategory = async (req, res) => {
  try {
    const { id } = req.params;
    const { category } = req.body;

    if (!category) return res.status(400).json({ error: 'Category is required' });

    const updated = await contactService.updateCategory(id, category);
    await logAudit({
      adminId: req.user.id,
      action: 'UPDATE_CONTACT_CATEGORY',
      resource: 'ContactMessage',
      resourceId: id,
      newValue: String(category),
      ipAddress: req.ip,
    });
    res.json({ message: 'Category updated successfully', data: updated });
  } catch (error) {
    console.error('Error updating category:', error);
    res.status(500).json({ error: 'Failed to update category' });
  }
};

exports.assignMessage = async (req, res) => {
  try {
    const { id } = req.params;
    const { adminId } = req.body;

    const assigned = await contactService.assignStaff(id, adminId);
    await logAudit({
      adminId: req.user.id,
      action: 'ASSIGN_CONTACT_MESSAGE',
      resource: 'ContactMessage',
      resourceId: id,
      newValue: JSON.stringify({ assignedToId: adminId || null }),
      ipAddress: req.ip,
    });
    res.json({ message: 'Staff assigned successfully', data: assigned });
  } catch (error) {
    console.error('Error assigning staff:', error);
    res.status(500).json({ error: 'Failed to assign staff' });
  }
};

exports.bulkAction = async (req, res) => {
  try {
    const { messageIds, action, payload } = req.body;
    await contactService.bulkAction(messageIds, action, payload);
    await logAudit({
      adminId: req.user.id,
      action: 'BULK_CONTACT_ACTION',
      resource: 'ContactMessage',
      newValue: JSON.stringify({ action, count: Array.isArray(messageIds) ? messageIds.length : 0 }),
      ipAddress: req.ip,
    });
    res.json({ message: 'Bulk action performed successfully' });
  } catch (error) {
    console.error('Bulk processing error:', error);
    res.status(500).json({ error: 'Failed to process bulk action' });
  }
};

exports.convertToTicket = async (req, res) => {
  try {
    const { id } = req.params;
    const { category, priority, subject, description } = req.body;
    const adminId = req.user.id;

    const contact = await prisma.contactMessage.findUnique({
      where: { id },
      include: { user: true }
    });

    if (!contact) {
      return res.status(404).json({ error: 'Conversation thread not found' });
    }

    const ticketCount = await prisma.supportTicket.count();
    const ticketNumber = `TK-${1000 + ticketCount + 1}`;

    const finalCategory = category || contact.category || 'GENERAL';
    const finalPriority = priority || contact.priority || 'NORMAL';
    const finalSubject = subject || contact.subject;
    const finalDescription = description || contact.message;

    const ticket = await prisma.supportTicket.create({
      data: {
        userId: contact.userId || null,
        ticketNumber,
        subject: finalSubject,
        description: finalDescription,
        category: finalCategory,
        priority: finalPriority,
        status: 'OPEN',
        assignedTo: adminId,
      },
      include: {
        user: { select: { id: true, name: true, email: true, subscriptionPlan: true } }
      }
    });

    // Tag the contact message with the ticket number
    const updatedTags = Array.from(new Set([...(contact.tags || []), ticketNumber]));
    await prisma.contactMessage.update({
      where: { id },
      data: { tags: updatedTags }
    });

    // Add automated note in the conversation
    await contactService.addReply(
      id,
      adminId,
      `🎫 **Formal Support Ticket #${ticketNumber} Created**\nThis inquiry has been escalated to our official tracking queue.\n• **Category:** ${finalCategory}\n• **Priority:** ${finalPriority}\n• **Status:** Under Investigation`,
      [],
      false
    );

    await logAudit({
      adminId,
      action: 'CONVERT_CONTACT_TO_TICKET',
      resource: 'SupportTicket',
      resourceId: ticket.id,
      newValue: JSON.stringify({ contactMessageId: id, ticketNumber }),
      ipAddress: req.ip,
    });

    res.status(201).json({
      success: true,
      message: `Successfully escalated to Support Ticket #${ticketNumber}`,
      ticket,
      ticketNumber
    });
  } catch (error) {
    console.error('Error converting contact message to ticket:', error);
    res.status(500).json({ error: 'Failed to convert conversation to ticket' });
  }
};
