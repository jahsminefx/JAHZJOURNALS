import React, { useEffect, useId, useRef, useState } from 'react';
import { Info } from 'lucide-react';

const AnalyticsTooltip = ({ text, label = 'More information', align = 'center', size = 14, className = '' }) => {
  const [open, setOpen] = useState(false);
  const tooltipId = useId();
  const containerRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;

    const handleOutside = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    const handleEsc = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };

    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [open]);

  const posClass = align === 'left'
    ? 'left-0'
    : align === 'right'
      ? 'right-0'
      : 'left-1/2 -translate-x-1/2';

  return (
    <span
      ref={containerRef}
      className={`relative inline-flex items-center ${className}`}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        aria-describedby={open ? tooltipId : undefined}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((prev) => !prev);
        }}
        className="inline-flex h-5 w-5 items-center justify-center rounded-full text-muted hover:text-foreground focus:outline-none focus:ring-2 focus:ring-emerald-500/40 transition-colors cursor-pointer"
      >
        <Info size={size} />
      </button>

      {open && (
        <span
          id={tooltipId}
          role="tooltip"
          className={`absolute bottom-full ${posClass} mb-2 z-50 w-64 max-w-[calc(100vw-2rem)] rounded-xl border border-border bg-surface-elevated px-3 py-2 text-[11px] font-normal leading-relaxed text-foreground shadow-xl pointer-events-none`}
        >
          {text}
        </span>
      )}
    </span>
  );
};

export default AnalyticsTooltip;
