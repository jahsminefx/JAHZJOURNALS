import { getInstrumentSpec, SPECIFICATION_SOURCES } from '../config/instrumentSpecs.js';
import { validateCustomBrokerSpec } from '../config/brokerSpecs.js';
import { getExchangeRateDetails, getCurrencySymbol } from './currencyConversionService.js';
import { calculateRiskReward } from '../utils/tradeCalculations.js';

/**
 * Pure Mathematical Position Size & Risk Management Calculator Engine V3
 * Live Broker & Market-Aware Pre-Trade Risk Management System.
 *
 * Deterministic Engine: NO AI is used to calculate position sizes, pip values,
 * execution costs, or prop-firm drawdown limits.
 */

const toPreciseNumber = (val, decimals = 2) => {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return 0;
  return Number.parseFloat(Number(val).toFixed(decimals));
};

export const getStepDecimals = (step = 0.01) => {
  const num = Number(step);
  if (!Number.isFinite(num) || num <= 0) return 2;
  const str = num.toString().toLowerCase();
  if (str.includes('e-')) {
    const [base, exp] = str.split('e-');
    const baseDecimals = (base.split('.')[1] || '').length;
    return Math.min(8, baseDecimals + parseInt(exp, 10));
  }
  const parts = str.split('.');
  return parts[1] ? Math.min(8, parts[1].length) : 0;
};

/**
 * Floor rounding to step precision (e.g., 1.0, 0.1, 0.01, 0.001, 0.0001)
 * Guarantees lot size rounding NEVER increases risk above max intended risk.
 */
export const floorToStep = (value, step = 0.01) => {
  const numVal = Number(value);
  const numStep = Number(step);
  if (!Number.isFinite(numVal) || numVal <= 0 || !Number.isFinite(numStep) || numStep <= 0) return 0;
  const decimals = getStepDecimals(numStep);
  const stepsCount = Math.floor((numVal / numStep) + 1e-9);
  const floored = stepsCount * numStep;
  return Number(floored.toFixed(decimals));
};

export const resolveEffectiveCommissionPerLot = (commissionPerLot = 0, commissionType = 'ROUND_TRIP') => {
  const base = Math.max(0, Number(commissionPerLot) || 0);
  return String(commissionType || 'ROUND_TRIP').toUpperCase() === 'PER_SIDE' ? base * 2 : base;
};

/**
 * Resolves the active daily loss limit as a CURRENCY AMOUNT matching backend riskCalculationService.
 * NEVER compares a percentage setting directly against a monetary risk amount.
 */
export const resolveDailyLossLimitAmount = ({ account = null, userSettings = null, referenceBalance = null } = {}) => {
  const propFirm = account?.propFirmAccount || null;

  if (propFirm && propFirm.dailyLossEnabled === false) {
    return { enabled: false, limitAmount: null, limitPercent: null, source: 'DISABLED' };
  }

  const baseBal = Number(
    referenceBalance ??
    account?.startingBalance ??
    account?.currentBalance ??
    0
  );
  const safeBalance = Number.isFinite(baseBal) && baseBal > 0 ? baseBal : 0;

  if (account?.propFirmCompliance?.dailyLoss) {
    const dl = account.propFirmCompliance.dailyLoss;
    if (dl.enabled === false) {
      return { enabled: false, limitAmount: null, limitPercent: null, source: 'DISABLED' };
    }
    if (dl.limitAmount !== null && dl.limitAmount !== undefined && Number(dl.limitAmount) > 0) {
      return {
        enabled: true,
        limitAmount: Number(Number(dl.limitAmount).toFixed(2)),
        limitPercent: dl.limitPercent ?? null,
        source: 'PROP_FIRM_COMPLIANCE',
      };
    }
  }

  if (propFirm?.dailyLossAmount !== null && propFirm?.dailyLossAmount !== undefined && Number(propFirm.dailyLossAmount) > 0) {
    const amt = Number(propFirm.dailyLossAmount);
    return {
      enabled: true,
      limitAmount: Number(amt.toFixed(2)),
      limitPercent: safeBalance > 0 ? Number(((amt / safeBalance) * 100).toFixed(2)) : null,
      source: 'PROP_FIRM_AMOUNT',
    };
  }

  // Legacy propFirm.dailyLossLimit used in unit tests (currency amount on propFirmAccount only)
  if (propFirm?.dailyLossLimit !== null && propFirm?.dailyLossLimit !== undefined && Number(propFirm.dailyLossLimit) > 0) {
    const amt = Number(propFirm.dailyLossLimit);
    return {
      enabled: true,
      limitAmount: Number(amt.toFixed(2)),
      limitPercent: safeBalance > 0 ? Number(((amt / safeBalance) * 100).toFixed(2)) : null,
      source: 'PROP_FIRM_AMOUNT',
    };
  }

  const percentCandidates = [
    { value: propFirm?.dailyLossPercent, source: 'PROP_FIRM_PERCENT' },
    { value: account?.maxDailyLossPercent, source: 'ACCOUNT_MAX_DAILY_LOSS_PERCENT' },
    { value: userSettings?.dailyDrawdownLimit, source: 'USER_DAILY_DRAWDOWN_LIMIT_PERCENT' },
    { value: userSettings?.dailyLossLimit, source: 'USER_DAILY_LOSS_LIMIT_PERCENT' },
  ];

  for (const candidate of percentCandidates) {
    const pct = Number(candidate.value);
    if (candidate.value !== null && candidate.value !== undefined && candidate.value !== '' && Number.isFinite(pct) && pct > 0) {
      if (safeBalance <= 0) {
        return { enabled: true, limitAmount: null, limitPercent: pct, source: candidate.source };
      }
      return {
        enabled: true,
        limitAmount: Number(((safeBalance * pct) / 100).toFixed(2)),
        limitPercent: pct,
        source: candidate.source,
      };
    }
  }

  return { enabled: false, limitAmount: null, limitPercent: null, source: 'NONE' };
};

/**
 * Primary Position Size & Risk Calculation Engine V3
 */
export const calculatePositionSize = ({
  balance = 10000,
  riskPercent = 1.0,
  riskAmountInput = null,
  entryPrice = 0,
  stopLoss = 0,
  takeProfit = 0,
  stopLossPipsInput = null,
  takeProfitPipsInput = null,
  direction = 'BUY',
  pair = 'EURUSD',
  accountCurrency = 'USD',
  customSpec = null,
  manualConversionRate = null,
  // V3 Execution Cost Parameters
  spreadPips = 0,
  slippagePips = 0,
  commissionPerLot = 0,
  commissionType = 'ROUND_TRIP',
  marketData = null,
  brokerProfile = null,
}) => {
  // 1. Determine Instrument Specification (Standard vs Custom vs Broker Profile)
  let spec = getInstrumentSpec(pair);
  let isCustomSpec = false;
  let customSpecValidation = { isValid: true, errors: [] };

  if (customSpec && Object.keys(customSpec).length > 0) {
    customSpecValidation = validateCustomBrokerSpec(customSpec);
    if (customSpecValidation.isValid) {
      isCustomSpec = true;
      spec = {
        ...spec,
        ...customSpec,
        specificationSource: SPECIFICATION_SOURCES.CUSTOM,
      };
    }
  }

  const numericBalance = Math.max(0, Number(balance) || 0);
  const numericRiskPercent = Math.max(0, Number(riskPercent) || 0);

  // 2. Target Capital at Risk Calculation
  let targetCapitalAtRisk = 0;
  let effectiveRiskPercent = numericRiskPercent;
  if (riskAmountInput !== null && riskAmountInput !== undefined && riskAmountInput !== '') {
    targetCapitalAtRisk = Math.max(0, Number(riskAmountInput) || 0);
    effectiveRiskPercent = numericBalance > 0 ? toPreciseNumber((targetCapitalAtRisk / numericBalance) * 100, 2) : 0;
  } else {
    targetCapitalAtRisk = (numericBalance * numericRiskPercent) / 100;
  }

  const numEntry = Number(entryPrice) || 0;
  const numSL = Number(stopLoss) || 0;
  const numTP = Number(takeProfit) || 0;

  // 3. Price Distance & Stop Loss Pips Calculation
  let priceRiskDistance = 0;
  let stopLossPips = 0;
  let stopTicks = 0;
  let isInvalidSetup = false;
  let setupErrorMessage = null;

  if (stopLossPipsInput !== null && stopLossPipsInput !== undefined && Number(stopLossPipsInput) > 0) {
    stopLossPips = Number(stopLossPipsInput);
    priceRiskDistance = stopLossPips * spec.pipSize;
    stopTicks = priceRiskDistance / spec.tickSize;
  } else if (numEntry > 0 && numSL > 0) {
    if (direction === 'BUY') {
      priceRiskDistance = numEntry - numSL;
      if (priceRiskDistance <= 0) {
        isInvalidSetup = true;
        setupErrorMessage = 'For a BUY order, Stop Loss must be below Entry Price.';
      }
    } else {
      priceRiskDistance = numSL - numEntry;
      if (priceRiskDistance <= 0) {
        isInvalidSetup = true;
        setupErrorMessage = 'For a SELL order, Stop Loss must be above Entry Price.';
      }
    }
    if (priceRiskDistance > 0) {
      stopLossPips = priceRiskDistance / spec.pipSize;
      stopTicks = priceRiskDistance / spec.tickSize;
    }
  }

  // 4. Currency Conversion Details
  const rateDetails = getExchangeRateDetails({
    accountCurrency,
    quoteCurrency: spec.quoteCurrency,
    manualRate: manualConversionRate,
    entryPrice: numEntry,
    pairSymbol: spec.symbol,
  });

  // 5. Pip & Tick Values in Account Currency
  // Use BROKER_TICK_VALUE mode ONLY when user explicitly supplies a custom tickValue override.
  // Otherwise derive tickValue & pipValue cleanly from contractSize * tickSize / contractSize * pipSize
  // so changing Custom Contract Size alone ALWAYS recalculates lot size and P&L consistently.
  const hasExplicitCustomTickValue = Boolean(
    isCustomSpec &&
    customSpec.tickValue !== undefined &&
    customSpec.tickValue !== null &&
    customSpec.tickValue !== '' &&
    Number(customSpec.tickValue) > 0
  );

  let calculationMethod = hasExplicitCustomTickValue ? 'BROKER_TICK_VALUE' : 'STANDARD_CONTRACT';
  let tickValuePerLotInQuote;
  let pipValuePerLotInQuote;

  const effContractSize = Number(spec.contractSize) || 100000;
  const effPipSize = Number(spec.pipSize) || 0.0001;
  const effTickSize = Number(spec.tickSize) || effPipSize;

  if (hasExplicitCustomTickValue) {
    tickValuePerLotInQuote = Number(customSpec.tickValue);
    pipValuePerLotInQuote = tickValuePerLotInQuote * (effPipSize / effTickSize);
  } else if (isCustomSpec) {
    tickValuePerLotInQuote = effContractSize * effTickSize;
    pipValuePerLotInQuote = effContractSize * effPipSize;
  } else {
    pipValuePerLotInQuote = spec.pipValue || (effContractSize * effPipSize);
    tickValuePerLotInQuote = spec.tickValue || (effContractSize * effTickSize);
  }

  const pipValuePerLotInAccount = pipValuePerLotInQuote * rateDetails.rate;
  const tickValuePerLotInAccount = tickValuePerLotInQuote * rateDetails.rate;

  // 6. V3 Execution Costs per 1.00 Lot
  const numSpreadPips = Math.max(0, Number(spreadPips) || 0);
  const numSlippagePips = Math.max(0, Number(slippagePips) || 0);
  const numCommissionPerLot = Math.max(0, Number(commissionPerLot) || 0);
  const effectiveCommissionType = String(commissionType || brokerProfile?.commissionType || 'ROUND_TRIP').toUpperCase();
  const effectiveCommissionPerLot = resolveEffectiveCommissionPerLot(numCommissionPerLot, effectiveCommissionType);
  const valuationMode = hasExplicitCustomTickValue
    ? 'EXPLICIT_TICK_VALUE'
    : (isCustomSpec ? 'DERIVED_CUSTOM_CONTRACT' : 'STANDARD_CONTRACT');

  // Total Execution Cost Per Lot (Stop Distance + Spread + Slippage + Round-Trip Commission)
  const totalPipsDistance = stopLossPips + numSpreadPips + numSlippagePips;
  const costPerLotInAccount = (totalPipsDistance * pipValuePerLotInAccount) + effectiveCommissionPerLot;

  let rawLotSize = 0;

  if (hasExplicitCustomTickValue && effTickSize > 0 && stopTicks > 0 && tickValuePerLotInAccount > 0 && targetCapitalAtRisk > 0 && !isInvalidSetup) {
    calculationMethod = 'BROKER_TICK_VALUE';
    const totalTicksDistance = stopTicks + (numSpreadPips * (effPipSize / effTickSize)) + (numSlippagePips * (effPipSize / effTickSize));
    const tickCostPerLot = (totalTicksDistance * tickValuePerLotInAccount) + effectiveCommissionPerLot;
    if (tickCostPerLot > 0) rawLotSize = targetCapitalAtRisk / tickCostPerLot;
  } else if (stopLossPips > 0 && costPerLotInAccount > 0 && targetCapitalAtRisk > 0 && !isInvalidSetup) {
    calculationMethod = 'STANDARD_CONTRACT';
    rawLotSize = targetCapitalAtRisk / costPerLotInAccount;
  }

  // 7. Dynamic Lot Step Floor Rounding & Min/Max Lot Enforcement
  const lotStep = Number(spec.lotStep) || 0.01;
  const minLot = Number(spec.minLot) || 0.01;
  const maxLot = Number(spec.maxLot) || 100.0;
  const lotDecimals = Math.max(2, getStepDecimals(lotStep));

  let safeLotSize = floorToStep(rawLotSize, lotStep);
  let isBelowMinLot = false;
  let minLotViolationMessage = null;
  let isCappedAtMaxLot = false;
  let maxLotNoticeMessage = null;

  if (rawLotSize > 0 && safeLotSize < minLot) {
    isBelowMinLot = true;
    minLotViolationMessage = `Calculated position size (${toPreciseNumber(rawLotSize, Math.max(4, lotDecimals))} lots) is below your broker's minimum lot size (${minLot} lots).`;
    safeLotSize = 0; // Block execution safely
  } else if (safeLotSize > maxLot) {
    isCappedAtMaxLot = true;
    maxLotNoticeMessage = `Calculated position size (${safeLotSize} lots) exceeded your broker's maximum lot size (${maxLot} lots) and was capped.`;
    safeLotSize = maxLot;
  }

  // 8. Re-calculated Executable Risk Breakdown V3
  const actualPriceRisk = toPreciseNumber(stopLossPips * pipValuePerLotInAccount * safeLotSize, 2);
  const actualSpreadCost = toPreciseNumber(numSpreadPips * pipValuePerLotInAccount * safeLotSize, 2);
  const actualSlippageCost = toPreciseNumber(numSlippagePips * pipValuePerLotInAccount * safeLotSize, 2);
  const actualCommissionCost = toPreciseNumber(effectiveCommissionPerLot * safeLotSize, 2);

  const estimatedTotalRisk = toPreciseNumber(actualPriceRisk + actualSpreadCost + actualSlippageCost + actualCommissionCost, 2);
  const unusedRiskBuffer = toPreciseNumber(targetCapitalAtRisk - estimatedTotalRisk, 2);
  const riskUtilizationPercent = targetCapitalAtRisk > 0 ? toPreciseNumber((estimatedTotalRisk / targetCapitalAtRisk) * 100, 1) : 0;

  // 9. Units & Fractional Lots (strictly uses active custom contractSize when overridden!)
  const effUnitsPerLot = isCustomSpec && customSpec?.contractSize && Number(customSpec.contractSize) > 0
    ? Number(customSpec.contractSize)
    : (spec.unitsPerLot || effContractSize);
  const units = Math.round(safeLotSize * effUnitsPerLot);
  const miniLots = toPreciseNumber(safeLotSize * 10, 1);
  const microLots = toPreciseNumber(safeLotSize * 100, 0);

  // 10. Take Profit & Reward Calculation
  let takeProfitPips = 0;
  let potentialProfitAmount = 0;
  let isInvalidTP = false;
  let riskRewardRatio = null;

  if (takeProfitPipsInput !== null && takeProfitPipsInput !== undefined && takeProfitPipsInput !== '' && Number(takeProfitPipsInput) > 0) {
    takeProfitPips = Number(takeProfitPipsInput);
    potentialProfitAmount = toPreciseNumber(takeProfitPips * pipValuePerLotInAccount * safeLotSize, 2);
    if (stopLossPips > 0) {
      riskRewardRatio = toPreciseNumber(takeProfitPips / stopLossPips, 2);
    }
  } else if (numEntry > 0 && numTP > 0) {
    let tpPriceDistance = 0;
    if (direction === 'BUY') {
      tpPriceDistance = numTP - numEntry;
      if (tpPriceDistance <= 0) isInvalidTP = true;
    } else {
      tpPriceDistance = numEntry - numTP;
      if (tpPriceDistance <= 0) isInvalidTP = true;
    }
    if (tpPriceDistance > 0) {
      takeProfitPips = tpPriceDistance / effPipSize;
      potentialProfitAmount = toPreciseNumber(takeProfitPips * pipValuePerLotInAccount * safeLotSize, 2);
    }
    const rrData = calculateRiskReward(direction, numEntry, numSL, numTP);
    riskRewardRatio = rrData.riskRewardRatio;
  }

  return {
    spec,
    isCustomSpec,
    customSpecValidation,
    balance: numericBalance,
    riskPercent: effectiveRiskPercent,
    targetCapitalAtRisk: toPreciseNumber(targetCapitalAtRisk, 2),

    // Executable Risk Breakdown V3
    actualPriceRisk,
    actualSpreadCost,
    actualSlippageCost,
    actualCommissionCost,
    estimatedTotalRisk,
    actualCapitalAtRisk: estimatedTotalRisk, // Backwards compatible alias
    unusedRiskBuffer,
    riskUtilizationPercent,

    stopLossPips: toPreciseNumber(stopLossPips, 1),
    stopTicks: toPreciseNumber(stopTicks, 1),
    takeProfitPips: toPreciseNumber(takeProfitPips, 1),
    spreadPips: numSpreadPips,
    slippagePips: numSlippagePips,
    commissionPerLot: numCommissionPerLot,
    effectiveCommissionPerLot,
    commissionType: effectiveCommissionType,
    valuationMode,

    pipValuePerLotInQuote: toPreciseNumber(pipValuePerLotInQuote, 4),
    pipValuePerLot: toPreciseNumber(pipValuePerLotInAccount, 4),
    tickValuePerLot: toPreciseNumber(tickValuePerLotInAccount, 4),
    rawLotSize: toPreciseNumber(rawLotSize, Math.max(4, lotDecimals)),
    safeLotSize: Number(safeLotSize.toFixed(lotDecimals)),
    lotStep,
    minLot,
    maxLot,
    isBelowMinLot,
    minLotViolationMessage,
    isCappedAtMaxLot,
    maxLotNoticeMessage,
    units,
    miniLots,
    microLots,
    potentialProfitAmount,
    riskRewardRatio,
    isInvalidSetup,
    setupErrorMessage,
    isInvalidTP,
    accountCurrency,
    rateDetails,
    calculationMethod,
    marketData,
    brokerProfile,
    calculatedAt: new Date().toISOString(),
  };
};

const resolveEffectivePipValueInQuote = (spec, customSpec, isCustomSpec) => {
  const effContractSize = Number(spec.contractSize) || 100000;
  const effPipSize = Number(spec.pipSize) || 0.0001;
  const effTickSize = Number(spec.tickSize) || effPipSize;
  const hasExplicitCustomTickValue = Boolean(
    isCustomSpec &&
    customSpec?.tickValue !== undefined &&
    customSpec?.tickValue !== null &&
    customSpec?.tickValue !== '' &&
    Number(customSpec.tickValue) > 0
  );
  if (hasExplicitCustomTickValue) {
    return Number(customSpec.tickValue) * (effPipSize / effTickSize);
  }
  if (isCustomSpec) {
    return effContractSize * effPipSize;
  }
  return spec.pipValue || (effContractSize * effPipSize);
};

/**
 * Reverse Calculator: "What Stop Loss Can I Afford?"
 */
export const calculateReverseStopLoss = ({
  balance = 10000,
  riskPercent = 1.0,
  riskAmountInput = null,
  lotSize = 0.5,
  pair = 'EURUSD',
  entryPrice = 1.1000,
  direction = 'BUY',
  accountCurrency = 'USD',
  customSpec = null,
  manualConversionRate = null,
}) => {
  let spec = getInstrumentSpec(pair);
  let isCustomSpec = false;
  if (customSpec && validateCustomBrokerSpec(customSpec).isValid) {
    spec = { ...spec, ...customSpec };
    isCustomSpec = true;
  }

  const numLot = Number(lotSize) || 0;
  const numEntry = Number(entryPrice) || 0;
  const capitalAtRisk = (riskAmountInput !== null && riskAmountInput !== undefined && riskAmountInput !== '')
    ? Math.max(0, Number(riskAmountInput) || 0)
    : (Math.max(0, Number(balance) || 0) * Math.max(0, Number(riskPercent) || 0)) / 100;

  const rateDetails = getExchangeRateDetails({
    accountCurrency,
    quoteCurrency: spec.quoteCurrency,
    manualRate: manualConversionRate,
    entryPrice: numEntry,
    pairSymbol: spec.symbol,
  });

  const pipValueInAccount = resolveEffectivePipValueInQuote(spec, customSpec, isCustomSpec) * rateDetails.rate;

  if (numLot <= 0 || pipValueInAccount <= 0) return { maxStopLossPips: 0, suggestedStopLossPrice: null, capitalAtRisk: toPreciseNumber(capitalAtRisk, 2) };

  const maxStopLossPips = capitalAtRisk / (numLot * pipValueInAccount);
  const pipsDistance = maxStopLossPips * spec.pipSize;

  let suggestedStopLossPrice = null;
  if (numEntry > 0) {
    suggestedStopLossPrice = direction === 'BUY'
      ? numEntry - pipsDistance
      : numEntry + pipsDistance;
  }

  return {
    maxStopLossPips: toPreciseNumber(maxStopLossPips, 1),
    suggestedStopLossPrice: suggestedStopLossPrice !== null ? toPreciseNumber(suggestedStopLossPrice, spec.pricePrecision ?? 5) : null,
    capitalAtRisk: toPreciseNumber(capitalAtRisk, 2),
  };
};

/**
 * Reverse Calculator: "What Risk Am I Taking?"
 */
export const calculateReverseRisk = ({
  balance = 10000,
  lotSize = 0.5,
  entryPrice = 1.1000,
  stopLoss = 1.0980,
  stopLossPipsInput = null,
  direction = 'BUY',
  pair = 'EURUSD',
  accountCurrency = 'USD',
  customSpec = null,
  manualConversionRate = null,
}) => {
  let spec = getInstrumentSpec(pair);
  let isCustomSpec = false;
  if (customSpec && validateCustomBrokerSpec(customSpec).isValid) {
    spec = { ...spec, ...customSpec };
    isCustomSpec = true;
  }

  const numEntry = Number(entryPrice) || 0;
  const numSL = Number(stopLoss) || 0;
  const numLot = Number(lotSize) || 0;
  const numBal = Number(balance) || 0;

  let pipsDiff = 0;
  if (stopLossPipsInput !== null && stopLossPipsInput !== undefined && stopLossPipsInput !== '' && Number(stopLossPipsInput) > 0) {
    pipsDiff = Number(stopLossPipsInput);
  } else if (numEntry > 0 && numSL > 0) {
    pipsDiff = direction === 'BUY'
      ? (numEntry - numSL) / spec.pipSize
      : (numSL - numEntry) / spec.pipSize;
  } else {
    return { riskAmount: 0, riskPercent: 0, stopLossPips: 0 };
  }

  if (numLot <= 0) return { riskAmount: 0, riskPercent: 0, stopLossPips: 0 };
  if (pipsDiff <= 0) return { riskAmount: 0, riskPercent: 0, stopLossPips: 0, isInvalid: true };

  const rateDetails = getExchangeRateDetails({
    accountCurrency,
    quoteCurrency: spec.quoteCurrency,
    manualRate: manualConversionRate,
    entryPrice: numEntry,
    pairSymbol: spec.symbol,
  });

  const pipValueInAccount = resolveEffectivePipValueInQuote(spec, customSpec, isCustomSpec) * rateDetails.rate;
  const riskAmount = pipsDiff * pipValueInAccount * numLot;
  const riskPercent = numBal > 0 ? (riskAmount / numBal) * 100 : 0;

  return {
    riskAmount: toPreciseNumber(riskAmount, 2),
    riskPercent: toPreciseNumber(riskPercent, 2),
    stopLossPips: toPreciseNumber(pipsDiff, 1),
    isInvalid: false,
  };
};

/**
 * Risk Scenario Simulator V3 Engine
 * Computes scenario matrix for multiple risk target percentages.
 */
export const generateRiskScenarios = (baseParams) => {
  const scenarioTargets = [0.25, 0.50, 1.00, 1.50, 2.00];

  return scenarioTargets.map((rp) => {
    const res = calculatePositionSize({
      ...baseParams,
      riskPercent: rp,
      riskAmountInput: null,
    });

    return {
      riskPercent: rp,
      targetCapitalAtRisk: res.targetCapitalAtRisk,
      safeLotSize: res.safeLotSize,
      estimatedTotalRisk: res.estimatedTotalRisk,
      unusedRiskBuffer: res.unusedRiskBuffer,
      riskUtilizationPercent: res.riskUtilizationPercent,
      isBelowMinLot: res.isBelowMinLot,
    };
  });
};

/**
 * Expanded 11-Point Broker-Aware & Market-Aware Safety Check V3
 */
export const evaluateTradeRiskCheck = ({
  calculationResult,
  userSettings = {},
  account = null,
  existingOpenTradeRisk = 0,
  openTradesCount = 0,
}) => {
  const warnings = [];
  const hardBlocks = [];
  const checklist = [];

  const {
    estimatedTotalRisk,
    riskPercent,
    stopLossPips,
    riskRewardRatio,
    isInvalidSetup,
    setupErrorMessage,
    safeLotSize,
    isBelowMinLot,
    minLotViolationMessage,
    isCappedAtMaxLot,
    maxLotNoticeMessage,
    rateDetails,
    spec,
    marketData,
    spreadPips,
    slippagePips,
    commissionPerLot,
    effectiveCommissionPerLot,
    commissionType,
    customSpecValidation,
    accountCurrency,
  } = calculationResult;

  const sym = getCurrencySymbol(account?.currency || accountCurrency || 'USD');
  const formatMoney = (val) => `${sym}${Number(val || 0).toFixed(2)}`;
  const propFirmAccount = account?.propFirmAccount || null;

  // 1. RISK CHECK
  const warnRiskEnabled = userSettings?.warnRiskAboveLimit !== false;
  const maxConfiguredRisk = propFirmAccount?.maxRiskPerTradePercent ??
    userSettings?.riskPerTrade ??
    userSettings?.defaultRiskPercent ??
    userSettings?.maxRiskPerTrade ??
    2.0;

  if (propFirmAccount?.maxRiskPerTradePercent && riskPercent > propFirmAccount.maxRiskPerTradePercent) {
    warnings.push(`⚠️ Planned risk (${riskPercent}%) exceeds your prop-firm max risk per trade (${propFirmAccount.maxRiskPerTradePercent}%).`);
    checklist.push({ category: '1. RISK CHECK', label: 'Risk % Threshold', status: 'WARN', detail: `${riskPercent}% > Firm ${propFirmAccount.maxRiskPerTradePercent}%` });
  } else if (riskPercent > 3.5) {
    warnings.push(`🚨 High Risk Alert: Planned risk is ${riskPercent}% of account balance.`);
    checklist.push({ category: '1. RISK CHECK', label: 'Risk % Threshold', status: 'WARN', detail: `${riskPercent}% (High Risk > 3.5%)` });
  } else if (warnRiskEnabled && riskPercent > maxConfiguredRisk) {
    warnings.push(`⚠️ Planned risk (${riskPercent}%) exceeds your max limit of ${maxConfiguredRisk}%.`);
    checklist.push({ category: '1. RISK CHECK', label: 'Risk % Threshold', status: 'WARN', detail: `${riskPercent}% > ${maxConfiguredRisk}%` });
  } else {
    checklist.push({ category: '1. RISK CHECK', label: 'Risk % Threshold', status: 'PASS', detail: `${riskPercent}% of account balance` });
  }

  // 2. STOP CHECK
  if (isInvalidSetup) {
    hardBlocks.push(setupErrorMessage || 'Invalid entry/stop loss price structure.');
    checklist.push({ category: '2. STOP CHECK', label: 'Setup Structure', status: 'FAIL', detail: setupErrorMessage });
  } else if (stopLossPips <= 0) {
    warnings.push('A stop loss is required to calculate safe position size.');
    checklist.push({ category: '2. STOP CHECK', label: 'Stop Loss Distance', status: 'WARN', detail: 'Missing Stop Loss' });
  } else {
    checklist.push({ category: '2. STOP CHECK', label: 'Stop Loss Distance', status: 'PASS', detail: `${stopLossPips} pips` });
  }

  // 3. BROKER CHECK (including customSpecValidation errors!)
  if (customSpecValidation && !customSpecValidation.isValid && customSpecValidation.errors?.length > 0) {
    hardBlocks.push(`🚨 INVALID BROKER SPEC: ${customSpecValidation.errors[0]}`);
    checklist.push({ category: '3. BROKER CHECK', label: 'Broker Lot Boundaries', status: 'FAIL', detail: customSpecValidation.errors[0] });
  } else if (isBelowMinLot) {
    hardBlocks.push(`🚨 BROKER MINIMUM VIOLATION: ${minLotViolationMessage}`);
    checklist.push({ category: '3. BROKER CHECK', label: 'Broker Lot Boundaries', status: 'FAIL', detail: `< ${spec.minLot} min lot` });
  } else if (isCappedAtMaxLot) {
    warnings.push(`⚠️ ${maxLotNoticeMessage}`);
    checklist.push({ category: '3. BROKER CHECK', label: 'Broker Lot Boundaries', status: 'WARN', detail: `Capped at ${spec.maxLot} max lot` });
  } else {
    checklist.push({ category: '3. BROKER CHECK', label: 'Broker Lot Boundaries', status: 'PASS', detail: `${safeLotSize} lots (step: ${spec.lotStep})` });
  }

  // 4. TRADE STRUCTURE CHECK
  if (!isInvalidSetup) {
    checklist.push({ category: '4. TRADE STRUCTURE', label: 'Price Order Structure', status: 'PASS', detail: 'Entry and SL prices valid.' });
  } else {
    checklist.push({ category: '4. TRADE STRUCTURE', label: 'Price Order Structure', status: 'FAIL', detail: 'Invalid Entry / Stop Loss' });
  }

  // 5. R:R CHECK
  const minRR = userSettings?.minimumRiskRewardRatio || 1.5;
  const warnRREnabled = userSettings?.warnRiskRewardBelowMinimum !== false;
  if (warnRREnabled && riskRewardRatio && riskRewardRatio < minRR) {
    warnings.push(`⚠️ Target R:R (1:${riskRewardRatio}) is below your minimum target of 1:${minRR}.`);
    checklist.push({ category: '5. R:R CHECK', label: 'Risk/Reward Target', status: 'WARN', detail: `1:${riskRewardRatio} < Min 1:${minRR}` });
  } else if (riskRewardRatio) {
    checklist.push({ category: '5. R:R CHECK', label: 'Risk/Reward Target', status: 'PASS', detail: `1:${riskRewardRatio}` });
  } else {
    checklist.push({ category: '5. R:R CHECK', label: 'Risk/Reward Target', status: 'PASS', detail: 'No Take Profit Set' });
  }

  // 6. PROP FIRM & COMBINED RISK CHECK (Full backend parity)
  let propFirmDetails = null;
  const isPropFirm = account?.accountCategory === 'PROP_FIRM' || account?.isPropFirmAccount || Boolean(propFirmAccount);
  const startBal = Number(account?.startingBalance || account?.currentBalance || calculationResult.balance || 0);
  const currentBal = Number(account?.currentBalance ?? startBal);

  if (account && (isPropFirm || userSettings?.dailyLossLimit || userSettings?.dailyDrawdownLimit || account?.maxDailyLossPercent)) {
    const acctStatus = String(propFirmAccount?.accountStatus || account?.propFirmCompliance?.status || '').toUpperCase();
    if (acctStatus === 'BREACHED' || acctStatus === 'FAILED') {
      hardBlocks.push(`🚨 ACCOUNT STATUS BLOCK: This prop-firm account is marked ${acctStatus}.`);
    }

    if (propFirmAccount?.restrictedSymbols?.length && spec?.symbol) {
      const cleanSymbol = spec.symbol.toUpperCase().replace(/[^A-Z0-9]/g, '');
      const isRestricted = propFirmAccount.restrictedSymbols.some((s) =>
        cleanSymbol.includes(String(s).toUpperCase().replace(/[^A-Z0-9]/g, ''))
      );
      if (isRestricted) {
        hardBlocks.push(`🚨 RESTRICTED SYMBOL: Trading on ${spec.symbol} is strictly prohibited by your firm.`);
      }
    }

    if (propFirmAccount?.maxLotSize && safeLotSize > propFirmAccount.maxLotSize) {
      hardBlocks.push(`🚨 MAX LOT LIMIT: Safe lot size (${safeLotSize}) exceeds firm maximum limit of ${propFirmAccount.maxLotSize} lots.`);
    }

    if (propFirmAccount?.maxOpenPositions && propFirmAccount.maxOpenPositions > 0 && openTradesCount >= propFirmAccount.maxOpenPositions) {
      hardBlocks.push(`🚨 MAX OPEN POSITIONS: Account already has ${openTradesCount} open trades (limit: ${propFirmAccount.maxOpenPositions}).`);
    }

    const dailyResolved = resolveDailyLossLimitAmount({
      account,
      userSettings,
      referenceBalance: account?.propFirmCompliance?.dailyLoss?.dailyBasisReference ?? startBal,
    });
    const combinedRisk = existingOpenTradeRisk + estimatedTotalRisk;
    const todayLossUsed = account?.propFirmCompliance?.dailyLoss?.lossUsedToday ?? (account.todayLossAmount || 0);

    // Overall Drawdown Remaining (from authoritative propFirmCompliance OR derived)
    let remainingOverall = null;
    let overallLimitAmount = null;
    if (account?.propFirmCompliance?.overallDrawdown) {
      remainingOverall = Number(account.propFirmCompliance.overallDrawdown.remainingAllowanceAmount ?? account.propFirmCompliance.overallDrawdown.remainingAllowance ?? 0);
      overallLimitAmount = Number(account.propFirmCompliance.overallDrawdown.limitAmount ?? 0);
    } else if (propFirmAccount?.maximumLossAmount || propFirmAccount?.maximumLossPercent) {
      overallLimitAmount = propFirmAccount.maximumLossAmount
        ? Number(propFirmAccount.maximumLossAmount)
        : Number((startBal * (Number(propFirmAccount.maximumLossPercent) / 100)).toFixed(2));
      const floor = startBal - overallLimitAmount;
      remainingOverall = Math.max(0, Number((currentBal - floor).toFixed(2)));
    }

    if (remainingOverall !== null && combinedRisk > remainingOverall) {
      hardBlocks.push(`🚨 EXCEEDS OVERALL DRAWDOWN LIMIT: Combined risk (${formatMoney(combinedRisk)}) exceeds remaining drawdown allowance (${formatMoney(remainingOverall)}).`);
    }

    if (dailyResolved.enabled && dailyResolved.limitAmount && dailyResolved.limitAmount > 0) {
      const dailyLimit = dailyResolved.limitAmount;
      const remainingDaily = dailyLimit - todayLossUsed;
      const remainingAfterCombined = remainingDaily - combinedRisk;

      propFirmDetails = {
        dailyLimit,
        dailyLimitSource: dailyResolved.source,
        remainingDaily: Math.max(0, remainingDaily),
        overallLimit: overallLimitAmount,
        remainingOverall,
        existingOpenRisk: existingOpenTradeRisk,
        newTradeRisk: estimatedTotalRisk,
        combinedRisk,
        remainingAfterCombined,
      };

      if (combinedRisk > remainingDaily) {
        hardBlocks.push(`🚨 EXCEEDS COMBINED PROP-FIRM DAILY LIMIT: Trade risk (${formatMoney(estimatedTotalRisk)}) + open risk (${formatMoney(existingOpenTradeRisk)}) = ${formatMoney(combinedRisk)}, exceeding remaining daily allowance of ${formatMoney(Math.max(0, remainingDaily))}.`);
        checklist.push({ category: '6. PROP FIRM CHECK', label: 'Combined Daily Loss Limit', status: 'FAIL', detail: `${formatMoney(combinedRisk)} > Remaining ${formatMoney(Math.max(0, remainingDaily))}` });
      } else if (remainingOverall !== null && combinedRisk > remainingOverall) {
        checklist.push({ category: '6. PROP FIRM CHECK', label: 'Overall Drawdown Limit', status: 'FAIL', detail: `${formatMoney(combinedRisk)} > Remaining ${formatMoney(remainingOverall)}` });
      } else if (remainingAfterCombined <= (dailyLimit * 0.15)) {
        warnings.push(`⚠️ Critical Margin: Trade risk leaves only ${formatMoney(remainingAfterCombined)} remaining daily allowance before breach.`);
        checklist.push({ category: '6. PROP FIRM CHECK', label: 'Combined Daily Loss Limit', status: 'WARN', detail: `${formatMoney(combinedRisk)} (Leaves ${formatMoney(remainingAfterCombined)})` });
      } else {
        checklist.push({ category: '6. PROP FIRM CHECK', label: 'Combined Daily Loss Limit', status: 'PASS', detail: `${formatMoney(combinedRisk)} within remaining ${formatMoney(remainingDaily)}` });
      }
    } else if (remainingOverall !== null && combinedRisk > remainingOverall) {
      propFirmDetails = { dailyLimit: null, remainingDaily: null, overallLimit: overallLimitAmount, remainingOverall, existingOpenRisk: existingOpenTradeRisk, newTradeRisk: estimatedTotalRisk, combinedRisk };
      checklist.push({ category: '6. PROP FIRM CHECK', label: 'Overall Drawdown Limit', status: 'FAIL', detail: `${formatMoney(combinedRisk)} > Remaining ${formatMoney(remainingOverall)}` });
    } else {
      checklist.push({ category: '6. PROP FIRM CHECK', label: 'Prop Firm Rules', status: 'PASS', detail: dailyResolved.source === 'DISABLED' ? 'Daily Loss Rule Disabled' : 'No Daily Limit Configured' });
    }
  } else {
    checklist.push({ category: '6. PROP FIRM CHECK', label: 'Prop Firm Rules', status: 'PASS', detail: 'Standard Account' });
  }

  // 7. CURRENCY CHECK
  if (rateDetails && !rateDetails.isAvailable) {
    warnings.push(`⚠️ Currency conversion rate unavailable for ${spec.quoteCurrency} to ${calculationResult.accountCurrency}. Enter a manual rate.`);
    checklist.push({ category: '7. CURRENCY CHECK', label: 'Currency Rate Source', status: 'WARN', detail: 'Rate Unavailable / Manual Rate Required' });
  } else if (rateDetails && rateDetails.source === 'MANUAL') {
    warnings.push(`⚠️ Using manually supplied currency conversion rate (${rateDetails.rate}).`);
    checklist.push({ category: '7. CURRENCY CHECK', label: 'Currency Rate Source', status: 'PASS', detail: `Manual (${rateDetails.rate})` });
  } else {
    checklist.push({ category: '7. CURRENCY CHECK', label: 'Currency Rate Source', status: 'PASS', detail: `${rateDetails?.source || 'Direct Match'}` });
  }

  // 8. MARKET DATA CHECK
  if (marketData && marketData.source === 'LIVE') {
    checklist.push({ category: '8. MARKET DATA CHECK', label: 'Price Feed Status', status: 'PASS', detail: '🟢 Live Market Quote' });
  } else if (marketData && marketData.source === 'CACHED') {
    warnings.push('⚠️ Market price data is cached. Verify current live price with your broker.');
    checklist.push({ category: '8. MARKET DATA CHECK', label: 'Price Feed Status', status: 'WARN', detail: '🟡 Cached Market Quote' });
  } else if (marketData && marketData.source === 'REFERENCE') {
    checklist.push({ category: '8. MARKET DATA CHECK', label: 'Price Feed Status', status: 'PASS', detail: '🔵 Manual Price Entry (Reference Preset)' });
  } else {
    checklist.push({ category: '8. MARKET DATA CHECK', label: 'Price Feed Status', status: 'PASS', detail: '🔵 Manual Price Entry' });
  }

  // 9. SPREAD CHECK
  if (spreadPips > 0) {
    checklist.push({ category: '9. SPREAD CHECK', label: 'Spread Cost Included', status: 'PASS', detail: `${spreadPips} pips (${formatMoney(calculationResult.actualSpreadCost)})` });
  } else {
    checklist.push({ category: '9. SPREAD CHECK', label: 'Spread Cost Included', status: 'PASS', detail: '0.0 pips (Zero Spread)' });
  }

  // 10. SLIPPAGE CHECK
  if (slippagePips > 0) {
    checklist.push({ category: '10. SLIPPAGE CHECK', label: 'Slippage Buffer Included', status: 'PASS', detail: `${slippagePips} pips (${formatMoney(calculationResult.actualSlippageCost)})` });
  } else {
    checklist.push({ category: '10. SLIPPAGE CHECK', label: 'Slippage Buffer Included', status: 'PASS', detail: '0.0 pips (Zero Buffer)' });
  }

  // 11. COMMISSION CHECK
  const commDisplay = effectiveCommissionPerLot ?? commissionPerLot;
  if (commissionPerLot > 0) {
    const labelType = String(commissionType || 'ROUND_TRIP').toUpperCase() === 'PER_SIDE' ? ' (RT=2×)' : '';
    checklist.push({ category: '11. COMMISSION CHECK', label: 'Broker Commission Included', status: 'PASS', detail: `${formatMoney(commDisplay)}/lot${labelType} (${formatMoney(calculationResult.actualCommissionCost)})` });
  } else {
    checklist.push({ category: '11. COMMISSION CHECK', label: 'Broker Commission Included', status: 'PASS', detail: `${formatMoney(0)} / lot` });
  }

  const isPassed = hardBlocks.length === 0;
  const status = !isPassed ? 'FAIL' : warnings.length > 0 ? 'WARN' : 'PASS';

  return {
    isPassed,
    status,
    checklist,
    warnings,
    hardBlocks,
    propFirmDetails,
    summaryMessage: isPassed
      ? (warnings.length > 0 ? '⚠️ TRADE ALLOWED WITH WARNINGS — Review discipline notes before placing order.' : '✅ TRADE WITHIN YOUR RULES — Clear for execution.')
      : '🚨 TRADE BLOCKED — Does not meet your risk and broker safety rules.',
  };
};
