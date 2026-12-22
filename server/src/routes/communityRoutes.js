const express = require('express');
const { protect } = require('../middleware/authMiddleware');
const {
  requireCommunityEnabled,
  communityPostLimiter,
  communityReplyLimiter,
  communityReactionLimiter,
  communityReportLimiter,
  communityUsernameLimiter,
  communitySearchLimiter,
  communityStreamLimiter,
  getCommunityStatus,
  streamCommunity,
  getMe,
  checkUsername,
  updateMyProfile,
  acceptGuidelines,
  updateMyNotificationPrefs,
  getPublicUserProfile,
  listChannels,
  toggleChannelMute,
  toggleChannelFollow,
  markChannelRead,
  listChannelPosts,
  getDiscoveryFeed,
  createPost,
  getPostById,
  updatePost,
  deletePost,
  togglePostLock,
  togglePostFollow,
  togglePostSave,
  createReply,
  updateReply,
  deleteReply,
  toggleReaction,
  createReport,
  searchCommunity,
  listBlocks,
  blockMember,
  unblockMember,
  suggestMentions,
  getReflectionCandidates,
  previewReflectionCard,
} = require('../controllers/communityController');
const {
  getModerationOverview,
  listReports,
  listReviewQueue,
  decidePendingContribution,
  moderatePost,
  moderateReply,
  moderateMember,
  resolveReport,
  listMembers,
  listModerationAudit,
} = require('../controllers/communityModerationController');

const router = express.Router();

// All Community routes require authentication — no public visitor access in v1
router.use(protect);

// Always-available feature flag check so authenticated UI handles disabled state gracefully
router.get('/status', getCommunityStatus);

// All operational Community routes enforce the server-side feature flag
router.use(requireCommunityEnabled);

// Real-time SSE stream
router.get('/stream', communityStreamLimiter, streamCommunity);

// Identity, profile, guidelines, notification preferences
router.get('/me', getMe);
router.get('/usernames/check', communityUsernameLimiter, checkUsername);
router.patch('/me/profile', communityUsernameLimiter, updateMyProfile);
router.post('/me/guidelines', acceptGuidelines);
router.put('/me/notification-preferences', updateMyNotificationPrefs);

// Privacy-safe public profile
router.get('/users/:username', getPublicUserProfile);

// Mention suggestions
router.get('/mentions/suggest', communitySearchLimiter, suggestMentions);

// Member blocking
router.get('/blocks', listBlocks);
router.post('/blocks', blockMember);
router.delete('/blocks/:username', unblockMember);

// Channels & Discovery Feed
router.get('/feed', getDiscoveryFeed);
router.get('/channels', listChannels);
router.post('/channels/:slug/mute', toggleChannelMute);
router.post('/channels/:slug/follow', toggleChannelFollow);
router.post('/channels/:slug/read', markChannelRead);
router.get('/channels/:slug/posts', listChannelPosts);
router.post('/channels/:slug/posts', communityPostLimiter, createPost);

// Privacy-safe Journal Reflection Card picker & preview (read-only safe DTOs)
router.get('/reflection-candidates', getReflectionCandidates);
router.post('/reflection-preview', communityPostLimiter, previewReflectionCard);

// Search visible Community content
router.get('/search', communitySearchLimiter, searchCommunity);

// Posts & replies
router.get('/posts/:id', getPostById);
router.patch('/posts/:id', communityPostLimiter, updatePost);
router.delete('/posts/:id', deletePost);
router.post('/posts/:id/lock', togglePostLock);
router.post('/posts/:id/follow', togglePostFollow);
router.post('/posts/:id/save', togglePostSave);
router.post('/posts/:id/reactions', communityReactionLimiter, toggleReaction);
router.post('/posts/:id/replies', communityReplyLimiter, createReply);
router.patch('/replies/:id', communityReplyLimiter, updateReply);
router.delete('/replies/:id', deleteReply);

// Reports
router.post('/reports', communityReportLimiter, createReport);

// Dedicated Community Moderation namespace (for assigned Community Moderators + Super Admins)
// Every handler strictly calls assertCanModerate() server-side without granting global Admin rights
router.get('/mod/overview', getModerationOverview);
router.get('/mod/review-queue', listReviewQueue);
router.post('/mod/review-queue/:targetType/:id', decidePendingContribution);
router.get('/mod/reports', listReports);
router.post('/mod/reports/:id/resolve', resolveReport);
router.post('/mod/posts/:id/moderate', moderatePost);
router.post('/mod/replies/:id/moderate', moderateReply);
router.get('/mod/members', listMembers);
router.post('/mod/members/:userId/moderate', moderateMember);
router.get('/mod/audit', listModerationAudit);

module.exports = router;
