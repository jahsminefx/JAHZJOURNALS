const express = require('express');
const router = express.Router();
const {
  getTrades,
  createTrade,
  getTradeById,
  updateTrade,
  deleteTrade,
  updateTradeReview,
  exportTradesCsv,
  getTradedPairs,
  captureTradeFromScreenshot,
} = require('../controllers/tradeController');
const { importTrades } = require('../controllers/importController');
const { protect } = require('../middleware/authMiddleware');
const { checkTradeLimit, requireProFeature } = require('../middleware/subscriptionGate');
const { aiFeaturesLimiter } = require('../middleware/rateLimitMiddleware');
const csvUpload = require('../middleware/csvUploadMiddleware');
const upload = require('../middleware/uploadMiddleware');
const screenshotRoutes = require('./screenshotRoutes');
const { preTradeCheck } = require('../controllers/preTradeController');

const {
  shareTrade,
  updateTradeShare,
  revokeTradeShare,
} = require('../controllers/socialShareController');

router.post('/pre-trade-check', protect, preTradeCheck);

router.route('/')
  .get(protect, getTrades)
  .post(protect, checkTradeLimit, createTrade);

router.get('/export-csv', protect, exportTradesCsv);
router.get('/traded-pairs', protect, getTradedPairs);
router.post('/import', protect, csvUpload.single('file'), importTrades);
router.post('/capture-screenshot', protect, requireProFeature('ai_trade_capture'), aiFeaturesLimiter, upload.single('image'), captureTradeFromScreenshot);

router.route('/:id')
  .get(protect, getTradeById)
  .put(protect, updateTrade)
  .delete(protect, deleteTrade);

router.post('/:id/share', protect, shareTrade);
router.patch('/:id/share', protect, updateTradeShare);
router.delete('/:id/share', protect, revokeTradeShare);

router.put('/:id/review', protect, updateTradeReview);

router.use('/:tradeId/screenshots', screenshotRoutes);

module.exports = router;
