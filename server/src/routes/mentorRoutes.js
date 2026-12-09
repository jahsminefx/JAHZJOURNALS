const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/authMiddleware');
const { requireMentorPlan, checkTradeLimit } = require('../middleware/subscriptionGate');
const { requireCohortDiscussionsEnabled } = require('../config/featureFlags');
const upload = require('../middleware/uploadMiddleware');
const {
  createGroup,
  updateGroup,
  getMyGroups,
  deleteGroup,
  removeStudent,
  getStudentEnrolledCohorts,
  leaveCohort,
  inviteStudent,
  getGroupInvitations,
  resendInvitation,
  revokeInvitation,
  getInvitationDetails,
  acceptInvitation,
  getPublicGroupInfo,
  joinGroup,
  checkoutPaidGroup,
  verifyCohortEnrollment,
  getStudentTrades,
  addTradeFeedback,
  replyToTradeFeedback,
  toggleFeedbackResolved,
  deleteTradeFeedback,
  createAssignment,
  updateAssignment,
  getGroupAssignments,
  submitAssignment,
  withdrawAssignmentSubmission,
  reviewAssignmentSubmission,
  draftMentorSummary,
  sendMentorSummary,
  getCoachingSummaries,
  getCohortAnalytics,
  getPayoutSettings,
  updatePayoutSettings,
  uploadMentorLogo
} = require('../controllers/mentorController');

// --- Cohort Management (Mentor Workspace) ---
router.post('/groups', protect, requireMentorPlan, createGroup);
router.get('/groups', protect, requireMentorPlan, getMyGroups);
router.put('/groups/:groupId', protect, requireMentorPlan, updateGroup);
router.delete('/groups/:groupId', protect, requireMentorPlan, deleteGroup);
router.delete('/groups/:groupId/students/:studentId', protect, requireMentorPlan, removeStudent);
router.get('/groups/:groupId/analytics', protect, requireMentorPlan, getCohortAnalytics);

// --- Student Cohort Hub (Student-Facing) ---
router.get('/my-cohorts', protect, getStudentEnrolledCohorts);
router.post('/cohorts/:groupId/leave', protect, leaveCohort);

// --- Invitations ---
router.post('/groups/:groupId/invite', protect, requireMentorPlan, inviteStudent);
router.get('/groups/:groupId/invitations', protect, requireMentorPlan, getGroupInvitations);
router.post('/invitations/:invitationId/resend', protect, requireMentorPlan, resendInvitation);
router.post('/invitations/:invitationId/revoke', protect, requireMentorPlan, revokeInvitation);
router.get('/invitations/details/:token', getInvitationDetails);
router.post('/invitations/:token/accept', protect, acceptInvitation);

// --- Public Info & Enrollment ---
router.get('/groups/:groupId/public-info', getPublicGroupInfo);
router.post('/groups/:groupId/join', protect, joinGroup);
router.post('/groups/:groupId/checkout', protect, checkoutPaidGroup);
router.post('/groups/:groupId/verify-enrollment', protect, verifyCohortEnrollment);
router.post('/cohorts/:groupId/verify-enrollment', protect, verifyCohortEnrollment);

// --- Student Journal Review (Protected by requireMentorPlan & Privacy Scoping) ---
router.get('/students/:studentId/trades', protect, requireMentorPlan, getStudentTrades);

// --- Feedback Workflow (Two-Way) ---
router.post('/trades/:tradeId/feedback', protect, requireMentorPlan, addTradeFeedback);
router.post('/trades/:tradeId/feedback/:feedbackId/reply', protect, replyToTradeFeedback);
router.put('/trades/:tradeId/feedback/:feedbackId/resolve', protect, requireMentorPlan, toggleFeedbackResolved);
router.delete('/trades/:tradeId/feedback/:feedbackId', protect, requireMentorPlan, deleteTradeFeedback);

// --- Assignments & Tasks ---
router.post('/groups/:groupId/assignments', protect, requireMentorPlan, createAssignment);
router.put('/assignments/:assignmentId', protect, requireMentorPlan, updateAssignment);
router.get('/groups/:groupId/assignments', protect, getGroupAssignments);
router.post('/assignments/:assignmentId/submit', protect, submitAssignment);
router.delete('/assignments/:assignmentId/submission', protect, withdrawAssignmentSubmission);
router.post('/assignments/submissions/:submissionId/review', protect, requireMentorPlan, reviewAssignmentSubmission);

// --- Independent Coaching Summaries ---
router.post('/students/:studentId/draft-summary', protect, requireMentorPlan, draftMentorSummary);
router.post('/students/:studentId/send-summary', protect, requireMentorPlan, sendMentorSummary);
router.get('/students/:studentId/coaching-summaries', protect, getCoachingSummaries);

const {
  createTradeShare,
  updateTradeShare,
  deleteTradeShare,
  getMentorTradeShares,
  createAnnouncement,
  getMentorAnnouncements,
  getAnnouncementDetail,
  updateAnnouncement,
  deleteAnnouncement,
  shareStudentTradeWithCohort,
  updateStudentTradeShare,
  withdrawStudentTradeShare,
  getCohortStudentTradeShares,
  getStudentFeed,
  getTradeShareDetail,
  logSharedTradeToStudentJournal,
  markFeedItemRead,
  getMyStudentReviews,
  getMyAcademiesOverview,
  getDirectChatThreads,
  getDirectMessages,
  sendDirectMessage
} = require('../controllers/cohortSharingController');

// --- Payout & Branding Settings ---
router.get('/payout-settings', protect, requireMentorPlan, getPayoutSettings);
router.put('/payout-settings', protect, requireMentorPlan, updatePayoutSettings);
router.post('/upload-logo', protect, requireMentorPlan, upload.single('logo'), uploadMentorLogo);

// --- Mentor-to-Cohort Trade Sharing & Announcements (Mentor Workspace) ---
router.post('/cohort-trade-shares', protect, requireMentorPlan, createTradeShare);
router.get('/cohort-trade-shares', protect, requireMentorPlan, getMentorTradeShares);
router.put('/cohort-trade-shares/:id', protect, requireMentorPlan, updateTradeShare);
router.delete('/cohort-trade-shares/:id', protect, requireMentorPlan, deleteTradeShare);

router.post('/cohort-announcements', protect, requireMentorPlan, createAnnouncement);
router.get('/cohort-announcements', protect, requireMentorPlan, getMentorAnnouncements);
router.get('/cohort-announcements/:id', protect, getAnnouncementDetail);
router.put('/cohort-announcements/:id', protect, requireMentorPlan, updateAnnouncement);
router.delete('/cohort-announcements/:id', protect, requireMentorPlan, deleteAnnouncement);

// --- Student-to-Mentor Cohort Trade Sharing ---
router.post('/cohorts/:groupId/share-trade', protect, shareStudentTradeWithCohort);
router.get('/cohorts/:groupId/student-trade-shares', protect, getCohortStudentTradeShares);
router.put('/student-trade-shares/:id', protect, updateStudentTradeShare);
router.delete('/student-trade-shares/:id', protect, withdrawStudentTradeShare);

// --- Student Academy Hub & Centralized Feeds ---
router.get('/student-feed', protect, getStudentFeed);
router.get('/cohort-trade-shares/:id', protect, getTradeShareDetail);
router.post('/cohort-trade-shares/:id/log-to-journal', protect, checkTradeLimit, logSharedTradeToStudentJournal);
router.post('/feed/:itemType/:itemId/read', protect, markFeedItemRead);
router.get('/my-reviews', protect, getMyStudentReviews);
router.get('/my-academies-overview', protect, getMyAcademiesOverview);

// --- Direct 1-on-1 Mentor <-> Student Coaching Chat ---
router.get('/chat/threads', protect, getDirectChatThreads);
router.get('/groups/:groupId/students/:studentId/messages', protect, getDirectMessages);
router.post('/groups/:groupId/students/:studentId/messages', protect, sendDirectMessage);

// --- Academy Cohort Discussions (v1, feature-flagged & moderated) ---
const {
  discussionWriteLimiter,
  discussionReportLimiter,
  getDiscussionWorkspace,
  updateDiscussionSettings,
  getThreadDetail,
  createThread,
  updateThread,
  moderateThread,
  deleteOwnThread,
  createReply,
  updateReply,
  moderateReply,
  deleteOwnReply,
  createReport,
  listReports,
  resolveReport,
  listMutes,
  muteStudent,
  unmuteStudent,
  listModerationLogs,
} = require('../controllers/cohortDiscussionController');

router.get('/cohorts/:groupId/discussions', protect, requireCohortDiscussionsEnabled, getDiscussionWorkspace);
router.put('/cohorts/:groupId/discussions/settings', protect, requireCohortDiscussionsEnabled, updateDiscussionSettings);
router.get('/cohorts/:groupId/discussions/threads/:threadId', protect, requireCohortDiscussionsEnabled, getThreadDetail);
router.post('/cohorts/:groupId/discussions/threads', protect, requireCohortDiscussionsEnabled, discussionWriteLimiter, createThread);
router.put('/cohorts/:groupId/discussions/threads/:threadId', protect, requireCohortDiscussionsEnabled, discussionWriteLimiter, updateThread);
router.post('/cohorts/:groupId/discussions/threads/:threadId/moderate', protect, requireCohortDiscussionsEnabled, moderateThread);
router.delete('/cohorts/:groupId/discussions/threads/:threadId', protect, requireCohortDiscussionsEnabled, deleteOwnThread);
router.post('/cohorts/:groupId/discussions/threads/:threadId/replies', protect, requireCohortDiscussionsEnabled, discussionWriteLimiter, createReply);
router.put('/cohorts/:groupId/discussions/replies/:replyId', protect, requireCohortDiscussionsEnabled, discussionWriteLimiter, updateReply);
router.post('/cohorts/:groupId/discussions/replies/:replyId/moderate', protect, requireCohortDiscussionsEnabled, moderateReply);
router.delete('/cohorts/:groupId/discussions/replies/:replyId', protect, requireCohortDiscussionsEnabled, deleteOwnReply);
router.post('/cohorts/:groupId/discussions/reports', protect, requireCohortDiscussionsEnabled, discussionReportLimiter, createReport);
router.get('/cohorts/:groupId/discussions/reports', protect, requireCohortDiscussionsEnabled, listReports);
router.put('/cohorts/:groupId/discussions/reports/:reportId', protect, requireCohortDiscussionsEnabled, resolveReport);
router.get('/cohorts/:groupId/discussions/mutes', protect, requireCohortDiscussionsEnabled, listMutes);
router.post('/cohorts/:groupId/discussions/mutes', protect, requireCohortDiscussionsEnabled, muteStudent);
router.delete('/cohorts/:groupId/discussions/mutes/:studentId', protect, requireCohortDiscussionsEnabled, unmuteStudent);
router.get('/cohorts/:groupId/discussions/moderation-logs', protect, requireCohortDiscussionsEnabled, listModerationLogs);

module.exports = router;
