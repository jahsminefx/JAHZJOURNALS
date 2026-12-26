const test = require('node:test');
const assert = require('node:assert/strict');
const {
  calculateSummary,
  calculateEquityCurve,
  calculateDrawdown,
  groupTrades,
} = require('../src/services/analyticsService');

const makeTrade = (overrides) => ({
  id: overrides.id,
  result: overrides.result,
  status: overrides.status,
  profitLossAmount: overrides.profitLossAmount,
  riskRewardRatio: overrides.riskRewardRatio,
  pair: overrides.pair || 'EURUSD',
  session: overrides.session || 'LONDON',
  entryTimeframe: overrides.entryTimeframe || '15M',
  entryTime: new Date(overrides.entryTime),
  exitTime: overrides.exitTime ? new Date(overrides.exitTime) : null,
  createdAt: new Date(overrides.entryTime),
  emotionLogs: overrides.emotionLogs || [],
  ruleViolations: overrides.ruleViolations || [],
});

test('calculateSummary uses closed trades with breakevens in win-rate denominator', () => {
  const summary = calculateSummary([
    makeTrade({ id: '1', result: 'WIN', profitLossAmount: 120, riskRewardRatio: 2, entryTime: '2026-01-01T10:00:00Z' }),
    makeTrade({ id: '2', result: 'LOSS', profitLossAmount: -60, riskRewardRatio: 1, entryTime: '2026-01-02T10:00:00Z' }),
    makeTrade({ id: '3', result: 'BREAKEVEN', profitLossAmount: 0, riskRewardRatio: 0, entryTime: '2026-01-03T10:00:00Z' }),
    makeTrade({ id: '4', result: 'OPEN', profitLossAmount: 0, riskRewardRatio: 0, entryTime: '2026-01-04T10:00:00Z' }),
  ]);

  assert.equal(summary.totalTrades, 4);
  assert.equal(summary.closedTrades, 3);
  assert.equal(summary.winRate, 33.3);
  assert.equal(summary.profitFactor, 2);
  assert.equal(summary.expectancy, 20);
});

test('calculateSummary treats explicitly closed trades with stale open result as closed', () => {
  const summary = calculateSummary([
    makeTrade({
      id: 'closed-open',
      status: 'CLOSED',
      result: 'OPEN',
      profitLossAmount: -40,
      riskRewardRatio: 1,
      entryTime: '2026-01-05T10:00:00Z',
    }),
  ]);

  assert.equal(summary.totalTrades, 1);
  assert.equal(summary.closedTrades, 1);
  assert.equal(summary.losingTrades, 1);
  assert.equal(summary.netRealisedProfitLoss, -40);
});

test('equity curve and drawdown are chronological and finite', () => {
  const trades = [
    makeTrade({ id: '2', result: 'LOSS', profitLossAmount: -100, entryTime: '2026-01-02T10:00:00Z' }),
    makeTrade({ id: '1', result: 'WIN', profitLossAmount: 200, entryTime: '2026-01-01T10:00:00Z' }),
  ];

  const equityCurve = calculateEquityCurve(trades, 1000);
  const drawdown = calculateDrawdown(equityCurve, 1000);

  assert.equal(equityCurve[0].tradeId, '1');
  assert.equal(equityCurve[1].equity, 1100);
  assert.equal(drawdown.maximumDrawdown, 100);
  assert.equal(drawdown.data[1].drawdownPercentage, 8.33);
});

test('emotion grouping separates associated trade count from log count', () => {
  const grouped = groupTrades([
    makeTrade({
      id: '1',
      result: 'WIN',
      profitLossAmount: 100,
      entryTime: '2026-01-01T10:00:00Z',
      emotionLogs: [{ emotion: 'CALM' }, { emotion: 'CALM' }],
    }),
  ], 'emotion');

  assert.equal(grouped[0].associatedTradeCount, 1);
  assert.equal(grouped[0].emotionLogCount, 2);
});

test('calculateSummary and calculateRiskRewardDistribution exclude null R:R while preserving explicit 0', () => {
  const { calculateRiskRewardDistribution } = require('../src/services/analyticsService');
  const trades = [
    makeTrade({ id: 'rr-2', result: 'WIN', profitLossAmount: 200, riskRewardRatio: 2.0, entryTime: '2026-01-01T10:00:00Z' }),
    makeTrade({ id: 'rr-null', result: 'BREAKEVEN', profitLossAmount: 0, riskRewardRatio: null, entryTime: '2026-01-02T10:00:00Z' }),
    makeTrade({ id: 'rr-zero', result: 'BREAKEVEN', profitLossAmount: 0, riskRewardRatio: 0, entryTime: '2026-01-03T10:00:00Z' }),
  ];

  // null trade must NOT dilute average or count in < 1R; explicit 0 DOES participate
  const summary = calculateSummary(trades);
  assert.equal(summary.averageRiskRewardRatio, 1.0);

  const dist = calculateRiskRewardDistribution(trades);
  const lt1Bucket = dist.find((b) => b.key === 'lt_1');
  const twoToThreeBucket = dist.find((b) => b.key === '2_to_3');
  assert.equal(lt1Bucket.count, 1, 'Only explicit 0 R:R trade should fall into < 1R, not null R:R');
  assert.equal(twoToThreeBucket.count, 1);
});

test('calculateMonthlyPerformanceMatrix computes Accum. Sessions Gains % and Overall Gain % across Initial and Current balances', () => {
  const { calculateMonthlyPerformanceMatrix } = require('../src/services/analyticsService');
  const trades = [
    // Jan 2026: Day 1 +$500 on $10,000 (+5% init, +5% running), Day 2 +$525 on $10,500 (+5.25% init, +5% running)
    makeTrade({ id: 'm1', result: 'WIN', status: 'CLOSED', profitLossAmount: 500, entryTime: '2026-01-05T10:00:00Z' }),
    makeTrade({ id: 'm2', result: 'WIN', status: 'CLOSED', profitLossAmount: 525, entryTime: '2026-01-06T10:00:00Z' }),
    // Feb 2026: -$110.25 on $11,025 (-1.10% init, -1.00% running)
    makeTrade({ id: 'm3', result: 'LOSS', status: 'CLOSED', profitLossAmount: -110.25, entryTime: '2026-02-10T10:00:00Z' }),
    // OPEN trade must be excluded
    makeTrade({ id: 'm-open', result: 'OPEN', status: 'ACTIVE', profitLossAmount: 999, entryTime: '2026-02-11T10:00:00Z' }),
  ];

  const matrix = calculateMonthlyPerformanceMatrix(trades, { initialBalance: 10000, currentBalance: 10914.75, timezone: 'UTC' });
  assert.equal(matrix.rows.length, 1);
  const jan = matrix.rows[0].months[0];
  const feb = matrix.rows[0].months[1];
  assert.equal(jan.pnl, 1025);
  assert.equal(jan.accumInitialPct, 10.25);
  assert.equal(jan.accumCurrentPct, 10);
  assert.equal(jan.overallInitialPct, 10.25);
  assert.equal(jan.overallCurrentPct, 10.25);

  assert.equal(feb.pnl, -110.25);
  assert.equal(feb.overallCurrentPct, -1);

  assert.equal(matrix.rows[0].ytd.pnl, 914.75);
  assert.equal(matrix.rows[0].ytd.overallInitialPct, 9.15);
  assert.equal(matrix.rows[0].ytd.overallCurrentPct, 9.15);
  assert.equal(matrix.totals.tradeCount, 3);
});

test('calculatePerformanceCalendar includes out-of-month trading days, R-multiple, and Year view months', () => {
  const { calculatePerformanceCalendar } = require('../src/services/analyticsService');
  const trades = [
    // Feb 23, 2026 falls in the Mon–Sun leading cells of March 2026 calendar
    { ...makeTrade({ id: 'c1', result: 'WIN', status: 'CLOSED', profitLossAmount: 234.78, entryTime: '2026-02-23T10:00:00Z' }), riskAmount: 100 },
    // March 3, 2026 (2 trades)
    { ...makeTrade({ id: 'c2', result: 'WIN', status: 'CLOSED', profitLossAmount: 200, entryTime: '2026-03-03T10:00:00Z' }), riskAmount: 100 },
    { ...makeTrade({ id: 'c3', result: 'WIN', status: 'CLOSED', profitLossAmount: 140.12, entryTime: '2026-03-03T14:00:00Z' }), riskAmount: 70.06 },
  ];

  const cal = calculatePerformanceCalendar(trades, { initialBalance: 10000, currentBalance: 10574.90, timezone: 'UTC', year: 2026, month: 3, view: 'month' });
  assert.equal(cal.gridDays.length, 42);
  const feb23 = cal.gridDays.find((d) => d.date === '2026-02-23');
  assert.ok(feb23);
  assert.equal(feb23.inMonth, false);
  assert.equal(feb23.pnl, 234.78);
  assert.equal(feb23.rMultiple, 2.35);

  const mar3 = cal.gridDays.find((d) => d.date === '2026-03-03');
  assert.ok(mar3);
  assert.equal(mar3.inMonth, true);
  assert.equal(mar3.tradeCount, 2);
  assert.equal(mar3.pnl, 340.12);
  assert.equal(mar3.rMultiple, 4);
  assert.equal(mar3.trades.length, 2);

  assert.equal(cal.monthSummary.tradeCount, 2);
  assert.equal(cal.yearMonths.length, 12);
  assert.equal(cal.yearMonths[2].pnl, 340.12);
});

test('calculateTradeFrequency and calculateStreaksAndExtremes compute accurate averages and streaks', () => {
  const { calculateTradeFrequency, calculateStreaksAndExtremes } = require('../src/services/analyticsService');
  const trades = [
    makeTrade({ id: 'f1', result: 'WIN', status: 'CLOSED', profitLossAmount: 100, entryTime: '2026-03-02T10:00:00Z' }), // Mon
    makeTrade({ id: 'f2', result: 'WIN', status: 'CLOSED', profitLossAmount: 150, entryTime: '2026-03-02T12:00:00Z' }), // Mon
    makeTrade({ id: 'f3', result: 'LOSS', status: 'CLOSED', profitLossAmount: -80, entryTime: '2026-03-03T10:00:00Z' }), // Tue
    makeTrade({ id: 'f4', result: 'LOSS', status: 'CLOSED', profitLossAmount: -40, entryTime: '2026-03-09T10:00:00Z' }), // Next Mon
    makeTrade({ id: 'f5', result: 'LOSS', status: 'CLOSED', profitLossAmount: -20, entryTime: '2026-03-10T10:00:00Z' }), // Next Tue
  ];

  const freq = calculateTradeFrequency(trades, { timezone: 'UTC' });
  assert.equal(freq.totals.totalTrades, 5);
  assert.equal(freq.totals.activeDays, 4);
  assert.equal(freq.totals.activeWeeks, 2);
  assert.equal(freq.totals.activeMonths, 1);
  assert.equal(freq.daily.average, 1.25);
  assert.equal(freq.weekly.average, 2.5);
  assert.equal(freq.monthly.average, 5);

  const extremes = calculateStreaksAndExtremes(trades, 'UTC');
  assert.equal(extremes.longestWinStreak, 2);
  assert.equal(extremes.longestLossStreak, 3);
  assert.equal(extremes.bestDay.date, '2026-03-02');
  assert.equal(extremes.bestDay.pnl, 250);
  assert.equal(extremes.worstDay.date, '2026-03-03');
  assert.equal(extremes.worstDay.pnl, -80);
});

test('cash-flow adjusted TWR and Total Funded handle mid-history deposits cleanly', () => {
  const { calculateMonthlyPerformanceMatrix, calculatePerformanceCalendar } = require('../src/services/analyticsService');
  const trades = [
    makeTrade({ id: 'twr1', result: 'WIN', status: 'CLOSED', profitLossAmount: 2, entryTime: '2026-11-05T10:00:00Z' }),
    makeTrade({ id: 'twr2', result: 'WIN', status: 'CLOSED', profitLossAmount: 10, entryTime: '2026-12-05T10:00:00Z' }),
  ];
  const cashFlows = [
    { type: 'DEPOSIT', direction: 'INFLOW', amount: 88, signedAmount: 88, occurredAt: '2026-12-01T00:00:00Z' },
  ];

  const eq = calculateEquityCurve(trades, 10, { cashFlowTransactions: cashFlows });
  assert.equal(eq[0].returnPercent, 20);
  assert.equal(eq[1].returnPercent, 32); // (1 + 20%) * (1 + 10%) - 1
  assert.equal(eq[1].totalFundedReturnPercent, 12.24); // 12 / 98
  assert.equal(eq[1].accountBalance, 110);
  assert.equal(eq.metrics.totalDeposits, 98);
  assert.equal(eq.metrics.currentAccountBalance, 110);
  assert.equal(eq.metrics.hasCashFlowEvents, true);

  const matrix = calculateMonthlyPerformanceMatrix(trades, {
    initialBalance: 10,
    currentBalance: 110,
    timezone: 'UTC',
    cashFlowTransactions: cashFlows,
  });
  assert.equal(matrix.totalFunded, 98);
  assert.equal(matrix.hasCashFlowEvents, true);
  assert.equal(matrix.totals.overallInitialPct, 12.24);
  assert.equal(matrix.totals.overallCurrentPct, 32);

  const cal = calculatePerformanceCalendar(trades, {
    initialBalance: 10,
    currentBalance: 110,
    timezone: 'UTC',
    year: 2026,
    month: 12,
    cashFlowTransactions: cashFlows,
  });
  assert.equal(cal.totalFunded, 98);
  const dec5 = cal.gridDays.find((d) => d.date === '2026-12-05');
  assert.equal(dec5.startOfDayBalance, 100);
  assert.equal(dec5.runningGainPercent, 10);
});

test('exact user scenario ($3.30 opening + $99.42 deposit - $48.33 withdrawal + $0.16 adj + $45.45 P/L) avoids 1377% inflation and fake withdrawal drawdown', () => {
  const { calculateMonthlyPerformanceMatrix } = require('../src/services/analyticsService');
  const trades = [
    makeTrade({ id: 'u1', result: 'WIN', status: 'CLOSED', profitLossAmount: 20.00, entryTime: '2026-11-20T10:00:00Z' }),
    makeTrade({ id: 'u2', result: 'WIN', status: 'CLOSED', profitLossAmount: 25.45, entryTime: '2026-12-10T10:00:00Z' }),
  ];
  const cashFlows = [
    { type: 'DEPOSIT', direction: 'INFLOW', amount: 99.42, signedAmount: 99.42, occurredAt: '2026-11-01T00:00:00Z' },
    { type: 'WITHDRAWAL', direction: 'OUTFLOW', amount: 48.33, signedAmount: -48.33, occurredAt: '2026-12-05T00:00:00Z' },
    { type: 'ADJUSTMENT', direction: 'INFLOW', amount: 0.16, signedAmount: 0.16, occurredAt: '2026-12-06T00:00:00Z' },
  ];

  const eq = calculateEquityCurve(trades, 3.30, { cashFlowTransactions: cashFlows });
  assert.equal(eq.metrics.totalDeposits, 102.72);
  assert.equal(eq.metrics.currentAccountBalance, 100);
  assert.equal(eq[1].accountBalance, 100);
  assert.equal(eq[1].totalFundedReturnPercent, 44.25); // 45.45 / 102.72, NOT 1377.27%
  // Trade 1: +20 on 102.72 (+19.47%); withdrawal reduces bal to 74.39 (+0.16 adj -> 74.55); Trade 2: +25.45 on 74.55 (+34.14%)
  // Compounded TWR: 1.194704 * 1.341382 - 1 = ~60.26%
  assert.ok(eq[1].returnPercent > 59 && eq[1].returnPercent < 62, `Expected TWR around 60.26%, got ${eq[1].returnPercent}`);

  const dd = calculateDrawdown(eq, 3.30);
  assert.equal(dd.maximumDrawdown, 0, 'Withdrawal of $48.33 must never create a fake trading drawdown');
  assert.equal(dd.data[1].drawdownPercentage, 0);

  const matrix = calculateMonthlyPerformanceMatrix(trades, {
    initialBalance: 3.30,
    currentBalance: 100,
    timezone: 'UTC',
    cashFlowTransactions: cashFlows,
  });
  assert.equal(matrix.totalFunded, 102.72);
  assert.equal(matrix.totals.overallInitialPct, 44.25);
});

test('buildDailyBuckets safely guards zero or negative balance without Infinity', () => {
  const { calculateMonthlyPerformanceMatrix } = require('../src/services/analyticsService');
  const trades = [
    makeTrade({ id: 'z1', result: 'LOSS', status: 'CLOSED', profitLossAmount: -100, entryTime: '2026-01-02T10:00:00Z' }),
    makeTrade({ id: 'z2', result: 'WIN', status: 'CLOSED', profitLossAmount: 50, entryTime: '2026-01-03T10:00:00Z' }),
  ];
  const matrix = calculateMonthlyPerformanceMatrix(trades, { initialBalance: 50, currentBalance: 0, timezone: 'UTC' });
  const jan = matrix.rows[0].months[0];
  assert.ok(Number.isFinite(jan.overallCurrentPct), 'TWR must remain finite after account wipeout');
  assert.equal(jan.overallCurrentPct, -100);
});
