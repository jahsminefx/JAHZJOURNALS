/**
 * JAHZJOURNALS — Canonical Prop Firm Compliance Engine
 * Authoritative, deterministic calculation of all 5 drawdown methodologies
 * (STATIC, TRAILING, END_OF_DAY_TRAILING, INTRADAY_TRAILING, ABSOLUTE),
 * daily loss calculation bases, floating P&L, commissions, swaps, and timezone reset boundaries.
 */
const prisma = require('../config/prisma');
const { calculateAccountLedgerSummary, roundMoney } = require('../utils/accountLedgerMath');

const COMPLIANCE_STATUS = {
  SAFE: 'SAFE',
  APPROACHING_LIMIT: 'APPROACHING_LIMIT', // >= 75% utilization
  CRITICAL: 'CRITICAL',                   // >= 90% utilization
  BREACH_DETECTED: 'BREACH_DETECTED',     // >= 100% utilization
  PASSED: 'PASSED',
  STALE_DATA: 'STALE_DATA',
  NOT_APPLICABLE: 'NOT_APPLICABLE',
};

const SUPPORTED_DRAWDOWN_TYPES = new Set([
  'STATIC',
  'TRAILING',
  'END_OF_DAY_TRAILING',
  'INTRADAY_TRAILING',
  'ABSOLUTE',
]);

const parseTimeString = (timeStr, defaultHour = 0, defaultMin = 0) => {
  if (!timeStr || typeof timeStr !== 'string') return { hour: defaultHour, minute: defaultMin };
  const parts = timeStr.trim().split(':');
  const h = parseInt(parts[0], 10);
  const m = parts.length > 1 ? parseInt(parts[1], 10) : 0;
  return {
    hour: !isNaN(h) && h >= 0 && h < 24 ? h : defaultHour,
    minute: !isNaN(m) && m >= 0 && m < 60 ? m : defaultMin,
  };
};

const getTimezoneParts = (dateObj, tz) => {
  let formatter;
  try {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
      hour12: false,
    });
  } catch {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: 'UTC',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
      hour12: false,
    });
  }
  const partMap = {};
  for (const p of formatter.formatToParts(dateObj)) {
    if (p.type !== 'literal') partMap[p.type] = parseInt(p.value, 10);
  }
  return {
    year: partMap.year,
    month: partMap.month - 1,
    day: partMap.day,
    hour: partMap.hour === 24 ? 0 : partMap.hour,
    minute: partMap.minute,
    second: partMap.second || 0,
  };
};

/**
 * Calculates the current trading day's reset boundary and next reset time
 * based on the account's configured reset time and timezone (DST-aware via Intl).
 */
const calculateDailyResetBoundaries = (resetTimeStr = '00:00', timezoneStr = 'UTC', referenceDate = new Date()) => {
  const { hour: resetHour, minute: resetMin } = parseTimeString(resetTimeStr, 0, 0);
  const tz = timezoneStr && timezoneStr.trim() ? timezoneStr.trim() : 'UTC';
  const ref = referenceDate instanceof Date ? referenceDate : new Date(referenceDate);

  const p = getTimezoneParts(ref, tz);
  const hasResetPassedToday = p.hour > resetHour || (p.hour === resetHour && p.minute >= resetMin);

  const currentResetLocal = new Date(Date.UTC(
    p.year,
    p.month,
    hasResetPassedToday ? p.day : p.day - 1,
    resetHour,
    resetMin,
    0,
    0
  ));
  const nextResetLocal = new Date(Date.UTC(
    p.year,
    p.month,
    hasResetPassedToday ? p.day + 1 : p.day,
    resetHour,
    resetMin,
    0,
    0
  ));

  // Refine UTC timestamp using offset at the local target instant for accurate DST transitions
  const approxOffsetMs = ref.getTime() - Date.UTC(p.year, p.month, p.day, p.hour, p.minute, p.second);
  const resolveExactUtc = (localWallUtcMs) => {
    const firstGuess = new Date(localWallUtcMs + approxOffsetMs);
    const gp = getTimezoneParts(firstGuess, tz);
    const gpLocalMs = Date.UTC(gp.year, gp.month, gp.day, gp.hour, gp.minute, gp.second);
    const exactOffset = firstGuess.getTime() - gpLocalMs;
    return new Date(localWallUtcMs + exactOffset);
  };

  const currentDayResetUtc = resolveExactUtc(currentResetLocal.getTime());
  const nextResetUtc = resolveExactUtc(nextResetLocal.getTime());
  const secondsUntilReset = Math.max(0, Math.floor((nextResetUtc.getTime() - ref.getTime()) / 1000));

  return {
    currentDayResetUtc,
    nextResetUtc,
    secondsUntilReset,
    timezone: tz,
    resetTime: resetTimeStr,
  };
};

/**
 * Computes a trade's effective P&L respecting includeCommissions and includeSwaps flags.
 */
const computeTradeEffectivePnl = (trade, { includeCommissions = true, includeSwaps = true } = {}) => {
  if (!trade) return 0;
  const hasGross = trade.grossProfit !== null && trade.grossProfit !== undefined && Number.isFinite(Number(trade.grossProfit));
  const comm = Number(trade.commission) || 0;
  const swap = Number(trade.swap) || 0;
  const fees = Number(trade.fees) || 0;

  if (hasGross) {
    return Number((
      Number(trade.grossProfit) +
      (includeCommissions ? comm : 0) +
      (includeSwaps ? swap : 0) +
      fees
    ).toFixed(2));
  }

  if (trade.profitLossAmount !== null && trade.profitLossAmount !== undefined && Number.isFinite(Number(trade.profitLossAmount))) {
    // profitLossAmount is net — exclude commission/swap by subtracting their signed values when toggled off
    return Number((
      Number(trade.profitLossAmount) -
      (!includeCommissions ? comm : 0) -
      (!includeSwaps ? swap : 0)
    ).toFixed(2));
  }

  return 0;
};

/**
 * Assigns a trade timestamp to its prop-firm trading day key using the configured reset time & timezone.
 */
const getTradingDayKey = (dateValue, resetTimeStr = '00:00', timezoneStr = 'UTC') => {
  const d = new Date(dateValue);
  if (Number.isNaN(d.getTime())) return 'UNKNOWN';
  const { currentDayResetUtc } = calculateDailyResetBoundaries(resetTimeStr, timezoneStr, d);
  return currentDayResetUtc.toISOString().slice(0, 10);
};

/**
 * Calculates the High-Water Mark (peak balance) from historical closed trades and snapshots.
 */
const calculateHighWaterMark = (startingBalance = 0, trades = [], snapshots = [], pnlOptions = {}) => {
  let runningBalance = Number(startingBalance) || 0;
  let peak = runningBalance;
  let maxSnapshotEquity = runningBalance;
  const balanceCurve = [{ date: new Date().toISOString(), balance: runningBalance }];

  const sortedTrades = [...trades].sort(
    (a, b) => new Date(a.exitTime || a.entryTime || a.createdAt) - new Date(b.exitTime || b.entryTime || b.createdAt)
  );

  for (const t of sortedTrades) {
    const effPnl = computeTradeEffectivePnl(t, pnlOptions);
    runningBalance += effPnl;
    if (runningBalance > peak) {
      peak = runningBalance;
    }
    balanceCurve.push({
      date: (t.exitTime || t.entryTime || t.createdAt).toString(),
      balance: Number(runningBalance.toFixed(2)),
    });
  }

  for (const s of snapshots) {
    const snapBal = Number(s.balance) || 0;
    const snapEq = (s.equity !== null && s.equity !== undefined) ? Number(s.equity) : snapBal;
    if (snapEq > maxSnapshotEquity) maxSnapshotEquity = snapEq;
    const higherSnap = Math.max(snapBal, snapEq);
    if (higherSnap > peak) {
      peak = higherSnap;
    }
  }

  return {
    highWaterMark: Number(peak.toFixed(2)),
    maxSnapshotEquity: Number(maxSnapshotEquity.toFixed(2)),
    currentCalculatedBalance: Number(runningBalance.toFixed(2)),
    balanceCurve,
  };
};

/**
 * Computes End-of-Day Trailing High-Water Mark:
 * Intraday gains inside the CURRENT open trading day do NOT raise the floor until day close.
 */
const calculateEndOfDayHighWaterMark = (
  startingBalance = 0,
  closedTrades = [],
  snapshots = [],
  currentDayResetUtc,
  resetTimeStr = '00:00',
  timezoneStr = 'UTC',
  pnlOptions = {}
) => {
  const priorClosedTrades = closedTrades
    .filter((t) => new Date(t.exitTime || t.entryTime || t.createdAt) < currentDayResetUtc)
    .sort((a, b) => new Date(a.exitTime || a.entryTime || a.createdAt) - new Date(b.exitTime || b.entryTime || b.createdAt));

  let eodPeak = Number(startingBalance) || 0;
  let running = Number(startingBalance) || 0;
  const endOfDayBalances = new Map();

  for (const t of priorClosedTrades) {
    running += computeTradeEffectivePnl(t, pnlOptions);
    const dayKey = getTradingDayKey(t.exitTime || t.entryTime || t.createdAt, resetTimeStr, timezoneStr);
    endOfDayBalances.set(dayKey, running);
  }

  for (const bal of endOfDayBalances.values()) {
    if (bal > eodPeak) eodPeak = bal;
  }

  // Also honor snapshots recorded strictly before today's reset boundary
  for (const s of snapshots) {
    const recAt = new Date(s.recordedAt || s.createdAt || 0);
    if (!Number.isNaN(recAt.getTime()) && recAt < currentDayResetUtc) {
      const snapBal = Number(s.balance) || 0;
      if (snapBal > eodPeak) eodPeak = snapBal;
    }
  }

  return Number(eodPeak.toFixed(2));
};

/**
 * Evaluates compliance metrics deterministically for a single prop firm account.
 */
const evaluatePropFirmCompliance = (account, referenceDate = new Date()) => {
  if (!account || !account.propFirmAccount) {
    throw new Error('Invalid account payload: account must have propFirmAccount associated.');
  }

  const propFirm = account.propFirmAccount;
  const startingBalance = Number(account.startingBalance) || 0;
  const recordedBalance = (account.currentBalance !== null && account.currentBalance !== undefined)
    ? Number(account.currentBalance)
    : startingBalance;

  const includeFloatingPnl = propFirm.includeFloatingPnl !== false;
  const includeCommissions = propFirm.includeCommissions !== false;
  const includeSwaps = propFirm.includeSwaps !== false;
  const pnlOptions = { includeCommissions, includeSwaps };

  // Active Phase Resolution
  const phases = propFirm.phases || [];
  const activePhase = phases.find((p) => p.phaseNumber === propFirm.currentPhaseNumber) ||
    phases.find((p) => p.status === 'ACTIVE') ||
    phases[0] || {
      phaseNumber: 1,
      name: 'Phase 1',
      profitTargetPercent: 10,
      minimumTradingDays: 5,
    };

  const isFunded = ['INSTANT_FUNDED', 'ALREADY_FUNDED'].includes(propFirm.evaluationType) ||
    propFirm.accountStatus === 'FUNDED';

  // 1. Daily Reset Boundaries & Timezone
  const resetTime = propFirm.dailyResetTime || '00:00';
  const resetTz = propFirm.dailyResetTimezone || 'UTC';
  const resetConfig = calculateDailyResetBoundaries(resetTime, resetTz, referenceDate);

  // 2. Separate closed vs open active trades (NO double-counting)
  const trades = account.trades || [];
  const closedTrades = trades.filter(
    (t) => t.status === 'CLOSED' || ['WIN', 'LOSS', 'BREAKEVEN'].includes(String(t.result || '').toUpperCase())
  );
  const openTrades = trades.filter((t) => String(t.status || '').toUpperCase() === 'ACTIVE');

  const snapshots = [...(propFirm.progressSnapshots || [])].sort(
    (a, b) => new Date(b.recordedAt || b.createdAt || 0) - new Date(a.recordedAt || a.createdAt || 0)
  );
  const latestSnapshot = snapshots[0] || null;

  const accountTransactions = account.accountTransactions || [];
  const ledger = calculateAccountLedgerSummary({
    account,
    trades,
    transactions: accountTransactions,
  });

  const { highWaterMark, maxSnapshotEquity, currentCalculatedBalance } = calculateHighWaterMark(
    ledger.openingBalance || startingBalance,
    closedTrades,
    snapshots,
    pnlOptions
  );

  // Separate cash balance from trading performance balance (payouts never trigger false drawdown breaches)
  const hasCashFlows = ledger.hasCashFlowTransactions;
  const effectiveCashBalance = hasCashFlows
    ? ledger.accountBalance
    : (recordedBalance || currentCalculatedBalance);
  const hasCostAdjustments = !includeCommissions || !includeSwaps;
  const effectiveClosedBalance = hasCostAdjustments
    ? Number((currentCalculatedBalance + (hasCashFlows ? ledger.netCashFlow : 0)).toFixed(2))
    : effectiveCashBalance;
  const tradingPerformanceBalance = hasCashFlows
    ? roundMoney(ledger.openingBalance + closedTrades.reduce((s, t) => s + computeTradeEffectivePnl(t, pnlOptions), 0))
    : effectiveClosedBalance;
  const effectiveBalance = tradingPerformanceBalance;

  // Floating P&L from open ACTIVE trades OR equity-balance delta on latest progress snapshot
  const openTradesFloatingPnl = openTrades.reduce(
    (sum, t) => sum + (t.profitLossAmount !== null && t.profitLossAmount !== undefined ? Number(t.profitLossAmount) : 0),
    0
  );
  const snapshotFloatingPnl = (latestSnapshot && latestSnapshot.equity !== null && latestSnapshot.equity !== undefined && latestSnapshot.balance !== null && latestSnapshot.balance !== undefined)
    ? Number(latestSnapshot.equity) - Number(latestSnapshot.balance)
    : null;
  const rawFloatingPnl = (openTrades.length > 0 && openTradesFloatingPnl !== 0)
    ? openTradesFloatingPnl
    : (snapshotFloatingPnl ?? 0);
  const floatingPnl = includeFloatingPnl ? Number(rawFloatingPnl.toFixed(2)) : 0;

  const effectiveEquity = (latestSnapshot && latestSnapshot.equity !== null && latestSnapshot.equity !== undefined && includeFloatingPnl)
    ? Number(latestSnapshot.equity)
    : Number((effectiveBalance + floatingPnl).toFixed(2));

  // Valuation point used for drawdown comparison (honors includeFloatingPnl)
  const valuationMetric = includeFloatingPnl
    ? Math.min(effectiveBalance, effectiveEquity)
    : effectiveBalance;

  // 3. Overall Drawdown Calculation — ALL 5 DrawdownType Methodologies
  const rawDrawdownType = String(propFirm.drawdownType || 'STATIC').toUpperCase();
  const drawdownType = SUPPORTED_DRAWDOWN_TYPES.has(rawDrawdownType) ? rawDrawdownType : 'STATIC';
  const overallBasis = String(propFirm.overallLossCalculationBasis || 'INITIAL_BALANCE').toUpperCase();

  const overallLossPercent = Number(propFirm.maximumLossPercent) || 10;
  const overallLimitAmount = propFirm.maximumLossAmount !== null && propFirm.maximumLossAmount !== undefined
    ? Number(propFirm.maximumLossAmount)
    : Number((startingBalance * (overallLossPercent / 100)).toFixed(2));

  const eodHighWaterMark = calculateEndOfDayHighWaterMark(
    startingBalance,
    closedTrades,
    snapshots,
    resetConfig.currentDayResetUtc,
    resetTime,
    resetTz,
    pnlOptions
  );
  const intradayHighWaterMark = Number(Math.max(highWaterMark, maxSnapshotEquity, effectiveEquity, effectiveBalance).toFixed(2));

  let referencePeak = startingBalance;
  let overallFloor;
  let overallLossUsed;
  let remainingOverallAllowance;
  let overallUtilizationPct;
  let drawdownExplanation;

  if (drawdownType === 'TRAILING') {
    referencePeak = overallBasis === 'HIGHEST_EQUITY' ? intradayHighWaterMark : highWaterMark;
    overallFloor = Number((referencePeak - overallLimitAmount).toFixed(2));
    overallLossUsed = Math.max(0, Number((referencePeak - valuationMetric).toFixed(2)));
    remainingOverallAllowance = Math.max(0, Number((valuationMetric - overallFloor).toFixed(2)));
    drawdownExplanation = 'Dynamic trailing drawdown floor moves upward as peak balance/equity increases.';
  } else if (drawdownType === 'END_OF_DAY_TRAILING') {
    referencePeak = eodHighWaterMark;
    overallFloor = Number((eodHighWaterMark - overallLimitAmount).toFixed(2));
    overallLossUsed = Math.max(0, Number((eodHighWaterMark - valuationMetric).toFixed(2)));
    remainingOverallAllowance = Math.max(0, Number((valuationMetric - overallFloor).toFixed(2)));
    drawdownExplanation = 'End-of-day trailing floor updates strictly at completed daily reset boundaries (intraday peaks do not raise today\'s floor).';
  } else if (drawdownType === 'INTRADAY_TRAILING') {
    referencePeak = intradayHighWaterMark;
    overallFloor = Number((intradayHighWaterMark - overallLimitAmount).toFixed(2));
    overallLossUsed = Math.max(0, Number((intradayHighWaterMark - valuationMetric).toFixed(2)));
    remainingOverallAllowance = Math.max(0, Number((valuationMetric - overallFloor).toFixed(2)));
    drawdownExplanation = 'Intraday trailing floor tracks peak real-time equity/balance including floating gains.';
  } else if (drawdownType === 'ABSOLUTE') {
    referencePeak = startingBalance;
    overallFloor = Number((startingBalance - overallLimitAmount).toFixed(2));
    overallLossUsed = Math.max(0, Number((startingBalance - valuationMetric).toFixed(2)));
    remainingOverallAllowance = Math.max(0, Number((valuationMetric - overallFloor).toFixed(2)));
    drawdownExplanation = 'Absolute drawdown floor is permanently anchored below the initial starting balance.';
  } else {
    // STATIC (with optional HIGHEST_BALANCE / HIGHEST_EQUITY overallLossCalculationBasis awareness)
    referencePeak = overallBasis === 'HIGHEST_EQUITY'
      ? intradayHighWaterMark
      : (overallBasis === 'HIGHEST_BALANCE' ? highWaterMark : startingBalance);
    overallFloor = Number((referencePeak - overallLimitAmount).toFixed(2));
    overallLossUsed = Math.max(0, Number((referencePeak - valuationMetric).toFixed(2)));
    remainingOverallAllowance = Math.max(0, Number((valuationMetric - overallFloor).toFixed(2)));
    drawdownExplanation = 'Liquidation floor protects account integrity. Any dip to this floor causes account breach.';
  }

  overallUtilizationPct = overallLimitAmount > 0
    ? Number(((overallLossUsed / overallLimitAmount) * 100).toFixed(2))
    : 0;

  // 4. Daily Loss Calculation (honors dailyLossCalculationBasis, reset timezone, floating P&L, commissions, swaps)
  const priorClosedTrades = closedTrades.filter(
    (t) => new Date(t.exitTime || t.entryTime || t.createdAt) < resetConfig.currentDayResetUtc
  );
  const priorClosedPnl = priorClosedTrades.reduce((sum, t) => sum + computeTradeEffectivePnl(t, pnlOptions), 0);
  const startOfDayBalance = Number((startingBalance + priorClosedPnl).toFixed(2));

  const priorSnapshot = snapshots.find((s) => {
    const rec = new Date(s.recordedAt || s.createdAt || 0);
    return !Number.isNaN(rec.getTime()) && rec <= resetConfig.currentDayResetUtc;
  }) || null;
  const startOfDayEquity = (priorSnapshot && priorSnapshot.equity !== null && priorSnapshot.equity !== undefined)
    ? Number(priorSnapshot.equity)
    : startOfDayBalance;

  const dailyBasis = String(propFirm.dailyLossCalculationBasis || 'INITIAL_BALANCE').toUpperCase();
  let dailyBasisReference = startingBalance;
  if (dailyBasis === 'START_OF_DAY_BALANCE') {
    dailyBasisReference = startOfDayBalance;
  } else if (dailyBasis === 'START_OF_DAY_EQUITY') {
    dailyBasisReference = startOfDayEquity;
  } else if (dailyBasis === 'HIGHER_OF_BALANCE_OR_EQUITY') {
    dailyBasisReference = Math.max(startOfDayBalance, startOfDayEquity);
  }

  const dailyLossEnabled = propFirm.dailyLossEnabled !== false;
  const dailyLossPercent = Number(propFirm.dailyLossPercent) || 5;
  const dailyLossLimitAmount = !dailyLossEnabled
    ? 0
    : (propFirm.dailyLossAmount !== null && propFirm.dailyLossAmount !== undefined
      ? Number(propFirm.dailyLossAmount)
      : Number((dailyBasisReference * (dailyLossPercent / 100)).toFixed(2)));

  const todayTrades = closedTrades.filter(
    (t) => new Date(t.exitTime || t.entryTime || t.createdAt) >= resetConfig.currentDayResetUtc
  );

  const todayRealizedPnl = todayTrades.reduce((sum, t) => sum + computeTradeEffectivePnl(t, pnlOptions), 0);
  const todayFloatingContribution = includeFloatingPnl ? floatingPnl : 0;
  const todayEffectivePnl = Number((todayRealizedPnl + todayFloatingContribution).toFixed(2));

  const dailyLossUsed = dailyLossEnabled ? Math.max(0, Number((-todayEffectivePnl).toFixed(2))) : 0;
  const remainingDailyAllowance = dailyLossEnabled
    ? Math.max(0, Number((dailyLossLimitAmount - dailyLossUsed).toFixed(2)))
    : Infinity;
  const dailyUtilizationPct = (dailyLossEnabled && dailyLossLimitAmount > 0)
    ? Number(((dailyLossUsed / dailyLossLimitAmount) * 100).toFixed(2))
    : 0;

  // 5. Profit Target & Challenge Progress
  const currentTotalProfit = Number((effectiveBalance - startingBalance).toFixed(2));
  const targetPercent = Number(activePhase.profitTargetPercent) || 0;
  const targetAmount = activePhase.profitTargetAmount !== null && activePhase.profitTargetAmount !== undefined
    ? Number(activePhase.profitTargetAmount)
    : Number((startingBalance * (targetPercent / 100)).toFixed(2));

  const remainingProfitRequired = Math.max(0, Number((targetAmount - currentTotalProfit).toFixed(2)));
  const challengeProgressPct = targetAmount > 0
    ? Number((Math.min(Math.max((currentTotalProfit / targetAmount) * 100, 0), 100)).toFixed(2))
    : (isFunded ? 100 : 0);

  // 6. Active Trading Days & Consistency
  const uniqueTradingDays = new Set(
    closedTrades.map((t) => getTradingDayKey(t.exitTime || t.entryTime || t.createdAt, resetTime, resetTz))
  );
  const completedTradingDays = Math.max(uniqueTradingDays.size, latestSnapshot?.completedTradingDays || 0);
  const minimumTradingDays = activePhase.minimumTradingDays || 0;
  const daysProgressPct = minimumTradingDays > 0
    ? Math.min(100, Number(((completedTradingDays / minimumTradingDays) * 100).toFixed(1)))
    : 100;

  const dailyPnlMap = {};
  for (const t of closedTrades) {
    const key = getTradingDayKey(t.exitTime || t.entryTime || t.createdAt, resetTime, resetTz);
    dailyPnlMap[key] = (dailyPnlMap[key] || 0) + computeTradeEffectivePnl(t, pnlOptions);
  }

  let bestDayProfit = latestSnapshot?.bestDayProfit || 0;
  let profitableDaysCount = 0;
  for (const dayPnl of Object.values(dailyPnlMap)) {
    if (dayPnl > 0) profitableDaysCount++;
    if (dayPnl > bestDayProfit) bestDayProfit = dayPnl;
  }

  const bestDayPercentage = (currentTotalProfit > 0 && bestDayProfit > 0)
    ? Number(((bestDayProfit / currentTotalProfit) * 100).toFixed(1))
    : 0;

  // 7. Overall Compliance Status
  let overallStatus = COMPLIANCE_STATUS.SAFE;
  const warnings = [];
  const acctStatus = String(propFirm.accountStatus || '').toUpperCase();

  if (acctStatus === 'BREACHED' || acctStatus === 'FAILED') {
    overallStatus = COMPLIANCE_STATUS.BREACH_DETECTED;
    warnings.push(`Account status is marked ${acctStatus}.`);
  }

  if (dailyLossEnabled && dailyUtilizationPct >= 100) {
    overallStatus = COMPLIANCE_STATUS.BREACH_DETECTED;
    warnings.push(`Daily loss limit breached! Used ${dailyLossUsed} of ${dailyLossLimitAmount} maximum daily allowance.`);
  } else if (dailyLossEnabled && dailyUtilizationPct >= 90) {
    if (overallStatus !== COMPLIANCE_STATUS.BREACH_DETECTED) overallStatus = COMPLIANCE_STATUS.CRITICAL;
    warnings.push(`Critical: Daily loss is at ${dailyUtilizationPct}% of limit (${remainingDailyAllowance} buffer remaining).`);
  } else if (dailyLossEnabled && dailyUtilizationPct >= 75) {
    if (overallStatus === COMPLIANCE_STATUS.SAFE) overallStatus = COMPLIANCE_STATUS.APPROACHING_LIMIT;
    warnings.push(`Warning: Daily loss is at ${dailyUtilizationPct}% of allowed limit.`);
  }

  if (overallUtilizationPct >= 100) {
    overallStatus = COMPLIANCE_STATUS.BREACH_DETECTED;
    warnings.push(`Maximum drawdown breached! Valuation ${valuationMetric} has fallen to or below the floor of ${overallFloor}.`);
  } else if (overallUtilizationPct >= 90) {
    if (overallStatus !== COMPLIANCE_STATUS.BREACH_DETECTED) overallStatus = COMPLIANCE_STATUS.CRITICAL;
    warnings.push(`Critical: Overall drawdown is at ${overallUtilizationPct}% of limit (${remainingOverallAllowance} buffer remaining).`);
  } else if (overallUtilizationPct >= 75) {
    if (overallStatus === COMPLIANCE_STATUS.SAFE) overallStatus = COMPLIANCE_STATUS.APPROACHING_LIMIT;
    warnings.push(`Warning: Overall drawdown utilization reached ${overallUtilizationPct}%.`);
  }

  if (propFirm.consistencyRuleEnabled && propFirm.maximumBestDayPercent && bestDayPercentage > propFirm.maximumBestDayPercent) {
    warnings.push(`Consistency warning: Best day accounts for ${bestDayPercentage}% of profit (allowed: ${propFirm.maximumBestDayPercent}%).`);
  }

  const isPhasePassed = !isFunded &&
    overallStatus !== COMPLIANCE_STATUS.BREACH_DETECTED &&
    currentTotalProfit >= targetAmount &&
    completedTradingDays >= minimumTradingDays;

  if (isPhasePassed && overallStatus === COMPLIANCE_STATUS.SAFE) {
    overallStatus = COMPLIANCE_STATUS.PASSED;
  }

  const rawSyncAt = account.lastSyncedAt || account.cloudLastSyncedAt || (closedTrades[0]?.createdAt) || account.updatedAt;
  const syncDate = rawSyncAt && !isNaN(new Date(rawSyncAt).getTime()) ? new Date(rawSyncAt) : referenceDate;
  const minutesSinceUpdate = Math.max(0, Math.floor((referenceDate.getTime() - syncDate.getTime()) / (1000 * 60)));
  const isStale = minutesSinceUpdate > (60 * 24);

  const drawdownBlock = {
    type: drawdownType,
    drawdownType,
    calculationBasis: overallBasis,
    limitPercent: overallLossPercent,
    limitAmount: overallLimitAmount,
    drawdownLimitAmount: overallLimitAmount,
    liquidationFloor: overallFloor,
    drawdownUsed: overallLossUsed,
    currentDrawdownAmount: overallLossUsed,
    remainingAllowance: remainingOverallAllowance,
    remainingAllowanceAmount: remainingOverallAllowance,
    utilizationPercentage: overallUtilizationPct,
    utilizationPercent: overallUtilizationPct,
    highWaterMark: referencePeak,
    closedHighWaterMark: highWaterMark,
    eodHighWaterMark,
    intradayHighWaterMark,
    explanation: drawdownExplanation,
    status: overallUtilizationPct >= 100
      ? COMPLIANCE_STATUS.BREACH_DETECTED
      : (overallUtilizationPct >= 75 ? COMPLIANCE_STATUS.APPROACHING_LIMIT : COMPLIANCE_STATUS.SAFE),
  };

  return {
    accountId: account.id,
    tradingAccountId: account.id,
    accountName: account.name,
    firmName: propFirm.customFirmName || propFirm.firmName,
    programmeName: propFirm.programmeName,
    currency: account.currency || 'USD',
    marketType: propFirm.marketType,
    evaluationType: propFirm.evaluationType,
    accountStatus: propFirm.accountStatus,
    isFunded,
    includeFloatingPnl,
    includeCommissions,
    includeSwaps,

    startingBalance,
    currentBalance: effectiveCashBalance,
    tradingPerformanceBalance,
    startOfDayBalance,
    startOfDayEquity,
    floatingPnl,
    equity: effectiveEquity,
    currentTotalProfit,
    highWaterMark: referencePeak,
    eodHighWaterMark,
    intradayHighWaterMark,
    cashFlowSummary: {
      openingBalance: ledger.openingBalance,
      realisedTradingPnl: ledger.realisedTradingPnl,
      deposits: ledger.deposits,
      withdrawals: ledger.withdrawals,
      payouts: ledger.payouts,
      fees: ledger.fees,
      adjustments: ledger.adjustments,
      netCashFlow: ledger.netCashFlow,
      currentBalance: effectiveCashBalance,
      tradingPerformanceBalance,
      availableProfitForPayout: Math.max(0, roundMoney(effectiveCashBalance - startingBalance)),
      hasCashFlowTransactions: hasCashFlows,
    },

    phase: {
      phaseNumber: activePhase.phaseNumber,
      name: activePhase.name,
      targetPercent,
      targetAmount,
      remainingProfitRequired,
      progressPercentage: challengeProgressPct,
      minimumTradingDays,
      completedTradingDays,
      daysProgressPercentage: daysProgressPct,
      isQualified: isPhasePassed,
    },

    dailyLoss: {
      enabled: dailyLossEnabled,
      calculationBasis: dailyBasis,
      dailyBasisReference,
      startOfDayBalance,
      startOfDayEquity,
      floatingPnl: todayFloatingContribution,
      limitPercent: dailyLossPercent,
      limitAmount: dailyLossLimitAmount,
      lossUsedToday: dailyLossUsed,
      currentLossAmount: dailyLossUsed,
      remainingAllowance: dailyLossEnabled ? remainingDailyAllowance : null,
      remainingAllowanceAmount: dailyLossEnabled ? remainingDailyAllowance : null,
      utilizationPercentage: dailyUtilizationPct,
      utilizationPercent: dailyUtilizationPct,
      todayNetPnl: todayEffectivePnl,
      todayRealizedPnl: Number(todayRealizedPnl.toFixed(2)),
      todayTradeCount: todayTrades.length,
      explanation: `Daily loss buffer evaluated against ${dailyBasis.toLowerCase().replaceAll('_', ' ')} (${dailyBasisReference})${includeFloatingPnl ? ' including floating P&L' : ''}.`,
      resetConfig: {
        currentDayResetUtc: resetConfig.currentDayResetUtc.toISOString(),
        nextResetUtc: resetConfig.nextResetUtc.toISOString(),
        secondsUntilReset: resetConfig.secondsUntilReset,
        resetTime: resetConfig.resetTime,
        timezone: resetConfig.timezone,
      },
      resetBoundaries: {
        currentDayResetUtc: resetConfig.currentDayResetUtc.toISOString(),
        nextResetUtc: resetConfig.nextResetUtc.toISOString(),
        secondsUntilReset: resetConfig.secondsUntilReset,
        resetTime: resetConfig.resetTime,
        timezone: resetConfig.timezone,
      },
      status: !dailyLossEnabled
        ? COMPLIANCE_STATUS.NOT_APPLICABLE
        : (dailyUtilizationPct >= 100
          ? COMPLIANCE_STATUS.BREACH_DETECTED
          : (dailyUtilizationPct >= 75 ? COMPLIANCE_STATUS.APPROACHING_LIMIT : COMPLIANCE_STATUS.SAFE)),
    },

    drawdown: drawdownBlock,
    overallDrawdown: drawdownBlock,

    challengeProgress: {
      phaseNumber: activePhase.phaseNumber,
      name: activePhase.name,
      targetPercent,
      targetProfitAmount: targetAmount,
      currentProfitAmount: currentTotalProfit,
      remainingProfitRequired,
      progressPercent: challengeProgressPct,
      progressPercentage: challengeProgressPct,
      isTargetReached: currentTotalProfit >= targetAmount,
    },

    tradingDays: {
      requiredDays: minimumTradingDays,
      completedDays: completedTradingDays,
      isMinimumMet: completedTradingDays >= minimumTradingDays,
      progressPercentage: daysProgressPct,
    },

    consistency: {
      ruleEnabled: Boolean(propFirm.consistencyRuleEnabled),
      maxAllowedBestDayPercent: propFirm.maximumBestDayPercent || null,
      maximumBestDayPercent: propFirm.maximumBestDayPercent || null,
      currentBestDayProfit: Number(bestDayProfit.toFixed(2)),
      bestDayProfit: Number(bestDayProfit.toFixed(2)),
      currentBestDayPercentage: bestDayPercentage,
      bestDayPercent: bestDayPercentage,
      profitableDaysCount,
      completedTradingDays,
      isCompliant: !propFirm.consistencyRuleEnabled || !propFirm.maximumBestDayPercent || (bestDayPercentage <= propFirm.maximumBestDayPercent),
    },

    freshness: {
      level: isStale ? 'STALE' : 'LIVE',
      label: account.cloudSyncEnabled ? 'Live Broker Sync' : (trades.length > 0 ? 'Journal Ledger Verified' : 'Manual Entry'),
      lastUpdatedAt: syncDate.toISOString(),
      minutesSinceUpdate,
      isStale,
    },
    summaryStatus: overallStatus,

    compliance: {
      status: overallStatus,
      isBreached: overallStatus === COMPLIANCE_STATUS.BREACH_DETECTED,
      isPassing: isPhasePassed,
      warnings,
      evaluatedAt: referenceDate.toISOString(),
      dataFreshness: {
        lastUpdatedAt: syncDate.toISOString(),
        minutesSinceUpdate,
        isStale,
        dataSource: account.cloudSyncEnabled ? 'BROKER_SYNC' : (trades.length > 0 ? 'JOURNAL_LEDGER' : 'MANUAL_ENTRY'),
      },
    },
  };
};

const getPropFirmComplianceReport = async (arg1, arg2, referenceDate = new Date()) => {
  const account = await prisma.tradingAccount.findFirst({
    where: {
      OR: [
        { id: arg2, userId: arg1 },
        { id: arg1, userId: arg2 },
      ],
    },
    include: {
      propFirmAccount: {
        include: {
          phases: { orderBy: { phaseNumber: 'asc' } },
          progressSnapshots: { orderBy: { recordedAt: 'desc' }, take: 30 },
        },
      },
      trades: {
        orderBy: { createdAt: 'desc' },
      },
      accountTransactions: {
        where: { archivedAt: null },
        orderBy: [{ occurredAt: 'asc' }, { createdAt: 'asc' }],
      },
    },
  });

  if (!account || !account.propFirmAccount) {
    return null;
  }

  return evaluatePropFirmCompliance(account, referenceDate);
};

module.exports = {
  COMPLIANCE_STATUS,
  SUPPORTED_DRAWDOWN_TYPES,
  parseTimeString,
  calculateDailyResetBoundaries,
  computeTradeEffectivePnl,
  calculateHighWaterMark,
  calculateEndOfDayHighWaterMark,
  evaluatePropFirmCompliance,
  getPropFirmComplianceReport,
};
