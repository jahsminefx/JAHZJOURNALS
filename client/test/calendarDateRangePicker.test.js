import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  MAX_CUSTOM_RANGE_DAYS,
  MAX_CUSTOM_SPAN_DAYS,
  getDaysBetweenDateKeys,
  formatShortDateLabel,
  formatRangeSummary,
  shiftMonth,
  buildMonthCalendarGrid,
  resolveCommittedRange,
  isDateDisabledForDraft,
  buildCalendarDatePresets,
} from '../src/utils/calendarDateRangeHelpers.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const clientSrc = path.resolve(__dirname, '../src');

test('Calendar Date-Range Helpers handle single day, reverse clicks, 31-day limit & presets cleanly', () => {
  // Single-day selection
  const single = formatRangeSummary('2026-12-14', '2026-12-14');
  assert.equal(single.daysCount, 1);
  assert.equal(single.label, 'Dec 14, 2026');

  // Same-year range & cross-year range formatting
  const sameYear = formatRangeSummary('2026-12-07', '2026-12-14');
  assert.equal(sameYear.daysCount, 8);
  assert.equal(sameYear.label, 'Dec 7 – Dec 14, 2026');

  const crossYear = formatRangeSummary('2025-12-28', '2026-01-04');
  assert.equal(crossYear.daysCount, 8);
  assert.equal(crossYear.label, 'Dec 28, 2025 – Jan 4, 2026');

  // Reversed draft order normalizes cleanly and clamps to max 31 inclusive days (span <= 30)
  const reversed = resolveCommittedRange('2026-12-14', '2026-12-01', '2025-12-14', '2026-12-28');
  assert.deepEqual(reversed, { from: '2026-12-01', to: '2026-12-14' });

  const overSpan = resolveCommittedRange('2026-10-01', '2026-11-15', '2025-12-14', '2026-12-28');
  assert.equal(overSpan.from, '2026-10-01');
  assert.equal(overSpan.to, '2026-10-31');
  assert.equal(getDaysBetweenDateKeys(overSpan.from, overSpan.to), MAX_CUSTOM_SPAN_DAYS);
  assert.equal(MAX_CUSTOM_RANGE_DAYS, 31);

  // Month navigation and 42-cell Sunday-Saturday calendar grid alignment
  const decGrid = buildMonthCalendarGrid(2026, 12);
  assert.equal(decGrid.length, 42);
  assert.equal(decGrid.filter((c) => c.inCurrentMonth).length, 31);
  assert.deepEqual(shiftMonth(2026, 12, 1), { year: 2027, month: 1 });
  assert.deepEqual(shiftMonth(2026, 1, -1), { year: 2025, month: 12 });

  // Visual 31-day span dimming guard while picking end date
  assert.equal(
    isDateDisabledForDraft({
      dateKey: '2026-12-14',
      minDate: '2025-12-14',
      maxDate: '2026-12-28',
      draftFrom: '2026-12-01',
      pickingEnd: true,
    }),
    false
  );
  assert.equal(
    isDateDisabledForDraft({
      dateKey: '2026-11-10',
      minDate: '2025-12-14',
      maxDate: '2026-12-28',
      draftFrom: '2026-12-14',
      pickingEnd: true,
    }),
    true,
    'Dates more than 30 days from selected start must be visually disabled'
  );
  assert.equal(
    isDateDisabledForDraft({
      dateKey: '2027-01-10',
      minDate: '2025-12-14',
      maxDate: '2026-12-28',
      draftFrom: '',
      pickingEnd: false,
    }),
    true
  );

  // Clamped quick presets
  const presets = buildCalendarDatePresets('2026-12-14', '2025-12-14', '2026-12-28');
  assert.equal(presets.length, 7);
  const byId = Object.fromEntries(presets.map((p) => [p.id, p]));
  assert.deepEqual(byId.single_today, { id: 'single_today', label: 'Single Day (Today)', from: '2026-12-14', to: '2026-12-14' });
  assert.deepEqual(byId.past_7, { id: 'past_7', label: 'Past 7 Days', from: '2026-12-07', to: '2026-12-14' });
  assert.deepEqual(byId.this_month, { id: 'this_month', label: 'This Month', from: '2026-12-01', to: '2026-12-28' });
  assert.deepEqual(byId.last_month, { id: 'last_month', label: 'Last Month', from: '2026-11-01', to: '2026-11-30' });
  assert.deepEqual(byId.next_7, { id: 'next_7', label: 'Next 7 Days', from: '2026-12-14', to: '2026-12-21' });
  assert.equal(formatShortDateLabel('2026-12-14', false), 'Dec 14');
});

test('EconomicCalendarPage uses branded CalendarDateRangePicker without native date inputs', () => {
  const calendarSrc = fs.readFileSync(path.join(clientSrc, 'pages/EconomicCalendarPage.jsx'), 'utf8');
  const pickerSrc = fs.readFileSync(
    path.join(clientSrc, 'components/calendar/CalendarDateRangePicker.jsx'),
    'utf8'
  );

  assert.equal(
    calendarSrc.includes('type="date"'),
    false,
    'EconomicCalendarPage must not render native <input type="date"> pickers'
  );
  assert.match(calendarSrc, /CalendarDateRangePicker/);
  assert.match(pickerSrc, /createPortal/);
  assert.match(pickerSrc, /Apply Range/);
  assert.match(pickerSrc, /Cancel/);
  assert.match(pickerSrc, /dark:/);
  assert.match(pickerSrc, /sm:flex-row/);
});
