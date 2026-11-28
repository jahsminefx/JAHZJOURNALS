const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();
const { getProvider } = require('../../ai/providers/providerFactory');
const { validateStructuredOutput } = require('../../ai/utils/validateStructuredOutput');
const { z } = require('zod');

const BehavioralLeakSchema = z.object({
  title: z.string(),
  observation: z.string(),
  coachAction: z.string(),
});

const PsychologyInsightsSchema = z.object({
  tiltVulnerability: z.enum(['LOW', 'MODERATE', 'HIGH']),
  tiltExplanation: z.string(),
  dominantEmotion: z.string(),
  dominantEmotionImpact: z.string(),
  disciplineScore: z.number().min(0).max(100),
  disciplineTrend: z.string(),
  behavioralLeaks: z.array(BehavioralLeakSchema).min(1).max(5),
  sampleSize: z.number().int().min(0),
  disclaimer: z.string(),
});

const computePsychologyTelemetry = (trades) => {
  const closedTrades = trades.filter((t) => t.status === 'CLOSED');
  const sorted = [...closedTrades].sort(
    (a, b) => new Date(a.exitTime || a.entryTime || a.createdAt) - new Date(b.exitTime || b.entryTime || b.createdAt)
  );

  const emotionCounts = {};
  const emotionLosses = {};
  let totalEmotions = 0;

  for (const t of sorted) {
    for (const log of t.emotionLogs || []) {
      const em = log.emotion;
      emotionCounts[em] = (emotionCounts[em] || 0) + 1;
      totalEmotions += 1;
      if (t.result === 'LOSS') {
        emotionLosses[em] = (emotionLosses[em] || 0) + 1;
      }
    }
  }

  let dominantEmotion = 'NONE_LOGGED';
  let dominantCount = 0;
  for (const [em, count] of Object.entries(emotionCounts)) {
    if (count > dominantCount) {
      dominantEmotion = em;
      dominantCount = count;
    }
  }

  let violationCount = 0;
  const violationByRule = {};
  for (const t of sorted) {
    for (const v of t.ruleViolations || []) {
      violationCount += 1;
      const name = v.tradeRule?.name || 'Unnamed Rule';
      violationByRule[name] = (violationByRule[name] || 0) + 1;
    }
  }

  let followedPlanTrue = 0;
  let followedPlanFalse = 0;
  let consecutiveLosses = 0;
  let rapidPostLossTrades = 0;
  let prevExitMs = null;
  let prevWasLoss = false;

  for (const t of sorted) {
    if (t.followedPlan === true) followedPlanTrue += 1;
    if (t.followedPlan === false) followedPlanFalse += 1;

    const entryMs = new Date(t.entryTime || t.createdAt).getTime();
    if (prevWasLoss && prevExitMs && entryMs - prevExitMs >= 0 && entryMs - prevExitMs <= 2 * 60 * 60 * 1000) {
      rapidPostLossTrades += 1;
    }

    if (t.result === 'LOSS') {
      consecutiveLosses += 1;
      prevWasLoss = true;
    } else {
      prevWasLoss = false;
    }
    prevExitMs = new Date(t.exitTime || t.entryTime || t.createdAt).getTime();
  }

  const totalClosed = sorted.length;
  const violationPenalty = totalClosed > 0 ? Math.min(40, (violationCount / totalClosed) * 25) : 0;
  const planPenalty = (followedPlanTrue + followedPlanFalse) > 0
    ? (followedPlanFalse / (followedPlanTrue + followedPlanFalse)) * 30
    : 0;
  const revengePenalty = totalClosed > 0 ? Math.min(30, (rapidPostLossTrades / totalClosed) * 40) : 0;
  const disciplineScore = Math.max(0, Math.min(100, Math.round(100 - violationPenalty - planPenalty - revengePenalty)));

  return {
    totalClosed,
    totalEmotions,
    dominantEmotion,
    emotionCounts,
    emotionLosses,
    violationCount,
    violationByRule,
    followedPlanTrue,
    followedPlanFalse,
    rapidPostLossTrades,
    disciplineScore,
  };
};

const processPsychologyInsights = async ({ aiRequestId, userId }) => {
  try {
    await prisma.aiRequest.updateMany({
      where: { id: aiRequestId },
      data: { status: 'PROCESSING', startedAt: new Date() },
    });

    const trades = await prisma.trade.findMany({
      where: { tradingAccount: { userId }, status: 'CLOSED' },
      include: {
        emotionLogs: true,
        ruleViolations: { include: { tradeRule: { select: { name: true } } } },
      },
      orderBy: { entryTime: 'desc' },
      take: 100,
    });

    const telemetry = computePsychologyTelemetry(trades);

    if (telemetry.totalClosed < 3) {
      await prisma.aiRequest.updateMany({
        where: { id: aiRequestId },
        data: {
          status: 'FAILED',
          errorMessage: `Not enough closed trades to generate behavioral psychology insights (${telemetry.totalClosed}/3 closed trades logged). Log at least 3 closed trades first.`,
          completedAt: new Date(),
        },
      });
      return;
    }

    const systemPrompt = `You are a disciplined institutional trading psychologist coaching a trader on execution habits.
Analyze ONLY the provided deterministic journal telemetry (emotion logs, rule violations, plan adherence, post-loss intervals).
Never invent statistics, never recommend trades or market direction. Return strictly valid JSON matching the schema.`;

    const userPrompt = `Closed trades sample: ${telemetry.totalClosed}
Computed discipline score: ${telemetry.disciplineScore}/100
Dominant emotion logged: ${telemetry.dominantEmotion} (${telemetry.totalEmotions} total emotion logs)
Emotion counts: ${JSON.stringify(telemetry.emotionCounts)}
Losses with emotions: ${JSON.stringify(telemetry.emotionLosses)}
Rule violations count: ${telemetry.violationCount} (${JSON.stringify(telemetry.violationByRule)})
Followed plan true/false: ${telemetry.followedPlanTrue} / ${telemetry.followedPlanFalse}
Trades entered within 2h after a loss: ${telemetry.rapidPostLossTrades}`;

    const provider = getProvider();
    const result = await validateStructuredOutput(provider, systemPrompt, userPrompt, PsychologyInsightsSchema, 1);

    if (!result.success) {
      await prisma.aiRequest.updateMany({
        where: { id: aiRequestId },
        data: {
          status: 'FAILED',
          errorMessage: result.error || 'Failed to generate valid psychology insights.',
          completedAt: new Date(),
        },
      });
      return;
    }

    await prisma.aiRequest.updateMany({
      where: { id: aiRequestId },
      data: {
        status: 'COMPLETED',
        completedAt: new Date(),
        structuredOutput: {
          ...result.data,
          sampleSize: telemetry.totalClosed,
        },
        rawResponse: { content: result.rawResponse },
        provider: result.provider,
        model: result.model,
      },
    });
  } catch (error) {
    console.error('Process Psychology Insights Error:', error);
    await prisma.aiRequest.updateMany({
      where: { id: aiRequestId },
      data: {
        status: 'FAILED',
        errorMessage: error.message || 'Unknown error in psychology insights processor.',
        completedAt: new Date(),
      },
    }).catch(() => {});
  }
};

module.exports = {
  processPsychologyInsights,
  computePsychologyTelemetry,
};
