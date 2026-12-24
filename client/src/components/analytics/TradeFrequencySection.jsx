import React from 'react';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import AnalyticsTooltip from './AnalyticsTooltip';

const FrequencyCard = ({ id, title, average, data = [], tooltip, emptyText }) => {
  const gradId = `freq-blue-grad-${id}`;
  const hasData = Array.isArray(data) && data.some((d) => Number(d.count || 0) > 0);

  return (
    <div className="rounded-2xl border border-border/80 bg-surface p-4 sm:p-5 shadow-sm flex flex-col min-w-0">
      <div className="flex items-start justify-between gap-2 mb-3">
        <div className="flex items-center gap-1.5 min-w-0">
          <h3 className="text-sm sm:text-base font-bold text-foreground truncate">{title}</h3>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <span className="text-xs text-muted">
            Avg <strong className="text-sm font-extrabold font-mono text-foreground">{average}</strong>
          </span>
          <AnalyticsTooltip text={tooltip} label={`About ${title}`} align="right" size={13} />
        </div>
      </div>

      {!hasData ? (
        <div className="flex h-48 items-center justify-center rounded-xl border border-dashed border-border/70 bg-surface-muted/30 text-xs text-muted text-center px-4">
          {emptyText}
        </div>
      ) : (
        <div className="h-48 w-full min-w-0">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} margin={{ top: 8, right: 8, left: -24, bottom: 0 }}>
              <defs>
                <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#38bdf8" stopOpacity={1} />
                  <stop offset="65%" stopColor="#0284c7" stopOpacity={0.95} />
                  <stop offset="100%" stopColor="#1d4ed8" stopOpacity={0.8} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="rgb(var(--border))" strokeOpacity={0.6} vertical={false} />
              <XAxis
                dataKey="label"
                axisLine={false}
                tickLine={false}
                tick={{ fill: 'rgb(var(--muted-foreground))', fontSize: 10 }}
              />
              <YAxis
                axisLine={false}
                tickLine={false}
                allowDecimals
                tick={{ fill: 'rgb(var(--muted-foreground))', fontSize: 10 }}
              />
              <Tooltip
                cursor={{ fill: 'rgb(var(--surface-muted))', opacity: 0.4 }}
                contentStyle={{
                  backgroundColor: 'rgb(var(--surface-elevated))',
                  borderColor: 'rgb(var(--border))',
                  color: 'rgb(var(--foreground))',
                  borderRadius: '0.75rem',
                  fontSize: '12px',
                }}
                labelFormatter={(_, payload) => payload?.[0]?.payload?.fullLabel || ''}
                formatter={(value) => [value, title]}
              />
              <Bar
                dataKey="count"
                fill={`url(#${gradId})`}
                radius={[6, 6, 3, 3]}
                maxBarSize={22}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
};

const TradeFrequencySection = ({ data = null, loading = false, error = null, onRetry = null }) => {
  const daily = data?.daily || { average: 0, data: [] };
  const weekly = data?.weekly || { average: 0, data: [] };
  const monthly = data?.monthly || { average: 0, data: [] };
  const totals = data?.totals || {};

  return (
    <section className="space-y-3" aria-labelledby="trade-freq-heading">
      <div className="flex items-center gap-1.5">
        <h2 id="trade-freq-heading" className="text-base sm:text-lg font-bold tracking-tight text-foreground">
          Average trade frequency
        </h2>
        <AnalyticsTooltip
          align="left"
          label="About Average trade frequency"
          text="Measures how often you execute closed trades across active days, ISO weeks, and months to highlight overtrading or inactivity patterns."
        />
      </div>

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-64 rounded-2xl border border-border/80 bg-surface p-5 animate-pulse" />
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
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <FrequencyCard
            id="daily"
            title="Trades / day"
            average={daily.average}
            data={daily.data}
            tooltip={`Overall avg (${daily.average}) = ${totals.totalTrades || 0} closed trades ÷ ${totals.activeDays || 0} active trading day${totals.activeDays === 1 ? '' : 's'}. Bars show the avg per weekday.`}
            emptyText="No daily trade activity in this range."
          />
          <FrequencyCard
            id="weekly"
            title="Trades / week"
            average={weekly.average}
            data={weekly.data}
            tooltip={`Overall avg (${weekly.average}) = ${totals.totalTrades || 0} closed trades ÷ ${totals.activeWeeks || 0} active ISO week${totals.activeWeeks === 1 ? '' : 's'}.`}
            emptyText="No weekly trade activity in this range."
          />
          <FrequencyCard
            id="monthly"
            title="Trades / month"
            average={monthly.average}
            data={monthly.data}
            tooltip={`Overall avg (${monthly.average}) = ${totals.totalTrades || 0} closed trades ÷ ${totals.activeMonths || 0} active month${totals.activeMonths === 1 ? '' : 's'}.`}
            emptyText="No monthly trade activity in this range."
          />
        </div>
      )}
    </section>
  );
};

export default TradeFrequencySection;
