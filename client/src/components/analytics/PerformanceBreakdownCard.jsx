import React from 'react';
import { Link } from 'react-router-dom';
import { BarChart, Bar, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis, CartesianGrid } from 'recharts';
import { Lock, Sparkles } from 'lucide-react';
import { formatCurrency } from '../../utils/dashboard';

const LOCKED_COPY = {
  session: {
    title: 'Session Analytics (London, NY, Asian)',
    description: 'See which trading session actually generates your profits and where you lose discipline. Your session-tagged trades are saved and will populate immediately on upgrade.',
  },
  strategy: {
    title: 'Strategy & Setup Performance Matrix',
    description: 'Compare win rate, expectancy, and profit factor across every strategy you trade. Your tagged trades are saved and will populate immediately on upgrade.',
  },
  setup: {
    title: 'Strategy & Setup Performance Matrix',
    description: 'Pinpoint which exact setups drive your edge and which ones leak capital. Your tagged trades are saved and will populate immediately on upgrade.',
  },
};

const PerformanceBreakdownCard = ({
  groupOptions = [],
  groupBy,
  setGroupBy,
  groupedData = [],
  hasData = false,
  topPerformers = [],
  weakestPerformers = [],
  onSelectGroup = null,
  currency = 'USD',
  canViewDetailedAnalytics = true,
  lockedGroupIds = null,
}) => {
  const isGroupLocked = (id) => !canViewDetailedAnalytics && Boolean(lockedGroupIds?.has(id));
  const isCurrentGroupLocked = isGroupLocked(groupBy);
  const lockedInfo = LOCKED_COPY[groupBy] || LOCKED_COPY.strategy;

  return (
    <div className="min-w-0 rounded-2xl border border-border/80 bg-surface/90 p-5 sm:p-6 shadow-sm flex flex-col justify-between">
      <div className="min-w-0">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between mb-4">
          <div>
            <h3 className="text-base sm:text-lg font-semibold tracking-tight text-foreground">Performance Breakdown</h3>
            <p className="text-xs text-muted mt-0.5">Compare profitability across different execution dimensions.</p>
          </div>
          {isCurrentGroupLocked && (
            <span className="shrink-0 inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
              <Lock size={10} /> Starter
            </span>
          )}
        </div>

        <div className="flex max-w-full min-w-0 items-center gap-1.5 overflow-x-auto pb-3 mb-5 border-b border-border/70 scrollbar-none">
          {groupOptions.map((opt) => {
            const locked = isGroupLocked(opt.id);
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setGroupBy(opt.id)}
                className={`whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 min-h-[40px] sm:min-h-[34px] rounded-xl px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
                  groupBy === opt.id
                    ? 'bg-emerald-500 text-slate-950 font-semibold shadow-sm'
                    : 'border border-border/70 bg-surface text-muted hover:text-foreground hover:bg-surface-muted'
                }`}
              >
                <span>{opt.label}</span>
                {locked && <Lock size={11} className="shrink-0 opacity-80" />}
              </button>
            );
          })}
        </div>

        {isCurrentGroupLocked ? (
          <div className="flex h-64 flex-col items-center justify-center rounded-xl border border-dashed border-emerald-500/30 bg-emerald-500/5 px-6 text-center">
            <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
              <Lock size={18} />
            </div>
            <h4 className="text-sm font-bold text-foreground">{lockedInfo.title}</h4>
            <p className="mt-1.5 max-w-md text-xs leading-relaxed text-muted">{lockedInfo.description}</p>
            <Link
              to="/pricing"
              className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-bold text-slate-950 transition hover:bg-emerald-400"
            >
              <Sparkles size={12} />
              <span>Upgrade to Starter to Unlock</span>
            </Link>
          </div>
        ) : !hasData ? (
          <div className="flex h-64 items-center justify-center text-muted text-xs font-medium">
            No records found for current dimension filters.
          </div>
        ) : (
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={groupedData.slice(0, 12)} margin={{ top: 10, right: 10, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgb(var(--border))" strokeOpacity={0.7} vertical={false} />
                <XAxis dataKey="label" stroke="rgb(var(--muted-foreground))" axisLine={false} tickLine={false} tick={{ fill: 'rgb(var(--muted-foreground))', fontSize: 11 }} />
                <YAxis stroke="rgb(var(--muted-foreground))" axisLine={false} tickLine={false} tick={{ fill: 'rgb(var(--muted-foreground))', fontSize: 11 }} />
                <Tooltip
                  contentStyle={{ backgroundColor: 'rgb(var(--surface-elevated))', borderColor: 'rgb(var(--border))', color: 'rgb(var(--foreground))', borderRadius: '0.75rem', fontSize: '12px' }}
                  formatter={(val) => [formatCurrency(val || 0, currency), 'Net P/L']}
                />
                <Bar dataKey="netRealisedProfitLoss" radius={[6, 6, 0, 0]}>
                  {groupedData.slice(0, 12).map((entry, index) => (
                    <Cell key={`cell-${index}`} fill={Number(entry.netRealisedProfitLoss || 0) >= 0 ? '#10b981' : '#ef4444'} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      {!isCurrentGroupLocked && hasData && (topPerformers.length > 0 || weakestPerformers.length > 0) && (
        <div className="mt-6 pt-4 border-t border-border/70 grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="min-w-0">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-400 block mb-2">
              Top Performers ({groupBy})
            </span>
            <div className="space-y-1.5">
              {topPerformers.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => onSelectGroup && onSelectGroup(item.key)}
                  className="w-full flex items-center justify-between gap-2 text-xs rounded-xl bg-emerald-500/8 px-3 py-2 border border-emerald-500/20 hover:bg-emerald-500/15 transition cursor-pointer text-left"
                >
                  <span className="font-medium text-foreground truncate min-w-0">{item.label}</span>
                  <span className="font-bold font-mono tabular-nums shrink-0 text-emerald-700 dark:text-emerald-400">
                    {formatCurrency(item.netRealisedProfitLoss, currency)}
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div className="min-w-0">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-rose-700 dark:text-rose-400 block mb-2">
              Weakest Performers ({groupBy})
            </span>
            <div className="space-y-1.5">
              {weakestPerformers.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => onSelectGroup && onSelectGroup(item.key)}
                  className="w-full flex items-center justify-between gap-2 text-xs rounded-xl bg-rose-500/8 px-3 py-2 border border-rose-500/20 hover:bg-rose-500/15 transition cursor-pointer text-left"
                >
                  <span className="font-medium text-foreground truncate min-w-0">{item.label}</span>
                  <span className="font-bold font-mono tabular-nums shrink-0 text-rose-700 dark:text-rose-400">
                    {formatCurrency(item.netRealisedProfitLoss, currency)}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default PerformanceBreakdownCard;
