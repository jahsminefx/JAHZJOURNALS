const { getInstrumentConfig, normalizeInstrumentKey } = require('./instrumentService');
const currencyService = require('./fx/currencyService');

/**
 * Authoritative shared backend financial risk calculation engine.
 * Reuses instrumentService and currencyService so trade creation, pre-trade rules,
 * and prop-firm risk guard never drift from one another.
 */

const getStepDecimals = (step = 0.01) => {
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

const toPreciseFloor = (val, decimals = 2) => {
  if (!Number.isFinite(val) || val <= 0) return 0;
  const factor = 10 ** Math.max(0, Math.min(8, decimals));
  return Math.floor(val * factor + 1e-9) / factor;
};

const floorToStep = (value, step = 0.01) => {
  const numVal = Number(value);
  const numStep = Number(step);
  if (!Number.isFinite(numVal) || numVal <= 0 || !Number.isFinite(numStep) || numStep <= 0) {
    return 0;
  }
  const decimals = getStepDecimals(numStep);
  const stepsCount = Math.floor((numVal / numStep) + 1e-9);
  const floored = stepsCount * numStep;
  return Number(floored.toFixed(decimals));
};

const resolveEffectiveCommissionPerLot = (commissionPerLot = 0, commissionType = 'ROUND_TRIP') => {
  const base = Math.max(0, Number(commissionPerLot) || 0);
  return String(commissionType || 'ROUND_TRIP').toUpperCase() === 'PER_SIDE' ? base * 2 : base;
};

/**
 * Resolves the active daily loss limit as a CURRENCY AMOUNT using explicit percentage semantics.
 * NEVER compares a percentage directly against a monetary risk value.
 */
const resolveDailyLossLimitAmount = ({ account = null, userSettings = null, referenceBalance = null } = {}) => {
  const propFirm = account?.propFirmAccount || null;

  if (propFirm && propFirm.dailyLossEnabled === false) {
    return { enabled: false, limitAmount: null, limitPercent: null, source: 'DISABLED' };
  }

  const baseBalance = Number(
    referenceBalance ??
    account?.startingBalance ??
    account?.currentBalance ??
    0
  );
  const safeBalance = Number.isFinite(baseBalance) && baseBalance > 0 ? baseBalance : 0;

  if (propFirm?.dailyLossAmount !== null && propFirm?.dailyLossAmount !== undefined && Number(propFirm.dailyLossAmount) > 0) {
    const amount = Number(propFirm.dailyLossAmount);
    return {
      enabled: true,
      limitAmount: Number(amount.toFixed(2)),
      limitPercent: safeBalance > 0 ? Number(((amount / safeBalance) * 100).toFixed(2)) : null,
      source: 'PROP_FIRM_AMOUNT',
    };
  }

  if (propFirm?.dailyLossLimit !== null && propFirm?.dailyLossLimit !== undefined && Number(propFirm.dailyLossLimit) > 0) {
    const amount = Number(propFirm.dailyLossLimit);
    return {
      enabled: true,
      limitAmount: Number(amount.toFixed(2)),
      limitPercent: safeBalance > 0 ? Number(((amount / safeBalance) * 100).toFixed(2)) : null,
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

const resolveInstrumentSpecServer = (pair, customSpec = null) => {
  const key = normalizeInstrumentKey(pair);
  const configured = getInstrumentConfig(key);
  let base = configured
    ? {
        symbol: configured.symbol,
        contractSize: configured.contractSize,
        pipSize: configured.pipSize,
        tickSize: configured.tickSize,
        quoteCurrency: configured.quoteCurrency,
        lotStep: configured.lotSizeStep || 0.01,
        minLot: configured.minimumLotSize || 0.01,
        maxLot: configured.maximumLotSize || 100,
      }
    : {
        symbol: key || 'UNKNOWN',
        contractSize: key.includes('JPY') ? 100000 : (key.includes('XAU') || key.includes('GOLD') ? 100 : 100000),
        pipSize: key.includes('JPY') ? 0.01 : (key.includes('XAU') || key.includes('GOLD') ? 0.1 : 0.0001),
        tickSize: key.includes('JPY') ? 0.001 : (key.includes('XAU') || key.includes('GOLD') ? 0.01 : 0.00001),
        quoteCurrency: key.includes('JPY') ? 'JPY' : (key.length === 6 ? key.slice(3, 6) : 'USD'),
        lotStep: 0.01,
        minLot: 0.01,
        maxLot: 100,
      };

  const hasValidCustom = customSpec && typeof customSpec === 'object';
  if (hasValidCustom) {
    if (Number(customSpec.contractSize) > 0) base.contractSize = Number(customSpec.contractSize);
    if (Number(customSpec.pipSize) > 0) base.pipSize = Number(customSpec.pipSize);
    if (Number(customSpec.tickSize) > 0) base.tickSize = Number(customSpec.tickSize);
    if (Number(customSpec.lotStep) > 0) base.lotStep = Number(customSpec.lotStep);
    if (Number(customSpec.minLot) > 0) base.minLot = Number(customSpec.minLot);
    if (Number(customSpec.maxLot) > 0) base.maxLot = Number(customSpec.maxLot);
    if (customSpec.quoteCurrency) base.quoteCurrency = String(customSpec.quoteCurrency).toUpperCase();
  }

  const hasExplicitTickValue = Boolean(
    hasValidCustom &&
    customSpec.tickValue !== undefined &&
    customSpec.tickValue !== null &&
    customSpec.tickValue !== '' &&
    Number(customSpec.tickValue) > 0
  );

  const tickValueInQuote = hasExplicitTickValue
    ? Number(customSpec.tickValue)
    : base.contractSize * base.tickSize;
  const pipValueInQuote = hasExplicitTickValue
    ? tickValueInQuote * (base.pipSize / base.tickSize)
    : base.contractSize * base.pipSize;

  return {
    ...base,
    tickValueInQuote,
    pipValueInQuote,
    valuationMode: hasExplicitTickValue ? 'EXPLICIT_TICK_VALUE' : (hasValidCustom ? 'DERIVED_CUSTOM_CONTRACT' : 'STANDARD_CONTRACT'),
  };
};

const resolveConversionRateServer = async ({ accountCurrency = 'USD', quoteCurrency = 'USD', pair = '', entryPrice = 0, manualConversionRate = null }) => {
  const acc = String(accountCurrency || 'USD').toUpperCase();
  const quote = String(quoteCurrency || 'USD').toUpperCase();
  if (acc === quote) {
    return { rate: 1.0, source: 'SAME_CURRENCY', isAvailable: true };
  }
  if (manualConversionRate !== null && manualConversionRate !== undefined && manualConversionRate !== '' && Number(manualConversionRate) > 0) {
    return { rate: Number(manualConversionRate), source: 'MANUAL', isAvailable: true };
  }
  const cleanPair = normalizeInstrumentKey(pair);
  const numEntry = Number(entryPrice) || 0;
  if (acc === 'USD' && cleanPair === `USD${quote}` && numEntry > 0) {
    return { rate: 1 / numEntry, source: 'ENTRY_PRICE', isAvailable: true };
  }
  const details = await currencyService.getExchangeRateDetails(quote, acc);
  if (details && details.status === 'OK' && Number(details.rawRate) > 0) {
    return { rate: Number(details.rawRate), source: details.source, isAvailable: true };
  }
  const mockRates = currencyService.fxRateProvider.MOCK_BASE_USD_RATES || {};
  if (mockRates[quote] && mockRates[acc]) {
    return { rate: mockRates[acc] / mockRates[quote], source: 'FALLBACK', isAvailable: true };
  }
  return { rate: null, source: 'UNAVAILABLE', isAvailable: false };
};

const calculateTradeRiskServer = async ({
  pair = 'EURUSD',
  entryPrice = 0,
  stopLoss = 0,
  lotSize = 0,
  accountCurrency = 'USD',
  customSpec = null,
  spreadPips = 0,
  slippagePips = 0,
  commissionPerLot = 0,
  commissionType = 'ROUND_TRIP',
  manualConversionRate = null,
} = {}) => {
  const numEntry = Number(entryPrice) || 0;
  const numSL = Number(stopLoss) || 0;
  const numLot = Number(lotSize) || 0;

  if (numEntry <= 0 || numSL <= 0 || numLot <= 0) {
    return { riskAmount: 0, stopLossPips: 0, pipValueInAccount: 0, fxSource: 'NONE', valuationMode: 'NONE' };
  }

  const spec = resolveInstrumentSpecServer(pair, customSpec);
  const stopLossPips = Math.abs(numEntry - numSL) / spec.pipSize;
  if (stopLossPips <= 0) {
    return { riskAmount: 0, stopLossPips: 0, pipValueInAccount: 0, fxSource: 'NONE', valuationMode: spec.valuationMode };
  }

  const fx = await resolveConversionRateServer({
    accountCurrency,
    quoteCurrency: spec.quoteCurrency,
    pair: spec.symbol,
    entryPrice: numEntry,
    manualConversionRate,
  });

  if (!fx.isAvailable || !fx.rate) {
    return {
      riskAmount: null,
      stopLossPips: Number(stopLossPips.toFixed(1)),
      pipValueInAccount: null,
      fxSource: 'UNAVAILABLE',
      valuationMode: spec.valuationMode,
    };
  }

  const pipValueInAccount = spec.pipValueInQuote * fx.rate;
  const effCommission = resolveEffectiveCommissionPerLot(commissionPerLot, commissionType);
  const priceRisk = stopLossPips * pipValueInAccount * numLot;
  const spreadCost = Math.max(0, Number(spreadPips) || 0) * pipValueInAccount * numLot;
  const slippageCost = Math.max(0, Number(slippagePips) || 0) * pipValueInAccount * numLot;
  const commissionCost = effCommission * numLot;
  const totalRisk = priceRisk + spreadCost + slippageCost + commissionCost;

  return {
    riskAmount: Number(totalRisk.toFixed(2)),
    priceRisk: Number(priceRisk.toFixed(2)),
    spreadCost: Number(spreadCost.toFixed(2)),
    slippageCost: Number(slippageCost.toFixed(2)),
    commissionCost: Number(commissionCost.toFixed(2)),
    stopLossPips: Number(stopLossPips.toFixed(1)),
    pipValueInAccount: Number(pipValueInAccount.toFixed(4)),
    units: Math.round(numLot * spec.contractSize),
    fxRate: fx.rate,
    fxSource: fx.source,
    valuationMode: spec.valuationMode,
    spec,
  };
};

const calculateMaxSafeLotServer = async ({
  allowanceAmount = 0,
  pair = 'EURUSD',
  entryPrice = 0,
  stopLoss = 0,
  accountCurrency = 'USD',
  customSpec = null,
  spreadPips = 0,
  slippagePips = 0,
  commissionPerLot = 0,
  commissionType = 'ROUND_TRIP',
  manualConversionRate = null,
} = {}) => {
  const numAllowance = Number(allowanceAmount);
  const numEntry = Number(entryPrice) || 0;
  const numSL = Number(stopLoss) || 0;
  if (!Number.isFinite(numAllowance) || numAllowance <= 0 || numEntry <= 0 || numSL <= 0) {
    return 0;
  }

  const spec = resolveInstrumentSpecServer(pair, customSpec);
  const stopLossPips = Math.abs(numEntry - numSL) / spec.pipSize;
  if (stopLossPips <= 0) return 0;

  const fx = await resolveConversionRateServer({
    accountCurrency,
    quoteCurrency: spec.quoteCurrency,
    pair: spec.symbol,
    entryPrice: numEntry,
    manualConversionRate,
  });
  if (!fx.isAvailable || !fx.rate) return 0;

  const pipValueInAccount = spec.pipValueInQuote * fx.rate;
  const effCommission = resolveEffectiveCommissionPerLot(commissionPerLot, commissionType);
  const totalPips = stopLossPips + Math.max(0, Number(spreadPips) || 0) + Math.max(0, Number(slippagePips) || 0);
  const costPerLot = (totalPips * pipValueInAccount) + effCommission;
  if (costPerLot <= 0) return 0;

  const rawLot = numAllowance / costPerLot;
  let safeLot = floorToStep(rawLot, spec.lotStep);
  if (safeLot < spec.minLot) return 0;
  if (safeLot > spec.maxLot) safeLot = spec.maxLot;
  return safeLot;
};

module.exports = {
  getStepDecimals,
  toPreciseFloor,
  floorToStep,
  resolveEffectiveCommissionPerLot,
  resolveDailyLossLimitAmount,
  resolveInstrumentSpecServer,
  resolveConversionRateServer,
  calculateTradeRiskServer,
  calculateMaxSafeLotServer,
};
