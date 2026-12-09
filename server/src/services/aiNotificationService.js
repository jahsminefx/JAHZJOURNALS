const { dispatchToUser } = require('./notificationOrchestratorService');
const { NOTIFICATION_CATEGORIES } = require('./notificationPreferenceService');

const AI_CATEGORY = NOTIFICATION_CATEGORIES.AI_ANALYSIS;

const notifyAiTradeCaptureCompleted = async ({
  userId,
  requestId,
  importedCount = 1,
  accountId = null,
}) => {
  if (!userId) return null;
  const count = Number(importedCount) || 1;
  return dispatchToUser({
    userId,
    type: 'AI_TRADE_CAPTURE_COMPLETED',
    preferenceCategory: AI_CATEGORY,
    category: 'SUCCESS',
    title: 'AI Trade Extraction Complete',
    message: `JAHZ AI extracted ${count} trade${count === 1 ? '' : 's'} into your workspace ready for review.`,
    pushTitle: 'JAHZ AI Extraction Ready',
    pushPreview: 'Your AI trade capture extraction finished. Open JAHZJOURNALS to verify.',
    actionUrl: accountId ? `/trades?accountId=${accountId}` : '/trades',
    channels: ['IN_APP', 'PUSH'],
    idempotencyKey: requestId ? `ai_capture_ok_${requestId}` : null,
    metadata: { requestId, importedCount: count },
  });
};

const notifyAiTradeCaptureFailed = async ({
  userId,
  requestId,
}) => {
  if (!userId) return null;
  return dispatchToUser({
    userId,
    type: 'AI_TRADE_CAPTURE_FAILED',
    preferenceCategory: AI_CATEGORY,
    category: 'WARNING',
    title: 'AI Trade Capture Needs Retry',
    message:
      'JAHZ AI could not safely extract trades from that input. Try uploading a clearer chart screenshot or retrying from Log Trades.',
    pushTitle: 'AI Trade Capture Failed',
    pushPreview: 'Your AI trade capture could not complete. Open JAHZJOURNALS to retry safely.',
    actionUrl: '/trades',
    channels: ['IN_APP', 'PUSH'],
    idempotencyKey: requestId ? `ai_capture_fail_${requestId}` : null,
    metadata: { requestId },
  });
};

const notifyAiTradeReviewCompleted = async ({ userId, requestId, tradeId, pair = null }) => {
  if (!userId) return null;
  return dispatchToUser({
    userId,
    type: 'AI_TRADE_REVIEW_COMPLETED',
    preferenceCategory: AI_CATEGORY,
    category: 'SUCCESS',
    title: 'AI Trade Review Ready',
    message: pair
      ? `Your AI Trade Review for ${pair} has finished and is ready inside your journal.`
      : 'Your AI Trade Review has finished and is ready inside your journal.',
    pushTitle: 'AI Trade Review Complete',
    pushPreview: 'Your AI Trade Review is ready in JAHZJOURNALS.',
    actionUrl: tradeId ? `/trades/${tradeId}` : '/trades',
    channels: ['IN_APP', 'PUSH'],
    idempotencyKey: requestId ? `ai_review_${requestId}` : null,
    metadata: { requestId, tradeId },
  });
};

const notifyAiWeeklyCoachCompleted = async ({ userId, requestId, weeklyReviewId }) => {
  if (!userId) return null;
  return dispatchToUser({
    userId,
    type: 'AI_WEEKLY_COACH_COMPLETED',
    preferenceCategory: AI_CATEGORY,
    category: 'SUCCESS',
    title: 'Weekly AI Coach Ready',
    message: 'Your Weekly AI Coach coaching summary has been generated and saved to your review.',
    pushTitle: 'Weekly AI Coach Complete',
    pushPreview: 'Your Weekly AI Coach insights are ready in JAHZJOURNALS.',
    actionUrl: weeklyReviewId ? `/weekly-review?reviewId=${weeklyReviewId}` : '/weekly-review',
    channels: ['IN_APP', 'PUSH'],
    idempotencyKey: requestId ? `ai_weekly_coach_${requestId}` : null,
    metadata: { requestId, weeklyReviewId },
  });
};

const notifyAiVisionAnalysisCompleted = async ({
  userId,
  requestId,
  tradeId,
  screenshotId,
}) => {
  if (!userId) return null;
  return dispatchToUser({
    userId,
    type: 'AI_VISION_ANALYSIS_COMPLETED',
    preferenceCategory: AI_CATEGORY,
    category: 'SUCCESS',
    title: 'Screenshot Vision Analysis Complete',
    message: 'Chart screenshot visual review has finished and is attached to your trade record.',
    pushTitle: 'Vision Analysis Ready',
    pushPreview: 'Your Screenshot Vision analysis is ready in JAHZJOURNALS.',
    actionUrl: tradeId ? `/trades/${tradeId}` : '/trades',
    channels: ['IN_APP', 'PUSH'],
    idempotencyKey: requestId ? `ai_vision_${requestId}` : null,
    metadata: { requestId, tradeId, screenshotId },
  });
};

const notifyAiEdgeFinderCompleted = async ({ userId, requestId }) => {
  if (!userId) return null;
  return dispatchToUser({
    userId,
    type: 'AI_EDGE_FINDER_COMPLETED',
    preferenceCategory: AI_CATEGORY,
    category: 'SUCCESS',
    title: 'Edge Finder Analysis Ready',
    message: 'Your historical edge pattern breakdown has been generated inside Analytics.',
    pushTitle: 'Edge Finder Complete',
    pushPreview: 'Your Edge Finder analysis is ready to explore in JAHZJOURNALS.',
    actionUrl: '/analytics?tab=edge-finder',
    channels: ['IN_APP', 'PUSH'],
    idempotencyKey: requestId ? `ai_edge_${requestId}` : null,
    metadata: { requestId },
  });
};

const notifyAiEdgeFinderNeedsTrades = async ({
  userId,
  closedTradeCount = 0,
  requiredCount = 10,
}) => {
  if (!userId) return null;
  const remaining = Math.max(1, requiredCount - closedTradeCount);
  const dateKey = new Date().toISOString().slice(0, 10);
  return dispatchToUser({
    userId,
    type: 'AI_EDGE_FINDER_NEEDS_TRADES',
    preferenceCategory: AI_CATEGORY,
    category: 'INFO',
    title: 'Edge Finder Needs More Closed Trades',
    message: `You currently have ${closedTradeCount} closed trade${closedTradeCount === 1 ? '' : 's'}. Log ${remaining} more closed trade${remaining === 1 ? '' : 's'} to run Edge Finder.`,
    pushTitle: 'Edge Finder Needs More Data',
    pushPreview: 'Log more closed trades to unlock Edge Finder insights.',
    actionUrl: '/trades',
    channels: ['IN_APP'],
    idempotencyKey: `ai_edge_need_${userId}_${dateKey}`,
    cooldownMinutes: 24 * 60,
    metadata: { closedTradeCount, requiredCount },
  });
};

const notifyAiDailyReviewCompleted = async ({ userId, requestId, dailyReviewId }) => {
  if (!userId) return null;
  return dispatchToUser({
    userId,
    type: 'AI_DAILY_REVIEW_COMPLETED',
    preferenceCategory: AI_CATEGORY,
    category: 'SUCCESS',
    title: 'Daily AI Review Complete',
    message: 'Your Daily AI Review summary has been generated and saved to your journal.',
    pushTitle: 'Daily AI Review Ready',
    pushPreview: 'Your Daily AI Review is ready in JAHZJOURNALS.',
    actionUrl: dailyReviewId ? `/daily-review?reviewId=${dailyReviewId}` : '/daily-review',
    channels: ['IN_APP', 'PUSH'],
    idempotencyKey: requestId ? `ai_daily_${requestId}` : null,
    metadata: { requestId, dailyReviewId },
  });
};

const notifyAiStalledOrFailed = async ({ userId, aiRequest }) => {
  if (!userId || !aiRequest) return null;
  const ft = String(aiRequest.featureType || '').toUpperCase();
  if (ft === 'SCREENSHOT_TRADE_CAPTURE') {
    return notifyAiTradeCaptureFailed({ userId, requestId: aiRequest.id });
  }
  return dispatchToUser({
    userId,
    type: 'AI_ANALYSIS_FAILED',
    preferenceCategory: AI_CATEGORY,
    category: 'WARNING',
    title: 'AI Analysis Timed Out',
    message: 'An AI analysis request timed out cleanly without counting against you. You can retry safely anytime.',
    pushTitle: 'AI Request Needs Retry',
    pushPreview: 'An AI analysis did not complete. Open JAHZJOURNALS to retry.',
    actionUrl: '/analytics',
    channels: ['IN_APP', 'PUSH'],
    idempotencyKey: `ai_stalled_${aiRequest.id}`,
    metadata: { requestId: aiRequest.id, featureType: ft },
  });
};

module.exports = {
  notifyAiTradeCaptureCompleted,
  notifyAiTradeCaptureFailed,
  notifyAiTradeReviewCompleted,
  notifyAiWeeklyCoachCompleted,
  notifyAiVisionAnalysisCompleted,
  notifyAiEdgeFinderCompleted,
  notifyAiEdgeFinderNeedsTrades,
  notifyAiDailyReviewCompleted,
  notifyAiStalledOrFailed,
};
