import { jsPDF } from 'jspdf';
import { formatCurrency } from './dashboard';

/**
 * JAHZJOURNALS PDF Report Generator Service
 * Creates production-quality, beautifully styled PDF reports for:
 * 1. Trader Performance Analytics
 * 2. Weekly Reviews
 * 3. Super Admin Business Intelligence
 */

let cachedBrandLogo = null;
let logoLoadAttempted = false;

const loadBrandLogo = async () => {
  if (logoLoadAttempted) return cachedBrandLogo;
  logoLoadAttempted = true;
  if (typeof window === 'undefined' || typeof fetch === 'undefined') return null;
  try {
    const res = await fetch('/logo-lockup.png');
    if (!res.ok) return null;
    const blob = await res.blob();
    return await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        cachedBrandLogo = typeof reader.result === 'string' ? reader.result : null;
        resolve(cachedBrandLogo);
      };
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
};

const KNOWN_ENUM_LABELS = {
  LONDON_NEW_YORK_OVERLAP: 'London / NY Overlap',
  NEW_YORK: 'New York',
  ASIAN: 'Asian',
  LONDON: 'London',
  OTHER: 'Other',
  A_PLUS: 'A+',
  BREAK_EVEN: 'Break Even',
  HIGHER_TIMEFRAME_ANALYSIS: 'HTF Analysis',
  BEFORE_ENTRY: 'Before Entry',
  DURING_TRADE: 'During Trade',
  POST_ANALYSIS: 'Post Analysis',
  REVENGE_MINDSET: 'Revenge Mindset',
};

export const formatReportLabel = (value) => {
  const raw = String(value ?? '').trim();
  if (!raw) return 'Group';
  const upper = raw.toUpperCase();
  if (KNOWN_ENUM_LABELS[upper]) return KNOWN_ENUM_LABELS[upper];
  if (/^[A-Z0-9_]+$/.test(raw) && raw.includes('_')) {
    return raw
      .split('_')
      .filter(Boolean)
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
      .join(' ');
  }
  if (['LONDON', 'ASIAN', 'BUY', 'SELL', 'WIN', 'LOSS', 'MISTAKE'].includes(upper)) {
    return upper.charAt(0) + upper.slice(1).toLowerCase();
  }
  return raw;
};

const GROUP_HEADER_LABELS = {
  session: 'SESSION',
  pair: 'PAIR / INSTRUMENT',
  strategy: 'STRATEGY',
  setup: 'SETUP',
  direction: 'DIRECTION',
  timeframe: 'TIMEFRAME',
  result: 'RESULT',
  emotion: 'EMOTION',
  ruleViolation: 'RULE VIOLATION',
  grade: 'GRADE',
};

export const formatGroupHeader = (groupBy) => GROUP_HEADER_LABELS[groupBy] || 'GROUP / ASSET';

const MONTH_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const formatShortPct = (val) => {
  if (val === null || val === undefined || !Number.isFinite(Number(val))) return '-';
  const num = Number(val);
  return `${num > 0 ? '+' : ''}${num.toFixed(1)}%`;
};

const formatCompactDate = (raw) => {
  if (!raw) return '';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return String(raw).slice(0, 10);
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit' });
};

// Helper to draw standard JAHZJOURNALS PDF Header using exact Ethnocentric lockup
const drawPdfHeader = (doc, title, subtitle, pageNum, totalPages, logoDataUrl = cachedBrandLogo) => {
  const pageWidth = doc.internal.pageSize.getWidth();

  // Deep Navy Header Bar matched seamlessly to /logo-lockup.png background (#060a13)
  doc.setFillColor(6, 10, 19);
  doc.rect(0, 0, pageWidth, 27, 'F');

  // Emerald Accent Bar
  doc.setFillColor(16, 185, 129);
  doc.rect(0, 26.5, pageWidth, 1.5, 'F');

  // Exact Ethnocentric Brand Lockup Image
  let hasLogo = false;
  if (logoDataUrl) {
    try {
      const props = doc.getImageProperties(logoDataUrl);
      const targetH = 14.5;
      const aspect = props?.width && props?.height ? props.width / props.height : 4.2;
      const targetW = Math.min(72, targetH * aspect);
      doc.addImage(logoDataUrl, 'PNG', 12, (26.5 - targetH) / 2, targetW, targetH);
      hasLogo = true;
    } catch (err) {
      console.warn('Could not render brand lockup in PDF header:', err);
    }
  }

  if (!hasLogo) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.setTextColor(239, 68, 68);
    doc.text('JAHZ', 14, 15.5);
    const w = doc.getTextWidth('JAHZ');
    doc.setTextColor(16, 185, 129);
    doc.text('JOURNALS', 14 + w + 1, 15.5);
  }

  // Report Title & Trader/Page Meta on Right
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(241, 245, 249);
  doc.text(title.toUpperCase(), pageWidth - 14, 11.5, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(148, 163, 184);
  const metaParts = [subtitle || new Date().toLocaleDateString()];
  if (pageNum && totalPages) metaParts.push(`Page ${pageNum} of ${totalPages}`);
  doc.text(metaParts.join('  |  '), pageWidth - 14, 18.5, { align: 'right' });
};

// Helper to draw standard JAHZJOURNALS PDF Footer
const drawPdfFooter = (doc) => {
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  doc.setLineWidth(0.4);
  doc.setDrawColor(226, 232, 240);
  doc.line(14, pageHeight - 12, pageWidth - 14, pageHeight - 12);

  doc.setFont('helvetica', 'italic');
  doc.setFontSize(7);
  doc.setTextColor(148, 163, 184);
  doc.text('Confidential — Generated for personal trading review on JAHZJOURNAL.COM', 14, pageHeight - 6);
  doc.text(`Generated: ${new Date().toUTCString()}`, pageWidth - 14, pageHeight - 6, { align: 'right' });
};

// Native Vector Line Chart (zero html2canvas / oklch bugs!)
const drawVectorLineChart = (doc, { x, y, w, h, points, strokeRgb = [16, 185, 129], valueFormatter = (v) => String(v), zeroLine = true, fillUnder = false }) => {
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(x, y, w, h, 2, 2, 'FD');

  if (!Array.isArray(points) || points.length < 2) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(148, 163, 184);
    doc.text('Not enough data points to plot curve.', x + w / 2, y + h / 2, { align: 'center' });
    return;
  }

  const padL = 22;
  const padR = 5;
  const padT = 6;
  const padB = 9;
  const plotX = x + padL;
  const plotY = y + padT;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const vals = points.map((pt) => Number(pt.value || 0));
  let minV = Math.min(...vals);
  let maxV = Math.max(...vals);
  if (zeroLine) {
    minV = Math.min(minV, 0);
    maxV = Math.max(maxV, 0);
  }
  if (maxV === minV) {
    maxV += 1;
    minV -= 1;
  }
  const range = maxV - minV;

  // Gridlines & Y labels
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.2);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.5);
  doc.setTextColor(100, 116, 139);

  const ticks = 4;
  for (let i = 0; i <= ticks; i++) {
    const ratio = i / ticks;
    const gy = plotY + plotH - ratio * plotH;
    const val = minV + ratio * range;
    doc.line(plotX, gy, plotX + plotW, gy);
    doc.text(valueFormatter(val), plotX - 2, gy + 1.5, { align: 'right' });
  }

  // Emphasize Zero Line
  if (zeroLine && minV < 0 && maxV > 0) {
    const zy = plotY + plotH - ((0 - minV) / range) * plotH;
    doc.setDrawColor(148, 163, 184);
    doc.setLineWidth(0.35);
    doc.line(plotX, zy, plotX + plotW, zy);
  }

  const coords = points.map((pt, i) => ({
    px: plotX + (i / Math.max(1, points.length - 1)) * plotW,
    py: plotY + plotH - ((Number(pt.value || 0) - minV) / range) * plotH,
  }));

  // Optional soft vertical bars beneath line for underwater area charts
  if (fillUnder) {
    const basePy = plotY + plotH - ((0 - minV) / range) * plotH;
    doc.setDrawColor(244, 63, 94);
    doc.setLineWidth(0.3);
    const step = Math.max(1, Math.floor(coords.length / 80));
    for (let i = 0; i < coords.length; i += step) {
      doc.line(coords[i].px, basePy, coords[i].px, coords[i].py);
    }
  }

  // Data Line
  doc.setDrawColor(strokeRgb[0], strokeRgb[1], strokeRgb[2]);
  doc.setLineWidth(0.85);
  for (let i = 1; i < coords.length; i++) {
    doc.line(coords[i - 1].px, coords[i - 1].py, coords[i].px, coords[i].py);
  }

  // Start/End X Labels
  doc.setFontSize(6.5);
  doc.setTextColor(100, 116, 139);
  const startLbl = points[0]?.label || '';
  const midLbl = points[Math.floor(points.length / 2)]?.label || '';
  const endLbl = points[points.length - 1]?.label || '';
  if (startLbl) doc.text(startLbl, plotX, y + h - 2.5);
  if (midLbl && points.length > 4) doc.text(midLbl, plotX + plotW / 2, y + h - 2.5, { align: 'center' });
  if (endLbl) doc.text(endLbl, plotX + plotW, y + h - 2.5, { align: 'right' });
};

// Native Vector Bar Chart
const drawVectorBarChart = (doc, { x, y, w, h, title, rightBadge = '', bars = [], defaultRgb = [14, 165, 233] }) => {
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(x, y, w, h, 2, 2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(15, 23, 42);
  doc.text(title, x + 3.5, y + 5.5);

  if (rightBadge) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.text(rightBadge, x + w - 3.5, y + 5.5, { align: 'right' });
  }

  const maxVal = Math.max(1, ...bars.map((b) => Number(b.value || 0)));
  if (!bars.length || bars.every((b) => Number(b.value || 0) === 0)) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(148, 163, 184);
    doc.text('No data yet', x + w / 2, y + h / 2 + 2, { align: 'center' });
    return;
  }

  const plotX = x + 4;
  const plotY = y + 9.5;
  const plotW = w - 8;
  const plotH = h - 17;

  // Baseline
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.25);
  doc.line(plotX, plotY + plotH, plotX + plotW, plotY + plotH);

  const visibleBars = bars.slice(0, 12);
  const slotW = plotW / visibleBars.length;
  const barW = Math.min(8, Math.max(2.2, slotW * 0.58));

  visibleBars.forEach((b, idx) => {
    const val = Number(b.value || 0);
    const bh = (val / maxVal) * (plotH - 3.5);
    const bx = plotX + idx * slotW + (slotW - barW) / 2;
    const by = plotY + plotH - bh;
    const rgb = b.color || defaultRgb;

    if (val > 0) {
      doc.setFillColor(rgb[0], rgb[1], rgb[2]);
      doc.roundedRect(bx, by, barW, Math.max(0.8, bh), 0.7, 0.7, 'F');
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(5.5);
      doc.setTextColor(51, 65, 85);
      doc.text(String(val), bx + barW / 2, by - 1, { align: 'center' });
    }

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(5.5);
    doc.setTextColor(100, 116, 139);
    const lbl = String(b.label || '').slice(0, visibleBars.length > 8 ? 3 : 6);
    doc.text(lbl, plotX + idx * slotW + slotW / 2, y + h - 2.5, { align: 'center' });
  });
};

const drawSectionTitle = (doc, text, y) => {
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text(text.toUpperCase(), 14, y);
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.35);
  doc.line(14, y + 1.5, doc.internal.pageSize.getWidth() - 14, y + 1.5);
  return y + 5.5;
};

/**
 * 1. GENERATE COMPLETE TRADER PERFORMANCE & ANALYTICS PDF REPORT
 */
export const generatePerformancePdfReport = async ({
  user,
  performance,
  equityCurve = [],
  equityMetrics,
  drawdown,
  drawdownAnalysis = null,
  monthlyMatrix = null,
  calendarData = null,
  calYear = null,
  calMonth = null,
  frequencyData = null,
  riskRewardData = [],
  directionPerformance = null,
  edgeSummary = null,
  aiInsights = null,
  curveMode = 'cumulative',
  filters = {},
  breakdownData = [],
  groupBy = '',
  accountName = '',
  currency = 'USD',
}) => {
  try {
    const logoDataUrl = await loadBrandLogo();
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const contentWidth = pageWidth - 28;
    const bottomLimit = pageHeight - 17;
    const subtitle = `Trader: ${user?.name || 'Trader'}`;

    let y = 34;
    const startNewPage = () => {
      doc.addPage();
      y = 34;
    };
    const ensureSpace = (neededHeight) => {
      if (y + neededHeight > bottomLimit) {
        startNewPage();
      }
    };

    // ─── SECTION 1: Report Period & Applied Filters ─────────────────────────
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(14, y, contentWidth, 21, 2, 2, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(15, 23, 42);
    doc.text('Report Period & Applied Filters', 18, y + 6);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(71, 85, 105);

    const accountLabel = accountName || (filters.accountId ? 'Selected Account' : 'All Accounts');
    const pairLabel = filters.pair ? String(filters.pair).trim().toUpperCase() : 'All Pairs';
    const filterLine1 = [
      `Account: ${accountLabel}`,
      `Date Range: ${filters.startDate || 'All Time'} to ${filters.endDate || 'Present'}`,
      `Currency: ${currency} ${filters.accountId ? '(Native)' : '(Normalized)'}`,
    ].join('  |  ');
    const filterParts2 = [
      `Pair: ${pairLabel}`,
      `Strategy: ${filters.strategy || 'All Strategies'}`,
      `Setup: ${filters.setup || 'All Setups'}`,
    ];
    if (filters.session) filterParts2.push(`Session: ${formatReportLabel(filters.session)}`);
    if (filters.direction) filterParts2.push(`Direction: ${formatReportLabel(filters.direction)}`);
    if (filters.result) filterParts2.push(`Result: ${formatReportLabel(filters.result)}`);

    doc.text(filterLine1, 18, y + 11.5);
    doc.text(filterParts2.join('  |  '), 18, y + 16.5);
    y += 27;

    // ─── SECTION 2: Executive Performance Metrics + Streaks Strip ───────────
    y = drawSectionTitle(doc, 'Executive Performance Metrics', y);

    const summaryStats = performance?.summary || {};
    const streaks = performance?.streaksAndExtremes || null;
    const netPnlVal = summaryStats.netRealisedProfitLoss !== undefined
      ? Number(summaryStats.netRealisedProfitLoss)
      : Number(summaryStats.totalPnl || summaryStats.netPnl || 0);
    const maxDdVal = drawdown?.maximumDrawdown !== undefined
      ? Number(drawdown.maximumDrawdown)
      : Number(drawdown?.maxDrawdown || drawdownAnalysis?.maxDd || 0);
    const recoveryFactor = maxDdVal > 0 ? (netPnlVal / maxDdVal).toFixed(2) : 'N/A';

    const avgWinStr = formatCurrency(summaryStats.averageWin || 0, currency, { maximumFractionDigits: 0 });
    const avgLossStr = formatCurrency(summaryStats.averageLoss || 0, currency, { maximumFractionDigits: 0 });
    const avgRrStr = summaryStats.averageRiskRewardRatio === null || summaryStats.averageRiskRewardRatio === undefined
      ? 'N/A'
      : `1 : ${Number(summaryStats.averageRiskRewardRatio || 0).toFixed(2)}`;
    const pfStr = summaryStats?.profitFactor === null || summaryStats?.profitFactor === undefined
      ? 'N/A'
      : Number(summaryStats.profitFactor || 0).toFixed(2);
    const wlbe = `${summaryStats.winningTrades || 0}W / ${summaryStats.losingTrades || 0}L / ${summaryStats.breakEvenTrades || 0}BE`;

    const metrics = [
      { label: 'TOTAL TRADES', value: String(summaryStats.totalTrades || 0), sub: `${summaryStats.closedTrades ?? summaryStats.totalTrades ?? 0} closed` },
      { label: 'WIN RATE', value: `${Number(summaryStats.winRate || 0).toFixed(1)}%`, sub: wlbe },
      { label: 'NET P&L', value: formatCurrency(netPnlVal, currency, { signDisplay: netPnlVal === 0 ? 'auto' : 'always' }), sub: 'Realized trading edge', color: netPnlVal >= 0 ? [16, 185, 129] : [225, 29, 72] },
      { label: 'PROFIT FACTOR', value: pfStr, sub: 'Gross win / Gross loss' },
      { label: 'EXPECTANCY', value: formatCurrency(Number(summaryStats.expectancy || 0), currency, { signDisplay: 'always' }), sub: 'Expected / trade' },
      { label: 'AVG WIN / LOSS', value: `${avgWinStr} / ${avgLossStr}`, sub: 'Average payout ratio', small: true },
      { label: 'AVG R:R', value: avgRrStr, sub: 'Planned risk-reward' },
      { label: 'MAX DRAWDOWN', value: formatCurrency(maxDdVal, currency), sub: 'Peak-to-trough drop', color: maxDdVal > 0 ? [225, 29, 72] : undefined },
      { label: 'RECOVERY FACTOR', value: recoveryFactor, sub: 'Net P&L / Max DD' },
    ];

    const colW = (contentWidth - 8) / 3;
    const cardH = 14.5;
    metrics.forEach((m, idx) => {
      const col = idx % 3;
      const row = Math.floor(idx / 3);
      const xPos = 14 + col * (colW + 4);
      const yPos = y + row * (cardH + 3);
      doc.setFillColor(241, 245, 249);
      doc.roundedRect(xPos, yPos, colW, cardH, 1.5, 1.5, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6);
      doc.setTextColor(100, 116, 139);
      doc.text(m.label, xPos + 3.5, yPos + 4.3);
      doc.setFontSize(m.small ? 8.5 : 10);
      if (m.color) doc.setTextColor(m.color[0], m.color[1], m.color[2]);
      else doc.setTextColor(15, 23, 42);
      doc.text(m.value, xPos + 3.5, yPos + 9.8);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6);
      doc.setTextColor(100, 116, 139);
      doc.text(m.sub, xPos + 3.5, yPos + 13);
    });
    y += 3 * (cardH + 3) + 1;

    if (streaks && Number(summaryStats.closedTrades ?? summaryStats.totalTrades ?? 0) > 0) {
      const stripItems = [
        { k: 'Best Streak', v: `${streaks.longestWinStreak || 0}W`, c: [16, 185, 129] },
        { k: 'Worst Streak', v: `${streaks.longestLossStreak || 0}L`, c: [225, 29, 72] },
        { k: 'Best Day', v: streaks.bestDay ? formatCurrency(streaks.bestDay.pnl, currency, { maximumFractionDigits: 0 }) : '—', c: [16, 185, 129] },
        { k: 'Worst Day', v: streaks.worstDay ? formatCurrency(streaks.worstDay.pnl, currency, { maximumFractionDigits: 0 }) : '—', c: [225, 29, 72] },
      ];
      const sw = (contentWidth - 6) / 4;
      stripItems.forEach((it, idx) => {
        const sx = 14 + idx * (sw + 2);
        doc.setFillColor(248, 250, 252);
        doc.setDrawColor(226, 232, 240);
        doc.roundedRect(sx, y, sw, 8.5, 1.2, 1.2, 'FD');
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(6.5);
        doc.setTextColor(100, 116, 139);
        doc.text(it.k, sx + 3, y + 5.5);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.5);
        doc.setTextColor(it.c[0], it.c[1], it.c[2]);
        doc.text(it.v, sx + sw - 3, y + 5.5, { align: 'right' });
      });
      y += 12.5;
    }

    // ─── SECTION 3: Account Cash Flow Summary (kept unchanged per user!) ────
    if (equityMetrics && (equityMetrics.hasCashFlowTransactions || Number(equityMetrics.netCashFlow || 0) !== 0)) {
      ensureSpace(26);
      y = drawSectionTitle(doc, 'ACCOUNT CASH FLOW SUMMARY (SEPARATE FROM TRADING P&L)', y);

      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(226, 232, 240);
      doc.roundedRect(14, y, contentWidth, 16, 1.5, 1.5, 'FD');

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(30, 41, 59);
      const cfLine1 = [
        `Opening: ${formatCurrency(equityMetrics.openingBalance || 0, currency)}`,
        `Deposits: ${formatCurrency(equityMetrics.deposits || 0, currency)}`,
        `Withdrawals: ${formatCurrency(equityMetrics.withdrawals || 0, currency)}`,
        `Payouts: ${formatCurrency(equityMetrics.payouts || 0, currency)}`,
        `Fees: ${formatCurrency(equityMetrics.fees || 0, currency)}`,
      ].join('  |  ');
      const cfLine2 = [
        `Adjustments: ${formatCurrency(equityMetrics.adjustments || 0, currency, { signDisplay: (equityMetrics.adjustments || 0) === 0 ? 'auto' : 'always' })}`,
        `Net Cash Flow: ${formatCurrency(equityMetrics.netCashFlow || 0, currency, { signDisplay: (equityMetrics.netCashFlow || 0) === 0 ? 'auto' : 'always' })}`,
        `Net Account Change: ${formatCurrency(equityMetrics.netAccountChange || 0, currency, { signDisplay: (equityMetrics.netAccountChange || 0) === 0 ? 'auto' : 'always' })}`,
        `Current Balance: ${formatCurrency(equityMetrics.currentAccountBalance || 0, currency)}`,
      ].join('  |  ');
      doc.text(cfLine1, 18, y + 6);
      doc.text(cfLine2, 18, y + 12);
      y += 21;
    }

    // ─── SECTION 4: Native Vector Performance / Equity Curve ────────────────
    if (Array.isArray(equityCurve) && equityCurve.length > 0) {
      ensureSpace(64);
      const curveKey = curveMode === 'percent'
        ? 'returnPercent'
        : curveMode === 'balance'
          ? 'accountBalance'
          : 'cumulativeProfitLoss';
      const curveTitle = curveMode === 'percent'
        ? 'Performance Curve — Return % (TWR)'
        : curveMode === 'balance'
          ? 'Performance Curve — Account Balance'
          : 'Performance Curve — Cumulative Trading P&L';
      const curveRgb = curveMode === 'percent'
        ? [14, 165, 233]
        : curveMode === 'balance'
          ? [99, 102, 241]
          : [16, 185, 129];

      y = drawSectionTitle(doc, curveTitle, y);
      const chartPts = equityCurve.map((pt) => ({
        value: Number(pt?.[curveKey] ?? pt?.equity ?? 0),
        label: formatCompactDate(pt?.timestamp || pt?.date || pt?.exitTime),
      }));
      drawVectorLineChart(doc, {
        x: 14,
        y,
        w: contentWidth,
        h: 50,
        points: chartPts,
        strokeRgb: curveRgb,
        zeroLine: curveMode !== 'balance',
        valueFormatter: (v) =>
          curveMode === 'percent'
            ? `${v.toFixed(1)}%`
            : formatCurrency(v, currency, { maximumFractionDigits: 0 }),
      });
      y += 55;
    }

    // ─── SECTION 5: Edge Summary & Long vs Short ────────────────────────────
    const hasDir = Array.isArray(directionPerformance) && directionPerformance.length > 0;
    if (edgeSummary || hasDir) {
      ensureSpace(34);
      y = drawSectionTitle(doc, 'Edge Summary & Directional Split', y);
      const halfW = (contentWidth - 4) / 2;

      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(226, 232, 240);
      doc.roundedRect(14, y, halfW, 24, 1.5, 1.5, 'FD');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7);
      doc.setTextColor(15, 23, 42);
      doc.text(`EDGE SUMMARY (BY ${formatGroupHeader(groupBy)})`, 17.5, y + 5);

      doc.setFontSize(7.2);
      const edgeLines = [
        edgeSummary?.bestPnl
          ? { lbl: 'Strongest:', val: `${formatReportLabel(edgeSummary.bestPnl.label)} (${formatCurrency(edgeSummary.bestPnl.netRealisedProfitLoss, currency)})`, c: [16, 185, 129] }
          : { lbl: 'Strongest:', val: '—', c: [100, 116, 139] },
        edgeSummary?.worstPnl
          ? { lbl: 'Weakest:', val: `${formatReportLabel(edgeSummary.worstPnl.label)} (${formatCurrency(edgeSummary.worstPnl.netRealisedProfitLoss, currency)})`, c: [225, 29, 72] }
          : { lbl: 'Weakest:', val: '—', c: [100, 116, 139] },
        edgeSummary?.bestWinRate
          ? { lbl: 'Best Win %:', val: `${formatReportLabel(edgeSummary.bestWinRate.label)} (${Number(edgeSummary.bestWinRate.winRate || 0).toFixed(1)}%)`, c: [14, 165, 233] }
          : { lbl: 'Best Win %:', val: '—', c: [100, 116, 139] },
      ];
      edgeLines.forEach((el, i) => {
        const ly = y + 10.5 + i * 4.8;
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(100, 116, 139);
        doc.text(el.lbl, 17.5, ly);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(el.c[0], el.c[1], el.c[2]);
        doc.text(el.val, 14 + halfW - 3.5, ly, { align: 'right' });
      });

      const rx = 14 + halfW + 4;
      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(226, 232, 240);
      doc.roundedRect(rx, y, halfW, 24, 1.5, 1.5, 'FD');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7);
      doc.setTextColor(15, 23, 42);
      doc.text('LONG VS SHORT EXECUTION', rx + 3.5, y + 5);

      const longD = (directionPerformance || []).find((d) => String(d.key).toUpperCase() === 'BUY');
      const shortD = (directionPerformance || []).find((d) => String(d.key).toUpperCase() === 'SELL');
      [
        { title: 'Long (BUY)', d: longD, rowY: y + 11.5 },
        { title: 'Short (SELL)', d: shortD, rowY: y + 18.5 },
      ].forEach(({ title, d, rowY }) => {
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.2);
        doc.setTextColor(30, 41, 59);
        doc.text(title, rx + 3.5, rowY);
        if (d) {
          const pnl = Number(d.netRealisedProfitLoss || 0);
          doc.setFont('helvetica', 'normal');
          doc.setTextColor(100, 116, 139);
          doc.text(`${d.totalTrades || 0} trades · ${Number(d.winRate || 0).toFixed(1)}% WR`, rx + halfW * 0.52, rowY, { align: 'center' });
          doc.setFont('helvetica', 'bold');
          doc.setTextColor(pnl >= 0 ? 16 : 225, pnl >= 0 ? 185 : 29, pnl >= 0 ? 129 : 72);
          doc.text(formatCurrency(pnl, currency, { signDisplay: pnl === 0 ? 'auto' : 'always' }), rx + halfW - 3.5, rowY, { align: 'right' });
        } else {
          doc.setFont('helvetica', 'normal');
          doc.setTextColor(148, 163, 184);
          doc.text('No trades', rx + halfW - 3.5, rowY, { align: 'right' });
        }
      });

      y += 29;
    }

    // ─── SECTION 6: Actionable Insights ─────────────────────────────────────
    if (Array.isArray(aiInsights) && aiInsights.length > 0) {
      const wrappedInsights = aiInsights.map((txt) => doc.splitTextToSize(`• ${txt}`, contentWidth - 8));
      const boxH = 6 + wrappedInsights.reduce((acc, lines) => acc + lines.length * 3.8 + 1.2, 0);
      ensureSpace(boxH + 10);
      y = drawSectionTitle(doc, 'Key Insights & Takeaways', y);
      doc.setFillColor(240, 253, 244);
      doc.setDrawColor(167, 243, 208);
      doc.roundedRect(14, y, contentWidth, boxH, 1.5, 1.5, 'FD');
      let iy = y + 5;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(20, 83, 45);
      wrappedInsights.forEach((lines) => {
        doc.text(lines, 18, iy);
        iy += lines.length * 3.8 + 1.2;
      });
      y += boxH + 6;
    }

    // ─── SECTION 7: Monthly Return Matrix (Performance by Month) ────────────
    if (monthlyMatrix?.rows?.length > 0) {
      const matrixH = 15 + monthlyMatrix.rows.length * 8 + 10;
      ensureSpace(matrixH);
      const valKey = monthlyMatrix.hasCashFlowEvents ? 'accumCurrentPct' : 'accumInitialPct';
      const basisLbl = monthlyMatrix.hasCashFlowEvents ? 'Running Capital (TWR)' : 'Total Funded';
      y = drawSectionTitle(doc, `Performance by Month (${basisLbl})`, y);

      const yearW = 14;
      const ytdW = 16;
      const mW = (contentWidth - yearW - ytdW) / 12;

      doc.setFillColor(30, 41, 59);
      doc.rect(14, y, contentWidth, 6.5, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6);
      doc.setTextColor(255, 255, 255);
      doc.text('YEAR', 14 + yearW / 2, y + 4.3, { align: 'center' });
      MONTH_LABELS.forEach((ml, i) => {
        doc.text(ml.toUpperCase(), 14 + yearW + i * mW + mW / 2, y + 4.3, { align: 'center' });
      });
      doc.text('YTD', 14 + yearW + 12 * mW + ytdW / 2, y + 4.3, { align: 'center' });
      y += 6.5;

      monthlyMatrix.rows.forEach((row) => {
        if (y + 8 > bottomLimit) startNewPage();
        doc.setFillColor(241, 245, 249);
        doc.setDrawColor(226, 232, 240);
        doc.rect(14, y, yearW, 7.5, 'FD');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(6.5);
        doc.setTextColor(15, 23, 42);
        doc.text(String(row.year), 14 + yearW / 2, y + 4.8, { align: 'center' });

        (row.months || []).forEach((m, i) => {
          const v = m[valKey];
          const cx = 14 + yearW + i * mW;
          if (v !== null && v !== undefined && Number.isFinite(Number(v))) {
            const num = Number(v);
            if (num > 0) doc.setFillColor(220, 252, 231);
            else if (num < 0) doc.setFillColor(255, 228, 230);
            else doc.setFillColor(248, 250, 252);
            doc.rect(cx, y, mW, 7.5, 'FD');
            doc.setTextColor(num > 0 ? 5 : num < 0 ? 190 : 30, num > 0 ? 122 : num < 0 ? 18 : 41, num > 0 ? 85 : num < 0 ? 60 : 59);
          } else {
            doc.setFillColor(248, 250, 252);
            doc.rect(cx, y, mW, 7.5, 'FD');
            doc.setTextColor(148, 163, 184);
          }
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(5.7);
          doc.text(formatShortPct(v), cx + mW / 2, y + 4.8, { align: 'center' });
        });

        const ytdV = row.ytd?.[valKey];
        const yx = 14 + yearW + 12 * mW;
        if (ytdV !== null && ytdV !== undefined && Number.isFinite(Number(ytdV))) {
          const n = Number(ytdV);
          if (n > 0) doc.setFillColor(16, 185, 129);
          else if (n < 0) doc.setFillColor(225, 29, 72);
          else doc.setFillColor(226, 232, 240);
          doc.rect(yx, y, ytdW, 7.5, 'FD');
          doc.setTextColor(255, 255, 255);
        } else {
          doc.setFillColor(241, 245, 249);
          doc.rect(yx, y, ytdW, 7.5, 'FD');
          doc.setTextColor(100, 116, 139);
        }
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(6);
        doc.text(formatShortPct(ytdV), yx + ytdW / 2, y + 4.8, { align: 'center' });
        y += 7.5;
      });
      y += 6;
    }

    // ─── SECTION 8: Trade Frequency Breakdown (3-up Vector Bar Charts) ──────
    if (frequencyData) {
      ensureSpace(44);
      y = drawSectionTitle(doc, 'Average Trade Frequency', y);
      const fw = (contentWidth - 6) / 3;
      const fh = 34;

      const dItems = (frequencyData.daily?.data || []).map((d) => ({ label: d.label, value: Number(d.count || 0) }));
      const wItems = (frequencyData.weekly?.data || []).map((d) => ({ label: d.label, value: Number(d.count || 0) }));
      const mItems = (frequencyData.monthly?.data || []).map((d) => ({ label: d.label, value: Number(d.count || 0) }));

      drawVectorBarChart(doc, { x: 14, y, w: fw, h: fh, title: 'Trades / Day', rightBadge: `Avg ${frequencyData.daily?.average ?? 0}`, bars: dItems, defaultRgb: [56, 189, 248] });
      drawVectorBarChart(doc, { x: 14 + fw + 3, y, w: fw, h: fh, title: 'Trades / Week', rightBadge: `Avg ${frequencyData.weekly?.average ?? 0}`, bars: wItems, defaultRgb: [2, 132, 199] });
      drawVectorBarChart(doc, { x: 14 + 2 * (fw + 3), y, w: fw, h: fh, title: 'Trades / Month', rightBadge: `Avg ${frequencyData.monthly?.average ?? 0}`, bars: mItems, defaultRgb: [29, 78, 216] });
      y += fh + 7;
    }

    // ─── SECTION 9: Drawdown Recovery & Risk-Reward Distribution ────────────
    const hasDd = Boolean(drawdownAnalysis || drawdown);
    const hasRr = Array.isArray(riskRewardData) && riskRewardData.length > 0;
    if (hasDd || hasRr) {
      ensureSpace(50);
      y = drawSectionTitle(doc, 'Drawdown Analysis & Risk-Reward Distribution', y);
      const halfW = (contentWidth - 4) / 2;

      if (hasDd) {
        const ddSeries = (drawdownAnalysis?.drawdownSeries || (drawdown?.data || []).map((pt) => ({
          timestamp: pt.timestamp,
          dd: Number(pt.drawdownAmount || 0),
        }))).map((pt) => ({
          value: -Math.abs(Number(pt.dd || 0)),
          label: formatCompactDate(pt.timestamp),
        }));
        drawVectorLineChart(doc, {
          x: 14,
          y,
          w: halfW,
          h: 34,
          points: ddSeries,
          strokeRgb: [225, 29, 72],
          fillUnder: true,
          valueFormatter: (v) => formatCurrency(v, currency, { maximumFractionDigits: 0 }),
        });
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(6.5);
        doc.setTextColor(71, 85, 105);
        const ddMeta = [
          `Max DD: ${formatCurrency(drawdownAnalysis?.maxDd ?? maxDdVal, currency)}`,
          `Current: ${formatCurrency(drawdownAnalysis?.currentDd ?? 0, currency)}`,
          `Recovery: ${drawdownAnalysis?.recoveryPct ?? 100}%`,
          `Underwater: ${drawdownAnalysis?.longestStreak ?? 0} trades`,
        ].join('  ·  ');
        doc.text(ddMeta, 14, y + 38.5);
      }

      const rrPalette = [[244, 63, 94], [245, 158, 11], [14, 165, 233], [16, 185, 129]];
      const rrBars = (riskRewardData || []).map((r, i) => ({
        label: r.label || r.key || '',
        value: Number(r.count || 0),
        color: rrPalette[i % rrPalette.length],
      }));
      drawVectorBarChart(doc, {
        x: 14 + halfW + 4,
        y,
        w: halfW,
        h: 34,
        title: 'Risk-Reward Buckets',
        rightBadge: 'Trades',
        bars: rrBars,
      });

      y += 45;
    }

    // ─── SECTION 10: Performance Calendar Heatmap (Active Month) ────────────
    if (calendarData?.gridDays?.length > 0) {
      const weeks = Math.ceil(calendarData.gridDays.length / 7);
      const cellH = 11.5;
      const needed = 16 + weeks * cellH + 4;
      ensureSpace(needed);

      const mLabel = calMonth ? MONTH_NAMES[calMonth - 1] : '';
      const calTitle = `Performance Calendar — ${mLabel} ${calYear || ''}`.trim();
      y = drawSectionTitle(doc, calTitle, y);

      if (calendarData.monthSummary && calendarData.monthSummary.tradeCount > 0) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.2);
        doc.setTextColor(71, 85, 105);
        doc.text(
          `${calendarData.monthSummary.tradeCount} closed trades  ·  Month P&L: ${formatCurrency(calendarData.monthSummary.pnl, currency, { signDisplay: 'always' })}`,
          14,
          y + 0.5
        );
        y += 4;
      }

      const cellW = contentWidth / 7;
      const weekdays = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];
      doc.setFillColor(30, 41, 59);
      doc.rect(14, y, contentWidth, 5.5, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6);
      doc.setTextColor(255, 255, 255);
      weekdays.forEach((wd, i) => {
        doc.text(wd, 14 + i * cellW + cellW / 2, y + 3.8, { align: 'center' });
      });
      y += 5.5;

      calendarData.gridDays.forEach((day, idx) => {
        const col = idx % 7;
        const row = Math.floor(idx / 7);
        const cx = 14 + col * cellW;
        const cy = y + row * cellH;
        const inMo = day.inMonth !== false;
        const pnl = Number(day.pnl || 0);

        if (!inMo) {
          doc.setFillColor(248, 250, 252);
        } else if (day.hasTrades && pnl > 0) {
          doc.setFillColor(220, 252, 231);
        } else if (day.hasTrades && pnl < 0) {
          doc.setFillColor(255, 228, 230);
        } else {
          doc.setFillColor(255, 255, 255);
        }
        doc.setDrawColor(226, 232, 240);
        doc.rect(cx, cy, cellW, cellH, 'FD');

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(6);
        doc.setTextColor(inMo ? 30 : 160, inMo ? 41 : 174, inMo ? 59 : 192);
        doc.text(String(day.day || ''), cx + cellW - 1.5, cy + 3.2, { align: 'right' });

        if (day.hasTrades) {
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(5.2);
          doc.setTextColor(100, 116, 139);
          doc.text(`${day.tradeCount}t`, cx + 1.5, cy + 3.2);

          doc.setFont('helvetica', 'bold');
          doc.setFontSize(6);
          doc.setTextColor(pnl > 0 ? 5 : pnl < 0 ? 190 : 30, pnl > 0 ? 122 : pnl < 0 ? 18 : 41, pnl > 0 ? 85 : pnl < 0 ? 60 : 59);
          doc.text(formatCurrency(pnl, currency, { maximumFractionDigits: 0 }), cx + cellW / 2, cy + 8.5, { align: 'center' });
        }
      });

      y += weeks * cellH + 7;
    }

    // ─── SECTION 11: Complete Performance Breakdown Table (ALL rows!) ────────
    if (Array.isArray(breakdownData) && breakdownData.length > 0) {
      ensureSpace(24);
      y = drawSectionTitle(doc, `Performance Breakdown Summary (${formatGroupHeader(groupBy)})`, y);

      const drawTableHeader = () => {
        doc.setFillColor(30, 41, 59);
        doc.rect(14, y, contentWidth, 6.8, 'F');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(6.5);
        doc.setTextColor(255, 255, 255);
        doc.text(formatGroupHeader(groupBy), 18, y + 4.6);
        doc.text('TRADES', 82, y + 4.6, { align: 'center' });
        doc.text('WIN RATE', 108, y + 4.6, { align: 'center' });
        doc.text('AVG R:R', 132, y + 4.6, { align: 'center' });
        doc.text('PROFIT FACTOR', 158, y + 4.6, { align: 'center' });
        doc.text('NET P&L', pageWidth - 18, y + 4.6, { align: 'right' });
        y += 6.8;
      };

      drawTableHeader();

      breakdownData.forEach((item, index) => {
        if (y + 6.5 > bottomLimit) {
          startNewPage();
          y = drawSectionTitle(doc, 'Performance Breakdown Summary (Continued)', y);
          drawTableHeader();
        }

        doc.setFillColor(index % 2 === 0 ? 255 : 248, index % 2 === 0 ? 255 : 250, index % 2 === 0 ? 255 : 252);
        doc.rect(14, y, contentWidth, 6.2, 'F');

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.5);
        doc.setTextColor(30, 41, 59);
        const itemLabel = formatReportLabel(item.label || item.group || item.pair || item.key || 'Group');
        const itemTrades = String(item.associatedTradeCount ?? item.totalTrades ?? item.trades ?? item.count ?? 0);
        const rr = item.averageRiskRewardRatio === null || item.averageRiskRewardRatio === undefined
          ? 'N/A'
          : `1:${Number(item.averageRiskRewardRatio).toFixed(2)}`;
        const pf = item.profitFactor === null || item.profitFactor === undefined
          ? 'N/A'
          : Number(item.profitFactor).toFixed(2);
        const pnl = Number(item.netRealisedProfitLoss ?? item.pnl ?? item.netPnl ?? 0);

        doc.text(itemLabel.slice(0, 32), 18, y + 4.3);
        doc.text(itemTrades, 82, y + 4.3, { align: 'center' });
        doc.text(`${Number(item.winRate || 0).toFixed(1)}%`, 108, y + 4.3, { align: 'center' });
        doc.text(rr, 132, y + 4.3, { align: 'center' });
        doc.text(pf, 158, y + 4.3, { align: 'center' });

        doc.setFont('helvetica', 'bold');
        doc.setTextColor(pnl >= 0 ? 16 : 225, pnl >= 0 ? 185 : 29, pnl >= 0 ? 129 : 72);
        doc.text(formatCurrency(pnl, currency, { signDisplay: pnl === 0 ? 'auto' : 'always' }), pageWidth - 18, y + 4.3, { align: 'right' });

        y += 6.2;
      });
    }

    // ─── Stamp accurate Header ("Page X of N") & Footer on EVERY page ──────
    const totalPages = doc.internal.getNumberOfPages();
    for (let i = 1; i <= totalPages; i++) {
      doc.setPage(i);
      drawPdfHeader(doc, 'TRADER PERFORMANCE & ANALYTICS REPORT', subtitle, i, totalPages, logoDataUrl);
      drawPdfFooter(doc);
    }

    const fileName = `JahzJournal_Performance_Report_${new Date().toISOString().slice(0, 10)}.pdf`;
    doc.save(fileName);
    return true;
  } catch (err) {
    console.error('PDF Generation Error:', err);
    throw new Error('Failed to generate performance PDF report');
  }
};

/**
 * 2. GENERATE WEEKLY REVIEW PDF REPORT
 */
export const generateWeeklyPdfReport = async ({ user, weeklyData, aiCoaching, currency = 'USD' }) => {
  try {
    await loadBrandLogo();
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();

    const weeklyAccount = weeklyData?.tradingAccount || weeklyData?.account;
    const weeklyCurrency = weeklyAccount?.currency || currency || 'USD';

    drawPdfHeader(doc, 'WEEKLY TRADING PERFORMANCE REVIEW', `Trader: ${user?.name || 'Trader'}`, 1, 1);
    drawPdfFooter(doc);

    let y = 36;

    // Header Summary Box
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(14, y, pageWidth - 28, 20, 2, 2, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(15, 23, 42);
    const startDateStr = weeklyData?.weekStartDate ? new Date(weeklyData.weekStartDate).toLocaleDateString() : '';
    const endDateStr = weeklyData?.weekEndDate ? new Date(weeklyData.weekEndDate).toLocaleDateString() : '';
    doc.text(`Weekly Review Overview${startDateStr ? ` (${startDateStr} - ${endDateStr})` : ''}`, 18, y + 7);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(`Date Executed: ${new Date(weeklyData?.createdAt || Date.now()).toLocaleDateString()}  |  Account: ${weeklyAccount?.name || 'All Accounts'} (${weeklyCurrency})`, 18, y + 14);

    y += 26;

    // Key Stats Cards (4 items: Weekly P&L, Trades, Win Rate, Discipline Score)
    const netPnlVal = weeklyData?.netProfitLoss !== undefined && weeklyData?.netProfitLoss !== null
      ? Number(weeklyData.netProfitLoss)
      : Number(weeklyData?.netPnl || 0);

    const stats = [
      { label: 'Weekly P&L', value: formatCurrency(netPnlVal, weeklyCurrency, { signDisplay: netPnlVal === 0 ? 'auto' : 'always' }), color: netPnlVal >= 0 ? [16, 185, 129] : [225, 29, 72] },
      { label: 'Trades Executed', value: String(weeklyData?.totalTrades || 0), color: [15, 23, 42] },
      { label: 'Win Rate', value: `${Number(weeklyData?.winRate || 0).toFixed(1)}%`, color: [15, 23, 42] },
      { label: 'Discipline Score', value: weeklyData?.disciplineScore !== undefined && weeklyData?.disciplineScore !== null ? `${weeklyData.disciplineScore}/100` : 'N/A', color: [245, 158, 11] }
    ];

    const colWidth = (pageWidth - 28 - 15) / 4;
    stats.forEach((s, i) => {
      const xPos = 14 + i * (colWidth + 5);
      doc.setFillColor(241, 245, 249);
      doc.roundedRect(xPos, y, colWidth, 14, 1.5, 1.5, 'F');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7);
      doc.setTextColor(100, 116, 139);
      doc.text(s.label.toUpperCase(), xPos + 4, y + 5);

      doc.setFontSize(9.5);
      doc.setTextColor(s.color[0], s.color[1], s.color[2]);
      doc.text(s.value, xPos + 4, y + 11);
    });

    y += 22;

    if (weeklyData?.cashFlow?.transactionCount > 0) {
      const cf = weeklyData.cashFlow;
      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(226, 232, 240);
      doc.roundedRect(14, y, pageWidth - 28, 14, 1.5, 1.5, 'FD');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.5);
      doc.setTextColor(15, 23, 42);
      doc.text('WEEKLY ACCOUNT CASH FLOW (EXCLUDED FROM TRADING P&L)', 18, y + 5);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(71, 85, 105);
      doc.text(
        `Deposits: ${formatCurrency(cf.deposits || 0, weeklyCurrency)}  |  Withdrawals: ${formatCurrency(cf.withdrawals || 0, weeklyCurrency)}  |  Payouts: ${formatCurrency(cf.payouts || 0, weeklyCurrency)}  |  Fees: ${formatCurrency(cf.fees || 0, weeklyCurrency)}  |  Net Cash Flow: ${formatCurrency(cf.netCashFlow || 0, weeklyCurrency, { signDisplay: (cf.netCashFlow || 0) === 0 ? 'auto' : 'always' })}`,
        18,
        y + 10.5
      );
      y += 18;
    }

    // Safely Parse AI Coaching Data
    let parsedAi = aiCoaching;
    if (!parsedAi && weeklyData?.aiSummary) {
      try {
        parsedAi = typeof weeklyData.aiSummary === 'string' ? JSON.parse(weeklyData.aiSummary) : weeklyData.aiSummary;
      } catch (e) {
        parsedAi = { weeklySummary: weeklyData.aiSummary };
      }
    }

    if (parsedAi && typeof parsedAi === 'object') {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10.5);
      doc.setTextColor(15, 23, 42);
      doc.text('JAHZ AI WEEKLY COACHING & INSIGHTS', 14, y);
      y += 7;

      const aiSections = [
        { title: 'Weekly Execution Summary', text: parsedAi.weeklySummary || parsedAi.summary },
        { title: 'Key Strengths Identified', text: parsedAi.mainStrength || parsedAi.strengths },
        { title: 'Key Weaknesses & Areas to Watch', text: parsedAi.mainWeakness || parsedAi.weaknesses },
        { title: 'Actionable Next Steps', text: parsedAi.recommendedAction || parsedAi.actionPlan }
      ].filter(s => Boolean(s.text));

      if (aiSections.length > 0) {
        aiSections.forEach(sec => {
          if (y > pageHeight - 35) {
            doc.addPage();
            drawPdfHeader(doc, 'WEEKLY TRADING PERFORMANCE REVIEW', `Trader: ${user?.name || 'Trader'}`, 2, 2);
            drawPdfFooter(doc);
            y = 36;
          }

          // Section Title
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(8.5);
          doc.setTextColor(124, 58, 237); // Purple 600
          doc.text(sec.title.toUpperCase(), 16, y);
          y += 5.5; // Clear separation baseline between title and body

          // Section Body Text with generous line-height
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(8);
          doc.setTextColor(30, 41, 59);

          const lines = doc.splitTextToSize(String(sec.text), pageWidth - 36);
          lines.forEach((line, lineIdx) => {
            if (y > pageHeight - 20) {
              doc.addPage();
              drawPdfHeader(doc, 'WEEKLY TRADING PERFORMANCE REVIEW', `Trader: ${user?.name || 'Trader'}`, 2, 2);
              drawPdfFooter(doc);
              y = 36;
            }
            doc.text(line, 16, y);
            y += 4.5;
          });

          y += 5; // Spacing after section block
        });
      }
      y += 3;
    }

    // Trader Reflection Notes (if logged)
    const reflections = [
      { label: 'Main Mistake Logged', val: weeklyData?.mainMistake },
      { label: 'Personal Lesson Learned', val: weeklyData?.personalLesson },
      { label: "Next Week's Focus Area", val: weeklyData?.nextWeekFocus },
      { label: 'General Execution Reflection', val: weeklyData?.generalReflection }
    ].filter(r => Boolean(r.val && String(r.val).trim()));

    if (reflections.length > 0) {
      if (y > pageHeight - 40) {
        doc.addPage();
        drawPdfHeader(doc, 'WEEKLY TRADING PERFORMANCE REVIEW', `Trader: ${user?.name || 'Trader'}`, 2, 2);
        drawPdfFooter(doc);
        y = 36;
      }

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10.5);
      doc.setTextColor(15, 23, 42);
      doc.text('TRADER SELF-REFLECTIONS & NOTES', 14, y);
      y += 7;

      reflections.forEach(r => {
        if (y > pageHeight - 25) {
          doc.addPage();
          drawPdfHeader(doc, 'WEEKLY TRADING PERFORMANCE REVIEW', `Trader: ${user?.name || 'Trader'}`, 2, 2);
          drawPdfFooter(doc);
          y = 36;
        }

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8.5);
        doc.setTextColor(100, 116, 139);
        doc.text(r.label.toUpperCase(), 16, y);
        y += 5.5;

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8);
        doc.setTextColor(30, 41, 59);

        const lines = doc.splitTextToSize(String(r.val), pageWidth - 36);
        lines.forEach((line) => {
          if (y > pageHeight - 20) {
            doc.addPage();
            drawPdfHeader(doc, 'WEEKLY TRADING PERFORMANCE REVIEW', `Trader: ${user?.name || 'Trader'}`, 2, 2);
            drawPdfFooter(doc);
            y = 36;
          }
          doc.text(line, 16, y);
          y += 4.5;
        });

        y += 4;
      });
    }

    const fileName = `JahzJournal_Weekly_Report_${new Date().toISOString().slice(0, 10)}.pdf`;
    doc.save(fileName);
    return true;
  } catch (err) {
    console.error('Weekly PDF Error:', err);
    throw new Error('Failed to generate weekly review PDF report');
  }
};

/**
 * 3. GENERATE SUPER ADMIN BUSINESS INTELLIGENCE PDF REPORT
 */
export const generateBusinessIntelligencePdfReport = async ({ user, execData, tradeData, aiData }) => {
  try {
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const pageWidth = doc.internal.pageSize.getWidth();

    drawPdfHeader(doc, 'EXECUTIVE BUSINESS INTELLIGENCE REPORT', `Admin: ${user?.name || 'Super Admin'}`, 1, 1);
    drawPdfFooter(doc);

    let y = 36;

    // Executive Summary Header
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(15, 23, 42);
    doc.text('PLATFORM HEALTH & METRICS OVERVIEW', 14, y);
    y += 6;

    const platformStats = [
      { label: 'Total Users', value: String(execData?.platformHealth?.totalUsers || 0) },
      { label: 'Active Founders', value: String(execData?.platformHealth?.activeFounders || 0) },
      { label: 'Total Trades Logged', value: String(execData?.productUsage?.totalTradesLogged || 0) },
      { label: 'AI Transmissions', value: String(execData?.productUsage?.totalAiRequests || 0) },
      { label: 'Monthly Revenue', value: String(execData?.revenue?.mrrText || '$0.00') },
      { label: 'Annualized Revenue', value: String(execData?.revenue?.arrText || '$0.00') }
    ];

    const colWidth = (pageWidth - 28 - 10) / 3;
    const rowHeight = 14;

    platformStats.forEach((m, idx) => {
      const col = idx % 3;
      const row = Math.floor(idx / 3);
      const xPos = 14 + col * (colWidth + 5);
      const yPos = y + row * (rowHeight + 4);

      doc.setFillColor(241, 245, 249);
      doc.roundedRect(xPos, yPos, colWidth, rowHeight, 1.5, 1.5, 'F');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7);
      doc.setTextColor(100, 116, 139);
      doc.text(m.label.toUpperCase(), xPos + 4, yPos + 5);

      doc.setFontSize(10);
      doc.setTextColor(15, 23, 42);
      doc.text(m.value, xPos + 4, yPos + 11);
    });

    y += 2 * (rowHeight + 4) + 10;

    // Live Platform Trade Intelligence Table
    if (tradeData?.recentTrades && tradeData.recentTrades.length > 0) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10);
      doc.setTextColor(15, 23, 42);
      doc.text('RECENT PLATFORM TRADES INSPECTION', 14, y);
      y += 6;

      doc.setFillColor(30, 41, 59);
      doc.rect(14, y, pageWidth - 28, 7, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7);
      doc.setTextColor(255, 255, 255);
      doc.text('TRADER', 18, y + 5);
      doc.text('ACCOUNT', 75, y + 5);
      doc.text('PAIR', 125, y + 5);
      doc.text('RESULT', 155, y + 5);
      doc.text('P&L', pageWidth - 18, y + 5, { align: 'right' });
      y += 7;

      tradeData.recentTrades.slice(0, 15).forEach((t, idx) => {
        if (y > doc.internal.pageSize.getHeight() - 20) return;

        doc.setFillColor(idx % 2 === 0 ? 255 : 248, idx % 2 === 0 ? 255 : 250, idx % 2 === 0 ? 255 : 252);
        doc.rect(14, y, pageWidth - 28, 6, 'F');

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.5);
        doc.setTextColor(30, 41, 59);
        doc.text(t.tradingAccount?.user?.name || 'Trader', 18, y + 4.5);
        doc.text(t.tradingAccount?.name || 'Account', 75, y + 4.5);
        doc.text(t.pair || '-', 125, y + 4.5);
        doc.text(t.result || 'OPEN', 155, y + 4.5);

        const pnl = Number(t.pnl || 0);
        doc.setTextColor(pnl >= 0 ? 16 : 225, pnl >= 0 ? 185 : 29, pnl >= 0 ? 129 : 72);
        doc.text(`${pnl >= 0 ? '+' : ''}$${pnl.toFixed(2)}`, pageWidth - 18, y + 4.5, { align: 'right' });

        y += 6;
      });
    }

    const fileName = `JahzJournal_Business_Intelligence_Report_${new Date().toISOString().slice(0, 10)}.pdf`;
    doc.save(fileName);
    return true;
  } catch (err) {
    console.error('BI PDF Error:', err);
    throw new Error('Failed to generate business intelligence PDF report');
  }
};

/**
 * 4. GENERATE EVALUATOR-READY PROP FIRM COMPLIANCE PDF REPORT
 */
export const generatePropFirmCompliancePdfReport = async ({
  account,
  compliance,
  trades = [],
}) => {
  try {
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const pageWidth = doc.internal.pageSize.getWidth();
    const currency = account?.currency || 'USD';
    const propFirm = account?.propFirmAccount || {};

    // Header & Footer
    drawPdfHeader(
      doc,
      'PROP FIRM COMPLIANCE & RISK AUDIT REPORT',
      `${propFirm.customFirmName || propFirm.firmName || 'Prop Firm'} • ${account?.name || 'Evaluation'}`,
      1,
      1
    );
    drawPdfFooter(doc);

    let y = 36;

    // 1. Account & Program Overview Box
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(14, y, pageWidth - 28, 26, 2, 2, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(15, 23, 42);
    doc.text('ACCOUNT & PROGRAM SPECIFICATION', 18, y + 6);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);

    const isFunded = propFirm.accountStatus === 'FUNDED' || ['INSTANT_FUNDED', 'ALREADY_FUNDED'].includes(propFirm.evaluationType);
    const line1 = [
      `Firm: ${propFirm.customFirmName || propFirm.firmName || 'N/A'}`,
      `Program: ${propFirm.programmeName || 'Evaluation'}`,
      `Account Size: ${Number(account.startingBalance || 0).toLocaleString()} ${currency}`,
      `Model: ${propFirm.drawdownType || 'STATIC'}`
    ].join('   |   ');

    const line2 = [
      `Status: ${propFirm.accountStatus || 'ACTIVE'}`,
      `Phase: ${isFunded ? 'FUNDED' : compliance?.currentPhase?.name || `Phase ${propFirm.currentPhaseNumber || 1}`}`,
      `Reset Clock: ${propFirm.dailyResetTime || '00:00'} ${propFirm.dailyResetTimezone || 'UTC'}`,
      `Audit Date: ${new Date().toISOString().split('T')[0]}`
    ].join('   |   ');

    doc.text(line1, 18, y + 13);
    doc.text(line2, 18, y + 19);

    y += 32;

    // 2. Authoritative KPI Metrics Grid
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(15, 23, 42);
    doc.text('DETERMINISTIC COMPLIANCE AUDIT METRICS', 14, y);
    y += 4;

    const overall = compliance?.overallDrawdown || {};
    const daily = compliance?.dailyLoss || {};
    const progress = compliance?.challengeProgress || {};
    const days = compliance?.tradingDays || {};
    const consistency = compliance?.consistency || {};

    const kpiMetrics = [
      { label: 'Current Balance', value: `$${Number(compliance?.currentBalance ?? account.currentBalance ?? 0).toLocaleString()}` },
      { label: 'Peak High-Water Mark', value: `$${Number(overall.highWaterMark || account.startingBalance || 0).toLocaleString()}` },
      { label: 'Liquidation Floor', value: `$${Number(overall.liquidationFloor || 0).toLocaleString()}` },
      { label: 'Drawdown Allowance', value: `$${Number(overall.remainingAllowanceAmount || 0).toLocaleString()}` },
      { label: 'Daily Loss Limit', value: `$${Number(daily.limitAmount || 0).toLocaleString()}` },
      { label: 'Remaining Daily Buffer', value: `$${Number(daily.remainingAllowanceAmount || 0).toLocaleString()}` },
      { label: 'Trading Days Satisfied', value: `${days.completedDays || 0} / ${days.requiredDays || 'None'}` },
      { label: 'Best-Day Profit %', value: `${(consistency.bestDayPercent || 0).toFixed(1)}%` },
    ];

    const colWidth = (pageWidth - 28 - 9) / 4;
    const rowHeight = 15;

    kpiMetrics.forEach((m, idx) => {
      const col = idx % 4;
      const row = Math.floor(idx / 4);
      const xPos = 14 + col * (colWidth + 3);
      const yPos = y + row * (rowHeight + 3);

      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(226, 232, 240);
      doc.roundedRect(xPos, yPos, colWidth, rowHeight, 1.5, 1.5, 'FD');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.5);
      doc.setTextColor(100, 116, 139);
      doc.text(m.label.toUpperCase(), xPos + 3.5, yPos + 4.5);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9);
      doc.setTextColor(15, 23, 42);
      doc.text(m.value, xPos + 3.5, yPos + 10.5);
    });

    y += 2 * (rowHeight + 3) + 6;

    if (compliance?.cashFlowSummary?.hasCashFlowTransactions) {
      const pcf = compliance.cashFlowSummary;
      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(226, 232, 240);
      doc.roundedRect(14, y, pageWidth - 28, 13, 1.5, 1.5, 'FD');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7);
      doc.setTextColor(15, 23, 42);
      doc.text('TRADING PERFORMANCE VS PAYOUTS / CASH FLOW', 18, y + 4.5);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.2);
      doc.setTextColor(51, 65, 85);
      doc.text(
        `Trading P&L: ${formatCurrency(pcf.realisedTradingPnl || 0, currency, { signDisplay: 'always' })}  |  Payouts: ${formatCurrency(pcf.payouts || 0, currency)}  |  Fees/Adj/Other Net Cash Flow: ${formatCurrency(pcf.netCashFlow || 0, currency, { signDisplay: 'always' })}  |  Cash Balance: ${formatCurrency(pcf.currentBalance || 0, currency)}`,
        18,
        y + 9.5
      );
      y += 16;
    }

    // 3. Rule Compliance Verdict Banner
    doc.setFillColor(
      compliance?.summaryStatus === 'BREACH_DETECTED' ? 254 : 240,
      compliance?.summaryStatus === 'BREACH_DETECTED' ? 242 : 253,
      compliance?.summaryStatus === 'BREACH_DETECTED' ? 242 : 244
    );
    doc.setDrawColor(
      compliance?.summaryStatus === 'BREACH_DETECTED' ? 248 : 167,
      compliance?.summaryStatus === 'BREACH_DETECTED' ? 113 : 243,
      compliance?.summaryStatus === 'BREACH_DETECTED' ? 113 : 208
    );
    doc.roundedRect(14, y, pageWidth - 28, 14, 2, 2, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(
      compliance?.summaryStatus === 'BREACH_DETECTED' ? 185 : 6,
      compliance?.summaryStatus === 'BREACH_DETECTED' ? 28 : 95,
      compliance?.summaryStatus === 'BREACH_DETECTED' ? 28 : 70
    );
    doc.text(`COMPLIANCE VERDICT: ${compliance?.summaryStatus || 'EVALUATED'}`, 18, y + 6);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(51, 65, 85);
    doc.text(
      overall.explanation ||
      'Account operates safely within permitted drawdown and daily loss parameters based on closed trade ledger.',
      18,
      y + 10.5
    );

    y += 20;

    // 4. Chronological Trade Audit Table
    const tradeList = trades.length > 0 ? trades : account.trades || [];
    if (tradeList.length > 0) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10);
      doc.setTextColor(15, 23, 42);
      doc.text('AUDITABLE TRADE LEDGER INSPECTION', 14, y);
      y += 5;

      doc.setFillColor(15, 23, 42);
      doc.rect(14, y, pageWidth - 28, 6.5, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7);
      doc.setTextColor(255, 255, 255);
      doc.text('DATE', 18, y + 4.5);
      doc.text('PAIR', 50, y + 4.5);
      doc.text('DIR', 80, y + 4.5);
      doc.text('LOTS', 105, y + 4.5);
      doc.text('RESULT', 135, y + 4.5);
      doc.text('NET P&L', pageWidth - 18, y + 4.5, { align: 'right' });
      y += 6.5;

      tradeList.slice(0, 18).forEach((t, idx) => {
        if (y > doc.internal.pageSize.getHeight() - 22) return;

        doc.setFillColor(idx % 2 === 0 ? 255 : 248, idx % 2 === 0 ? 255 : 250, idx % 2 === 0 ? 255 : 252);
        doc.rect(14, y, pageWidth - 28, 5.5, 'F');

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7);
        doc.setTextColor(30, 41, 59);

        const dateStr = (t.closedAt || t.exitTime || t.createdAt || '').slice(0, 10);
        doc.text(dateStr || 'Recent', 18, y + 4);
        doc.text(t.pair || '-', 50, y + 4);
        doc.text(t.direction || 'BUY', 80, y + 4);
        doc.text(String(t.lotSize || '0.10'), 105, y + 4);
        doc.text(t.result || 'CLOSED', 135, y + 4);

        const pnl = Number(t.profitLossAmount ?? t.pnl ?? 0);
        doc.setTextColor(pnl >= 0 ? 16 : 225, pnl >= 0 ? 185 : 29, pnl >= 0 ? 129 : 72);
        doc.text(`${pnl >= 0 ? '+' : ''}$${pnl.toFixed(2)}`, pageWidth - 18, y + 4, { align: 'right' });

        y += 5.5;
      });
    }

    // 5. Advisory Disclaimer Note
    y = Math.min(y + 4, doc.internal.pageSize.getHeight() - 18);
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(6.5);
    doc.setTextColor(148, 163, 184);
    doc.text(
      'Advisory Notice: This report provides deterministic compliance calculations based on journaled trades and broker sync. It does not replace live broker risk engines.',
      14,
      y
    );

    const safeName = (account?.name || 'Account').replace(/[^a-zA-Z0-9]/g, '_');
    const fileName = `JahzJournals_PropFirm_Compliance_${safeName}_${new Date().toISOString().slice(0, 10)}.pdf`;
    doc.save(fileName);
    return true;
  } catch (err) {
    console.error('Prop Firm PDF Error:', err);
    throw new Error('Failed to generate prop firm compliance PDF report.');
  }
};
