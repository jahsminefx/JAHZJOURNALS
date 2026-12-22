const express = require('express');
const { protect } = require('../middleware/authMiddleware');
const {
  getModerationOverview,
  listReviewQueue,
  decidePendingContribution,
  listReports,
  moderatePost,
  moderateReply,
  moderateMember,
  resolveReport,
  listMembers,
  listModerationAudit,
  getAdminCommunitySettings,
  updateAdminCommunitySettings,
  listAdminChannels,
  createAdminChannel,
  updateAdminChannel,
  archiveAdminChannel,
  reorderAdminChannels,
  seedAdminChannels,
  seedOfficialWelcomePost,
  listBetaAllowlist,
  addBetaAllowlistMember,
  removeBetaAllowlistMember,
  listModerators,
  assignModeratorRole,
} = require('../controllers/communityModerationController');

const router = express.Router();

// Strictly authenticated; every handler enforces Community moderation or Super Admin permissions server-side
router.use(protect);

// Moderation operations (Super Admin or explicitly assigned Community Moderator)
router.get('/overview', getModerationOverview);
router.get('/review-queue', listReviewQueue);
router.post('/review-queue/:targetType/:id', decidePendingContribution);
router.get('/reports', listReports);
router.post('/reports/:id/resolve', resolveReport);
router.post('/posts/:id/moderate', moderatePost);
router.post('/replies/:id/moderate', moderateReply);
router.get('/members', listMembers);
router.post('/members/:userId/moderate', moderateMember);
router.get('/audit', listModerationAudit);

// Super Admin-only configuration, channels, beta allowlist & moderator assignment
router.get('/settings', getAdminCommunitySettings);
router.put('/settings', updateAdminCommunitySettings);
router.get('/channels', listAdminChannels);
router.post('/channels', createAdminChannel);
router.post('/channels/reorder', reorderAdminChannels);
router.patch('/channels/:id', updateAdminChannel);
router.delete('/channels/:id', archiveAdminChannel);
router.post('/channels/seed-defaults', seedAdminChannels);
router.post('/seed-welcome', seedOfficialWelcomePost);
router.get('/beta-allowlist', listBetaAllowlist);
router.post('/beta-allowlist', addBetaAllowlistMember);
router.delete('/beta-allowlist/:id', removeBetaAllowlistMember);
router.get('/moderators', listModerators);
router.post('/moderators', assignModeratorRole);

module.exports = router;
