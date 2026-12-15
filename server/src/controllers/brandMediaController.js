const brandMediaService = require('../services/brandMediaService');

/**
 * GET /api/admin/brand-social
 * Super Admin only: returns editable central official social links and feature page video settings.
 */
exports.getAdminBrandSocialConfig = async (req, res) => {
  try {
    const data = await brandMediaService.getAdminBrandMediaState();
    return res.json({
      success: true,
      ...data,
    });
  } catch (error) {
    console.error('[BrandMedia Controller] Get config error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to load Brand & Social Links settings.',
    });
  }
};

/**
 * PUT /api/admin/brand-social
 * Super Admin only: validates and updates official social media channel URLs (YouTube, TikTok, X, Instagram).
 */
exports.updateAdminBrandSocialLinks = async (req, res) => {
  try {
    const result = await brandMediaService.updateBrandSocialLinks({
      payload: req.body,
      actorId: req.user.id,
      actorEmail: req.user.email,
      actorName: req.user.name,
      ipAddress: req.ip,
    });

    return res.json({
      success: true,
      message: 'Official Brand & Social Links saved successfully.',
      ...result,
    });
  } catch (error) {
    if (error.statusCode === 400) {
      const firstErr = error.validationErrors ? Object.values(error.validationErrors)[0] : error.message;
      return res.status(400).json({
        success: false,
        message: firstErr || 'Invalid social link configuration.',
        errors: error.validationErrors || {},
      });
    }
    console.error('[BrandMedia Controller] Update social links error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to save official social links.',
    });
  }
};

/**
 * PUT /api/admin/brand-social/videos
 * Super Admin only: validates and updates optional YouTube embed videos for feature pages.
 */
exports.updateAdminFeaturePageVideos = async (req, res) => {
  try {
    const result = await brandMediaService.updateFeaturePageVideos({
      payload: req.body,
      actorId: req.user.id,
      actorEmail: req.user.email,
      actorName: req.user.name,
      ipAddress: req.ip,
    });

    return res.json({
      success: true,
      message: 'Feature page YouTube videos saved successfully.',
      ...result,
    });
  } catch (error) {
    if (error.statusCode === 400) {
      const firstErr = error.validationErrors ? Object.values(error.validationErrors)[0] : error.message;
      return res.status(400).json({
        success: false,
        message: firstErr || 'Invalid feature page video configuration.',
        errors: error.validationErrors || {},
      });
    }
    console.error('[BrandMedia Controller] Update feature videos error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to save feature page videos.',
    });
  }
};

/**
 * GET /api/admin/brand-social/history
 * Super Admin only: returns audit trail of who changed what link/video and when.
 */
exports.getAdminBrandSocialHistory = async (req, res) => {
  try {
    const history = await brandMediaService.getBrandMediaAuditHistory(req.query.limit);
    return res.json({
      success: true,
      history,
    });
  } catch (error) {
    console.error('[BrandMedia Controller] Get history error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to load Brand & Social Links audit history.',
    });
  }
};

/**
 * GET /api/public/brand-media
 * Public read-only endpoint returning only enabled, validated social channels and feature page videos.
 */
exports.getPublicBrandMedia = async (req, res) => {
  try {
    const data = await brandMediaService.getPublicBrandMedia();
    res.setHeader('Cache-Control', 'public, max-age=15');
    return res.json({
      success: true,
      ...data,
    });
  } catch (error) {
    console.error('[BrandMedia Controller] Public fetch error:', error);
    return res.status(500).json({
      success: false,
      socialLinks: [],
      socialByPlatform: {},
      featureVideos: {},
    });
  }
};
