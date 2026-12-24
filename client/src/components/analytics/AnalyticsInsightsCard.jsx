import React from 'react';
import { Link } from 'react-router-dom';
import { Sparkles, CheckCircle2, ArrowRight } from 'lucide-react';

const AnalyticsInsightsCard = ({ aiInsights = null }) => (
  <div className="rounded-2xl border border-emerald-500/25 bg-emerald-500/5 p-5 sm:p-6 shadow-sm space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex items-center gap-2">
        <Sparkles size={16} className="text-emerald-600 dark:text-emerald-400" />
        <h3 className="text-base font-semibold tracking-tight text-foreground">JAHZ AI Insights</h3>
      </div>
      <Link
        to="/ai/edge-finder"
        className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline"
      >
        <span>Open JAHZ Edge Finder</span>
        <ArrowRight size={13} />
      </Link>
    </div>

    {!aiInsights ? (
      <p className="text-xs text-muted">
        Log more trades across sessions and pairs to trigger personalized AI edge observations.
      </p>
    ) : (
      <ul className="space-y-2">
        {aiInsights.map((insight, idx) => (
          <li key={idx} className="flex items-start gap-2 text-xs font-medium text-foreground leading-relaxed">
            <CheckCircle2 size={14} className="text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
            <span>{insight}</span>
          </li>
        ))}
      </ul>
    )}
  </div>
);

export default AnalyticsInsightsCard;
