/**
 * Resolves a single canonical public application URL for outbound links (emails, shared links).
 * Never returns comma-separated lists of origins.
 */
const getCanonicalPublicAppUrl = (env = process.env) => {
  const candidates = [];

  if (env.PUBLIC_APP_URL) {
    candidates.push(env.PUBLIC_APP_URL);
  }
  for (const rawList of [env.FRONTEND_URL, env.CLIENT_URL]) {
    if (!rawList) continue;
    for (const part of String(rawList).split(',')) {
      const trimmed = part.trim();
      if (trimmed) candidates.push(trimmed);
    }
  }

  const parsedUrls = [];
  for (const raw of candidates) {
    try {
      const u = new URL(String(raw).trim());
      if (u.protocol === 'http:' || u.protocol === 'https:') {
        parsedUrls.push(u);
      }
    } catch (_) {
      // ignore invalid URL entries
    }
  }

  if (parsedUrls.length === 0) {
    return 'http://localhost:5173';
  }

  if (env.PUBLIC_APP_URL) {
    return parsedUrls[0].origin;
  }

  // Prefer non-local HTTPS origin when multiple comma-separated CLIENT_URLs exist in production
  const preferredHttps = parsedUrls.find(
    (u) => u.protocol === 'https:' && u.hostname !== 'localhost' && u.hostname !== '127.0.0.1'
  );
  if (preferredHttps) {
    return preferredHttps.origin;
  }

  const anyHttps = parsedUrls.find((u) => u.protocol === 'https:');
  if (anyHttps) {
    return anyHttps.origin;
  }

  return parsedUrls[0].origin;
};

module.exports = { getCanonicalPublicAppUrl };
