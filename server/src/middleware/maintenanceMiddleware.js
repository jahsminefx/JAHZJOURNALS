const jwt = require('jsonwebtoken');
const { isTokenRevoked } = require('../services/tokenRevocationService');
const prisma = require('../config/prisma');

let cachedMaintenanceMode = false;
let lastFetchTime = 0;
const CACHE_TTL_MS = 10000; // 10 second cache to avoid DB bottleneck on every request

/**
 * Checks system-wide maintenance mode status
 */
const isMaintenanceModeActive = async () => {
  const now = Date.now();
  if (now - lastFetchTime < CACHE_TTL_MS) {
    return cachedMaintenanceMode;
  }

  try {
    const launchConfig = await prisma.systemConfig.findUnique({
      where: { key: 'LAUNCH_SETTINGS' }
    });
    if (launchConfig && launchConfig.value && typeof launchConfig.value === 'object') {
      cachedMaintenanceMode = Boolean(launchConfig.value.maintenanceMode);
    } else {
      cachedMaintenanceMode = false;
    }
    lastFetchTime = now;
  } catch (err) {
    console.error('Error reading maintenance mode setting:', err);
    // Safe fallback to avoid locking system on DB query errors
    cachedMaintenanceMode = false;
  }

  return cachedMaintenanceMode;
};

const extractMaintenanceToken = (req) => {
  if (req.cookies?.jwt) return req.cookies.jwt;
  const authHeader = req.headers?.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.split(' ')[1];
  }
  return null;
};

/**
 * Middleware enforcing server-side Maintenance Mode for public/user requests
 */
const maintenanceMiddleware = async (req, res, next) => {
  const active = await isMaintenanceModeActive();

  if (!active) {
    return next();
  }

  const rawPath = req.originalUrl || req.url || req.path || '';
  const pathname = rawPath.split('?')[0].replace(/\/+$/, '') || '/';

  const isHealthCheck = pathname === '/api/health' || pathname === '/health' || pathname === '/';
  const isRecoveryAuth =
    pathname === '/api/auth/login' ||
    pathname === '/api/auth/logout' ||
    pathname === '/api/auth/me' ||
    pathname === '/api/auth/revert-impersonation';

  if (isHealthCheck || isRecoveryAuth) {
    return next();
  }

  // Authenticate caller server-side via JWT + DB (never trust client-supplied role headers)
  const token = extractMaintenanceToken(req);
  if (token && process.env.JWT_SECRET) {
    try {
      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      if (decoded.jti && (await isTokenRevoked(decoded.jti))) {
        return res.status(503).json({
          maintenance: true,
          message: 'JAHZJOURNALS is currently undergoing scheduled maintenance. Please try again shortly.',
        });
      }
      const user = await prisma.user.findUnique({
        where: { id: decoded.userId },
        select: { id: true, role: true, isDisabled: true, tokenVersion: true },
      });
      const tokenVersion = decoded.tokenVersion !== undefined ? decoded.tokenVersion : 0;
      if (
        user &&
        !user.isDisabled &&
        tokenVersion === user.tokenVersion &&
        ['SUPER_ADMIN', 'ADMIN'].includes(user.role)
      ) {
        if (decoded.isImpersonating) {
          if (!decoded.impersonatorId || decoded.impersonatorTokenVersion === undefined) {
            return res.status(503).json({
              maintenance: true,
              message: 'JAHZJOURNALS is currently undergoing scheduled maintenance. Please try again shortly.',
            });
          }
          const impersonator = await prisma.user.findUnique({
            where: { id: decoded.impersonatorId },
            select: { id: true, role: true, isDisabled: true, tokenVersion: true },
          });
          if (
            !impersonator ||
            impersonator.isDisabled ||
            impersonator.role !== 'SUPER_ADMIN' ||
            impersonator.tokenVersion !== decoded.impersonatorTokenVersion
          ) {
            return res.status(503).json({
              maintenance: true,
              message: 'JAHZJOURNALS is currently undergoing scheduled maintenance. Please try again shortly.',
            });
          }
        }
        return next();
      }
    } catch (_) {
      // Invalid or expired JWT falls through to maintenance 503
    }
  }

  return res.status(503).json({
    maintenance: true,
    message: 'JAHZJOURNALS is currently undergoing scheduled maintenance. Please try again shortly.',
  });
};

/**
 * Reset cache helper for testing or immediate config updates
 */
const clearMaintenanceCache = () => {
  lastFetchTime = 0;
  cachedMaintenanceMode = false;
};

module.exports = {
  maintenanceMiddleware,
  isMaintenanceModeActive,
  clearMaintenanceCache,
};
