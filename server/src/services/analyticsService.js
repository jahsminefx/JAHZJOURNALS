const SUPPORTED_GROUPS = new Set([
  'pair',
  'session',
  'setup',
  'strategy',
  'direction',
  'weekday',
  'timeframe',
  'emotion',
  'ruleViolation',
]);
const { normalizeTradeResult } = require('../utils/tradeCalculations');

const WEEKDAY_SHORT_ORDER = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MONTH_SHORT_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const hasValue = (value) => value !== undefined && value !== null && value !== '';
const round = (value, places = 2) => Number((Number(value) || 0).toFixed(places));
const safeDivide = (numerator, denominator) => {
  if (!denominator) return 0;
  return numerator / denominator;
};

const normalizeDate = (value, endOfDay = false) => {
  if (!hasValue(value)) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  if (endOfDay && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    date.setUTCHours(23, 59, 59, 999);
  }
  return date;
};

const getTradeTimestamp = (trade) => trade.exitTime || trade.entryTime || trade.createdAt;

const buildTradeWhere = (query = {}, userId, { ignoreDateFilters = false } = {}) => {
  const where = {
    tradingAccount: { userId },
  };

  if (hasValue(query.accountId)) {
    where.tradingAccountId = query.accountId;
  }

  if (!ignoreDateFilters) {
    const startDate = normalizeDate(query.startDate);
    const endDate = normalizeDate(query.endDate, true);
    if (startDate || endDate) {
      where.entryTime = {};
      if (startDate) where.entryTime.gte = startDate;
      if (endDate) where.entryTime.lte = endDate;
    }
  }

  if (hasValue(query.pair)) where.pair = String(query.pair).trim().toUpperCase();
  if (hasValue(query.session)) where.session = query.session;
  if (hasValue(query.setup)) where.setupId = String(query.setup).trim();
  if (hasValue(query.strategy)) where.strategyId = String(query.strategy).trim();
  if (hasValue(query.direction)) where.direction = query.direction;
  if (hasValue(query.timeframe)) where.entryTimeframe = String(query.timeframe).trim();
  if (hasValue(query.result)) where.result = query.result;
  if (hasValue(query.followedPlan)) where.followedPlan = String(query.followedPlan) === 'true';
  if (hasValue(query.isAPlusSetup)) where.isAPlusSetup = String(query.isAPlusSetup) === 'true';
  if (hasValue(query.newsRelated)) where.newsRelated = String(query.newsRelated) === 'true';

  return where;
};

const getWeekday = (date, timezone = 'UTC') => {
  try {
    return new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone: timezone }).format(date);
  } catch {
    return new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone: 'UTC' }).format(date);
  }
};

const getLocalDateParts = (dateValue, timezone = 'UTC') => {
  const date = dateValue instanceof Date ? dateValue : new Date(dateValue);
  if (Number.isNaN(date.getTime())) return null;

  let parts;
  try {
    parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone || 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      weekday: 'short',
    }).formatToParts(date);
  } catch {
    parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      weekday: 'short',
    }).formatToParts(date);
  }

  const map = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }

  const year = Number(map.year);
  const month = Number(map.month);
  const day = Number(map.day);
  const weekdayShort = String(map.weekday || '').slice(0, 3);
  const weekdayIndex = WEEKDAY_SHORT_ORDER.indexOf(weekdayShort);
  const dateKey = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

  return {
    year,
    month,
    day,
    weekdayShort: weekdayIndex >= 0 ? WEEKDAY_SHORT_ORDER[weekdayIndex] : 'Mon',
    weekdayIndex: weekdayIndex >= 0 ? weekdayIndex : 0,
    dateKey,
  };
};

const getIsoWeekInfo = (dateKey) => {
  const [y, m, d] = String(dateKey).split('-').map(Number);
  const utc = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  const dayNum = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() + 4 - dayNum);
  const isoYear = utc.getUTCFullYear();
  const yearStart = new Date(Date.UTC(isoYear, 0, 1, 12, 0, 0));
  const isoWeek = Math.ceil((((utc - yearStart) / 86400000) + 1) / 7);
  const weekKey = `${isoYear}-W${String(isoWeek).padStart(2, '0')}`;
  return { isoYear, isoWeek, weekKey, label: String(isoWeek) };
};

const isClosedTrade = (trade) => normalizeTradeResult(trade) !== 'OPEN';

const computeTradeRMultiple = (trade) => {
  const risk = Number(trade?.riskAmount);
  const pnl = Number(trade?.profitLossAmount);
  if (!Number.isFinite(risk) || risk <= 0 || !Number.isFinite(pnl)) return null;
  return round(pnl / risk, 2);
};

const EVENT_TYPE_ORDER = {
  OPENING_BALANCE: 0,
  DEPOSIT: 1,
  WITHDRAWAL: 2,
  PAYOUT: 2,
  FEE: 2,
  TRADE: 3,
  ADJUSTMENT: 4,
};

const normalizeCashFlowEvents = (transactions = [], timezone = 'UTC') => {
  if (!Array.isArray(transactions) || transactions.length === 0) return [];
  return transactions
    .map((tx) => {
      const type = String(tx?.type || '').toUpperCase();
      if (!type || type === 'OPENING_BALANCE') return null;
      const rawTs = tx.occurredAt || tx.createdAt;
      const ts = rawTs instanceof Date ? rawTs : new Date(rawTs);
      if (Number.isNaN(ts.getTime())) return null;
      const parts = getLocalDateParts(ts, timezone);
      if (!parts) return null;
      const absAmount = Math.abs(Number(tx.amount ?? tx.signedAmount ?? 0)) || 0;
      const hasSigned = tx.signedAmount !== undefined && tx.signedAmount !== null && Number.isFinite(Number(tx.signedAmount));
      const signedAmount = hasSigned
        ? Number(tx.signedAmount)
        : (type === 'WITHDRAWAL' || type === 'PAYOUT' || type === 'FEE' || String(tx.direction || '').toUpperCase() === 'OUTFLOW'
          ? -absAmount
          : absAmount);
      if (!Number.isFinite(signedAmount) || signedAmount === 0) return null;
      return {
        kind: 'CASH_FLOW',
        type,
        signedAmount,
        isDeposit: type === 'DEPOSIT' && signedAmount > 0,
        ts,
        tsMs: ts.getTime(),
        order: EVENT_TYPE_ORDER[type] ?? 4,
        parts,
      };
    })
    .filter(Boolean);
};

const computeTotalFunded = (initialBalance = 0, cashFlowEvents = []) => {
  const safeInitial = Number(initialBalance) || 0;
  const depositSum = cashFlowEvents.reduce((sum, ev) => sum + (ev.isDeposit ? ev.signedAmount : 0), 0);
  return round(safeInitial + depositSum, 2);
};

const buildDailyBuckets = (trades = [], initialBalance = 0, timezone = 'UTC', cashFlowTransactions = []) => {
  const safeInitial = Number(initialBalance) || 0;
  const cashFlowEvents = normalizeCashFlowEvents(cashFlowTransactions, timezone);
  const totalFunded = computeTotalFunded(safeInitial, cashFlowEvents);

  const tradeEvents = trades
    .filter(isClosedTrade)
    .map((trade) => {
      const rawTs = getTradeTimestamp(trade);
      const ts = rawTs instanceof Date ? rawTs : new Date(rawTs);
      if (Number.isNaN(ts.getTime())) return null;
      const parts = getLocalDateParts(ts, timezone);
      if (!parts) return null;
      return {
        kind: 'TRADE',
        type: 'TRADE',
        trade,
        ts,
        tsMs: ts.getTime(),
        order: EVENT_TYPE_ORDER.TRADE,
        parts,
      };
    })
    .filter(Boolean);

  const timeline = [...cashFlowEvents, ...tradeEvents].sort((a, b) => {
    if (a.tsMs !== b.tsMs) return a.tsMs - b.tsMs;
    return a.order - b.order;
  });

  const dayMap = new Map();
  const dayCashFlowMap = new Map();
  let runningBalance = safeInitial;
  let runningFunded = safeInitial;

  for (const event of timeline) {
    if (event.kind === 'CASH_FLOW') {
      runningBalance += event.signedAmount;
      if (event.isDeposit) runningFunded += event.signedAmount;
      const cfKey = event.parts.dateKey;
      const prev = dayCashFlowMap.get(cfKey) || { cashFlowDelta: 0, depositDelta: 0 };
      prev.cashFlowDelta = round(prev.cashFlowDelta + event.signedAmount, 2);
      prev.depositDelta = round(prev.depositDelta + (event.isDeposit ? event.signedAmount : 0), 2);
      dayCashFlowMap.set(cfKey, prev);
      continue;
    }

    const item = event;
    const key = item.parts.dateKey;
    const preTradeBalance = round(runningBalance, 2);
    if (!dayMap.has(key)) {
      const cfStats = dayCashFlowMap.get(key) || { cashFlowDelta: 0, depositDelta: 0 };
      dayMap.set(key, {
        date: key,
        year: item.parts.year,
        month: item.parts.month,
        day: item.parts.day,
        weekdayShort: item.parts.weekdayShort,
        weekdayIndex: item.parts.weekdayIndex,
        pnl: 0,
        tradeCount: 0,
        wins: 0,
        losses: 0,
        breakevens: 0,
        rMultipleSum: 0,
        rMultipleCount: 0,
        cashFlowDelta: cfStats.cashFlowDelta,
        depositDelta: cfStats.depositDelta,
        startOfDayBalance: preTradeBalance,
        fundedAtStartOfDay: round(runningFunded, 2),
        twrFactor: 1,
        hasValidTwr: false,
        trades: [],
      });
    }
    const bucket = dayMap.get(key);
    const pnl = Number(item.trade.profitLossAmount || 0);
    const res = normalizeTradeResult(item.trade);
    const rMult = computeTradeRMultiple(item.trade);

    if (runningBalance > 0) {
      const stepFactor = Math.max(0, 1 + (pnl / runningBalance));
      bucket.twrFactor *= stepFactor;
      bucket.hasValidTwr = true;
    }

    bucket.pnl = round(bucket.pnl + pnl, 2);
    bucket.tradeCount += 1;
    if (res === 'WIN') bucket.wins += 1;
    else if (res === 'LOSS') bucket.losses += 1;
    else if (res === 'BREAKEVEN') bucket.breakevens += 1;

    if (rMult !== null) {
      bucket.rMultipleSum = round(bucket.rMultipleSum + rMult, 2);
      bucket.rMultipleCount += 1;
    }

    bucket.trades.push({
      id: item.trade.id,
      pair: item.trade.pair || 'UNKNOWN',
      direction: item.trade.direction || 'BUY',
      status: item.trade.status || 'CLOSED',
      result: res,
      profitLossAmount: round(pnl, 2),
      riskAmount: item.trade.riskAmount !== null && item.trade.riskAmount !== undefined ? round(Number(item.trade.riskAmount), 2) : null,
      riskRewardRatio: item.trade.riskRewardRatio !== null && item.trade.riskRewardRatio !== undefined ? round(Number(item.trade.riskRewardRatio), 2) : null,
      rMultiple: rMult,
      entryTime: item.trade.entryTime ? new Date(item.trade.entryTime).toISOString() : null,
      exitTime: item.trade.exitTime ? new Date(item.trade.exitTime).toISOString() : null,
      session: item.trade.session || null,
      strategyName: item.trade.strategy?.name || null,
      setupName: item.trade.setup?.name || null,
    });

    runningBalance += pnl;
    bucket.endOfDayBalance = round(runningBalance, 2);
  }

  const sortedDays = [...dayMap.values()].sort((a, b) => a.date.localeCompare(b.date));
  const enrichedMap = new Map();

  for (const day of sortedDays) {
    const cfStats = dayCashFlowMap.get(day.date);
    if (cfStats) {
      day.cashFlowDelta = cfStats.cashFlowDelta;
      day.depositDelta = cfStats.depositDelta;
    }
    const startBalance = round(day.startOfDayBalance, 2);
    const totalFundedGainPercent = totalFunded > 0 ? round((day.pnl / totalFunded) * 100, 2) : null;
    const runningGainPercent = day.hasValidTwr ? round((day.twrFactor - 1) * 100, 2) : null;
    const winRate = day.tradeCount > 0 ? round((day.wins / day.tradeCount) * 100, 1) : 0;
    const rMultiple = day.rMultipleCount > 0 ? round(day.rMultipleSum, 2) : null;

    enrichedMap.set(day.date, {
      ...day,
      startOfDayBalance: startBalance,
      endOfDayBalance: day.endOfDayBalance ?? round(startBalance + day.pnl, 2),
      initialGainPercent: totalFundedGainPercent,
      totalFundedGainPercent,
      runningGainPercent,
      twrFactor: day.hasValidTwr ? day.twrFactor : null,
      winRate,
      rMultiple,
      outcome: day.pnl > 0 ? 'PROFIT' : (day.pnl < 0 ? 'LOSS' : 'BREAKEVEN'),
    });
  }

  return { sortedDays: [...enrichedMap.values()], dayMap: enrichedMap, totalFunded, hasCashFlowEvents: cashFlowEvents.length > 0 };
};

const calculateSummary = (trades = []) => {
  const closedTrades = trades.filter((trade) => normalizeTradeResult(trade) !== 'OPEN');
  const wins = closedTrades.filter((trade) => normalizeTradeResult(trade) === 'WIN');
  const losses = closedTrades.filter((trade) => normalizeTradeResult(trade) === 'LOSS');
  const breakevens = closedTrades.filter((trade) => normalizeTradeResult(trade) === 'BREAKEVEN');
  const profitLossValues = trades.map((trade) => Number(trade.profitLossAmount || 0));
  const grossProfit = profitLossValues
    .filter((value) => value > 0)
    .reduce((total, value) => total + value, 0);
  const grossLoss = Math.abs(profitLossValues
    .filter((value) => value < 0)
    .reduce((total, value) => total + value, 0));
  const netRealisedProfitLoss = grossProfit - grossLoss;
  const averageWin = safeDivide(grossProfit, wins.length);
  const averageLoss = safeDivide(grossLoss, losses.length);
  const winRateDecimal = safeDivide(wins.length, closedTrades.length);
  const lossRateDecimal = safeDivide(losses.length, closedTrades.length);
  const breakEvenRateDecimal = safeDivide(breakevens.length, closedTrades.length);
  const beProtectedCount = trades.filter((t) => t.breakEvenActivated === true).length;
  const riskRewardValues = trades
    .filter((trade) => trade.riskRewardRatio !== null && trade.riskRewardRatio !== undefined && trade.riskRewardRatio !== '')
    .map((trade) => Number(trade.riskRewardRatio))
    .filter((value) => Number.isFinite(value));

  return {
    totalTrades: trades.length,
    closedTrades: closedTrades.length,
    winningTrades: wins.length,
    losingTrades: losses.length,
    breakEvenTrades: breakevens.length,
    winRate: round(winRateDecimal * 100, 1),
    lossRate: round(lossRateDecimal * 100, 1),
    breakEvenRate: round(breakEvenRateDecimal * 100, 1),
    beProtectedTrades: beProtectedCount,
    grossProfit: round(grossProfit),
    grossLoss: round(grossLoss),
    netRealisedProfitLoss: round(netRealisedProfitLoss),
    profitFactor: grossLoss > 0 ? round(grossProfit / grossLoss, 2) : null,
    expectancy: round((winRateDecimal * averageWin) - (lossRateDecimal * averageLoss)),
    averageWin: round(averageWin),
    averageLoss: round(averageLoss),
    averageRiskRewardRatio: riskRewardValues.length
      ? round(riskRewardValues.reduce((total, value) => total + value, 0) / riskRewardValues.length, 2)
      : null,
  };
};

const calculateEquityCurve = (trades = [], accountsInput = null, { cashFlowTransactions = [], timezone = 'UTC' } = {}) => {
  let startingDeposits = 0;
  let startingWithdrawals = 0;

  if (Array.isArray(accountsInput)) {
    accountsInput.forEach((acc) => {
      startingDeposits += Number(acc.startingBalance || 0);
      startingWithdrawals += Number(acc.totalWithdrawals || 0);
    });
  } else if (accountsInput !== null && typeof accountsInput === 'object') {
    startingDeposits = Number(accountsInput.startingBalance || 0);
    startingWithdrawals = Number(accountsInput.totalWithdrawals || 0);
  } else if (typeof accountsInput === 'number') {
    startingDeposits = accountsInput;
  }

  const openingFunding = startingDeposits - startingWithdrawals;
  const cashFlowEvents = normalizeCashFlowEvents(cashFlowTransactions, timezone);
  const totalFunded = computeTotalFunded(openingFunding, cashFlowEvents);
  const totalOutflowsFromEvents = cashFlowEvents.reduce(
    (sum, ev) => sum + ((ev.type === 'WITHDRAWAL' || ev.type === 'PAYOUT' || ev.type === 'FEE') ? Math.abs(ev.signedAmount) : 0),
    0
  );

  const tradeEvents = [...trades]
    .map((trade) => {
      const rawTs = getTradeTimestamp(trade);
      const ts = rawTs instanceof Date ? rawTs : new Date(rawTs);
      if (Number.isNaN(ts.getTime())) return null;
      return {
        kind: 'TRADE',
        type: 'TRADE',
        trade,
        ts,
        tsMs: ts.getTime(),
        order: EVENT_TYPE_ORDER.TRADE,
      };
    })
    .filter(Boolean);

  const timeline = [...cashFlowEvents, ...tradeEvents].sort((a, b) => {
    if (a.tsMs !== b.tsMs) return a.tsMs - b.tsMs;
    return a.order - b.order;
  });

  let runningBalance = openingFunding;
  let cumulativeProfitLoss = 0;
  let cumulativeCashFlow = 0;
  let twrFactor = 1;
  let pendingCashFlowDelta = 0;
  let pendingCashFlowCount = 0;
  const pendingCashFlowTypes = [];
  const points = [];

  for (const event of timeline) {
    if (event.kind === 'CASH_FLOW') {
      runningBalance += event.signedAmount;
      cumulativeCashFlow += event.signedAmount;
      pendingCashFlowDelta += event.signedAmount;
      pendingCashFlowCount += 1;
      pendingCashFlowTypes.push({ type: event.type, amount: round(event.signedAmount, 2) });
      continue;
    }

    const trade = event.trade;
    const tradePnl = Number(trade.profitLossAmount || 0);
    if (runningBalance > 0) {
      twrFactor *= Math.max(0, 1 + (tradePnl / runningBalance));
    }
    cumulativeProfitLoss += tradePnl;
    runningBalance += tradePnl;

    const returnPercent = openingFunding > 0 || cashFlowEvents.length > 0
      ? round((twrFactor - 1) * 100, 2)
      : 0;
    const totalFundedReturnPercent = totalFunded > 0
      ? round((cumulativeProfitLoss / totalFunded) * 100, 2)
      : 0;

    points.push({
      tradeId: trade.id,
      timestamp: event.ts,
      label: event.ts.toISOString(),
      profitLoss: round(tradePnl),
      cumulativeProfitLoss: round(cumulativeProfitLoss),
      returnPercent,
      totalFundedReturnPercent,
      twrIndex: round(twrFactor * 100, 4),
      accountBalance: round(runningBalance),
      equity: round(runningBalance),
      cashFlowDelta: round(pendingCashFlowDelta, 2),
      cashFlowCount: pendingCashFlowCount,
      ...(pendingCashFlowCount > 0 ? { cashFlows: pendingCashFlowTypes.slice() } : {}),
    });

    pendingCashFlowDelta = 0;
    pendingCashFlowCount = 0;
    pendingCashFlowTypes.length = 0;
  }

  // Account for any trailing cash flows after the last trade in the reported ending balance
  const tradingPnl = round(cumulativeProfitLoss);
  const currentAccountBalance = round(openingFunding + cumulativeCashFlow + cumulativeProfitLoss);

  points.metrics = {
    totalDeposits: round(totalFunded),
    totalWithdrawals: round(startingWithdrawals + totalOutflowsFromEvents),
    netCashFlow: round(cumulativeCashFlow),
    tradingPnl,
    currentAccountBalance,
    hasCashFlowEvents: cashFlowEvents.length > 0,
    twrReturnPercent: (openingFunding > 0 || cashFlowEvents.length > 0) ? round((twrFactor - 1) * 100, 2) : 0,
  };

  return points;
};

const calculateDrawdown = (equityCurve = [], startingBalance = null) => {
  const hasTwr = equityCurve.some((p) => Number.isFinite(Number(p.twrIndex)));
  let runningPeakEquity = startingBalance === null ? 0 : startingBalance;
  let runningPeakPnl = 0;
  let runningPeakTwr = 100;
  let maximumDrawdown = 0;

  const data = equityCurve.map((point) => {
    const equity = Number(point.equity || 0);
    runningPeakEquity = Math.max(runningPeakEquity, equity);

    // Measure trading drawdown from cumulative P/L peak so withdrawals never look like losses
    const cumPnl = Number.isFinite(Number(point.cumulativeProfitLoss)) ? Number(point.cumulativeProfitLoss) : (equity - (startingBalance || 0));
    runningPeakPnl = Math.max(runningPeakPnl, cumPnl);
    const drawdownAmount = Math.max(0, runningPeakPnl - cumPnl);
    maximumDrawdown = Math.max(maximumDrawdown, drawdownAmount);

    let drawdownPercentage = null;
    if (hasTwr && Number.isFinite(Number(point.twrIndex))) {
      const twr = Number(point.twrIndex);
      runningPeakTwr = Math.max(runningPeakTwr, twr);
      drawdownPercentage = startingBalance !== null && runningPeakTwr > 0
        ? round(((runningPeakTwr - twr) / runningPeakTwr) * 100, 2)
        : null;
    } else if (startingBalance && runningPeakEquity > 0) {
      drawdownPercentage = round((Math.max(0, runningPeakEquity - equity) / runningPeakEquity) * 100, 2);
    }

    return {
      timestamp: point.timestamp,
      tradeId: point.tradeId,
      cumulativeEquity: round(equity),
      runningPeak: round(hasTwr ? (startingBalance || 0) + runningPeakPnl : runningPeakEquity),
      drawdownAmount: round(drawdownAmount),
      drawdownPercentage,
    };
  });

  return {
    maximumDrawdown: round(maximumDrawdown),
    data,
  };
};

const createGroupMetric = (key, trades, extra = {}) => ({
  key,
  label: key || 'UNSPECIFIED',
  ...calculateSummary(trades),
  ...extra,
});

const groupTrades = (trades = [], groupBy, timezone = 'UTC') => {
  if (!SUPPORTED_GROUPS.has(groupBy)) {
    const error = new Error('Unsupported analytics groupBy value');
    error.statusCode = 400;
    throw error;
  }

  if (groupBy === 'emotion') {
    const groups = new Map();
    trades.forEach((trade) => {
      const seenForTrade = new Set();
      (trade.emotionLogs || []).forEach((log) => {
        const key = log.emotion || 'UNSPECIFIED';
        if (!groups.has(key)) groups.set(key, { trades: [], recordCount: 0, tradeIds: new Set() });
        const group = groups.get(key);
        group.recordCount += 1;
        if (!seenForTrade.has(key)) {
          group.tradeIds.add(trade.id);
          group.trades.push(trade);
          seenForTrade.add(key);
        }
      });
    });

    return [...groups.entries()]
      .map(([key, group]) => createGroupMetric(key, group.trades, {
        associatedTradeCount: group.tradeIds.size,
        emotionLogCount: group.recordCount,
      }))
      .sort((a, b) => b.associatedTradeCount - a.associatedTradeCount);
  }

  if (groupBy === 'ruleViolation') {
    const groups = new Map();
    trades.forEach((trade) => {
      const seenForTrade = new Set();
      (trade.ruleViolations || []).forEach((violation) => {
        const key = violation.tradeRule?.name || violation.tradeRuleId || 'UNSPECIFIED';
        if (!groups.has(key)) groups.set(key, { trades: [], recordCount: 0, tradeIds: new Set() });
        const group = groups.get(key);
        group.recordCount += 1;
        if (!seenForTrade.has(key)) {
          group.tradeIds.add(trade.id);
          group.trades.push(trade);
          seenForTrade.add(key);
        }
      });
    });

    return [...groups.entries()]
      .map(([key, group]) => createGroupMetric(key, group.trades, {
        associatedTradeCount: group.tradeIds.size,
        violationCount: group.recordCount,
      }))
      .sort((a, b) => b.associatedTradeCount - a.associatedTradeCount);
  }

  const fieldByGroup = {
    pair: 'pair',
    session: 'session',
    direction: 'direction',
    timeframe: 'entryTimeframe',
  };
  const groups = new Map();

  trades.forEach((trade) => {
    const timestamp = getTradeTimestamp(trade);
    let key = 'UNSPECIFIED';
    let label = 'UNSPECIFIED';

    if (groupBy === 'weekday') {
      key = getWeekday(timestamp, timezone);
      label = key;
    } else if (groupBy === 'strategy') {
      key = trade.strategyId || 'UNSPECIFIED';
      label = trade.strategy?.name || 'UNSPECIFIED';
    } else if (groupBy === 'setup') {
      key = trade.setupId || 'UNSPECIFIED';
      label = trade.setup?.name || 'UNSPECIFIED';
    } else {
      key = trade[fieldByGroup[groupBy]] || 'UNSPECIFIED';
      label = key;
    }

    if (!groups.has(key)) groups.set(key, { label, trades: [] });
    groups.get(key).trades.push(trade);
  });

  return [...groups.entries()]
    .map(([key, groupData]) => createGroupMetric(key, groupData.trades, { label: groupData.label }))
    .sort((a, b) => b.totalTrades - a.totalTrades);
};

const calculateRiskRewardDistribution = (trades = []) => {
  const buckets = [
    { key: 'lt_1', label: '< 1R', min: -Infinity, max: 1, count: 0 },
    { key: '1_to_2', label: '1R - 2R', min: 1, max: 2, count: 0 },
    { key: '2_to_3', label: '2R - 3R', min: 2, max: 3, count: 0 },
    { key: 'gte_3', label: '3R+', min: 3, max: Infinity, count: 0 },
  ];

  trades.forEach((trade) => {
    if (trade.riskRewardRatio === null || trade.riskRewardRatio === undefined || trade.riskRewardRatio === '') return;
    const value = Number(trade.riskRewardRatio);
    if (!Number.isFinite(value)) return;
    const bucket = buckets.find((item) => value >= item.min && value < item.max);
    if (bucket) bucket.count += 1;
  });

  return buckets.map(({ min, max, ...bucket }) => bucket);
};

const calculateMonthlyPerformanceMatrix = (trades = [], {
  initialBalance = 0,
  currentBalance = 0,
  timezone = 'UTC',
  year = null,
  cashFlowTransactions = [],
} = {}) => {
  const safeInitial = Number(initialBalance) || 0;
  const safeCurrent = Number(currentBalance) || 0;
  const { sortedDays, totalFunded, hasCashFlowEvents } = buildDailyBuckets(trades, safeInitial, timezone, cashFlowTransactions);

  const monthBuckets = new Map();
  for (const day of sortedDays) {
    const mKey = `${day.year}-${String(day.month).padStart(2, '0')}`;
    if (!monthBuckets.has(mKey)) {
      monthBuckets.set(mKey, {
        year: day.year,
        month: day.month,
        pnl: 0,
        tradeCount: 0,
        wins: 0,
        losses: 0,
        breakevens: 0,
        activeDays: 0,
        startOfMonthBalance: day.startOfDayBalance,
        accumInitialPct: 0,
        accumCurrentPct: 0,
        twrFactor: 1,
        hasTwr: false,
        hasAccumInitial: false,
        hasAccumCurrent: false,
      });
    }
    const mb = monthBuckets.get(mKey);
    mb.pnl = round(mb.pnl + day.pnl, 2);
    mb.tradeCount += day.tradeCount;
    mb.wins += day.wins;
    mb.losses += day.losses;
    mb.breakevens += day.breakevens;
    mb.activeDays += 1;
    if (day.totalFundedGainPercent !== null) {
      mb.accumInitialPct += day.totalFundedGainPercent;
      mb.hasAccumInitial = true;
    }
    if (day.runningGainPercent !== null) {
      mb.accumCurrentPct += day.runningGainPercent;
      mb.hasAccumCurrent = true;
    }
    if (day.twrFactor !== null) {
      mb.twrFactor *= day.twrFactor;
      mb.hasTwr = true;
    }
  }

  const allYears = [...new Set([...monthBuckets.values()].map((m) => m.year))].sort((a, b) => b - a);
  if (allYears.length === 0) {
    const currentYear = getLocalDateParts(new Date(), timezone)?.year || new Date().getUTCFullYear();
    allYears.push(currentYear);
  }
  const yearsToInclude = year ? [Number(year)] : allYears;

  const rows = yearsToInclude.map((yr) => {
    let ytdPnl = 0;
    let ytdTrades = 0;
    let ytdWins = 0;
    let ytdLosses = 0;
    let ytdBreakevens = 0;
    let ytdAccumInitial = 0;
    let ytdAccumCurrent = 0;
    let hasYtdAccumInitial = false;
    let hasYtdAccumCurrent = false;
    let ytdCompoundCurrentFactor = 1;
    let hasYtdOverallCurrent = false;
    let yearStartBalance = null;

    const months = Array.from({ length: 12 }, (_, idx) => {
      const mNum = idx + 1;
      const mKey = `${yr}-${String(mNum).padStart(2, '0')}`;
      const mb = monthBuckets.get(mKey);
      if (!mb) {
        return {
          month: mNum,
          label: MONTH_SHORT_NAMES[idx],
          hasTrades: false,
          pnl: 0,
          tradeCount: 0,
          wins: 0,
          losses: 0,
          breakevens: 0,
          activeDays: 0,
          startOfMonthBalance: null,
          accumInitialPct: null,
          accumCurrentPct: null,
          overallInitialPct: null,
          overallCurrentPct: null,
        };
      }

      if (yearStartBalance === null) yearStartBalance = mb.startOfMonthBalance;

      const accumInitialPct = mb.hasAccumInitial ? round(mb.accumInitialPct, 2) : null;
      const accumCurrentPct = mb.hasAccumCurrent ? round(mb.accumCurrentPct, 2) : null;
      const overallInitialPct = totalFunded > 0 ? round((mb.pnl / totalFunded) * 100, 2) : null;
      const overallCurrentPct = mb.hasTwr ? round((mb.twrFactor - 1) * 100, 2) : null;

      ytdPnl = round(ytdPnl + mb.pnl, 2);
      ytdTrades += mb.tradeCount;
      ytdWins += mb.wins;
      ytdLosses += mb.losses;
      ytdBreakevens += mb.breakevens;

      if (accumInitialPct !== null) {
        ytdAccumInitial += accumInitialPct;
        hasYtdAccumInitial = true;
      }
      if (accumCurrentPct !== null) {
        ytdAccumCurrent += accumCurrentPct;
        hasYtdAccumCurrent = true;
      }
      if (mb.hasTwr) {
        ytdCompoundCurrentFactor *= mb.twrFactor;
        hasYtdOverallCurrent = true;
      }

      return {
        month: mNum,
        label: MONTH_SHORT_NAMES[idx],
        hasTrades: true,
        pnl: mb.pnl,
        tradeCount: mb.tradeCount,
        wins: mb.wins,
        losses: mb.losses,
        breakevens: mb.breakevens,
        activeDays: mb.activeDays,
        startOfMonthBalance: mb.startOfMonthBalance,
        accumInitialPct,
        accumCurrentPct,
        overallInitialPct,
        overallCurrentPct,
      };
    });

    return {
      year: yr,
      months,
      _twrFactor: hasYtdOverallCurrent ? ytdCompoundCurrentFactor : null,
      ytd: {
        hasTrades: ytdTrades > 0,
        pnl: ytdPnl,
        tradeCount: ytdTrades,
        wins: ytdWins,
        losses: ytdLosses,
        breakevens: ytdBreakevens,
        startOfYearBalance: yearStartBalance,
        accumInitialPct: hasYtdAccumInitial ? round(ytdAccumInitial, 2) : null,
        accumCurrentPct: hasYtdAccumCurrent ? round(ytdAccumCurrent, 2) : null,
        overallInitialPct: (ytdTrades > 0 && totalFunded > 0) ? round((ytdPnl / totalFunded) * 100, 2) : null,
        overallCurrentPct: hasYtdOverallCurrent ? round((ytdCompoundCurrentFactor - 1) * 100, 2) : null,
      },
    };
  });

  const totalTrades = rows.reduce((s, r) => s + r.ytd.tradeCount, 0);
  const totalPnl = round(rows.reduce((s, r) => s + r.ytd.pnl, 0), 2);
  let totalAccumInitial = 0;
  let totalAccumCurrent = 0;
  let hasTotalAccumInitial = false;
  let hasTotalAccumCurrent = false;
  let totalCompoundFactor = 1;
  let hasTotalOverallCurrent = false;

  for (const r of [...rows].sort((a, b) => a.year - b.year)) {
    if (r.ytd.accumInitialPct !== null) {
      totalAccumInitial += r.ytd.accumInitialPct;
      hasTotalAccumInitial = true;
    }
    if (r.ytd.accumCurrentPct !== null) {
      totalAccumCurrent += r.ytd.accumCurrentPct;
      hasTotalAccumCurrent = true;
    }
    if (r._twrFactor !== null) {
      totalCompoundFactor *= r._twrFactor;
      hasTotalOverallCurrent = true;
    }
  }

  const cleanRows = rows.map(({ _twrFactor, ...rest }) => rest);

  return {
    availableYears: allYears,
    initialBalance: round(safeInitial, 2),
    totalFunded: round(totalFunded, 2),
    totalDepositsAdded: round(Math.max(0, totalFunded - safeInitial), 2),
    currentBalance: round(safeCurrent, 2),
    hasCashFlowEvents,
    rows: cleanRows,
    totals: {
      hasTrades: totalTrades > 0,
      pnl: totalPnl,
      tradeCount: totalTrades,
      accumInitialPct: hasTotalAccumInitial ? round(totalAccumInitial, 2) : null,
      accumCurrentPct: hasTotalAccumCurrent ? round(totalAccumCurrent, 2) : null,
      overallInitialPct: (totalTrades > 0 && totalFunded > 0) ? round((totalPnl / totalFunded) * 100, 2) : null,
      overallCurrentPct: hasTotalOverallCurrent ? round((totalCompoundFactor - 1) * 100, 2) : null,
    },
  };
};

const calculatePerformanceCalendar = (trades = [], {
  initialBalance = 0,
  currentBalance = 0,
  timezone = 'UTC',
  year,
  month,
  view = 'month',
  cashFlowTransactions = [],
} = {}) => {
  const safeInitial = Number(initialBalance) || 0;
  const safeCurrent = Number(currentBalance) || 0;
  const nowParts = getLocalDateParts(new Date(), timezone) || { year: new Date().getUTCFullYear(), month: new Date().getUTCMonth() + 1 };
  const targetYear = Number(year) || nowParts.year;
  const targetMonth = Number(month) || nowParts.month;

  const { sortedDays, dayMap, totalFunded, hasCashFlowEvents } = buildDailyBuckets(trades, safeInitial, timezone, cashFlowTransactions);
  const availableYears = [...new Set([...sortedDays.map((d) => d.year), targetYear])].sort((a, b) => b - a);

  const firstOfMonth = new Date(Date.UTC(targetYear, targetMonth - 1, 1, 12, 0, 0));
  const startOffset = (firstOfMonth.getUTCDay() + 6) % 7;
  const gridStart = new Date(firstOfMonth);
  gridStart.setUTCDate(gridStart.getUTCDate() - startOffset);

  const gridDays = Array.from({ length: 42 }, (_, idx) => {
    const cursor = new Date(gridStart);
    cursor.setUTCDate(gridStart.getUTCDate() + idx);
    const y = cursor.getUTCFullYear();
    const m = cursor.getUTCMonth() + 1;
    const d = cursor.getUTCDate();
    const dateKey = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const entry = dayMap.get(dateKey) || null;
    return {
      date: dateKey,
      year: y,
      month: m,
      day: d,
      inMonth: y === targetYear && m === targetMonth,
      hasTrades: Boolean(entry),
      pnl: entry ? entry.pnl : 0,
      tradeCount: entry ? entry.tradeCount : 0,
      wins: entry ? entry.wins : 0,
      losses: entry ? entry.losses : 0,
      breakevens: entry ? entry.breakevens : 0,
      winRate: entry ? entry.winRate : 0,
      rMultiple: entry ? entry.rMultiple : null,
      initialGainPercent: entry ? entry.initialGainPercent : null,
      totalFundedGainPercent: entry ? entry.totalFundedGainPercent : null,
      runningGainPercent: entry ? entry.runningGainPercent : null,
      startOfDayBalance: entry ? entry.startOfDayBalance : null,
      cashFlowDelta: entry ? entry.cashFlowDelta : 0,
      outcome: entry ? entry.outcome : null,
      trades: entry ? entry.trades : [],
    };
  });

  const compoundTwrPct = (days) => {
    let factor = 1;
    let hasValid = false;
    for (const d of days) {
      if (d.twrFactor !== null && Number.isFinite(d.twrFactor)) {
        factor *= d.twrFactor;
        hasValid = true;
      }
    }
    return hasValid ? round((factor - 1) * 100, 2) : null;
  };

  const monthActiveDays = sortedDays.filter((d) => d.year === targetYear && d.month === targetMonth);
  const monthPnl = round(monthActiveDays.reduce((s, d) => s + d.pnl, 0), 2);
  const monthTrades = monthActiveDays.reduce((s, d) => s + d.tradeCount, 0);
  const monthWins = monthActiveDays.reduce((s, d) => s + d.wins, 0);
  const monthLosses = monthActiveDays.reduce((s, d) => s + d.losses, 0);
  const monthBreakevens = monthActiveDays.reduce((s, d) => s + d.breakevens, 0);

  const yearMonths = Array.from({ length: 12 }, (_, idx) => {
    const mNum = idx + 1;
    const daysInM = new Date(Date.UTC(targetYear, mNum, 0, 12, 0, 0)).getUTCDate();
    const first = new Date(Date.UTC(targetYear, mNum - 1, 1, 12, 0, 0));
    const offset = (first.getUTCDay() + 6) % 7;
    const activeInM = sortedDays.filter((d) => d.year === targetYear && d.month === mNum);
    const mPnl = round(activeInM.reduce((s, d) => s + d.pnl, 0), 2);
    const mTrades = activeInM.reduce((s, d) => s + d.tradeCount, 0);
    const mR = activeInM.filter((d) => d.rMultiple !== null);
    const mRSum = mR.length > 0 ? round(mR.reduce((s, d) => s + d.rMultiple, 0), 2) : null;

    const miniDays = Array.from({ length: daysInM }, (_, dayIdx) => {
      const dayNum = dayIdx + 1;
      const dateKey = `${String(targetYear).padStart(4, '0')}-${String(mNum).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
      const entry = dayMap.get(dateKey) || null;
      return {
        date: dateKey,
        day: dayNum,
        hasTrades: Boolean(entry),
        pnl: entry ? entry.pnl : 0,
        tradeCount: entry ? entry.tradeCount : 0,
        wins: entry ? entry.wins : 0,
        losses: entry ? entry.losses : 0,
        breakevens: entry ? entry.breakevens : 0,
        winRate: entry ? entry.winRate : 0,
        rMultiple: entry ? entry.rMultiple : null,
        initialGainPercent: entry ? entry.initialGainPercent : null,
        totalFundedGainPercent: entry ? entry.totalFundedGainPercent : null,
        runningGainPercent: entry ? entry.runningGainPercent : null,
        startOfDayBalance: entry ? entry.startOfDayBalance : null,
        cashFlowDelta: entry ? entry.cashFlowDelta : 0,
        outcome: entry ? entry.outcome : null,
        trades: entry ? entry.trades : [],
      };
    });

    return {
      month: mNum,
      label: MONTH_SHORT_NAMES[idx],
      startOffset: offset,
      pnl: mPnl,
      tradeCount: mTrades,
      initialGainPercent: (mTrades > 0 && totalFunded > 0) ? round((mPnl / totalFunded) * 100, 2) : null,
      runningGainPercent: mTrades > 0 ? compoundTwrPct(activeInM) : null,
      rMultiple: mRSum,
      days: miniDays,
    };
  });

  return {
    view: view === 'year' ? 'year' : 'month',
    year: targetYear,
    month: targetMonth,
    availableYears,
    initialBalance: round(safeInitial, 2),
    totalFunded: round(totalFunded, 2),
    currentBalance: round(safeCurrent, 2),
    hasCashFlowEvents,
    monthSummary: {
      pnl: monthPnl,
      tradeCount: monthTrades,
      wins: monthWins,
      losses: monthLosses,
      breakevens: monthBreakevens,
      activeDays: monthActiveDays.length,
      winRate: monthTrades > 0 ? round((monthWins / monthTrades) * 100, 1) : 0,
      initialGainPercent: (monthTrades > 0 && totalFunded > 0) ? round((monthPnl / totalFunded) * 100, 2) : null,
      runningGainPercent: monthTrades > 0 ? compoundTwrPct(monthActiveDays) : null,
    },
    gridDays,
    yearMonths,
  };
};

const calculateTradeFrequency = (trades = [], { timezone = 'UTC' } = {}) => {
  const closed = trades
    .filter(isClosedTrade)
    .map((trade) => {
      const parts = getLocalDateParts(getTradeTimestamp(trade), timezone);
      return parts ? { trade, parts } : null;
    })
    .filter(Boolean);

  const dayCounts = new Map();
  const weekdayCounts = new Map(WEEKDAY_SHORT_ORDER.map((w) => [w, 0]));
  const weekdayActiveDates = new Map(WEEKDAY_SHORT_ORDER.map((w) => [w, new Set()]));
  const weekCounts = new Map();
  const monthCounts = new Map();

  for (const { parts } of closed) {
    dayCounts.set(parts.dateKey, (dayCounts.get(parts.dateKey) || 0) + 1);
    weekdayCounts.set(parts.weekdayShort, (weekdayCounts.get(parts.weekdayShort) || 0) + 1);
    weekdayActiveDates.get(parts.weekdayShort).add(parts.dateKey);

    const wk = getIsoWeekInfo(parts.dateKey);
    if (!weekCounts.has(wk.weekKey)) {
      weekCounts.set(wk.weekKey, { key: wk.weekKey, label: wk.label, isoYear: wk.isoYear, isoWeek: wk.isoWeek, count: 0 });
    }
    weekCounts.get(wk.weekKey).count += 1;

    const mKey = `${parts.year}-${String(parts.month).padStart(2, '0')}`;
    if (!monthCounts.has(mKey)) {
      monthCounts.set(mKey, {
        key: mKey,
        year: parts.year,
        month: parts.month,
        label: MONTH_SHORT_NAMES[parts.month - 1],
        shortLabel: MONTH_SHORT_NAMES[parts.month - 1],
        count: 0,
      });
    }
    monthCounts.get(mKey).count += 1;
  }

  const totalTrades = closed.length;
  const activeDays = dayCounts.size;
  const activeWeeks = weekCounts.size;
  const activeMonths = monthCounts.size;
  const hasWeekendTrades = (weekdayCounts.get('Sat') || 0) > 0 || (weekdayCounts.get('Sun') || 0) > 0;
  const visibleWeekdays = hasWeekendTrades ? WEEKDAY_SHORT_ORDER : WEEKDAY_SHORT_ORDER.slice(0, 5);

  const byDay = visibleWeekdays.map((wd) => {
    const count = weekdayCounts.get(wd) || 0;
    const instances = weekdayActiveDates.get(wd).size;
    return {
      key: wd,
      label: wd.slice(0, 2),
      fullLabel: wd,
      totalCount: count,
      activeDays: instances,
      count: instances > 0 ? round(count / instances, 2) : 0,
    };
  });

  const sortedWeeks = [...weekCounts.values()].sort((a, b) => a.key.localeCompare(b.key));
  const byWeek = sortedWeeks.slice(-16).map((w) => ({
    key: w.key,
    label: w.label,
    fullLabel: `Week ${w.isoWeek}, ${w.isoYear}`,
    count: w.count,
  }));

  const sortedMonths = [...monthCounts.values()].sort((a, b) => a.key.localeCompare(b.key));
  const multiYear = new Set(sortedMonths.map((m) => m.year)).size > 1;
  const byMonth = sortedMonths.slice(-12).map((m) => ({
    key: m.key,
    label: multiYear ? `${m.shortLabel}'${String(m.year).slice(-2)}` : m.shortLabel,
    fullLabel: `${m.label} ${m.year}`,
    count: m.count,
  }));

  return {
    totals: {
      totalTrades,
      activeDays,
      activeWeeks,
      activeMonths,
      hasWeekendTrades,
    },
    daily: {
      average: activeDays > 0 ? round(totalTrades / activeDays, 2) : 0,
      data: byDay,
    },
    weekly: {
      average: activeWeeks > 0 ? round(totalTrades / activeWeeks, 1) : 0,
      data: byWeek,
    },
    monthly: {
      average: activeMonths > 0 ? round(totalTrades / activeMonths, 2) : 0,
      data: byMonth,
    },
  };
};

const calculateStreaksAndExtremes = (trades = [], timezone = 'UTC') => {
  const closed = trades
    .filter(isClosedTrade)
    .map((trade) => ({ trade, ts: new Date(getTradeTimestamp(trade)), result: normalizeTradeResult(trade) }))
    .sort((a, b) => a.ts - b.ts);

  let longestWinStreak = 0;
  let longestLossStreak = 0;
  let runType = null;
  let runCount = 0;

  for (const item of closed) {
    if (item.result === 'WIN' || item.result === 'LOSS') {
      if (runType === item.result) {
        runCount += 1;
      } else {
        runType = item.result;
        runCount = 1;
      }
      if (item.result === 'WIN') longestWinStreak = Math.max(longestWinStreak, runCount);
      if (item.result === 'LOSS') longestLossStreak = Math.max(longestLossStreak, runCount);
    } else if (item.result === 'BREAKEVEN') {
      runType = 'BREAKEVEN';
      runCount = 0;
    }
  }

  const { sortedDays } = buildDailyBuckets(trades, 0, timezone);
  let bestDay = null;
  let worstDay = null;
  const monthTotals = new Map();

  for (const day of sortedDays) {
    if (!bestDay || day.pnl > bestDay.pnl) {
      bestDay = { date: day.date, pnl: day.pnl, tradeCount: day.tradeCount };
    }
    if (!worstDay || day.pnl < worstDay.pnl) {
      worstDay = { date: day.date, pnl: day.pnl, tradeCount: day.tradeCount };
    }
    const mKey = `${day.year}-${String(day.month).padStart(2, '0')}`;
    if (!monthTotals.has(mKey)) {
      monthTotals.set(mKey, {
        key: mKey,
        label: `${MONTH_SHORT_NAMES[day.month - 1]} ${day.year}`,
        pnl: 0,
        tradeCount: 0,
      });
    }
    const mt = monthTotals.get(mKey);
    mt.pnl = round(mt.pnl + day.pnl, 2);
    mt.tradeCount += day.tradeCount;
  }

  const monthsArr = [...monthTotals.values()];
  const bestMonth = monthsArr.length > 0 ? monthsArr.reduce((a, b) => (b.pnl > a.pnl ? b : a)) : null;
  const worstMonth = monthsArr.length > 0 ? monthsArr.reduce((a, b) => (b.pnl < a.pnl ? b : a)) : null;

  return {
    longestWinStreak,
    longestLossStreak,
    currentStreak: { type: runType || 'NONE', count: runCount },
    bestDay: bestDay && bestDay.pnl > 0 ? bestDay : null,
    worstDay: worstDay && worstDay.pnl < 0 ? worstDay : null,
    bestMonth: bestMonth && bestMonth.pnl > 0 ? bestMonth : null,
    worstMonth: worstMonth && worstMonth.pnl < 0 ? worstMonth : null,
  };
};

module.exports = {
  SUPPORTED_GROUPS,
  buildTradeWhere,
  calculateSummary,
  calculateEquityCurve,
  calculateDrawdown,
  calculateRiskRewardDistribution,
  groupTrades,
  getLocalDateParts,
  getIsoWeekInfo,
  computeTradeRMultiple,
  calculateMonthlyPerformanceMatrix,
  calculatePerformanceCalendar,
  calculateTradeFrequency,
  calculateStreaksAndExtremes,
};
