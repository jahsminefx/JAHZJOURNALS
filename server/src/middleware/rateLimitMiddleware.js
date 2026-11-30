const rateLimit = require('express-rate-limit');

// Global API Limiter (Standard routes)
const globalApiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: process.env.NODE_ENV !== 'production' ? 5000 : 2000,
  message: { message: 'Too many requests from this IP, please try again after 15 minutes.' },
  standardHeaders: true,
  legacyHeaders: false,
});

// Strict Limiter for Authentication (Login/Register)
const authLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: process.env.NODE_ENV !== 'production' ? 5000 : 100,
  message: { message: 'Too many authentication attempts, please try again after an hour.' },
  standardHeaders: true,
  legacyHeaders: false,
});

// Dedicated Limiter for Password Reset Requests & Confirmations (prevents email flooding & brute force)
const passwordResetLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: process.env.NODE_ENV !== 'production' ? 5000 : 15,
  message: { message: 'Too many password reset attempts, please try again after 15 minutes.' },
  standardHeaders: true,
  legacyHeaders: false,
});

// Strict Limiter for AI endpoints (Generation processes)
const aiFeaturesLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: process.env.NODE_ENV !== 'production' ? 5000 : 10,
  message: { message: 'AI generation requests are rate limited to prevent network abuse. Wait 1 minute.' },
  standardHeaders: true,
  legacyHeaders: false,
});

// Strict Limiter for Payment Verification (prevents reference enumeration)
const paymentVerificationLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: process.env.NODE_ENV !== 'production' ? 5000 : 30,
  message: { message: 'Too many payment verification attempts. Please try again after 15 minutes.' },
  standardHeaders: true,
  legacyHeaders: false,
});

// Strict Limiter for Promotion Redemptions (prevents promo code brute-force enumeration)
const promoRedeemLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: process.env.NODE_ENV !== 'production' ? 500 : 15,
  message: { message: 'Too many promo code redemption attempts. Please try again after 15 minutes.' },
  standardHeaders: true,
  legacyHeaders: false,
});

module.exports = {
  globalApiLimiter,
  authLimiter,
  passwordResetLimiter,
  aiFeaturesLimiter,
  paymentVerificationLimiter,
  promoRedeemLimiter,
};
