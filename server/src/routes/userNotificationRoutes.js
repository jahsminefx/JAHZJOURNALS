const express = require('express');
const router = express.Router();
const userNotificationController = require('../controllers/userNotificationController');
const { protect } = require('../middleware/authMiddleware');

router.use(protect);

router.get('/', userNotificationController.getUserNotifications);
router.get('/unread-count', userNotificationController.getUnreadCount);
router.get('/preferences', userNotificationController.getNotificationPreferences);
router.put('/preferences', userNotificationController.updateNotificationPreferences);

router.put('/read-all', userNotificationController.markAllNotificationsRead);
router.put('/:id/read', userNotificationController.markNotificationRead);
router.put('/:id/unread', userNotificationController.markNotificationUnread);
router.put('/:id/archive', userNotificationController.archiveNotification);
router.put('/:id/unarchive', userNotificationController.unarchiveNotification);
router.delete('/:id', userNotificationController.deleteNotification);

module.exports = router;
