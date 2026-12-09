/**
 * Validates deep-link and post-login redirect URLs to guarantee single-origin / relative paths only.
 */
export function resolveSafeRedirectPath(rawUrl, fallback = '/dashboard') {
  if (!rawUrl || typeof rawUrl !== 'string') return fallback;
  const trimmed = rawUrl.trim();
  if (!trimmed) return fallback;

  // Reject protocol-relative //, backslashes, or non-leading-slash external schemes
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.includes('\\')) {
    return fallback;
  }

  if (trimmed === '/login' || trimmed.startsWith('/login?')) {
    return fallback;
  }

  return trimmed;
}

export function isSafeSameOriginUrl(targetUrl, currentOrigin) {
  if (!targetUrl || typeof targetUrl !== 'string') return false;
  try {
    const resolved = new URL(targetUrl, currentOrigin);
    return resolved.origin === currentOrigin;
  } catch {
    return false;
  }
}
