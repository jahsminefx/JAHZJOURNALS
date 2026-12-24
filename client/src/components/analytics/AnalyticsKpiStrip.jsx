import React from 'react';
import { DollarSign, Award, TrendingUp, Target, BarChart2, Compass, Flame, CalendarDays } from 'lucide-react';
import { formatCurrency } from '../../utils/dashboard';

const AnalyticsKpiStrip = ({ summary = {}, streaksAndExtremes = null, drawdownMax = null, currency = 'USD' }) => {
  const netPnl = Number(summary.netRealisedProfitLoss || 0);
  const recoveryFactor = (drawdownMax && Number(drawdownMax) > 0)
    ? (netPnl / Number(drawdownMax)).toFixed(2)
    : null;

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3 sm:gap-4">
        <div className="rounded-2xl border border-border/80 bg-surface/90 p-4 shadow-sm flex flex-col justify-between min-w-0">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-muted">Net Realised P/L</span>
            <DollarSign size={15} className={netPnl >= 0 ? 'text-emerald-600 dark:text-emerald-400 shrink-0' : 'text-rose-600 dark:text-rose-400 shrink-0'} />
          </div>
          <div className="mt-3">
            <p className={`text-lg sm:text-xl font-bold font-mono tabular-nums tracking-tight truncate ${netPnl >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'}`}>
              {formatCurrency(netPnl, currency)}
            </p>
            <p className="mt-1 text-[11px] text-muted">{summary.closedTrades || 0} closed trades</p>
          </div>
        </div>

        <div className="rounded-2xl border border-border/80 bg-surface/90 p-4 shadow-sm flex flex-col justify-between min-w-0">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-muted">Win Rate</span>
            <Award size={15} className="text-sky-600 dark:text-sky-400 shrink-0" />
          </div>
          <div className="mt-3">
            <p className="text-lg sm:text-xl font-bold font-mono tabular-nums tracking-tight text-foreground">
              {Number(summary.winRate || 0).toFixed(1)}%
            </p>
            <p className="mt-1 text-[11px] text-muted">
              <span className="text-emerald-700 dark:text-emerald-400 font-semibold">{summary.winningTrades || 0}W</span> ·{' '}
              <span className="text-rose-700 dark:text-rose-400 font-semibold">{summary.losingTrades || 0}L</span> ·{' '}
              <span>{summary.breakEvenTrades || 0}BE</span>
            </p>
          </div>
        </div>

        <div className="rounded-2xl border border-border/80 bg-surface/90 p-4 shadow-sm flex flex-col justify-between min-w-0">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-muted">Profit Factor</span>
            <TrendingUp size={15} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
          </div>
          <div className="mt-3">
            <p className="text-lg sm:text-xl font-bold font-mono tabular-nums tracking-tight text-foreground">
              {summary?.profitFactor === null || summary?.profitFactor === undefined ? 'N/A' : Number(summary.profitFactor || 0).toFixed(2)}
            </p>
            <p className="mt-1 text-[11px] text-muted">Gross win / Gross loss</p>
          </div>
        </div>

        <div className="rounded-2xl border border-border/80 bg-surface/90 p-4 shadow-sm flex flex-col justify-between min-w-0">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-muted">Expectancy</span>
            <Target size={15} className="text-indigo-600 dark:text-indigo-400 shrink-0" />
          </div>
          <div className="mt-3">
            <p className="text-lg sm:text-xl font-bold font-mono tabular-nums tracking-tight text-foreground truncate">
              {formatCurrency(summary.expectancy || 0, currency)}
            </p>
            <p className="mt-1 text-[11px] text-muted">Expected / trade</p>
          </div>
        </div>

        <div className="rounded-2xl border border-border/80 bg-surface/90 p-4 shadow-sm flex flex-col justify-between min-w-0">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-muted">Avg Win / Loss</span>
            <BarChart2 size={15} className="text-muted shrink-0" />
          </div>
          <div className="mt-3">
            <p className="text-sm sm:text-base font-bold font-mono tabular-nums tracking-tight text-foreground truncate">
              <span className="text-emerald-700 dark:text-emerald-400">{formatCurrency(summary.averageWin || 0, currency, { maximumFractionDigits: 0 })}</span>
              <span className="text-muted font-normal text-xs"> / </span>
              <span className="text-rose-700 dark:text-rose-400">{formatCurrency(summary.averageLoss || 0, currency, { maximumFractionDigits: 0 })}</span>
            </p>
            <p className="mt-1 text-[11px] text-muted">Avg payout ratio</p>
          </div>
        </div>

        <div className="rounded-2xl border border-border/80 bg-surface/90 p-4 shadow-sm flex flex-col justify-between min-w-0">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-muted">Avg R:R</span>
            <Compass size={15} className="text-teal-600 dark:text-teal-400 shrink-0" />
          </div>
          <div className="mt-3">
            <p className="text-lg sm:text-xl font-bold font-mono tabular-nums tracking-tight text-foreground">
              {summary.averageRiskRewardRatio === null || summary.averageRiskRewardRatio === undefined ? 'N/A' : `1 : ${Number(summary.averageRiskRewardRatio || 0).toFixed(2)}`}
            </p>
            <p className="mt-1 text-[11px] text-muted">Planned R:R ratio</p>
          </div>
        </div>
      </div>

      {/* Compact Extremes & Streaks Ribbon */}
      {streaksAndExtremes && (summary.closedTrades > 0) && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 text-xs">
          <div className="rounded-xl border border-border/70 bg-surface-muted/40 px-3.5 py-2.5 flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-muted text-[11px]"><Flame size={13} className="text-emerald-600 dark:text-emerald-400" /> Best Streak</span>
            <strong className="font-mono text-emerald-700 dark:text-emerald-400">{streaksAndExtremes.longestWinStreak}W</strong>
          </div>
          <div className="rounded-xl border border-border/70 bg-surface-muted/40 px-3.5 py-2.5 flex items-center justify-between gap-2">
            <span className="text-muted text-[11px]">Worst Streak</span>
            <strong className="font-mono text-rose-700 dark:text-rose-400">{streaksAndExtremes.longestLossStreak}L</strong>
          </div>
          <div className="rounded-xl border border-border/70 bg-surface-muted/40 px-3.5 py-2.5 flex items-center justify-between gap-2 min-w-0">
            <span className="inline-flex items-center gap-1 text-muted text-[11px] truncate"><CalendarDays size={12} /> Best Day</span>
            <strong className="font-mono text-emerald-700 dark:text-emerald-400 truncate">
              {streaksAndExtremes.bestDay ? formatCurrency(streaksAndExtremes.bestDay.pnl, currency, { maximumFractionDigits: 0 }) : '—'}
            </strong>
          </div>
          <div className="rounded-xl border border-border/70 bg-surface-muted/40 px-3.5 py-2.5 flex items-center justify-between gap-2 min-w-0">
            <span className="text-muted text-[11px] truncate">Worst Day</span>
            <strong className="font-mono text-rose-700 dark:text-rose-400 truncate">
              {streaksAndExtremes.worstDay ? formatCurrency(streaksAndExtremes.worstDay.pnl, currency, { maximumFractionDigits: 0 }) : '—'}
            </strong>
          </div>
          <div className="rounded-xl border border-border/70 bg-surface-muted/40 px-3.5 py-2.5 flex items-center justify-between gap-2 col-span-2 sm:col-span-1">
            <span className="text-muted text-[11px]">Recovery Factor</span>
            <strong className="font-mono text-foreground">{recoveryFactor ?? 'N/A'}</strong>
          </div>
        </div>
      )}
    </div>
  );
};

export default AnalyticsKpiStrip;
