import React from 'react';

const CommunityAvatar = ({ src, name = 'M', size = 'md' }) => {
  const sizeClass =
    size === 'sm'
      ? 'h-8 w-8 text-xs'
      : size === 'lg'
        ? 'h-16 w-16 text-xl'
        : size === 'xl'
          ? 'h-20 w-20 text-2xl'
          : 'h-10 w-10 text-sm';

  const initial = String(name || 'M').trim().charAt(0).toUpperCase() || 'M';

  if (src) {
    return (
      <img
        src={src}
        alt={`${name} avatar`}
        className={`${sizeClass} rounded-full object-cover border border-border shrink-0 bg-surface-muted`}
        loading="lazy"
      />
    );
  }

  return (
    <div
      aria-hidden="true"
      className={`${sizeClass} rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 font-bold flex items-center justify-center shrink-0 select-none`}
    >
      {initial}
    </div>
  );
};

export default CommunityAvatar;
