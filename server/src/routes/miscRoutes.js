const express = require('express');
const rateLimit = require('express-rate-limit');
const router = express.Router();
const { protect, optionalProtect } = require('../middleware/authMiddleware');
const { requireFeature, requireProFeature } = require('../middleware/subscriptionGate');
const {
  getDashboardAnalytics,
  getPerformanceAnalytics,
  getSummaryAnalytics,
  getEquityCurve,
  getDrawdown,
  getRiskReward,
  getMonthlyMatrix,
  getPerformanceCalendar,
  getTradeFrequency,
} = require('../controllers/analyticsController');
const { deleteScreenshot } = require('../controllers/screenshotController');
const {
  createContactMessage,
  getMySupportThread,
  getUserSupportThreads,
  getUserSupportThreadById,
  postUserReply,
  postSupportMessage,
  createSupportTicket,
  getMySupportTickets,
} = require('../controllers/contactController');
const {
  getWeeklyReviews,
  generateWeeklyReview,
  getWeeklyReviewById,
  updateWeeklyReview,
} = require('../controllers/weeklyReviewController');
const {
  getRules,
  createRule,
  createRulesBulk,
  getRuleById,
  updateRule,
  updateRuleStatus,
  deleteRule,
  logEmotion,
  updateEmotion,
  deleteEmotion,
  logViolation,
  updateViolation,
  deleteViolation,
  createAiTradeReview,
  getAiTradeReview,
  createUserFeedback,
} = require('../controllers/miscController');
const {
  subscribeNewsletter,
  submitBlogFeedback,
  getPublicBlogPosts,
  getPublicBlogPostBySlug,
  markBlogPostAsRead,
} = require('../controllers/blogController');
const { getPublicBrandMedia } = require('../controllers/brandMediaController');
const { getPublicFxRates, getPublicMarketQuote } = require('../controllers/marketDataController');

const marketFeedLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Too many market data requests. Please try again shortly.' },
});

const contactLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Too many contact submissions. Please try again later.' },
});

const newsletterLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many subscription requests. Please try again later.' },
});

const blogFeedbackLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many feedback submissions. Please try again later.' },
});

router.get('/rules', protect, getRules);
router.post('/rules', protect, createRule);
router.post('/rules/bulk', protect, createRulesBulk);
router.get('/rules/:id', protect, getRuleById);
router.put('/rules/:id', protect, updateRule);
router.delete('/rules/:id', protect, deleteRule);
router.patch('/rules/:id/status', protect, updateRuleStatus);

router.post('/trades/:id/emotions', protect, requireFeature('emotionTracking', 'STARTER'), logEmotion);
router.put('/emotions/:id', protect, requireFeature('emotionTracking', 'STARTER'), updateEmotion);
router.delete('/emotions/:id', protect, requireFeature('emotionTracking', 'STARTER'), deleteEmotion);

router.post('/trades/:id/violations', protect, logViolation);
router.put('/violations/:id', protect, updateViolation);
router.delete('/violations/:id', protect, deleteViolation);

router.delete('/screenshots/:id', protect, deleteScreenshot);

router.get('/analytics/dashboard', protect, getDashboardAnalytics);
router.get('/analytics/performance', protect, getPerformanceAnalytics);
router.get('/analytics/summary', protect, getSummaryAnalytics);
router.get('/analytics/equity-curve', protect, getEquityCurve);
router.get('/analytics/drawdown', protect, requireProFeature('analytics'), getDrawdown);
router.get('/analytics/risk-reward', protect, requireProFeature('analytics'), getRiskReward);
router.get('/analytics/monthly-matrix', protect, getMonthlyMatrix);
router.get('/analytics/calendar', protect, getPerformanceCalendar);
router.get('/analytics/frequency', protect, getTradeFrequency);

router.get('/weekly-reviews', protect, getWeeklyReviews);
router.post('/weekly-reviews/generate', protect, generateWeeklyReview);
router.get('/weekly-reviews/:id', protect, getWeeklyReviewById);
router.put('/weekly-reviews/:id', protect, updateWeeklyReview);

router.post('/contact-messages', contactLimiter, optionalProtect, createContactMessage);
router.get('/announcements', optionalProtect, require('../controllers/announcementController').getUserAnnouncements);
router.post('/announcements/:id/dismiss', protect, require('../controllers/announcementController').dismissUserAnnouncement);
router.get('/support/my-thread', protect, getMySupportThread);
router.post('/support/message', protect, postSupportMessage);
router.get('/support/threads', protect, getUserSupportThreads);
router.get('/support/threads/:id', protect, getUserSupportThreadById);
router.post('/support/threads/:id/reply', protect, postUserReply);
router.post('/support/tickets', protect, createSupportTicket);
router.get('/support/tickets/my', protect, getMySupportTickets);

router.post('/automated/trades/:id/review', protect, createAiTradeReview);
router.get('/automated/trades/:tradeId/review', protect, getAiTradeReview);
router.post('/ai/trades/:id/review', protect, createAiTradeReview);
router.get('/ai/trades/:tradeId/review', protect, getAiTradeReview);

// Public Blog Content & Reader Engagement Endpoints
router.get('/blog/posts', getPublicBlogPosts);
router.get('/blog/posts/:slug', optionalProtect, getPublicBlogPostBySlug);
router.post('/blog/posts/:slug/read', optionalProtect, markBlogPostAsRead);
router.post('/newsletter/subscribe', newsletterLimiter, subscribeNewsletter);
router.post('/blog/feedback', blogFeedbackLimiter, submitBlogFeedback);
router.get('/public/brand-media', getPublicBrandMedia);
router.get('/fx/rates', marketFeedLimiter, getPublicFxRates);
router.get('/market-data/quote', marketFeedLimiter, getPublicMarketQuote);

// Phase 10: Pre-Beta Hardening Native Feedback Hooks
router.post('/feedback', protect, createUserFeedback);

router.get('/reports', protect, requireProFeature('pdf_reports'), (req, res) => res.json([]));


// Tier Early-Access Waitlists (Pro Sync & Mega Academy)
const { getWaitlistCounts, joinWaitlist } = require('../controllers/waitlistController');
router.get('/waitlist/counts', getWaitlistCounts);
router.post('/waitlist/join', optionalProtect, joinWaitlist);

module.exports = router;
