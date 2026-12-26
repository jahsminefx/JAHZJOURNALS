import React, { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { X, ArrowUpRight, ArrowDownRight, BookOpen, ExternalLink } from 'lucide-react';
import { formatCurrency } from '../../utils/dashboard';

const DayTradesDrawer = ({ day, currency = 'USD', accountId = '', onClose }) => {
  useEffect(() => {
    if (!day) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [day, onClose]);

  if (!day) return null;

  const dailyReviewUrl = `/daily-review?date=${encodeURIComponent(day.date)}${accountId ? `&accountId=${encodeURIComponent(accountId)}` : ''}`;
  const trades = day.trades || [];

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label={`Trades on ${day.date}`}
      onClick={onClose}
    >
      <div
        className="flex h-full w-full max-w-md flex-col border-l border-border bg-surface shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">Daily Performance</p>
            <h3 className="text-lg font-bold font-mono text-foreground mt-0.5">{day.date}</h3>
          </div>
          <button
            type="button"
            aria-label="Close daily trades drawer"
            onClick={onClose}
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-border bg-surface-muted text-muted hover:text-foreground cursor-pointer"
          >
            <X size={16} />
          </button>
        </div>

        {/* Summary Metrics */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 border-b border-border/80 bg-surface-muted/40 px-5 py-4">
          <div>
            <span className="block text-[10px] font-semibold uppercase text-muted">Net P/L</span>
            <span className={`block text-sm font-bold font-mono tabular-nums ${day.pnl >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'}`}>
              {formatCurrency(day.pnl, currency)}
            </span>
          </div>
          <div>
            <span className="block text-[10px] font-semibold uppercase text-muted">Trades</span>
            <span className="block text-sm font-bold font-mono text-foreground">{day.tradeCount}</span>
          </div>
          <div>
            <span className="block text-[10px] font-semibold uppercase text-muted">Win Rate</span>
            <span className="block text-sm font-bold font-mono text-foreground">{Number(day.winRate || 0).toFixed(0)}%</span>
          </div>
          <div>
            <span className="block text-[10px] font-semibold uppercase text-muted">R-Multiple</span>
            <span className="block text-sm font-bold font-mono text-foreground">
              {day.rMultiple !== null && day.rMultiple !== undefined ? `${day.rMultiple > 0 ? '+' : ''}${Number(day.rMultiple).toFixed(2)}R` : 'N/A'}
            </span>
          </div>
        </div>

        <div className="px-5 py-2.5 border-b border-border/60 text-xs text-muted flex flex-wrap items-center gap-x-3 gap-y-1">
          <span><strong className="text-emerald-700 dark:text-emerald-400">{day.wins}W</strong></span>
          <span><strong className="text-rose-700 dark:text-rose-400">{day.losses}L</strong></span>
          <span><strong className="text-foreground">{day.breakevens}BE</strong></span>
          {Number(day.cashFlowDelta || 0) !== 0 && (
            <span className="font-mono text-[11px] text-sky-700 dark:text-sky-300">
              CF: {Number(day.cashFlowDelta) > 0 ? '+' : ''}{formatCurrency(day.cashFlowDelta, currency)}
            </span>
          )}
          {day.runningGainPercent !== null && day.runningGainPercent !== undefined ? (
            <span className="ml-auto font-mono text-[11px]">
              {day.runningGainPercent > 0 ? '+' : ''}{Number(day.runningGainPercent).toFixed(2)}% (TWR)
            </span>
          ) : day.initialGainPercent !== null && day.initialGainPercent !== undefined ? (
            <span className="ml-auto font-mono text-[11px]">
              {day.initialGainPercent > 0 ? '+' : ''}{Number(day.initialGainPercent).toFixed(2)}% (funded)
            </span>
          ) : null}
        </div>

        {/* Trade List */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-2.5">
          {trades.length === 0 ? (
            <p className="text-xs text-muted text-center py-8">No individual trade records returned for this day.</p>
          ) : (
            trades.map((trade) => {
              const isWin = trade.profitLossAmount > 0;
              const isLoss = trade.profitLossAmount < 0;
              return (
                <Link
                  key={trade.id}
                  to={`/trades/${trade.id}`}
                  className="flex items-center justify-between gap-3 rounded-xl border border-border/80 bg-background/60 p-3 hover:border-emerald-500/40 hover:bg-emerald-500/5 transition"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      {trade.direction === 'SELL' ? (
                        <ArrowDownRight size={14} className="text-rose-600 dark:text-rose-400 shrink-0" />
                      ) : (
                        <ArrowUpRight size={14} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
                      )}
                      <span className="text-sm font-bold font-mono text-foreground truncate">{trade.pair}</span>
                      <span className="rounded bg-surface-muted px-1.5 py-0.5 text-[10px] font-semibold text-muted">
                        {trade.direction}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-muted truncate">
                      {[trade.session, trade.strategyName, trade.setupName].filter(Boolean).join(' · ') || 'Closed execution'}
                    </p>
                  </div>

                  <div className="text-right shrink-0">
                    <p className={`text-sm font-bold font-mono tabular-nums ${
                      isWin ? 'text-emerald-700 dark:text-emerald-400' : isLoss ? 'text-rose-700 dark:text-rose-400' : 'text-foreground'
                    }`}>
                      {formatCurrency(trade.profitLossAmount, currency)}
                    </p>
                    {trade.rMultiple !== null && trade.rMultiple !== undefined && (
                      <p className="text-[10px] font-mono text-muted">
                        {trade.rMultiple > 0 ? '+' : ''}{Number(trade.rMultiple).toFixed(2)}R
                      </p>
                    )}
                  </div>
                </Link>
              );
            })
          )}
        </div>

        {/* Footer CTA */}
        <div className="border-t border-border p-4 bg-surface-muted/30">
          <Link
            to={dailyReviewUrl}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 px-4 py-2.5 text-xs font-bold text-slate-950 transition shadow-sm"
          >
            <BookOpen size={14} />
            <span>Open Daily Review for {day.date}</span>
            <ExternalLink size={12} />
          </Link>
        </div>
      </div>
    </div>
  );
};

export default DayTradesDrawer;
