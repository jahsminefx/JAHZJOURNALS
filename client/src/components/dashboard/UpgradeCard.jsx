import React from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, Sparkles } from 'lucide-react';
import { useAuth } from '../../context/useAuth';
import { getEffectivePlan, hasAdvancedAnalytics } from '../../utils/planHelpers';

const UpgradeCard = ({ compact = false }) => {
  const { user } = useAuth();
  const effectivePlan = getEffectivePlan(user);
  const isStarter = effectivePlan === 'STARTER';

  const activeSub = user?.subscriptions?.[0];
  const isFoundingTrader = activeSub?.source === 'PROMOTION' && (!activeSub?.status || activeSub.status === 'ACTIVE');

  if (hasAdvancedAnalytics(user) || isFoundingTrader) return null;

  const isLaunchMode = import.meta.env.VITE_LAUNCH_MODE === 'true';
  const heading = isStarter ? 'Go Pro' : 'Upgrade Your Edge';
  const description = isStarter
    ? 'Unlock prop-firm drawdown guards, Edge Finder, Screenshot Vision, and PDF reports.'
    : 'Unlock session analytics, strategy tracking, AI reviews, and prop-firm tools.';
  const ctaLabel = isLaunchMode
    ? 'Activate Founding Access'
    : (isStarter ? 'Upgrade to Pro' : 'Upgrade Plan');

  return (
    <div className={`relative overflow-hidden rounded-xl border border-emerald-500/20 bg-emerald-500/10 ${compact ? 'p-4' : 'p-5'}`}>
      <div className="absolute -right-4 -top-4 h-20 w-20 rounded-full bg-emerald-500/10 blur-xl" />
      <div className="relative">
        <div className="mb-5 flex h-9 w-9 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-400">
          <CheckCircle2 size={20} />
        </div>
        <p className="font-bold text-foreground">{heading}</p>
        <p className="mt-2 text-sm leading-relaxed text-muted">{description}</p>
        <Link to="/pricing" className="mt-5 inline-flex items-center gap-2 rounded-lg bg-emerald-500 px-4 py-2 text-sm font-bold text-slate-950 hover:bg-emerald-400">
          <Sparkles size={15} />
          {ctaLabel}
        </Link>
      </div>
    </div>
  );
};

export default UpgradeCard;
