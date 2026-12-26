import React, { useMemo, useState } from 'react';
import AnalyticsTooltip from './AnalyticsTooltip';
import { formatCurrency } from '../../utils/dashboard';

const MONTH_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const formatSignedPercent = (value) => {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return '-';
  const num = Number(value);
  const sign = num > 0 ? '+' : '';
  return `${sign}${num.toFixed(2)}%`;
};

const getCellClasses = (value) => {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) {
    return 'bg-surface-muted/50 border-border/60 text-muted/60';
  }
  const num = Number(value);
  if (num > 0) {
    return 'bg-emerald-500/12 dark:bg-emerald-500/15 border-emerald-500/35 text-emerald-700 dark:text-emerald-400';
  }
  if (num < 0) {
    return 'bg-rose-500/12 dark:bg-rose-500/15 border-rose-500/35 text-rose-700 dark:text-rose-400';
  }
  return 'bg-surface-muted/70 border-border/80 text-foreground';
};

const RadioPill = ({ checked, onClick, label, tooltip }) => (
  <span className="inline-flex items-center gap-1">
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      onClick={onClick}
      className="inline-flex items-center gap-2 rounded-lg py-1 pr-1 text-xs font-medium transition-colors cursor-pointer min-h-[32px] focus:outline-none focus:ring-2 focus:ring-sky-500/40"
    >
      <span
        className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border transition-colors ${
          checked
            ? 'border-sky-500 bg-sky-500/15'
            : 'border-border bg-surface hover:border-muted'
        }`}
      >
        {checked && <span className="h-1.5 w-1.5 rounded-full bg-sky-500 dark:bg-sky-400" />}
      </span>
      <span className={checked ? 'text-foreground font-semibold' : 'text-muted hover:text-foreground'}>
        {label}
      </span>
    </button>
    {tooltip && <AnalyticsTooltip text={tooltip} label={`About ${label}`} align="left" size={13} />}
  </span>
);

const MonthlyPerformanceMatrix = ({
  data = null,
  currency = 'USD',
  loading = false,
  error = null,
  onRetry = null,
  onSelectMonth = null,
}) => {
  const [gainMode, setGainMode] = useState('accum'); // 'accum' | 'overall'
  const [manualBasis, setManualBasis] = useState(null); // null => auto
  const balanceBasis = manualBasis ?? (data?.hasCashFlowEvents ? 'current' : 'initial');
  const setBalanceBasis = (next) => setManualBasis(next);
  const fundedBasisAmount = Number(data?.totalFunded ?? data?.initialBalance ?? 0);
  const openingAmount = Number(data?.initialBalance ?? 0);
  const addedDepositsAmount = Number(data?.totalDepositsAdded ?? Math.max(0, fundedBasisAmount - openingAmount));

  const valueKey = useMemo(() => {
    if (gainMode === 'accum' && balanceBasis === 'initial') return 'accumInitialPct';
    if (gainMode === 'accum' && balanceBasis === 'current') return 'accumCurrentPct';
    if (gainMode === 'overall' && balanceBasis === 'initial') return 'overallInitialPct';
    return 'overallCurrentPct';
  }, [gainMode, balanceBasis]);

  const rows = data?.rows || [];
  const totals = data?.totals || null;
  const totalVal = totals ? totals[valueKey] : null;
  const hasAnyTrades = Boolean(totals?.hasTrades);

  return (
    <section className="space-y-3" aria-labelledby="monthly-perf-heading">
      <div className="flex items-center gap-1.5">
        <h2 id="monthly-perf-heading" className="text-base sm:text-lg font-bold tracking-tight text-foreground">
          Performance by month
        </h2>
        <AnalyticsTooltip
          align="left"
          label="About Performance by month"
          text="Monthly percentage returns across every calendar year containing closed trades (in your account timezone). Click any active month cell to jump the Performance Calendar directly to that month."
        />
      </div>

      <div className="rounded-2xl border border-border/80 bg-surface p-4 sm:p-5 shadow-sm space-y-4">
        {/* Controls Row */}
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2" role="radiogroup" aria-label="Gain calculation mode">
            <RadioPill
              checked={gainMode === 'accum'}
              onClick={() => setGainMode('accum')}
              label="Accum. Sessions Gains %"
              tooltip="Additive sum of each trading day's percentage return during the month. Ideal for prop-firm daily tracking."
            />
            <RadioPill
              checked={gainMode === 'overall'}
              onClick={() => setGainMode('overall')}
              label="Overall Gain %"
              tooltip="Period net return divided by the active balance basis. YTD and Total compound cleanly across periods in Current Balance mode."
            />
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-2" role="radiogroup" aria-label="Balance basis">
            <RadioPill
              checked={balanceBasis === 'initial'}
              onClick={() => setBalanceBasis('initial')}
              label="Total Funded"
              tooltip="Uses your opening balance plus all subsequent deposits as the denominator so later top-ups don't inflate profit %."
            />
            <RadioPill
              checked={balanceBasis === 'current'}
              onClick={() => setBalanceBasis('current')}
              label="Running Capital (TWR)"
              tooltip="Time-Weighted Return: adjusts your balance at every deposit, withdrawal, payout, fee, and adjustment so cash flows never fake profits or losses."
            />
          </div>
        </div>

        {loading ? (
          <div className="space-y-2 py-4">
            <div className="h-9 rounded-lg bg-surface-muted animate-pulse" />
            <div className="h-11 rounded-lg bg-surface-muted animate-pulse" />
          </div>
        ) : error ? (
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/5 p-4 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between gap-3">
            <span>{error}</span>
            {onRetry && (
              <button
                type="button"
                onClick={onRetry}
                className="rounded-lg border border-rose-500/40 px-3 py-1.5 font-semibold hover:bg-rose-500/10 cursor-pointer shrink-0"
              >
                Retry
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Matrix Grid */}
            <div className="overflow-x-auto pb-1 -mx-1 px-1">
              <div className="min-w-[820px] space-y-2">
                {/* Header Row */}
                <div className="grid grid-cols-[68px_repeat(12,minmax(56px,1fr))_72px] gap-1.5">
                  <div className="h-9 rounded-lg border border-border/60 bg-surface-muted/40" aria-hidden="true" />
                  {MONTH_LABELS.map((label) => (
                    <div
                      key={label}
                      className="flex h-9 items-center justify-center rounded-lg border border-border/70 bg-surface-muted/60 text-xs font-bold text-foreground"
                    >
                      {label}
                    </div>
                  ))}
                  <div className="flex h-9 items-center justify-center rounded-lg border border-border/80 bg-surface-muted text-xs font-bold text-foreground">
                    YTD
                  </div>
                </div>

                {/* Year Rows */}
                {rows.map((row) => {
                  const ytdVal = row.ytd?.[valueKey];
                  return (
                    <div key={row.year} className="grid grid-cols-[68px_repeat(12,minmax(56px,1fr))_72px] gap-1.5">
                      <div className="sticky left-0 z-10 flex h-11 items-center justify-center rounded-lg border border-border/80 bg-surface-muted text-xs font-bold font-mono text-foreground shadow-sm">
                        {row.year}
                      </div>

                      {row.months.map((m) => {
                        const val = m[valueKey];
                        const title = m.hasTrades
                          ? `${m.label} ${row.year}: ${formatSignedPercent(val)} | ${formatCurrency(m.pnl, currency, { signDisplay: 'always' })} | ${m.tradeCount} trade${m.tradeCount === 1 ? '' : 's'} (${m.wins}W/${m.losses}L/${m.breakevens}BE)`
                          : `${m.label} ${row.year}: No closed trades`;
                        return (
                          <button
                            key={m.month}
                            type="button"
                            disabled={!m.hasTrades || !onSelectMonth}
                            title={title}
                            onClick={() => m.hasTrades && onSelectMonth && onSelectMonth(row.year, m.month)}
                            className={`flex h-11 items-center justify-center rounded-lg border text-[11px] font-bold font-mono tabular-nums transition ${getCellClasses(val)} ${
                              m.hasTrades && onSelectMonth ? 'cursor-pointer hover:brightness-110 hover:scale-[1.02]' : 'cursor-default'
                            }`}
                          >
                            {formatSignedPercent(val)}
                          </button>
                        );
                      })}

                      <div
                        title={row.ytd?.hasTrades
                          ? `${row.year} YTD: ${formatSignedPercent(ytdVal)} | ${formatCurrency(row.ytd.pnl, currency, { signDisplay: 'always' })} | ${row.ytd.tradeCount} trades`
                          : `${row.year} YTD: No closed trades`}
                        className={`flex h-11 items-center justify-center rounded-lg border text-[11px] font-extrabold font-mono tabular-nums ${getCellClasses(ytdVal)}`}
                      >
                        {formatSignedPercent(ytdVal)}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Bottom Total Row */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <p className="text-[11px] text-muted">
                {hasAnyTrades
                  ? (balanceBasis === 'initial'
                    ? (data?.hasCashFlowEvents && addedDepositsAmount > 0
                      ? `Basis: Total Funded (${formatCurrency(fundedBasisAmount, currency)} = Opening ${formatCurrency(openingAmount, currency)} + Deposits ${formatCurrency(addedDepositsAmount, currency)}) · ${totals.tradeCount} closed trade${totals.tradeCount === 1 ? '' : 's'}`
                      : `Basis: Total Funded (${formatCurrency(fundedBasisAmount, currency)}) · ${totals.tradeCount} closed trade${totals.tradeCount === 1 ? '' : 's'}`)
                    : `Basis: Running Capital (TWR — deposits, withdrawals, payouts & fees excluded from P/L) · ${totals.tradeCount} closed trade${totals.tradeCount === 1 ? '' : 's'}`)
                  : 'Close your first trade to populate monthly returns.'}
              </p>

              <div className="flex items-center gap-2 ml-auto">
                <div className="flex h-10 min-w-[108px] items-center justify-center rounded-lg border border-border/80 bg-surface-muted px-4 text-xs font-bold text-foreground">
                  Total
                </div>
                <div
                  className={`flex h-10 min-w-[82px] items-center justify-center rounded-lg border px-3 text-xs font-extrabold font-mono tabular-nums ${getCellClasses(totalVal)}`}
                >
                  {totalVal === null || totalVal === undefined ? '-' : `${Number(totalVal) > 0 ? '+' : ''}${Number(totalVal).toFixed(2)}%`}
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </section>
  );
};

export default MonthlyPerformanceMatrix;
