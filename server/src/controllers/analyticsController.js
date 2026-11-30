const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();
const {
  SUPPORTED_GROUPS,
  buildTradeWhere,
  calculateSummary,
  calculateEquityCurve,
  calculateDrawdown,
  calculateRiskRewardDistribution,
  groupTrades,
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
    select: { id: true, startingBalance: true },
  });

  if (!account) {
    const error = new Error('We couldn\'t find your trading account');
    error.statusCode = 404;
    throw error;
  }

  return account;
};

const fetchAnalyticsTrades = async (req) => {
  const account = await validateAccountFilter(req.query.accountId, req.user.id);
  const where = buildTradeWhere(req.query, req.user.id);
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

const handleAnalyticsError = (res, error, fallbackMessage) => {
  console.error(error);
  res.status(error.statusCode || 500).json({ message: error.statusCode ? error.message : fallbackMessage });
};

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

    const timezone = req.query.timezone || await getUserTimezone(req.user.id);
    const { trades } = await fetchAnalyticsTrades(req);

    res.json({
      success: true,
      filters: req.query,
      groupBy,
      summary: calculateSummary(trades),
      data: groupTrades(trades, groupBy, timezone),
    });
  } catch (error) {
    handleAnalyticsError(res, error, 'We couldn\'t assemble your performance analytics.');
  }
};

const getSummaryAnalytics = async (req, res) => {
  try {
    const { trades } = await fetchAnalyticsTrades(req);
    const summary = calculateSummary(trades);
    const aPlusTrades = trades.filter((trade) => trade.isAPlusSetup === true);
    const newsTrades = trades.filter((trade) => trade.newsRelated === true);

    res.json({
      success: true,
      filters: req.query,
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
    const { trades, account } = await fetchAnalyticsTrades(req);
    const userId = req.user.id;
    const accountId = req.query.accountId;

    let selectedAccounts = [];
    if (accountId && account) {
      const fullAccount = await prisma.tradingAccount.findFirst({
        where: { id: accountId, userId },
        select: { id: true, name: true, startingBalance: true, currentBalance: true, currency: true },
      });
      selectedAccounts = fullAccount ? [fullAccount] : [account];
    } else {
      selectedAccounts = await prisma.tradingAccount.findMany({
        where: { userId },
        select: { id: true, name: true, startingBalance: true, currentBalance: true, currency: true },
      });
    }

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
            },
          })
        : Promise.resolve([]),
    ]);

    const isMultiAccount = !accountId && selectedAccounts.length > 1;
    const targetCurrency = isMultiAccount ? 'USD' : (selectedAccounts[0]?.currency || 'USD');

    const normalizedAccounts = [];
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
        if (accCurrency !== targetCurrency) {
          if (t.fxRateToReporting && targetCurrency === 'USD') {
            convertedPnl *= Number(t.fxRateToReporting);
          } else {
            const rate = await getRate(accCurrency);
            convertedPnl *= rate;
          }
        }
        result.push({
          ...t,
          profitLossAmount: roundMoney(convertedPnl),
        });
      }
      return result;
    };

    const normalizedTrades = await normalizeTradeList(trades);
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

    // Resolve per-account opening baseline independently so mixed legacy + ledger accounts
    // preserve every selected account's opening balance.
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
    const equityCurvePoints = calculateEquityCurve(normalizedTrades, normalizedAccounts);
    const summary = calculateSummary(normalizedTrades);
    const tradingPnl = summary.netRealisedProfitLoss || 0;
    const allTimeRealisedTradingPnl = roundMoney(
      calculateSummary(normalizedAllClosedTrades).netRealisedProfitLoss || 0
    );
    const currentAccountBalance = selectedAccounts.length > 0
      ? roundMoney(combinedOpeningBalance + allTimeRealisedTradingPnl + allCashFlow.netCashFlow)
      : 0;
    const hasCashFlowTransactions = normalizedTx.length > 0;

    res.json({
      success: true,
      filters: req.query,
      currency: targetCurrency,
      summary,
      metrics: {
        openingBalance: combinedOpeningBalance,
        deposits: periodCashFlow.deposits,
        withdrawals: periodCashFlow.withdrawals,
        payouts: periodCashFlow.payouts,
        fees: periodCashFlow.fees,
        adjustments: periodCashFlow.adjustments,
        netCashFlow: periodCashFlow.netCashFlow,
        totalDeposits: roundMoney(combinedOpeningBalance + periodCashFlow.deposits),
        totalWithdrawals: roundMoney(periodCashFlow.withdrawals + periodCashFlow.payouts + periodCashFlow.fees),
        tradingPnl,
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
    const { trades, account } = await fetchAnalyticsTrades(req);
    const startingBalance = account ? Number(account.startingBalance || 0) : null;
    const equityCurve = calculateEquityCurve(trades, startingBalance);
    const drawdown = calculateDrawdown(equityCurve, startingBalance);

    res.json({
      success: true,
      filters: req.query,
      maximumDrawdown: drawdown.maximumDrawdown,
      data: drawdown.data,
    });
  } catch (error) {
    handleAnalyticsError(res, error, 'We hit a snag loading your drawdown analytics.');
  }
};

const getRiskReward = async (req, res) => {
  try {
    const { trades } = await fetchAnalyticsTrades(req);

    res.json({
      success: true,
      filters: req.query,
      summary: calculateSummary(trades),
      data: calculateRiskRewardDistribution(trades),
    });
  } catch (error) {
    handleAnalyticsError(res, error, 'We hit a snag loading your risk-reward metrics.');
  }
};

module.exports = {
  getDashboardAnalytics,
  getPerformanceAnalytics,
  getSummaryAnalytics,
  getEquityCurve,
  getDrawdown,
  getRiskReward,
};
