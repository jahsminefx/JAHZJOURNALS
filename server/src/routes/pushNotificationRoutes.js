const express = require('express');
const router = express.Router();
const pushController = require('../controllers/pushNotificationController');
const { protect } = require('../middleware/authMiddleware');
const { authorize } = require('../middleware/roleMiddleware');

// Public endpoint so clients can obtain the VAPID public key cleanly
router.get('/public-key', pushController.getPublicKey);

// Protected subscription management endpoints
router.get('/status', protect, pushController.getStatus);
router.get('/subscriptions', protect, pushController.listSubscriptions);
router.post('/subscribe', protect, pushController.subscribe);
router.post('/unsubscribe', protect, pushController.unsubscribe);
router.delete('/subscriptions/:id', protect, pushController.deleteSubscriptionById);
router.post('/test', protect, pushController.sendTest);
router.post(
  '/trigger-daily-reminders',
  protect,
  authorize('SUPER_ADMIN'),
  pushController.triggerDailyReminders
);

module.exports = router;
