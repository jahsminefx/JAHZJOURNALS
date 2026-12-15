export const ALLOWED_SOCIAL_PLATFORMS = Object.freeze(['youtube', 'tiktok', 'x', 'instagram']);

export const SOCIAL_PLATFORM_META = Object.freeze({
  youtube: Object.freeze({
    id: 'youtube',
    label: 'YouTube',
    shortLabel: 'YT',
    description: 'Official JAHZJOURNALS YouTube channel link (used in Header, Footer, Contact page, and video Subscribe buttons).',
    allowedHosts: Object.freeze(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be']),
    placeholder: 'https://www.youtube.com/@jahzjournals',
    domainHint: 'youtube.com or youtu.be',
  }),
  tiktok: Object.freeze({
    id: 'tiktok',
    label: 'TikTok',
    shortLabel: 'TT',
    description: 'Official JAHZJOURNALS TikTok profile link.',
    allowedHosts: Object.freeze(['tiktok.com', 'www.tiktok.com', 'm.tiktok.com']),
    placeholder: 'https://www.tiktok.com/@jahzjournals',
    domainHint: 'tiktok.com',
  }),
  x: Object.freeze({
    id: 'x',
    label: 'X',
    shortLabel: 'X',
    description: 'Official JAHZJOURNALS X profile link.',
    allowedHosts: Object.freeze(['x.com', 'www.x.com', 'mobile.x.com', 'twitter.com', 'www.twitter.com']),
    placeholder: 'https://x.com/jahzjournals',
    domainHint: 'x.com or twitter.com',
  }),
  instagram: Object.freeze({
    id: 'instagram',
    label: 'Instagram',
    shortLabel: 'IG',
    description: 'Official JAHZJOURNALS Instagram profile link.',
    allowedHosts: Object.freeze(['instagram.com', 'www.instagram.com', 'm.instagram.com']),
    placeholder: 'https://www.instagram.com/jahzjournals',
    domainHint: 'instagram.com',
  }),
});

export const ALLOWED_FEATURE_VIDEO_PAGES = Object.freeze(['calculator', 'psychology', 'propFirmTracker']);

export const FEATURE_VIDEO_PAGE_META = Object.freeze({
  calculator: Object.freeze({
    id: 'calculator',
    label: 'Position-Size Calculator',
    route: '/risk-calculator',
    defaultTitle: 'How to Use the Position Size Calculator',
    description: 'Walkthrough video shown on the Position Size Calculator page.',
  }),
  psychology: Object.freeze({
    id: 'psychology',
    label: 'Trading Psychology',
    route: '/trading-psychology',
    defaultTitle: 'Master Your Trading Mindset',
    description: 'Psychology & discipline coaching video shown on the Trading Psychology page.',
  }),
  propFirmTracker: Object.freeze({
    id: 'propFirmTracker',
    label: 'Prop-Firm Tracker',
    route: '/prop-firm-traders',
    defaultTitle: 'Protect Your Funded Account Rules',
    description: 'Prop-firm evaluation and drawdown walkthrough video shown on the Prop-Firm Tracker page.',
  }),
});

export const YOUTUBE_VIDEO_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'youtu.be',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
]);

export const YOUTUBE_VIDEO_ID_REGEX = /^[A-Za-z0-9_-]{11}$/;

export function createDefaultSocialLinks() {
  return {
    youtube: { url: '', enabled: false },
    tiktok: { url: '', enabled: false },
    x: { url: '', enabled: false },
    instagram: { url: '', enabled: false },
  };
}

export function createDefaultFeaturePageVideos() {
  return {
    calculator: { enabled: false, youtubeUrl: '', videoId: null, title: '', caption: '' },
    psychology: { enabled: false, youtubeUrl: '', videoId: null, title: '', caption: '' },
    propFirmTracker: { enabled: false, youtubeUrl: '', videoId: null, title: '', caption: '' },
  };
}

export function validateSocialPlatformUrl(platform, rawUrl) {
  const meta = SOCIAL_PLATFORM_META[platform];
  if (!meta) {
    return { valid: false, normalizedUrl: '', error: `Unsupported platform: ${String(platform)}` };
  }

  if (typeof rawUrl !== 'string') {
    return { valid: false, normalizedUrl: '', error: `${meta.label} URL must be text.` };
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

  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) {
    return { valid: false, normalizedUrl: '', error: `${meta.label} URL must use https:// without credentials or custom ports.` };
  }

  const hostname = parsed.hostname.toLowerCase();
  if (!meta.allowedHosts.includes(hostname)) {
    return { valid: false, normalizedUrl: '', error: `${meta.label} URL must use ${meta.domainHint}.` };
  }

  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  if (!cleanPath || cleanPath === '') {
    return { valid: false, normalizedUrl: '', error: `Enter the full ${meta.label} profile or channel URL (e.g. ${meta.placeholder}).` };
  }

  if (platform === 'youtube' && cleanPath.toLowerCase().startsWith('/redirect')) {
    return { valid: false, normalizedUrl: '', error: 'YouTube redirect URLs are not allowed.' };
  }

  return {
    valid: true,
    normalizedUrl: `https://${hostname}${cleanPath}${parsed.search}`,
    error: null,
  };
}

export function buildYouTubeEmbedUrl(videoId, { autoplay = false } = {}) {
  if (!YOUTUBE_VIDEO_ID_REGEX.test(videoId || '')) return '';
  return `https://www.youtube-nocookie.com/embed/${videoId}?rel=0&modestbranding=1${autoplay ? '&autoplay=1' : ''}`;
}

export function buildYouTubeThumbnailUrl(videoId) {
  if (!YOUTUBE_VIDEO_ID_REGEX.test(videoId || '')) return '';
  return `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
}

export function parseYouTubeVideoUrl(rawUrl) {
  if (typeof rawUrl !== 'string') {
    return { valid: false, videoId: null, canonicalUrl: '', embedUrl: '', thumbnailUrl: '', error: 'YouTube video URL must be text.' };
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
    return { valid: false, videoId: null, canonicalUrl: '', embedUrl: '', thumbnailUrl: '', error: 'Enter a valid YouTube URL starting with https://.' };
  }

  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) {
    return { valid: false, videoId: null, canonicalUrl: '', embedUrl: '', thumbnailUrl: '', error: 'YouTube video URL must use https:// without credentials or ports.' };
  }

  const hostname = parsed.hostname.toLowerCase();
  if (!YOUTUBE_VIDEO_HOSTS.has(hostname)) {
    return { valid: false, videoId: null, canonicalUrl: '', embedUrl: '', thumbnailUrl: '', error: 'Video URL must be on youtube.com, youtu.be, or youtube-nocookie.com.' };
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
      error: 'Use a direct YouTube video link (watch?v=..., youtu.be/..., shorts/..., or embed/...).',
    };
  }

  return {
    valid: true,
    videoId: candidateId,
    canonicalUrl: `https://www.youtube.com/watch?v=${candidateId}`,
    embedUrl: buildYouTubeEmbedUrl(candidateId),
    thumbnailUrl: buildYouTubeThumbnailUrl(candidateId),
    error: null,
  };
}

export function isLikelyIndividualYouTubeVideoUrl(rawUrl) {
  return Boolean(parseYouTubeVideoUrl(rawUrl).valid);
}

export function validateBrandSocialLinksPayload(linksMap) {
  const errors = {};
  const normalized = {};

  for (const platform of ALLOWED_SOCIAL_PLATFORMS) {
    const entry = linksMap?.[platform] || { url: '', enabled: false };
    const enabled = Boolean(entry.enabled);
    const trimmed = typeof entry.url === 'string' ? entry.url.trim() : '';

    if (!trimmed) {
      if (enabled) {
        errors[platform] = `Enter an official ${SOCIAL_PLATFORM_META[platform].label} URL before enabling it.`;
        continue;
      }
      normalized[platform] = { url: '', enabled: false };
      continue;
    }

    const check = validateSocialPlatformUrl(platform, trimmed);
    if (!check.valid) {
      errors[platform] = check.error;
      continue;
    }

    normalized[platform] = { url: check.normalizedUrl, enabled };
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
    normalized: Object.keys(errors).length === 0 ? normalized : null,
  };
}

export function validateFeaturePageVideosPayload(videosMap) {
  const errors = {};
  const normalized = {};

  for (const pageKey of ALLOWED_FEATURE_VIDEO_PAGES) {
    const entry = videosMap?.[pageKey] || { enabled: false, youtubeUrl: '', title: '', caption: '' };
    const enabled = Boolean(entry.enabled);
    const trimmed = typeof entry.youtubeUrl === 'string' ? entry.youtubeUrl.trim() : '';
    const title = typeof entry.title === 'string' ? entry.title.trim().slice(0, 140) : '';
    const caption = typeof entry.caption === 'string' ? entry.caption.trim().slice(0, 300) : '';

    if (!trimmed) {
      if (enabled) {
        errors[pageKey] = `Provide a YouTube video URL before enabling ${FEATURE_VIDEO_PAGE_META[pageKey].label}.`;
        continue;
      }
      normalized[pageKey] = { enabled: false, youtubeUrl: '', videoId: null, title, caption };
      continue;
    }

    const parsed = parseYouTubeVideoUrl(trimmed);
    if (!parsed.valid) {
      errors[pageKey] = parsed.error;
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
