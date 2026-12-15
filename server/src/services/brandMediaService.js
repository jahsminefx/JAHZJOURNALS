const prisma = require('../config/prisma');
const { logAudit } = require('./auditService');
const {
  ALLOWED_SOCIAL_PLATFORMS,
  SOCIAL_PLATFORM_META,
  ALLOWED_FEATURE_VIDEO_PAGES,
  FEATURE_VIDEO_PAGE_META,
  YOUTUBE_VIDEO_ID_REGEX,
  createDefaultSocialLinks,
  createDefaultFeaturePageVideos,
  validateSocialPlatformUrl,
  parseYouTubeVideoUrl,
  validateBrandSocialLinksPayload,
  validateFeaturePageVideosPayload,
} = require('../utils/brandMediaValidation');

const BRAND_SOCIAL_LINKS_KEY = 'BRAND_SOCIAL_LINKS';
const FEATURE_PAGE_VIDEOS_KEY = 'FEATURE_PAGE_VIDEOS';

const CACHE_TTL_MS = 60 * 1000;
let mediaCache = null;
let mediaCacheExpiresAt = 0;

function invalidateBrandMediaCache() {
  mediaCache = null;
  mediaCacheExpiresAt = 0;
}

function sanitizeStoredSocialLinks(raw) {
  const defaults = createDefaultSocialLinks();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return defaults;

  const clean = {};
  for (const platform of ALLOWED_SOCIAL_PLATFORMS) {
    const entry = raw[platform];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      clean[platform] = { ...defaults[platform] };
      continue;
    }
    const rawUrl = typeof entry.url === 'string' ? entry.url.trim() : '';
    const check = rawUrl ? validateSocialPlatformUrl(platform, rawUrl) : null;
    clean[platform] = {
      url: check && check.valid ? check.normalizedUrl : '',
      enabled: Boolean(entry.enabled && check && check.valid),
    };
  }
  return clean;
}

function sanitizeStoredFeatureVideos(raw) {
  const defaults = createDefaultFeaturePageVideos();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return defaults;

  const clean = {};
  for (const pageKey of ALLOWED_FEATURE_VIDEO_PAGES) {
    const entry = raw[pageKey];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      clean[pageKey] = { ...defaults[pageKey] };
      continue;
    }
    const rawUrl = typeof entry.youtubeUrl === 'string' ? entry.youtubeUrl.trim() : '';
    const parsed = rawUrl ? parseYouTubeVideoUrl(rawUrl) : null;
    const videoId = parsed && parsed.valid
      ? parsed.videoId
      : (YOUTUBE_VIDEO_ID_REGEX.test(entry.videoId || '') ? entry.videoId : null);

    clean[pageKey] = {
      enabled: Boolean(entry.enabled && videoId),
      youtubeUrl: parsed && parsed.valid ? parsed.canonicalUrl : (videoId ? `https://www.youtube.com/watch?v=${videoId}` : ''),
      videoId,
      title: typeof entry.title === 'string' ? entry.title.trim().slice(0, 140) : '',
      caption: typeof entry.caption === 'string' ? entry.caption.trim().slice(0, 300) : '',
    };
  }
  return clean;
}

async function getRawBrandMediaConfigs() {
  const rows = await prisma.systemConfig.findMany({
    where: { key: { in: [BRAND_SOCIAL_LINKS_KEY, FEATURE_PAGE_VIDEOS_KEY] } },
    select: { key: true, value: true, updatedAt: true, updatedBy: true },
  });

  const socialRow = rows.find((r) => r.key === BRAND_SOCIAL_LINKS_KEY) || null;
  const videoRow = rows.find((r) => r.key === FEATURE_PAGE_VIDEOS_KEY) || null;

  return {
    socialLinks: sanitizeStoredSocialLinks(socialRow?.value),
    featureVideos: sanitizeStoredFeatureVideos(videoRow?.value),
    meta: {
      socialUpdatedAt: socialRow?.updatedAt || null,
      socialUpdatedBy: socialRow?.updatedBy || null,
      videosUpdatedAt: videoRow?.updatedAt || null,
      videosUpdatedBy: videoRow?.updatedBy || null,
    },
  };
}

function buildSocialChangesDiff(beforeLinks, afterLinks) {
  const changes = [];
  for (const platform of ALLOWED_SOCIAL_PLATFORMS) {
    const prev = beforeLinks[platform] || { url: '', enabled: false };
    const next = afterLinks[platform] || { url: '', enabled: false };
    if (prev.url !== next.url || Boolean(prev.enabled) !== Boolean(next.enabled)) {
      changes.push({
        field: platform,
        label: SOCIAL_PLATFORM_META[platform].label,
        before: { url: prev.url || '', enabled: Boolean(prev.enabled) },
        after: { url: next.url || '', enabled: Boolean(next.enabled) },
      });
    }
  }
  return changes;
}

function buildFeatureVideoChangesDiff(beforeVideos, afterVideos) {
  const changes = [];
  for (const pageKey of ALLOWED_FEATURE_VIDEO_PAGES) {
    const prev = beforeVideos[pageKey] || { enabled: false, youtubeUrl: '', videoId: null, title: '', caption: '' };
    const next = afterVideos[pageKey] || { enabled: false, youtubeUrl: '', videoId: null, title: '', caption: '' };
    if (
      Boolean(prev.enabled) !== Boolean(next.enabled) ||
      (prev.youtubeUrl || '') !== (next.youtubeUrl || '') ||
      (prev.title || '') !== (next.title || '') ||
      (prev.caption || '') !== (next.caption || '')
    ) {
      changes.push({
        field: pageKey,
        label: FEATURE_VIDEO_PAGE_META[pageKey].label,
        before: {
          enabled: Boolean(prev.enabled),
          youtubeUrl: prev.youtubeUrl || '',
          videoId: prev.videoId || null,
          title: prev.title || '',
          caption: prev.caption || '',
        },
        after: {
          enabled: Boolean(next.enabled),
          youtubeUrl: next.youtubeUrl || '',
          videoId: next.videoId || null,
          title: next.title || '',
          caption: next.caption || '',
        },
      });
    }
  }
  return changes;
}

async function getAdminBrandMediaState() {
  const configs = await getRawBrandMediaConfigs();
  return {
    socialLinks: configs.socialLinks,
    featureVideos: configs.featureVideos,
    meta: configs.meta,
  };
}

async function updateBrandSocialLinks({ payload, actorId, actorEmail, actorName, ipAddress }) {
  const current = await getRawBrandMediaConfigs();
  const validation = validateBrandSocialLinksPayload(payload, current.socialLinks);
  if (!validation.valid) {
    const err = new Error('Validation failed for official social media links.');
    err.statusCode = 400;
    err.validationErrors = validation.errors;
    throw err;
  }

  const nextLinks = validation.normalized;
  const changes = buildSocialChangesDiff(current.socialLinks, nextLinks);

  const saved = await prisma.systemConfig.upsert({
    where: { key: BRAND_SOCIAL_LINKS_KEY },
    update: { value: nextLinks, updatedBy: actorId },
    create: { key: BRAND_SOCIAL_LINKS_KEY, value: nextLinks, updatedBy: actorId },
  });

  invalidateBrandMediaCache();

  await logAudit({
    adminId: actorId,
    action: 'BRAND_SOCIAL_LINKS_UPDATED',
    resource: 'SystemConfig',
    resourceId: BRAND_SOCIAL_LINKS_KEY,
    oldValue: current.socialLinks,
    newValue: {
      links: nextLinks,
      changes,
      actorEmail: actorEmail || null,
      actorName: actorName || null,
    },
    ipAddress: ipAddress || null,
  });

  return {
    socialLinks: sanitizeStoredSocialLinks(saved.value),
    changes,
    updatedAt: saved.updatedAt,
  };
}

async function updateFeaturePageVideos({ payload, actorId, actorEmail, actorName, ipAddress }) {
  const current = await getRawBrandMediaConfigs();
  const validation = validateFeaturePageVideosPayload(payload, current.featureVideos);
  if (!validation.valid) {
    const err = new Error('Validation failed for feature page YouTube videos.');
    err.statusCode = 400;
    err.validationErrors = validation.errors;
    throw err;
  }

  const nextVideos = validation.normalized;
  const changes = buildFeatureVideoChangesDiff(current.featureVideos, nextVideos);

  const saved = await prisma.systemConfig.upsert({
    where: { key: FEATURE_PAGE_VIDEOS_KEY },
    update: { value: nextVideos, updatedBy: actorId },
    create: { key: FEATURE_PAGE_VIDEOS_KEY, value: nextVideos, updatedBy: actorId },
  });

  invalidateBrandMediaCache();

  await logAudit({
    adminId: actorId,
    action: 'FEATURE_PAGE_VIDEOS_UPDATED',
    resource: 'SystemConfig',
    resourceId: FEATURE_PAGE_VIDEOS_KEY,
    oldValue: current.featureVideos,
    newValue: {
      videos: nextVideos,
      changes,
      actorEmail: actorEmail || null,
      actorName: actorName || null,
    },
    ipAddress: ipAddress || null,
  });

  return {
    featureVideos: sanitizeStoredFeatureVideos(saved.value),
    changes,
    updatedAt: saved.updatedAt,
  };
}

async function getBrandMediaAuditHistory(limit = 50) {
  const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 100);
  const logs = await prisma.auditLog.findMany({
    where: {
      action: { in: ['BRAND_SOCIAL_LINKS_UPDATED', 'FEATURE_PAGE_VIDEOS_UPDATED'] },
    },
    orderBy: { createdAt: 'desc' },
    take: safeLimit,
  });

  const adminIds = Array.from(new Set(logs.map((l) => l.adminId).filter(Boolean)));
  const admins = adminIds.length > 0
    ? await prisma.user.findMany({
        where: { id: { in: adminIds } },
        select: { id: true, name: true, email: true, role: true },
      })
    : [];
  const adminMap = new Map(admins.map((a) => [a.id, a]));

  return logs.map((log) => {
    let parsedOld = null;
    let parsedNew = null;
    try {
      parsedOld = log.oldValue ? JSON.parse(log.oldValue) : null;
    } catch {
      parsedOld = log.oldValue;
    }
    try {
      parsedNew = log.newValue ? JSON.parse(log.newValue) : null;
    } catch {
      parsedNew = log.newValue;
    }
    const actor = log.adminId ? adminMap.get(log.adminId) : null;
    return {
      id: log.id,
      action: log.action,
      resourceId: log.resourceId,
      createdAt: log.createdAt,
      ipAddress: log.ipAddress,
      actor: actor
        ? { id: actor.id, name: actor.name, email: actor.email, role: actor.role }
        : {
            id: log.adminId || null,
            name: parsedNew?.actorName || 'Super Admin',
            email: parsedNew?.actorEmail || null,
            role: 'SUPER_ADMIN',
          },
      changes: Array.isArray(parsedNew?.changes) ? parsedNew.changes : [],
      oldValue: parsedOld,
      newValue: parsedNew,
    };
  });
}

async function getPublicBrandMedia() {
  const now = Date.now();
  if (mediaCache && now < mediaCacheExpiresAt) {
    return mediaCache;
  }

  const { socialLinks: storedSocial, featureVideos: storedVideos } = await getRawBrandMediaConfigs();

  const socialLinks = [];
  const socialByPlatform = {};

  for (const platform of ALLOWED_SOCIAL_PLATFORMS) {
    const entry = storedSocial[platform];
    if (!entry || !entry.enabled || !entry.url) continue;

    const check = validateSocialPlatformUrl(platform, entry.url);
    if (!check.valid) continue;

    const publicItem = {
      id: platform,
      label: SOCIAL_PLATFORM_META[platform].label,
      url: check.normalizedUrl,
    };
    socialLinks.push(publicItem);
    socialByPlatform[platform] = publicItem;
  }

  const featureVideos = {};
  for (const pageKey of ALLOWED_FEATURE_VIDEO_PAGES) {
    const entry = storedVideos[pageKey];
    if (!entry || !entry.enabled || !entry.videoId || !YOUTUBE_VIDEO_ID_REGEX.test(entry.videoId)) {
      continue;
    }
    featureVideos[pageKey] = {
      id: pageKey,
      videoId: entry.videoId,
      url: `https://www.youtube.com/watch?v=${entry.videoId}`,
      embedUrl: `https://www.youtube-nocookie.com/embed/${entry.videoId}?rel=0&modestbranding=1`,
      thumbnailUrl: `https://i.ytimg.com/vi/${entry.videoId}/hqdefault.jpg`,
      title: entry.title || FEATURE_VIDEO_PAGE_META[pageKey].defaultTitle,
      caption: entry.caption || '',
    };
  }

  const payload = {
    socialLinks,
    socialByPlatform,
    featureVideos,
  };

  mediaCache = payload;
  mediaCacheExpiresAt = now + CACHE_TTL_MS;
  return payload;
}

module.exports = {
  BRAND_SOCIAL_LINKS_KEY,
  FEATURE_PAGE_VIDEOS_KEY,
  invalidateBrandMediaCache,
  getAdminBrandMediaState,
  updateBrandSocialLinks,
  updateFeaturePageVideos,
  getBrandMediaAuditHistory,
  getPublicBrandMedia,
};
