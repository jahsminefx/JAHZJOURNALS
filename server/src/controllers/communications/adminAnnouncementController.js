const announcementService = require('../../services/communications/announcementService');
const { logAudit } = require('../../services/auditService');

exports.getAllAnnouncements = async (req, res) => {
  try {
    const announcements = await announcementService.getAllAnnouncements();
    return res.json(announcements);
  } catch (error) {
    console.error('Error fetching announcements:', error);
    return res.status(500).json({ error: 'Failed to fetch announcements' });
  }
};

exports.createAnnouncement = async (req, res) => {
  try {
    const adminId = req.user.id;
    const data = req.body || {};

    if (!data.title || !data.content) {
      return res.status(400).json({ error: 'Title and content are required' });
    }

    const announcement = await announcementService.createAnnouncement(data, adminId);
    await logAudit({
      adminId,
      action: 'CREATE_ANNOUNCEMENT',
      resource: 'Announcement',
      resourceId: announcement.id,
      newValue: {
        title: announcement.title,
        status: announcement.status,
        priority: announcement.priority,
        targetAudiences: announcement.targetAudiences,
        displayLocations: announcement.displayLocations,
      },
      ipAddress: req.ip,
    });
    return res.status(201).json({ message: 'Announcement created', announcement });
  } catch (error) {
    console.error('Error creating announcement:', error);
    return res.status(500).json({ error: 'Failed to create announcement' });
  }
};

exports.updateAnnouncement = async (req, res) => {
  try {
    const { id } = req.params;
    const existing = await announcementService.getAnnouncementById(id);
    if (!existing) {
      return res.status(404).json({ error: 'Announcement not found' });
    }

    const updated = await announcementService.updateAnnouncement(id, req.body || {});
    await logAudit({
      adminId: req.user.id,
      action: 'UPDATE_ANNOUNCEMENT',
      resource: 'Announcement',
      resourceId: id,
      oldValue: {
        title: existing.title,
        status: existing.status,
        priority: existing.priority,
        targetAudiences: existing.targetAudiences,
      },
      newValue: {
        title: updated.title,
        status: updated.status,
        priority: updated.priority,
        targetAudiences: updated.targetAudiences,
      },
      ipAddress: req.ip,
    });
    return res.json({ message: 'Announcement updated', updated });
  } catch (error) {
    console.error('Error patching announcement:', error);
    return res.status(500).json({ error: 'Failed to update announcement' });
  }
};

exports.deleteAnnouncement = async (req, res) => {
  try {
    const { id } = req.params;
    const existing = await announcementService.getAnnouncementById(id);
    if (!existing) {
      return res.status(404).json({ error: 'Announcement not found' });
    }

    await announcementService.deleteAnnouncement(id);
    await logAudit({
      adminId: req.user.id,
      action: 'DELETE_ANNOUNCEMENT',
      resource: 'Announcement',
      resourceId: id,
      oldValue: { title: existing.title, status: existing.status },
      ipAddress: req.ip,
    });
    return res.json({ message: 'Announcement successfully deleted' });
  } catch (error) {
    console.error('Error erasing announcement:', error);
    return res.status(500).json({ error: 'Failed to delete announcement' });
  }
};
