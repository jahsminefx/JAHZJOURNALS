import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import { Filter, FilterX, Download, Zap, ShieldAlert, Activity, Lock, Sparkles } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../utils/api';
import SEO from '../components/SEO';
import Breadcrumbs from '../components/Breadcrumbs';
import { useAuth } from '../context/useAuth';
import { generatePerformancePdfReport } from '../utils/pdfReportService';
import { hasFeature, hasDetailedAnalytics, hasAdvancedAnalytics } from '../utils/planHelpers';
import { createCacheKey, getCachedData, setCachedData } from '../utils/apiCache';
import { formatCurrency } from '../utils/dashboard';

import AnalyticsFilters from '../components/analytics/AnalyticsFilters';
import AnalyticsKpiStrip from '../components/analytics/AnalyticsKpiStrip';
import MonthlyPerformanceMatrix from '../components/analytics/MonthlyPerformanceMatrix';
import PerformanceCalendar from '../components/analytics/PerformanceCalendar';
import DayTradesDrawer from '../components/analytics/DayTradesDrawer';
import TradeFrequencySection from '../components/analytics/TradeFrequencySection';
import PerformanceCurveCard from '../components/analytics/PerformanceCurveCard';
import PerformanceBreakdownCard from '../components/analytics/PerformanceBreakdownCard';
import RiskRewardCard from '../components/analytics/RiskRewardCard';
import DrawdownCard from '../components/analytics/DrawdownCard';
import LongShortCard from '../components/analytics/LongShortCard';
import AnalyticsInsightsCard from '../components/analytics/AnalyticsInsightsCard';

const GROUP_OPTIONS = [
  { id: 'pair', label: 'Pair / Symbol' },
  { id: 'session', label: 'Session' },
  { id: 'strategy', label: 'Strategy' },
  { id: 'setup', label: 'Setup' },
  { id: 'direction', label: 'Direction' },
  { id: 'weekday', label: 'Day of Week' },
  { id: 'timeframe', label: 'Timeframe' },
  { id: 'emotion', label: 'Emotion' },
  { id: 'ruleViolation', label: 'Rule Violation' },
];

const DETAILED_GROUPS = new Set(['session', 'strategy', 'setup']);

const EMPTY_FILTERS = {
  accountId: '',
  startDate: '',
  endDate: '',
  pair: '',
  session: '',
  setup: '',
  strategy: '',
  direction: '',
  timeframe: '',
  result: '',
  followedPlan: '',
  isAPlusSetup: '',
};

const Analytics = () => {
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const calendarRef = useRef(null);

  const now = new Date();
  const initYear = Number(searchParams.get('year')) || now.getFullYear();
  const initMonth = Number(searchParams.get('month')) || (now.getMonth() + 1);
  const initCalView = searchParams.get('calView') === 'year' ? 'year' : 'month';

  const [accounts, setAccounts] = useState([]);
  const [strategies, setStrategies] = useState([]);

  const [filters, setFilters] = useState(() => ({
    ...EMPTY_FILTERS,
    accountId: searchParams.get('accountId') || '',
    startDate: searchParams.get('startDate') || '',
    endDate: searchParams.get('endDate') || '',
    pair: searchParams.get('pair') || '',
    session: searchParams.get('session') || '',
    setup: searchParams.get('setup') || '',
    strategy: searchParams.get('strategy') || '',
    direction: searchParams.get('direction') || '',
    timeframe: searchParams.get('timeframe') || '',
    result: searchParams.get('result') || '',
    followedPlan: searchParams.get('followedPlan') || '',
    isAPlusSetup: searchParams.get('isAPlusSetup') || '',
  }));

  const [groupBy, setGroupBy] = useState(() => searchParams.get('groupBy') || 'pair');
  const [curveMode, setCurveMode] = useState('cumulative');
  const [activeDatePreset, setActiveDatePreset] = useState('ALL');
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);

  // Calendar controls
  const [calYear, setCalYear] = useState(initYear);
  const [calMonth, setCalMonth] = useState(initMonth >= 1 && initMonth <= 12 ? initMonth : (now.getMonth() + 1));
  const [calView, setCalView] = useState(initCalView);
  const [selectedCalendarDay, setSelectedCalendarDay] = useState(null);

  // Core data states
  const [performance, setPerformance] = useState(null);
  const [equityCurve, setEquityCurve] = useState([]);
  const [equityMetrics, setEquityMetrics] = useState(null);
  const [drawdown, setDrawdown] = useState(null);
  const [riskRewardData, setRiskRewardData] = useState([]);
  const [directionPerformance, setDirectionPerformance] = useState(null);
  const curveCardRef = useRef(null);
  const [loading, setLoading] = useState(true);
  const [exportingPdf, setExportingPdf] = useState(false);

  // New upgraded module states
  const [monthlyMatrix, setMonthlyMatrix] = useState(null);
  const [matrixLoading, setMatrixLoading] = useState(true);
  const [matrixError, setMatrixError] = useState(null);

  const [calendarData, setCalendarData] = useState(null);
  const [calendarLoading, setCalendarLoading] = useState(true);
  const [calendarError, setCalendarError] = useState(null);

  const [frequencyData, setFrequencyData] = useState(null);
  const [frequencyLoading, setFrequencyLoading] = useState(true);
  const [frequencyError, setFrequencyError] = useState(null);

  const canViewDetailedAnalytics = useMemo(() => hasDetailedAnalytics(user), [user]);
  const canViewAdvancedAnalytics = useMemo(() => hasAdvancedAnalytics(user), [user]);
  const isCurrentGroupLocked = !canViewDetailedAnalytics && DETAILED_GROUPS.has(groupBy);

  const activeFilterCount = useMemo(
    () => Object.values(filters).filter((val) => val !== '').length,
    [filters]
  );

  const hasAdvancedFilters = useMemo(
    () => Boolean(
      filters.session || filters.direction || filters.timeframe || filters.setup ||
      filters.strategy || filters.result || filters.followedPlan || filters.isAPlusSetup
    ),
    [filters]
  );

  // Keep URL query params synced for reload/back-forward durability
  useEffect(() => {
    const next = new URLSearchParams();
    Object.entries(filters).forEach(([k, v]) => {
      if (v) next.set(k, v);
    });
    if (groupBy && groupBy !== 'pair') next.set('groupBy', groupBy);
    if (calYear) next.set('year', String(calYear));
    if (calMonth) next.set('month', String(calMonth));
    if (calView === 'year') next.set('calView', 'year');
    setSearchParams(next, { replace: true });
  }, [filters, groupBy, calYear, calMonth, calView, setSearchParams]);

  const filterQuery = useMemo(
    () => new URLSearchParams(Object.fromEntries(Object.entries(filters).filter(([, value]) => value))),
    [filters]
  );

  // Non-date filters for monthly matrix & calendar so month/year browsing stays populated
  const nonDateFilterQuery = useMemo(() => {
    const entries = Object.entries(filters).filter(
      ([key, value]) => value && key !== 'startDate' && key !== 'endDate'
    );
    return new URLSearchParams(Object.fromEntries(entries));
  }, [filters]);

  const queryParams = useMemo(() => {
    const params = new URLSearchParams({ groupBy });
    Object.entries(filters).forEach(([key, value]) => {
      if (value) params.append(key, value);
    });
    return params;
  }, [filters, groupBy]);

  // Load reference data (accounts, strategies, setups)
  useEffect(() => {
    const accountsKey = createCacheKey('/accounts');
    const cachedAccounts = getCachedData(accountsKey);
    if (cachedAccounts) {
      setAccounts(Array.isArray(cachedAccounts.data) ? cachedAccounts.data : cachedAccounts.data.accounts || []);
    }

    api.get('/accounts')
      .then(({ data }) => {
        setCachedData(accountsKey, data, { staleTime: 120000 });
        setAccounts(Array.isArray(data) ? data : data.accounts || []);
      })
      .catch((error) => {
        if (!cachedAccounts) toast.error(error.response?.data?.message || 'We couldn\'t load your accounts.');
      });

    api.get('/strategies')
      .then(({ data }) => {
        const list = Array.isArray(data) ? data : data?.strategies || [];
        setStrategies(list);
      })
      .catch(() => setStrategies([]));
  }, []);

  const setups = useMemo(() => {
    const seen = new Set();
    const list = [];
    strategies.forEach((strategy) => {
      (strategy?.setups || []).forEach((setup) => {
        if (setup?.id && !seen.has(setup.id)) {
          seen.add(setup.id);
          list.push(setup);
        }
      });
    });
    return list;
  }, [strategies]);

  // Core analytics fetch
  const fetchAnalytics = useCallback(async () => {
    const isAdvancedAllowed = hasAdvancedAnalytics(user);
    const effectiveQueryParams = new URLSearchParams(queryParams);
    if (!hasDetailedAnalytics(user) && DETAILED_GROUPS.has(groupBy)) {
      effectiveQueryParams.set('groupBy', 'pair');
    }
    const perfKey = createCacheKey(`/analytics/performance?${effectiveQueryParams.toString()}`);
    const eqKey = createCacheKey(`/analytics/equity-curve?${filterQuery.toString()}`);
    const ddKey = createCacheKey(`/analytics/drawdown?${filterQuery.toString()}`);
    const rrKey = createCacheKey(`/analytics/risk-reward?${filterQuery.toString()}`);
    const dirKey = createCacheKey(`/analytics/performance?groupBy=direction&${filterQuery.toString()}`);

    const cachedPerf = getCachedData(perfKey);
    const cachedEq = getCachedData(eqKey);
    const cachedDd = isAdvancedAllowed ? getCachedData(ddKey) : null;
    const cachedRr = isAdvancedAllowed ? getCachedData(rrKey) : null;
    const cachedDir = getCachedData(dirKey);

    if (cachedPerf && cachedEq && cachedDir) {
      setPerformance(cachedPerf.data);
      setEquityCurve(cachedEq.data.data || []);
      setEquityMetrics(cachedEq.data.metrics || null);
      setDirectionPerformance(cachedDir.data.data || []);
      if (isAdvancedAllowed && cachedDd) setDrawdown(cachedDd.data);
      if (isAdvancedAllowed && cachedRr) setRiskRewardData(cachedRr.data.data || []);
      setLoading(false);
    } else {
      setLoading(true);
    }

    try {
      const promises = [
        api.get(`/analytics/performance?${effectiveQueryParams.toString()}`),
        api.get(`/analytics/equity-curve?${filterQuery.toString()}`),
        api.get(`/analytics/performance?groupBy=direction&${filterQuery.toString()}`),
      ];
      if (isAdvancedAllowed) {
        promises.push(api.get(`/analytics/drawdown?${filterQuery.toString()}`));
        promises.push(api.get(`/analytics/risk-reward?${filterQuery.toString()}`));
      }

      const [perfRes, eqRes, dirRes, ddRes, rrRes] = await Promise.allSettled(promises);

      if (perfRes?.status === 'fulfilled') {
        setCachedData(perfKey, perfRes.value.data, { staleTime: 60000 });
        setPerformance(perfRes.value.data);
      }
      if (eqRes?.status === 'fulfilled') {
        setCachedData(eqKey, eqRes.value.data, { staleTime: 60000 });
        setEquityCurve(eqRes.value.data.data || []);
        setEquityMetrics(eqRes.value.data.metrics || null);
      }
      if (dirRes?.status === 'fulfilled') {
        setCachedData(dirKey, dirRes.value.data, { staleTime: 60000 });
        setDirectionPerformance(dirRes.value.data.data || []);
      }
      if (isAdvancedAllowed) {
        if (ddRes?.status === 'fulfilled' && ddRes.value?.data) {
          setCachedData(ddKey, ddRes.value.data, { staleTime: 60000 });
          setDrawdown(ddRes.value.data);
        }
        if (rrRes?.status === 'fulfilled' && rrRes.value?.data) {
          setCachedData(rrKey, rrRes.value.data, { staleTime: 60000 });
          setRiskRewardData(rrRes.value.data.data || []);
        }
      } else {
        setDrawdown(null);
        setRiskRewardData([]);
      }
    } catch (error) {
      if (!cachedPerf) toast.error(error.response?.data?.message || 'We had trouble pulling your analytics.');
    } finally {
      setLoading(false);
    }
  }, [filterQuery, groupBy, queryParams, user]);

  // Fetch Monthly Performance Matrix
  const fetchMonthlyMatrix = useCallback(async () => {
    setMatrixLoading(true);
    setMatrixError(null);
    try {
      const qs = nonDateFilterQuery.toString();
      const { data } = await api.get(`/analytics/monthly-matrix${qs ? `?${qs}` : ''}`);
      setMonthlyMatrix(data);
    } catch (err) {
      setMatrixError(err.response?.data?.message || 'Unable to load monthly performance matrix.');
    } finally {
      setMatrixLoading(false);
    }
  }, [nonDateFilterQuery]);

  // Fetch Performance Calendar (independent loading so month changes never flash the page!)
  const fetchCalendar = useCallback(async () => {
    setCalendarLoading(true);
    setCalendarError(null);
    try {
      const params = new URLSearchParams(nonDateFilterQuery);
      params.set('year', String(calYear));
      params.set('month', String(calMonth));
      params.set('view', calView);
      const { data } = await api.get(`/analytics/calendar?${params.toString()}`);
      setCalendarData(data);
    } catch (err) {
      setCalendarError(err.response?.data?.message || 'Unable to load performance calendar.');
    } finally {
      setCalendarLoading(false);
    }
  }, [nonDateFilterQuery, calYear, calMonth, calView]);

  // Fetch Average Trade Frequency
  const fetchFrequency = useCallback(async () => {
    setFrequencyLoading(true);
    setFrequencyError(null);
    try {
      const qs = filterQuery.toString();
      const { data } = await api.get(`/analytics/frequency${qs ? `?${qs}` : ''}`);
      setFrequencyData(data);
    } catch (err) {
      setFrequencyError(err.response?.data?.message || 'Unable to load trade frequency metrics.');
    } finally {
      setFrequencyLoading(false);
    }
  }, [filterQuery]);

  useEffect(() => { fetchAnalytics(); }, [fetchAnalytics]);
  useEffect(() => { fetchMonthlyMatrix(); }, [fetchMonthlyMatrix]);
  useEffect(() => { fetchCalendar(); }, [fetchCalendar]);
  useEffect(() => { fetchFrequency(); }, [fetchFrequency]);

  const updateFilter = (field, value) => {
    setFilters((current) => ({ ...current, [field]: value }));
  };

  const applyDatePreset = (preset) => {
    setActiveDatePreset(preset);
    const ref = new Date();
    let startDate = '';

    if (preset === '7D') startDate = new Date(ref.setDate(ref.getDate() - 7)).toISOString().slice(0, 10);
    else if (preset === '30D') startDate = new Date(ref.setDate(ref.getDate() - 30)).toISOString().slice(0, 10);
    else if (preset === '90D') startDate = new Date(ref.setDate(ref.getDate() - 90)).toISOString().slice(0, 10);
    else if (preset === '1Y') startDate = new Date(ref.setDate(ref.getDate() - 365)).toISOString().slice(0, 10);

    setFilters((current) => ({ ...current, startDate, endDate: '' }));
  };

  const clearFilters = () => {
    setFilters(EMPTY_FILTERS);
    setGroupBy('pair');
    setActiveDatePreset('ALL');
    setShowAdvancedFilters(false);
  };

  const handleRowClick = (groupKey) => {
    if (!groupKey || groupKey === 'UNSPECIFIED') return;
    const filterable = ['pair', 'session', 'direction', 'timeframe', 'strategy', 'setup'];
    if (!filterable.includes(groupBy)) return;
    updateFilter(groupBy, groupKey);
    toast.success(`Filtered analytics by ${groupBy}`);
  };

  const handleJumpToCalendarMonth = (yr, mo) => {
    setCalYear(yr);
    setCalMonth(mo);
    setCalView('month');
    calendarRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const activeCurrency = equityMetrics?.currency || performance?.currency || calendarData?.currency || monthlyMatrix?.currency || 'USD';
  const summary = useMemo(() => performance?.summary || {}, [performance]);
  const streaksAndExtremes = performance?.streaksAndExtremes || null;
  const groupedData = useMemo(() => (isCurrentGroupLocked ? [] : (performance?.data || [])), [isCurrentGroupLocked, performance]);
  const hasData = groupedData.length > 0;
  const netPnl = Number(summary.netRealisedProfitLoss || 0);

  const capitalMetrics = useMemo(() => {
    if (equityMetrics) return equityMetrics;
    const totalDep = accounts.reduce((acc, a) => acc + Number(a.startingBalance || 0), 0);
    return {
      totalDeposits: totalDep,
      totalWithdrawals: 0,
      tradingPnl: netPnl,
      currentAccountBalance: totalDep + netPnl,
    };
  }, [equityMetrics, accounts, netPnl]);

  const edgeSummary = useMemo(() => {
    if (!hasData || summary.totalTrades < 2) return null;
    const sortedByPnl = [...groupedData].sort((a, b) => Number(b.netRealisedProfitLoss || 0) - Number(a.netRealisedProfitLoss || 0));
    const bestPnlItem = sortedByPnl[0];
    const worstPnlItem = sortedByPnl[sortedByPnl.length - 1];
    const sortedByWinRate = [...groupedData]
      .filter((item) => (item.associatedTradeCount ?? item.totalTrades ?? 0) >= 1)
      .sort((a, b) => Number(b.winRate || 0) - Number(a.winRate || 0));

    return {
      bestPnl: bestPnlItem && bestPnlItem.netRealisedProfitLoss > 0 ? bestPnlItem : null,
      worstPnl: worstPnlItem && worstPnlItem.netRealisedProfitLoss < 0 ? worstPnlItem : null,
      bestWinRate: sortedByWinRate[0] || null,
    };
  }, [groupedData, hasData, summary.totalTrades]);

  const topPerformers = useMemo(() => (
    hasData
      ? [...groupedData].filter((i) => Number(i.netRealisedProfitLoss || 0) > 0)
          .sort((a, b) => Number(b.netRealisedProfitLoss || 0) - Number(a.netRealisedProfitLoss || 0))
          .slice(0, 3)
      : []
  ), [groupedData, hasData]);

  const weakestPerformers = useMemo(() => (
    hasData
      ? [...groupedData].filter((i) => Number(i.netRealisedProfitLoss || 0) < 0)
          .sort((a, b) => Number(a.netRealisedProfitLoss || 0) - Number(b.netRealisedProfitLoss || 0))
          .slice(0, 3)
      : []
  ), [groupedData, hasData]);

  const longShortMetrics = useMemo(() => {
    if (!directionPerformance || directionPerformance.length === 0) return null;
    return {
      longData: directionPerformance.find((d) => d.key === 'BUY') || null,
      shortData: directionPerformance.find((d) => d.key === 'SELL') || null,
    };
  }, [directionPerformance]);

  const drawdownAnalysis = useMemo(() => {
    if (!drawdown || !equityCurve || equityCurve.length === 0) return null;
    const maxDd = Number(drawdown.maximumDrawdown || 0);
    const peakEquity = Math.max(...equityCurve.map((p) => Number(p.equity || 0)));
    const currentEquity = Number(equityCurve[equityCurve.length - 1]?.equity || 0);
    const currentDd = Math.max(0, peakEquity - currentEquity);
    const recoveryPct = peakEquity > 0 ? Math.min(100, Math.max(0, (currentEquity / peakEquity) * 100)) : 100;

    let maxStreak = 0;
    let currentStreak = 0;
    let runningPeak = 0;
    equityCurve.forEach((point) => {
      const eq = Number(point.equity || 0);
      if (eq > runningPeak) {
        runningPeak = eq;
        currentStreak = 0;
      } else if (eq < runningPeak) {
        currentStreak += 1;
        maxStreak = Math.max(maxStreak, currentStreak);
      }
    });

    return {
      maxDd,
      currentDd,
      recoveryPct: Number(recoveryPct.toFixed(1)),
      longestStreak: maxStreak,
      drawdownSeries: (drawdown.data || []).map((point) => ({
        timestamp: point.timestamp,
        dd: Number(point.drawdownAmount || 0),
      })),
    };
  }, [drawdown, equityCurve]);

  const aiInsights = useMemo(() => {
    if (!hasData || summary.totalTrades < 2) return null;
    const insights = [];

    if (edgeSummary?.bestPnl) {
      insights.push(`Your strongest edge in this dataset is ${groupBy.toUpperCase()}: "${edgeSummary.bestPnl.label}" generating ${formatCurrency(edgeSummary.bestPnl.netRealisedProfitLoss, activeCurrency)} across ${edgeSummary.bestPnl.associatedTradeCount ?? edgeSummary.bestPnl.totalTrades} trades.`);
    }
    if (edgeSummary?.worstPnl) {
      insights.push(`Your largest profit leak is ${groupBy.toUpperCase()}: "${edgeSummary.worstPnl.label}" with ${formatCurrency(edgeSummary.worstPnl.netRealisedProfitLoss, activeCurrency)} net loss.`);
    }
    if (longShortMetrics?.longData && longShortMetrics?.shortData) {
      const longPnl = Number(longShortMetrics.longData.netRealisedProfitLoss || 0);
      const shortPnl = Number(longShortMetrics.shortData.netRealisedProfitLoss || 0);
      if (longPnl > shortPnl && shortPnl < 0) {
        insights.push(`Directional asymmetry detected: Long executions are profitable (${formatCurrency(longPnl, activeCurrency)}) while Short executions are losing (${formatCurrency(shortPnl, activeCurrency)}).`);
      } else if (shortPnl > longPnl && longPnl < 0) {
        insights.push(`Directional asymmetry detected: Short executions are profitable (${formatCurrency(shortPnl, activeCurrency)}) while Long executions are losing (${formatCurrency(longPnl, activeCurrency)}).`);
      }
    }
    if (summary?.profitFactor && Number(summary.profitFactor) > 1.5) {
      insights.push(`Solid risk management: Your Profit Factor of ${summary.profitFactor} indicates strong expectancy per unit risked.`);
    } else if (summary?.profitFactor && Number(summary.profitFactor) < 1.0) {
      insights.push(`Caution: Profit Factor is below 1.00 (${summary.profitFactor}). Consider reducing position size on lower-confidence setups.`);
    }

    return insights.length > 0 ? insights : null;
  }, [activeCurrency, edgeSummary, groupBy, hasData, longShortMetrics, summary]);

  const handleExportPdf = async () => {
    if (!hasFeature(user, 'reportsAccess')) {
      toast.error('PDF Report Export is exclusive to PRO & MENTOR plans. Please upgrade your account.');
      return;
    }

    try {
      setExportingPdf(true);
      toast.loading('Generating Performance PDF...', { id: 'pdf-gen' });
      const selectedAccountName = filters.accountId
        ? (accounts.find((a) => a.id === filters.accountId)?.name || 'Selected Account')
        : 'All Accounts';
      const resolvedFilters = {
        ...filters,
        strategy: filters.strategy
          ? (strategies.find((s) => s.id === filters.strategy)?.name || filters.strategy)
          : '',
      };
      await generatePerformancePdfReport({
        user,
        performance,
        equityCurve,
        equityMetrics,
        drawdown,
        drawdownAnalysis,
        monthlyMatrix,
        calendarData,
        calYear,
        calMonth,
        frequencyData,
        riskRewardData,
        directionPerformance,
        edgeSummary,
        aiInsights,
        curveMode,
        filters: resolvedFilters,
        breakdownData: performance?.data || [],
        groupBy,
        accountName: selectedAccountName,
        currency: activeCurrency,
      });
      toast.success('PDF report exported successfully!', { id: 'pdf-gen' });
    } catch (err) {
      console.error(err);
      toast.error('Failed to generate PDF. Please try again.', { id: 'pdf-gen' });
    } finally {
      setExportingPdf(false);
    }
  };

  return (
    <div className="space-y-6 text-foreground font-sans pb-12">
      <SEO title="Analytics Command Center | JAHZJOURNALS" description="Professional trading analytics, monthly returns matrix, performance calendar, trade frequency, edge detection, and drawdown recovery." />
      <Breadcrumbs />

      {/* 1. Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-foreground">Analytics</h1>
            <span className="rounded-full border border-border bg-surface-muted px-2.5 py-0.5 text-[11px] font-mono font-bold text-muted">
              {activeCurrency}
            </span>
            {activeFilterCount > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400 border border-emerald-500/20">
                <Filter size={11} /> {activeFilterCount} active
              </span>
            )}
          </div>
          <p className="text-sm text-muted mt-1">
            Monthly return matrix, interactive performance calendar, trade frequency, and execution edge.
          </p>
        </div>

        <div className="flex items-center gap-2.5 self-start sm:self-auto shrink-0">
          {activeFilterCount > 0 && (
            <button
              type="button"
              onClick={clearFilters}
              className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-surface px-3 py-2 text-xs font-medium text-muted hover:text-foreground hover:bg-surface-muted transition cursor-pointer whitespace-nowrap shrink-0"
            >
              <FilterX size={13} />
              <span>Reset</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleExportPdf}
            disabled={exportingPdf}
            className="inline-flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2 text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/20 transition disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Download size={14} />
            <span>{exportingPdf ? 'Exporting...' : 'Export PDF Report'}</span>
          </button>
        </div>
      </div>

      {/* Filters */}
      <AnalyticsFilters
        accounts={accounts}
        strategies={strategies}
        setups={setups}
        filters={filters}
        showAdvancedFilters={showAdvancedFilters}
        setShowAdvancedFilters={setShowAdvancedFilters}
        hasAdvancedFilters={hasAdvancedFilters}
        updateFilter={updateFilter}
      />

      {loading ? (
        <div className="rounded-2xl border border-border/80 bg-surface/90 p-10 text-center text-muted font-medium shadow-sm flex items-center justify-center gap-3">
          <Activity size={20} className="animate-spin text-emerald-500" />
          <span>Gathering your trading analytics...</span>
        </div>
      ) : (
        <AnalyticsKpiStrip
          summary={summary}
          streaksAndExtremes={streaksAndExtremes}
          drawdownMax={canViewAdvancedAnalytics ? drawdown?.maximumDrawdown : null}
          currency={activeCurrency}
        />
      )}

      {/* 2. Performance by Month Matrix */}
      <MonthlyPerformanceMatrix
        data={monthlyMatrix}
        currency={monthlyMatrix?.currency || activeCurrency}
        loading={matrixLoading}
        error={matrixError}
        onRetry={fetchMonthlyMatrix}
        onSelectMonth={handleJumpToCalendarMonth}
      />

      {/* 3. Performance Calendar (Month & Year views) */}
      <div ref={calendarRef} className="scroll-mt-24">
        <PerformanceCalendar
          data={calendarData}
          year={calYear}
          month={calMonth}
          view={calView}
          currency={calendarData?.currency || activeCurrency}
          loading={calendarLoading}
          error={calendarError}
          onRetry={fetchCalendar}
          onChangeMonth={setCalMonth}
          onChangeYear={setCalYear}
          onChangeView={setCalView}
          onSelectDay={(day) => setSelectedCalendarDay(day)}
        />
      </div>

      {/* 4. Average Trade Frequency */}
      <TradeFrequencySection
        data={frequencyData}
        loading={frequencyLoading}
        error={frequencyError}
        onRetry={fetchFrequency}
      />

      {!loading && (
        <>
          {/* 5. Performance Curve & Edge Summary */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1.8fr_1fr] min-w-0">
            <div ref={curveCardRef} className="min-w-0">
              <PerformanceCurveCard
                equityCurve={equityCurve}
                capitalMetrics={capitalMetrics}
                curveMode={curveMode}
                setCurveMode={setCurveMode}
                activeDatePreset={activeDatePreset}
                applyDatePreset={applyDatePreset}
                currency={activeCurrency}
              />
            </div>

            <div className="min-w-0 rounded-2xl border border-border/80 bg-surface/90 p-5 sm:p-6 shadow-sm flex flex-col">
              <div className="flex items-center justify-between mb-4 border-b border-border/70 pb-3">
                <div className="flex items-center gap-2">
                  <Zap size={16} className="text-emerald-600 dark:text-emerald-400" />
                  <h3 className="text-base font-semibold tracking-tight text-foreground">Edge Summary</h3>
                </div>
                <span className="text-[10px] font-semibold uppercase tracking-wider text-muted">By {groupBy}</span>
              </div>

              {!edgeSummary ? (
                <div className="py-12 text-center space-y-2 flex-1 flex flex-col items-center justify-center">
                  <ShieldAlert size={28} className="text-muted/40" />
                  <p className="text-xs font-semibold text-foreground">Not enough trade data</p>
                  <p className="text-[11px] text-muted">Log at least 2 trades to calculate dynamic edge highlights.</p>
                </div>
              ) : (
                <div className="space-y-3">
                  {edgeSummary.bestPnl && (
                    <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 p-3.5 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-[10px] font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">Strongest {groupBy}</p>
                        <p className="text-sm font-semibold text-foreground mt-0.5 truncate">{edgeSummary.bestPnl.label}</p>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="text-sm font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                          {formatCurrency(edgeSummary.bestPnl.netRealisedProfitLoss, activeCurrency)}
                        </p>
                        <p className="text-[10px] text-muted font-medium">{edgeSummary.bestPnl.winRate}% Win Rate</p>
                      </div>
                    </div>
                  )}

                  {edgeSummary.worstPnl && (
                    <div className="rounded-xl border border-rose-500/25 bg-rose-500/5 p-3.5 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-[10px] font-semibold uppercase tracking-wider text-rose-700 dark:text-rose-400">Weakest {groupBy}</p>
                        <p className="text-sm font-semibold text-foreground mt-0.5 truncate">{edgeSummary.worstPnl.label}</p>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="text-sm font-bold font-mono tabular-nums text-rose-700 dark:text-rose-400">
                          {formatCurrency(edgeSummary.worstPnl.netRealisedProfitLoss, activeCurrency)}
                        </p>
                        <p className="text-[10px] text-muted font-medium">{edgeSummary.worstPnl.winRate}% Win Rate</p>
                      </div>
                    </div>
                  )}

                  {edgeSummary.bestWinRate && (
                    <div className="rounded-xl border border-border/80 bg-surface-muted/50 p-3.5 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-[10px] font-semibold uppercase tracking-wider text-muted">Highest Accuracy</p>
                        <p className="text-sm font-semibold text-foreground mt-0.5 truncate">{edgeSummary.bestWinRate.label}</p>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="text-sm font-bold font-mono tabular-nums text-sky-700 dark:text-sky-400">{edgeSummary.bestWinRate.winRate}%</p>
                        <p className="text-[10px] text-muted font-medium">{edgeSummary.bestWinRate.associatedTradeCount ?? edgeSummary.bestWinRate.totalTrades} trades</p>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* 6. Performance Breakdown & Drawdown Analysis */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1.8fr_1fr] min-w-0">
            <PerformanceBreakdownCard
              groupOptions={GROUP_OPTIONS}
              groupBy={groupBy}
              setGroupBy={setGroupBy}
              groupedData={groupedData}
              hasData={hasData}
              topPerformers={topPerformers}
              weakestPerformers={weakestPerformers}
              onSelectGroup={handleRowClick}
              currency={activeCurrency}
              canViewDetailedAnalytics={canViewDetailedAnalytics}
              lockedGroupIds={DETAILED_GROUPS}
            />

            <DrawdownCard
              drawdownAnalysis={drawdownAnalysis}
              canViewAdvancedAnalytics={canViewAdvancedAnalytics}
              currency={activeCurrency}
            />
          </div>

          {/* 7. Risk-Reward Distribution & Long vs Short Asymmetry */}
          <div className={`grid grid-cols-1 gap-6 min-w-0 ${longShortMetrics && (longShortMetrics.longData || longShortMetrics.shortData) ? 'lg:grid-cols-2' : ''}`}>
            <RiskRewardCard
              data={riskRewardData}
              canViewAdvancedAnalytics={canViewAdvancedAnalytics}
            />
            <LongShortCard
              longShortMetrics={longShortMetrics}
              currency={activeCurrency}
            />
          </div>

          {/* 8. Interactive Performance Table */}
          <div className="rounded-2xl border border-border/80 bg-surface/90 overflow-hidden shadow-sm">
            <div className="border-b border-border/70 px-5 sm:px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="font-semibold text-base text-foreground">Performance Table ({groupBy})</h3>
                <p className="text-xs text-muted mt-0.5">Click any row to filter analytics by that item.</p>
              </div>
              <div className="text-right">
                <span className="text-xs text-muted">Max Drawdown: </span>
                {canViewAdvancedAnalytics && drawdown ? (
                  <strong className="text-xs font-bold font-mono text-rose-700 dark:text-rose-400">
                    {formatCurrency(drawdown?.maximumDrawdown || 0, activeCurrency)}
                  </strong>
                ) : (
                  <span className="text-[10px] font-sans font-bold px-1.5 py-0.5 rounded bg-surface-muted text-muted border border-border">Pro Feature</span>
                )}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-surface-muted/60 text-muted uppercase tracking-wider font-semibold border-b border-border/70">
                  <tr>
                    <th className="px-5 py-3">Group ({groupBy})</th>
                    <th className="px-5 py-3">Trades</th>
                    <th className="px-5 py-3">Win Rate</th>
                    <th className="px-5 py-3">Net P/L</th>
                    <th className="px-5 py-3">Profit Factor</th>
                    <th className="px-5 py-3">Expectancy</th>
                    <th className="px-5 py-3">Avg R:R</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60 text-foreground font-medium">
                  {isCurrentGroupLocked ? (
                    <tr>
                      <td colSpan="7" className="px-5 py-10 text-center">
                        <div className="mx-auto flex max-w-md flex-col items-center gap-2">
                          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                            <Lock size={10} /> Starter Feature
                          </span>
                          <p className="text-xs text-muted">
                            Upgrade to Starter to unlock the <strong className="text-foreground capitalize">{groupBy}</strong> performance breakdown table.
                          </p>
                          <Link
                            to="/pricing"
                            className="mt-1 inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-3.5 py-1.5 text-xs font-bold text-slate-950 transition hover:bg-emerald-400"
                          >
                            <Sparkles size={12} />
                            <span>Upgrade to Starter</span>
                          </Link>
                        </div>
                      </td>
                    </tr>
                  ) : !hasData ? (
                    <tr><td colSpan="7" className="px-5 py-8 text-center text-muted">No records to display right now.</td></tr>
                  ) : groupedData.map((row) => (
                    <tr
                      key={row.key}
                      onClick={() => handleRowClick(row.key)}
                      className="hover:bg-emerald-500/5 cursor-pointer transition-colors"
                      title={`Click to filter by ${row.label}`}
                    >
                      <td className="px-5 py-3.5 font-semibold text-foreground">{row.label}</td>
                      <td className="px-5 py-3.5 text-muted">{row.associatedTradeCount ?? row.totalTrades}</td>
                      <td className="px-5 py-3.5 text-muted font-mono">{Number(row.winRate || 0).toFixed(1)}%</td>
                      <td className={`px-5 py-3.5 font-bold font-mono ${row.netRealisedProfitLoss >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'}`}>
                        {formatCurrency(row.netRealisedProfitLoss, activeCurrency)}
                      </td>
                      <td className="px-5 py-3.5 text-muted font-mono">
                        {row?.profitFactor === null || row?.profitFactor === undefined ? 'N/A' : Number(row.profitFactor || 0).toFixed(2)}
                      </td>
                      <td className="px-5 py-3.5 text-muted font-mono">{formatCurrency(row.expectancy || 0, activeCurrency)}</td>
                      <td className="px-5 py-3.5 text-muted font-mono">
                        {row.averageRiskRewardRatio === null || row.averageRiskRewardRatio === undefined ? 'N/A' : `1 : ${row.averageRiskRewardRatio}`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <AnalyticsInsightsCard aiInsights={aiInsights} />
        </>
      )}

      {/* Calendar Day Drill-Down Drawer */}
      <DayTradesDrawer
        day={selectedCalendarDay}
        currency={calendarData?.currency || activeCurrency}
        accountId={filters.accountId}
        onClose={() => setSelectedCalendarDay(null)}
      />
    </div>
  );
};

export default Analytics;
