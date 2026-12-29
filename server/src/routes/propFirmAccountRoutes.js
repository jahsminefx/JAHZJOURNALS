const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/authMiddleware');
const { requireProFeature, checkAccountLimit } = require('../middleware/subscriptionGate');
const {
  createPropFirm,
  getPropFirm,
  updatePropFirm,
  updatePropFirmAdvancedSettings,
  removePropFirm,
  addPhase,
  getProgress,
  addProgressSnapshot,
  getCompliance,
  advancePhase,
  evaluateTradeRisk,
  getPayouts,
  createPayout,
  updatePayoutStatus,
} = require('../controllers/propFirmAccountController');

// All prop firm routes require authentication
router.use(protect);

// Creating new prop-firm accounts requires both Pro access and available account capacity
router.route('/')
  .post(requireProFeature('prop_firm'), checkAccountLimit, createPropFirm);

// Reading existing prop-firm account records and deleting own accounts remain allowed after downgrade (read-only history)
router.route('/:id')
  .get(getPropFirm)
  .put(requireProFeature('prop_firm'), updatePropFirm)
  .delete(removePropFirm);

// Read-only GET views stay accessible for historical prop-firm records; all mutations & live risk-guard require Pro+
router.route('/:id/compliance')
  .get(getCompliance);

router.route('/:id/advance-phase')
  .post(requireProFeature('prop_firm'), advancePhase);

router.route('/:id/risk-guard')
  .post(requireProFeature('prop_firm'), evaluateTradeRisk);

router.route('/:id/payouts')
  .get(getPayouts)
  .post(requireProFeature('prop_firm'), createPayout);

router.route('/:id/payouts/:payoutId')
  .put(requireProFeature('prop_firm'), updatePayoutStatus);

router.route('/:id/advanced-settings')
  .put(requireProFeature('prop_firm'), updatePropFirmAdvancedSettings);

router.route('/:id/phases')
  .post(requireProFeature('prop_firm'), addPhase);

router.route('/:id/progress')
  .get(getProgress);

router.route('/:id/progress-snapshots')
  .post(requireProFeature('prop_firm'), addProgressSnapshot);

module.exports = router;
