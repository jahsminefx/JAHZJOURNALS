const prisma = require('../config/prisma');
const propFirmRuleEngine = require('./propFirmRuleEngine');
const { getInstrumentConfig, normalizeInstrumentKey } = require('./instrumentService');
const {
  calculateTradeRiskServer,
  calculateMaxSafeLotServer,
} = require('./riskCalculationService');

/**
 * Standard pip sizes sourced from shared instrumentService
 */
function getPipSize(pair = '') {
  const key = normalizeInstrumentKey(pair);
  const cfg = getInstrumentConfig(key);
  if (cfg?.pipSize) return cfg.pipSize;
  if (key.includes('JPY')) return 0.01;
  if (key.includes('XAU') || key.includes('GOLD')) return 0.1;
  if (key.includes('XAG') || key.includes('SILVER')) return 0.01;
  if (key.includes('US30') || key.includes('NAS') || key.includes('SPX') || key.includes('BTC')) return 1.0;
  return 0.0001;
}

/**
 * Standard pip value per 1.0 lot in quote currency (USD approximation helper for backwards compatibility)
 */
function getApproxPipValuePerLot(pair = '') {
  const key = normalizeInstrumentKey(pair);
  const cfg = getInstrumentConfig(key);
  if (cfg?.contractSize && cfg?.pipSize) {
    return Number((cfg.contractSize * cfg.pipSize).toFixed(4));
  }
  if (key.includes('XAU') || key.includes('GOLD')) return 10.0;
  if (key.includes('US30') || key.includes('NAS')) return 1.0;
  if (key.includes('BTC')) return 1.0;
  return 10.0;
}

/**
 * Evaluates a proposed trade against the authoritative prop firm compliance engine.
 * Reuses shared riskCalculationService for FX-aware, lot-step-safe monetary risk and maxSafeLotSize.
 */
async function evaluateProposedTrade({
  tradingAccountId,
  userId,
  lotSize = 0,
  entryPrice = 0,
  stopLoss = 0,
  pair = '',
  direction = 'BUY',
  estimatedRiskAmount = null,
  customSpec = null,
  spreadPips = 0,
  slippagePips = 0,
  commissionPerLot = 0,
  commissionType = 'ROUND_TRIP',
  manualConversionRate = null,
}) {
  const compliance = await propFirmRuleEngine.getPropFirmComplianceReport(tradingAccountId, userId);
  if (!compliance) {
    return {
      isPropFirmAccount: false,
      message: 'Not a prop-firm account or account not found',
    };
  }

  let propFirmRecord = null;
  let openTrades = [];
  try {
    propFirmRecord = await prisma.propFirmAccount.findUnique({
      where: { tradingAccountId },
    });
    if (propFirmRecord) {
      openTrades = await prisma.trade.findMany({
        where: { tradingAccountId, status: 'ACTIVE' },
        select: { id: true, riskAmount: true },
      });
    }
  } catch {
    // Gracefully proceed in isolated unit tests that stub compliance without DB rows
  }

  const currency = compliance.currency || 'USD';
  const sym = currency === 'USD' ? '$' : `${currency} `;
  const numericLot = Number(lotSize) || 0;
  const numEntry = Number(entryPrice) || 0;
  const numSL = Number(stopLoss) || 0;
  const clientRisk = Number(estimatedRiskAmount) || 0;

  let serverCalcRisk = 0;
  let fxSource = 'NONE';
  if (numericLot > 0 && numEntry > 0 && numSL > 0 && pair) {
    const serverRisk = await calculateTradeRiskServer({
      pair,
      direction,
      entryPrice: numEntry,
      stopLoss: numSL,
      lotSize: numericLot,
      accountCurrency: currency,
      customSpec,
      spreadPips,
      slippagePips,
      commissionPerLot,
      commissionType,
      manualConversionRate,
    });
    if (serverRisk.riskAmount !== null) {
      serverCalcRisk = serverRisk.riskAmount;
      fxSource = serverRisk.fxSource;
    }
  }

  // Server-authoritative: never let a tampered low client riskAmount mask higher server-computed risk
  const tradeRisk = Math.max(clientRisk, serverCalcRisk);
  const existingOpenRisk = openTrades.reduce((sum, t) => sum + (Number(t.riskAmount) || 0), 0);
  const combinedRisk = Number((tradeRisk + existingOpenRisk).toFixed(2));

  const warnings = [];
  const hardBlocks = [];

  const dailyRemaining = compliance.dailyLoss?.enabled
    ? Math.max(0, Number(compliance.dailyLoss.remainingAllowanceAmount ?? compliance.dailyLoss.remainingAllowance ?? 0))
    : Infinity;
  const drawdownRemaining = Math.max(
    0,
    Number(compliance.overallDrawdown?.remainingAllowanceAmount ?? compliance.overallDrawdown?.remainingAllowance ?? 0)
  );
  const dailyLimitAmount = Number(compliance.dailyLoss?.limitAmount || 0);
  const drawdownLimitAmount = Number(compliance.overallDrawdown?.drawdownLimitAmount ?? compliance.overallDrawdown?.limitAmount ?? 0);

  // 0. Breached / Failed Account Status Check
  const acctStatus = String(propFirmRecord?.accountStatus || compliance.accountStatus || '').toUpperCase();
  if (acctStatus === 'BREACHED' || acctStatus === 'FAILED') {
    hardBlocks.push(`Account Status Block: This prop-firm account is marked ${acctStatus}. New trades are blocked.`);
  }

  // 1. Prohibited / Restricted Symbols (normalized match)
  if (propFirmRecord?.restrictedSymbols?.length && pair) {
    const cleanPair = normalizeInstrumentKey(pair);
    const isRestricted = propFirmRecord.restrictedSymbols.some((s) => {
      const cleanRestricted = normalizeInstrumentKey(s);
      return cleanRestricted && (cleanPair === cleanRestricted || cleanPair.includes(cleanRestricted));
    });
    if (isRestricted) {
      hardBlocks.push(`Restricted Symbol: Trading on ${pair} is prohibited by your prop firm rules.`);
    }
  }

  // 2. Max Lot Size Rule
  if (propFirmRecord?.maxLotSize && numericLot > propFirmRecord.maxLotSize) {
    hardBlocks.push(
      `Max Lot Exceeded: Proposed lot size (${numericLot}) exceeds firm maximum limit of ${propFirmRecord.maxLotSize} lots.`
    );
  }

  // 3. Max Open Positions Rule
  if (propFirmRecord?.maxOpenPositions && propFirmRecord.maxOpenPositions > 0 && openTrades.length >= propFirmRecord.maxOpenPositions) {
    hardBlocks.push(
      `Max Open Positions Exceeded: Account already has ${openTrades.length} open positions (limit: ${propFirmRecord.maxOpenPositions}).`
    );
  }

  // 4. Max Risk Per Trade Percent Rule
  if (propFirmRecord?.maxRiskPerTradePercent && compliance.currentBalance > 0 && tradeRisk > 0) {
    const riskPercent = (tradeRisk / compliance.currentBalance) * 100;
    if (riskPercent > propFirmRecord.maxRiskPerTradePercent) {
      warnings.push(
        `Risk Rule Alert: Planned risk of ${riskPercent.toFixed(2)}% exceeds firm guideline limit of ${propFirmRecord.maxRiskPerTradePercent}%.`
      );
    }
  }

  // 5. Daily Loss & Overall Drawdown Buffer Impacts (includes existing open risk)
  const dailyBufferAfterTrade = compliance.dailyLoss?.enabled
    ? Number((dailyRemaining - combinedRisk).toFixed(2))
    : dailyRemaining;
  const drawdownBufferAfterTrade = Number((drawdownRemaining - combinedRisk).toFixed(2));

  let status = 'SAFE';
  let canExecuteSafely = true;

  if (hardBlocks.length > 0) {
    status = 'POTENTIAL_BREACH';
    canExecuteSafely = false;
  }

  if (compliance.dailyLoss?.enabled && combinedRisk > dailyRemaining) {
    status = 'POTENTIAL_BREACH';
    canExecuteSafely = false;
    hardBlocks.push(
      `Daily Loss Breach Risk: Proposed risk (${sym}${tradeRisk.toFixed(2)}) + open risk (${sym}${existingOpenRisk.toFixed(2)}) = ${sym}${combinedRisk.toFixed(2)}, exceeding remaining daily allowance (${sym}${dailyRemaining.toFixed(2)}).`
    );
  } else if (combinedRisk > drawdownRemaining) {
    status = 'POTENTIAL_BREACH';
    canExecuteSafely = false;
    hardBlocks.push(
      `Overall Drawdown Breach Risk: Combined risk (${sym}${combinedRisk.toFixed(2)}) exceeds remaining distance to liquidation floor (${sym}${drawdownRemaining.toFixed(2)}).`
    );
  } else if (status !== 'POTENTIAL_BREACH') {
    if (
      (compliance.dailyLoss?.enabled && dailyLimitAmount > 0 && dailyBufferAfterTrade <= dailyLimitAmount * 0.15) ||
      (drawdownLimitAmount > 0 && drawdownBufferAfterTrade <= drawdownLimitAmount * 0.15)
    ) {
      status = 'CRITICAL';
      warnings.push(
        `Critical Margin: Proposed trade leaves very thin protection (${sym}${dailyBufferAfterTrade.toFixed(2)} daily / ${sym}${drawdownBufferAfterTrade.toFixed(2)} overall) before breach threshold.`
      );
    } else if (
      compliance.dailyLoss?.enabled &&
      dailyLimitAmount > 0 &&
      dailyBufferAfterTrade <= dailyLimitAmount * 0.35
    ) {
      status = 'CAUTION';
      warnings.push('Caution: Proposed trade consumes more than 65% of your available daily risk budget.');
    }
  }

  // Calculate maximum safe lot size floored strictly to broker lot step (NEVER rounds up!)
  let maxSafeLotSize = null;
  if (numEntry > 0 && numSL > 0 && pair) {
    const bindingAllowance = Math.max(0, Math.min(dailyRemaining, drawdownRemaining) - existingOpenRisk);
    maxSafeLotSize = await calculateMaxSafeLotServer({
      allowanceAmount: bindingAllowance,
      pair,
      entryPrice: numEntry,
      stopLoss: numSL,
      accountCurrency: currency,
      customSpec,
      spreadPips,
      slippagePips,
      commissionPerLot,
      commissionType,
      manualConversionRate,
    });
  }

  let explanation = '';
  if (status === 'SAFE') {
    explanation = `Trade risk of ${sym}${tradeRisk.toFixed(2)} is within your daily buffer (${sym}${dailyRemaining === Infinity ? 'Unlimited' : dailyRemaining.toFixed(2)}) and drawdown allowance (${sym}${drawdownRemaining.toFixed(2)}).`;
  } else if (status === 'POTENTIAL_BREACH') {
    explanation = `Trade risk of ${sym}${tradeRisk.toFixed(2)} breaches an active prop-firm rule! Maximum safe lot size is ${maxSafeLotSize ?? 0}.`;
  } else {
    explanation = `Trade risk of ${sym}${tradeRisk.toFixed(2)} is allowable but leaves tight margin (${sym}${dailyBufferAfterTrade.toFixed(2)} daily remaining).`;
  }

  return {
    isPropFirmAccount: true,
    tradingAccountId,
    accountName: compliance.accountName,
    currency,
    status,
    canExecuteSafely: canExecuteSafely && hardBlocks.length === 0,
    estimatedTradeRisk: tradeRisk,
    serverCalculatedRisk: serverCalcRisk,
    existingOpenRisk,
    combinedRisk,
    fxSource,
    dailyLoss: {
      enabled: Boolean(compliance.dailyLoss?.enabled),
      limitAmount: dailyLimitAmount,
      currentRemaining: dailyRemaining === Infinity ? null : dailyRemaining,
      remainingAfterTrade: dailyBufferAfterTrade === Infinity ? null : dailyBufferAfterTrade,
    },
    overallDrawdown: {
      drawdownType: compliance.overallDrawdown?.drawdownType,
      liquidationFloor: compliance.overallDrawdown?.liquidationFloor,
      highWaterMark: compliance.overallDrawdown?.highWaterMark,
      currentRemaining: drawdownRemaining,
      remainingAfterTrade: drawdownBufferAfterTrade,
    },
    maxSafeLotSize,
    warnings,
    hardBlocks,
    explanation,
    disclaimer:
      'Advisory Risk Guard — JahzJournals calculates compliance based on journaled trades and broker sync. JahzJournals does not physically restrict broker order placement.',
    evaluatedAt: new Date().toISOString(),
  };
}

module.exports = {
  evaluateProposedTrade,
  getPipSize,
  getApproxPipValuePerLot,
};
