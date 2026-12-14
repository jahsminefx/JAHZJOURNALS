import { addDaysToDateKey } from './calendarUtils.js';

export const MAX_CUSTOM_RANGE_DAYS = 31;
export const MAX_CUSTOM_SPAN_DAYS = MAX_CUSTOM_RANGE_DAYS - 1; // 30 => 31 days inclusive

const DATE_KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function parseDateKey(dateKey) {
  if (!dateKey || typeof dateKey !== 'string') return null;
  const match = DATE_KEY_RE.exec(dateKey.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { year, month, day };
}

export function formatDateKey(year, month, day) {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function getDaysBetweenDateKeys(fromKey, toKey) {
  const a = parseDateKey(fromKey);
  const b = parseDateKey(toKey);
  if (!a || !b) return 0;
  const msA = Date.UTC(a.year, a.month - 1, a.day, 12, 0, 0);
  const msB = Date.UTC(b.year, b.month - 1, b.day, 12, 0, 0);
  return Math.round((msB - msA) / 86400000);
}

export function formatShortDateLabel(dateKey, includeYear = true) {
  const parsed = parseDateKey(dateKey);
  if (!parsed) return dateKey || '';
  const utc = new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day, 12, 0, 0));
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
    ...(includeYear ? { year: 'numeric' } : {}),
  }).format(utc);
}

export function formatMonthYearLabel(year, month) {
  const utc = new Date(Date.UTC(year, month - 1, 1, 12, 0, 0));
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    month: 'long',
    year: 'numeric',
  }).format(utc);
}

export function formatRangeSummary(fromKey, toKey) {
  if (!fromKey && !toKey) return { label: 'Select Dates', daysCount: 0 };
  const rawStart = fromKey || toKey;
  const rawEnd = toKey || fromKey;
  const start = rawStart <= rawEnd ? rawStart : rawEnd;
  const end = rawStart <= rawEnd ? rawEnd : rawStart;
  const daysCount = Math.max(1, getDaysBetweenDateKeys(start, end) + 1);

  if (start === end) {
    return {
      label: formatShortDateLabel(start, true),
      daysCount: 1,
    };
  }

  const parsedStart = parseDateKey(start);
  const parsedEnd = parseDateKey(end);
  const sameYear = parsedStart && parsedEnd && parsedStart.year === parsedEnd.year;
  return {
    label: `${formatShortDateLabel(start, !sameYear)} – ${formatShortDateLabel(end, true)}`,
    daysCount,
  };
}

export function shiftMonth(year, month, delta) {
  const utc = new Date(Date.UTC(year, month - 1 + delta, 1, 12, 0, 0));
  return {
    year: utc.getUTCFullYear(),
    month: utc.getUTCMonth() + 1,
  };
}

export function buildMonthCalendarGrid(year, month) {
  const firstKey = formatDateKey(year, month, 1);
  const firstDow = new Date(Date.UTC(year, month - 1, 1, 12, 0, 0)).getUTCDay();
  const startKey = addDaysToDateKey(firstKey, -firstDow);

  const cells = [];
  for (let i = 0; i < 42; i++) {
    const key = addDaysToDateKey(startKey, i);
    const parsed = parseDateKey(key);
    cells.push({
      dateKey: key,
      year: parsed.year,
      month: parsed.month,
      day: parsed.day,
      inCurrentMonth: parsed.year === year && parsed.month === month,
    });
  }
  return cells;
}

export function resolveCommittedRange(draftFrom, draftTo, minDate = '', maxDate = '') {
  let start = draftFrom || draftTo || '';
  let end = draftTo || draftFrom || '';
  if (!start) return { from: '', to: '' };
  if (start > end) {
    [start, end] = [end, start];
  }
  if (minDate && start < minDate) start = minDate;
  if (maxDate && end > maxDate) end = maxDate;
  if (minDate && end < minDate) end = minDate;
  if (maxDate && start > maxDate) start = maxDate;
  if (start > end) end = start;
  if (getDaysBetweenDateKeys(start, end) > MAX_CUSTOM_SPAN_DAYS) {
    end = addDaysToDateKey(start, MAX_CUSTOM_SPAN_DAYS);
    if (maxDate && end > maxDate) end = maxDate;
  }
  return { from: start, to: end };
}

export function isDateDisabledForDraft({
  dateKey,
  minDate = '',
  maxDate = '',
  draftFrom = '',
  pickingEnd = false,
  maxSpanDays = MAX_CUSTOM_SPAN_DAYS,
}) {
  if (!dateKey) return true;
  if (minDate && dateKey < minDate) return true;
  if (maxDate && dateKey > maxDate) return true;
  if (pickingEnd && draftFrom) {
    if (Math.abs(getDaysBetweenDateKeys(draftFrom, dateKey)) > maxSpanDays) {
      return true;
    }
  }
  return false;
}

export function buildCalendarDatePresets(todayKey, minDate = '', maxDate = '') {
  const parsedToday = parseDateKey(todayKey);
  if (!parsedToday) return [];

  const thisMonthStart = formatDateKey(parsedToday.year, parsedToday.month, 1);
  const nextMonthFirst = shiftMonth(parsedToday.year, parsedToday.month, 1);
  const thisMonthEnd = addDaysToDateKey(
    formatDateKey(nextMonthFirst.year, nextMonthFirst.month, 1),
    -1
  );

  const prevMonth = shiftMonth(parsedToday.year, parsedToday.month, -1);
  const prevMonthStart = formatDateKey(prevMonth.year, prevMonth.month, 1);
  const prevMonthEnd = addDaysToDateKey(thisMonthStart, -1);

  const rawPresets = [
    { id: 'single_today', label: 'Single Day (Today)', from: todayKey, to: todayKey },
    { id: 'past_7', label: 'Past 7 Days', from: addDaysToDateKey(todayKey, -7), to: todayKey },
    { id: 'past_14', label: 'Past 14 Days', from: addDaysToDateKey(todayKey, -14), to: todayKey },
    { id: 'past_30', label: 'Past 30 Days', from: addDaysToDateKey(todayKey, -30), to: todayKey },
    { id: 'this_month', label: 'This Month', from: thisMonthStart, to: thisMonthEnd },
    { id: 'last_month', label: 'Last Month', from: prevMonthStart, to: prevMonthEnd },
    { id: 'next_7', label: 'Next 7 Days', from: todayKey, to: addDaysToDateKey(todayKey, 7) },
  ];

  return rawPresets
    .map((p) => {
      const resolved = resolveCommittedRange(p.from, p.to, minDate, maxDate);
      return {
        id: p.id,
        label: p.label,
        from: resolved.from,
        to: resolved.to,
      };
    })
    .filter((p) => Boolean(p.from && p.to));
}
