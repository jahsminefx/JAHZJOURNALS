const prisma = require('../config/prisma');
const {
  SUPPORTED_GROUPS,
  buildTradeWhere,
  calculateSummary,
  calculateEquityCurve,
  calculateDrawdown,
  calculateRiskRewardDistribution,
  groupTrades,
  calculateMonthlyPerformanceMatrix,
  calculatePerformanceCalendar,
  calculateTradeFrequency,
  calculateStreaksAndExtremes,
} = require('../services/analyticsService');
const { buildDashboardAnalytics } = require('../services/dashboardAnalyticsService');
const currencyService = require('../services/fx/currencyService');
const { summarizeCashFlowTransactions, roundMoney } = require('../utils/accountLedgerMath');

const getUserTimezone = async (userId) => {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { timezone: true },
  });

  return user?.timezone || 'UTC';
};

const validateAccountFilter = async (accountId, userId) => {
  if (!accountId) return null;

  const account = await prisma.tradingAccount.findFirst({
    where: { id: accountId, userId },
    select: { id: true, name: true, startingBalance: true, currentBalance: true, currency: true },
  });

  if (!account) {
    const error = new Error('We couldn\'t find your trading account');
    error.statusCode = 404;
    throw error;
  }

  return account;
};

const fetchAnalyticsTrades = async (req, { ignoreDateFilters = false } = {}) => {
  const account = await validateAccountFilter(req.query.accountId, req.user.id);
  const where = buildTradeWhere(req.query, req.user.id, { ignoreDateFilters });
  const trades = await prisma.trade.findMany({
    where,
    orderBy: [{ entryTime: 'asc' }, { createdAt: 'asc' }],
    include: {
      emotionLogs: true,
      strategy: { select: { id: true, name: true } },
      setup: { select: { id: true, name: true } },
      checklistResponses: { include: { checklistItem: true } },
      ruleViolations: {
        include: {
          tradeRule: {
            select: { id: true, name: true },
          },
        },
      },
    },
  });

  return { trades, account };
};

/**
 * Shared multi-currency normalization context so every analytics endpoint
 * converts mixed-currency accounts consistently into targetCurrency.
 */
const buildNormalizedAnalyticsContext = async (req, { ignoreDateFilters = false, includeCapital = false } = {}) => {
  const userId = req.user.id;
  const accountId = req.query.accountId;
  const [{ trades, account }, timezone] = await Promise.all([
    fetchAnalyticsTrades(req, { ignoreDateFilters }),
    req.query.timezone ? Promise.resolve(req.query.timezone) : getUserTimezone(userId),
  ]);

  let selectedAccounts = [];
  if (accountId && account) {
    selectedAccounts = [account];
  } else {
    selectedAccounts = await prisma.tradingAccount.findMany({
      where: { userId },
      select: { id: true, name: true, startingBalance: true, currentBalance: true, currency: true },
    });
  }

  const isMultiAccount = !accountId && selectedAccounts.length > 1;
  const targetCurrency = isMultiAccount ? 'USD' : (selectedAccounts[0]?.currency || 'USD');

  const rateCache = new Map();
  const getRate = async (src) => {
    const code = src || 'USD';
    if (code === targetCurrency) return 1;
    if (rateCache.has(code)) return rateCache.get(code);
    const conv = await currencyService.convertAmount(1, code, targetCurrency);
    const rate = conv?.convertedAmount ?? 1;
    rateCache.set(code, rate);
    return rate;
  };

  const normalizedAccounts = [];
  for (const acc of selectedAccounts) {
    const rate = await getRate(acc.currency);
    normalizedAccounts.push({
      ...acc,
      startingBalance: roundMoney(Number(acc.startingBalance || 0) * rate),
      currentBalance: roundMoney(Number(acc.currentBalance || 0) * rate),
    });
  }

  const normalizeTradeList = async (tradeList) => {
    const result = [];
    for (const t of tradeList) {
      const acc = selectedAccounts.find((a) => a.id === t.tradingAccountId);
      const accCurrency = acc?.currency || 'USD';
      let convertedPnl = Number(t.profitLossAmount || 0);
      let convertedRisk = t.riskAmount !== null && t.riskAmount !== undefined ? Number(t.riskAmount) : null;
      if (accCurrency !== targetCurrency) {
        let rate;
        if (t.fxRateToReporting && targetCurrency === 'USD') {
          rate = Number(t.fxRateToReporting);
        } else {
          rate = await getRate(accCurrency);
        }
        convertedPnl *= rate;
        if (convertedRisk !== null && Number.isFinite(convertedRisk)) {
          convertedRisk *= rate;
        }
      }
      result.push({
        ...t,
        profitLossAmount: roundMoney(convertedPnl),
        ...(convertedRisk !== null && Number.isFinite(convertedRisk) ? { riskAmount: roundMoney(convertedRisk) } : {}),
      });
    }
    return result;
  };

  const normalizedTrades = await normalizeTradeList(trades);

  let capital = {
    openingBalance: roundMoney(normalizedAccounts.reduce((s, a) => s + Number(a.startingBalance || 0), 0)),
    currentAccountBalance: roundMoney(normalizedAccounts.reduce((s, a) => s + Number(a.currentBalance || 0), 0)),
    allCashFlow: { deposits: 0, withdrawals: 0, payouts: 0, fees: 0, adjustments: 0, netCashFlow: 0 },
    periodCashFlow: { deposits: 0, withdrawals: 0, payouts: 0, fees: 0, adjustments: 0, netCashFlow: 0 },
    hasCashFlowTransactions: false,
  };

  if (includeCapital) {
    const accountIds = selectedAccounts.map((a) => a.id);
    const [activeTransactions, allAccountClosedTrades] = await Promise.all([
      prisma.accountTransaction.findMany({
        where: {
          userId,
          archivedAt: null,
          ...(accountIds.length ? { tradingAccountId: { in: accountIds } } : {}),
        },
        include: {
          tradingAccount: { select: { id: true, name: true, currency: true } },
        },
        orderBy: [{ occurredAt: 'asc' }, { createdAt: 'asc' }],
      }),
      accountIds.length > 0
        ? prisma.trade.findMany({
            where: {
              tradingAccountId: { in: accountIds },
              tradingAccount: { userId },
              status: 'CLOSED',
            },
            select: {
              id: true,
              tradingAccountId: true,
              status: true,
              result: true,
              profitLossAmount: true,
              fxRateToReporting: true,
              entryTime: true,
              exitTime: true,
              createdAt: true,
            },
          })
        : Promise.resolve([]),
    ]);

    const normalizedAllClosedTrades = await normalizeTradeList(allAccountClosedTrades);
    const normalizedTx = [];
    for (const tx of activeTransactions) {
      const accCurrency = tx.tradingAccount?.currency || tx.currency || 'USD';
      const rate = await getRate(accCurrency);
      normalizedTx.push({
        ...tx,
        amount: roundMoney(Math.abs(Number(tx.amount || 0)) * rate),
        signedAmount: roundMoney(Number(tx.signedAmount || 0) * rate),
      });
    }

    let combinedOpeningBalance = 0;
    for (const acc of normalizedAccounts) {
      const accOpeningTx = normalizedTx.filter(
        (tx) => tx.tradingAccountId === acc.id && String(tx.type || '').toUpperCase() === 'OPENING_BALANCE'
      );
      if (accOpeningTx.length > 0) {
        combinedOpeningBalance += accOpeningTx.reduce(
          (sum, tx) => sum + (Number(tx.signedAmount ?? tx.amount ?? 0) || 0),
          0
        );
      } else {
        combinedOpeningBalance += Number(acc.startingBalance || 0);
      }
    }
    combinedOpeningBalance = roundMoney(combinedOpeningBalance);

    const parseRangeBound = (value, endOfDay = false) => {
      if (value === undefined || value === null || value === '') return null;
      const d = new Date(value);
      if (Number.isNaN(d.getTime())) return null;
      if (endOfDay && /^\d{4}-\d{2}-\d{2}$/.test(String(value))) {
        d.setUTCHours(23, 59, 59, 999);
      }
      return d;
    };

    const rangeStart = parseRangeBound(req.query.startDate, false);
    const rangeEnd = parseRangeBound(req.query.endDate, true);
    const periodNormalizedTx = (rangeStart || rangeEnd)
      ? normalizedTx.filter((tx) => {
          const ts = new Date(tx.occurredAt || tx.createdAt);
          if (Number.isNaN(ts.getTime())) return false;
          if (rangeStart && ts < rangeStart) return false;
          if (rangeEnd && ts > rangeEnd) return false;
          return true;
        })
      : normalizedTx;

    const allCashFlow = summarizeCashFlowTransactions(normalizedTx);
    const periodCashFlow = summarizeCashFlowTransactions(periodNormalizedTx);
    const allTimeRealisedTradingPnl = roundMoney(
      calculateSummary(normalizedAllClosedTrades).netRealisedProfitLoss || 0
    );
    const currentAccountBalance = selectedAccounts.length > 0
      ? roundMoney(combinedOpeningBalance + allTimeRealisedTradingPnl + allCashFlow.netCashFlow)
      : 0;

    const nonOpeningTx = normalizedTx.filter(
      (tx) => String(tx.type || '').toUpperCase() !== 'OPENING_BALANCE'
    );
    const periodNonOpeningTx = periodNormalizedTx.filter(
      (tx) => String(tx.type || '').toUpperCase() !== 'OPENING_BALANCE'
    );

    let openingIntoRange = combinedOpeningBalance;
    if (rangeStart) {
      const preRangeTradesPnl = normalizedAllClosedTrades.reduce((sum, t) => {
        const ts = new Date(t.exitTime || t.entryTime || t.createdAt);
        if (Number.isNaN(ts.getTime()) || ts >= rangeStart) return sum;
        return sum + (Number(t.profitLossAmount) || 0);
      }, 0);
      const preRangeCashFlow = nonOpeningTx.reduce((sum, tx) => {
        const ts = new Date(tx.occurredAt || tx.createdAt);
        if (Number.isNaN(ts.getTime()) || ts >= rangeStart) return sum;
        return sum + (Number(tx.signedAmount) || 0);
      }, 0);
      openingIntoRange = roundMoney(combinedOpeningBalance + preRangeTradesPnl + preRangeCashFlow);
    }

    const totalFundedAllTime = roundMoney(combinedOpeningBalance + allCashFlow.deposits);

    capital = {
      openingBalance: combinedOpeningBalance,
      openingIntoRange,
      totalFunded: totalFundedAllTime,
      currentAccountBalance,
      allCashFlow,
      periodCashFlow,
      transactions: nonOpeningTx,
      periodTransactions: periodNonOpeningTx,
      hasCashFlowTransactions: nonOpeningTx.length > 0,
    };
  }

  return {
    selectedAccounts,
    normalizedAccounts,
    normalizedTrades,
    targetCurrency,
    timezone,
    capital,
  };
};

const parseBoundedInt = (raw, min, max, fieldName) => {
  if (raw === undefined || raw === null || raw === '') return null;
  const num = Number(raw);
  if (!Number.isInteger(num) || num < min || num > max) {
    const error = new Error(`Invalid ${fieldName}. Expected an integer between ${min} and ${max}.`);
    error.statusCode = 400;
    throw error;
  }
  return num;
};

const handleAnalyticsError = (res, error, fallbackMessage) => {
  console.error(error);
  res.status(error.statusCode || 500).json({ message: error.statusCode ? error.message : fallbackMessage });
};

const {
  getEffectivePlanKey,
  getPlanConfig,
  buildLimitReachedPayload,
} = require('../config/plans');

const DETAILED_ANALYTICS_GROUPS = new Set(['session', 'strategy', 'setup']);

const getDashboardAnalytics = async (req, res) => {
  try {
    const dashboard = await buildDashboardAnalytics({ userId: req.user.id, user: req.user, query: req.query });
    res.set('Cache-Control', 'no-store');
    res.json(dashboard);
  } catch (error) {
    handleAnalyticsError(res, error, 'We couldn\'t assemble your dashboard.');
  }
};

const getPerformanceAnalytics = async (req, res) => {
  try {
    const groupBy = req.query.groupBy || 'pair';

    if (!SUPPORTED_GROUPS.has(groupBy)) {
      return res.status(400).json({
        success: false,
        message: 'We can\'t group your analytics that way.',
        supportedGroupBy: [...SUPPORTED_GROUPS],
      });
    }

    if (DETAILED_ANALYTICS_GROUPS.has(groupBy) && getPlanConfig(req.user).analyticsLevel === 'BASIC') {
      return res.status(403).json(buildLimitReachedPayload({
        feature: groupBy === 'session' ? 'session_analytics' : 'strategy_analytics',
        current: 0,
        limit: 0,
        userPlan: getEffectivePlanKey(req.user),
        requiredPlan: 'STARTER',
      }));
    }

    const { normalizedTrades, targetCurrency, timezone } = await buildNormalizedAnalyticsContext(req);
    const streaksAndExtremes = calculateStreaksAndExtremes(normalizedTrades, timezone);

    res.json({
      success: true,
      filters: req.query,
      currency: targetCurrency,
      timezone,
      groupBy,
      summary: calculateSummary(normalizedTrades),
      streaksAndExtremes,
      data: groupTrades(normalizedTrades, groupBy, timezone),
    });
  } catch (error) {
    handleAnalyticsError(res, error, 'We couldn\'t assemble your performance analytics.');
  }
};

const getSummaryAnalytics = async (req, res) => {
  try {
    const { normalizedTrades, targetCurrency } = await buildNormalizedAnalyticsContext(req);
    const summary = calculateSummary(normalizedTrades);
    const aPlusTrades = normalizedTrades.filter((trade) => trade.isAPlusSetup === true);
    const newsTrades = normalizedTrades.filter((trade) => trade.newsRelated === true);

    res.json({
      success: true,
      filters: req.query,
      currency: targetCurrency,
      summary: {
        ...summary,
        aPlusSetupPerformance: calculateSummary(aPlusTrades),
        newsRelatedPerformance: calculateSummary(newsTrades),
      },
    });
  } catch (error) {
    handleAnalyticsError(res, error, 'We couldn\'t calculate your analytics summary.');
  }
};

const getEquityCurve = async (req, res) => {
  try {
    const {
      normalizedAccounts,
      normalizedTrades,
      targetCurrency,
      timezone,
      capital,
    } = await buildNormalizedAnalyticsContext(req, { includeCapital: true });

    const startBalanceForCurve = req.query.startDate
      ? capital.openingIntoRange
      : capital.openingBalance;
    const cashFlowForCurve = (req.query.startDate || req.query.endDate)
      ? (capital.periodTransactions || [])
      : (capital.transactions || []);

    const equityCurvePoints = calculateEquityCurve(
      normalizedTrades,
      normalizedAccounts.length > 0 ? startBalanceForCurve : 0,
      { cashFlowTransactions: cashFlowForCurve, timezone }
    );
    const summary = calculateSummary(normalizedTrades);
    const tradingPnl = summary.netRealisedProfitLoss || 0;
    const { openingBalance, periodCashFlow, currentAccountBalance, hasCashFlowTransactions, totalFunded } = capital;

    res.json({
      success: true,
      filters: req.query,
      currency: targetCurrency,
      summary,
      metrics: {
        openingBalance,
        totalFunded: totalFunded ?? roundMoney(openingBalance + periodCashFlow.deposits),
        deposits: periodCashFlow.deposits,
        withdrawals: periodCashFlow.withdrawals,
        payouts: periodCashFlow.payouts,
        fees: periodCashFlow.fees,
        adjustments: periodCashFlow.adjustments,
        netCashFlow: periodCashFlow.netCashFlow,
        totalDeposits: roundMoney(openingBalance + periodCashFlow.deposits),
        totalWithdrawals: roundMoney(periodCashFlow.withdrawals + periodCashFlow.payouts + periodCashFlow.fees),
        tradingPnl,
        twrReturnPercent: equityCurvePoints.metrics?.twrReturnPercent ?? 0,
        netAccountChange: roundMoney(tradingPnl + periodCashFlow.netCashFlow),
        currentAccountBalance,
        hasCashFlowTransactions,
        currency: targetCurrency,
      },
      data: equityCurvePoints,
    });
  } catch (error) {
    handleAnalyticsError(res, error, 'We hit a snag loading your equity curve.');
  }
};

const getDrawdown = async (req, res) => {
  try {
    const { normalizedTrades, normalizedAccounts, targetCurrency, timezone, capital } = await buildNormalizedAnalyticsContext(req, { includeCapital: true });
    const startBalanceForCurve = req.query.startDate
      ? capital.openingIntoRange
      : capital.openingBalance;
    const startingBalance = normalizedAccounts.length > 0 ? startBalanceForCurve : null;
    const cashFlowForCurve = (req.query.startDate || req.query.endDate)
      ? (capital.periodTransactions || [])
      : (capital.transactions || []);
    const equityCurve = calculateEquityCurve(normalizedTrades, startingBalance, {
      cashFlowTransactions: cashFlowForCurve,
      timezone,
    });
    const drawdown = calculateDrawdown(equityCurve, startingBalance);

    res.json({
      success: true,
      filters: req.query,
      currency: targetCurrency,
      maximumDrawdown: drawdown.maximumDrawdown,
      data: drawdown.data,
    });
  } catch (error) {
    handleAnalyticsError(res, error, 'We hit a snag loading your drawdown analytics.');
  }
};

const getRiskReward = async (req, res) => {
  try {
    const { normalizedTrades, targetCurrency } = await buildNormalizedAnalyticsContext(req);

    res.json({
      success: true,
      filters: req.query,
      currency: targetCurrency,
      summary: calculateSummary(normalizedTrades),
      data: calculateRiskRewardDistribution(normalizedTrades),
    });
  } catch (error) {
    handleAnalyticsError(res, error, 'We hit a snag loading your risk-reward metrics.');
  }
};

const getMonthlyMatrix = async (req, res) => {
  try {
    const year = parseBoundedInt(req.query.year, 1970, 2100, 'year');
    const { normalizedTrades, targetCurrency, timezone, capital } = await buildNormalizedAnalyticsContext(req, {
      ignoreDateFilters: true,
      includeCapital: true,
    });

    const matrix = calculateMonthlyPerformanceMatrix(normalizedTrades, {
      initialBalance: capital.openingBalance,
      currentBalance: capital.currentAccountBalance,
      timezone,
      year,
      cashFlowTransactions: capital.transactions || [],
    });

    res.set('Cache-Control', 'no-store');
    res.json({
      success: true,
      currency: targetCurrency,
      timezone,
      ...matrix,
    });
  } catch (error) {
    handleAnalyticsError(res, error, 'We couldn\'t calculate your monthly performance matrix.');
  }
};

const getPerformanceCalendar = async (req, res) => {
  try {
    const year = parseBoundedInt(req.query.year, 1970, 2100, 'year');
    const month = parseBoundedInt(req.query.month, 1, 12, 'month');
    const view = req.query.view === 'year' ? 'year' : 'month';

    const { normalizedTrades, targetCurrency, timezone, capital } = await buildNormalizedAnalyticsContext(req, {
      ignoreDateFilters: true,
      includeCapital: true,
    });

    const calendar = calculatePerformanceCalendar(normalizedTrades, {
      initialBalance: capital.openingBalance,
      currentBalance: capital.currentAccountBalance,
      timezone,
      year,
      month,
      view,
      cashFlowTransactions: capital.transactions || [],
    });

    res.set('Cache-Control', 'no-store');
    res.json({
      success: true,
      currency: targetCurrency,
      timezone,
      ...calendar,
    });
  } catch (error) {
    handleAnalyticsError(res, error, 'We couldn\'t load your performance calendar.');
  }
};

const getTradeFrequency = async (req, res) => {
  try {
    const { normalizedTrades, timezone } = await buildNormalizedAnalyticsContext(req);
    const frequency = calculateTradeFrequency(normalizedTrades, { timezone });

    res.set('Cache-Control', 'no-store');
    res.json({
      success: true,
      timezone,
      ...frequency,
    });
  } catch (error) {
    handleAnalyticsError(res, error, 'We couldn\'t calculate your trade frequency metrics.');
  }
};

module.exports = {
  getDashboardAnalytics,
  getPerformanceAnalytics,
  getSummaryAnalytics,
  getEquityCurve,
  getDrawdown,
  getRiskReward,
  getMonthlyMatrix,
  getPerformanceCalendar,
  getTradeFrequency,
};
