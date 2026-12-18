const express = require('express');
const rateLimit = require('express-rate-limit');
const { protect } = require('../middleware/authMiddleware');
const {
  getPendingSurvey,
  submitSurvey,
  snoozeSurvey,
  dismissSurvey,
} = require('../controllers/feedbackSurveyController');

const router = express.Router();

const surveyMutationLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: process.env.NODE_ENV !== 'production' ? 500 : 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Too many survey requests. Please try again in a few minutes.' },
});

router.use(protect);

router.get('/pending', getPendingSurvey);
router.post('/:surveyType/submit', surveyMutationLimiter, submitSurvey);
router.post('/:surveyType/snooze', surveyMutationLimiter, snoozeSurvey);
router.post('/:surveyType/dismiss', surveyMutationLimiter, dismissSurvey);

module.exports = router;
