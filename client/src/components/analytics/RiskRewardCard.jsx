import React from 'react';
import { BarChart, Bar, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis, CartesianGrid } from 'recharts';
import { Sparkles, Compass } from 'lucide-react';
import AnalyticsTooltip from './AnalyticsTooltip';

const RiskRewardCard = ({ data = [], canViewAdvancedAnalytics = false }) => {
  const hasData = Array.isArray(data) && data.some((d) => Number(d.count || 0) > 0);

  return (
    <div className="min-w-0 rounded-2xl border border-border/80 bg-surface/90 p-5 sm:p-6 shadow-sm flex flex-col">
      <div className="flex items-center justify-between gap-2 mb-4 border-b border-border/70 pb-3">
        <div className="flex items-center gap-2">
          <Compass size={16} className="text-teal-600 dark:text-teal-400" />
          <h3 className="text-base font-semibold tracking-tight text-foreground">Risk-Reward Distribution</h3>
          <AnalyticsTooltip
            align="left"
            label="About Risk-Reward Distribution"
            text="Groups closed trades with an explicit planned or recorded R:R ratio into <1R, 1R–2R, 2R–3R, and 3R+ buckets."
          />
        </div>
        {!canViewAdvancedAnalytics && (
          <span className="text-[10px] px-2 py-0.5 rounded-full font-bold uppercase tracking-wider bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/30 flex items-center gap-1">
            <Sparkles size={10} /> Pro
          </span>
        )}
      </div>

      {!canViewAdvancedAnalytics ? (
        <div className="py-8 px-4 text-center flex flex-col items-center justify-center space-y-3 flex-1">
          <p className="text-xs font-bold text-foreground">R-Multiple Distribution</p>
          <p className="text-[11px] text-muted max-w-xs">
            Upgrade to Pro to visualize how your winners and losers distribute across risk-reward buckets.
          </p>
          <a
            href="/pricing"
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-500 transition"
          >
            <Sparkles size={12} />
            <span>Upgrade to Pro</span>
          </a>
        </div>
      ) : !hasData ? (
        <div className="flex h-48 items-center justify-center text-xs text-muted">
          No trades with recorded R:R ratios yet.
        </div>
      ) : (
        <div className="h-48">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="rgb(var(--border))" strokeOpacity={0.7} vertical={false} />
              <XAxis dataKey="label" stroke="rgb(var(--muted-foreground))" axisLine={false} tickLine={false} tick={{ fill: 'rgb(var(--muted-foreground))', fontSize: 11 }} />
              <YAxis allowDecimals={false} stroke="rgb(var(--muted-foreground))" axisLine={false} tickLine={false} tick={{ fill: 'rgb(var(--muted-foreground))', fontSize: 11 }} />
              <Tooltip
                contentStyle={{ backgroundColor: 'rgb(var(--surface-elevated))', borderColor: 'rgb(var(--border))', color: 'rgb(var(--foreground))', borderRadius: '0.75rem', fontSize: '12px' }}
                formatter={(val) => [val, 'Trades']}
              />
              <Bar dataKey="count" radius={[6, 6, 0, 0]} maxBarSize={42}>
                {data.map((entry, idx) => (
                  <Cell key={entry.key || idx} fill={idx === 0 ? '#f43f5e' : idx === 1 ? '#f59e0b' : idx === 2 ? '#0ea5e9' : '#10b981'} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
};

export default RiskRewardCard;
