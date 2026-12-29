const currencyService = require('../services/fx/currencyService');
const { calculatePips } = require('../utils/pipCalculator');
const { parseRiskRewardInput, resolveTradePlannedRiskReward } = require('../utils/tradeCalculations');
const { classifyTrade } = require('../services/tradeClassificationService');
const { buildAudienceSafeTradeSnapshot } = require('./cohortSharingController');
const { sanitizeTradingAccountDto } = require('../utils/accountDto');
const { getAccountAccessStatus } = require('../services/entitlementService');

const prisma = require('../config/prisma');

/**
 * Automatically syncs any CohortTradeShare records linked to a mentor's trade
 * (or matches a recent open direct signal by the same mentor on the same pair)
 * whenever the mentor logs or concludes the trade in their personal account.
 */
const syncMentorCohortTradeSharesForTrade = async (trade, userId) => {
  try {
    if (!trade || !userId) return;

    // 1. Find any CohortTradeShares explicitly linked to this trade
    let sharesToSync = await prisma.cohortTradeShare.findMany({
      where: {
        mentorId: userId,
        sourceTradeId: trade.id,
      },
    });

    // 2. If none are explicitly linked yet, check if the mentor has a recent OPEN direct signal for the same pair
    if (sharesToSync.length === 0 && trade.pair) {
      const recentOpenShares = await prisma.cohortTradeShare.findMany({
        where: {
          mentorId: userId,
          sourceTradeId: null,
        },
        orderBy: { createdAt: 'desc' },
        take: 10,
      });

      const normPair = String(trade.pair).trim().toUpperCase();
      const matchingOpenShare = recentOpenShares.find((s) => {
        const snap = s.tradeSnapshot || {};
        const snapPair = String(snap.pair || '').trim().toUpperCase();
        const snapOutcome = String(snap.outcome || snap.result || 'OPEN').toUpperCase();
        return snapPair === normPair && (snapOutcome === 'OPEN' || snapOutcome === 'ACTIVE');
      });

      if (matchingOpenShare) {
        sharesToSync = [matchingOpenShare];
      }
    }

    for (const share of sharesToSync) {
      const existingSnap = share.tradeSnapshot || {};
      const updatedSnapshot = buildAudienceSafeTradeSnapshot(
        trade,
        existingSnap.visibility || existingSnap.visibilityOptions || null,
        null
      );

      await prisma.cohortTradeShare.update({
        where: { id: share.id },
        data: {
          sourceTradeId: trade.id,
          tradeSnapshot: updatedSnapshot,
          ...(trade.notesAfter && !share.outcomeLessons ? { outcomeLessons: trade.notesAfter } : {}),
        },
      });
    }
  } catch (err) {
    console.warn('syncMentorCohortTradeSharesForTrade warning:', err?.message);
  }
};

const buildTradeListWhere = (query, userId) => {
  const where = {
    tradingAccount: { userId }
  };

  if (query.accountId) {
    where.tradingAccountId = query.accountId;
  }
  if (query.pair) {
    where.pair = { equals: query.pair, mode: 'insensitive' };
  }
  if (query.session) {
    where.session = query.session;
  }
  if (query.status) {
    const normStatus = String(query.status).trim().toUpperCase();
    if (normStatus === 'OPEN' || normStatus === 'ACTIVE') {
      where.status = 'ACTIVE';
    } else if (['PLANNED', 'CLOSED', 'CANCELLED'].includes(normStatus)) {
      where.status = normStatus;
    }
  }
  if (query.result) {
    where.result = query.result;
  }
  if (query.date && /^\d{4}-\d{2}-\d{2}$/.test(String(query.date).trim())) {
    const cleanDate = String(query.date).trim();
    const dayStart = new Date(`${cleanDate}T00:00:00.000Z`);
    const dayEnd = new Date(`${cleanDate}T23:59:59.999Z`);
    if (!Number.isNaN(dayStart.getTime())) {
      where.entryTime = { gte: dayStart, lte: dayEnd };
    }
  }
  if (query.startDate || query.endDate) {
    where.entryTime = where.entryTime || {};
    if (query.startDate) where.entryTime.gte = new Date(query.startDate);
    if (query.endDate) where.entryTime.lte = new Date(query.endDate);
  }

  return where;
};

const getTrades = async (req, res) => {
  try {
    const trades = await prisma.trade.findMany({
      where: buildTradeListWhere(req.query, req.user.id),
      include: {
        tradingAccount: { select: { id: true, name: true, currency: true } },
        strategy: { select: { id: true, name: true } },
        setup: { select: { id: true, name: true } },
        screenshots: true,
        aiReviews: { orderBy: { createdAt: 'desc' } },
      },
      orderBy: { entryTime: 'desc' },
    });
    res.json(trades);
  } catch (error) {
    console.error('Error in getTrades:', error);
    res.status(500).json({ message: 'Failed to fetch trades' });
  }
};

const createTrade = async (req, res) => {
  try {
    const {
      tradingAccountId,
      pair,
      direction,
      entryPrice,
      stopLoss,
      takeProfit,
      exitPrice,
      lotSize,
      riskAmount,
      rewardAmount,
      profitLossAmount,
      profitLossPercent,
      riskRewardRatio,
      isManualRiskReward,
      pips,
      result,
      status,
      grossProfit,
      commission,
      swap,
      fees,
      breakEvenActivated,
      breakEvenPrice,
      breakEvenEvidenceSource,
      breakEvenEvidenceStatus,
      isManualResultOverride,
      session,
      strategyId,
      setupId,
      higherTimeframe,
      entryTimeframe,
      htfBias,
      entryReason,
      exitReason,
      notesBefore,
      notesAfter,
      followedPlan,
      isAPlusSetup,
      newsRelated,
      grade,
      entryTime,
      exitTime,
    } = req.body;

    if (!tradingAccountId) {
      return res.status(400).json({ message: 'Trading account selection is mandatory' });
    }

    const account = await prisma.tradingAccount.findFirst({
      where: { id: tradingAccountId, userId: req.user.id },
      include: { propFirmAccount: true },
    });

    if (!account) {
      return res.status(404).json({ message: 'Trading account not found' });
    }

    const accessCheck = await getAccountAccessStatus(req.user, account.id);
    if (!accessCheck.allowed) {
      return res.status(403).json(accessCheck.payload);
    }

    if (strategyId) {
      const strategy = await prisma.strategy.findFirst({
        where: { id: strategyId, userId: req.user.id }
      });
      if (!strategy) {
        return res.status(404).json({ message: 'Strategy not found or does not belong to you' });
      }
    }

    if (setupId) {
      const setup = await prisma.setup.findFirst({
        where: { id: setupId, strategy: { userId: req.user.id } }
      });
      if (!setup) {
        return res.status(404).json({ message: 'Setup not found or does not belong to you' });
      }
    }

    const parseNum = (val) => (val !== undefined && val !== null && val !== '' && !Number.isNaN(Number(val))) ? parseFloat(val) : null;

    const parsedRR = parseRiskRewardInput(riskRewardRatio);
    if (!parsedRR.valid) {
      return res.status(400).json({ message: parsedRR.error });
    }

    const parsedEntryPrice = parseNum(entryPrice);
    const parsedStopLoss = parseNum(stopLoss);
    const parsedTakeProfit = parseNum(takeProfit);
    const parsedExitPrice = parseNum(exitPrice);
    const parsedLotSize = parseNum(lotSize);
    let parsedRiskAmount = parseNum(riskAmount);
    const parsedProfitLoss = parseNum(profitLossAmount);

    if (parsedLotSize !== null && parsedLotSize <= 0) {
      return res.status(400).json({ message: 'Lot size must be greater than 0.' });
    }
    if (parsedRiskAmount !== null && parsedRiskAmount < 0) {
      return res.status(400).json({ message: 'Risk amount cannot be negative.' });
    }

    const parsedPips = parseNum(pips);
    const computedPips = parsedPips !== null ? parsedPips : calculatePips({
      pair,
      direction,
      entryPrice: parsedEntryPrice,
      exitPrice: parsedExitPrice,
    });

    const tradeStatus = status || 'ACTIVE';
    const rawResult = result || 'OPEN';

    // Server-side financial risk validation & prop-firm enforcement for PLANNED / ACTIVE trades
    if (tradeStatus === 'PLANNED' || tradeStatus === 'ACTIVE') {
      const { calculateTradeRiskServer } = require('../services/riskCalculationService');
      let serverCalcRisk = null;
      if (parsedLotSize && parsedEntryPrice && parsedStopLoss && pair) {
        const calc = await calculateTradeRiskServer({
          pair: pair.toUpperCase().trim(),
          direction,
          entryPrice: parsedEntryPrice,
          stopLoss: parsedStopLoss,
          lotSize: parsedLotSize,
          accountCurrency: account.currency || 'USD',
        });
        if (calc.riskAmount !== null) {
          serverCalcRisk = calc.riskAmount;
          if (parsedRiskAmount === null) {
            parsedRiskAmount = calc.riskAmount;
          }
        }
      }

      if (account.isPropFirmAccount && account.propFirmAccount) {
        const propFirmRiskGuard = require('../services/propFirmRiskGuardService');
        const evaluation = await propFirmRiskGuard.evaluateProposedTrade({
          tradingAccountId: account.id,
          userId: req.user.id,
          lotSize: parsedLotSize || 0,
          entryPrice: parsedEntryPrice || 0,
          stopLoss: parsedStopLoss || 0,
          pair: pair.toUpperCase().trim(),
          direction,
          estimatedRiskAmount: Math.max(parsedRiskAmount || 0, serverCalcRisk || 0),
        });
        if (evaluation && evaluation.isPropFirmAccount && !evaluation.canExecuteSafely) {
          return res.status(422).json({
            message: evaluation.hardBlocks?.[0] || 'Trade blocked by prop-firm risk rules.',
            code: 'PROP_FIRM_RULE_VIOLATION',
            hardBlocks: evaluation.hardBlocks || [],
            warnings: evaluation.warnings || [],
            evaluation,
          });
        }
      }
    }

    // Lookup user settings for configurable BE tolerance
    const userSettings = await prisma.userSettings.findUnique({
      where: { userId: req.user.id },
      select: { breakEvenThresholdAmount: true },
    });

    const isManualOverride = isManualResultOverride !== undefined
      ? Boolean(isManualResultOverride)
      : (rawResult && ['WIN', 'LOSS', 'BREAKEVEN'].includes(rawResult));

    const classification = classifyTrade({
      status: tradeStatus,
      direction,
      pair: pair.toUpperCase().trim(),
      entryPrice: parseNum(entryPrice),
      exitPrice: parseNum(exitPrice),
      stopLoss: parseNum(stopLoss),
      initialStopLoss: parseNum(stopLoss),
      lotSize: parseNum(lotSize),
      grossProfit: parseNum(grossProfit),
      commission: parseNum(commission),
      swap: parseNum(swap),
      fees: parseNum(fees),
      profitLossAmount: parseNum(profitLossAmount),
      initialRisk: parseNum(riskAmount),
      breakEvenActivated: breakEvenActivated !== undefined ? Boolean(breakEvenActivated) : false,
      breakEvenPrice: parseNum(breakEvenPrice),
      breakEvenEvidenceSource: breakEvenEvidenceSource || (breakEvenActivated ? 'USER_MANUAL' : null),
      breakEvenEvidenceStatus: breakEvenEvidenceStatus || (breakEvenActivated ? 'USER_CONFIRMED' : null),
      userConfirmedBe: Boolean(breakEvenActivated),
      manualResultOverride: isManualOverride ? rawResult : null,
      userThresholdAmount: userSettings?.breakEvenThresholdAmount !== undefined ? userSettings.breakEvenThresholdAmount : null,
    });

    const isClosed = tradeStatus === 'CLOSED' || ['WIN', 'LOSS', 'BREAKEVEN'].includes(classification.result);

    // Compute historical FX metadata if trade is closed
    let fxRateToReporting = null;
    let fxRateSource = null;
    let fxRateTimestamp = null;

    if (isClosed) {
      const fxDetails = await currencyService.getExchangeRateDetails(account.currency || 'USD', 'USD');
      fxRateToReporting = fxDetails.rate;
      fxRateSource = fxDetails.source;
      fxRateTimestamp = new Date();
    }

    const hasExplicitManualRR = parsedRR.value !== null && (isManualRiskReward === undefined || isManualRiskReward === true || isManualRiskReward === 'true');
    const finalRiskRewardRatio = parsedRR.value !== null
      ? parsedRR.value
      : resolveTradePlannedRiskReward({
          direction,
          entryPrice: parsedEntryPrice,
          stopLoss: parsedStopLoss,
          initialStopLoss: parsedStopLoss,
          takeProfit: parsedTakeProfit,
          exitPrice: parsedExitPrice,
          riskAmount: parsedRiskAmount,
          profitLossAmount: parsedProfitLoss,
          result: classification.result,
        });

    const trade = await prisma.trade.create({
      data: {
        tradingAccountId,
        pair: pair.toUpperCase().trim(),
        direction,
        entryPrice: parsedEntryPrice,
        stopLoss: parsedStopLoss,
        initialStopLoss: parsedStopLoss,
        takeProfit: parsedTakeProfit,
        initialTakeProfit: parsedTakeProfit,
        exitPrice: parsedExitPrice,
        lotSize: parseNum(lotSize),
        riskAmount: parsedRiskAmount,
        rewardAmount: parseNum(rewardAmount),
        profitLossAmount: parsedProfitLoss,
        profitLossPercent: parseNum(profitLossPercent),
        riskRewardRatio: finalRiskRewardRatio,
        isManualRiskReward: hasExplicitManualRR,
        pips: computedPips,
        result: classification.result,
        status: tradeStatus,
        grossProfit: classification.grossProfit,
        commission: classification.commission,
        swap: classification.swap,
        fees: classification.fees,
        breakEvenActivated: classification.breakEvenActivated,
        breakEvenPrice: classification.breakEvenPrice,
        breakEvenActivatedAt: classification.breakEvenActivatedAt || (classification.breakEvenActivated ? new Date() : null),
        breakEvenEvidenceSource: classification.breakEvenEvidenceSource,
        breakEvenEvidenceStatus: classification.breakEvenEvidenceStatus,
        isManualResultOverride: classification.isManualResultOverride,
        classificationSource: classification.classificationSource,
        resultCalculatedAt: classification.resultCalculatedAt,
        session: session || null,
        strategyId: strategyId || null,
        setupId: setupId || null,
        higherTimeframe: higherTimeframe || null,
        entryTimeframe: entryTimeframe || null,
        htfBias: htfBias || null,
        entryReason: entryReason || null,
        exitReason: exitReason || null,
        notesBefore: notesBefore || null,
        notesAfter: notesAfter || null,
        followedPlan: followedPlan !== undefined ? Boolean(followedPlan) : null,
        isAPlusSetup: isAPlusSetup !== undefined ? Boolean(isAPlusSetup) : null,
        newsRelated: newsRelated !== undefined ? Boolean(newsRelated) : null,
        grade: grade || null,
        entryTime: entryTime ? new Date(entryTime) : (tradeStatus === 'PLANNED' ? null : new Date()),
        exitTime: exitTime ? new Date(exitTime) : null,
        fxRateToReporting,
        fxRateSource,
        fxRateTimestamp,
      },
    });

    const { reconcileAccountBalance } = require('../services/accountBalanceService');
    await reconcileAccountBalance(tradingAccountId);
    await syncMentorCohortTradeSharesForTrade(trade, req.user.id);

    // Automatically evaluate Strategy Risk Guard rules across all tiers
    // Automatically evaluate Strategy Risk Guard rules across all tiers
    let riskGuardViolations = [];
    try {
      const { evaluateAndRecordTradeRules } = require('../services/riskGuardService');
      riskGuardViolations = (await evaluateAndRecordTradeRules(trade.id, req.user.id)) || [];
    } catch (rgError) {
      console.warn('[createTrade] Non-critical risk guard evaluation warning:', rgError.message);
    }

    res.status(201).json({
      ...trade,
      riskGuardViolations,
    });
  } catch (error) {
    console.error('Error in createTrade:', error);
    res.status(500).json({ message: 'Failed to create trade' });
  }
};

const getTradeById = async (req, res) => {
  try {
    const trade = await prisma.trade.findFirst({
      where: {
        id: req.params.id,
        tradingAccount: { userId: req.user.id }
      },
      include: {
        tradingAccount: true,
        strategy: true,
        setup: true,
        screenshots: true,
        aiReviews: { orderBy: { createdAt: 'desc' } },
        ruleViolations: { include: { tradeRule: true } },
        emotionLogs: { orderBy: { createdAt: 'desc' } },
        mentorFeedbacks: {
          include: {
            mentor: { select: { id: true, name: true, avatarUrl: true, role: true } }
          },
          orderBy: { createdAt: 'desc' }
        }
      }
    });

    if (!trade) {
      return res.status(404).json({ message: 'Trade not found' });
    }

    // Automatically evaluate Strategy Risk Guard rules across all tiers
    let riskGuardViolations = [];
    try {
      const { evaluateAndRecordTradeRules } = require('../services/riskGuardService');
      riskGuardViolations = (await evaluateAndRecordTradeRules(trade.id, req.user.id)) || [];
    } catch (rgError) {
      console.warn('[getTradeById] Non-critical risk guard evaluation warning:', rgError.message);
    }

    res.json({
      ...trade,
      tradingAccount: sanitizeTradingAccountDto(trade.tradingAccount),
      riskGuardViolations,
    });
  } catch (error) {
    console.error('Error in getTradeById:', error);
    res.status(500).json({ message: 'Failed to fetch trade details' });
  }
};

const updateTrade = async (req, res) => {
  try {
    const trade = await prisma.trade.findFirst({
      where: {
        id: req.params.id,
        tradingAccount: { userId: req.user.id }
      }
    });

    if (!trade) {
      return res.status(404).json({ message: 'Trade not found' });
    }

    if (req.body.tradingAccountId && req.body.tradingAccountId !== trade.tradingAccountId) {
      const targetAccount = await prisma.tradingAccount.findFirst({
        where: { id: req.body.tradingAccountId, userId: req.user.id }
      });
      if (!targetAccount) {
        return res.status(404).json({ message: 'Target trading account not found' });
      }
    }

    if (req.body.strategyId) {
      const strategy = await prisma.strategy.findFirst({
        where: { id: req.body.strategyId, userId: req.user.id }
      });
      if (!strategy) {
        return res.status(404).json({ message: 'Strategy not found or does not belong to you' });
      }
    }

    if (req.body.setupId) {
      const setup = await prisma.setup.findFirst({
        where: { id: req.body.setupId, strategy: { userId: req.user.id } }
      });
      if (!setup) {
        return res.status(404).json({ message: 'Setup not found or does not belong to you' });
      }
    }

    const {
      tradingAccountId,
      pair,
      direction,
      entryPrice,
      stopLoss,
      takeProfit,
      exitPrice,
      lotSize,
      riskAmount,
      rewardAmount,
      profitLossAmount,
      profitLossPercent,
      riskRewardRatio,
      isManualRiskReward,
      pips,
      result,
      status,
      grossProfit,
      commission,
      swap,
      fees,
      breakEvenActivated,
      breakEvenPrice,
      breakEvenEvidenceSource,
      breakEvenEvidenceStatus,
      isManualResultOverride,
      session,
      strategyId,
      setupId,
      higherTimeframe,
      entryTimeframe,
      htfBias,
      entryReason,
      exitReason,
      notesBefore,
      notesAfter,
      followedPlan,
      isAPlusSetup,
      newsRelated,
      grade,
      entryTime,
      exitTime,
    } = req.body;

    const parseNum = (v) => (v === undefined || v === null || v === '' ? null : Number(v));
    const parseOptBool = (v) => (v === true || v === 'true' ? true : (v === false || v === 'false' ? false : undefined));
    const parseDate = (v) => {
      if (v === undefined) return undefined;
      if (!v) return null;
      const d = new Date(v);
      return Number.isNaN(d.getTime()) ? null : d;
    };

    const hasRRInBody = riskRewardRatio !== undefined;
    const parsedRR = hasRRInBody ? parseRiskRewardInput(riskRewardRatio) : { valid: true, value: null };
    if (!parsedRR.valid) {
      return res.status(400).json({ message: parsedRR.error });
    }

    let targetAccountId = trade.tradingAccountId;
    if (tradingAccountId && String(tradingAccountId).trim() && tradingAccountId !== trade.tradingAccountId) {
      const targetAccount = await prisma.tradingAccount.findFirst({
        where: { id: tradingAccountId, userId: req.user.id }
      });
      if (targetAccount) {
        const targetAccess = await getAccountAccessStatus(req.user, targetAccount.id);
        if (!targetAccess.allowed) {
          return res.status(403).json(targetAccess.payload);
        }
        targetAccountId = targetAccount.id;
      }
    }

    const finalEntryPrice = entryPrice !== undefined ? parseNum(entryPrice) : trade.entryPrice;
    const finalExitPrice = exitPrice !== undefined ? parseNum(exitPrice) : trade.exitPrice;
    const finalPair = pair !== undefined ? (pair ? String(pair).toUpperCase().trim() : null) : trade.pair;
    const finalStatus = status || trade.status;
    const finalDirection = direction ? String(direction).toUpperCase() : trade.direction;
    const finalStopLoss = stopLoss !== undefined ? parseNum(stopLoss) : trade.stopLoss;
    const finalTakeProfit = takeProfit !== undefined ? parseNum(takeProfit) : trade.takeProfit;
    const finalLotSize = lotSize !== undefined ? parseNum(lotSize) : trade.lotSize;
    const finalRiskAmount = riskAmount !== undefined ? parseNum(riskAmount) : trade.riskAmount;
    const finalGrossProfit = grossProfit !== undefined ? parseNum(grossProfit) : trade.grossProfit;
    const finalCommission = commission !== undefined ? parseNum(commission) : trade.commission;
    const finalSwap = swap !== undefined ? parseNum(swap) : trade.swap;
    const finalFees = fees !== undefined ? parseNum(fees) : trade.fees;
    const finalProfitLoss = profitLossAmount !== undefined ? parseNum(profitLossAmount) : trade.profitLossAmount;
    const finalBreakEvenActivated = breakEvenActivated !== undefined ? Boolean(breakEvenActivated) : trade.breakEvenActivated;
    const finalBreakEvenPrice = breakEvenPrice !== undefined ? parseNum(breakEvenPrice) : trade.breakEvenPrice;

    // Lookup user settings for configurable BE tolerance
    const userSettings = await prisma.userSettings.findUnique({
      where: { userId: req.user.id },
      select: { breakEvenThresholdAmount: true },
    });

    const isManualOverride = isManualResultOverride !== undefined
      ? Boolean(isManualResultOverride)
      : (result !== undefined
          ? Boolean(result && ['WIN', 'LOSS', 'BREAKEVEN'].includes(result))
          : (profitLossAmount !== undefined ? false : trade.isManualResultOverride));

    const classification = classifyTrade({
      status: finalStatus,
      direction: finalDirection,
      pair: finalPair,
      entryPrice: finalEntryPrice,
      exitPrice: finalExitPrice,
      stopLoss: finalStopLoss,
      initialStopLoss: trade.initialStopLoss,
      lotSize: finalLotSize,
      grossProfit: finalGrossProfit,
      commission: finalCommission,
      swap: finalSwap,
      fees: finalFees,
      profitLossAmount: finalProfitLoss,
      initialRisk: finalRiskAmount,
      breakEvenActivated: finalBreakEvenActivated,
      breakEvenPrice: finalBreakEvenPrice,
      breakEvenEvidenceSource: breakEvenEvidenceSource !== undefined ? breakEvenEvidenceSource : trade.breakEvenEvidenceSource,
      breakEvenEvidenceStatus: breakEvenEvidenceStatus !== undefined ? breakEvenEvidenceStatus : trade.breakEvenEvidenceStatus,
      userConfirmedBe: Boolean(finalBreakEvenActivated),
      manualResultOverride: isManualOverride ? (result || trade.result) : null,
      userThresholdAmount: userSettings?.breakEvenThresholdAmount !== undefined ? userSettings.breakEvenThresholdAmount : null,
    });

    let computedPips = pips !== undefined ? parseNum(pips) : null;
    if (computedPips === null && finalEntryPrice !== null && finalExitPrice !== null && finalPair && finalDirection) {
      computedPips = calculatePips({
        pair: finalPair,
        direction: finalDirection,
        entryPrice: finalEntryPrice,
        exitPrice: finalExitPrice,
      });
    }

    const isClosed = finalStatus === 'CLOSED' || ['WIN', 'LOSS', 'BREAKEVEN'].includes(classification.result);

    let fxRateToReporting = undefined;
    let fxRateSource = undefined;
    let fxRateTimestamp = undefined;

    if (isClosed) {
      if (!trade.fxRateToReporting || trade.status !== 'CLOSED' || targetAccountId !== trade.tradingAccountId) {
        const account = await prisma.tradingAccount.findUnique({
          where: { id: targetAccountId },
          select: { currency: true },
        });
        if (account) {
          const fxDetails = await currencyService.getExchangeRateDetails(account.currency || 'USD', 'USD');
          fxRateToReporting = fxDetails.rate;
          fxRateSource = fxDetails.source;
          fxRateTimestamp = new Date();
        }
      }
    } else if (trade.status === 'CLOSED') {
      fxRateToReporting = null;
      fxRateSource = null;
      fxRateTimestamp = null;
    }

    const parsedIsManualRR = parseOptBool(isManualRiskReward);
    const shouldBackfillInitialSL = trade.initialStopLoss === null && finalStopLoss !== null && finalEntryPrice !== null && (
      finalDirection === 'BUY' ? finalStopLoss < finalEntryPrice : finalStopLoss > finalEntryPrice
    );
    const effectiveInitialSL = trade.initialStopLoss ?? (shouldBackfillInitialSL ? finalStopLoss : null);

    const rrInputForAuto = {
      direction: finalDirection,
      entryPrice: finalEntryPrice,
      stopLoss: finalStopLoss,
      initialStopLoss: effectiveInitialSL,
      takeProfit: finalTakeProfit,
      exitPrice: finalExitPrice,
      riskAmount: finalRiskAmount,
      profitLossAmount: finalProfitLoss,
      result: classification.result,
    };

    let nextRiskRewardRatio = undefined;
    let nextIsManualRiskReward = undefined;

    if (hasRRInBody) {
      if (parsedRR.value !== null) {
        nextRiskRewardRatio = parsedRR.value;
        nextIsManualRiskReward = parsedIsManualRR !== undefined ? parsedIsManualRR : true;
      } else if (parsedIsManualRR === false) {
        nextRiskRewardRatio = resolveTradePlannedRiskReward(rrInputForAuto);
        nextIsManualRiskReward = false;
      } else {
        nextRiskRewardRatio = null;
        nextIsManualRiskReward = false;
      }
    } else if (parsedIsManualRR === false) {
      nextRiskRewardRatio = resolveTradePlannedRiskReward(rrInputForAuto);
      nextIsManualRiskReward = false;
    } else if (!trade.isManualRiskReward) {
      const pricingModified =
        entryPrice !== undefined ||
        stopLoss !== undefined ||
        takeProfit !== undefined ||
        exitPrice !== undefined ||
        direction !== undefined ||
        riskAmount !== undefined ||
        profitLossAmount !== undefined;
      if (pricingModified) {
        nextRiskRewardRatio = resolveTradePlannedRiskReward(rrInputForAuto);
      }
    }

    const updatedTrade = await prisma.trade.update({
      where: { id: req.params.id },
      data: {
        tradingAccountId: targetAccountId,
        pair: finalPair,
        direction: finalDirection,
        entryPrice: finalEntryPrice,
        stopLoss: finalStopLoss,
        ...(shouldBackfillInitialSL && { initialStopLoss: finalStopLoss }),
        takeProfit: takeProfit !== undefined ? parseNum(takeProfit) : undefined,
        exitPrice: finalExitPrice,
        lotSize: finalLotSize,
        riskAmount: finalRiskAmount,
        rewardAmount: rewardAmount !== undefined ? parseNum(rewardAmount) : undefined,
        profitLossAmount: finalProfitLoss,
        profitLossPercent: profitLossPercent !== undefined ? parseNum(profitLossPercent) : undefined,
        riskRewardRatio: nextRiskRewardRatio,
        isManualRiskReward: nextIsManualRiskReward,
        pips: computedPips !== null ? computedPips : undefined,
        result: classification.result,
        status: finalStatus,
        grossProfit: classification.grossProfit,
        commission: classification.commission,
        swap: classification.swap,
        fees: classification.fees,
        breakEvenActivated: classification.breakEvenActivated,
        breakEvenPrice: classification.breakEvenPrice,
        breakEvenActivatedAt: classification.breakEvenActivatedAt || (classification.breakEvenActivated ? (trade.breakEvenActivatedAt || new Date()) : null),
        breakEvenEvidenceSource: classification.breakEvenEvidenceSource,
        breakEvenEvidenceStatus: classification.breakEvenEvidenceStatus,
        isManualResultOverride: classification.isManualResultOverride,
        classificationSource: classification.classificationSource,
        resultCalculatedAt: classification.resultCalculatedAt,
        session: session !== undefined ? (session || null) : undefined,
        strategyId: strategyId !== undefined ? (strategyId || null) : undefined,
        setupId: setupId !== undefined ? (setupId || null) : undefined,
        higherTimeframe: higherTimeframe !== undefined ? (higherTimeframe || null) : undefined,
        entryTimeframe: entryTimeframe !== undefined ? (entryTimeframe || null) : undefined,
        htfBias: htfBias !== undefined ? (htfBias || null) : undefined,
        entryReason: entryReason !== undefined ? (entryReason || null) : undefined,
        exitReason: exitReason !== undefined ? (exitReason || null) : undefined,
        notesBefore: notesBefore !== undefined ? (notesBefore || null) : undefined,
        notesAfter: notesAfter !== undefined ? (notesAfter || null) : undefined,
        followedPlan: followedPlan !== undefined ? Boolean(followedPlan) : undefined,
        isAPlusSetup: isAPlusSetup !== undefined ? Boolean(isAPlusSetup) : undefined,
        newsRelated: newsRelated !== undefined ? Boolean(newsRelated) : undefined,
        grade: grade !== undefined ? (grade || null) : undefined,
        entryTime: entryTime !== undefined ? parseDate(entryTime) : undefined,
        exitTime: exitTime !== undefined ? parseDate(exitTime) : undefined,
        ...(fxRateToReporting !== undefined && { fxRateToReporting, fxRateSource, fxRateTimestamp }),
      }
    });

    const { reconcileAccountBalance } = require('../services/accountBalanceService');
    await reconcileAccountBalance(trade.tradingAccountId);
    if (targetAccountId !== trade.tradingAccountId) {
      await reconcileAccountBalance(targetAccountId);
    }
    await syncMentorCohortTradeSharesForTrade(updatedTrade, req.user.id);

    // Automatically evaluate Strategy Risk Guard rules across all tiers
    const { evaluateAndRecordTradeRules } = require('../services/riskGuardService');
    const riskGuardViolations = await evaluateAndRecordTradeRules(updatedTrade.id, req.user.id);

    res.json({
      ...updatedTrade,
      riskGuardViolations: riskGuardViolations || [],
    });
  } catch (error) {
    console.error('Error in updateTrade:', error);
    res.status(500).json({ message: 'Failed to update trade' });
  }
};

const deleteTrade = async (req, res) => {
  try {
    const trade = await prisma.trade.findFirst({
      where: {
        id: req.params.id,
        tradingAccount: { userId: req.user.id }
      }
    });

    if (!trade) {
      return res.status(404).json({ message: 'Trade not found' });
    }

    const accountId = trade.tradingAccountId;

    await prisma.trade.delete({
      where: { id: req.params.id }
    });

    const { reconcileAccountBalance } = require('../services/accountBalanceService');
    await reconcileAccountBalance(accountId);

    res.json({ message: 'Trade removed successfully' });
  } catch (error) {
    console.error('Error in deleteTrade:', error);
    res.status(500).json({ message: 'Failed to delete trade' });
  }
};

const VALID_TRADE_SESSIONS = new Set(['ASIAN', 'LONDON', 'NEW_YORK', 'LONDON_NEW_YORK_OVERLAP', 'OTHER']);
const VALID_TRADE_GRADES = new Set(['A_PLUS', 'A', 'B', 'C', 'D', 'MISTAKE']);
const VALID_EMOTION_STAGES = new Set(['BEFORE_TRADE', 'DURING_TRADE', 'AFTER_TRADE']);
const VALID_EMOTIONS = new Set([
  'CALM', 'CONFIDENT', 'ANXIOUS', 'GREEDY', 'FEARFUL',
  'ANGRY', 'FOMO', 'REVENGE_MINDSET', 'DISCIPLINED', 'REGRETFUL', 'FRUSTRATED',
]);
const VALID_VIOLATION_SEVERITIES = new Set(['MINOR', 'MODERATE', 'MAJOR']);

const parseTriStateBoolean = (val) => {
  if (val === undefined) return undefined;
  if (val === null || val === '') return null;
  if (typeof val === 'boolean') return val;
  if (val === 'true') return true;
  if (val === 'false') return false;
  return Boolean(val);
};

const updateTradeReview = async (req, res) => {
  try {
    const trade = await prisma.trade.findFirst({
      where: {
        id: req.params.id,
        tradingAccount: { userId: req.user.id }
      }
    });

    if (!trade) {
      return res.status(404).json({ message: 'Trade not found' });
    }

    const {
      session,
      higherTimeframe,
      entryTimeframe,
      htfBias,
      entryReason,
      exitReason,
      notesBefore,
      notesAfter,
      grade,
      followedPlan,
      isAPlusSetup,
      newsRelated,
      ruleViolations,
      emotionLogs,
    } = req.body;

    if (session !== undefined && session !== null && session !== '' && !VALID_TRADE_SESSIONS.has(session)) {
      return res.status(400).json({ message: 'Invalid trading session value.' });
    }
    if (grade !== undefined && grade !== null && grade !== '' && !VALID_TRADE_GRADES.has(grade)) {
      return res.status(400).json({ message: 'Invalid trade grade value.' });
    }

    if (Array.isArray(ruleViolations) && ruleViolations.length > 0) {
      const ruleIds = [...new Set(ruleViolations.map((v) => v?.tradeRuleId).filter(Boolean))];
      if (ruleIds.length > 0) {
        const ownedRules = await prisma.tradeRule.findMany({
          where: { id: { in: ruleIds }, userId: req.user.id },
          select: { id: true },
        });
        const ownedRuleSet = new Set(ownedRules.map((r) => r.id));
        if (ruleIds.some((id) => !ownedRuleSet.has(id))) {
          return res.status(403).json({ message: 'One or more rule IDs do not belong to your account.' });
        }
      }
    }

    const updated = await prisma.$transaction(async (tx) => {
      await tx.trade.update({
        where: { id: req.params.id },
        data: {
          session: session !== undefined ? (session || null) : undefined,
          higherTimeframe: higherTimeframe !== undefined ? (higherTimeframe || null) : undefined,
          entryTimeframe: entryTimeframe !== undefined ? (entryTimeframe || null) : undefined,
          htfBias: htfBias !== undefined ? (htfBias || null) : undefined,
          entryReason: entryReason !== undefined ? (entryReason || null) : undefined,
          exitReason: exitReason !== undefined ? (exitReason || null) : undefined,
          notesBefore: notesBefore !== undefined ? (notesBefore || null) : undefined,
          notesAfter: notesAfter !== undefined ? (notesAfter || null) : undefined,
          grade: grade !== undefined ? (grade || null) : undefined,
          followedPlan: parseTriStateBoolean(followedPlan),
          isAPlusSetup: parseTriStateBoolean(isAPlusSetup),
          newsRelated: parseTriStateBoolean(newsRelated),
        },
      });

      if (Array.isArray(ruleViolations)) {
        await tx.tradeRuleViolation.deleteMany({ where: { tradeId: req.params.id } });
        const validViolations = ruleViolations.filter(
          (v) => v && v.tradeRuleId && VALID_VIOLATION_SEVERITIES.has(String(v.severity || 'MINOR').toUpperCase())
        );
        if (validViolations.length > 0) {
          await tx.tradeRuleViolation.createMany({
            data: validViolations.map((v) => ({
              tradeId: req.params.id,
              tradeRuleId: v.tradeRuleId,
              severity: String(v.severity || 'MINOR').toUpperCase(),
              note: v.note ? String(v.note).slice(0, 1000) : null,
            })),
          });
        }
      }

      if (Array.isArray(emotionLogs)) {
        await tx.emotionLog.deleteMany({ where: { tradeId: req.params.id } });
        const validLogs = emotionLogs.filter(
          (e) =>
            e &&
            VALID_EMOTION_STAGES.has(String(e.stage || '').toUpperCase()) &&
            VALID_EMOTIONS.has(String(e.emotion || '').toUpperCase())
        );
        if (validLogs.length > 0) {
          await tx.emotionLog.createMany({
            data: validLogs.map((e) => ({
              tradeId: req.params.id,
              stage: String(e.stage).toUpperCase(),
              emotion: String(e.emotion).toUpperCase(),
              intensity: Math.min(10, Math.max(1, Number.parseInt(e.intensity, 10) || 5)),
              note: e.note ? String(e.note).slice(0, 1000) : null,
            })),
          });
        }
      }

      return tx.trade.findUnique({
        where: { id: req.params.id },
        include: {
          ruleViolations: { include: { tradeRule: true } },
          emotionLogs: true,
          screenshots: true,
        },
      });
    });

    res.json(updated);
  } catch (error) {
    console.error('Error in updateTradeReview:', error);
    res.status(500).json({ message: 'Failed to update trade review' });
  }
};

const exportTradesCsv = async (req, res) => {
  try {
    const trades = await prisma.trade.findMany({
      where: buildTradeListWhere(req.query, req.user.id),
      include: { tradingAccount: { select: { name: true, currency: true } } },
      orderBy: { entryTime: 'desc' },
    });

    if (trades.length === 0) {
      return res.status(404).json({ message: 'No trades found to export.' });
    }

    const headers = [
      'id', 'account', 'currency', 'pair', 'direction', 'entryPrice', 'stopLoss', 
      'takeProfit', 'exitPrice', 'lotSize', 'riskAmount', 'rewardAmount',
      'profitLossAmount', 'profitLossPercent', 'riskRewardRatio', 'pips',
      'status', 'result', 'session', 'fxRateToReporting', 'fxRateSource', 'fxRateTimestamp',
      'higherTimeframe', 'entryTimeframe', 'htfBias', 'entryReason', 'exitReason',
      'notesBefore', 'notesAfter', 'followedPlan', 'isAPlusSetup', 'newsRelated', 'grade',
      'entryTime', 'exitTime'
    ];

    const escapeCsvField = (val) => {
      if (val === null || val === undefined) return '';
      let str = String(val);
      const isPlainNumber = typeof val === 'number' || /^-?\d+(\.\d+)?$/.test(str.trim());
      if (!isPlainNumber && /^[=+\-@\t\r]/.test(str)) {
        str = `'${str}`;
      }
      if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
        return `"${str.replace(/"/g, '""')}"`;
      }
      return str;
    };

    const csvLines = [headers.join(',')];

    trades.forEach(t => {
      const row = [
        t.id,
        t.tradingAccount?.name || '',
        t.tradingAccount?.currency || 'USD',
        t.pair || '',
        t.direction || '',
        t.entryPrice ?? '',
        t.stopLoss ?? '',
        t.takeProfit ?? '',
        t.exitPrice ?? '',
        t.lotSize ?? '',
        t.riskAmount ?? '',
        t.rewardAmount ?? '',
        t.profitLossAmount ?? '',
        t.profitLossPercent ?? '',
        t.riskRewardRatio ?? '',
        t.pips ?? '',
        t.status || '',
        t.result || '',
        t.session || '',
        t.fxRateToReporting ?? '',
        t.fxRateSource || '',
        t.fxRateTimestamp ? new Date(t.fxRateTimestamp).toISOString() : '',
        t.higherTimeframe || '',
        t.entryTimeframe || '',
        t.htfBias || '',
        t.entryReason || '',
        t.exitReason || '',
        t.notesBefore || '',
        t.notesAfter || '',
        t.followedPlan ?? '',
        t.isAPlusSetup ?? '',
        t.newsRelated ?? '',
        t.grade || '',
        t.entryTime ? new Date(t.entryTime).toISOString() : '',
        t.exitTime ? new Date(t.exitTime).toISOString() : '',
      ];
      csvLines.push(row.map(escapeCsvField).join(','));
    });

    res.setHeader('Content-disposition', 'attachment; filename=jahzjournals_trades.csv');
    res.setHeader('Content-type', 'text/csv');
    res.status(200).send(csvLines.join('\n'));
  } catch (error) {
    console.error('Error exporting trades CSV:', error);
    res.status(500).json({ message: 'Could not export trades at this time.' });
  }
};

/**
 * Get Unique Traded Pairs (scoped to user or specific account)
 * GET /api/trades/traded-pairs?accountId=...
 */
const getTradedPairs = async (req, res) => {
  try {
    const { accountId } = req.query;
    const where = {
      tradingAccount: { userId: req.user.id },
    };
    if (accountId) {
      where.tradingAccountId = accountId;
    }
    const pairs = await prisma.trade.findMany({
      where,
      select: { pair: true },
      distinct: ['pair'],
      orderBy: { pair: 'asc' },
    });
    const pairList = pairs.map((p) => p.pair).filter(Boolean);
    res.json(pairList);
  } catch (error) {
    console.error('Error fetching traded pairs:', error);
    res.status(500).json({ message: 'Failed to fetch traded pairs' });
  }
};

const captureTradeFromScreenshot = async (req, res) => {
  let aiRequest = null;
  try {
    const { checkAiAllowance } = require('../services/entitlementService');
    const limitCheck = await checkAiAllowance(req.user, 'AI_TRADE_CAPTURE');
    if (!limitCheck.allowed) {
      return res.status(403).json(limitCheck.payload);
    }

    const userSettings = await prisma.userSettings.findUnique({
      where: { userId: req.user.id },
      select: {
        breakEvenThresholdAmount: true,
        allowScreenshotAnalysis: true,
        includeScreenshots: true,
      },
    });

    const isScreenshotAllowed = userSettings
      ? (userSettings.allowScreenshotAnalysis === true || userSettings.includeScreenshots === true)
      : true;
    if (!isScreenshotAllowed) {
      return res.status(403).json({
        error: 'SCREENSHOT_ANALYSIS_DISABLED',
        message: 'Screenshot analysis is disabled in your privacy settings. Enable "Include screenshots" or "Allow screenshot analysis" in Settings to use this feature.',
      });
    }

    if (!req.file || !req.file.buffer) {
      return res.status(400).json({ message: 'Please upload a trade screenshot to analyze.' });
    }

    aiRequest = await prisma.aiRequest.create({
      data: {
        userId: req.user.id,
        featureType: 'SCREENSHOT_REVIEW',
        status: 'PROCESSING',
        provider: 'Pending',
        model: 'Pending',
        promptVersion: '1.0',
        startedAt: new Date(),
        inputSnapshot: {
          source: 'legacy_capture_screenshot',
          mimeType: req.file.mimetype || 'image/png',
        },
      },
    });

    const { extractTradeFromScreenshot } = require('../jobs/processors/processScreenshotTradeCapture');
    const userThresholdAmount = userSettings?.breakEvenThresholdAmount !== undefined ? userSettings.breakEvenThresholdAmount : null;

    const result = await extractTradeFromScreenshot({
      imageBuffer: req.file.buffer,
      mimeType: req.file.mimetype || 'image/png',
      userThresholdAmount,
      mockExtraction: process.env.NODE_ENV === 'production' ? null : (req.body?.mockExtraction || null),
    });

    await prisma.aiRequest.update({
      where: { id: aiRequest.id },
      data: {
        status: 'COMPLETED',
        provider: result?.provider || 'Vision',
        model: result?.model || 'Vision',
        completedAt: new Date(),
        structuredOutput: result,
      },
    }).catch(() => {});

    res.json(result);
  } catch (error) {
    console.error('Error extracting trade from screenshot:', error);
    if (aiRequest?.id) {
      await prisma.aiRequest.update({
        where: { id: aiRequest.id },
        data: {
          status: 'FAILED',
          completedAt: new Date(),
          errorMessage: String(error.message || 'Screenshot extraction failed').slice(0, 500),
        },
      }).catch(() => {});
    }
    res.status(500).json({ message: 'Failed to extract trade from screenshot.' });
  }
};

module.exports = {
  getTrades,
  createTrade,
  getTradeById,
  updateTrade,
  deleteTrade,
  updateTradeReview,
  exportTradesCsv,
  getTradedPairs,
  captureTradeFromScreenshot,
};
