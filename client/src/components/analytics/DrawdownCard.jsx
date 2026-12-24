import React from 'react';
import { AreaChart, Area, ResponsiveContainer, Tooltip, XAxis, YAxis, CartesianGrid } from 'recharts';
import { ShieldAlert, Sparkles } from 'lucide-react';
import { formatCurrency } from '../../utils/dashboard';

const DrawdownCard = ({ drawdownAnalysis = null, canViewAdvancedAnalytics = false, currency = 'USD' }) => (
  <div className="min-w-0 rounded-2xl border border-border/80 bg-surface/90 p-5 sm:p-6 shadow-sm flex flex-col justify-between relative overflow-hidden">
    <div>
      <div className="flex items-center justify-between mb-4 border-b border-border/70 pb-3">
        <div className="flex items-center gap-2">
          <ShieldAlert size={16} className="text-rose-600 dark:text-rose-400" />
          <h3 className="text-base font-semibold tracking-tight text-foreground">Drawdown Analysis</h3>
        </div>
        {!canViewAdvancedAnalytics && (
          <span className="text-[10px] px-2 py-0.5 rounded-full font-bold uppercase tracking-wider bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/30 flex items-center gap-1">
            <Sparkles size={10} /> Pro
          </span>
        )}
      </div>

      {!canViewAdvancedAnalytics ? (
        <div className="py-8 px-4 text-center flex flex-col items-center justify-center space-y-3">
          <div className="w-10 h-10 rounded-xl bg-surface-muted/80 border border-border flex items-center justify-center text-muted">
            <ShieldAlert size={20} />
          </div>
          <div>
            <h4 className="text-xs font-bold text-foreground">Drawdown &amp; Recovery Analytics</h4>
            <p className="text-[11px] text-muted max-w-xs mx-auto mt-1">
              Track your maximum drawdown depth, recovery velocity, and consecutive loss streaks to manage downside risk like an institutional trader.
            </p>
          </div>
          <a
            href="/pricing"
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-500 transition shadow-xs"
          >
            <Sparkles size={12} />
            <span>Upgrade to Pro to Unlock</span>
          </a>
        </div>
      ) : !drawdownAnalysis ? (
        <div className="py-12 text-center text-xs text-muted">No drawdown analytics recorded.</div>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-xl border border-border/80 bg-surface-muted/50 p-3">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-muted block">Max Drawdown</span>
              <p className="text-base font-bold font-mono text-rose-700 dark:text-rose-400 mt-1">
                -{formatCurrency(drawdownAnalysis.maxDd, currency)}
              </p>
            </div>
            <div className="rounded-xl border border-border/80 bg-surface-muted/50 p-3">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-muted block">Current Drawdown</span>
              <p className="text-base font-bold font-mono text-foreground mt-1">
                -{formatCurrency(drawdownAnalysis.currentDd, currency)}
              </p>
            </div>
            <div className="rounded-xl border border-border/80 bg-surface-muted/50 p-3">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-muted block">Recovery Rate</span>
              <p className="text-base font-bold font-mono text-emerald-700 dark:text-emerald-400 mt-1">{drawdownAnalysis.recoveryPct}%</p>
            </div>
            <div className="rounded-xl border border-border/80 bg-surface-muted/50 p-3">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-muted block">Longest DD Streak</span>
              <p className="text-base font-bold font-mono text-foreground mt-1">{drawdownAnalysis.longestStreak} trades</p>
            </div>
          </div>

          {drawdownAnalysis.drawdownSeries.length > 0 && (
            <div className="pt-2">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-muted block mb-2">
                Drawdown Curve Depth ({currency})
              </span>
              <div className="h-28">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={drawdownAnalysis.drawdownSeries} margin={{ top: 5, right: 5, left: -20, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgb(var(--border))" strokeOpacity={0.7} vertical={false} />
                    <XAxis dataKey="timestamp" hide />
                    <YAxis stroke="rgb(var(--muted-foreground))" axisLine={false} tickLine={false} tick={{ fill: 'rgb(var(--muted-foreground))', fontSize: 10 }} />
                    <Tooltip
                      contentStyle={{ backgroundColor: 'rgb(var(--surface-elevated))', borderColor: 'rgb(var(--border))', color: 'rgb(var(--foreground))', borderRadius: '0.5rem', fontSize: '11px' }}
                      formatter={(val) => [formatCurrency(val || 0, currency), 'Drawdown']}
                    />
                    <Area type="monotone" dataKey="dd" stroke="#f43f5e" fill="#f43f5e" fillOpacity={0.15} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  </div>
);

export default DrawdownCard;
