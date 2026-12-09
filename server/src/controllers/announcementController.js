const announcementService = require('../services/communications/announcementService');

exports.getUserAnnouncements = async (req, res) => {
  try {
    const location = req.query?.location ? String(req.query.location) : null;
    const announcements = await announcementService.getActiveAnnouncementsForUser(req.user || null, {
      location,
    });
    return res.json({ announcements });
  } catch (error) {
    console.error('getUserAnnouncements error:', error);
    return res.status(500).json({ message: 'Failed to load announcements' });
  }
};

exports.dismissUserAnnouncement = async (req, res) => {
  try {
    const { id } = req.params;
    const result = await announcementService.dismissAnnouncementForUser(id, req.user.id);
    if (!result) {
      return res.status(404).json({ message: 'Announcement not found' });
    }
    return res.json({ success: true, dismissal: result });
  } catch (error) {
    console.error('dismissUserAnnouncement error:', error);
    return res.status(500).json({ message: 'Failed to dismiss announcement' });
  }
};
