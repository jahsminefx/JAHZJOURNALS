const prisma = require('../config/prisma');
const propFirmRuleEngine = require('./propFirmRuleEngine');
const propFirmRiskGuardService = require('./propFirmRiskGuardService');
const {
  resolveDailyLossLimitAmount,
  calculateTradeRiskServer,
} = require('./riskCalculationService');

const evaluateTradeAgainstRules = async (userId, tradeData = {}) => {
  const warnings = [];
  const hardBlocks = [];

  const settings = await prisma.userSettings.findUnique({ where: { userId } });
  const account = tradeData.tradingAccountId
    ? await prisma.tradingAccount.findFirst({
        where: { id: tradeData.tradingAccountId, userId },
        include: { propFirmAccount: true },
      })
    : null;

  if (!settings && !account?.propFirmAccount) {
    return { warnings, hardBlocks, allowed: true, serverCalculatedRisk: null };
  }

  const currency = account?.currency || 'USD';
  const sym = currency === 'USD' ? '$' : `${currency} `;
  const referenceBalance = Number(account?.currentBalance ?? account?.startingBalance ?? 0);

  // Independently compute monetary risk server-side (never trust tampered low client riskAmount)
  const clientRisk = Number(tradeData.riskAmount) || 0;
  let serverCalculatedRisk = null;
  if (Number(tradeData.lotSize) > 0 && Number(tradeData.entryPrice) > 0 && Number(tradeData.stopLoss) > 0 && tradeData.pair) {
    const calc = await calculateTradeRiskServer({
      pair: tradeData.pair,
      direction: tradeData.direction || 'BUY',
      entryPrice: tradeData.entryPrice,
      stopLoss: tradeData.stopLoss,
      lotSize: tradeData.lotSize,
      accountCurrency: currency,
      customSpec: tradeData.customSpec || null,
      spreadPips: tradeData.spreadPips || 0,
      slippagePips: tradeData.slippagePips || 0,
      commissionPerLot: tradeData.commissionPerLot || 0,
      commissionType: tradeData.commissionType || 'ROUND_TRIP',
    });
    if (calc.riskAmount !== null) {
      serverCalculatedRisk = calc.riskAmount;
    }
  }
  const effectiveRiskAmount = Math.max(clientRisk, serverCalculatedRisk || 0);

  // 1. Percentage-aware Daily Loss Limit check (NEVER compares % directly to currency!)
  if (effectiveRiskAmount > 0) {
    const resolvedDaily = resolveDailyLossLimitAmount({
      account,
      userSettings: settings,
      referenceBalance,
    });
    if (resolvedDaily.enabled && resolvedDaily.limitAmount !== null && resolvedDaily.limitAmount > 0) {
      if (effectiveRiskAmount > resolvedDaily.limitAmount && !account?.propFirmAccount) {
        if (settings?.warnRiskAboveLimit !== false) {
          warnings.push(
            `Risk of ${sym}${effectiveRiskAmount.toFixed(2)} exceeds your daily loss limit of ${sym}${resolvedDaily.limitAmount.toFixed(2)}${resolvedDaily.limitPercent ? ` (${resolvedDaily.limitPercent}%)` : ''}.`
          );
        }
      }
    }
  }

  // 2. R:R check
  const parsedTradeRR = (tradeData.riskRewardRatio !== null && tradeData.riskRewardRatio !== undefined && tradeData.riskRewardRatio !== '')
    ? Number(tradeData.riskRewardRatio)
    : null;
  if (parsedTradeRR !== null && Number.isFinite(parsedTradeRR) && settings?.minimumRiskRewardRatio) {
    if (parsedTradeRR > 0 && parsedTradeRR < settings.minimumRiskRewardRatio && settings?.warnRiskRewardBelowMinimum !== false) {
      warnings.push(`Target R:R ${parsedTradeRR} is lower than your minimum rule of ${settings.minimumRiskRewardRatio}.`);
    }
  }

  // 3. Stop loss check
  if (!tradeData.stopLoss) {
    warnings.push('Trading without a Stop Loss is a highly dangerous practice.');
  }

  // 4. Session check
  if (tradeData.session && settings?.preferredSession) {
    if (tradeData.session !== settings.preferredSession && settings.preferredSession !== 'OTHER') {
      warnings.push(`Trading outside your preferred session (${settings.preferredSession}).`);
    }
  }

  // 5. Timezone-aware max losses per day + Authoritative Prop-Firm Guard
  let propFirmEvaluation = null;
  if (account) {
    const resetTime = account.propFirmAccount?.dailyResetTime || '00:00';
    const resetTz = account.propFirmAccount?.dailyResetTimezone || 'UTC';
    const { currentDayResetUtc } = propFirmRuleEngine.calculateDailyResetBoundaries(resetTime, resetTz);

    const todayLosses = await prisma.trade.count({
      where: {
        tradingAccountId: account.id,
        result: 'LOSS',
        OR: [
          { exitTime: { gte: currentDayResetUtc } },
          { exitTime: null, entryTime: { gte: currentDayResetUtc } },
        ],
      },
    });

    if (settings?.maxLossesPerDay && todayLosses >= settings.maxLossesPerDay) {
      hardBlocks.push(`Daily loss count limit reached (${settings.maxLossesPerDay} losses today).`);
    }

    if (account.isPropFirmAccount && account.propFirmAccount) {
      propFirmEvaluation = await propFirmRiskGuardService.evaluateProposedTrade({
        tradingAccountId: account.id,
        userId,
        lotSize: Number(tradeData.lotSize) || 0,
        entryPrice: Number(tradeData.entryPrice) || 0,
        stopLoss: Number(tradeData.stopLoss) || 0,
        pair: tradeData.pair || '',
        direction: tradeData.direction || 'BUY',
        estimatedRiskAmount: effectiveRiskAmount,
        customSpec: tradeData.customSpec || null,
        spreadPips: tradeData.spreadPips || 0,
        slippagePips: tradeData.slippagePips || 0,
        commissionPerLot: tradeData.commissionPerLot || 0,
        commissionType: tradeData.commissionType || 'ROUND_TRIP',
      });

      if (propFirmEvaluation && propFirmEvaluation.isPropFirmAccount) {
        if (Array.isArray(propFirmEvaluation.hardBlocks)) {
          hardBlocks.push(...propFirmEvaluation.hardBlocks);
        }
        if (Array.isArray(propFirmEvaluation.warnings)) {
          warnings.push(...propFirmEvaluation.warnings);
        }
      }
    }
  }

  const uniqueHardBlocks = Array.from(new Set(hardBlocks));
  const uniqueWarnings = Array.from(new Set(warnings));
  const allowed = uniqueHardBlocks.length === 0;

  return {
    allowed,
    warnings: uniqueWarnings,
    hardBlocks: uniqueHardBlocks,
    serverCalculatedRisk,
    effectiveRiskAmount,
    currency,
    propFirmEvaluation,
    summary: allowed
      ? (uniqueWarnings.length > 0 ? 'You have some strategy warnings, but trade execution is allowed.' : 'Clear for entry. Follow your plan.')
      : 'Trade blocked by discipline or prop-firm rules.',
  };
};

module.exports = {
  evaluateTradeAgainstRules,
};
