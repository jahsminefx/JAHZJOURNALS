const fs = require('fs/promises');
const path = require('path');
const prisma = require('../../config/prisma');
const { getProvider } = require('../../ai/providers/providerFactory');
const { validateStructuredOutput } = require('../../ai/utils/validateStructuredOutput');
const { z } = require('zod');

const toArrayOfStrings = (val) => {
  if (Array.isArray(val)) return val.map(v => typeof v === 'string' ? v : JSON.stringify(v));
  if (typeof val === 'string') return [val];
  if (typeof val === 'object' && val !== null) return Object.values(val).map(v => typeof v === 'string' ? v : JSON.stringify(v));
  return [];
};

const toOptionalString = (val) => {
  if (val === null || val === undefined) return null;
  const s = String(val).trim();
  if (!s || s.toLowerCase() === 'null' || s.toLowerCase() === 'unknown' || s.toLowerCase() === 'n/a') return null;
  return s;
};

const VisionSchema = z.object({
  observations: z.preprocess(toArrayOfStrings, z.array(z.string())).default([]),
  supportResistanceLevels: z.preprocess(toArrayOfStrings, z.array(z.string())).default([]),
  patterns: z.preprocess(toArrayOfStrings, z.array(z.string())).default([]),
  keyZones: z.preprocess(toArrayOfStrings, z.array(z.string())).default([]),
  confluences: z.preprocess(toArrayOfStrings, z.array(z.string())).default([]),
  marketStructure: z.preprocess(toOptionalString, z.string().nullable()).default(null),
  detectedPair: z.preprocess(toOptionalString, z.string().nullable()).default(null),
  detectedTimeframe: z.preprocess(toOptionalString, z.string().nullable()).default(null),
  detectedDirection: z.preprocess((v) => {
    const s = toOptionalString(v)?.toUpperCase();
    if (s === 'BUY' || s === 'LONG') return 'BUY';
    if (s === 'SELL' || s === 'SHORT') return 'SELL';
    return null;
  }, z.enum(['BUY', 'SELL']).nullable()).default(null),
  setupType: z.preprocess(toOptionalString, z.string().nullable()).default(null),
  confidenceLevel: z.preprocess(v => String(v || 'MEDIUM'), z.string()).default('MEDIUM'),
  educationalDisclaimer: z.preprocess(v => String(v || 'For educational analysis only. Past performance does not guarantee future results.'), z.string()).default('For educational analysis only.'),
  uncertaintyNotice: z.preprocess(v => String(v || 'Market conditions involve risk and uncertainty.'), z.string()).default('Market conditions involve risk and uncertainty.')
});

const processVisionAnalysis = async ({ aiRequestId, screenshotId, userId }) => {
  try {
    await prisma.aiRequest.update({
      where: { id: aiRequestId },
      data: { status: 'PROCESSING', startedAt: new Date() }
    });

    const screenshot = await prisma.tradeScreenshot.findUnique({
      where: { id: screenshotId },
      include: {
        trade: {
          include: {
            tradingAccount: {
              select: { userId: true }
            }
          }
        }
      }
    });

    if (!screenshot || !screenshot.imageUrl || screenshot.trade?.tradingAccount?.userId !== userId) {
      throw new Error('Screenshot not found or unauthorized');
    }

    let base64ImageUrl;
    const uploadsRoot = path.resolve(__dirname, '..', '..', '..', 'uploads');
    const safeOwnerSegment = String(userId || 'unknown').replace(/[^a-z0-9_-]/gi, '_');
    const ownerScreenshotsRoot = path.resolve(uploadsRoot, 'screenshots', safeOwnerSegment);
    let parsedPathname = screenshot.imageUrl;
    try {
      parsedPathname = new URL(screenshot.imageUrl).pathname;
    } catch (_) {
      parsedPathname = screenshot.imageUrl;
    }

    if (parsedPathname.startsWith('/uploads/')) {
      const expectedPrefix = `/uploads/screenshots/${safeOwnerSegment}/`;
      if (
        !parsedPathname.startsWith(expectedPrefix) ||
        !/^\/uploads\/screenshots\/[a-zA-Z0-9._/-]+$/.test(parsedPathname) ||
        parsedPathname.includes('..') ||
        parsedPathname.includes('//')
      ) {
        throw new Error('Unauthorized local upload path blocked.');
      }

      const relativePath = parsedPathname.replace(/^\/uploads\//, '').replace(/\//g, path.sep);
      const absolutePath = path.resolve(uploadsRoot, relativePath);
      if (!absolutePath.startsWith(ownerScreenshotsRoot + path.sep)) {
        throw new Error('Unsafe upload path blocked.');
      }

      const buffer = await fs.readFile(absolutePath);
      const ext = path.extname(absolutePath).replace('.', '').toLowerCase() || 'png';
      const mime = ext === 'jpg' ? 'image/jpeg' : `image/${ext}`;
      base64ImageUrl = `data:${mime};base64,${buffer.toString('base64')}`;
    } else {
      const parsedFetch = new URL(screenshot.imageUrl);
      const allowedHosts = new Set([
        'res.cloudinary.com',
      ]);
      for (const rawEnv of [process.env.PUBLIC_APP_URL, process.env.CLIENT_URL, process.env.FRONTEND_URL]) {
        for (const entry of String(rawEnv || '').split(',')) {
          const trimmed = entry.trim();
          if (!trimmed) continue;
          try {
            allowedHosts.add(new URL(trimmed).hostname);
          } catch (_) {
            // ignore invalid origin entry
          }
        }
      }
      if (parsedFetch.protocol !== 'https:' || !allowedHosts.has(parsedFetch.hostname)) {
        throw new Error('Untrusted external image host blocked');
      }

      const response = await fetch(screenshot.imageUrl);
      if (!response.ok) throw new Error('Failed to fetch image stream: ' + response.statusText);
      const arrayBuffer = await response.arrayBuffer();
      const base64Data = Buffer.from(arrayBuffer).toString('base64');
      const mimeType = response.headers.get('content-type') || 'image/jpeg';
      base64ImageUrl = `data:${mimeType};base64,${base64Data}`;
    }

    const systemPrompt = `You are a disciplined, objective technical analyst acting exclusively as an educational trading mentor. Examine the provided trading chart image carefully.
Extract:
- observations: array of concise, objective technical notes visible on the chart
- supportResistanceLevels: array of visible support/resistance price levels or zones (empty array if unreadable)
- patterns: array of recognizable chart or candlestick patterns (e.g. "Break of Structure", "Double Top", "Fair Value Gap")
- keyZones: array of notable liquidity/supply/demand/order-block zones if marked or clearly visible
- confluences: array of visible confluence factors
- marketStructure: concise summary (e.g. "Bullish HH/HL", "Bearish LH/LL", "Ranging") or null if unclear
- detectedPair: symbol visible on the chart (e.g. "XAUUSD", "EURUSD") or null if unreadable
- detectedTimeframe: chart timeframe visible (e.g. "M15", "H1", "H4", "D1") or null if unreadable
- detectedDirection: "BUY", "SELL", or null based only on marked position tools/annotations (never guess)
- setupType: concise setup name visible or implied by annotations, or null if unclear
- confidenceLevel: "LOW", "MEDIUM", or "HIGH"
- educationalDisclaimer: brief educational disclaimer
- uncertaintyNotice: brief note on chart visibility/interpretation limits

STRICT RULES:
- Never fabricate prices, pairs, or timeframes you cannot clearly read on the chart. Use null when unsure.
- Never predict future market direction or give trading signals.
- Keep tone objective, professional, and grounded.
- Return ONLY valid JSON matching the schema.`;

    const userPromptContent = [
      { type: "text", text: "Please analyze this trading chart image and extract structured setup metadata, key S/R levels, zones, patterns, and objective observations. Do not invent unreadable fields — use null or empty arrays when unclear." },
      { type: "image_url", image_url: { url: base64ImageUrl, detail: "auto" } }
    ];

    const provider = getProvider();
    
    // We pass true to the 6th arg in validateStructuredOutput which flags 'useVision'
    const result = await validateStructuredOutput(provider, systemPrompt, userPromptContent, VisionSchema, 1, true);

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

    if (userId) {
      const { notifyAiVisionAnalysisCompleted } = require('../../services/aiNotificationService');
      notifyAiVisionAnalysisCompleted({
        userId,
        requestId: aiRequestId,
        tradeId: screenshot?.tradeId || null,
        screenshotId,
      }).catch((e) => console.warn('[AI Vision] Notification warning:', e.message));
    }

  } catch (error) {
    console.error('[Process Vision Analysis Error]', error);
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

module.exports = { processVisionAnalysis };
