const jwt = require('jsonwebtoken');
const { isTokenRevoked } = require('../services/tokenRevocationService');
const prisma = require('../config/prisma');

const getJwtSecret = () => {
  if (!process.env.JWT_SECRET) {
    throw new Error('JWT_SECRET is required');
  }

  return process.env.JWT_SECRET;
};

const protect = async (req, res, next) => {
  let token;

  token = req.cookies.jwt;

  // Header fallback
  if (!token && req.headers.authorization && req.headers.authorization.startsWith('Bearer')) {
    token = req.headers.authorization.split(' ')[1];
  }

  if (token) {
    try {
      const decoded = jwt.verify(token, getJwtSecret());

      if (decoded.jti && (await isTokenRevoked(decoded.jti))) {
        return res.status(401).json({ message: 'Your session has been logged out. Please sign in again.' });
      }

      req.authToken = {
        jti: decoded.jti || null,
        exp: decoded.exp || null,
      };

      req.user = await prisma.user.findUnique({
        where: { id: decoded.userId },
        select: {
          id: true,
          name: true,
          email: true,
          timezone: true,
          role: true,
          subscriptionPlan: true,
          subscriptionStatus: true,
          isDisabled: true,
          emailVerified: true,
          tokenVersion: true,
          createdAt: true,
          hasUsedMentorTrial: true,
          mentorTrialExpiresAt: true,
          mentorTier: true,
          mentorMaxStudents: true,
          mentorMaxCohorts: true,
        }
      });

      if (!req.user || req.user.isDisabled) {
        return res.status(401).json({ message: 'We couldn\'t recognize your credentials.' });
      }

      // IMPERSONATION VECTOR (PHASE 9) — validate live impersonator SA session in DB
      if (decoded.isImpersonating) {
        if (!decoded.impersonatorId || decoded.impersonatorTokenVersion === undefined) {
          return res.status(401).json({ message: 'Administrator impersonation session is no longer valid. Please log in again.' });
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
          return res.status(401).json({ message: 'Administrator impersonation session is no longer valid. Please log in again.' });
        }

        req.user.isImpersonating = true;
        req.user.impersonatorId = decoded.impersonatorId;
        req.user.impersonatorTokenVersion = decoded.impersonatorTokenVersion;
      }

      const tokenVersion = decoded.tokenVersion !== undefined ? decoded.tokenVersion : 0;
      if (tokenVersion !== req.user.tokenVersion) {
        return res.status(401).json({ message: 'Your session has been invalidated from another device. Please log in again.' });
      }

      next();
    } catch (error) {
      console.error(error);
      res.status(401).json({ message: 'Your secure session has expired. Please log in again.' });
    }
  } else {
    res.status(401).json({ message: 'Please log in to access this space.' });
  }
};

const optionalProtect = async (req, res, next) => {
  let token = req.cookies?.jwt;

  if (!token && req.headers.authorization && req.headers.authorization.startsWith('Bearer')) {
    token = req.headers.authorization.split(' ')[1];
  }

  if (!token) {
    next();
    return;
  }

  try {
    const decoded = jwt.verify(token, getJwtSecret());
    if (decoded.jti && (await isTokenRevoked(decoded.jti))) {
      req.user = null;
      next();
      return;
    }
    req.user = await prisma.user.findFirst({
      where: { id: decoded.userId, isDisabled: false },
      select: {
        id: true,
        name: true,
        email: true,
        timezone: true,
        role: true,
        subscriptionPlan: true,
        subscriptionStatus: true,
        emailVerified: true,
        tokenVersion: true,
        createdAt: true,
        hasUsedMentorTrial: true,
        mentorTrialExpiresAt: true,
        mentorTier: true,
        mentorMaxStudents: true,
        mentorMaxCohorts: true,
      },
    });

    if (req.user) {
      const tokenVersion = decoded.tokenVersion !== undefined ? decoded.tokenVersion : 0;
      if (tokenVersion !== req.user.tokenVersion) {
        req.user = null;
      } else if (decoded.isImpersonating) {
        if (!decoded.impersonatorId || decoded.impersonatorTokenVersion === undefined) {
          req.user = null;
        } else {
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
            req.user = null;
          } else {
            req.user.isImpersonating = true;
            req.user.impersonatorId = decoded.impersonatorId;
            req.user.impersonatorTokenVersion = decoded.impersonatorTokenVersion;
          }
        }
      }
    }
  } catch (error) {
    req.user = null;
  }

  next();
};

module.exports = { protect, optionalProtect };
