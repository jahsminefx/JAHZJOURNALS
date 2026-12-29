const prisma = require('../config/prisma');
const {
  canCreateTrades,
  canAttachScreenshot,
  checkAiAllowance,
  hasFeatureAccess,
} = require('../services/entitlementService');
const {
  getEffectivePlanKey,
  buildLimitReachedPayload,
} = require('../config/plans');
const {
  parseTradeFromText,
  parseTradeFromImage,
  parseBatchImages,
  generateJournalEnrichment,
} = require('../services/aiTradeCaptureService');
const {
  checkTradeDuplicate,
  getIdempotentResult,
  setIdempotentResult,
  claimIdempotencyKey,
  releaseIdempotencyKey,
} = require('../services/tradeDuplicateDetectionService');
const { reconcileAccountBalance } = require('../services/accountBalanceService');
const {
  classifyTrade,
} = require('../services/tradeClassificationService');
const { calculatePips } = require('../utils/pipCalculator');
const {
  detectTradingSession,
  resolveTradeRiskReward,
  resolveTradePlannedRiskReward,
  parseRiskRewardInput,
  calculateRiskReward,
  calculateProfitLossPercentage,
} = require('../utils/tradeCalculations');
const currencyService = require('../services/fx/currencyService');
const {
  saveLocalScreenshot,
} = require('../services/screenshotService');

const getRequestBaseUrl = (req) => `${req.protocol}://${req.get('host')}`;

const parseNum = (v) => {
  if (v === null || v === undefined || v === '' || v === 'null') return null;
  const n = Number(String(v).replace(/[^0-9.-]+/g, ''));
  return isNaN(n) ? null : n;
};

/**
 * Unified Chat and Multimodal Trade Capture Endpoint
 * Route: POST /api/ai/trade-capture/chat
 * Supports:
 * 1. Text only
 * 2. Single screenshot only
 * 3. Multiple screenshots only (batch)
 * 4. Text + single screenshot
 * 5. Text + multiple screenshots
 * 6. Follow-up updates on existing draft
 */
const handleChatTradeCapture = async (req, res) => {
  try {
    const files = req.files || (req.file ? [req.file] : []);
    let { message = '', currentDraft = {}, mockExtraction = null } = req.body;
    if (process.env.NODE_ENV === 'production') {
      mockExtraction = null;
    }

    if (typeof mockExtraction === 'string') {
      try {
        mockExtraction = JSON.parse(mockExtraction);
      } catch (e) {
        mockExtraction = null;
      }
    }

    if (typeof currentDraft === 'string') {
      try {
        currentDraft = JSON.parse(currentDraft);
      } catch (e) {
        currentDraft = {};
      }
    }
    if (!currentDraft || typeof currentDraft !== 'object') {
      currentDraft = {};
    }

    const hasMessage = Boolean(message && typeof message === 'string' && message.trim());
    const hasFiles = Boolean(files && files.length > 0);

    if (!hasMessage && !hasFiles) {
      return res.status(400).json({ message: 'Please provide trade details in text or attach at least one screenshot.' });
    }

    // Check Starter / Pro / Sync / Mentor tier access for AI trade capture
    const effectiveUser = (req.user?.role && req.user?.subscriptionStatus !== undefined)
      ? req.user
      : (req.user?.id ? await prisma.user.findUnique({ where: { id: req.user.id } }) : req.user);
    const userPlanKey = getEffectivePlanKey(effectiveUser);
    const aiCaptureAllowedPlans = new Set(['STARTER', 'PRO', 'STARTER_SYNC', 'SYNC_PLUS', 'PRO_SYNC', 'MENTOR']);
    const isAiCaptureAllowed = aiCaptureAllowedPlans.has(userPlanKey) || effectiveUser?.role === 'ADMIN' || effectiveUser?.role === 'SUPER_ADMIN';
    if (!isAiCaptureAllowed) {
      return res.status(403).json(buildLimitReachedPayload({
        feature: 'ai_trade_capture',
        current: 0,
        limit: 0,
        userPlan: userPlanKey,
        requiredPlan: 'STARTER',
      }));
    }

    const limitCheck = await checkAiAllowance(effectiveUser, 'AI_TRADE_CAPTURE');
    if (!limitCheck.allowed) {
      return res.status(403).json(limitCheck.payload);
    }

    const userId = req.user.id;
    const baseUrl = getRequestBaseUrl(req);

    // Fetch user context: accounts, strategies, userSettings, recentTrades
    const [accounts, strategies, userSettings, recentTrades] = await Promise.all([
      prisma.tradingAccount.findMany({
        where: { userId },
        select: {
          id: true,
          name: true,
          currency: true,
          brokerName: true,
          propFirmName: true,
          mtAccountNumber: true,
          cloudLogin: true,
          currentBalance: true,
        },
      }),
      prisma.strategy.findMany({
        where: { userId },
        select: { id: true, name: true },
      }),
      prisma.userSettings.findUnique({
        where: { userId },
        select: { breakEvenThresholdAmount: true, allowScreenshotAnalysis: true, includeScreenshots: true },
      }),
      prisma.trade.findMany({
        where: { tradingAccount: { userId } },
        take: 100,
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    const userThresholdAmount = userSettings?.breakEvenThresholdAmount !== undefined ? userSettings.breakEvenThresholdAmount : null;

    if (hasFiles) {
      const isScreenshotAllowed = userSettings
        ? (userSettings.allowScreenshotAnalysis === true || userSettings.includeScreenshots === true)
        : true;
      if (!isScreenshotAllowed) {
        return res.status(403).json({
          error: 'SCREENSHOT_ANALYSIS_DISABLED',
          message: 'Screenshot analysis is disabled in your privacy settings. Enable "Include screenshots" or "Allow screenshot analysis" in Settings to use this feature.',
        });
      }
    }

    // CASE 1: Screenshot(s) attached (single or multiple)
    if (hasFiles) {
      const preparedImages = [];
      for (const f of files) {
        try {
          const saved = await saveLocalScreenshot(f, userId, 'ai-capture', baseUrl);
          preparedImages.push({
            buffer: f.buffer,
            mimetype: f.mimetype,
            originalname: f.originalname,
            imageUrl: saved.secure_url,
            mockExtraction: f.mockExtraction || null,
          });
        } catch (saveErr) {
          preparedImages.push({
            buffer: f.buffer,
            mimetype: f.mimetype,
            originalname: f.originalname,
            imageUrl: null,
            mockExtraction: f.mockExtraction || null,
          });
        }
      }

      if (preparedImages.length === 1) {
        const single = preparedImages[0];
        const result = await parseTradeFromImage({
          imageBuffer: single.buffer,
          mimeType: single.mimetype,
          imageUrl: single.imageUrl,
          userAccounts: accounts,
          userThresholdAmount,
          existingTrades: recentTrades,
          userId,
          userMessage: hasMessage ? message.trim() : null,
          currentDraft,
          mockExtraction: single.mockExtraction || mockExtraction || null,
        });

        // If multiple trades were identified in the single screenshot (e.g. MT history list)
        if (result.isMultiTrade && Array.isArray(result.candidateTrades) && result.candidateTrades.length > 1) {
          const { detectBatchDuplicates } = require('../services/tradeDuplicateDetectionService');
          const batchList = result.candidateTrades.map((item, idx) => ({
            batchId: `batch_${Date.now()}_${idx}`,
            originalFilename: single.originalname || `Trade_${idx + 1}.png`,
            ...item,
          }));

          const validCandidates = batchList.filter((b) => b.candidateTrade !== null);
          const batchCrossChecked = detectBatchDuplicates(validCandidates.map((b) => b.candidateTrade));
          batchCrossChecked.forEach((crossCheck, idx) => {
            validCandidates[idx].isDuplicateInBatch = crossCheck.isDuplicateInBatch;
            validCandidates[idx].duplicateReasonInBatch = crossCheck.duplicateReason;
          });

          const { notifyAiTradeCaptureCompleted } = require('../services/aiNotificationService');
          notifyAiTradeCaptureCompleted({
            userId,
            requestId: `cap_batch_${Date.now()}_${validCandidates.length}`,
            importedCount: validCandidates.length,
          }).catch(() => {});

          return res.json({
            success: true,
            isBatch: true,
            totalUploaded: 1,
            extractedCount: validCandidates.length,
            batch: batchList,
            assistantReply: `I found ${validCandidates.length} trades in your screenshot. Review each card below before saving.`,
          });
        }

        const { notifyAiTradeCaptureCompleted } = require('../services/aiNotificationService');
        notifyAiTradeCaptureCompleted({
          userId,
          requestId: `cap_single_${Date.now()}`,
          importedCount: 1,
        }).catch(() => {});

        return res.json({
          success: true,
          isBatch: false,
          trade: result.candidateTrade,
          updatedDraft: result.candidateTrade,
          fieldStatuses: result.fieldStatuses,
          duplicateInfo: result.duplicateInfo,
          confidenceScore: result.confidenceScore,
          rationale: result.rationale,
          accountResolution: result.accountResolution,
          currencyConflict: result.currencyConflict,
          assistantReply: result.assistantReply || `Extracted trade details from your screenshot for ${result.candidateTrade.pair || 'trade'}. Review the card below and confirm before saving.`,
        });
      }

      // Multi-screenshot batch processing
      const batchResults = await parseBatchImages({
        images: preparedImages,
        userAccounts: accounts,
        userThresholdAmount,
        existingTrades: recentTrades,
        userId,
        userMessage: hasMessage ? message.trim() : null,
        currentDraft,
        mockExtraction,
      });

      const validCount = batchResults.filter((b) => b.candidateTrade !== null).length;

      if (validCount > 0) {
        const { notifyAiTradeCaptureCompleted } = require('../services/aiNotificationService');
        notifyAiTradeCaptureCompleted({
          userId,
          requestId: `cap_multi_${Date.now()}_${validCount}`,
          importedCount: validCount,
        }).catch(() => {});
      }

      return res.json({
        success: true,
        isBatch: true,
        totalUploaded: preparedImages.length,
        extractedCount: validCount,
        batch: batchResults,
        assistantReply: `Extracted ${validCount} trade candidate(s) from ${preparedImages.length} screenshot(s). Review each card below and make any adjustments before saving.`,
      });
    }

    // CASE 2: Text only (no files)
    const result = await parseTradeFromText({
      text: message,
      currentDraft,
      userAccounts: accounts,
      userStrategies: strategies,
      userThresholdAmount,
      mockExtraction,
    });

    let duplicateInfo = { hasDuplicate: false, isPossibleDuplicate: false, similarityScore: 0, matchReason: 'No duplicates' };
    if (result.updatedDraft.pair && result.updatedDraft.direction) {
      duplicateInfo = await checkTradeDuplicate({
        candidate: result.updatedDraft,
        userId,
        tradingAccountId: result.updatedDraft.tradingAccountId,
        existingTrades: recentTrades,
      });
    }

    const { notifyAiTradeCaptureCompleted } = require('../services/aiNotificationService');
    notifyAiTradeCaptureCompleted({
      userId,
      requestId: `cap_text_${Date.now()}`,
      importedCount: 1,
    }).catch(() => {});

    return res.json({
      success: true,
      isBatch: false,
      trade: result.updatedDraft,
      updatedDraft: result.updatedDraft,
      ...result,
      duplicateInfo,
    });
  } catch (error) {
    const correlationId = 'ai_err_' + Date.now() + '_' + Math.random().toString(36).substring(7);
    if (req.user?.id) {
      const { notifyAiTradeCaptureFailed } = require('../services/aiNotificationService');
      notifyAiTradeCaptureFailed({
        userId: req.user.id,
        requestId: correlationId,
      }).catch(() => {});
    }
    console.error('[AI Trade Capture Error] [' + correlationId + ']:', {
      userId: req.user?.id,
      message: error.message,
      stack: error.stack,
    });

    const isImageUpload = Boolean((req.files && req.files.length > 0) || req.file);
    const userFacingMessage = isImageUpload
      ? "We couldn't read this screenshot correctly. Your image has not been saved as a trade. Please try again or enter the trade details manually."
      : "We couldn't interpret your trade description. Please check the details and try again or log the trade manually.";

    return res.status(422).json({
      success: false,
      message: userFacingMessage,
      correlationId,
      canRetry: true,
      canManualEntry: true,
    });
  }
};

/**
 * Screenshot extraction endpoint (single or multiple images)
 * Route: POST /api/ai/trade-capture/upload-screenshot
 * Delegates to handleChatTradeCapture for unified behavior while preserving API compatibility.
 */
const handleScreenshotTradeCapture = async (req, res) => {
  return handleChatTradeCapture(req, res);
};

/**
 * Check duplicate for a candidate trade draft
 * Route: POST /api/ai/trade-capture/check-duplicate
 */
const handleCheckDuplicate = async (req, res) => {
  try {
    const { candidateTrade } = req.body;
    if (!candidateTrade) {
      return res.status(400).json({ message: 'Candidate trade data is required.' });
    }

    const duplicateInfo = await checkTradeDuplicate({
      candidate: candidateTrade,
      userId: req.user.id,
      tradingAccountId: candidateTrade.tradingAccountId,
    });

    return res.json(duplicateInfo);
  } catch (error) {
    console.error('Error in handleCheckDuplicate:', error);
    return res.status(500).json({ message: 'Failed to verify trade duplicates.' });
  }
};

/**
 * Confirm and save single trade or batch of trades through existing authorized persistence
 * Route: POST /api/ai/trade-capture/confirm-save
 */
const handleConfirmSave = async (req, res) => {
  const userId = req.user.id;
  const idempotencyKey = req.headers['x-idempotency-key'] || req.body.idempotencyKey;

  try {
    // 1. Idempotency Check & Atomic In-Progress Lock
    if (idempotencyKey) {
      const claim = await claimIdempotencyKey(idempotencyKey, userId);
      if (!claim.acquired) {
        if (claim.completed && claim.cachedResult) {
          return res.status(200).json(claim.cachedResult);
        }
        if (claim.inProgress) {
          return res.status(409).json({
            message: 'A trade save request with this idempotency key is currently processing. Please wait a moment.',
            retryAfter: 2,
          });
        }
      }
    }

    const { trades, trade } = req.body;
    const tradesToSave = Array.isArray(trades) ? trades : (trade ? [trade] : []);

    if (tradesToSave.length === 0) {
      if (idempotencyKey) await releaseIdempotencyKey(idempotencyKey, userId);
      return res.status(400).json({ message: 'No trades supplied to save.' });
    }

    // Check Starter / Pro / Sync / Mentor tier access for confirming and saving AI captured trades
    const saveEffectiveUser = (req.user?.role && req.user?.subscriptionStatus !== undefined)
      ? req.user
      : (req.user?.id ? await prisma.user.findUnique({ where: { id: req.user.id } }) : req.user);
    if (saveEffectiveUser && saveEffectiveUser.role) {
      const saveUserPlanKey = getEffectivePlanKey(saveEffectiveUser);
      const saveAllowedPlans = new Set(['STARTER', 'PRO', 'STARTER_SYNC', 'SYNC_PLUS', 'PRO_SYNC', 'MENTOR']);
      const isSaveAllowed = saveAllowedPlans.has(saveUserPlanKey) || saveEffectiveUser.role === 'ADMIN' || saveEffectiveUser.role === 'SUPER_ADMIN';
      if (!isSaveAllowed) {
        if (idempotencyKey) await releaseIdempotencyKey(idempotencyKey, userId);
        return res.status(403).json(buildLimitReachedPayload({
          feature: 'ai_trade_capture',
          current: 0,
          limit: 0,
          userPlan: saveUserPlanKey,
          requiredPlan: 'STARTER',
        }));
      }
    }

    // Check monthly AI trade capture quota
    const aiQuotaCheck = await checkAiAllowance(saveEffectiveUser || req.user, 'AI_TRADE_CAPTURE');
    if (!aiQuotaCheck.allowed) {
      if (idempotencyKey) await releaseIdempotencyKey(idempotencyKey, userId);
      return res.status(403).json(aiQuotaCheck.payload);
    }
    if (aiQuotaCheck.limit !== Infinity && (aiQuotaCheck.current + tradesToSave.length > aiQuotaCheck.limit)) {
      if (idempotencyKey) await releaseIdempotencyKey(idempotencyKey, userId);
      const remainingCap = Math.max(0, aiQuotaCheck.limit - aiQuotaCheck.current);
      const nextPlan = aiQuotaCheck.plan === 'STARTER' ? 'PRO' : 'PRO_SYNC';
      const upgradeHint = aiQuotaCheck.plan === 'STARTER'
        ? 'Upgrade to Pro (300/mo) or a Sync plan (Unlimited) for more AI trade logging.'
        : 'Upgrade to Pro Sync for unlimited AI trade logging.';
      return res.status(403).json(buildLimitReachedPayload({
        feature: 'ai_trade_capture',
        current: aiQuotaCheck.current,
        limit: aiQuotaCheck.limit,
        userPlan: aiQuotaCheck.plan,
        requiredPlan: nextPlan,
        customMessage: `You have ${remainingCap} AI trade capture${remainingCap === 1 ? '' : 's'} remaining this month on your ${aiQuotaCheck.plan} plan, but this operation saves ${tradesToSave.length}. ${upgradeHint}`,
      }));
    }

    const quotaCheck = await canCreateTrades(req.user, tradesToSave.length);
    if (!quotaCheck.allowed) {
      if (idempotencyKey) await releaseIdempotencyKey(idempotencyKey, userId);
      return res.status(403).json(quotaCheck.payload);
    }

    // Fetch user settings for custom Break-Even threshold
    const userSettings = await prisma.userSettings.findUnique({
      where: { userId },
      select: { breakEvenThresholdAmount: true },
    });
    const userThresholdAmount = userSettings?.breakEvenThresholdAmount !== undefined ? userSettings.breakEvenThresholdAmount : null;

    const savedTrades = [];
    const failedTrades = [];
    const affectedAccountIds = new Set();

    const createValidationError = (message, statusCode = 400) => {
      const err = new Error(message);
      err.statusCode = statusCode;
      return err;
    };

    for (let i = 0; i < tradesToSave.length; i++) {
      const item = tradesToSave[i];
      try {
        if (!item.tradingAccountId) {
          throw createValidationError('Trading account is required.', 400);
        }

        // Verify account ownership
        const account = await prisma.tradingAccount.findFirst({
          where: { id: item.tradingAccountId, userId },
        });

        if (!account) {
          throw createValidationError(`Trading account '${item.tradingAccountId}' not found or unauthorized.`, 404);
        }

        if (item.strategyId) {
          const ownedStrategy = await prisma.strategy.findFirst({
            where: { id: item.strategyId, userId },
            select: { id: true },
          });
          if (!ownedStrategy) {
            throw createValidationError('Selected strategy not found or unauthorized.', 404);
          }
        }

        if (item.setupId) {
          const ownedSetup = await prisma.setup.findFirst({
            where: { id: item.setupId, strategy: { userId } },
            select: { id: true },
          });
          if (!ownedSetup) {
            throw createValidationError('Selected setup not found or unauthorized.', 404);
          }
        }

        if (item.imageUrl) {
          const rawUrl = String(item.imageUrl).trim();
          const safeOwnerPrefix = `/uploads/screenshots/${String(userId).replace(/[^a-z0-9_-]/gi, '_')}/`;
          let pathname = rawUrl;
          let parsedUrl = null;

          if (/^https?:\/\//i.test(rawUrl)) {
            try {
              parsedUrl = new URL(rawUrl);
              pathname = parsedUrl.pathname;
            } catch (_) {
              throw createValidationError('Unauthorized or invalid screenshot image URL.', 400);
            }
          }

          if (pathname.startsWith('/uploads/')) {
            const isValidLocalPath =
              pathname.startsWith(safeOwnerPrefix) &&
              /^\/uploads\/screenshots\/[a-zA-Z0-9._/-]+$/.test(pathname) &&
              !pathname.includes('..') &&
              !pathname.includes('//');

            if (!isValidLocalPath) {
              throw createValidationError('Unauthorized or invalid screenshot image URL.', 400);
            }

            if (parsedUrl) {
              const allowedHosts = new Set([
                'res.cloudinary.com',
                'jahzjournal.com',
                'www.jahzjournal.com',
              ]);
              if (process.env.NODE_ENV !== 'production') {
                allowedHosts.add('localhost');
                allowedHosts.add('127.0.0.1');
              }
              for (const rawEnv of [process.env.CLIENT_URL, process.env.FRONTEND_URL]) {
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
              const isValidOrigin =
                allowedHosts.has(parsedUrl.hostname) &&
                (parsedUrl.protocol === 'https:' ||
                  (process.env.NODE_ENV !== 'production' &&
                    parsedUrl.protocol === 'http:' &&
                    (parsedUrl.hostname === 'localhost' || parsedUrl.hostname === '127.0.0.1')));
              if (!isValidOrigin) {
                throw createValidationError('Unauthorized or invalid screenshot image URL.', 400);
              }
            }
          } else {
            let isSafeRemoteImage = false;
            try {
              const parsed = parsedUrl || new URL(rawUrl);
              const allowedHosts = new Set([
                'res.cloudinary.com',
                'jahzjournal.com',
                'www.jahzjournal.com',
              ]);
              for (const rawEnv of [process.env.CLIENT_URL, process.env.FRONTEND_URL]) {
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
              isSafeRemoteImage = parsed.protocol === 'https:' && allowedHosts.has(parsed.hostname);
            } catch (_) {
              isSafeRemoteImage = false;
            }
            if (!isSafeRemoteImage) {
              throw createValidationError('Unauthorized or invalid screenshot image URL.', 400);
            }
          }
        }

        if (!item.pair) {
          throw createValidationError('Trading pair is required.', 400);
        }

        if (!item.direction || !['BUY', 'SELL'].includes(String(item.direction).toUpperCase())) {
          throw createValidationError('Valid direction (BUY or SELL) is required.', 400);
        }

        const pair = String(item.pair).toUpperCase().trim();
        const direction = String(item.direction).toUpperCase().trim();
        const entryPrice = parseNum(item.entryPrice);
        const exitPrice = parseNum(item.exitPrice);
        const stopLoss = parseNum(item.stopLoss);
        const takeProfit = parseNum(item.takeProfit);
        const lotSize = parseNum(item.lotSize || item.volume);
        const grossProfit = parseNum(item.grossProfit);
        const commission = parseNum(item.commission) ?? 0;
        const swap = parseNum(item.swap) ?? 0;
        const fees = parseNum(item.fees) ?? 0;

        let status = item.status ? String(item.status).toUpperCase() : (exitPrice !== null ? 'CLOSED' : (entryPrice !== null ? 'ACTIVE' : 'PLANNED'));
        if ((grossProfit !== null || item.exitTime) && status === 'ACTIVE') {
          status = 'CLOSED';
        }
        const isClosed = status === 'CLOSED';

        let effectiveProfitLoss = isClosed ? parseNum(item.profitLossAmount) : null;
        if (isClosed && effectiveProfitLoss === null && grossProfit !== null) {
          effectiveProfitLoss = Math.round((grossProfit + commission + swap + fees) * 100) / 100;
        }

        const computedPips = item.pips !== null && item.pips !== undefined
          ? parseNum(item.pips)
          : calculatePips({ pair, direction, entryPrice, exitPrice });

        // Deterministically calculate outcome using canonical service
        const classification = classifyTrade({
          status,
          direction,
          pair,
          entryPrice,
          exitPrice,
          stopLoss,
          initialStopLoss: stopLoss,
          lotSize,
          grossProfit,
          commission,
          swap,
          fees,
          profitLossAmount: effectiveProfitLoss,
          breakEvenActivated: Boolean(item.breakEvenActivated),
          breakEvenPrice: parseNum(item.breakEvenPrice),
          breakEvenEvidenceSource: item.breakEvenEvidenceSource || (item.breakEvenActivated ? 'USER_MANUAL' : null),
          breakEvenEvidenceStatus: item.breakEvenEvidenceStatus || (item.breakEvenActivated ? 'USER_CONFIRMED' : null),
          userConfirmedBe: Boolean(item.breakEvenActivated),
          manualResultOverride: item.isManualResultOverride ? item.result : null,
          userThresholdAmount,
        });

        // Compute FX rate if closed
        let fxRateToReporting = null;
        let fxRateSource = null;
        let fxRateTimestamp = null;

        if (isClosed) {
          const fxDetails = await currencyService.getExchangeRateDetails(account.currency || 'USD', 'USD');
          fxRateToReporting = fxDetails.rate;
          fxRateSource = fxDetails.source;
          fxRateTimestamp = new Date();
        }

        const effectiveNetPnl = isClosed ? (classification.netProfit ?? effectiveProfitLoss) : null;

        const entryTimeDate = item.entryTime ? new Date(item.entryTime) : new Date();
        const detectedSession = detectTradingSession(entryTimeDate);
        const resolvedSession = item.session || detectedSession || null;

        // Calculate / validate Risk/Reward ratio (card edits may specify custom R:R)
        const parsedRR = parseRiskRewardInput(item.riskRewardRatio);
        if (!parsedRR.valid) {
          throw new Error(parsedRR.error);
        }

        const isManualRR = parsedRR.value !== null && Boolean(item.isManualRiskReward);
        const computedRR = parsedRR.value !== null
          ? parsedRR.value
          : resolveTradePlannedRiskReward({
              direction,
              entryPrice,
              stopLoss,
              initialStopLoss: parseNum(item.initialStopLoss) ?? stopLoss,
              takeProfit,
              exitPrice,
              profitLossAmount: effectiveNetPnl,
              result: classification.result,
            });

        const plPercent = account.currentBalance
          ? calculateProfitLossPercentage(effectiveNetPnl, account.currentBalance)
          : null;

        // Atomically persist trade + screenshot + emotion logs in a single transaction
        const savedTrade = await prisma.$transaction(async (tx) => {
          const tradeRecord = await tx.trade.create({
            data: {
              tradingAccountId: account.id,
              pair,
              direction,
              entryPrice,
              exitPrice,
              stopLoss,
              takeProfit,
              initialStopLoss: stopLoss,
              initialTakeProfit: takeProfit,
              lotSize,
              grossProfit,
              commission,
              swap,
              fees,
              profitLossAmount: effectiveNetPnl,
              pips: computedPips,
              status,
              result: classification.result,
              breakEvenActivated: classification.breakEvenActivated,
              breakEvenPrice: classification.breakEvenPrice,
              breakEvenActivatedAt: classification.breakEvenActivated ? new Date() : null,
              breakEvenEvidenceSource: classification.breakEvenEvidenceSource,
              breakEvenEvidenceStatus: classification.breakEvenEvidenceStatus,
              classificationSource: 'AI_SUGGESTION',
              resultCalculatedAt: new Date(),
              isManualResultOverride: Boolean(item.isManualResultOverride),
              riskRewardRatio: computedRR,
              isManualRiskReward: isManualRR,
              profitLossPercent: plPercent,
              session: resolvedSession,
              strategyId: item.strategyId || null,
              setupId: item.setupId || null,
              higherTimeframe: item.higherTimeframe || null,
              entryTimeframe: item.entryTimeframe || null,
              htfBias: item.htfBias || null,
              entryReason: item.entryReason || null,
              exitReason: item.exitReason || null,
              notesBefore: item.notesBefore || null,
              notesAfter: item.notesAfter || null,
              followedPlan: item.followedPlan !== undefined ? Boolean(item.followedPlan) : null,
              isAPlusSetup: item.isAPlusSetup !== undefined ? Boolean(item.isAPlusSetup) : null,
              newsRelated: item.newsRelated !== undefined ? Boolean(item.newsRelated) : null,
              grade: item.grade || null,
              externalId: item.externalId ? String(item.externalId).trim() : null,
              entryTime: item.entryTime ? new Date(item.entryTime) : new Date(),
              exitTime: isClosed && item.exitTime ? new Date(item.exitTime) : (isClosed ? new Date() : null),
              fxRateToReporting,
              fxRateSource,
              fxRateTimestamp,
            },
          });

          // Link screenshot if provided and allowed by plan
          if (item.imageUrl) {
            const canAttach = await canAttachScreenshot(tradeRecord.id, req.user, 1, tx);
            if (canAttach.allowed) {
              const screenshotType = item.screenshotType === 'CHART_SETUP'
                ? 'MARKED_CHART'
                : (isClosed ? 'EXIT' : 'ENTRY');

              await tx.tradeScreenshot.create({
                data: {
                  tradeId: tradeRecord.id,
                  imageUrl: item.imageUrl,
                  screenshotType,
                  note: 'Attached via JAHZ AI Trade Capture',
                },
              });
            }
          }

          // Link emotion logs if provided and allowed by plan
          if (hasFeatureAccess(req.user, 'emotionTracking') && Array.isArray(item.emotions) && item.emotions.length > 0) {
            for (const em of item.emotions) {
              if (typeof em === 'string' && em.trim()) {
                await tx.emotionLog.create({
                  data: {
                    tradeId: tradeRecord.id,
                    stage: 'BEFORE_TRADE',
                    emotion: em.trim().toUpperCase(),
                    intensity: 5,
                  },
                }).catch(() => null);
              }
            }
          }

          return tradeRecord;
        });

        affectedAccountIds.add(account.id);
        savedTrades.push(savedTrade);
      } catch (tradeErr) {
        failedTrades.push({
          batchIndex: i,
          item,
          error: tradeErr.statusCode ? tradeErr.message : 'Failed to validate or save this trade.',
          retryable: true,
        });
      }
    }

    // Reconcile account balances to ground truth: startingBalance + sum(closedTrades.profitLossAmount)
    // Ensures balance is never drifted, double-counted, or corrupted by retries/edits.
    for (const accId of affectedAccountIds) {
      await reconcileAccountBalance(accId).catch((err) => console.warn('[Account Balance] Reconciliation warning:', err.message));
    }

    const hasSuccess = savedTrades.length > 0;
    const hasFailures = failedTrades.length > 0;

    const responsePayload = {
      success: hasSuccess,
      savedCount: savedTrades.length,
      failedCount: failedTrades.length,
      savedTrades,
      failedTrades,
      message: hasSuccess
        ? `Successfully logged ${savedTrades.length} trade${savedTrades.length === 1 ? '' : 's'}${hasFailures ? ` (${failedTrades.length} failed, see details)` : ''}.`
        : 'Failed to log trades. Please correct the highlighted errors and try again.',
    };

    if (hasSuccess && idempotencyKey) {
      await setIdempotentResult(idempotencyKey, responsePayload, userId);
    } else if (!hasSuccess && idempotencyKey) {
      await releaseIdempotencyKey(idempotencyKey, userId);
    }

    // HTTP 201 for full success, 207 Multi-Status for partial, 400 for complete failure
    const statusCode = (!hasFailures && hasSuccess) ? 201 : (hasSuccess && hasFailures ? 207 : 400);
    return res.status(statusCode).json(responsePayload);
  } catch (error) {
    if (idempotencyKey) {
      await releaseIdempotencyKey(idempotencyKey, userId);
    }
    console.error('Error in handleConfirmSave:', error);
    return res.status(500).json({ message: 'Failed to save trade(s).' });
  }
};

const handleJournalAssist = async (req, res) => {
  let aiRequest = null;
  try {
    const { tradeId, userNotes = '' } = req.body;
    if (!tradeId) {
      return res.status(400).json({ message: 'tradeId is required.' });
    }

    const inFlightRequest = await prisma.aiRequest.findFirst({
      where: {
        userId: req.user.id,
        featureType: 'JOURNAL_ASSISTANT',
        status: { in: ['QUEUED', 'PROCESSING'] },
        createdAt: { gte: new Date(Date.now() - 2 * 60 * 1000) },
      },
      select: { id: true },
    });
    if (inFlightRequest) {
      return res.status(429).json({
        message: 'A journal assist request is already in progress. Please wait a moment.',
        requestId: inFlightRequest.id,
      });
    }

    const limitCheck = await checkAiAllowance(req.user, 'JOURNAL_ASSISTANT');
    if (!limitCheck.allowed) {
      return res.status(403).json(limitCheck.payload);
    }

    const trade = await prisma.trade.findFirst({
      where: { id: tradeId, tradingAccount: { userId: req.user.id } },
    });

    if (!trade) {
      return res.status(404).json({ message: 'Trade not found.' });
    }

    aiRequest = await prisma.aiRequest.create({
      data: {
        userId: req.user.id,
        tradeId: trade.id,
        featureType: 'JOURNAL_ASSISTANT',
        status: 'PROCESSING',
        provider: 'Pending',
        model: 'Pending',
        promptVersion: '1.0',
        startedAt: new Date(),
        inputSnapshot: { tradeId: trade.id, hasUserNotes: Boolean(String(userNotes || '').trim()) },
      },
    });

    const rawSuggestions = await generateJournalEnrichment({ trade, userNotes });
    const meta = rawSuggestions?._meta || {};
    const suggestions = { ...rawSuggestions };
    delete suggestions._meta;

    await prisma.aiRequest.update({
      where: { id: aiRequest.id },
      data: {
        status: 'COMPLETED',
        provider: meta.provider || suggestions?.provider || 'AI',
        model: meta.model || suggestions?.model || 'AI',
        completedAt: new Date(),
        structuredOutput: suggestions,
      },
    }).catch(() => {});

    return res.json({
      success: true,
      tradeId: trade.id,
      requestId: aiRequest.id,
      suggestions,
    });
  } catch (error) {
    console.error('Error in handleJournalAssist:', error);
    if (aiRequest?.id) {
      await prisma.aiRequest.update({
        where: { id: aiRequest.id },
        data: {
          status: 'FAILED',
          completedAt: new Date(),
          errorMessage: String(error.message || 'Journal assist failed').slice(0, 500),
        },
      }).catch(() => {});
    }
    return res.status(500).json({ message: 'Failed to generate journal assistance.' });
  }
};

module.exports = {
  handleChatTradeCapture,
  handleScreenshotTradeCapture,
  handleCheckDuplicate,
  handleConfirmSave,
  handleJournalAssist,
};
