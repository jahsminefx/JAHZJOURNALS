const ALLOWED_SOCIAL_PLATFORMS = Object.freeze(['youtube', 'tiktok', 'x', 'instagram']);

const SOCIAL_PLATFORM_META = Object.freeze({
  youtube: Object.freeze({
    id: 'youtube',
    label: 'YouTube',
    description: 'Official JAHZJOURNALS YouTube channel URL (used in header, footer, contact page & subscribe buttons).',
    allowedHosts: Object.freeze(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be']),
    placeholder: 'https://www.youtube.com/@jahzjournals',
    domainHint: 'youtube.com or youtu.be',
  }),
  tiktok: Object.freeze({
    id: 'tiktok',
    label: 'TikTok',
    description: 'Official JAHZJOURNALS TikTok profile URL.',
    allowedHosts: Object.freeze(['tiktok.com', 'www.tiktok.com', 'm.tiktok.com']),
    placeholder: 'https://www.tiktok.com/@jahzjournals',
    domainHint: 'tiktok.com',
  }),
  x: Object.freeze({
    id: 'x',
    label: 'X',
    description: 'Official JAHZJOURNALS X profile URL.',
    allowedHosts: Object.freeze(['x.com', 'www.x.com', 'mobile.x.com', 'twitter.com', 'www.twitter.com']),
    placeholder: 'https://x.com/jahzjournals',
    domainHint: 'x.com or twitter.com',
  }),
  instagram: Object.freeze({
    id: 'instagram',
    label: 'Instagram',
    description: 'Official JAHZJOURNALS Instagram profile URL.',
    allowedHosts: Object.freeze(['instagram.com', 'www.instagram.com', 'm.instagram.com']),
    placeholder: 'https://www.instagram.com/jahzjournals',
    domainHint: 'instagram.com',
  }),
});

const ALLOWED_FEATURE_VIDEO_PAGES = Object.freeze(['calculator', 'psychology', 'propFirmTracker']);

const FEATURE_VIDEO_PAGE_META = Object.freeze({
  calculator: Object.freeze({
    id: 'calculator',
    label: 'Position-Size Calculator',
    route: '/risk-calculator',
    defaultTitle: 'How to Use the Position Size Calculator',
    description: 'Walkthrough video embedded above the educational guide on the Position Size Calculator page.',
  }),
  psychology: Object.freeze({
    id: 'psychology',
    label: 'Trading Psychology',
    route: '/trading-psychology',
    defaultTitle: 'Master Your Trading Mindset',
    description: 'Mindset and discipline coaching video displayed on the Trading Psychology page.',
  }),
  propFirmTracker: Object.freeze({
    id: 'propFirmTracker',
    label: 'Prop-Firm Tracker',
    route: '/prop-firm-traders',
    defaultTitle: 'Protect Your Funded Account Rules',
    description: 'Challenge drawdown and execution walkthrough video displayed on the Prop-Firm Tracker page.',
  }),
});

const YOUTUBE_VIDEO_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'youtu.be',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
]);

const YOUTUBE_VIDEO_ID_REGEX = /^[A-Za-z0-9_-]{11}$/;

function createDefaultSocialLinks() {
  return {
    youtube: { url: '', enabled: false },
    tiktok: { url: '', enabled: false },
    x: { url: '', enabled: false },
    instagram: { url: '', enabled: false },
  };
}

function createDefaultFeaturePageVideos() {
  return {
    calculator: { enabled: false, youtubeUrl: '', videoId: null, title: '', caption: '' },
    psychology: { enabled: false, youtubeUrl: '', videoId: null, title: '', caption: '' },
    propFirmTracker: { enabled: false, youtubeUrl: '', videoId: null, title: '', caption: '' },
  };
}

/**
 * Validates that a social URL uses HTTPS, contains no credentials or custom ports,
 * matches an official platform domain allowlist, and points to a non-empty path.
 */
function validateSocialPlatformUrl(platform, rawUrl) {
  const meta = SOCIAL_PLATFORM_META[platform];
  if (!meta) {
    return { valid: false, normalizedUrl: '', error: `Unsupported social platform: ${String(platform)}` };
  }

  if (typeof rawUrl !== 'string') {
    return { valid: false, normalizedUrl: '', error: `${meta.label} URL must be a string.` };
  }

  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { valid: false, normalizedUrl: '', error: `${meta.label} URL is empty.` };
  }

  if (trimmed.length > 500 || /\s/.test(trimmed)) {
    return { valid: false, normalizedUrl: '', error: `${meta.label} URL is invalid or exceeds 500 characters.` };
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, normalizedUrl: '', error: `Enter a valid ${meta.label} URL starting with https://.` };
  }

  if (parsed.protocol !== 'https:') {
    return { valid: false, normalizedUrl: '', error: `${meta.label} URL must use https://.` };
  }

  if (parsed.username || parsed.password || parsed.port) {
    return { valid: false, normalizedUrl: '', error: `${meta.label} URL must not include credentials or custom ports.` };
  }

  const hostname = parsed.hostname.toLowerCase();
  if (!meta.allowedHosts.includes(hostname)) {
    return {
      valid: false,
      normalizedUrl: '',
      error: `${meta.label} URL must be on ${meta.domainHint}.`,
    };
  }

  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  if (!cleanPath || cleanPath === '') {
    return {
      valid: false,
      normalizedUrl: '',
      error: `Enter the full ${meta.label} profile or channel URL (e.g. ${meta.placeholder}).`,
    };
  }

  if (platform === 'youtube' && cleanPath.toLowerCase().startsWith('/redirect')) {
    return { valid: false, normalizedUrl: '', error: 'YouTube redirect URLs are not allowed.' };
  }

  const normalizedUrl = `https://${hostname}${cleanPath}${parsed.search}`;
  return { valid: true, normalizedUrl, error: null };
}

/**
 * Parses and strictly validates an individual YouTube video URL (watch?v=, youtu.be/, shorts/, embed/, live/).
 * Returns a privacy-enhanced youtube-nocookie.com embed URL derived exclusively from the validated 11-char ID.
 */
function parseYouTubeVideoUrl(rawUrl) {
  if (typeof rawUrl !== 'string') {
    return { valid: false, videoId: null, canonicalUrl: '', embedUrl: '', thumbnailUrl: '', error: 'YouTube video URL must be a string.' };
  }

  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { valid: false, videoId: null, canonicalUrl: '', embedUrl: '', thumbnailUrl: '', error: 'YouTube video URL is required.' };
  }

  if (trimmed.length > 500 || /\s/.test(trimmed)) {
    return { valid: false, videoId: null, canonicalUrl: '', embedUrl: '', thumbnailUrl: '', error: 'YouTube video URL is invalid.' };
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, videoId: null, canonicalUrl: '', embedUrl: '', thumbnailUrl: '', error: 'Enter a valid YouTube video URL starting with https://.' };
  }

  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) {
    return { valid: false, videoId: null, canonicalUrl: '', embedUrl: '', thumbnailUrl: '', error: 'YouTube video URL must use https:// without credentials or ports.' };
  }

  const hostname = parsed.hostname.toLowerCase();
  if (!YOUTUBE_VIDEO_HOSTS.has(hostname)) {
    return { valid: false, videoId: null, canonicalUrl: '', embedUrl: '', thumbnailUrl: '', error: 'Video URL must be from youtube.com, youtu.be, or youtube-nocookie.com.' };
  }

  const segments = parsed.pathname.split('/').filter(Boolean);
  let candidateId = null;

  if (hostname === 'youtu.be') {
    candidateId = segments[0] || null;
  } else if (segments[0] === 'watch') {
    candidateId = parsed.searchParams.get('v');
  } else if (segments.length >= 2 && ['embed', 'shorts', 'live', 'v'].includes(segments[0])) {
    candidateId = segments[1];
  }

  if (!candidateId || !YOUTUBE_VIDEO_ID_REGEX.test(candidateId)) {
    return {
      valid: false,
      videoId: null,
      canonicalUrl: '',
      embedUrl: '',
      thumbnailUrl: '',
      error: 'Enter a valid YouTube video link (e.g. https://www.youtube.com/watch?v=... or https://youtu.be/...).',
    };
  }

  return {
    valid: true,
    videoId: candidateId,
    canonicalUrl: `https://www.youtube.com/watch?v=${candidateId}`,
    embedUrl: `https://www.youtube-nocookie.com/embed/${candidateId}?rel=0&modestbranding=1`,
    thumbnailUrl: `https://i.ytimg.com/vi/${candidateId}/hqdefault.jpg`,
    error: null,
  };
}

function isLikelyIndividualYouTubeVideoUrl(rawUrl) {
  return Boolean(parseYouTubeVideoUrl(rawUrl).valid);
}

/**
 * Validates and normalizes the central official Brand & Social Links payload using an explicit field allowlist.
 * Unrecognized platform keys or extra properties are stripped.
 */
function validateBrandSocialLinksPayload(rawPayload, existingLinks = null) {
  const source = rawPayload && typeof rawPayload === 'object' && !Array.isArray(rawPayload)
    ? (rawPayload.links && typeof rawPayload.links === 'object' && !Array.isArray(rawPayload.links)
        ? rawPayload.links
        : rawPayload)
    : null;

  if (!source) {
    return {
      valid: false,
      errors: { _form: 'Invalid social links payload.' },
      normalized: null,
    };
  }

  const providedKeys = ALLOWED_SOCIAL_PLATFORMS.filter((platform) => Object.prototype.hasOwnProperty.call(source, platform));
  if (providedKeys.length === 0) {
    return {
      valid: false,
      errors: { _form: 'Provide at least one supported platform (youtube, tiktok, x, instagram).' },
      normalized: null,
    };
  }

  const base = existingLinks && typeof existingLinks === 'object' ? existingLinks : createDefaultSocialLinks();
  const normalized = {};
  const errors = {};

  for (const platform of ALLOWED_SOCIAL_PLATFORMS) {
    if (!Object.prototype.hasOwnProperty.call(source, platform)) {
      const fallback = base[platform] || { url: '', enabled: false };
      normalized[platform] = {
        url: typeof fallback.url === 'string' ? fallback.url : '',
        enabled: Boolean(fallback.enabled),
      };
      continue;
    }

    const entry = source[platform];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      errors[platform] = `Invalid configuration object for ${SOCIAL_PLATFORM_META[platform].label}.`;
      continue;
    }

    const enabled = Boolean(entry.enabled);
    const rawUrl = entry.url === undefined || entry.url === null ? '' : entry.url;
    if (typeof rawUrl !== 'string') {
      errors[platform] = `${SOCIAL_PLATFORM_META[platform].label} URL must be a string.`;
      continue;
    }

    const trimmedUrl = rawUrl.trim();
    if (!trimmedUrl) {
      if (enabled) {
        errors[platform] = `Enter an official ${SOCIAL_PLATFORM_META[platform].label} URL before enabling it.`;
        continue;
      }
      normalized[platform] = { url: '', enabled: false };
      continue;
    }

    const check = validateSocialPlatformUrl(platform, trimmedUrl);
    if (!check.valid) {
      errors[platform] = check.error;
      continue;
    }

    normalized[platform] = {
      url: check.normalizedUrl,
      enabled,
    };
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
    normalized: Object.keys(errors).length === 0 ? normalized : null,
  };
}

/**
 * Validates and normalizes the separate Feature Page YouTube Videos configuration.
 */
function validateFeaturePageVideosPayload(rawPayload, existingVideos = null) {
  const source = rawPayload && typeof rawPayload === 'object' && !Array.isArray(rawPayload)
    ? (rawPayload.videos && typeof rawPayload.videos === 'object' && !Array.isArray(rawPayload.videos)
        ? rawPayload.videos
        : rawPayload)
    : null;

  if (!source) {
    return {
      valid: false,
      errors: { _form: 'Invalid feature page videos payload.' },
      normalized: null,
    };
  }

  const providedKeys = ALLOWED_FEATURE_VIDEO_PAGES.filter((key) => Object.prototype.hasOwnProperty.call(source, key));
  if (providedKeys.length === 0) {
    return {
      valid: false,
      errors: { _form: 'Provide at least one supported feature page video key (calculator, psychology, propFirmTracker).' },
      normalized: null,
    };
  }

  const base = existingVideos && typeof existingVideos === 'object' ? existingVideos : createDefaultFeaturePageVideos();
  const normalized = {};
  const errors = {};

  for (const pageKey of ALLOWED_FEATURE_VIDEO_PAGES) {
    const meta = FEATURE_VIDEO_PAGE_META[pageKey];
    if (!Object.prototype.hasOwnProperty.call(source, pageKey)) {
      const existing = base[pageKey] || { enabled: false, youtubeUrl: '', videoId: null, title: '', caption: '' };
      normalized[pageKey] = {
        enabled: Boolean(existing.enabled && existing.videoId),
        youtubeUrl: typeof existing.youtubeUrl === 'string' ? existing.youtubeUrl : '',
        videoId: YOUTUBE_VIDEO_ID_REGEX.test(existing.videoId || '') ? existing.videoId : null,
        title: typeof existing.title === 'string' ? existing.title.slice(0, 140) : '',
        caption: typeof existing.caption === 'string' ? existing.caption.slice(0, 300) : '',
      };
      continue;
    }

    const entry = source[pageKey];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      errors[pageKey] = `Invalid video object for ${meta.label}.`;
      continue;
    }

    const enabled = Boolean(entry.enabled);
    const rawUrl = entry.youtubeUrl === undefined || entry.youtubeUrl === null
      ? (typeof entry.url === 'string' ? entry.url : '')
      : entry.youtubeUrl;

    if (typeof rawUrl !== 'string') {
      errors[pageKey] = `${meta.label} video URL must be a string.`;
      continue;
    }

    const trimmedUrl = rawUrl.trim();
    const title = typeof entry.title === 'string' ? entry.title.trim().slice(0, 140) : '';
    const caption = typeof entry.caption === 'string' ? entry.caption.trim().slice(0, 300) : '';

    if (!trimmedUrl) {
      if (enabled) {
        errors[pageKey] = `Provide a valid YouTube video URL before enabling ${meta.label}.`;
        continue;
      }
      normalized[pageKey] = {
        enabled: false,
        youtubeUrl: '',
        videoId: null,
        title,
        caption,
      };
      continue;
    }

    const parsed = parseYouTubeVideoUrl(trimmedUrl);
    if (!parsed.valid) {
      errors[pageKey] = `${meta.label}: ${parsed.error}`;
      continue;
    }

    normalized[pageKey] = {
      enabled,
      youtubeUrl: parsed.canonicalUrl,
      videoId: parsed.videoId,
      title,
      caption,
    };
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
    normalized: Object.keys(errors).length === 0 ? normalized : null,
  };
}

/**
 * Validates optional YouTube video metadata attached to an individual BlogPost.
 */
function validateOptionalBlogYoutubeVideo(rawVideo) {
  if (rawVideo === undefined) {
    return { provided: false, valid: true, value: undefined, error: null };
  }

  if (rawVideo === null || rawVideo === '') {
    return { provided: true, valid: true, value: null, error: null };
  }

  let urlCandidate = '';
  let enabled = true;
  let title = '';
  let caption = '';

  if (typeof rawVideo === 'string') {
    urlCandidate = rawVideo.trim();
  } else if (typeof rawVideo === 'object' && !Array.isArray(rawVideo)) {
    const rawUrl = rawVideo.url !== undefined ? rawVideo.url : rawVideo.youtubeUrl;
    if (rawUrl !== undefined && rawUrl !== null && typeof rawUrl !== 'string') {
      return { provided: true, valid: false, value: null, error: 'Blog YouTube video URL must be a string.' };
    }
    urlCandidate = typeof rawUrl === 'string' ? rawUrl.trim() : '';
    enabled = rawVideo.enabled === undefined ? true : Boolean(rawVideo.enabled);
    title = typeof rawVideo.title === 'string' ? rawVideo.title.trim().slice(0, 140) : '';
    caption = typeof rawVideo.caption === 'string' ? rawVideo.caption.trim().slice(0, 300) : '';
  } else {
    return { provided: true, valid: false, value: null, error: 'Invalid YouTube video payload format.' };
  }

  if (!urlCandidate) {
    if (typeof rawVideo === 'object' && rawVideo !== null && rawVideo.enabled === true) {
      return { provided: true, valid: false, value: null, error: 'Enter a valid YouTube video URL before enabling the blog video embed.' };
    }
    return { provided: true, valid: true, value: null, error: null };
  }

  const parsed = parseYouTubeVideoUrl(urlCandidate);
  if (!parsed.valid) {
    return { provided: true, valid: false, value: null, error: parsed.error };
  }

  return {
    provided: true,
    valid: true,
    value: {
      enabled,
      url: parsed.canonicalUrl,
      videoId: parsed.videoId,
      title,
      caption,
    },
    error: null,
  };
}

module.exports = {
  ALLOWED_SOCIAL_PLATFORMS,
  SOCIAL_PLATFORM_META,
  ALLOWED_FEATURE_VIDEO_PAGES,
  FEATURE_VIDEO_PAGE_META,
  YOUTUBE_VIDEO_ID_REGEX,
  createDefaultSocialLinks,
  createDefaultFeaturePageVideos,
  validateSocialPlatformUrl,
  parseYouTubeVideoUrl,
  isLikelyIndividualYouTubeVideoUrl,
  validateBrandSocialLinksPayload,
  validateFeaturePageVideosPayload,
  validateOptionalBlogYoutubeVideo,
};
