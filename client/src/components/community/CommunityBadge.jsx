import React from 'react';
import { ShieldCheck, Award } from 'lucide-react';

const CommunityBadge = ({ badge }) => {
  if (!badge || !badge.type) return null;
  if (badge.type === 'MENTOR') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-emerald-700 dark:text-emerald-300 shrink-0">
        <Award size={11} aria-hidden="true" />
        Mentor
      </span>
    );
  }
  if (badge.type === 'MODERATOR') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/15 border border-sky-500/30 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-sky-700 dark:text-sky-300 shrink-0">
        <ShieldCheck size={11} aria-hidden="true" />
        Mod
      </span>
    );
  }
  return null;
};

export default CommunityBadge;
