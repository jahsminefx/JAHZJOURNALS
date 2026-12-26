import React from 'react';
import { LineChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis, CartesianGrid } from 'recharts';
import { formatCurrency } from '../../utils/dashboard';

const PerformanceCurveCard = ({
  equityCurve = [],
  capitalMetrics = {},
  curveMode = 'cumulative',
  setCurveMode,
  activeDatePreset = 'ALL',
  applyDatePreset,
  currency = 'USD',
}) => {
  const dataKey = curveMode === 'cumulative'
    ? 'cumulativeProfitLoss'
    : curveMode === 'percent'
      ? 'returnPercent'
      : 'accountBalance';

  const strokeColor = curveMode === 'cumulative'
    ? '#10b981'
    : curveMode === 'percent'
      ? '#0ea5e9'
      : '#6366f1';

  const modeLabel = curveMode === 'cumulative'
    ? 'Cumulative P/L'
    : curveMode === 'percent'
      ? 'Return % (TWR)'
      : 'Account Balance';

  return (
    <div className="min-w-0 rounded-2xl border border-border/80 bg-surface/90 p-5 sm:p-6 shadow-sm flex flex-col justify-between">
      <div className="min-w-0">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between mb-4">
          <div className="min-w-0">
            <h3 className="flex flex-wrap items-center gap-2 text-base sm:text-lg font-semibold tracking-tight text-foreground">
              Performance Curve
              <span className="whitespace-nowrap shrink-0 text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full border border-border bg-surface-muted text-muted">
                {curveMode === 'cumulative' ? 'Pure Trading P/L' : curveMode === 'percent' ? 'Growth %' : 'Real Capital Trajectory'}
              </span>
            </h3>
            <p className="text-xs text-muted mt-0.5">
              {curveMode === 'cumulative'
                ? 'Tracks realized trading edge independently of deposits/withdrawals.'
                : curveMode === 'percent'
                  ? 'Tracks time-weighted return (TWR %) adjusted for deposits, withdrawals, payouts & fees.'
                  : 'Tracks actual account balance over time (Opening + Deposits + Trading P/L - Outflows).'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-xl border border-border/80 bg-surface-muted/40 p-1 text-xs">
              <button
                type="button"
                onClick={() => setCurveMode('cumulative')}
                className={`rounded-lg px-2.5 py-1 text-xs font-medium transition cursor-pointer ${curveMode === 'cumulative' ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 font-semibold' : 'text-muted hover:text-foreground'}`}
              >
                P/L
              </button>
              <button
                type="button"
                onClick={() => setCurveMode('balance')}
                className={`rounded-lg px-2.5 py-1 text-xs font-medium transition cursor-pointer ${curveMode === 'balance' ? 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-400 font-semibold' : 'text-muted hover:text-foreground'}`}
              >
                Balance
              </button>
              <button
                type="button"
                onClick={() => setCurveMode('percent')}
                className={`rounded-lg px-2.5 py-1 text-xs font-medium transition cursor-pointer ${curveMode === 'percent' ? 'bg-sky-500/15 text-sky-700 dark:text-sky-400 font-semibold' : 'text-muted hover:text-foreground'}`}
              >
                % Return
              </button>
            </div>

            <div className="inline-flex rounded-xl border border-border/80 bg-surface-muted/40 p-1 text-[11px] font-semibold">
              {['7D', '30D', '90D', '1Y', 'ALL'].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => applyDatePreset(preset)}
                  className={`rounded-lg px-2 py-0.5 transition cursor-pointer ${activeDatePreset === preset ? 'bg-emerald-500 text-slate-950 shadow-sm' : 'text-muted hover:text-foreground'}`}
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Capital Summary Bar */}
        <div className="mb-5 p-3.5 rounded-xl border border-border/70 bg-surface-muted/60 space-y-2">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 2xl:grid-cols-5">
            <div className="min-w-0">
              <span className="block text-[10px] font-semibold uppercase tracking-wider text-muted">Opening + Deposits</span>
              <span className="block text-xs sm:text-sm font-bold font-mono tabular-nums break-all text-foreground">
                {formatCurrency(capitalMetrics.totalDeposits || 0, currency)}
              </span>
            </div>
            <div className="min-w-0">
              <span className="block text-[10px] font-semibold uppercase tracking-wider text-muted">Outflows (W/P/F)</span>
              <span className="block text-xs sm:text-sm font-bold font-mono tabular-nums break-all text-foreground">
                {formatCurrency(capitalMetrics.totalWithdrawals || 0, currency)}
              </span>
            </div>
            <div className="min-w-0">
              <span className="block text-[10px] font-semibold uppercase tracking-wider text-muted">Net Cash Flow</span>
              <span className={`block text-xs sm:text-sm font-bold font-mono tabular-nums break-all ${Number(capitalMetrics.netCashFlow || 0) >= 0 ? 'text-sky-700 dark:text-sky-300' : 'text-amber-700 dark:text-amber-300'}`}>
                {formatCurrency(capitalMetrics.netCashFlow || 0, currency)}
              </span>
            </div>
            <div className="min-w-0">
              <span className="block text-[10px] font-semibold uppercase tracking-wider text-muted">Trading P/L</span>
              <span className={`block text-xs sm:text-sm font-bold font-mono tabular-nums break-all ${Number(capitalMetrics.tradingPnl || 0) >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'}`}>
                {formatCurrency(capitalMetrics.tradingPnl || 0, currency)}
              </span>
            </div>
            <div className="min-w-0 col-span-2 sm:col-span-1">
              <span className="block text-[10px] font-semibold uppercase tracking-wider text-muted">Current Balance</span>
              <span className="block text-xs sm:text-sm font-bold font-mono tabular-nums break-all text-foreground">
                {formatCurrency(capitalMetrics.currentAccountBalance || 0, currency)}
              </span>
            </div>
          </div>
          {capitalMetrics.hasCashFlowTransactions && (
            <p className="border-t border-border/50 pt-2 text-[11px] text-muted">
              Cash flow breakdown: Deposits {formatCurrency(capitalMetrics.deposits || 0, currency)} · Withdrawals {formatCurrency(capitalMetrics.withdrawals || 0, currency)} · Payouts {formatCurrency(capitalMetrics.payouts || 0, currency)} · Fees {formatCurrency(capitalMetrics.fees || 0, currency)} · Adjustments {formatCurrency(capitalMetrics.adjustments || 0, currency)} (excluded from Trading P&amp;L).
            </p>
          )}
        </div>

        {equityCurve.length === 0 ? (
          <div className="flex h-72 items-center justify-center text-muted text-xs font-medium">No closed trades yet. Your equity curve will build over time.</div>
        ) : (
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={equityCurve} margin={{ top: 10, right: 10, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgb(var(--border))" strokeOpacity={0.7} vertical={false} />
                <XAxis dataKey="label" stroke="rgb(var(--muted-foreground))" axisLine={false} tickLine={false} hide />
                <YAxis stroke="rgb(var(--muted-foreground))" axisLine={false} tickLine={false} tick={{ fill: 'rgb(var(--muted-foreground))', fontSize: 11 }} />
                <Tooltip
                  contentStyle={{ backgroundColor: 'rgb(var(--surface-elevated))', borderColor: 'rgb(var(--border))', color: 'rgb(var(--foreground))', borderRadius: '0.75rem', fontSize: '12px' }}
                  labelFormatter={(label, payload) => {
                    const point = payload?.[0]?.payload;
                    const dateText = label ? String(label).slice(0, 10) : '';
                    if (point && Number(point.cashFlowDelta || 0) !== 0) {
                      const sign = Number(point.cashFlowDelta) > 0 ? '+' : '';
                      return `${dateText} · Cash flow ${sign}${formatCurrency(point.cashFlowDelta, currency)}`;
                    }
                    return dateText;
                  }}
                  formatter={(val, _name, item) => {
                    if (curveMode === 'percent') {
                      const funded = item?.payload?.totalFundedReturnPercent;
                      const formatted = `${Number(val || 0).toFixed(2)}%`;
                      return [funded !== undefined && funded !== null ? `${formatted} (Total Funded: ${Number(funded).toFixed(2)}%)` : formatted, modeLabel];
                    }
                    return [formatCurrency(val || 0, currency), modeLabel];
                  }}
                />
                <Line
                  type="monotone"
                  dataKey={dataKey}
                  stroke={strokeColor}
                  strokeWidth={2.5}
                  dot={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>
    </div>
  );
};

export default PerformanceCurveCard;
