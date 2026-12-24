import React from 'react';
import { Compass, ArrowUpRight, ArrowDownRight } from 'lucide-react';
import { formatCurrency } from '../../utils/dashboard';

const LongShortCard = ({ longShortMetrics = null, currency = 'USD' }) => {
  if (!longShortMetrics || (!longShortMetrics.longData && !longShortMetrics.shortData)) {
    return null;
  }

  return (
    <div className="rounded-2xl border border-border/80 bg-surface/90 p-5 sm:p-6 shadow-sm flex flex-col">
      <div className="flex items-center gap-2 mb-4 border-b border-border/70 pb-3">
        <Compass size={16} className="text-indigo-600 dark:text-indigo-400" />
        <h3 className="text-base font-semibold tracking-tight text-foreground">Long vs Short Execution Asymmetry</h3>
      </div>

      <div className="grid grid-cols-1 gap-4 flex-1">
        <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1 text-xs font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
              <ArrowUpRight size={15} /> Long (Buy) Trades
            </span>
            <span className="text-xs font-medium text-muted">
              {longShortMetrics.longData?.associatedTradeCount ?? longShortMetrics.longData?.totalTrades ?? 0} Executions
            </span>
          </div>
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="bg-surface p-2 rounded-xl border border-border/80">
              <span className="text-[10px] text-muted font-medium block uppercase">Win Rate</span>
              <span className="text-xs sm:text-sm font-bold font-mono text-foreground">{longShortMetrics.longData?.winRate || 0}%</span>
            </div>
            <div className="bg-surface p-2 rounded-xl border border-border/80">
              <span className="text-[10px] text-muted font-medium block uppercase">Net P/L</span>
              <span className={`text-xs sm:text-sm font-bold font-mono truncate block ${Number(longShortMetrics.longData?.netRealisedProfitLoss || 0) >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'}`}>
                {formatCurrency(longShortMetrics.longData?.netRealisedProfitLoss || 0, currency, { maximumFractionDigits: 0 })}
              </span>
            </div>
            <div className="bg-surface p-2 rounded-xl border border-border/80">
              <span className="text-[10px] text-muted font-medium block uppercase">PF</span>
              <span className="text-xs sm:text-sm font-bold font-mono text-foreground">{longShortMetrics.longData?.profitFactor ?? 'N/A'}</span>
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-rose-500/25 bg-rose-500/5 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1 text-xs font-semibold uppercase tracking-wider text-rose-700 dark:text-rose-400">
              <ArrowDownRight size={15} /> Short (Sell) Trades
            </span>
            <span className="text-xs font-medium text-muted">
              {longShortMetrics.shortData?.associatedTradeCount ?? longShortMetrics.shortData?.totalTrades ?? 0} Executions
            </span>
          </div>
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="bg-surface p-2 rounded-xl border border-border/80">
              <span className="text-[10px] text-muted font-medium block uppercase">Win Rate</span>
              <span className="text-xs sm:text-sm font-bold font-mono text-foreground">{longShortMetrics.shortData?.winRate || 0}%</span>
            </div>
            <div className="bg-surface p-2 rounded-xl border border-border/80">
              <span className="text-[10px] text-muted font-medium block uppercase">Net P/L</span>
              <span className={`text-xs sm:text-sm font-bold font-mono truncate block ${Number(longShortMetrics.shortData?.netRealisedProfitLoss || 0) >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'}`}>
                {formatCurrency(longShortMetrics.shortData?.netRealisedProfitLoss || 0, currency, { maximumFractionDigits: 0 })}
              </span>
            </div>
            <div className="bg-surface p-2 rounded-xl border border-border/80">
              <span className="text-[10px] text-muted font-medium block uppercase">PF</span>
              <span className="text-xs sm:text-sm font-bold font-mono text-foreground">{longShortMetrics.shortData?.profitFactor ?? 'N/A'}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default LongShortCard;
