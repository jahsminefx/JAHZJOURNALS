const prisma = require('../config/prisma');
const { enqueueAiJob } = require('../jobs/queues/aiQueue');
const { buildLimitReachedPayload, getEffectivePlanKey } = require('../config/plans');
const { AI_FEATURE_LIMITS, getStartOfUtcMonth, checkAiAllowance } = require('../services/entitlementService');

const checkAiLimit = async (userId, userOrPlan, featureType) => {
  return checkAiAllowance(userOrPlan || userId, featureType);
};


const cleanupStalledAiRequests = async (userId = null, maxAgeMs = 60000) => {
  try {
    const cutoffDate = new Date(Date.now() - maxAgeMs);
    const whereClause = {
      status: { in: ['QUEUED', 'PROCESSING'] },
      createdAt: { lt: cutoffDate }
    };

    if (userId) {
      whereClause.userId = userId;
    }

    const stalledRequests = await prisma.aiRequest.findMany({
      where: whereClause,
      select: { id: true, userId: true, tradeId: true, weeklyReviewId: true, featureType: true }
    });

    if (stalledRequests.length > 0) {
      const stalledIds = stalledRequests.map(r => r.id);
      await prisma.aiRequest.updateMany({
        where: { id: { in: stalledIds } },
        data: {
          status: 'FAILED',
          errorMessage: 'Jahz AI generation timed out after 60 seconds. Please try again.',
          completedAt: new Date()
        }
      });

      for (const req of stalledRequests) {
        if (req.tradeId) {
          await prisma.aiTradeReview.updateMany({
            where: { tradeId: req.tradeId, reviewStatus: 'PROCESSING' },
            data: { reviewStatus: 'FAILED', errorMessage: 'AI request timed out.' }
          }).catch(() => {});
        }
        if (req.userId) {
          const { notifyAiStalledOrFailed } = require('../services/aiNotificationService');
          notifyAiStalledOrFailed({ userId: req.userId, aiRequest: req }).catch(() => {});
        }
      }
    }

    return stalledRequests.length;
  } catch (err) {
    console.error('Error cleaning up stalled AI requests:', err);
    return 0;
  }
};

const cancelStalledAiRequests = async (req, res) => {
  try {
    const userId = req.user.id;
    const stalledRequests = await prisma.aiRequest.findMany({
      where: {
        userId,
        status: { in: ['QUEUED', 'PROCESSING'] }
      },
      select: { id: true, tradeId: true }
    });

    if (stalledRequests.length > 0) {
      const stalledIds = stalledRequests.map(r => r.id);
      await prisma.aiRequest.updateMany({
        where: { id: { in: stalledIds } },
        data: {
          status: 'FAILED',
          errorMessage: 'Generation cancelled by user.',
          completedAt: new Date()
        }
      });

      for (const r of stalledRequests) {
        if (r.tradeId) {
          await prisma.aiTradeReview.updateMany({
            where: { tradeId: r.tradeId, reviewStatus: 'PROCESSING' },
            data: { reviewStatus: 'FAILED', errorMessage: 'Generation cancelled by user.' }
          }).catch(() => {});
        }
      }
    }

    res.json({
      success: true,
      message: `Cleared ${stalledRequests.length} stuck AI generation(s).`,
      cancelledCount: stalledRequests.length
    });
  } catch (error) {
    console.error('Cancel Stalled AI Requests Error:', error);
    res.status(500).json({ message: 'Failed to cancel stuck AI generations.' });
  }
};

const generateTradeInsight = async (req, res) => {
  try {
    const { tradeId } = req.params;

    // Clean up any old stalled requests for user before checking existing
    await cleanupStalledAiRequests(req.user.id, 60000);

    const trade = await prisma.trade.findUnique({
      where: { id: tradeId },
      include: {
        tradingAccount: { select: { userId: true } },
      }
    });

    if (!trade || trade.tradingAccount.userId !== req.user.id) {
      return res.status(404).json({ message: 'Trade not found.' });
    }

    const limitCheck = await checkAiLimit(req.user.id, req.user, 'TRADE_REVIEW');
    if (!limitCheck.allowed) {
      return res.status(403).json(limitCheck.payload);
    }

    // Check if there is already a processing request
    const existingReq = await prisma.aiRequest.findFirst({
      where: {
        tradeId,
        featureType: 'TRADE_REVIEW',
        status: { in: ['QUEUED', 'PROCESSING'] }
      }
    });

    if (existingReq) {
      return res.status(400).json({ message: 'A review is already generating for this trade.' });
    }

    // Temporarily create aiTradeReview stub to ensure UI updates during refactoring stage
    await prisma.aiTradeReview.create({
      data: {
        tradeId,
        reviewStatus: 'PROCESSING',
      }
    });

    const aiRequest = await prisma.aiRequest.create({
      data: {
        userId: req.user.id,
        tradeId,
        featureType: 'TRADE_REVIEW',
        status: 'QUEUED',
        provider: 'Pending',
        model: 'Pending',
        promptVersion: '1.0'
      }
    });

    // Enqueue job via BullMQ fallback system
    await enqueueAiJob('processTradeReview', {
      aiRequestId: aiRequest.id,
      tradeId: tradeId,
      userId: req.user.id
    });

    res.json({
      success: true,
      message: 'Trade review generation has been queued.',
      requestId: aiRequest.id,
      status: 'PROCESSING'
    });
  } catch (error) {
    console.error('AI Insight Error:', error);
    res.status(500).json({ message: 'Our AI mentor encountered an error analyzing your trade.' });
  }
};

const generateWeeklyCoach = async (req, res) => {
  try {
    const { reviewId } = req.params;

    await cleanupStalledAiRequests(req.user.id, 60000);

    const review = await prisma.weeklyReview.findUnique({
      where: { id: reviewId },
      include: {
        tradingAccount: { select: { userId: true } }
      }
    });

    if (!review || (review.tradingAccount && review.tradingAccount.userId !== req.user.id) || (!review.tradingAccount && review.userId !== req.user.id)) {
      return res.status(404).json({ message: 'Review not found.' });
    }

    const limitCheck = await checkAiLimit(req.user.id, req.user, 'WEEKLY_COACH');
    if (!limitCheck.allowed) {
      return res.status(403).json(limitCheck.payload);
    }

    // Check existing
    const existingReq = await prisma.aiRequest.findFirst({
      where: {
        weeklyReviewId: reviewId,
        featureType: 'WEEKLY_COACH',
        status: { in: ['QUEUED', 'PROCESSING'] }
      }
    });

    if (existingReq) {
      return res.status(400).json({ message: 'A coaching summary is already generating for this review.' });
    }

    const aiRequest = await prisma.aiRequest.create({
      data: {
        userId: req.user.id,
        weeklyReviewId: reviewId,
        featureType: 'WEEKLY_COACH',
        status: 'QUEUED',
        provider: 'Pending',
        model: 'Pending',
        promptVersion: '1.0'
      }
    });

    await enqueueAiJob('processWeeklyCoach', {
      aiRequestId: aiRequest.id,
      weeklyReviewId: reviewId,
      userId: req.user.id
    });

    res.json({
      success: true,
      message: 'Weekly coach generation has been queued.',
      requestId: aiRequest.id,
      status: 'PROCESSING'
    });
  } catch (error) {
    console.error('AI Weekly Coach Error:', error);
    res.status(500).json({ message: 'Our AI coach encountered an error analyzing your week.' });
  }
}

const generateEdgeFinder = async (req, res) => {
  try {
    await cleanupStalledAiRequests(req.user.id, 60000);

    const limitCheck = await checkAiLimit(req.user.id, req.user, 'EDGE_FINDER');
    if (!limitCheck.allowed) {
      return res.status(403).json(limitCheck.payload);
    }

    const closedTradeCount = await prisma.trade.count({
      where: { tradingAccount: { userId: req.user.id }, status: 'CLOSED' }
    });

    if (closedTradeCount < 10) {
      const { notifyAiEdgeFinderNeedsTrades } = require('../services/aiNotificationService');
      notifyAiEdgeFinderNeedsTrades({
        userId: req.user.id,
        closedTradeCount,
        requiredCount: 10,
      }).catch(() => {});

      return res.status(400).json({ 
        message: `Not enough trading data yet to identify a reliable edge. (You currently have ${closedTradeCount} closed trade${closedTradeCount === 1 ? '' : 's'}; 10 required).` 
      });
    }

    const existingReq = await prisma.aiRequest.findFirst({
      where: {
        userId: req.user.id,
        featureType: 'EDGE_FINDER',
        status: { in: ['QUEUED', 'PROCESSING'] }
      }
    });

    if (existingReq) {
      return res.status(400).json({ 
        message: 'An edge analysis is already processing.',
        requestId: existingReq.id,
        status: existingReq.status
      });
    }

    const aiRequest = await prisma.aiRequest.create({
      data: {
        userId: req.user.id,
        featureType: 'EDGE_FINDER',
        status: 'QUEUED',
        provider: 'Pending',
        model: 'Pending',
        promptVersion: '1.0'
      }
    });

    await enqueueAiJob('processEdgeFinder', {
      aiRequestId: aiRequest.id,
      userId: req.user.id
    });

    res.json({
      success: true,
      message: 'Edge finder generation queued.',
      requestId: aiRequest.id,
      status: 'PROCESSING'
    });
  } catch (error) {
    console.error('AI Edge Finder Error:', error);
    res.status(500).json({ message: 'Error queueing edge finder.' });
  }
};

const getAiRequestStatus = async (req, res) => {
  try {
    const { requestId } = req.params;

    let aiReq = await prisma.aiRequest.findUnique({
      where: { id: requestId }
    });

    if (!aiReq || aiReq.userId !== req.user.id) {
      return res.status(404).json({ message: 'AI Request not found' });
    }

    // Stalled Request Recovery: If queued/processing for over 60 seconds, fail safely
    const isStalled = (aiReq.status === 'QUEUED' || aiReq.status === 'PROCESSING') &&
      (Date.now() - new Date(aiReq.createdAt).getTime() > 60000);

    if (isStalled) {
      aiReq = await prisma.aiRequest.update({
        where: { id: requestId },
        data: {
          status: 'FAILED',
          errorMessage: 'Jahz AI request timed out after 60 seconds. Please try again.',
          completedAt: new Date()
        }
      });
      if (aiReq.tradeId) {
        await prisma.aiTradeReview.updateMany({
          where: { tradeId: aiReq.tradeId, reviewStatus: 'PROCESSING' },
          data: { reviewStatus: 'FAILED', errorMessage: 'Jahz AI request timed out.' }
        }).catch(() => {});
      }
    }

    return res.json({
      id: aiReq.id,
      status: aiReq.status,
      featureType: aiReq.featureType,
      structuredOutput: aiReq.structuredOutput,
      errorMessage: aiReq.errorMessage,
      createdAt: aiReq.createdAt,
      completedAt: aiReq.completedAt
    });
  } catch (error) {
    console.error('getAiRequestStatus Error:', error);
    res.status(500).json({ message: 'Error checking AI request status' });
  }
};

const generateTradingPlan = async (req, res) => {
  try {
    const { strategy, pairs, risk, goals } = req.body;
    
    await cleanupStalledAiRequests(req.user.id, 60000);

    const limitCheck = await checkAiLimit(req.user.id, req.user, 'TRADING_PLAN');
    if (!limitCheck.allowed) {
      return res.status(403).json(limitCheck.payload);
    }

    const existingReq = await prisma.aiRequest.findFirst({
      where: { userId: req.user.id, featureType: 'TRADING_PLAN', status: { in: ['QUEUED', 'PROCESSING'] } }
    });

    if (existingReq) {
      return res.status(400).json({ message: 'A trading plan is already being generated.' });
    }

    const aiRequest = await prisma.aiRequest.create({
      data: {
        userId: req.user.id,
        featureType: 'TRADING_PLAN',
        status: 'QUEUED',
        provider: 'Pending',
        model: 'Pending',
        promptVersion: '1.0',
        inputSnapshot: { strategy, pairs, risk, goals }
      }
    });

    await enqueueAiJob('processTradingPlan', {
      aiRequestId: aiRequest.id,
      userId: req.user.id
    });

    res.json({ success: true, requestId: aiRequest.id, status: 'PROCESSING' });
  } catch (error) {
    console.error('Trading Plan Generation Error:', error);
    res.status(500).json({ message: 'Error generating trading plan.' });
  }
};

const generateVisionInsight = async (req, res) => {
  try {
    const { screenshotId } = req.body;
    
    if (!screenshotId) {
       return res.status(400).json({ message: 'Screenshot ID is required.' });
    }

    await cleanupStalledAiRequests(req.user.id, 60000);

    const screenshot = await prisma.tradeScreenshot.findUnique({
      where: { id: screenshotId },
      include: { trade: { include: { tradingAccount: { select: { userId: true } } } } }
    });

    if (!screenshot || screenshot.trade.tradingAccount.userId !== req.user.id) {
       return res.status(404).json({ message: 'Screenshot not found.' });
    }

    const limitCheck = await checkAiLimit(req.user.id, req.user, 'SCREENSHOT_REVIEW');
    if (!limitCheck.allowed) {
      return res.status(403).json(limitCheck.payload);
    }

    // Prevent duplicate processing for this exact screenshot across all in-flight jobs
    const activeVisionRequests = await prisma.aiRequest.findMany({
      where: {
        userId: req.user.id,
        featureType: 'SCREENSHOT_REVIEW',
        status: { in: ['QUEUED', 'PROCESSING'] },
      },
      select: { id: true, inputSnapshot: true },
      take: 25,
    });

    if (activeVisionRequests.some((r) => r.inputSnapshot?.screenshotId === screenshotId)) {
      return res.status(409).json({ message: 'This screenshot is already being analyzed.' });
    }

    const aiRequest = await prisma.aiRequest.create({
      data: {
        userId: req.user.id,
        tradeId: screenshot.tradeId,
        featureType: 'SCREENSHOT_REVIEW',
        status: 'QUEUED',
        provider: 'Pending',
        model: 'Pending',
        promptVersion: 'vision-1.1',
        inputSnapshot: { screenshotId }
      }
    });

    await enqueueAiJob('processVisionAnalysis', {
      aiRequestId: aiRequest.id,
      screenshotId,
      userId: req.user.id
    });

    res.json({
      success: true,
      message: 'Vision analysis queued.',
      requestId: aiRequest.id,
      status: 'PROCESSING'
    });

  } catch (error) {
    console.error('Vision Generation Error:', error);
    res.status(500).json({ message: 'Error queueing vision analysis.' });
  }
};

const getVisionInsight = async (req, res) => {
  try {
    const { screenshotId } = req.params;
    const recentRequests = await prisma.aiRequest.findMany({
      where: {
        userId: req.user.id,
        featureType: 'SCREENSHOT_REVIEW',
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });

    const matched = recentRequests.find((r) => r.inputSnapshot?.screenshotId === screenshotId);
    if (matched) return res.json(matched);

    return res.json(null);
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: 'Error retrieving vision insight' });
  }
};

const getAllVisionScreenshots = async (req, res) => {
  try {
    await cleanupStalledAiRequests(req.user.id, 60000);

    const screenshots = await prisma.tradeScreenshot.findMany({
      where: {
        trade: {
          tradingAccount: { userId: req.user.id },
        },
      },
      include: {
        trade: {
          select: {
            id: true,
            pair: true,
            direction: true,
            result: true,
            status: true,
            entryTimeframe: true,
            entryTime: true,
            profitLossAmount: true,
            setup: { select: { name: true } },
            tradingAccount: { select: { name: true, currency: true } },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });

    const visionRequests = await prisma.aiRequest.findMany({
      where: {
        userId: req.user.id,
        featureType: 'SCREENSHOT_REVIEW',
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
      select: {
        id: true,
        tradeId: true,
        status: true,
        structuredOutput: true,
        errorMessage: true,
        inputSnapshot: true,
        provider: true,
        model: true,
        createdAt: true,
        completedAt: true,
      },
    });

    const insightByScreenshot = new Map();
    for (const r of visionRequests) {
      const sid = r.inputSnapshot?.screenshotId;
      if (sid && !insightByScreenshot.has(sid)) {
        insightByScreenshot.set(sid, r);
      }
    }

    const items = screenshots.map((shot) => ({
      id: shot.id,
      tradeId: shot.tradeId,
      imageUrl: shot.imageUrl,
      screenshotType: shot.screenshotType,
      note: shot.note,
      createdAt: shot.createdAt,
      trade: shot.trade,
      visionInsight: insightByScreenshot.get(shot.id) || null,
    }));

    return res.json({ items });
  } catch (error) {
    console.error('Vision Screenshots Hub Error:', error);
    return res.status(500).json({ message: 'Error loading vision screenshots.' });
  }
};

const getVisionInsightsByTrade = async (req, res) => {
  try {
    const { tradeId } = req.params;
    const aiRequests = await prisma.aiRequest.findMany({
       where: {
         userId: req.user.id,
         tradeId: tradeId,
         featureType: 'SCREENSHOT_REVIEW'
       },
       orderBy: { createdAt: 'desc' }
    });
    
    res.json(aiRequests);
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'Error retrieving trade vision insights' });
  }
};

const generateJournalDraft = async (req, res) => {
  try {
    const { draftType, tradeData = {} } = req.body;
    const normalizedDraftType = String(draftType || 'AFTER').toUpperCase() === 'BEFORE' ? 'BEFORE' : 'AFTER';

    await cleanupStalledAiRequests(req.user.id, 60000);

    // Hydrate verified trade context from DB when tradeData.id is provided
    let verifiedTradeId = null;
    let enrichedTradeData = { ...(tradeData && typeof tradeData === 'object' ? tradeData : {}) };
    if (tradeData?.id) {
      const ownedTrade = await prisma.trade.findFirst({
        where: { id: tradeData.id, tradingAccount: { userId: req.user.id } },
        include: {
          setup: { select: { name: true } },
          ruleViolations: { include: { tradeRule: { select: { name: true } } } },
          emotionLogs: { select: { stage: true, emotion: true, intensity: true, note: true } },
        },
      });
      if (!ownedTrade) return res.status(404).json({ message: 'Trade not found or unauthorized.' });
      verifiedTradeId = ownedTrade.id;
      enrichedTradeData = {
        ...enrichedTradeData,
        id: ownedTrade.id,
        pair: ownedTrade.pair,
        direction: ownedTrade.direction,
        setupType: ownedTrade.setup?.name || enrichedTradeData.setupType || null,
        result: ownedTrade.result,
        profitLossAmount: ownedTrade.profitLossAmount,
        riskRewardRatio: ownedTrade.riskRewardRatio,
        higherTimeframe: enrichedTradeData.higherTimeframe || ownedTrade.higherTimeframe,
        entryTimeframe: enrichedTradeData.entryTimeframe || ownedTrade.entryTimeframe,
        htfBias: enrichedTradeData.htfBias || ownedTrade.htfBias,
        entryReason: enrichedTradeData.entryReason || ownedTrade.entryReason,
        exitReason: enrichedTradeData.exitReason || ownedTrade.exitReason,
        notesBefore: enrichedTradeData.notesBefore ?? ownedTrade.notesBefore,
        notesAfter: enrichedTradeData.notesAfter ?? ownedTrade.notesAfter,
        followedPlan: enrichedTradeData.followedPlan ?? ownedTrade.followedPlan,
        grade: enrichedTradeData.grade || ownedTrade.grade,
        ruleViolations: Array.isArray(enrichedTradeData.ruleViolations) && enrichedTradeData.ruleViolations.length > 0
          ? enrichedTradeData.ruleViolations
          : ownedTrade.ruleViolations.map((v) => ({ name: v.tradeRule?.name || 'Rule', severity: v.severity, note: v.note })),
        emotionLogs: Array.isArray(enrichedTradeData.emotionLogs) && enrichedTradeData.emotionLogs.length > 0
          ? enrichedTradeData.emotionLogs
          : ownedTrade.emotionLogs,
      };
    }
    const limitCheck = await checkAiLimit(req.user.id, req.user, 'JOURNAL_ASSISTANT');
    if (!limitCheck.allowed) return res.status(403).json(limitCheck.payload);

    const aiRequest = await prisma.aiRequest.create({
      data: {
        userId: req.user.id,
        tradeId: verifiedTradeId,
        featureType: 'JOURNAL_ASSISTANT',
        status: 'QUEUED',
        provider: 'Pending',
        model: 'Pending',
        promptVersion: '1.1',
        inputSnapshot: { draftType: normalizedDraftType, tradeData: enrichedTradeData },
      },
    });

    await enqueueAiJob('processJournalDraft', {
      aiRequestId: aiRequest.id,
      draftType: normalizedDraftType,
      tradeData: enrichedTradeData,
      userId: req.user.id,
    });

    res.json({ success: true, requestId: aiRequest.id, status: 'PROCESSING' });
  } catch (error) {
    console.error('Journal Draft Error:', error);
    res.status(500).json({ message: 'Error queueing journal draft.' });
  }
};

const getJournalDraft = async (req, res) => {
  try {
    const { requestId } = req.params;
    const reqData = await prisma.aiRequest.findFirst({
      where: { id: requestId, userId: req.user.id }
    });
    if (!reqData) return res.status(404).json({ message: 'Draft not found.' });
    res.json(reqData);
  } catch (error) {
    res.status(500).json({ message: 'Error retrieving draft logic.' });
  }
};

const attachTradeDataToRequests = async (requests) => {
  if (!requests || requests.length === 0) return [];
  const tradeIds = [...new Set(requests.map(r => r.tradeId).filter(Boolean))];
  if (tradeIds.length === 0) {
    return requests.map(r => ({ ...r, trade: null }));
  }

  const trades = await prisma.trade.findMany({
    where: { id: { in: tradeIds } },
    select: { id: true, pair: true, direction: true, result: true }
  });

  const tradeMap = new Map(trades.map(t => [t.id, t]));
  return requests.map(r => ({
    ...r,
    trade: r.tradeId ? tradeMap.get(r.tradeId) || null : null
  }));
};

const getAiOverview = async (req, res) => {
  try {
    // Auto-clean any stalled AI requests for user before counting processing
    await cleanupStalledAiRequests(req.user.id, 60000);

    const user = await prisma.user.findUnique({
      where: { id: req.user.id },
      include: { userSettings: true }
    });

    const startOfMonth = getStartOfUtcMonth();
    const nextMonth = new Date(Date.UTC(startOfMonth.getUTCFullYear(), startOfMonth.getUTCMonth() + 1, 1, 0, 0, 0, 0));

    const rawRecentRequests = await prisma.aiRequest.findMany({
      where: { userId: req.user.id, promptVersion: { not: 'cleared' } },
      orderBy: { createdAt: 'desc' },
      take: 10
    });
    const recentRequests = await attachTradeDataToRequests(rawRecentRequests);

    const processingCount = await prisma.aiRequest.count({
      where: { userId: req.user.id, status: { in: ['QUEUED', 'PROCESSING'] } }
    });

    const reviewableTrades = await prisma.trade.findMany({
      where: {
        tradingAccount: { userId: req.user.id },
        status: 'CLOSED',
        aiReviews: { none: {} }
      },
      orderBy: { exitTime: 'desc' },
      take: 5
    });

    res.json({
       plan: user.subscriptionPlan,
       consent: {
          enabled: user.userSettings?.enableJahzAi !== false,
          tradeAnalysis: user.userSettings?.allowTradeDataAnalysis !== false,
          screenshotAnalysis: user.userSettings?.allowScreenshotAnalysis === true,
       },
       recentRequests,
       processingCount,
       reviewableTrades,
       resetDate: nextMonth.toISOString()
    });
  } catch (error) {
    console.error('AI Overview Error:', error);
    res.status(500).json({ message: 'Error retrieving AI Overview' });
  }
};

const getAiUsage = async (req, res) => {
  try {
    await cleanupStalledAiRequests(req.user.id, 60000);

    const startOfMonth = getStartOfUtcMonth();

    const effectivePlan = getEffectivePlanKey(req.user);
    const limit = effectivePlan === 'STARTER' ? 5 : effectivePlan === 'PRO' ? 50 : effectivePlan === 'FREE' ? 0 : Infinity;

    const group = await prisma.aiRequest.groupBy({
      by: ['featureType'],
      where: {
        userId: req.user.id,
        status: 'COMPLETED',
        createdAt: { gte: startOfMonth }
      },
      _count: true
    });

    const usageByFeature = {};
    let totalCurrentMonth = 0;
    for (const row of group) {
       usageByFeature[row.featureType] = row._count;
       totalCurrentMonth += row._count;
    }
    
    const rawRequests = await prisma.aiRequest.findMany({
      where: { userId: req.user.id, promptVersion: { not: 'cleared' } },
      orderBy: { createdAt: 'desc' },
      take: 100
    });
    const requests = await attachTradeDataToRequests(rawRequests);

    const nextMonth = new Date(Date.UTC(startOfMonth.getUTCFullYear(), startOfMonth.getUTCMonth() + 1, 1, 0, 0, 0, 0));

    res.json({
       plan: effectivePlan,
       limit,
       featureLimits: AI_FEATURE_LIMITS[effectivePlan] || {},
       totalCurrentMonth,
       usageByFeature,
       resetDate: nextMonth.toISOString(),
       requests
    });
  } catch (error) {
    console.error('AI Usage Error:', error);
    res.status(500).json({ message: 'Error retrieving usage statistics' });
  }
};

const clearAiHistory = async (req, res) => {
  try {
     await prisma.aiRequest.updateMany({
       where: { userId: req.user.id, status: { notIn: ['QUEUED', 'PROCESSING'] } },
       data: { promptVersion: 'cleared' }
     });
     res.json({ message: 'AI history list has been cleared from view.' });
  } catch (error) {
     res.status(500).json({ message: 'Failed to clear AI history.' });
  }
};

const psychologyInFlightUsers = new Set();

const generatePsychologyInsights = async (req, res) => {
  if (psychologyInFlightUsers.has(req.user.id)) {
    return res.status(409).json({
      message: 'A psychology insights analysis is already in progress. Please wait for it to finish.',
    });
  }

  psychologyInFlightUsers.add(req.user.id);
  try {
    await cleanupStalledAiRequests(req.user.id, 60000);

    const existingInFlight = await prisma.aiRequest.findFirst({
      where: {
        userId: req.user.id,
        status: { in: ['QUEUED', 'PROCESSING'] },
        OR: [
          { featureType: 'PSYCHOLOGY_INSIGHTS' },
          { featureType: 'ANALYTICS_ASSISTANT', inputSnapshot: { path: ['subtype'], equals: 'PSYCHOLOGY_INSIGHTS' } },
        ],
      },
      orderBy: { createdAt: 'desc' },
    });

    if (existingInFlight) {
      return res.status(409).json({
        message: 'A psychology insights analysis is already in progress. Please wait for it to finish.',
        requestId: existingInFlight.id,
        status: existingInFlight.status,
      });
    }

    const limitCheck = await checkAiLimit(req.user.id, req.user, 'PSYCHOLOGY_INSIGHTS');
    if (!limitCheck.allowed) {
      return res.status(403).json(limitCheck.payload);
    }

    const aiRequest = await prisma.aiRequest.create({
      data: {
        userId: req.user.id,
        featureType: 'PSYCHOLOGY_INSIGHTS',
        status: 'QUEUED',
        provider: 'Pending',
        model: 'Pending',
        promptVersion: '1.0',
        inputSnapshot: { subtype: 'PSYCHOLOGY_INSIGHTS' },
      },
    });

    await enqueueAiJob('processPsychologyInsights', {
      aiRequestId: aiRequest.id,
      userId: req.user.id,
    });

    return res.json({
      success: true,
      requestId: aiRequest.id,
      status: 'PROCESSING',
    });
  } catch (error) {
    console.error('Psychology Insights Error:', error);
    return res.status(500).json({ message: 'Error queueing psychology insights.' });
  } finally {
    psychologyInFlightUsers.delete(req.user.id);
  }
};

const getLatestPsychologyInsights = async (req, res) => {
  try {
    const latest = await prisma.aiRequest.findFirst({
      where: {
        userId: req.user.id,
        status: 'COMPLETED',
        promptVersion: { not: 'cleared' },
        OR: [
          { featureType: 'PSYCHOLOGY_INSIGHTS' },
          { featureType: 'ANALYTICS_ASSISTANT', inputSnapshot: { path: ['subtype'], equals: 'PSYCHOLOGY_INSIGHTS' } },
        ],
      },
      orderBy: { createdAt: 'desc' },
    });

    return res.json({
      success: true,
      request: latest || null,
    });
  } catch (error) {
    console.error('Latest Psychology Insights Error:', error);
    return res.status(500).json({ message: 'Error retrieving psychology insights.' });
  }
};

module.exports = {
  cleanupStalledAiRequests,
  cancelStalledAiRequests,
  generateTradeInsight,
  generateWeeklyCoach,
  generateEdgeFinder,
  getAiRequestStatus,
  generateTradingPlan,
  generateVisionInsight,
  getVisionInsight,
  getAllVisionScreenshots,
  getVisionInsightsByTrade,
  generateJournalDraft,
  getAiOverview,
  getJournalDraft,
  getAiUsage,
  clearAiHistory,
  generatePsychologyInsights,
  getLatestPsychologyInsights,
  checkAiLimit
};
