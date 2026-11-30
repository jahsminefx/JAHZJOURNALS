import React, { useCallback, useState, useEffect } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { PlusCircle, Search, Trash2, Download, LayoutList, LayoutGrid, List, Sparkles } from 'lucide-react';
import toast from 'react-hot-toast';
import { useAuth } from '../context/useAuth';
import api from '../utils/api';
import DeleteTradeDialog from '../components/trades/DeleteTradeDialog';
import CustomSelect from '../components/common/CustomSelect';
import ImportTradesModal from '../components/trades/ImportTradesModal';
import TradeOutcomeBadge from '../components/trades/TradeOutcomeBadge';
import AiTradeCaptureModal from '../components/trades/AiTradeCaptureModal';
import { canLogTradesWithAi } from '../utils/planHelpers';
import { SkeletonTable, SkeletonCard } from '../components/SkeletonLoader';
import { loadSettings, fetchAndSyncSettings } from '../utils/settings';
import { formatCurrency } from '../utils/dashboard';
import { getCurrencySymbol } from '../services/currencyConversionService';
import { formatRiskReward, getTradingSessionLabel } from '../utils/tradeCalculations';

import { createCacheKey, getCachedData, setCachedData } from '../utils/apiCache';

const SESSIONS = [
  { value: '', label: 'All Sessions' },
  { value: 'LONDON', label: 'London' },
  { value: 'NEW_YORK', label: 'New York' },
  { value: 'LONDON_NEW_YORK_OVERLAP', label: 'London/NY Overlap' },
  { value: 'ASIAN', label: 'Asian' },
  { value: 'OTHER', label: 'Other' },
];

const TradesList = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const queryString = searchParams.toString();
  const initialParams = Object.fromEntries(new URLSearchParams(queryString).entries());
  const initialCacheKey = createCacheKey('/trades', initialParams);
  const initialCached = getCachedData(initialCacheKey);

  const [trades, setTrades] = useState(initialCached ? initialCached.data : []);
  const [accounts, setAccounts] = useState([]);
  const [tradedPairs, setTradedPairs] = useState([]);
  const [loading, setLoading] = useState(!initialCached);
  const [deletingTradeId, setDeletingTradeId] = useState(null);
  const [exportingCsv, setExportingCsv] = useState(false);
  const [tradePendingDelete, setTradePendingDelete] = useState(null);
  const [showImport, setShowImport] = useState(false);
  const [showAiCapture, setShowAiCapture] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [viewMode, setViewMode] = useState(() => (loadSettings().journal?.defaultTradeListView || 'table').toLowerCase());

  const pairFilter = searchParams.get('pair') || '';
  const sessionFilter = searchParams.get('session') || '';
  const dateFilter = searchParams.get('date') || '';
  const accountIdFilter = searchParams.get('accountId') || '';

  useEffect(() => {
    fetchAndSyncSettings().then((synced) => {
      if (synced?.journal?.defaultTradeListView) {
        setViewMode(synced.journal.defaultTradeListView.toLowerCase());
      }
    });

    const accountsKey = createCacheKey('/accounts');
    const cachedAccounts = getCachedData(accountsKey);
    if (cachedAccounts) {
      setAccounts(Array.isArray(cachedAccounts.data) ? cachedAccounts.data : cachedAccounts.data.accounts || []);
    }

    api.get('/accounts')
      .then(({ data }) => {
        const list = Array.isArray(data) ? data : data.accounts || [];
        setCachedData(accountsKey, list, { staleTime: 120000 });
        setAccounts(list);
      })
      .catch((err) => console.error('Failed to load accounts for filter:', err));
  }, []);

  useEffect(() => {
    const params = accountIdFilter ? { accountId: accountIdFilter } : {};
    api.get('/trades/traded-pairs', { params })
      .then(({ data }) => {
        const list = Array.isArray(data) ? data : [];
        setTradedPairs(list);
        if (pairFilter && list.length > 0 && !list.includes(pairFilter)) {
          const nextParams = new URLSearchParams(searchParams);
          nextParams.delete('pair');
          setSearchParams(nextParams);
        }
      })
      .catch((err) => console.error('Failed to load traded pairs:', err));
  }, [accountIdFilter]);

  useEffect(() => {
    if (searchParams.get('action') === 'ai-capture') {
      if (!canLogTradesWithAi(user)) {
        toast.error('Logging trades with JAHZ AI is exclusive to Pro and Mentor plans. Please upgrade to unlock.');
        navigate('/pricing');
      } else {
        setShowAiCapture(true);
      }
      const nextParams = new URLSearchParams(searchParams);
      nextParams.delete('action');
      setSearchParams(nextParams, { replace: true });
    }
  }, [searchParams, setSearchParams, user, navigate]);

  const handleAccountFilterChange = (newAccountId) => {
    const nextParams = new URLSearchParams(searchParams);
    if (newAccountId) {
      nextParams.set('accountId', newAccountId);
    } else {
      nextParams.delete('accountId');
    }
    setSearchParams(nextParams);
  };

  const handlePairFilterChange = (newPair) => {
    const nextParams = new URLSearchParams(searchParams);
    if (newPair) {
      nextParams.set('pair', newPair);
    } else {
      nextParams.delete('pair');
    }
    setSearchParams(nextParams);
  };

  const handleSessionFilterChange = (newSession) => {
    const nextParams = new URLSearchParams(searchParams);
    if (newSession) {
      nextParams.set('session', newSession);
    } else {
      nextParams.delete('session');
    }
    setSearchParams(nextParams);
  };

  const fetchTrades = useCallback(async () => {
    const params = Object.fromEntries(new URLSearchParams(queryString).entries());
    const cacheKey = createCacheKey('/trades', params);
    const cached = getCachedData(cacheKey);

    if (cached) {
      setTrades(cached.data);
      setLoading(false);
    } else {
      setLoading(true);
    }

    try {
      const { data } = await api.get('/trades', { params });
      setCachedData(cacheKey, data, { staleTime: 60000 });
      setTrades(data);
    } catch (error) {
      console.error(error);
      if (!cached) {
        toast.error(error.response?.data?.message || 'Couldn\'t load your trades right now.');
      }
    } finally {
      setLoading(false);
    }
  }, [queryString]);

  useEffect(() => {
    fetchTrades();
  }, [fetchTrades]);

  // Listen for global trade-saved events (e.g. from Sidebar JAHZ AI modal)
  useEffect(() => {
    const handleGlobalTradeSaved = () => {
      fetchTrades();
    };
    window.addEventListener('trade-saved', handleGlobalTradeSaved);
    return () => window.removeEventListener('trade-saved', handleGlobalTradeSaved);
  }, [fetchTrades]);

  const deleteTrade = async () => {
    const trade = tradePendingDelete;
    if (!trade || deletingTradeId) return;

    setDeletingTradeId(trade.id);
    try {
      await api.delete(`/trades/${trade.id}`);
      setTrades((current) => current.filter((item) => item.id !== trade.id));
      setTradePendingDelete(null);
      toast.success('Trade removed from your journal.');
    } catch (error) {
      toast.error(error.response?.data?.message || 'Couldn\'t remove that trade. Try again.');
    } finally {
      setDeletingTradeId(null);
    }
  };

  const handleExportCsv = async () => {
    if (exportingCsv) return;
    setExportingCsv(true);
    try {
      const params = Object.fromEntries(new URLSearchParams(queryString).entries());
      const response = await api.get('/trades/export-csv', {
        params,
        responseType: 'blob',
      });
      const blob = new Blob([response.data], { type: 'text/csv;charset=utf-8;' });
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', 'jahzjournals-trades.csv');
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(url);
      toast.success('Trades exported to CSV.');
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to export trades CSV.');
    } finally {
      setExportingCsv(false);
    }
  };

  const filteredTrades = trades.filter((t) => {
    if (!searchTerm) return true;
    const term = searchTerm.toLowerCase();
    return (
      t.pair?.toLowerCase().includes(term) ||
      t.notes?.toLowerCase().includes(term) ||
      t.notesBefore?.toLowerCase().includes(term) ||
      t.notesAfter?.toLowerCase().includes(term) ||
      t.entryReason?.toLowerCase().includes(term) ||
      t.exitReason?.toLowerCase().includes(term) ||
      t.direction?.toLowerCase().includes(term) ||
      t.session?.toLowerCase().includes(term)
    );
  });

const getWinRateBadge = (winRate) => {
  const rate = Number(winRate || 0);
  if (rate >= 50) return 'bg-emerald-500/10 text-emerald-400 border-emerald-500/25';
  if (rate >= 40) return 'bg-amber-500/10 text-amber-400 border-amber-500/25';
  return 'bg-rose-500/10 text-rose-400 border-rose-500/25';
};

const getPnlColor = (pnl) => {
  const num = Number(pnl || 0);
  if (num > 0) return 'text-emerald-400';
  if (num < 0) return 'text-rose-400';
  return 'text-muted';
};

  const selectedAccountObj = accounts.find((a) => a.id === accountIdFilter);
  const selectedAccountName = selectedAccountObj?.name || selectedAccountObj?.accountName || selectedAccountObj?.propFirmName;
  const activeCurrency = selectedAccountObj?.currency || accounts[0]?.currency || 'USD';

  // Compute pair performance statistics
  const { pairSummaries, activePairStats } = React.useMemo(() => {
    const closed = trades.filter((t) => t.status === 'CLOSED' || t.exitPrice || t.profitLossAmount !== null);
    
    if (pairFilter) {
      let wins = 0;
      let losses = 0;
      let breakevens = 0;
      let netPnl = 0;
      let grossProfit = 0;
      let grossLoss = 0;
      let netPips = 0;

      closed.forEach((t) => {
        const pnl = Number(t.profitLossAmount || 0);
        netPnl += pnl;
        if (pnl > 0 || t.result === 'WIN') {
          wins += 1;
          grossProfit += pnl;
        } else if (pnl < 0 || t.result === 'LOSS') {
          losses += 1;
          grossLoss += Math.abs(pnl);
        } else {
          breakevens += 1;
        }
        if (t.pips) netPips += Number(t.pips || 0);
      });

      const total = closed.length;
      const winRate = total > 0 ? Math.round((wins / total) * 100) : 0;
      const profitFactor = grossLoss > 0 ? (grossProfit / grossLoss).toFixed(2) : grossProfit > 0 ? 'MAX' : '0.00';

      return {
        pairSummaries: [],
        activePairStats: {
          pair: pairFilter,
          total,
          wins,
          losses,
          breakevens,
          netPnl: Math.round(netPnl * 100) / 100,
          winRate,
          profitFactor,
          netPips: Math.round(netPips * 10) / 10,
        },
      };
    }

    const map = new Map();
    closed.forEach((t) => {
      const p = t.pair || 'OTHER';
      if (!map.has(p)) {
        map.set(p, {
          pair: p,
          total: 0,
          wins: 0,
          losses: 0,
          breakevens: 0,
          netPnl: 0,
          grossProfit: 0,
          grossLoss: 0,
        });
      }
      const item = map.get(p);
      item.total += 1;
      const pnl = Number(t.profitLossAmount || 0);
      item.netPnl += pnl;
      if (pnl > 0 || t.result === 'WIN') {
        item.wins += 1;
        item.grossProfit += pnl;
      } else if (pnl < 0 || t.result === 'LOSS') {
        item.losses += 1;
        item.grossLoss += Math.abs(pnl);
      } else {
        item.breakevens += 1;
      }
    });

    const list = Array.from(map.values()).map((item) => ({
      ...item,
      netPnl: Math.round(item.netPnl * 100) / 100,
      winRate: item.total > 0 ? Math.round((item.wins / item.total) * 100) : 0,
    })).sort((a, b) => b.total - a.total || b.netPnl - a.netPnl);

    return {
      pairSummaries: list,
      activePairStats: null,
    };
  }, [trades, pairFilter]);

  const activeFilters = [];
  if (selectedAccountName) activeFilters.push(`account "${selectedAccountName}"`);
  if (pairFilter) activeFilters.push(`pair "${pairFilter}"`);
  if (sessionFilter) {
    const sessionObj = SESSIONS.find((s) => s.value === sessionFilter);
    activeFilters.push(`session "${sessionObj?.label || sessionFilter}"`);
  }
  if (dateFilter) activeFilters.push(`date "${dateFilter}"`);

  return (
    <div className="space-y-6 text-foreground font-sans">
      {/* Top Action & Filter Bar */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center bg-surface p-5 sm:p-6 rounded-2xl border border-border gap-4 shadow-xs">
        <div>
          <h2 className="text-xl sm:text-2xl font-black">Your Trade Journal</h2>
          <p className="text-xs sm:text-sm text-muted mt-1">
            {activeFilters.length > 0
              ? `Filtered by ${activeFilters.join(' · ')}`
              : 'Your executions, your lessons, your growth'}
          </p>
        </div>
        
        <div className="flex flex-wrap items-center gap-2.5 w-full md:w-auto">
          {(pairFilter || dateFilter || accountIdFilter || sessionFilter) && (
            <Link to="/trades" className="rounded-xl border border-border px-3 py-2 text-xs font-semibold text-muted hover:border-emerald-500/60 hover:text-foreground">
              Clear Filters
            </Link>
          )}

          {/* Account Selector Filter */}
          <div className="w-[170px] sm:w-[200px]">
            <CustomSelect
              aria-label="Filter by Trading Account"
              value={accountIdFilter}
              onChange={handleAccountFilterChange}
              options={[
                { value: '', label: 'All Accounts' },
                ...accounts.map((acc) => {
                  const accName = acc.name || acc.accountName || acc.propFirmName || 'Trading Account';
                  return {
                    value: acc.id,
                    label: `${accName} (${acc.currency || 'USD'})`,
                  };
                }),
              ]}
              placeholder="All Accounts"
            />
          </div>

          {/* Pair Selector Filter (Only pairs already traded on selected account) */}
          <div className="w-[140px] sm:w-[160px]">
            <CustomSelect
              aria-label="Filter by Traded Pair"
              value={pairFilter}
              onChange={handlePairFilterChange}
              options={[
                { value: '', label: 'All Pairs' },
                ...tradedPairs.map((p) => ({ value: p, label: p })),
              ]}
              placeholder="All Pairs"
            />
          </div>

          {/* Session Selector Filter */}
          <div className="w-[140px] sm:w-[170px]">
            <CustomSelect
              aria-label="Filter by Trading Session"
              value={sessionFilter}
              onChange={handleSessionFilterChange}
              options={SESSIONS}
              placeholder="All Sessions"
            />
          </div>

          {/* View Mode Toggle Controls */}
          <div className="flex items-center rounded-xl border border-border bg-surface-muted/60 p-1">
            <button
              type="button"
              onClick={() => setViewMode('table')}
              className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                viewMode === 'table' ? 'bg-surface text-emerald-400 shadow-xs' : 'text-muted hover:text-foreground'
              }`}
              title="Table View"
            >
              <LayoutList size={15} />
              <span className="hidden lg:inline">Table</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('cards')}
              className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                viewMode === 'cards' ? 'bg-surface text-emerald-400 shadow-xs' : 'text-muted hover:text-foreground'
              }`}
              title="Cards View"
            >
              <LayoutGrid size={15} />
              <span className="hidden lg:inline">Cards</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('compact')}
              className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                viewMode === 'compact' ? 'bg-surface text-emerald-400 shadow-xs' : 'text-muted hover:text-foreground'
              }`}
              title="Compact View"
            >
              <List size={15} />
              <span className="hidden lg:inline">Compact</span>
            </button>
          </div>

          <div className="relative flex-1 min-w-[160px] md:w-48">
            <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-muted" size={16} />
            <input 
              type="text" 
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search pair, notes..." 
              className="w-full bg-surface-muted/60 border border-border rounded-xl py-2 pl-9 pr-3 text-xs sm:text-sm focus:border-emerald-500 focus:outline-none transition-colors" 
            />
          </div>

          <button 
            onClick={() => setShowImport(true)} 
            className="whitespace-nowrap flex items-center px-3 py-2 bg-surface-muted text-foreground font-semibold rounded-xl hover:bg-surface-muted/80 transition-colors border border-border text-xs"
          >
            Import CSV
          </button>
          
          <button 
            type="button"
            onClick={handleExportCsv}
            disabled={exportingCsv}
            className="whitespace-nowrap flex items-center px-3 py-2 bg-surface-muted text-foreground font-semibold rounded-xl hover:bg-surface-muted/80 transition-colors border border-border text-xs disabled:opacity-50"
          >
            <Download size={14} className="mr-1.5" /> {exportingCsv ? 'Exporting...' : 'Export'}
          </button>

          <button
            type="button"
            onClick={() => {
              if (!canLogTradesWithAi(user)) {
                toast.error('Logging trades with JAHZ AI is exclusive to Pro and Mentor plans. Please upgrade to unlock.');
                navigate('/pricing');
                return;
              }
              setShowAiCapture(true);
            }}
            className="whitespace-nowrap flex items-center px-4 py-2 bg-gradient-to-r from-indigo-500 via-purple-500 to-indigo-600 hover:from-indigo-400 hover:to-indigo-500 text-white font-bold rounded-xl transition-all shadow-md shadow-indigo-500/20 text-xs border border-indigo-400/30"
          >
            <Sparkles size={15} className="mr-1.5 text-amber-300" />
            <span>Log Trade with JAHZ AI</span>
            {!canLogTradesWithAi(user) && (
              <span className="ml-2 px-1.5 py-0.5 text-[9px] font-black uppercase rounded bg-amber-500/30 text-amber-200 border border-amber-400/40">
                PRO
              </span>
            )}
          </button>

          <Link 
            to="/trades/new" 
            className="whitespace-nowrap flex items-center px-4 py-2 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold rounded-xl transition-all shadow-sm text-xs"
          >
            <PlusCircle size={16} className="mr-1.5" />
            Log Trade
          </Link>
        </div>
      </div>

      {/* Active Pair Performance Banner (when pair filter is selected) */}
      {!loading && pairFilter && activePairStats && (
        <div className="bg-surface border border-border rounded-2xl p-4 sm:p-5 shadow-xs">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-xl bg-indigo-500/15 border border-indigo-500/30 flex items-center justify-center font-black text-sm text-indigo-700 dark:text-indigo-300 shrink-0">
                {pairFilter.slice(0, 3)}
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-base sm:text-lg font-black text-foreground">{pairFilter} Performance</h3>
                  <span className={`px-2 py-0.5 rounded-md text-xs font-bold border ${getWinRateBadge(activePairStats.winRate)}`}>
                    {activePairStats.winRate}% WR
                  </span>
                </div>
                <p className="text-xs text-muted mt-0.5">
                  <strong className="text-foreground font-semibold">{activePairStats.wins} positive</strong> ·{' '}
                  <strong className="text-foreground font-semibold">{activePairStats.losses} negative</strong> out of {activePairStats.total} {activePairStats.total === 1 ? 'trade' : 'trades'}
                  {activePairStats.breakevens > 0 && ` · ${activePairStats.breakevens} BE`}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-4 sm:gap-6">
              <div>
                <span className="text-[10px] text-muted block uppercase tracking-wider font-bold">Net PnL</span>
                <span className={`text-base sm:text-lg font-mono font-extrabold ${getPnlColor(activePairStats.netPnl)}`}>
                  {activePairStats.netPnl > 0 ? '+' : ''}
                  {formatCurrency(activePairStats.netPnl, activeCurrency)}
                </span>
              </div>

              {activePairStats.netPips !== 0 && (
                <div>
                  <span className="text-[10px] text-muted block uppercase tracking-wider font-bold">Net Pips</span>
                  <span className={`text-base sm:text-lg font-mono font-extrabold ${activePairStats.netPips > 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {activePairStats.netPips > 0 ? '+' : ''}{activePairStats.netPips}
                  </span>
                </div>
              )}

              <div>
                <span className="text-[10px] text-muted block uppercase tracking-wider font-bold">Profit Factor</span>
                <span className="text-base sm:text-lg font-mono font-bold text-foreground">
                  {activePairStats.profitFactor}
                </span>
              </div>

              <button
                type="button"
                onClick={() => handlePairFilterChange('')}
                className="px-3 py-1.5 rounded-xl border border-border bg-surface-muted hover:bg-surface-muted/80 text-xs font-semibold text-muted hover:text-foreground transition ml-auto md:ml-0"
              >
                Clear Pair Filter
              </button>
            </div>
          </div>
        </div>
      )}

      {/* All Traded Pairs Performance Strip (when no pair filter is selected) */}
      {!loading && !pairFilter && pairSummaries.length > 0 && (
        <div className="bg-surface p-4 rounded-2xl border border-border shadow-xs">
          <div className="flex items-center justify-between mb-3 px-1">
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-foreground uppercase tracking-wider">
                Performance by Pair
              </span>
              <span className="text-[11px] text-muted font-semibold bg-surface-muted px-2 py-0.5 rounded-full border border-border">
                {pairSummaries.length} {pairSummaries.length === 1 ? 'pair' : 'pairs'} traded
              </span>
            </div>
            <span className="text-[11px] text-muted hidden sm:inline">
              Click any pair to filter journal
            </span>
          </div>
          <div className="flex items-center gap-2.5 overflow-x-auto pb-1 scrollbar-thin">
            {pairSummaries.map((p) => (
              <button
                key={p.pair}
                type="button"
                onClick={() => handlePairFilterChange(p.pair)}
                className="shrink-0 flex items-center gap-3 px-3.5 py-2.5 rounded-xl bg-surface-muted/50 border border-border hover:border-emerald-500/40 hover:bg-surface-muted transition text-left group shadow-xs"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-xs text-foreground group-hover:text-emerald-400 transition-colors">
                      {p.pair}
                    </span>
                    <span className={`px-1.5 py-0.2 rounded text-[10px] font-bold border ${getWinRateBadge(p.winRate)}`}>
                      {p.winRate}% WR
                    </span>
                  </div>
                  <div className="text-[10px] text-muted mt-0.5">
                    {p.wins} positive · {p.losses} negative out of {p.total}
                  </div>
                </div>
                <div className="text-right pl-1">
                  <span className={`font-mono text-xs font-extrabold block ${getPnlColor(p.netPnl)}`}>
                    {p.netPnl > 0 ? '+' : ''}
                    {formatCurrency(p.netPnl, activeCurrency)}
                  </span>
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Main Trade Content Container */}
      {loading ? (
        <div className="space-y-3">
          <div className="hidden sm:block"><SkeletonTable rows={5} /></div>
          <div className="sm:hidden space-y-3">
            <SkeletonCard />
            <SkeletonCard />
            <SkeletonCard />
          </div>
        </div>
      ) : filteredTrades.length === 0 ? (
        <div className="bg-surface rounded-2xl border border-border p-12 text-center text-muted">
          <p className="text-sm font-medium">No trades found. Every journey starts with the first entry.</p>
        </div>
      ) : (
        <>
          {/* CARDS VIEW MODE */}
          {viewMode === 'cards' && (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredTrades.map((trade) => (
                <div 
                  key={trade.id} 
                  className="bg-surface border border-border rounded-2xl p-5 space-y-4 shadow-xs hover:border-emerald-500/30 transition-all flex flex-col justify-between"
                >
                  <div>
                    <div className="flex justify-between items-start mb-3">
                      <div>
                        <span className="text-lg font-black text-foreground">{trade.pair}</span>
                        <span className={`ml-2 px-2 py-0.5 rounded-md text-[10px] font-black uppercase ${
                          trade.direction === 'BUY' ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400' : 'bg-rose-500/15 text-rose-700 dark:text-rose-400'
                        }`}>
                          {trade.direction}
                        </span>
                      </div>
                      <TradeOutcomeBadge trade={trade} size="sm" />
                    </div>

                    <div className="grid grid-cols-2 gap-2.5 text-xs text-muted bg-surface-muted/50 p-3 rounded-xl">
                      <div className="min-w-0">
                        <span className="block text-[10px] uppercase font-bold text-muted">Date</span>
                        <span className="font-semibold text-foreground truncate block">{new Date(trade.entryTime || trade.createdAt).toLocaleDateString()}</span>
                      </div>
                      <div className="min-w-0">
                        <span className="block text-[10px] uppercase font-bold text-muted">P/L</span>
                        <span className={`font-mono font-bold truncate block ${
                          trade.profitLossAmount > 0 ? 'text-emerald-600 dark:text-emerald-400' : trade.profitLossAmount < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-muted'
                        }`}>
                          {formatCurrency(trade.profitLossAmount, trade.tradingAccount?.currency || 'USD', { signDisplay: 'always' })}
                        </span>
                      </div>
                      <div className="min-w-0">
                        <span className="block text-[10px] uppercase font-bold text-muted">R:R</span>
                        <span className="font-medium text-foreground truncate block">{formatRiskReward(trade.riskRewardRatio)}</span>
                      </div>
                      <div className="min-w-0">
                        <span className="block text-[10px] uppercase font-bold text-muted">Session</span>
                        <span className="font-medium text-foreground truncate block" title={getTradingSessionLabel(trade.session)}>
                          {getTradingSessionLabel(trade.session)}
                        </span>
                      </div>
                    </div>

                    {trade.notesBefore && (
                      <p className="text-xs text-muted italic line-clamp-2 mt-3 bg-surface-muted/30 p-2 rounded-lg">"{trade.notesBefore}"</p>
                    )}
                  </div>

                  <div className="flex items-center justify-between border-t border-border pt-3">
                    <div className="flex items-center gap-3 text-xs">
                      <Link to={`/trades/${trade.id}`} className="text-indigo-600 dark:text-indigo-400 hover:text-indigo-500 dark:hover:text-indigo-300 font-bold">Details</Link>
                      <Link to={`/trades/${trade.id}/edit`} className="text-emerald-600 dark:text-emerald-400 hover:text-emerald-500 dark:hover:text-emerald-300 font-bold">Edit</Link>
                    </div>
                    <button 
                      type="button" 
                      onClick={() => setTradePendingDelete(trade)} 
                      disabled={deletingTradeId === trade.id}
                      className="text-rose-600 dark:text-rose-400 hover:text-rose-500 dark:hover:text-rose-300 text-xs font-semibold"
                    >
                      {deletingTradeId === trade.id ? 'Deleting...' : 'Delete'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* COMPACT VIEW MODE */}
          {viewMode === 'compact' && (
            <div className="bg-surface rounded-2xl border border-border divide-y divide-border overflow-hidden shadow-xs">
              {filteredTrades.map((trade) => (
                <div key={trade.id} className="flex flex-col sm:flex-row sm:items-center justify-between p-3.5 hover:bg-surface-muted/40 transition-colors gap-3">
                  <div className="flex items-center gap-3">
                    <span className={`px-2 py-0.5 rounded-md text-[10px] font-black uppercase ${
                      trade.direction === 'BUY' ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400' : 'bg-rose-500/15 text-rose-700 dark:text-rose-400'
                    }`}>
                      {trade.direction}
                    </span>
                    <div>
                      <p className="font-bold text-sm text-foreground">{trade.pair}</p>
                      <p className="text-xs text-muted">{new Date(trade.entryTime || trade.createdAt).toLocaleDateString()}</p>
                    </div>
                  </div>

                  <div className="flex items-center justify-between sm:justify-end gap-4 sm:gap-6">
                    <TradeOutcomeBadge trade={trade} size="sm" />
                    <span className={`font-mono font-bold text-sm ${
                      trade.profitLossAmount > 0 ? 'text-emerald-600 dark:text-emerald-400' : trade.profitLossAmount < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-muted'
                    }`}>
                      {formatCurrency(trade.profitLossAmount, trade.tradingAccount?.currency || 'USD', { signDisplay: 'always' })}
                    </span>

                    <div className="flex items-center gap-2 text-xs">
                      <Link to={`/trades/${trade.id}`} className="text-indigo-600 dark:text-indigo-400 hover:text-indigo-500 dark:hover:text-indigo-300 font-semibold px-2 py-1 rounded-md hover:bg-surface-muted">Details</Link>
                      <Link to={`/trades/${trade.id}/edit`} className="text-emerald-600 dark:text-emerald-400 hover:text-emerald-500 dark:hover:text-emerald-300 font-semibold px-2 py-1 rounded-md hover:bg-surface-muted">Edit</Link>
                      <button 
                        type="button" 
                        onClick={() => setTradePendingDelete(trade)} 
                        disabled={deletingTradeId === trade.id}
                        className="text-rose-600 dark:text-rose-400 hover:text-rose-500 dark:hover:text-rose-300 font-semibold px-2 py-1 rounded-md hover:bg-surface-muted"
                      >
                        {deletingTradeId === trade.id ? 'Removing...' : 'Delete'}
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* TABLE VIEW MODE (DEFAULT) */}
          {viewMode === 'table' && (
            <>
              {/* Mobile Stacked Trade Cards (<640px) */}
              <div className="sm:hidden space-y-3">
                {filteredTrades.map((trade) => (
                  <div 
                    key={trade.id}
                    className="bg-surface border border-border rounded-2xl p-4 space-y-3 shadow-xs hover:border-border/80 transition-all"
                  >
                    <div className="flex justify-between items-center">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-base text-foreground">{trade.pair}</span>
                        <span className={`px-2 py-0.5 rounded-md text-[10px] font-black uppercase ${
                          trade.direction === 'BUY' ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400' : 'bg-rose-500/15 text-rose-700 dark:text-rose-400'
                        }`}>
                          {trade.direction}
                        </span>
                      </div>
                      <TradeOutcomeBadge trade={trade} size="sm" />
                    </div>

                    <div className="flex justify-between items-center text-xs text-muted border-t border-border/50 pt-2.5">
                      <div>
                        <span className="text-muted font-normal">Date: </span>
                        <span className="text-foreground font-semibold">{new Date(trade.entryTime || trade.createdAt).toLocaleDateString()}</span>
                      </div>
                      <div>
                        <span className="text-muted font-normal">P/L: </span>
                        <span className={`font-mono font-bold text-sm ${
                          trade.profitLossAmount > 0 ? 'text-emerald-600 dark:text-emerald-400' : trade.profitLossAmount < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-muted'
                        }`}>
                          {formatCurrency(trade.profitLossAmount, trade.tradingAccount?.currency || 'USD', { signDisplay: 'always' })}
                        </span>
                      </div>
                    </div>

                    <div className="flex justify-between items-center pt-1 border-t border-border/40">
                      <div className="flex gap-2 text-xs">
                        <Link to={`/trades/${trade.id}`} className="text-indigo-600 dark:text-indigo-400 font-semibold hover:underline">
                          Details
                        </Link>
                        <span className="text-border">•</span>
                        <Link to={`/trades/${trade.id}/edit`} className="text-emerald-600 dark:text-emerald-400 font-semibold hover:underline">
                          Edit
                        </Link>
                      </div>
                      
                      <button
                        type="button"
                        onClick={() => setTradePendingDelete(trade)}
                        disabled={deletingTradeId === trade.id}
                        className="text-rose-600 dark:text-rose-400 hover:text-rose-500 dark:hover:text-rose-300 text-xs font-semibold flex items-center gap-1"
                      >
                        <Trash2 size={13} />
                        <span>Delete</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              {/* Tablet & Desktop Full Interactive Table (≥640px) */}
              <div className="hidden sm:block bg-surface rounded-2xl border border-border overflow-hidden shadow-xs">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm whitespace-nowrap">
                    <thead className="bg-surface-muted/60 text-muted uppercase text-[11px] font-bold tracking-wider border-b border-border">
                      <tr>
                        <th className="px-6 py-3.5 font-bold">Pair / Dir</th>
                        <th className="px-6 py-3.5 font-bold">Date</th>
                        <th className="px-6 py-3.5 font-bold">Result</th>
                        <th className="px-6 py-3.5 font-bold">P/L</th>
                        <th className="px-6 py-3.5 font-bold">Status</th>
                        <th className="px-6 py-3.5 font-bold text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {filteredTrades.map((trade) => (
                        <tr key={trade.id} className="hover:bg-surface-muted/40 transition-colors group">
                          <td className="px-6 py-4">
                            <div className="font-bold text-foreground">{trade.pair}</div>
                            <div className={`text-xs font-bold ${trade.direction === 'BUY' ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                              {trade.direction}
                            </div>
                          </td>
                          <td className="px-6 py-4 text-muted text-xs">
                            {new Date(trade.entryTime || trade.createdAt).toLocaleDateString()}
                          </td>
                          <td className="px-6 py-4">
                            <TradeOutcomeBadge trade={trade} size="sm" />
                          </td>
                          <td className={`px-6 py-4 font-mono font-bold text-sm ${
                            trade.profitLossAmount > 0 ? 'text-emerald-600 dark:text-emerald-400' : trade.profitLossAmount < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-muted'
                          }`}>
                            {formatCurrency(trade.profitLossAmount, trade.tradingAccount?.currency || 'USD', { signDisplay: 'always' })}
                          </td>
                          <td className="px-6 py-4 text-muted text-xs font-medium">{trade.status}</td>
                          <td className="px-6 py-4 text-right">
                            <div className="flex items-center justify-end gap-3 text-xs">
                              <Link to={`/trades/${trade.id}`} className="text-indigo-600 dark:text-indigo-400 hover:text-indigo-500 dark:hover:text-indigo-300 font-semibold">
                                Details
                              </Link>
                              <Link to={`/trades/${trade.id}/edit`} className="text-emerald-600 dark:text-emerald-400 hover:text-emerald-500 dark:hover:text-emerald-300 font-semibold">
                                Edit
                              </Link>
                              <button
                                type="button"
                                onClick={() => setTradePendingDelete(trade)}
                                disabled={deletingTradeId === trade.id}
                                className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400 hover:text-rose-500 dark:hover:text-rose-300 disabled:opacity-50 font-semibold"
                              >
                                <Trash2 size={14} />
                                {deletingTradeId === trade.id ? 'Removing...' : 'Delete'}
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </>
      )}

      <DeleteTradeDialog
        trade={tradePendingDelete}
        isOpen={Boolean(tradePendingDelete)}
        isDeleting={Boolean(deletingTradeId)}
        onCancel={() => setTradePendingDelete(null)}
        onConfirm={deleteTrade}
      />

      <AiTradeCaptureModal
        isOpen={showAiCapture}
        onClose={() => setShowAiCapture(false)}
        onTradeSaved={() => fetchTrades()}
        initialAccountId={accountIdFilter || searchParams.get('accountId') || ''}
      />

      <ImportTradesModal
        defaultAccountId={searchParams.get('accountId')}
        isOpen={showImport}
        onClose={() => setShowImport(false)}
        onImportSuccess={fetchTrades}
      />
    </div>
  );
};

export default TradesList;
