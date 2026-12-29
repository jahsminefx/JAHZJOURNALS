import { jsPDF } from 'jspdf';
import html2canvas from 'html2canvas';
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
    const res = await fetch('/icon-192.png');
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

// Helper to draw standard JAHZJOURNALS PDF Header
const drawPdfHeader = (doc, title, subtitle, pageNum, totalPages, logoDataUrl = cachedBrandLogo) => {
  const pageWidth = doc.internal.pageSize.getWidth();

  // Dark Header Bar
  doc.setFillColor(15, 23, 42); // Slate 900
  doc.rect(0, 0, pageWidth, 28, 'F');

  // Emerald Accent Bar
  doc.setFillColor(16, 185, 129); // Emerald 500
  doc.rect(0, 27, pageWidth, 1.5, 'F');

  // Embedded Brand Logo Icon (fallback shifts text left so no blank gap appears)
  let hasLogo = false;
  if (logoDataUrl) {
    try {
      doc.addImage(logoDataUrl, 'PNG', 14, 5, 16, 16);
      hasLogo = true;
    } catch (err) {
      console.warn('Could not render logo in PDF header:', err);
    }
  }

  // Brand Logo Text: JAHZ (Red) JOURNALS (Green)
  const textX = hasLogo ? 34 : 14;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);

  // "JAHZ" in Red (#EF4444)
  doc.setTextColor(239, 68, 68);
  doc.text('JAHZ', textX, 14);

  const jahzWidth = doc.getTextWidth('JAHZ');

  // "JOURNALS" in Emerald (#10B981)
  doc.setTextColor(16, 185, 129);
  doc.text('JOURNALS', textX + jahzWidth + 1, 14);

  // Document Title Subheader below logo
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(148, 163, 184); // Slate 400
  doc.text(title.toUpperCase(), textX, 21);

  // Date & Page Numbers on Right
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(203, 213, 225);
  doc.text(subtitle || new Date().toLocaleDateString(), pageWidth - 14, 14, { align: 'right' });
  if (pageNum && totalPages) {
    doc.text(`Page ${pageNum} of ${totalPages}`, pageWidth - 14, 21, { align: 'right' });
  }
};

// Helper to draw standard JAHZJOURNALS PDF Footer
const drawPdfFooter = (doc) => {
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  doc.setLineWidth(0.5);
  doc.setDrawColor(226, 232, 240);
  doc.line(14, pageHeight - 12, pageWidth - 14, pageHeight - 12);

  doc.setFont('helvetica', 'italic');
  doc.setFontSize(7);
  doc.setTextColor(148, 163, 184);
  doc.text('Confidential — Generated for personal trading review on JAHZJOURNAL.COM', 14, pageHeight - 6);
  doc.text(`Generated: ${new Date().toUTCString()}`, pageWidth - 14, pageHeight - 6, { align: 'right' });
};

/**
 * 1. GENERATE TRADER PERFORMANCE PDF REPORT
 */
export const generatePerformancePdfReport = async ({
  user,
  performance,
  equityMetrics,
  drawdown,
  filters = {},
  breakdownData = [],
  groupBy = '',
  accountName = '',
  chartElementRef = null,
  currency = 'USD',
}) => {
  try {
    const logoDataUrl = await loadBrandLogo();
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const pageWidth = doc.internal.pageSize.getWidth();

    // Header & Footer
    drawPdfHeader(doc, 'TRADER PERFORMANCE & ANALYTICS REPORT', `Trader: ${user?.name || 'Trader'}`, 1, 1, logoDataUrl);
    drawPdfFooter(doc);

    let y = 36;

    // Report Information Card
    doc.setFillColor(248, 250, 252); // Slate 50
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(14, y, pageWidth - 28, 22, 2, 2, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(15, 23, 42);
    doc.text(`Report Period & Applied Filters`, 18, y + 6);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);

    const accountLabel = accountName || (filters.accountId ? 'Selected Account' : 'All Accounts');
    const pairLabel = filters.pair ? String(filters.pair).trim().toUpperCase() : 'All Pairs';
    const filterLine1 = [
      `Account: ${accountLabel}`,
      `Date Range: ${filters.startDate || 'All Time'} to ${filters.endDate || 'Present'}`,
      `Currency: ${currency} ${filters.accountId ? '(Native)' : '(Normalized)'}`,
    ].join('  |  ');
    const filterLine2 = [
      `Pair: ${pairLabel}`,
      `Strategy: ${filters.strategy || 'All Strategies'}`,
      `Setup: ${filters.setup || 'All Setups'}`,
    ].join('  |  ');
    doc.text(filterLine1, 18, y + 12);
    doc.text(filterLine2, 18, y + 17);

    y += 28;

    // Executive Metrics KPI Grid
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(15, 23, 42);
    doc.text('EXECUTIVE PERFORMANCE METRICS', 14, y);
    y += 4;

    const summaryStats = performance?.summary || {};
    const netPnlVal = summaryStats.netRealisedProfitLoss !== undefined
      ? Number(summaryStats.netRealisedProfitLoss)
      : Number(summaryStats.totalPnl || summaryStats.netPnl || 0);

    const maxDdVal = drawdown?.maximumDrawdown !== undefined
      ? Number(drawdown.maximumDrawdown)
      : Number(drawdown?.maxDrawdown || 0);

    const metrics = [
      { label: 'Total Trades', value: String(summaryStats.totalTrades || 0) },
      { label: 'Win Rate', value: `${Number(summaryStats.winRate || 0).toFixed(1)}%` },
      { label: 'Net P&L', value: formatCurrency(netPnlVal, currency, { signDisplay: netPnlVal === 0 ? 'auto' : 'always' }) },
      { label: 'Profit Factor', value: summaryStats?.profitFactor === null || summaryStats?.profitFactor === undefined ? 'N/A' : String(summaryStats.profitFactor || '0.00') },
      { label: 'Max Drawdown', value: formatCurrency(maxDdVal, currency) },
      { label: 'Expectancy', value: formatCurrency(Number(summaryStats.expectancy || 0), currency, { signDisplay: 'always' }) },
    ];

    const colWidth = (pageWidth - 28 - 10) / 3;
    const rowHeight = 14;

    metrics.forEach((m, idx) => {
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
      if (m.label === 'Net P&L') {
        doc.setTextColor(netPnlVal >= 0 ? 16 : 225, netPnlVal >= 0 ? 185 : 29, netPnlVal >= 0 ? 129 : 72);
      } else {
        doc.setTextColor(15, 23, 42);
      }
      doc.text(m.value, xPos + 4, yPos + 11);
    });

    y += 2 * (rowHeight + 4) + 6;

    if (equityMetrics && (equityMetrics.hasCashFlowTransactions || Number(equityMetrics.netCashFlow || 0) !== 0)) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.5);
      doc.setTextColor(15, 23, 42);
      doc.text('ACCOUNT CASH FLOW SUMMARY (SEPARATE FROM TRADING P&L)', 14, y);
      y += 4;

      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(226, 232, 240);
      doc.roundedRect(14, y, pageWidth - 28, 18, 1.5, 1.5, 'FD');

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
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
      doc.text(cfLine1, 18, y + 6.5);
      doc.text(cfLine2, 18, y + 13);
      y += 23;
    }

    // Optional Chart Rendering
    if (chartElementRef && chartElementRef.current) {
      try {
        const canvas = await html2canvas(chartElementRef.current, { scale: 1.5 });
        const imgData = canvas.toDataURL('image/png');
        const imgWidth = pageWidth - 28;
        const imgHeight = (canvas.height * imgWidth) / canvas.width;

        if (y + imgHeight < doc.internal.pageSize.getHeight() - 20) {
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(10);
          doc.setTextColor(15, 23, 42);
          doc.text('EQUITY CURVE & PERFORMANCE VISUALIZATION', 14, y);
          y += 4;
          const maxChartH = Math.min(imgHeight, 68);
          doc.addImage(imgData, 'PNG', 14, y, imgWidth, maxChartH);
          y += maxChartH + 8;
        }
      } catch (chartErr) {
        console.warn('Could not capture chart image:', chartErr);
      }
    }

    // Breakdown Table
    if (breakdownData && breakdownData.length > 0) {
      if (y > doc.internal.pageSize.getHeight() - 50) {
        doc.addPage();
        drawPdfHeader(doc, 'TRADER PERFORMANCE BREAKDOWN', `Trader: ${user?.name || 'Trader'}`, 2, 2, logoDataUrl);
        drawPdfFooter(doc);
        y = 36;
      }

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10);
      doc.setTextColor(15, 23, 42);
      doc.text('PERFORMANCE BREAKDOWN SUMMARY', 14, y);
      y += 6;

      // Table Header
      doc.setFillColor(30, 41, 59);
      doc.rect(14, y, pageWidth - 28, 7, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7);
      doc.setTextColor(255, 255, 255);
      doc.text(formatGroupHeader(groupBy), 18, y + 5);
      doc.text('TRADES', 70, y + 5);
      doc.text('WIN RATE', 110, y + 5);
      doc.text('NET P&L', pageWidth - 18, y + 5, { align: 'right' });
      y += 7;

      // Table Rows
      breakdownData.slice(0, 15).forEach((item, index) => {
        if (y > doc.internal.pageSize.getHeight() - 20) return;

        doc.setFillColor(index % 2 === 0 ? 255 : 248, index % 2 === 0 ? 255 : 250, index % 2 === 0 ? 255 : 252);
        doc.rect(14, y, pageWidth - 28, 6, 'F');

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8);
        doc.setTextColor(30, 41, 59);
        const itemLabel = formatReportLabel(item.label || item.group || item.pair || item.key || 'Group');
        const itemTrades = String(item.totalTrades ?? item.trades ?? item.count ?? 0);
        doc.text(itemLabel, 18, y + 4.5);
        doc.text(itemTrades, 70, y + 4.5);
        doc.text(`${Number(item.winRate || 0).toFixed(1)}%`, 110, y + 4.5);

        const pnl = Number(item.netRealisedProfitLoss ?? item.pnl ?? item.netPnl ?? 0);
        doc.setTextColor(pnl >= 0 ? 16 : 225, pnl >= 0 ? 185 : 29, pnl >= 0 ? 129 : 72);
        doc.text(formatCurrency(pnl, currency, { signDisplay: pnl === 0 ? 'auto' : 'always' }), pageWidth - 18, y + 4.5, { align: 'right' });

        y += 6;
      });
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
