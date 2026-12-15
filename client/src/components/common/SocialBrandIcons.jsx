import React, { useId } from 'react';

export const YouTubeLogo = ({ size = 18, className = '' }) => (
  <svg
    width={size}
    height={Math.round(size * 0.72)}
    viewBox="0 0 28 20"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
    className={`shrink-0 ${className}`}
  >
    <path
      d="M27.41 3.12A3.51 3.51 0 0 0 24.94.64C22.76 0 14 0 14 0S5.24 0 3.06.64A3.51 3.51 0 0 0 .59 3.12C0 5.31 0 10 0 10s0 4.69.59 6.88a3.51 3.51 0 0 0 2.47 2.48C5.24 20 14 20 14 20s8.76 0 10.94-.64a3.51 3.51 0 0 0 2.47-2.48C28 14.69 28 10 28 10s0-4.69-.59-6.88Z"
      fill="#FF0000"
    />
    <path d="M11.2 14.28 18.48 10 11.2 5.72v8.56Z" fill="#FFFFFF" />
  </svg>
);

export const TikTokLogo = ({ size = 18, className = '' }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
    className={`shrink-0 ${className}`}
  >
    <path
      d="M19.59 6.69a4.83 4.83 0 0 1-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 0 1-5.2 1.74 2.89 2.89 0 0 1 2.31-4.64 2.93 2.93 0 0 1 .88.13V9.4a6.84 6.84 0 0 0-1-.05A6.33 6.33 0 0 0 5 20.1a6.34 6.34 0 0 0 10.86-4.43v-7a8.16 8.16 0 0 0 4.77 1.52v-3.4a4.85 4.85 0 0 1-1.04-.1Z"
      transform="translate(-0.75 -0.75)"
      fill="#25F4EE"
      opacity="0.9"
    />
    <path
      d="M19.59 6.69a4.83 4.83 0 0 1-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 0 1-5.2 1.74 2.89 2.89 0 0 1 2.31-4.64 2.93 2.93 0 0 1 .88.13V9.4a6.84 6.84 0 0 0-1-.05A6.33 6.33 0 0 0 5 20.1a6.34 6.34 0 0 0 10.86-4.43v-7a8.16 8.16 0 0 0 4.77 1.52v-3.4a4.85 4.85 0 0 1-1.04-.1Z"
      transform="translate(0.75 0.75)"
      fill="#FE2C55"
      opacity="0.9"
    />
    <path
      d="M19.59 6.69a4.83 4.83 0 0 1-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 0 1-5.2 1.74 2.89 2.89 0 0 1 2.31-4.64 2.93 2.93 0 0 1 .88.13V9.4a6.84 6.84 0 0 0-1-.05A6.33 6.33 0 0 0 5 20.1a6.34 6.34 0 0 0 10.86-4.43v-7a8.16 8.16 0 0 0 4.77 1.52v-3.4a4.85 4.85 0 0 1-1.04-.1Z"
      fill="currentColor"
    />
  </svg>
);

export const XLogo = ({ size = 16, className = '' }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
    className={`shrink-0 ${className}`}
  >
    <path
      d="M18.901 1.153h3.68l-8.04 9.19L24 22.846h-7.406l-5.8-7.584-6.638 7.584H.474l8.6-9.83L0 1.154h7.594l5.243 6.932 6.064-6.933Zm-1.291 19.491h2.039L6.486 3.24H4.298L17.61 20.644Z"
      fill="currentColor"
    />
  </svg>
);

export const InstagramLogo = ({ size = 18, className = '' }) => {
  const uid = useId().replace(/:/g, '');
  const gradId = `ig-grad-${uid}`;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
    >
      <defs>
        <linearGradient id={gradId} x1="2" y1="22" x2="22" y2="2" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#F58529" />
          <stop offset="35%" stopColor="#DD2A7B" />
          <stop offset="70%" stopColor="#8134AF" />
          <stop offset="100%" stopColor="#515BD4" />
        </linearGradient>
      </defs>
      <rect x="1.5" y="1.5" width="21" height="21" rx="6" fill={`url(#${gradId})`} />
      <rect x="5" y="5" width="14" height="14" rx="4" stroke="#FFFFFF" strokeWidth="1.7" />
      <circle cx="12" cy="12" r="3.4" stroke="#FFFFFF" strokeWidth="1.7" />
      <circle cx="16.4" cy="7.6" r="1.05" fill="#FFFFFF" />
    </svg>
  );
};

export function SocialBrandIcon({ platform, size = 18, className = '' }) {
  switch (platform) {
    case 'youtube':
      return <YouTubeLogo size={size} className={className} />;
    case 'tiktok':
      return <TikTokLogo size={size} className={className} />;
    case 'x':
      return <XLogo size={Math.max(14, size - 2)} className={className} />;
    case 'instagram':
      return <InstagramLogo size={size} className={className} />;
    default:
      return null;
  }
}

export default SocialBrandIcon;
