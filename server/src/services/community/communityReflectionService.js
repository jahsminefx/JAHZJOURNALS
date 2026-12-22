const prisma = require('../../config/prisma');
const {
  sanitizeCommunityText,
  containsDisallowedUrl,
  containsSignalOrPromoLanguage,
} = require('../../validation/communitySchemas');

/**
 * STRICT explicit safe select for building privacy-safe Journal Reflection Cards.
 * NEVER selects:
 * - tradingAccount balance, equity, broker, accountNumber, credentials, externalId, cloud sync
 * - profitLossAmount, profitLossPercent, riskAmount, rewardAmount, grossProfit, commission, swap, fees
 * - lotSize, entryPrice, stopLoss, takeProfit, exitPrice, pips, riskRewardRatio
 * - notesBefore, notesAfter, screenshots, aiReviews, mentorFeedbacks, cohortTradeShares
 */
const SAFE_REFLECTION_TRADE_SELECT = {
  id: true,
  pair: true,
  direction: true,
  higherTimeframe: true,
  entryTimeframe: true,
  session: true,
  result: true,
  followedPlan: true,
  isAPlusSetup: true,
  grade: true,
  entryTime: true,
  strategy: { select: { name: true } },
  setup: { select: { name: true } },
};

const RESULT_LABELS = {
  WIN: 'Target reached',
  LOSS: 'Stopped out',
  BREAK_EVEN: 'Break-even',
  BE: 'Break-even',
  OPEN: 'In review',
};

const cleanCardText = (val, max = 320) => {
  if (val === null || val === undefined) return '';
  return sanitizeCommunityText(String(val)).slice(0, max);
};

/**
 * Lists recent trades owned by the caller that can be turned into a privacy-safe text reflection.
 */
const listReflectionCandidates = async (userId, { limit = 20 } = {}) => {
  const safeLimit = Math.min(30, Math.max(1, Number(limit) || 20));
  const trades = await prisma.trade.findMany({
    where: {
      tradingAccount: {
        userId,
      },
    },
    orderBy: [{ entryTime: 'desc' }, { createdAt: 'desc' }],
    take: safeLimit,
    select: SAFE_REFLECTION_TRADE_SELECT,
  });

  return trades.map((t) => ({
    id: t.id,
    pair: t.pair,
    direction: t.direction,
    timeframe: t.entryTimeframe || t.higherTimeframe || null,
    session: t.session || null,
    outcomeLabel: RESULT_LABELS[String(t.result || '').toUpperCase()] || 'Logged',
    followedPlan: typeof t.followedPlan === 'boolean' ? t.followedPlan : null,
    isAPlusSetup: Boolean(t.isAPlusSetup),
    grade: t.grade || null,
    strategyName: t.strategy?.name ? cleanCardText(t.strategy.name, 60) : null,
    setupName: t.setup?.name ? cleanCardText(t.setup.name, 60) : null,
    entryDate: t.entryTime ? new Date(t.entryTime).toISOString().slice(0, 10) : null,
  }));
};

/**
 * Verifies strict trade ownership and builds a sanitized, text-only Journal Reflection Card DTO.
 * Zero private financial amounts, account details, screenshots, or credentials are ever included.
 */
const buildSafeReflectionCard = async ({
  userId,
  tradeId,
  setupContext = '',
  whatDidWell = '',
  whatToImprove = '',
  ruleFollowedOrBroken = '',
  lessonForNextTime = '',
  db = prisma,
}) => {
  const trade = await db.trade.findFirst({
    where: {
      id: tradeId,
      tradingAccount: { userId },
    },
    select: SAFE_REFLECTION_TRADE_SELECT,
  });

  if (!trade) {
    const err = new Error('Selected journal trade was not found in your account.');
    err.statusCode = 404;
    err.code = 'TRADE_NOT_FOUND';
    throw err;
  }

  const fields = {
    setupContext: cleanCardText(setupContext, 280),
    whatDidWell: cleanCardText(whatDidWell, 360),
    whatToImprove: cleanCardText(whatToImprove, 360),
    ruleFollowedOrBroken: cleanCardText(ruleFollowedOrBroken, 280),
    lessonForNextTime: cleanCardText(lessonForNextTime, 360),
  };

  const combinedText = Object.values(fields).filter(Boolean).join(' ');
  if (containsDisallowedUrl(combinedText)) {
    const err = new Error('Reflection card fields cannot contain external links or unsafe URLs.');
    err.statusCode = 400;
    err.code = 'INVALID_CONTENT';
    throw err;
  }
  if (containsSignalOrPromoLanguage(combinedText)) {
    const err = new Error(
      'Reflection cards are for educational review only — avoid trade signals, copy-trade calls, or promotional offers.'
    );
    err.statusCode = 400;
    err.code = 'SIGNAL_OR_PROMO_NOT_ALLOWED';
    throw err;
  }

  const card = {
    kind: 'JOURNAL_REFLECTION_CARD',
    version: 1,
    instrument: cleanCardText(trade.pair, 24),
    timeframe: cleanCardText(trade.entryTimeframe || trade.higherTimeframe || 'Unspecified', 24),
    higherTimeframe: trade.higherTimeframe ? cleanCardText(trade.higherTimeframe, 24) : null,
    session: trade.session || null,
    direction: trade.direction || null,
    outcomeLabel: RESULT_LABELS[String(trade.result || '').toUpperCase()] || 'Logged',
    followedPlan: typeof trade.followedPlan === 'boolean' ? trade.followedPlan : null,
    grade: trade.grade || null,
    strategyName: trade.strategy?.name ? cleanCardText(trade.strategy.name, 60) : null,
    setupName: trade.setup?.name ? cleanCardText(trade.setup.name, 60) : null,
    setupContext: fields.setupContext,
    whatDidWell: fields.whatDidWell,
    whatToImprove: fields.whatToImprove,
    ruleFollowedOrBroken: fields.ruleFollowedOrBroken,
    lessonForNextTime: fields.lessonForNextTime,
  };

  return card;
};

module.exports = {
  SAFE_REFLECTION_TRADE_SELECT,
  listReflectionCandidates,
  buildSafeReflectionCard,
};
