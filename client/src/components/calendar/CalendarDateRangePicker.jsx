import React, { useState, useRef, useEffect, useLayoutEffect, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { Calendar, ChevronLeft, ChevronRight, ChevronDown, Check, X } from 'lucide-react';
import {
  MAX_CUSTOM_RANGE_DAYS,
  MAX_CUSTOM_SPAN_DAYS,
  parseDateKey,
  formatMonthYearLabel,
  formatRangeSummary,
  shiftMonth,
  buildMonthCalendarGrid,
  resolveCommittedRange,
  isDateDisabledForDraft,
  buildCalendarDatePresets,
} from '../../utils/calendarDateRangeHelpers';

const WEEKDAY_HEADERS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const CalendarDateRangePicker = ({
  from,
  to,
  todayKey,
  minDate,
  maxDate,
  onApply,
  openSignal = 0,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [menuStyle, setMenuStyle] = useState(null);

  const [draftFrom, setDraftFrom] = useState(from || todayKey || '');
  const [draftTo, setDraftTo] = useState(to || from || todayKey || '');
  const [pickingEnd, setPickingEnd] = useState(false);
  const [hoverDate, setHoverDate] = useState(null);

  const resolveInitialMonth = useCallback((anchorKey) => {
    const parsed = parseDateKey(anchorKey || todayKey);
    if (parsed) return { year: parsed.year, month: parsed.month };
    const now = new Date();
    return { year: now.getUTCFullYear(), month: now.getUTCMonth() + 1 };
  }, [todayKey]);

  const [viewMonth, setViewMonth] = useState(() => resolveInitialMonth(to || from || todayKey));

  const triggerRef = useRef(null);
  const popoverRef = useRef(null);

  const syncDraftToCommitted = useCallback(() => {
    setDraftFrom(from || todayKey || '');
    setDraftTo(to || from || todayKey || '');
    setPickingEnd(false);
    setHoverDate(null);
    setViewMonth(resolveInitialMonth(to || from || todayKey));
  }, [from, to, todayKey, resolveInitialMonth]);

  // Open automatically when user switches into the Custom Dates tab
  const lastOpenSignalRef = useRef(openSignal);
  useEffect(() => {
    if (openSignal > 0 && openSignal !== lastOpenSignalRef.current) {
      lastOpenSignalRef.current = openSignal;
      syncDraftToCommitted();
      setIsOpen(true);
    }
  }, [openSignal, syncDraftToCommitted]);

  const handleToggleOpen = () => {
    if (isOpen) {
      setIsOpen(false);
      syncDraftToCommitted();
      return;
    }
    syncDraftToCommitted();
    setIsOpen(true);
  };

  const handleCancel = useCallback(() => {
    setIsOpen(false);
    syncDraftToCommitted();
  }, [syncDraftToCommitted]);

  const updatePosition = useCallback(() => {
    if (!triggerRef.current || typeof window === 'undefined') return;
    const rect = triggerRef.current.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const margin = 12;
    const width = Math.min(580, vw - margin * 2);
    const left = Math.max(margin, Math.min(rect.left, vw - width - margin));
    const spaceBelow = vh - rect.bottom - margin;
    const spaceAbove = rect.top - margin;
    const openAbove = spaceBelow < 360 && spaceAbove > spaceBelow;
    const maxHeight = Math.max(260, Math.min(480, openAbove ? spaceAbove : spaceBelow));

    setMenuStyle({
      position: 'fixed',
      left,
      width,
      maxHeight,
      ...(openAbove ? { bottom: vh - rect.top + 8 } : { top: rect.bottom + 8 }),
      zIndex: 9999,
    });
  }, []);

  useLayoutEffect(() => {
    if (!isOpen) {
      setMenuStyle(null);
      return undefined;
    }
    updatePosition();

    const handleViewportChange = (e) => {
      if (e.type === 'scroll' && popoverRef.current && popoverRef.current.contains(e.target)) {
        return;
      }
      updatePosition();
    };

    window.addEventListener('resize', handleViewportChange);
    window.addEventListener('scroll', handleViewportChange, true);
    return () => {
      window.removeEventListener('resize', handleViewportChange);
      window.removeEventListener('scroll', handleViewportChange, true);
    };
  }, [isOpen, updatePosition]);

  useEffect(() => {
    if (!isOpen) return undefined;

    const handleOutside = (e) => {
      const target = e.target;
      if (triggerRef.current?.contains(target)) return;
      if (popoverRef.current?.contains(target)) return;
      handleCancel();
    };

    const handleKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        handleCancel();
        triggerRef.current?.focus();
      }
    };

    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside);
    window.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
      window.removeEventListener('keydown', handleKey);
    };
  }, [isOpen, handleCancel]);

  const presets = useMemo(
    () => buildCalendarDatePresets(todayKey, minDate, maxDate),
    [todayKey, minDate, maxDate]
  );

  const gridCells = useMemo(
    () => buildMonthCalendarGrid(viewMonth.year, viewMonth.month),
    [viewMonth.year, viewMonth.month]
  );

  const minMonthParsed = parseDateKey(minDate);
  const maxMonthParsed = parseDateKey(maxDate);
  const canGoPrevMonth =
    !minMonthParsed ||
    viewMonth.year > minMonthParsed.year ||
    (viewMonth.year === minMonthParsed.year && viewMonth.month > minMonthParsed.month);
  const canGoNextMonth =
    !maxMonthParsed ||
    viewMonth.year < maxMonthParsed.year ||
    (viewMonth.year === maxMonthParsed.year && viewMonth.month < maxMonthParsed.month);

  const handleDayClick = (dateKey) => {
    if (
      isDateDisabledForDraft({
        dateKey,
        minDate,
        maxDate,
        draftFrom,
        pickingEnd,
        maxSpanDays: MAX_CUSTOM_SPAN_DAYS,
      })
    ) {
      return;
    }

    if (!pickingEnd) {
      setDraftFrom(dateKey);
      setDraftTo(dateKey);
      setPickingEnd(true);
      setHoverDate(null);
    } else {
      const normalized = resolveCommittedRange(draftFrom, dateKey, minDate, maxDate);
      setDraftFrom(normalized.from);
      setDraftTo(normalized.to);
      setPickingEnd(false);
      setHoverDate(null);
    }
  };

  const handlePresetSelect = (preset) => {
    setDraftFrom(preset.from);
    setDraftTo(preset.to);
    setPickingEnd(false);
    setHoverDate(null);
    const anchor = parseDateKey(preset.to || preset.from);
    if (anchor) {
      setViewMonth({ year: anchor.year, month: anchor.month });
    }
  };

  const handleApply = () => {
    const resolved = pickingEnd
      ? resolveCommittedRange(draftFrom, draftFrom, minDate, maxDate)
      : resolveCommittedRange(draftFrom, draftTo, minDate, maxDate);
    if (!resolved.from || !resolved.to) return;
    setIsOpen(false);
    setPickingEnd(false);
    onApply?.(resolved.from, resolved.to);
  };

  const committedSummary = useMemo(() => formatRangeSummary(from, to), [from, to]);

  // Compute live visual preview bounds during click-1 -> hover -> click-2
  const previewBounds = useMemo(() => {
    if (pickingEnd && draftFrom) {
      const candidateEnd =
        hoverDate &&
        !isDateDisabledForDraft({
          dateKey: hoverDate,
          minDate,
          maxDate,
          draftFrom,
          pickingEnd: true,
          maxSpanDays: MAX_CUSTOM_SPAN_DAYS,
        })
          ? hoverDate
          : draftFrom;
      return draftFrom <= candidateEnd
        ? { start: draftFrom, end: candidateEnd }
        : { start: candidateEnd, end: draftFrom };
    }
    if (!draftFrom && !draftTo) return { start: '', end: '' };
    return draftFrom <= draftTo
      ? { start: draftFrom, end: draftTo }
      : { start: draftTo, end: draftFrom };
  }, [pickingEnd, draftFrom, draftTo, hoverDate, minDate, maxDate]);

  const draftSummary = useMemo(
    () => formatRangeSummary(previewBounds.start, previewBounds.end),
    [previewBounds.start, previewBounds.end]
  );

  const popoverNode =
    isOpen && menuStyle ? (
      <div
        ref={popoverRef}
        role="dialog"
        aria-label="Select custom date range"
        style={menuStyle}
        className="overflow-y-auto rounded-2xl border border-border bg-surface text-foreground shadow-2xl backdrop-blur-md"
      >
        <div className="flex flex-col sm:flex-row divide-y sm:divide-y-0 sm:divide-x divide-border">
          {/* Quick Presets */}
          <div className="sm:w-44 shrink-0 p-3 bg-surface-muted/40">
            <p className="text-[10px] font-bold uppercase tracking-wider text-muted px-1 mb-2">
              Quick Presets
            </p>
            <div className="flex flex-wrap sm:flex-col gap-1">
              {presets.map((preset) => {
                const isActive =
                  !pickingEnd &&
                  previewBounds.start === preset.from &&
                  previewBounds.end === preset.to;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => handlePresetSelect(preset)}
                    className={`px-2.5 py-1.5 rounded-lg text-left text-xs font-semibold transition cursor-pointer flex items-center justify-between gap-2 ${
                      isActive
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border border-emerald-500/30 font-bold'
                        : 'text-muted hover:text-foreground hover:bg-surface border border-transparent'
                    }`}
                  >
                    <span className="truncate">{preset.label}</span>
                    {isActive && <Check size={12} className="shrink-0 text-emerald-500" />}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Interactive Month Grid */}
          <div className="flex-1 p-3.5 space-y-3">
            {/* Helper status pill */}
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span
                className={`px-2 py-0.5 rounded-full font-semibold ${
                  pickingEnd
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                    : 'bg-surface-muted text-muted'
                }`}
              >
                {pickingEnd
                  ? 'Step 2: Pick end date (or same day for 1 day)'
                  : 'Click a start date or pick a preset'}
              </span>
              <span className="text-muted/80 font-medium">
                Max {MAX_CUSTOM_RANGE_DAYS} days
              </span>
            </div>

            {/* Month Header */}
            <div className="flex items-center justify-between">
              <button
                type="button"
                disabled={!canGoPrevMonth}
                onClick={() => setViewMonth((m) => shiftMonth(m.year, m.month, -1))}
                aria-label="Previous month"
                className="p-1.5 rounded-lg border border-border bg-surface text-foreground hover:bg-surface-muted disabled:opacity-35 disabled:cursor-not-allowed transition cursor-pointer"
              >
                <ChevronLeft size={15} />
              </button>
              <span className="text-sm font-bold text-foreground tracking-tight">
                {formatMonthYearLabel(viewMonth.year, viewMonth.month)}
              </span>
              <button
                type="button"
                disabled={!canGoNextMonth}
                onClick={() => setViewMonth((m) => shiftMonth(m.year, m.month, 1))}
                aria-label="Next month"
                className="p-1.5 rounded-lg border border-border bg-surface text-foreground hover:bg-surface-muted disabled:opacity-35 disabled:cursor-not-allowed transition cursor-pointer"
              >
                <ChevronRight size={15} />
              </button>
            </div>

            {/* Weekday Header Row */}
            <div className="grid grid-cols-7 gap-0.5 text-center">
              {WEEKDAY_HEADERS.map((wd) => (
                <div
                  key={wd}
                  className="py-1 text-[10px] font-bold uppercase tracking-wider text-muted"
                >
                  {wd}
                </div>
              ))}
            </div>

            {/* 6x7 Calendar Cells */}
            <div
              className="grid grid-cols-7 gap-y-1 text-center"
              onMouseLeave={() => setHoverDate(null)}
            >
              {gridCells.map((cell) => {
                const disabled = isDateDisabledForDraft({
                  dateKey: cell.dateKey,
                  minDate,
                  maxDate,
                  draftFrom,
                  pickingEnd,
                  maxSpanDays: MAX_CUSTOM_SPAN_DAYS,
                });
                const isStart = previewBounds.start === cell.dateKey;
                const isEnd = previewBounds.end === cell.dateKey;
                const isEndpoint = isStart || isEnd;
                const isInRange =
                  Boolean(previewBounds.start && previewBounds.end) &&
                  cell.dateKey > previewBounds.start &&
                  cell.dateKey < previewBounds.end;
                const isToday = cell.dateKey === todayKey;

                return (
                  <button
                    key={cell.dateKey}
                    type="button"
                    disabled={disabled}
                    onClick={() => handleDayClick(cell.dateKey)}
                    onMouseEnter={() => {
                      if (pickingEnd && !disabled) setHoverDate(cell.dateKey);
                    }}
                    aria-label={cell.dateKey}
                    aria-pressed={isEndpoint}
                    className={`relative h-8 w-full text-xs font-semibold transition flex items-center justify-center ${
                      disabled
                        ? 'opacity-30 cursor-not-allowed text-muted'
                        : isEndpoint
                        ? 'bg-emerald-600 text-white font-bold rounded-lg shadow-xs cursor-pointer'
                        : isInRange
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 cursor-pointer'
                        : cell.inCurrentMonth
                        ? 'text-foreground hover:bg-surface-muted rounded-lg cursor-pointer'
                        : 'text-muted/60 hover:bg-surface-muted rounded-lg cursor-pointer'
                    }`}
                  >
                    <span>{cell.day}</span>
                    {isToday && (
                      <span
                        className={`absolute bottom-1 left-1/2 -translate-x-1/2 h-1 w-1 rounded-full ${
                          isEndpoint ? 'bg-white' : 'bg-emerald-500'
                        }`}
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Footer: Live summary + Cancel / Apply Range */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 px-3.5 py-2.5 border-t border-border bg-surface-muted/40">
          <div className="flex items-center gap-2 text-xs">
            <span className="font-bold text-foreground">{draftSummary.label}</span>
            {draftSummary.daysCount > 0 && (
              <span className="px-2 py-0.5 rounded-full bg-surface border border-border text-[11px] font-semibold text-muted">
                {draftSummary.daysCount} {draftSummary.daysCount === 1 ? 'day' : 'days'}
              </span>
            )}
          </div>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={handleCancel}
              className="px-3 py-1.5 rounded-lg border border-border bg-surface text-xs font-semibold text-muted hover:text-foreground transition cursor-pointer inline-flex items-center gap-1"
            >
              <X size={13} />
              Cancel
            </button>
            <button
              type="button"
              onClick={handleApply}
              disabled={!previewBounds.start}
              className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow-xs disabled:opacity-50 transition cursor-pointer inline-flex items-center gap-1.5"
            >
              <Check size={13} />
              Apply Range
            </button>
          </div>
        </div>
      </div>
    ) : null;

  return (
    <div className="inline-flex items-center">
      <button
        ref={triggerRef}
        type="button"
        onClick={handleToggleOpen}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-label="Open custom date range picker"
        className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/15 text-xs font-bold text-foreground transition cursor-pointer shadow-xs"
      >
        <Calendar size={14} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
        <span>{committedSummary.label}</span>
        {committedSummary.daysCount > 0 && (
          <span className="px-1.5 py-0.5 rounded-md bg-surface border border-border/80 text-[10px] font-semibold text-muted">
            {committedSummary.daysCount}d
          </span>
        )}
        <ChevronDown
          size={14}
          className={`text-muted transition-transform duration-150 ${isOpen ? 'rotate-180 text-emerald-500' : ''}`}
        />
      </button>

      {popoverNode &&
        (typeof document !== 'undefined' ? createPortal(popoverNode, document.body) : popoverNode)}
    </div>
  );
};

export default CalendarDateRangePicker;
