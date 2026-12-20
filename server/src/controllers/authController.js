const prisma = require('../config/prisma');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const generateToken = require('../utils/generateToken');
const { revokeToken } = require('../services/tokenRevocationService');
const {
  sendWelcomeEmail,
  sendVerificationEmail,
  sendPasswordResetEmail,
} = require('../services/emailService');
const { getClearCookieOptions } = require('../utils/cookieOptions');
const { getCanonicalPublicAppUrl } = require('../utils/publicAppUrl');
const { userProfileSelect } = require('./userController');

// @desc    Register a new user
// @route   POST /api/auth/register
// @access  Public
const registerUser = async (req, res) => {
  try {
    const { name, email, password } = req.body;

    if (!name || !email || !password) {
      return res.status(400).json({ message: 'We need your name, email, and a password to get started.' });
    }

    if (typeof password !== 'string' || password.length < 8) {
      return res.status(400).json({ message: 'Password must be at least 8 characters long.' });
    }

    const normalizedEmail = email.trim().toLowerCase();

    // PHASE 10: CLOSED BETA REGISTRATION LOCK
    const [launchConfig, featuresConfig] = await Promise.all([
      prisma.systemConfig.findUnique({ where: { key: 'LAUNCH_SETTINGS' } }),
      prisma.systemConfig.findUnique({ where: { key: 'FEATURES_CONFIG' } }),
    ]);
    const launchCfgVal = launchConfig?.value || {};
    const featuresCfgVal = featuresConfig?.value || {};
    const rawMode = launchCfgVal.launchMode !== undefined ? launchCfgVal.launchMode : featuresCfgVal.launchMode;
    const isBetaOrWaitlist =
      rawMode === 'CLOSED_BETA' ||
      rawMode === 'WAITLIST' ||
      launchCfgVal.registrationEnabled === false;

    let validBetaPromo = null;
    if (isBetaOrWaitlist) {
      const rawPromo = typeof req.body.promoCode === 'string' ? req.body.promoCode.trim() : '';
      if (!rawPromo) {
        return res.status(403).json({
          message: 'JAHZJOURNALS is currently in an exclusive Closed Beta. An invitation code is strictly required to register.',
        });
      }

      const now = new Date();
      validBetaPromo = await prisma.promotion.findFirst({
        where: {
          slug: rawPromo.toLowerCase(),
          isActive: true,
          OR: [{ category: 'BETA' }, { requiresInvite: true }],
          AND: [
            { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
            { OR: [{ endsAt: null }, { endsAt: { gte: now } }] },
          ],
        },
      });

      if (
        !validBetaPromo ||
        (validBetaPromo.maxRedemptions !== null &&
          validBetaPromo.currentRedemptions >= validBetaPromo.maxRedemptions)
      ) {
        return res.status(403).json({ message: 'The Beta Access code provided is either invalid or has expired.' });
      }
    }

    const userExists = await prisma.user.findUnique({ where: { email: normalizedEmail } });

    if (userExists) {
      return res.status(400).json({ message: 'An account with this email already exists.' });
    }

    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(password, salt);

    const user = await prisma.$transaction(async (tx) => {
      if (validBetaPromo) {
        if (validBetaPromo.maxRedemptions !== null) {
          const claimed = await tx.promotion.updateMany({
            where: {
              id: validBetaPromo.id,
              currentRedemptions: { lt: validBetaPromo.maxRedemptions },
            },
            data: { currentRedemptions: { increment: 1 } },
          });
          if (claimed.count === 0) {
            const err = new Error('The Beta Access code provided has reached its maximum redemptions.');
            err.statusCode = 403;
            throw err;
          }
        } else {
          await tx.promotion.update({
            where: { id: validBetaPromo.id },
            data: { currentRedemptions: { increment: 1 } },
          });
        }
      }

      return tx.user.create({
        data: {
          name: name.trim(),
          email: normalizedEmail,
          passwordHash,
          mainTradingPairs: [],
          subscriptions: {
            create: {
              plan: 'FREE',
              status: 'ACTIVE',
              source: 'ADMIN',
            },
          },
        },
        select: userProfileSelect,
      });
    });

    if (user) {
      // Generate email verification token asynchronously
      const rawToken = crypto.randomBytes(32).toString('hex');
      const emailVerificationTokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');

      await prisma.user.update({
        where: { id: user.id },
        data: {
          emailVerificationTokenHash,
          emailVerificationExpiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000), // 24 hours
        },
      }).catch(err => console.error('Failed to set verification token on register:', err.message));

      const appUrl = getCanonicalPublicAppUrl();
      const verifyUrl = `${appUrl}/verify-email?token=${rawToken}`;

      // Dispatch welcome email asynchronously without blocking registration flow
      sendWelcomeEmail(user, verifyUrl).catch(err => {
        console.warn('Welcome email dispatch warning:', err?.message || err);
      });

      const { notifyAdminNewUserSignup } = require('../services/adminAlertNotificationService');
      await notifyAdminNewUserSignup({ user }).catch((err) => {
        console.warn('Admin signup alert warning:', err?.message || err);
      });

      generateToken(res, user.id);
      res.status(201).json(user);
    } else {
      res.status(400).json({ message: 'We couldn\'t create your account right now.' });
    }
  } catch (error) {
    if (error?.statusCode === 403) {
      return res.status(403).json({ message: error.message });
    }
    console.error(error);
    res.status(500).json({ message: 'Our servers hit a snag setting up your sanctuary. Please try again.' });
  }
};

const findUserByEmail = async (rawEmail) => {
  const normalizedEmail = String(rawEmail || '').trim().toLowerCase();
  if (!normalizedEmail) return null;

  const exactUser = await prisma.user.findUnique({ where: { email: normalizedEmail } });
  if (exactUser) return exactUser;

  const [localPart, domain] = normalizedEmail.split('@');
  if (localPart && (domain === 'gmail.com' || domain === 'googlemail.com')) {
    const dotlessLocal = localPart.replace(/\./g, '');
    const gmailUsers = await prisma.user.findMany({
      where: {
        OR: [
          { email: { endsWith: '@gmail.com' } },
          { email: { endsWith: '@googlemail.com' } },
        ],
      },
    });
    return (
      gmailUsers.find((u) => {
        const [uLocal] = u.email.toLowerCase().split('@');
        return uLocal.replace(/\./g, '') === dotlessLocal;
      }) || null
    );
  }

  return null;
};

// @desc    Auth user & get token
// @route   POST /api/auth/login
// @access  Public
const loginUser = async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({ message: 'Both email and password are required.' });
    }

    const user = await findUserByEmail(email);

    if (user?.isDisabled) {
      return res.status(401).json({ message: 'That email and password don\'t match our records.' });
    }

    const isMatch = Boolean(
      user && (await bcrypt.compare(password, user.passwordHash))
    );

    if (user && isMatch) {
      generateToken(res, user.id, user.tokenVersion);
      const { notifySecurityNewLogin } = require('../services/securityBillingNotificationService');
      const { deriveDeviceLabel } = require('../services/pushNotificationService');
      notifySecurityNewLogin({
        userId: user.id,
        sessionKey: `${user.id}_${Date.now()}`,
        userAgentLabel: deriveDeviceLabel(req.headers?.['user-agent'] || ''),
      }).catch((e) => console.warn('[Auth] Login security alert warning:', e.message));

      const profile = await prisma.user.findUnique({
        where: { id: user.id },
        select: userProfileSelect,
      });
      res.json(profile);
    } else {
      res.status(401).json({ message: 'That email and password don\'t match our records.' });
    }
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'Our servers hit a snag during sign-in. Please try again.' });
  }
};

// @desc    Logout user / clear cookie & revoke JWT
// @route   POST /api/auth/logout
// @access  Public
const logoutUser = async (req, res) => {
  try {
    let token = req.cookies?.jwt;
    if (!token && req.headers?.authorization && req.headers.authorization.startsWith('Bearer')) {
      token = req.headers.authorization.split(' ')[1];
    }

    if (token && process.env.JWT_SECRET) {
      try {
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        if (decoded?.jti) {
          await revokeToken({
            jti: decoded.jti,
            userId: decoded.userId || null,
            expiresAt: decoded.exp ? new Date(decoded.exp * 1000) : null,
          });
        } else if (decoded?.userId) {
          // Legacy JWT without jti: invalidate existing tokens cleanly
          await prisma.user.update({
            where: { id: decoded.userId },
            data: { tokenVersion: { increment: 1 } },
          }).catch(() => {});
        }
      } catch (_) {
        // Ignore invalid/expired token on logout and still clear cookie
      }
    }
  } catch (error) {
    console.error('Logout revocation warning:', error);
  }

  res.cookie('jwt', '', {
    ...getClearCookieOptions(),
  });
  res.status(200).json({ message: 'Logged out successfully' });
};

const generatePasswordResetOtp = () => {
  return crypto.randomInt(100000, 1000000).toString();
};

const requestPasswordReset = async (req, res) => {
  try {
    const normalizedEmail = String(req.body.email || '').trim().toLowerCase();

    if (normalizedEmail) {
      const user = await findUserByEmail(normalizedEmail);

      if (user && !user.isDisabled) {
        // Generate clean 6-digit numeric OTP code
        const otpCode = generatePasswordResetOtp();
        const passwordResetTokenHash = crypto.createHash('sha256').update(otpCode).digest('hex');

        await prisma.user.update({
          where: { id: user.id },
          data: {
            passwordResetTokenHash,
            passwordResetExpiresAt: new Date(Date.now() + 10 * 60 * 1000), // 10 min expiry
            passwordResetUsedAt: null,
          },
        });

        const appUrl = getCanonicalPublicAppUrl();
        const resetUrl = `${appUrl}/reset-password?code=${otpCode}&email=${encodeURIComponent(user.email)}`;
        
        const logger = require('../utils/logger');
        const { hashRecipient } = require('../services/brevoClient');
        logger.info('Password reset instructions generated', {
          recipient: hashRecipient(user.email),
        });

        await sendPasswordResetEmail(user, resetUrl, otpCode);
      }
    }

    res.json({ message: 'If that email is registered, we\'ve sent reset instructions to it.' });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'We couldn\'t process your reset request right now.' });
  }
};

const resetAttemptTracker = new Map();

const resetPassword = async (req, res) => {
  try {
    const rawEmail = String(req.body.email || '').trim().toLowerCase();
    const rawCode = String(req.body.code || req.body.token || req.body.otpCode || '').trim().replace(/\s+/g, '');
    const password = req.body.password || req.body.newPassword;

    if (!rawEmail || !rawCode || !password || password.length < 8) {
      return res.status(400).json({ message: 'Please provide your email, a valid 6-digit code, and a password with at least 8 characters.' });
    }

    const tracker = resetAttemptTracker.get(rawEmail);
    const now = Date.now();
    if (tracker && tracker.lockedUntil && now < tracker.lockedUntil) {
      return res.status(429).json({ message: 'Too many invalid reset attempts. Please request a new reset code.' });
    }

    const passwordResetTokenHash = crypto.createHash('sha256').update(rawCode).digest('hex');
    const user = await prisma.user.findFirst({
      where: {
        email: { equals: rawEmail, mode: 'insensitive' },
        passwordResetTokenHash,
        passwordResetUsedAt: null,
        passwordResetExpiresAt: { gt: new Date() },
      },
    });

    if (!user || user.isDisabled) {
      const nextCount = (tracker && now - tracker.windowStart < 15 * 60 * 1000 ? tracker.count : 0) + 1;
      const nextState = {
        count: nextCount,
        windowStart: tracker && now - tracker.windowStart < 15 * 60 * 1000 ? tracker.windowStart : now,
        lockedUntil: nextCount >= 5 ? now + 15 * 60 * 1000 : null,
      };
      resetAttemptTracker.set(rawEmail, nextState);
      if (nextCount >= 5) {
        await prisma.user.updateMany({
          where: { email: { equals: rawEmail, mode: 'insensitive' } },
          data: { passwordResetTokenHash: null, passwordResetExpiresAt: null },
        }).catch(() => {});
      }
      return res.status(400).json({ message: 'This reset code is invalid or has expired.' });
    }

    resetAttemptTracker.delete(rawEmail);

    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(password, salt);

    // Atomically update password, invalidate reset token, and increment tokenVersion to revoke previous sessions
    const updateResult = await prisma.user.updateMany({
      where: {
        id: user.id,
        passwordResetTokenHash,
        passwordResetUsedAt: null,
        passwordResetExpiresAt: { gt: new Date() },
      },
      data: {
        passwordHash,
        passwordResetUsedAt: new Date(),
        passwordResetTokenHash: null,
        passwordResetExpiresAt: null,
        tokenVersion: { increment: 1 },
      },
    });

    if (updateResult.count === 0) {
      return res.status(400).json({ message: 'This reset code is invalid or has expired.' });
    }

    const { notifyPasswordReset } = require('../services/securityBillingNotificationService');
    notifyPasswordReset({
      userId: user.id,
      eventKey: `${user.id}_${Date.now()}`,
    }).catch((e) => console.warn('[Auth] Password reset security alert warning:', e.message));

    res.json({ message: 'Your password has been securely reset.' });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'We couldn\'t reset your password. Try requesting a new code.' });
  }
};

// @desc    Get user profile
// @route   GET /api/auth/me
// @access  Private
const getUserProfile = async (req, res) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user.id },
      select: userProfileSelect
    });

    if (user) {
      if (req.user.isImpersonating) {
         user.isImpersonating = true;
         // Explicitly strip impersonatorId from frontend traces preventing XSS ID escalation.
      }
      res.json(user);
    } else {
      res.status(404).json({ message: 'We couldn\'t find your profile.' });
    }
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'Our servers encountered an issue.' });
  }
};


const requestEmailVerification = async (req, res) => {
  try {
    const user = await prisma.user.findUnique({ where: { id: req.user.id } });

    if (!user || user.emailVerified) {
      return res.status(400).json({ message: 'Your email is already verified or the account is missing.' });
    }

    const rawToken = crypto.randomBytes(32).toString('hex');
    const emailVerificationTokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');

    await prisma.user.update({
      where: { id: user.id },
      data: {
        emailVerificationTokenHash,
        emailVerificationExpiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000), // 24 hours
      },
    });

    const appUrl = getCanonicalPublicAppUrl();
    const verifyUrl = `${appUrl}/verify-email?token=${rawToken}`;
    
    await sendVerificationEmail(user, verifyUrl);

    res.json({ message: 'A fresh verification link has been sent to your email.' });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'We couldn\'t send the verification email right now.' });
  }
};

const verifyEmail = async (req, res) => {
  try {
    const { token } = req.body;
    if (!token) return res.status(400).json({ message: 'Verification link is missing or invalid.' });

    const emailVerificationTokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const user = await prisma.user.findFirst({
      where: {
        emailVerificationTokenHash,
        emailVerificationExpiresAt: { gt: new Date() },
      },
    });

    if (!user || user.isDisabled) {
      return res.status(400).json({ message: 'This verification link is invalid or has expired.' });
    }

    await prisma.user.update({
      where: { id: user.id },
      data: {
        emailVerified: true,
        emailVerificationTokenHash: null,
        emailVerificationExpiresAt: null,
      },
    });

    res.json({ message: 'Your email has been verified successfully.' });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'We couldn\'t verify your email at this time.' });
  }
};

const changePassword = async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;
    
    if (!currentPassword || !newPassword || newPassword.length < 8) {
      return res.status(400).json({ message: 'Please provide your current password and a new password with at least 8 characters.' });
    }

    const user = await prisma.user.findUnique({ where: { id: req.user.id } });
    
    if (!user || !(await bcrypt.compare(currentPassword, user.passwordHash))) {
      return res.status(401).json({ message: 'The current password you entered is incorrect.' });
    }

    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(newPassword, salt);

    await prisma.user.update({
      where: { id: user.id },
      data: {
        passwordHash,
        tokenVersion: { increment: 1 },
      },
    });

    // Re-issue token with new version to keep this device logged in
    generateToken(res, user.id, user.tokenVersion + 1);

    const { notifyPasswordChanged } = require('../services/securityBillingNotificationService');
    notifyPasswordChanged({
      userId: user.id,
      eventKey: `${user.id}_${Date.now()}`,
    }).catch((e) => console.warn('[Auth] Password change security alert warning:', e.message));

    res.json({ message: 'Your password has been changed securely and other devices have been logged out.' });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'We hit a snag resetting your password.' });
  }
};

const logoutAllDevices = async (req, res) => {
  try {
    await prisma.user.update({
      where: { id: req.user.id },
      data: { tokenVersion: { increment: 1 } },
    });

    res.cookie('jwt', '', {
      ...getClearCookieOptions(),
    });
    
    res.json({ message: 'You have been logged out from all devices.' });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'We hit a snag logging you out everywhere.' });
  }
};

module.exports = {
  registerUser,
  loginUser,
  logoutUser,
  getUserProfile,
  requestPasswordReset,
  generatePasswordResetOtp,
  resetPassword,
  requestEmailVerification,
  verifyEmail,
  changePassword,
  logoutAllDevices,
};
