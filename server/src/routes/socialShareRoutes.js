const express = require('express');
const router = express.Router();
const socialShareController = require('../controllers/socialShareController');

// Public Unauthenticated Sharing Endpoints
router.get('/trade/:shareToken', socialShareController.getPublicSharedTrade);
router.get('/trade/:shareToken/screenshot', socialShareController.getPublicSharedTradeScreenshot);
router.get('/daily-review/:shareToken', socialShareController.getPublicSharedDailyReview);
router.get('/daily-review/:shareToken/screenshots/:tradeId', socialShareController.getPublicSharedDailyReviewScreenshot);

module.exports = router;
