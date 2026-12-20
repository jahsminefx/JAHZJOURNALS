const express = require('express');
const { protect } = require('../middleware/authMiddleware');
const {
  getModerationOverview,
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
  seedAdminChannels,
  listModerators,
  assignModeratorRole,
} = require('../controllers/communityModerationController');

const router = express.Router();

// Strictly authenticated; every handler enforces Community moderation or Super Admin permissions server-side
router.use(protect);

// Moderation operations (Super Admin or explicitly assigned Community Moderator)
router.get('/overview', getModerationOverview);
router.get('/reports', listReports);
router.post('/reports/:id/resolve', resolveReport);
router.post('/posts/:id/moderate', moderatePost);
router.post('/replies/:id/moderate', moderateReply);
router.get('/members', listMembers);
router.post('/members/:userId/moderate', moderateMember);
router.get('/audit', listModerationAudit);

// Super Admin-only configuration, channels & moderator assignment
router.get('/settings', getAdminCommunitySettings);
router.put('/settings', updateAdminCommunitySettings);
router.get('/channels', listAdminChannels);
router.post('/channels', createAdminChannel);
router.patch('/channels/:id', updateAdminChannel);
router.post('/channels/seed-defaults', seedAdminChannels);
router.get('/moderators', listModerators);
router.post('/moderators', assignModeratorRole);

module.exports = router;
