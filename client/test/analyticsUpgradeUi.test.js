import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

test('Analytics upgrade renders all 3 reference sections and modular components', () => {
  const analytics = read('src/pages/Analytics.jsx');
  assert.ok(analytics.includes('MonthlyPerformanceMatrix'));
  assert.ok(analytics.includes('PerformanceCalendar'));
  assert.ok(analytics.includes('TradeFrequencySection'));
  assert.ok(analytics.includes('DayTradesDrawer'));
  assert.ok(analytics.includes('RiskRewardCard'));
  assert.ok(analytics.includes('formatCurrency'));
  assert.ok(!analytics.includes('Setup ID'), 'Should use real Setup dropdown instead of raw Setup ID input');
  assert.ok(!analytics.includes('Strategy ID'), 'Should use real Strategy dropdown instead of raw Strategy ID input');
});

test('DailyReviewPage reads ?date= and ?accountId= query params for calendar drill-down', () => {
  const page = read('src/pages/DailyReviewPage.jsx');
  assert.ok(page.includes("searchParams.get('date')"));
  assert.ok(page.includes("searchParams.get('accountId')"));
});

test('Analytics tooltip and calendar use accessible roles and dual-theme semantic tokens', () => {
  const tooltip = read('src/components/analytics/AnalyticsTooltip.jsx');
  const matrix = read('src/components/analytics/MonthlyPerformanceMatrix.jsx');
  const calendar = read('src/components/analytics/PerformanceCalendar.jsx');
  const freq = read('src/components/analytics/TradeFrequencySection.jsx');

  assert.ok(tooltip.includes('role="tooltip"'));
  assert.ok(matrix.includes('Accum. Sessions Gains %'));
  assert.ok(matrix.includes('Overall Gain %'));
  assert.ok(matrix.includes('Total Funded'));
  assert.ok(matrix.includes('Running Capital (TWR)'));
  assert.ok(calendar.includes('Total Funded'));
  assert.ok(calendar.includes('Running Capital (TWR)'));
  assert.ok(calendar.includes('text-emerald-700 dark:text-emerald-400'));
  assert.ok(calendar.includes('text-rose-700 dark:text-rose-400'));
  assert.ok(freq.includes('Trades / day'));
  assert.ok(freq.includes('Trades / week'));
  assert.ok(freq.includes('Trades / month'));
  assert.ok(freq.includes('#38bdf8'), 'Frequency bars use approved blue/sky gradient');
});
