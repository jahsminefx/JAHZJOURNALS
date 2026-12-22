import React from 'react';
import { Shield, ShieldCheck, Award } from 'lucide-react';

const SingleBadge = ({ badge }) => {
  if (!badge || !badge.type) return null;
  if (badge.type === 'ADMIN') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 border border-rose-500/35 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-rose-700 dark:text-rose-300 shrink-0">
        <Shield size={11} aria-hidden="true" />
        Admin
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
  if (badge.type === 'MENTOR') {
    return (
      <span
        title="Active approved mentor account — does not imply guaranteed results or financial advice"
        className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-emerald-700 dark:text-emerald-300 shrink-0"
      >
        <Award size={11} aria-hidden="true" />
        Verified Mentor
      </span>
    );
  }
  return null;
};

const CommunityBadge = ({ badge, badges }) => {
  const list = Array.isArray(badges) && badges.length > 0
    ? badges
    : badge && badge.type
      ? [badge]
      : [];

  if (list.length === 0) return null;

  return (
    <span className="inline-flex flex-wrap items-center gap-1 shrink-0">
      {list.map((item) => (
        <SingleBadge key={item.type} badge={item} />
      ))}
    </span>
  );
};

export default CommunityBadge;
