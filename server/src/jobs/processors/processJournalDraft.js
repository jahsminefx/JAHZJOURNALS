const prisma = require('../../config/prisma');
const { getProvider } = require('../../ai/providers/providerFactory');
const { validateStructuredOutput } = require('../../ai/utils/validateStructuredOutput');
const { z } = require('zod');

const JournalDraftSchema = z.object({
  draft: z.string(),
  fieldsUsed: z.array(z.string()),
  missingInformation: z.array(z.string())
});

const formatViolationsSummary = (ruleViolations) => {
  if (!Array.isArray(ruleViolations) || ruleViolations.length === 0) return 'None';
  return ruleViolations
    .map((v) => `${v?.name || v?.tradeRule?.name || 'Rule'} (${v?.severity || 'MINOR'}${v?.note ? `: ${v.note}` : ''})`)
    .join('; ');
};

const formatEmotionsSummary = (emotionLogs) => {
  if (!Array.isArray(emotionLogs) || emotionLogs.length === 0) return 'None';
  return emotionLogs
    .map((e) => `${e?.emotion || 'UNKNOWN'} at ${e?.stage || 'UNKNOWN'} (${e?.intensity ?? '?'}/10${e?.note ? `: ${e.note}` : ''})`)
    .join('; ');
};

const processJournalDraft = async ({ aiRequestId, draftType, tradeData = {}, userId }) => {
  try {
    await prisma.aiRequest.update({
      where: { id: aiRequestId },
      data: { status: 'PROCESSING', startedAt: new Date() }
    });

    const provider = getProvider();
    const isBefore = String(draftType || 'AFTER').toUpperCase() === 'BEFORE';
    const existingText = isBefore
      ? (tradeData.notesBefore || 'None')
      : (tradeData.notesAfter || 'None');

    const systemPrompt = `You are a strict, objective trading journaling assistant.
Your task is to generate a well-written draft for the trader's '${isBefore ? 'Pre-Trade Notes (Thoughts Before Trade)' : 'Post-Trade Reflection (Lessons After Trade)'}'.
CRITICAL RULES:
1. Do NOT invent reasoning, emotions, prices, or market observations.
2. Rely ONLY on the provided trade data fields and any raw text supplied by the trader.
3. If information is sparse, state the facts plainly and list what is missing.
4. Structure the output according to the requested JSON schema.`;

    const userPrompt = `Trade Profile:
- Pair: ${tradeData.pair || 'Unknown'}
- Direction: ${tradeData.direction || 'Unknown'}
- Setup: ${tradeData.setupType || 'Unknown'}
- Higher Timeframe: ${tradeData.higherTimeframe || 'Unknown'}
- Entry Timeframe: ${tradeData.entryTimeframe || 'Unknown'}
- HTF Bias: ${tradeData.htfBias || 'Unknown'}
- Result: ${tradeData.result || 'OPEN'}
- P&L: ${tradeData.profitLossAmount !== null && tradeData.profitLossAmount !== undefined ? tradeData.profitLossAmount : 'N/A'}
- Risk/Reward: ${tradeData.riskRewardRatio !== null && tradeData.riskRewardRatio !== undefined ? tradeData.riskRewardRatio : 'N/A'}
- Followed Plan: ${tradeData.followedPlan === true ? 'YES' : tradeData.followedPlan === false ? 'NO' : 'Unspecified'}
- Grade: ${tradeData.grade || 'Ungraded'}
- Entry Reason: ${tradeData.entryReason || 'None'}
- Exit Reason: ${tradeData.exitReason || 'None'}
- Rule Violations / Mistakes: ${formatViolationsSummary(tradeData.ruleViolations)}
- Logged Emotions: ${formatEmotionsSummary(tradeData.emotionLogs)}
- Existing ${isBefore ? 'Pre-Trade' : 'Post-Trade'} Text: ${existingText}${tradeData.rawReflection ? `\n- Trader's Quick Note to Structure: ${String(tradeData.rawReflection).slice(0, 1500)}` : ''}

Generate a clear, honest ${isBefore ? 'BEFORE' : 'AFTER'} reflection draft based exclusively on these facts. Identify fieldsUsed and missingInformation that would strengthen this review.`;

    const result = await validateStructuredOutput(provider, systemPrompt, userPrompt, JournalDraftSchema, 1);

    if (!result.success) {
      throw new Error(result.error || 'Validation failed');
    }

    await prisma.aiRequest.update({
      where: { id: aiRequestId },
      data: {
        status: 'COMPLETED',
        completedAt: new Date(),
        structuredOutput: result.data,
        rawResponse: { content: result.rawResponse },
        provider: result.provider,
        model: result.model,
        inputTokens: result.usage?.prompt_tokens,
        outputTokens: result.usage?.completion_tokens
      }
    });

  } catch (error) {
    console.error('[Process Journal Draft Error]', error);
    await prisma.aiRequest.update({
      where: { id: aiRequestId },
      data: {
        status: 'FAILED',
        errorMessage: error.message,
        completedAt: new Date()
      }
    });
  }
};

module.exports = { processJournalDraft };
