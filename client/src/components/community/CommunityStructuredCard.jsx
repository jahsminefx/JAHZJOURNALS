import React from 'react';
import { BookOpen, Compass, ShieldCheck, CheckCircle2, AlertTriangle } from 'lucide-react';

/**
 * Renders structured Market Context / Journal Reflection templates and privacy-safe
 * Journal Reflection Cards using plain text only (zero raw HTML sinks).
 */
const CommunityStructuredCard = ({ discussionType, structuredData, reflectionCard }) => {
  const hasStructured = structuredData && typeof structuredData === 'object';
  const hasCard = reflectionCard && typeof reflectionCard === 'object' && reflectionCard.kind === 'JOURNAL_REFLECTION_CARD';

  if (!hasStructured && !hasCard) return null;

  return (
    <div className="space-y-3 mt-3">
      {hasStructured && discussionType === 'MARKET_CONTEXT' && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-300">
              <Compass size={13} aria-hidden="true" />
              Market Context
            </span>
            <span className="text-[11px] font-semibold text-foreground">
              {structuredData.instrument} · {structuredData.timeframe}
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
            <div className="rounded-lg bg-surface border border-border/70 p-2.5 sm:col-span-2">
              <div className="text-[10px] font-bold uppercase tracking-wider text-muted">Thesis or observation</div>
              <p className="mt-1 text-foreground whitespace-pre-wrap break-words">{structuredData.thesis}</p>
            </div>
            <div className="rounded-lg bg-surface border border-border/70 p-2.5">
              <div className="text-[10px] font-bold uppercase tracking-wider text-muted">Invalidation</div>
              <p className="mt-1 text-foreground whitespace-pre-wrap break-words">{structuredData.invalidation}</p>
            </div>
            <div className="rounded-lg bg-surface border border-border/70 p-2.5">
              <div className="text-[10px] font-bold uppercase tracking-wider text-muted">Reviewing / learning</div>
              <p className="mt-1 text-foreground whitespace-pre-wrap break-words">{structuredData.reviewing}</p>
            </div>
          </div>
          <p className="flex items-center gap-1.5 text-[11px] text-amber-800 dark:text-amber-200">
            <AlertTriangle size={12} className="shrink-0" aria-hidden="true" />
            Discussion only — not a trading signal or financial advice.
          </p>
        </div>
      )}

      {hasStructured && discussionType === 'JOURNAL_REFLECTION' && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
              <BookOpen size={13} aria-hidden="true" />
              Journal Reflection
            </span>
            <span className="text-[11px] font-semibold text-foreground">{structuredData.instrument}</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
            {structuredData.setupContext && (
              <div className="rounded-lg bg-surface border border-border/70 p-2.5 sm:col-span-2">
                <div className="text-[10px] font-bold uppercase tracking-wider text-muted">Setup or context</div>
                <p className="mt-1 text-foreground whitespace-pre-wrap break-words">{structuredData.setupContext}</p>
              </div>
            )}
            <div className="rounded-lg bg-surface border border-border/70 p-2.5">
              <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">What I did well</div>
              <p className="mt-1 text-foreground whitespace-pre-wrap break-words">{structuredData.whatDidWell}</p>
            </div>
            <div className="rounded-lg bg-surface border border-border/70 p-2.5">
              <div className="text-[10px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-300">What I would improve</div>
              <p className="mt-1 text-foreground whitespace-pre-wrap break-words">{structuredData.whatToImprove}</p>
            </div>
            <div className="rounded-lg bg-surface border border-border/70 p-2.5">
              <div className="text-[10px] font-bold uppercase tracking-wider text-muted">Rule followed or broken</div>
              <p className="mt-1 text-foreground whitespace-pre-wrap break-words">{structuredData.ruleFollowedOrBroken}</p>
            </div>
            <div className="rounded-lg bg-surface border border-border/70 p-2.5">
              <div className="text-[10px] font-bold uppercase tracking-wider text-muted">Lesson for next time</div>
              <p className="mt-1 text-foreground whitespace-pre-wrap break-words">{structuredData.lessonForNextTime}</p>
            </div>
          </div>
        </div>
      )}

      {hasCard && (
        <div className="rounded-xl border border-emerald-500/35 bg-surface-muted/60 p-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
              <ShieldCheck size={13} aria-hidden="true" />
              Privacy-Safe Journal Reflection Card
            </span>
            <span className="text-[10px] font-medium text-muted">
              No balance, P&amp;L, lot size, or account data shared
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <span className="rounded-md bg-surface border border-border px-2 py-0.5 font-bold text-foreground">
              {reflectionCard.instrument}
            </span>
            {reflectionCard.timeframe && (
              <span className="rounded-md bg-surface border border-border px-2 py-0.5 font-semibold text-foreground">
                {reflectionCard.timeframe}
              </span>
            )}
            {reflectionCard.session && (
              <span className="rounded-md bg-surface border border-border px-2 py-0.5 text-muted">
                {reflectionCard.session}
              </span>
            )}
            {reflectionCard.strategyName && (
              <span className="rounded-md bg-surface border border-border px-2 py-0.5 text-muted">
                {reflectionCard.strategyName}
              </span>
            )}
            {reflectionCard.outcomeLabel && (
              <span className="rounded-md bg-emerald-500/10 border border-emerald-500/25 px-2 py-0.5 font-semibold text-emerald-700 dark:text-emerald-300">
                {reflectionCard.outcomeLabel}
              </span>
            )}
            {typeof reflectionCard.followedPlan === 'boolean' && (
              <span className="inline-flex items-center gap-1 rounded-md bg-surface border border-border px-2 py-0.5 text-foreground">
                <CheckCircle2 size={11} className={reflectionCard.followedPlan ? 'text-emerald-500' : 'text-amber-500'} aria-hidden="true" />
                {reflectionCard.followedPlan ? 'Followed plan' : 'Broke plan'}
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
            {reflectionCard.setupContext && (
              <div className="rounded-lg bg-surface border border-border/60 p-2 sm:col-span-2">
                <div className="text-[10px] font-bold uppercase text-muted">Setup / context</div>
                <p className="mt-0.5 text-foreground whitespace-pre-wrap break-words">{reflectionCard.setupContext}</p>
              </div>
            )}
            {reflectionCard.whatDidWell && (
              <div className="rounded-lg bg-surface border border-border/60 p-2">
                <div className="text-[10px] font-bold uppercase text-emerald-700 dark:text-emerald-300">Did well</div>
                <p className="mt-0.5 text-foreground whitespace-pre-wrap break-words">{reflectionCard.whatDidWell}</p>
              </div>
            )}
            {reflectionCard.whatToImprove && (
              <div className="rounded-lg bg-surface border border-border/60 p-2">
                <div className="text-[10px] font-bold uppercase text-amber-700 dark:text-amber-300">To improve</div>
                <p className="mt-0.5 text-foreground whitespace-pre-wrap break-words">{reflectionCard.whatToImprove}</p>
              </div>
            )}
            {reflectionCard.ruleFollowedOrBroken && (
              <div className="rounded-lg bg-surface border border-border/60 p-2">
                <div className="text-[10px] font-bold uppercase text-muted">Rule lesson</div>
                <p className="mt-0.5 text-foreground whitespace-pre-wrap break-words">{reflectionCard.ruleFollowedOrBroken}</p>
              </div>
            )}
            {reflectionCard.lessonForNextTime && (
              <div className="rounded-lg bg-surface border border-border/60 p-2">
                <div className="text-[10px] font-bold uppercase text-muted">Next time</div>
                <p className="mt-0.5 text-foreground whitespace-pre-wrap break-words">{reflectionCard.lessonForNextTime}</p>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default CommunityStructuredCard;
