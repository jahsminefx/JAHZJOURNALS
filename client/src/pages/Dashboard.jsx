import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import { Activity, ArrowUpDown, ShieldAlert, Target, TrendingDown, TrendingUp, Wallet } from 'lucide-react';
import api from '../utils/api';
import DashboardHeader from '../components/dashboard/DashboardHeader';
import MetricCard from '../components/dashboard/MetricCard';
import PerformanceCurveChart from '../components/dashboard/EquityCurveChart';
import SessionEdgeChart from '../components/dashboard/SessionEdgeChart';
import TradingCalendar from '../components/dashboard/TradingCalendar';
import PerformanceBreakdown from '../components/dashboard/PerformanceBreakdown';
import TopWinningPairs from '../components/dashboard/TopWinningPairs';
import TradeOutcomeChart from '../components/dashboard/TradeOutcomeChart';
import WeeklyGoalProgress from '../components/dashboard/WeeklyGoalProgress';
import RecentTrades from '../components/dashboard/RecentTrades';
import UpgradeCard from '../components/dashboard/UpgradeCard';
import DisciplineBanner from '../components/dashboard/DisciplineBanner';
import AnnouncementBanner from '../components/AnnouncementBanner';
import DashboardPromotionBanner from '../components/DashboardPromotionBanner';
import UpcomingNewsTicker from '../components/calendar/UpcomingNewsTicker';
import EdgeFinderWidget from '../components/dashboard/EdgeFinderWidget';
import DashboardSkeleton from '../components/dashboard/DashboardSkeleton';
import DashboardEmptyState from '../components/dashboard/DashboardEmptyState';
import DashboardErrorState from '../components/dashboard/DashboardErrorState';
import { formatCurrency, formatNumber, formatPercent, getDateRange } from '../utils/dashboard';
import { createCacheKey, getCachedData, setCachedData, fetchWithCache } from '../utils/apiCache';
import { useAuth } from '../context/useAuth';
import { hasDetailedAnalytics } from '../utils/planHelpers';

const getInitialRange = (searchParams) => {
  if (searchParams.get('range')) return searchParams.get('range');
  if (searchParams.get('startDate') || searchParams.get('endDate')) return 'custom';
  return 'all';
};

const getInitialDates = (range, searchParams) => {
  if (range === 'custom') {
    return {
      startDate: searchParams.get('startDate') || '',
      endDate: searchParams.get('endDate') || '',
    };
  }

  const dates = getDateRange(range);
  return {
    startDate: dates.startDate || '',
    endDate: dates.endDate || '',
  };
};

const plural = (count, singular, pluralLabel = `${singular}s`) => `${formatNumber(count, 0)} ${count === 1 ? singular : pluralLabel}`;

const Dashboard = () => {
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialRange = getInitialRange(searchParams);
  const initialDates = getInitialDates(initialRange, searchParams);
  const [accountId, setAccountId] = useState(searchParams.get('accountId') || '');
  const [dateRange, setDateRange] = useState(initialRange);
  const [startDate, setStartDate] = useState(initialDates.startDate);
  const [endDate, setEndDate] = useState(initialDates.endDate);
  
  // Initialize with cached data if available for 0ms instantaneous render
  const initialCacheKey = useMemo(() => {
    const p = {};
    if (accountId) p.accountId = accountId;
    if (startDate) p.startDate = startDate;
    if (endDate) p.endDate = endDate;
    return createCacheKey('/analytics/dashboard', p);
  }, [accountId, startDate, endDate]);

  const initialCached = getCachedData(initialCacheKey);

  const [dashboard, setDashboard] = useState(initialCached ? initialCached.data : null);
  const [accounts, setAccounts] = useState(initialCached?.data?.accounts || []);
  const [loading, setLoading] = useState(!initialCached);
  const [error, setError] = useState(null);
  const [retryCount, setRetryCount] = useState(0);
  const activeFilterKeyRef = useRef(`${accountId}|${startDate}|${endDate}`);

  useEffect(() => {
    activeFilterKeyRef.current = `${accountId}|${startDate}|${endDate}`;
  }, [accountId, startDate, endDate]);

  useEffect(() => {
    setSearchParams((prev) => {
      const nextParams = new URLSearchParams(prev);
      nextParams.delete('accountId');
      nextParams.delete('range');
      nextParams.delete('startDate');
      nextParams.delete('endDate');
      if (accountId) nextParams.set('accountId', accountId);
      if (dateRange) nextParams.set('range', dateRange);
      if (startDate) nextParams.set('startDate', startDate);
      if (endDate) nextParams.set('endDate', endDate);
      return nextParams.toString() === prev.toString() ? prev : nextParams;
    }, { replace: true });
  }, [accountId, dateRange, endDate, setSearchParams, startDate]);

  useEffect(() => {
    const controller = new AbortController();
    const fetchDashboard = async () => {
      const params = {};
      if (accountId) params.accountId = accountId;
      if (startDate) params.startDate = startDate;
      if (endDate) params.endDate = endDate;

      const cacheKey = createCacheKey('/analytics/dashboard', params);
      const cached = getCachedData(cacheKey);

      // If we have cached data, immediately display it without showing a skeleton
      if (cached) {
        setDashboard(cached.data);
        setAccounts(cached.data.accounts || []);
        setLoading(false);
      } else {
        // Only show skeleton on first cold load when no cache exists
        setLoading(true);
      }
      setError(null);

      try {
        const { data } = await api.get('/analytics/dashboard', {
          params: { ...params, _refresh: retryCount },
          signal: controller.signal,
          headers: {
            'Cache-Control': 'no-cache',
          },
        });

        setCachedData(cacheKey, data, { staleTime: 60000 });
        setDashboard(data);
        setAccounts(data.accounts || []);
      } catch (requestError) {
        if (requestError.code === 'ERR_CANCELED' || requestError.name === 'CanceledError') return;
        if (!cached) {
          setError(requestError.response?.data?.message || 'We couldn\'t load your dashboard right now.');
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    };

    fetchDashboard();
    return () => controller.abort();
  }, [accountId, endDate, retryCount, startDate]);

  useEffect(() => {
    // Force refresh when trades, accounts, or journal data actually change
    const handleDataMutation = () => setRetryCount((count) => count + 1);

    // Subtle, non-destructive background revalidation when window regains focus (only if stale)
    const handleWindowFocus = () => {
      const params = {};
      if (accountId) params.accountId = accountId;
      if (startDate) params.startDate = startDate;
      if (endDate) params.endDate = endDate;

      const cacheKey = createCacheKey('/analytics/dashboard', params);
      const cached = getCachedData(cacheKey);

      // Only revalidate if cached data is stale (>60s old) and do it silently in the background
      const requestFilterKey = `${accountId}|${startDate}|${endDate}`;
      if (!cached || cached.isStale) {
        fetchWithCache('/analytics/dashboard', { params }, {
          staleTime: 60000,
          onBackgroundUpdate: (fresh) => {
            if (activeFilterKeyRef.current !== requestFilterKey) return;
            setDashboard(fresh);
            setAccounts(fresh.accounts || []);
          },
        }).catch(() => {});
      }
    };

    const handleStorage = (e) => {
      if (e.key === 'jahzjournal:data-version') handleDataMutation();
    };

    window.addEventListener('jahzjournal:data-changed', handleDataMutation);
    window.addEventListener('storage', handleStorage);
    window.addEventListener('focus', handleWindowFocus);

    return () => {
      window.removeEventListener('jahzjournal:data-changed', handleDataMutation);
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('focus', handleWindowFocus);
    };
  }, [accountId, endDate, startDate]);

  const currency = dashboard?.currency || 'USD';
  const summary = useMemo(() => dashboard?.summary || {}, [dashboard]);
  const outcomes = useMemo(() => dashboard?.tradeOutcomes || {}, [dashboard]);
  const cashFlow = useMemo(() => dashboard?.cashFlowSummary || null, [dashboard]);
  const selectedSingleAccount = useMemo(() => {
    if (!accountId) return null;
    return accounts.find((acc) => acc.id === accountId) || null;
  }, [accountId, accounts]);

  const metricCards = useMemo(() => {
    const totalTrades = Number(summary.totalTrades || 0);
    const closedTrades = Number(summary.closedTrades || 0);
    const openTrades = Math.max(totalTrades - closedTrades, 0);
    const netProfitLoss = Number(summary.netProfitLoss || 0);
    const hasValidReturn = summary.returnPercentage !== null && summary.returnPercentage !== undefined && summary.returnMethod !== 'UNAVAILABLE';
    const returnPercentage = hasValidReturn ? Number(summary.returnPercentage || 0) : null;
    const wins = Number(outcomes.wins || 0);
    const losses = Number(outcomes.losses || 0);
    const breakevens = Number(outcomes.breakevens || 0);
    const drawdownPercentage = Number(summary.maximumDrawdownPercentage || 0);
    const startingBalance = Number(cashFlow?.openingBalance ?? dashboard?.startingBalance ?? 0);
    const curveBalance = dashboard?.performanceCurve?.summary?.currentBalance;
    const currentBalance = cashFlow?.currentBalance !== undefined && cashFlow?.currentBalance !== null
      ? Number(cashFlow.currentBalance)
      : (Number.isFinite(Number(curveBalance)) && Number(curveBalance) !== 0
        ? Number(curveBalance)
        : startingBalance + netProfitLoss);
    const noClosedTradeText = 'Log your first closed trade to unlock analytics.';
    const netTone = netProfitLoss > 0 ? 'positive' : netProfitLoss < 0 ? 'negative' : 'neutral';
    const netStatus = netProfitLoss > 0 ? 'In profit' : netProfitLoss < 0 ? 'In loss' : 'Breakeven';
    const winRateText = closedTrades
      ? `${plural(wins, 'win')} | ${plural(losses, 'loss', 'losses')} | ${formatNumber(breakevens, 0)} BE`
      : noClosedTradeText;
    const balanceDiff = cashFlow?.netAccountChange !== undefined && cashFlow?.netAccountChange !== null
      ? Number(cashFlow.netAccountChange)
      : (currentBalance - startingBalance);
    const balanceTone = !startingBalance || Math.abs(balanceDiff) < 0.005
      ? 'blue'
      : balanceDiff > 0 ? 'positive' : 'negative';
    const balanceChangeText = startingBalance && Math.abs(balanceDiff) >= 0.005
      ? ` (${formatCurrency(balanceDiff, currency, { signDisplay: 'always' })})`
      : '';
    const returnSupportText = !closedTrades
      ? noClosedTradeText
      : !hasValidReturn
      ? `Capital-adjusted return unavailable · ${plural(closedTrades, 'closed trade')}`
      : `${returnPercentage > 0 ? '+' : ''}${formatPercent(returnPercentage)} ${summary.returnMethod === 'TWR' ? 'TWR ' : ''}return · ${plural(closedTrades, 'closed trade')}`;

    return [
      {
        label: 'Current Balance',
        value: formatCurrency(currentBalance, currency),
        accent: balanceTone,
        valueTone: balanceTone,
        status: accounts.length > 1 && !accountId ? 'All accounts' : null,
        statusTone: 'blue',
        supportingText: startingBalance
          ? `Opened at ${formatCurrency(startingBalance, currency)}${balanceChangeText}`
          : 'Add a starting balance to track growth.',
        supportingTone: balanceTone === 'blue' ? null : balanceTone,
        icon: Wallet,
      },
      {
        label: 'Win Rate',
        value: closedTrades ? formatPercent(summary.winRate || 0) : '--',
        accent: 'blue',
        valueTone: closedTrades ? 'blue' : 'muted',
        status: !closedTrades ? 'No data' : closedTrades < 3 ? 'Low sample' : null,
        statusTone: 'neutral',
        supportingText: winRateText,
        icon: Target,
      },
      {
        label: 'Total Trades',
        value: formatNumber(totalTrades, 0),
        accent: 'purple',
        valueTone: 'purple',
        supportingText: totalTrades
          ? `${formatNumber(closedTrades, 0)} closed | ${formatNumber(openTrades, 0)} open`
          : 'Log your first trade to start tracking.',
        icon: Activity,
      },
      {
        label: netProfitLoss < 0 ? 'Trading Loss' : 'Trading P&L',
        value: closedTrades
          ? formatCurrency(netProfitLoss, currency, { signDisplay: netProfitLoss === 0 ? 'auto' : 'always' })
          : '--',
        accent: netTone,
        valueTone: closedTrades ? netTone : 'muted',
        status: closedTrades ? netStatus : null,
        statusTone: netTone,
        supportingText: returnSupportText,
        supportingTone: closedTrades && netTone !== 'neutral' ? netTone : null,
        icon: netProfitLoss < 0 ? TrendingDown : TrendingUp,
      },
      {
        label: 'Maximum Drawdown',
        value: formatPercent(drawdownPercentage || 0),
        accent: netTone,
        valueTone: netTone,
        status: closedTrades && netTone !== 'neutral' ? (netTone === 'positive' ? 'In profit' : 'In loss') : null,
        statusTone: netTone,
        supportingText: 'Largest trading peak-to-trough decline',
        icon: ShieldAlert,
      },
    ];
  }, [accountId, accounts.length, cashFlow, currency, dashboard, outcomes, summary]);

  const handleDateRangeChange = (nextRange) => {
    setDateRange(nextRange);
    if (nextRange === 'custom') return;

    const dates = getDateRange(nextRange);
    setStartDate(dates.startDate || '');
    setEndDate(dates.endDate || '');
  };

  const handleCustomDateChange = (field, value) => {
    setDateRange('custom');
    if (field === 'startDate') setStartDate(value);
    if (field === 'endDate') setEndDate(value);
  };

  return (
    <div className="space-y-4 pb-6">
      <DashboardHeader
        accounts={accounts}
        accountId={accountId}
        dateRange={dateRange}
        startDate={startDate}
        endDate={endDate}
        onAccountChange={setAccountId}
        onDateRangeChange={handleDateRangeChange}
        onCustomDateChange={handleCustomDateChange}
        fxMetadata={dashboard?.fxMetadata}
        isMultiAccountNormalized={dashboard?.isMultiAccountNormalized}
        summary={summary}
      />

      <AnnouncementBanner />
      <UpcomingNewsTicker />
      <DashboardPromotionBanner />

      {/* Daily Review Prompt Banner */}
      <div className="bg-gradient-to-r from-surface via-indigo-500/10 to-surface dark:from-slate-900 dark:via-indigo-950/70 dark:to-slate-900 border border-indigo-500/30 dark:border-indigo-800/60 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-sm dark:shadow-xl">
        <div className="flex items-center space-x-3">
          <div className="w-10 h-10 rounded-xl bg-indigo-500/15 dark:bg-indigo-600/30 border border-indigo-500/30 dark:border-indigo-500/40 flex items-center justify-center text-xl shrink-0">
            📝
          </div>
          <div>
            <h4 className="text-sm font-extrabold text-foreground">Complete Today's Daily Review</h4>
            <p className="text-xs text-muted">
              Reflect on your trade execution, review metrics, and receive JAHZ AI performance coaching.
            </p>
          </div>
        </div>
        <Link
          to="/daily-review"
          className="px-4 py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold rounded-xl shadow-lg transition text-center whitespace-nowrap shrink-0"
        >
          Review Today's Trades →
        </Link>
      </div>

      {loading && <DashboardSkeleton />}

      {!loading && error && (
        <DashboardErrorState message={error} onRetry={() => setRetryCount((count) => count + 1)} />
      )}

      {!loading && !error && dashboard && (
        <>
          <section className="grid min-w-0 gap-3 sm:gap-4 grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            {metricCards.map((card) => <MetricCard key={card.label} {...card} />)}
          </section>

          {cashFlow && (cashFlow.hasCashFlowTransactions || accountId) && (
            <section className="rounded-2xl border border-border bg-surface p-4 shadow-xs">
              <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs">
                  <div className="flex items-center gap-2 font-bold text-foreground">
                    <ArrowUpDown size={15} className="text-emerald-500" />
                    <span>Cash Flow &amp; Net Account Change</span>
                  </div>
                  <span className="text-muted">
                    Trading P&amp;L:{' '}
                    <strong className={`font-mono ${Number(cashFlow.allTimeTradingPnl || 0) >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                      {formatCurrency(cashFlow.allTimeTradingPnl || 0, currency, { signDisplay: Number(cashFlow.allTimeTradingPnl || 0) === 0 ? 'auto' : 'always' })}
                    </strong>
                  </span>
                  <span className="text-muted">
                    Net Cash Flow:{' '}
                    <strong className={`font-mono ${Number(cashFlow.netCashFlow || 0) >= 0 ? 'text-sky-600 dark:text-sky-300' : 'text-amber-600 dark:text-amber-300'}`}>
                      {formatCurrency(cashFlow.netCashFlow || 0, currency, { signDisplay: Number(cashFlow.netCashFlow || 0) === 0 ? 'auto' : 'always' })}
                    </strong>
                  </span>
                  <span className="text-muted">
                    Net Account Change:{' '}
                    <strong className={`font-mono ${Number(cashFlow.netAccountChange || 0) >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                      {formatCurrency(cashFlow.netAccountChange || 0, currency, { signDisplay: Number(cashFlow.netAccountChange || 0) === 0 ? 'auto' : 'always' })}
                    </strong>
                  </span>
                  {(cashFlow.deposits > 0 || cashFlow.withdrawals > 0 || cashFlow.payouts > 0 || cashFlow.fees > 0 || cashFlow.adjustments !== 0) && (
                    <span className="text-[11px] text-muted">
                      (Deposits {formatCurrency(cashFlow.deposits, currency)} · Withdrawals {formatCurrency(cashFlow.withdrawals, currency)} · Payouts {formatCurrency(cashFlow.payouts, currency)} · Fees {formatCurrency(cashFlow.fees, currency)} · Adj {formatCurrency(cashFlow.adjustments, currency, { signDisplay: cashFlow.adjustments === 0 ? 'auto' : 'always' })})
                    </span>
                  )}
                </div>
                {selectedSingleAccount && (
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <Link
                      to={`/accounts/${selectedSingleAccount.id}#account-transactions`}
                      className="rounded-lg border border-border px-3 py-1.5 text-xs font-semibold text-foreground hover:bg-surface-muted transition"
                    >
                      View ledger
                    </Link>
                  </div>
                )}
              </div>
            </section>
          )}

          {accounts.length === 0 ? (
            <DashboardEmptyState type="accounts" />
          ) : Number(summary.totalTrades || 0) === 0 ? (
            <DashboardEmptyState type="trades" />
          ) : null}

          <section className="grid gap-4 xl:grid-cols-12">
            <PerformanceCurveChart
              className="xl:col-span-6"
              data={dashboard.performanceCurve || {}}
              currency={currency}
              activeRange={dateRange}
              onRangeChange={handleDateRangeChange}
              hasAccountSelection={accounts.length > 0 && (dashboard.selectedAccountIds || []).length > 0}
            />
            <RecentTrades className="xl:col-span-3" trades={dashboard.recentTrades || []} currency={currency} />
            <TradingCalendar className="xl:col-span-3" data={dashboard.calendar || []} currency={currency} />
            <PerformanceBreakdown className="xl:col-span-9" data={dashboard.performanceBreakdown || {}} currency={currency} />
            <SessionEdgeChart
              className="xl:col-span-3 xl:row-span-2"
              data={!hasDetailedAnalytics(user) || dashboard.sessionAnalyticsLocked ? [] : (dashboard.sessionPerformance || [])}
              currency={currency}
              locked={!hasDetailedAnalytics(user) || Boolean(dashboard.sessionAnalyticsLocked)}
            />
            <TopWinningPairs
              className="xl:col-span-3"
              pairs={dashboard.pairPerformance || dashboard.topPairs || []}
              topPairs={dashboard.topPairs || []}
              worstPairs={dashboard.worstPairs || []}
              currency={currency}
              accountId={accountId}
            />
            <TradeOutcomeChart className="xl:col-span-3" outcomes={dashboard.tradeOutcomes || {}} />
            <WeeklyGoalProgress className="xl:col-span-3" goals={dashboard.weeklyGoals || []} currency={currency} accountId={accountId} />
            <div className="md:hidden">
              <UpgradeCard />
            </div>
          </section>
          
          <EdgeFinderWidget />

          <DisciplineBanner />
        </>
      )}
    </div>
  );
};

export default Dashboard;
