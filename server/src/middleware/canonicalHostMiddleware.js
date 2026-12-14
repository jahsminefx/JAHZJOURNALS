const DEFAULT_REDIRECT_HOSTS = ['www.jahzjournal.com'];

const isServiceWorkerAssetPath = (pathname = '') => {
  const clean = String(pathname || '').toLowerCase();
  return (
    clean === '/sw.js' ||
    clean === '/sw-push.js' ||
    clean === '/register-sw.js' ||
    clean === '/registersw.js' ||
    clean.startsWith('/workbox-')
  );
};

/**
 * Redirects secondary host aliases (such as www.jahzjournal.com) to the canonical origin
 * for page navigations so Chrome push subscriptions accumulate engagement on a single origin.
 * Never redirects API endpoints or service worker scripts.
 */
const createCanonicalHostMiddleware = ({
  canonicalOrigin = 'https://jahzjournal.com',
  redirectHosts = DEFAULT_REDIRECT_HOSTS,
  enabled = process.env.NODE_ENV === 'production',
} = {}) => {
  const normalizedHosts = new Set(
    (Array.isArray(redirectHosts) ? redirectHosts : []).map((h) => String(h).trim().toLowerCase())
  );
  const cleanOrigin = String(canonicalOrigin || 'https://jahzjournal.com').replace(/\/+$/, '');

  return (req, res, next) => {
    if (!enabled) return next();

    const method = String(req.method || 'GET').toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') {
      return next();
    }

    const rawHost = req.get('x-forwarded-host') || req.get('host') || '';
    const hostname = String(rawHost).split(',')[0].trim().split(':')[0].toLowerCase();
    if (!hostname || !normalizedHosts.has(hostname)) {
      return next();
    }

    const reqPath = req.path || '/';
    if (reqPath.startsWith('/api') || isServiceWorkerAssetPath(reqPath)) {
      return next();
    }

    const targetUrl = `${cleanOrigin}${req.originalUrl || req.url || '/'}`;
    return res.redirect(301, targetUrl);
  };
};

module.exports = {
  createCanonicalHostMiddleware,
  isServiceWorkerAssetPath,
};
