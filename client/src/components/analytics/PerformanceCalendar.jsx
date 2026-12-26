import React, { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { FormSelect } from '../common/CustomSelect';
import AnalyticsTooltip from './AnalyticsTooltip';
import { formatCurrency } from '../../utils/dashboard';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const METRIC_OPTIONS = [
  { id: 'profit', label: 'Profit / Loss' },
  { id: 'gain', label: 'Gain %' },
  { id: 'rMultiple', label: 'R-Multiple' },
  { id: 'trades', label: 'Trade Count' },
];

const formatDayMetric = (day, metric, basis, currency) => {
  if (!day?.hasTrades) return null;
  if (metric === 'profit') {
    return formatCurrency(day.pnl, currency, { signDisplay: day.pnl < 0 ? 'auto' : 'auto' });
  }
  if (metric === 'gain') {
    const val = basis === 'current' ? day.runningGainPercent : day.initialGainPercent;
    if (val === null || val === undefined) return '—';
    return `${val > 0 ? '+' : ''}${Number(val).toFixed(2)}%`;
  }
  if (metric === 'rMultiple') {
    if (day.rMultiple === null || day.rMultiple === undefined) return 'N/A';
    return `${day.rMultiple > 0 ? '+' : ''}${Number(day.rMultiple).toFixed(2)}R`;
  }
  return `${day.tradeCount} ${day.tradeCount === 1 ? 'trade' : 'trades'}`;
};

const getOutcomeValue = (day, metric, basis) => {
  if (!day?.hasTrades) return 0;
  if (metric === 'rMultiple') return day.rMultiple ?? 0;
  if (metric === 'gain') return (basis === 'current' ? day.runningGainPercent : day.initialGainPercent) ?? 0;
  if (metric === 'trades') return day.pnl;
  return day.pnl;
};

const getCellTone = (day, metric, basis, inMonth = true) => {
  if (!inMonth) {
    if (day?.hasTrades) {
      return 'bg-surface-muted/50 border-border/50 text-muted/75 hover:border-border';
    }
    return 'bg-surface-muted/35 border-border/40 text-muted/50';
  }
  if (!day?.hasTrades) {
    return 'bg-background/70 dark:bg-background/60 border-border/70 text-foreground/80';
  }
  const val = getOutcomeValue(day, metric, basis);
  if (val > 0) {
    return 'bg-emerald-500/12 dark:bg-emerald-500/15 border-emerald-500/45 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/20';
  }
  if (val < 0) {
    return 'bg-rose-500/12 dark:bg-rose-500/15 border-rose-500/45 text-rose-700 dark:text-rose-400 hover:bg-rose-500/20';
  }
  return 'bg-surface-muted/80 border-border text-foreground hover:bg-surface-muted';
};

const getValueTextTone = (day, metric, basis, inMonth = true) => {
  if (!inMonth) return 'text-muted/80';
  const val = getOutcomeValue(day, metric, basis);
  if (val > 0) return 'text-emerald-700 dark:text-emerald-400';
  if (val < 0) return 'text-rose-700 dark:text-rose-400';
  return 'text-foreground';
};

const RadioDot = ({ checked, onClick, label }) => (
  <button
    type="button"
    role="radio"
    aria-checked={checked}
    onClick={onClick}
    className="inline-flex items-center gap-2 rounded-lg py-1 text-xs font-medium cursor-pointer min-h-[32px] focus:outline-none focus:ring-2 focus:ring-sky-500/40"
  >
    <span className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
      checked ? 'border-sky-500 bg-sky-500/15' : 'border-border bg-surface'
    }`}>
      {checked && <span className="h-1.5 w-1.5 rounded-full bg-sky-500 dark:bg-sky-400" />}
    </span>
    <span className={checked ? 'text-foreground font-semibold' : 'text-muted hover:text-foreground'}>{label}</span>
  </button>
);

const PerformanceCalendar = ({
  data = null,
  year,
  month,
  view = 'month',
  currency = 'USD',
  loading = false,
  error = null,
  onRetry = null,
  onChangeMonth,
  onChangeYear,
  onChangeView,
  onSelectDay,
}) => {
  const [metric, setMetric] = useState('profit');
  const [manualBasis, setManualBasis] = useState(null); // null => auto
  const basis = manualBasis ?? (data?.hasCashFlowEvents ? 'current' : 'initial');
  const setBasis = (next) => setManualBasis(next);

  const gridDays = data?.gridDays || [];
  const yearMonths = data?.yearMonths || [];
  const monthSummary = data?.monthSummary || null;

  const metricLabel = useMemo(() => {
    if (metric === 'profit') return `${currency} Profit`;
    return METRIC_OPTIONS.find((m) => m.id === metric)?.label || 'Profit / Loss';
  }, [metric, currency]);

  const handlePrevMonth = () => {
    if (month === 1) {
      onChangeYear(year - 1);
      onChangeMonth(12);
    } else {
      onChangeMonth(month - 1);
    }
  };

  const handleNextMonth = () => {
    if (month === 12) {
      onChangeYear(year + 1);
      onChangeMonth(1);
    } else {
      onChangeMonth(month + 1);
    }
  };

  return (
    <section className="space-y-3" aria-labelledby="perf-calendar-heading">
      <div className="flex items-center gap-1.5">
        <h2 id="perf-calendar-heading" className="text-base sm:text-lg font-bold tracking-tight text-foreground">
          Performance calendar
        </h2>
        <AnalyticsTooltip
          align="left"
          label="About Performance calendar"
          text="Inspect daily trading results in Month view or spot seasonal consistency across all 12 months in Year view. Tap any active day to open the trade breakdown and jump to its Daily Review."
        />
      </div>

      <div className="rounded-2xl border border-border/80 bg-surface p-4 sm:p-5 shadow-sm space-y-4">
        {/* Top Row: Metric Selector & Balance Basis */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="w-full sm:w-44">
            <FormSelect
              aria-label="Calendar metric"
              value={metric}
              onChange={(e) => setMetric(e.target.value)}
              className="w-full rounded-xl border border-border bg-surface-muted px-3 py-2 text-xs font-semibold text-foreground focus:border-sky-500 focus:outline-none"
            >
              <option value="profit">{currency} Profit</option>
              <option value="gain">Gain %</option>
              <option value="rMultiple">R-Multiple</option>
              <option value="trades">Trade Count</option>
            </FormSelect>
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-2" role="radiogroup" aria-label="Calendar balance basis">
            <span className="inline-flex items-center gap-1">
              <RadioDot checked={basis === 'initial'} onClick={() => setBasis('initial')} label="Total Funded" />
              <AnalyticsTooltip
                text="Uses Opening Balance plus all deposits as the denominator so later top-ups don't inflate % gains."
                label="About Total Funded"
                align="right"
                size={13}
              />
            </span>
            <span className="inline-flex items-center gap-1">
              <RadioDot checked={basis === 'current'} onClick={() => setBasis('current')} label="Running Capital (TWR)" />
              <AnalyticsTooltip
                text="Time-Weighted Return: replays deposits, withdrawals, payouts, fees & adjustments into your capital base before each trade."
                label="About Running Capital (TWR)"
                align="right"
                size={13}
              />
            </span>
          </div>
        </div>

        {/* Navigation Row: Month/Year steppers & View Switcher */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-3">
            {view === 'month' && (
              <div className="inline-flex items-center gap-1">
                <button
                  type="button"
                  aria-label="Previous month"
                  onClick={handlePrevMonth}
                  className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-transparent text-muted hover:border-border hover:bg-surface-muted hover:text-foreground transition cursor-pointer"
                >
                  <ChevronLeft size={16} />
                </button>
                <span className="min-w-[100px] text-center text-sm sm:text-base font-bold text-foreground">
                  {MONTH_NAMES[(month - 1) % 12]}
                </span>
                <button
                  type="button"
                  aria-label="Next month"
                  onClick={handleNextMonth}
                  className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-transparent text-muted hover:border-border hover:bg-surface-muted hover:text-foreground transition cursor-pointer"
                >
                  <ChevronRight size={16} />
                </button>
              </div>
            )}

            <div className="inline-flex items-center gap-1">
              <button
                type="button"
                aria-label="Previous year"
                onClick={() => onChangeYear(year - 1)}
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-transparent text-muted hover:border-border hover:bg-surface-muted hover:text-foreground transition cursor-pointer"
              >
                <ChevronLeft size={16} />
              </button>
              <span className="min-w-[54px] text-center text-sm sm:text-base font-bold font-mono text-foreground">
                {year}
              </span>
              <button
                type="button"
                aria-label="Next year"
                onClick={() => onChangeYear(year + 1)}
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-transparent text-muted hover:border-border hover:bg-surface-muted hover:text-foreground transition cursor-pointer"
              >
                <ChevronRight size={16} />
              </button>
            </div>

            {view === 'month' && monthSummary && monthSummary.tradeCount > 0 && (
              <span className="inline-flex items-center gap-2 rounded-full border border-border bg-surface-muted/70 px-3 py-1 text-[11px] font-medium text-muted">
                <span>{monthSummary.tradeCount} trades</span>
                <span className="text-border">·</span>
                <span className={`font-mono font-bold ${monthSummary.pnl >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'}`}>
                  {formatCurrency(monthSummary.pnl, currency)}
                </span>
              </span>
            )}
          </div>

          <div className="inline-flex self-start sm:self-auto rounded-xl border border-border bg-surface-muted/60 p-1 text-xs" role="group" aria-label="Calendar view">
            <button
              type="button"
              onClick={() => onChangeView('month')}
              className={`min-h-[34px] rounded-lg px-3 py-1 font-semibold transition cursor-pointer ${
                view === 'month' ? 'bg-surface text-foreground shadow-sm border border-border/70' : 'text-muted hover:text-foreground'
              }`}
            >
              Month
            </button>
            <button
              type="button"
              onClick={() => onChangeView('year')}
              className={`min-h-[34px] rounded-lg px-3 py-1 font-semibold transition cursor-pointer ${
                view === 'year' ? 'bg-surface text-foreground shadow-sm border border-border/70' : 'text-muted hover:text-foreground'
              }`}
            >
              Year
            </button>
          </div>
        </div>

        {/* Body */}
        {loading ? (
          <div className="grid grid-cols-7 gap-2 py-2">
            {Array.from({ length: view === 'year' ? 14 : 35 }).map((_, i) => (
              <div key={i} className="h-16 sm:h-20 rounded-xl bg-surface-muted animate-pulse" />
            ))}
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
        ) : view === 'month' ? (
          <div className="space-y-1.5">
            {/* Weekday Headers */}
            <div className="grid grid-cols-7 gap-1 sm:gap-2 text-center text-[11px] font-bold text-muted pb-1">
              {WEEKDAYS.map((wd) => (
                <div key={wd}>{wd}</div>
              ))}
            </div>

            {/* 42-cell Mon–Sun Grid */}
            <div className="grid grid-cols-7 gap-1 sm:gap-2">
              {gridDays.map((day) => {
                const formattedValue = formatDayMetric(day, metric, basis, currency);
                const clickable = day.hasTrades && Boolean(onSelectDay);
                const tone = getCellTone(day, metric, basis, day.inMonth);
                const valTone = getValueTextTone(day, metric, basis, day.inMonth);
                const ariaLabel = day.hasTrades
                  ? `${day.date}: ${day.tradeCount} trade${day.tradeCount === 1 ? '' : 's'}, ${formattedValue} (${metricLabel})`
                  : `${day.date}: No trades`;

                return (
                  <button
                    key={day.date}
                    type="button"
                    disabled={!clickable}
                    aria-label={ariaLabel}
                    onClick={() => clickable && onSelectDay(day)}
                    className={`group relative flex min-h-[58px] sm:min-h-[84px] md:min-h-[92px] flex-col justify-between rounded-xl border p-1.5 sm:p-2.5 text-left transition ${tone} ${
                      clickable ? 'cursor-pointer focus:outline-none focus:ring-2 focus:ring-emerald-500/50' : 'cursor-default'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-1 w-full">
                      <span className={`hidden sm:inline text-[10px] font-medium ${day.inMonth ? 'text-muted' : 'text-muted/60'}`}>
                        {day.hasTrades ? `${day.tradeCount} ${day.tradeCount === 1 ? 'trade' : 'trades'}` : ''}
                      </span>
                      <span className={`ml-auto text-[11px] sm:text-xs font-bold font-mono leading-none ${
                        day.inMonth ? 'text-foreground' : 'text-muted/60'
                      }`}>
                        {day.day}
                      </span>
                    </div>

                    {day.hasTrades && (
                      <div className="mt-auto w-full space-y-0.5">
                        <span className="sm:hidden block text-[9px] font-semibold text-muted leading-none">
                          {day.tradeCount}t
                        </span>
                        <span className={`block text-[10px] sm:text-xs font-bold font-mono tabular-nums truncate ${valTone}`}>
                          {formattedValue}
                        </span>
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          /* 12-Month Year View */
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5">
            {yearMonths.map((ym) => {
              const mVal = metric === 'profit'
                ? (ym.tradeCount > 0 ? formatCurrency(ym.pnl, currency) : '-')
                : metric === 'gain'
                  ? ((basis === 'current' ? ym.runningGainPercent : ym.initialGainPercent) !== null
                    ? `${(basis === 'current' ? ym.runningGainPercent : ym.initialGainPercent) > 0 ? '+' : ''}${(basis === 'current' ? ym.runningGainPercent : ym.initialGainPercent).toFixed(2)}%`
                    : '-')
                  : metric === 'rMultiple'
                    ? (ym.rMultiple !== null ? `${ym.rMultiple > 0 ? '+' : ''}${ym.rMultiple.toFixed(2)}R` : '-')
                    : (ym.tradeCount > 0 ? `${ym.tradeCount}t` : '-');

              return (
                <div
                  key={ym.month}
                  className="rounded-xl border border-border/80 bg-background/50 p-3 space-y-2.5 flex flex-col"
                >
                  <button
                    type="button"
                    onClick={() => {
                      onChangeMonth(ym.month);
                      onChangeView('month');
                    }}
                    className="flex items-center justify-between gap-2 text-left hover:opacity-80 cursor-pointer"
                  >
                    <span className="text-xs font-bold text-foreground">{ym.label} {year}</span>
                    <span className={`text-[11px] font-bold font-mono tabular-nums ${
                      ym.tradeCount === 0
                        ? 'text-muted/60'
                        : ym.pnl > 0
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : ym.pnl < 0
                            ? 'text-rose-700 dark:text-rose-400'
                            : 'text-foreground'
                    }`}>
                      {mVal}
                    </span>
                  </button>

                  <div className="grid grid-cols-7 gap-1">
                    {Array.from({ length: ym.startOffset }).map((_, padIdx) => (
                      <span key={`pad-${padIdx}`} className="aspect-square" />
                    ))}
                    {ym.days.map((d) => {
                      const dotTone = !d.hasTrades
                        ? 'bg-surface-muted/60 text-muted/60 border-border/40'
                        : d.pnl > 0
                          ? 'bg-emerald-500/25 border-emerald-500/50 text-emerald-800 dark:text-emerald-300 font-bold'
                          : d.pnl < 0
                            ? 'bg-rose-500/25 border-rose-500/50 text-rose-800 dark:text-rose-300 font-bold'
                            : 'bg-surface-muted border-border text-foreground font-bold';
                      return (
                        <button
                          key={d.date}
                          type="button"
                          disabled={!d.hasTrades}
                          title={d.hasTrades ? `${d.date}: ${d.tradeCount} trade${d.tradeCount === 1 ? '' : 's'} · ${formatCurrency(d.pnl, currency)}` : d.date}
                          onClick={() => d.hasTrades && onSelectDay && onSelectDay(d)}
                          className={`flex aspect-square items-center justify-center rounded border text-[9px] font-mono transition ${dotTone} ${
                            d.hasTrades ? 'cursor-pointer hover:scale-110' : 'cursor-default'
                          }`}
                        >
                          {d.day}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
};

export default PerformanceCalendar;
