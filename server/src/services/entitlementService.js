const prisma = require('../config/prisma');
const {
  PLANS,
  MENTOR_TIERS,
  getPlanConfig,
  getEffectivePlanKey,
  buildLimitReachedPayload,
} = require('../config/plans');

/**
 * AI feature monthly limits by subscription tier
 */
const AI_FEATURE_LIMITS = {
  FREE: {
    SHARED_TRIAL: 2,
    allowedFeatures: ['TRADE_REVIEW', 'ANALYTICS_ASSISTANT'],
    SUPPORT_ASSISTANT: 20,
  },
  STARTER: {
    TRADE_REVIEW: 100,
    WEEKLY_COACH: 5,
    ANALYTICS_ASSISTANT: 10,
    SUPPORT_ASSISTANT: 50,
    JOURNAL_ASSISTANT: 20,
    DAILY_REVIEW: 10,
    AI_TRADE_CAPTURE: 50,
  },
  PRO: {
    TRADE_REVIEW: 150,
    WEEKLY_COACH: 20,
    ANALYTICS_ASSISTANT: 50,
    SUPPORT_ASSISTANT: 150,
    EDGE_FINDER: 10,
    TRADING_PLAN: 5,
    SCREENSHOT_REVIEW: 20,
    JOURNAL_ASSISTANT: 100,
    PSYCHOLOGY_INSIGHTS: 10,
    DAILY_REVIEW: 31,
    AI_TRADE_CAPTURE: 300,
  },
  STARTER_SYNC: {
    TRADE_REVIEW: 200,
    WEEKLY_COACH: 20,
    ANALYTICS_ASSISTANT: 50,
    SUPPORT_ASSISTANT: 150,
    EDGE_FINDER: 10,
    TRADING_PLAN: 5,
    SCREENSHOT_REVIEW: 20,
    JOURNAL_ASSISTANT: 100,
    PSYCHOLOGY_INSIGHTS: 10,
    DAILY_REVIEW: 31,
    AI_TRADE_CAPTURE: Infinity,
  },
  SYNC_PLUS: {
    TRADE_REVIEW: 200,
    WEEKLY_COACH: 20,
    ANALYTICS_ASSISTANT: 50,
    SUPPORT_ASSISTANT: 150,
    EDGE_FINDER: 10,
    TRADING_PLAN: 5,
    SCREENSHOT_REVIEW: 20,
    JOURNAL_ASSISTANT: 100,
    PSYCHOLOGY_INSIGHTS: 10,
    DAILY_REVIEW: 31,
    AI_TRADE_CAPTURE: Infinity,
  },
  PRO_SYNC: {
    TRADE_REVIEW: 200,
    WEEKLY_COACH: 20,
    ANALYTICS_ASSISTANT: 50,
    SUPPORT_ASSISTANT: 150,
    EDGE_FINDER: 10,
    TRADING_PLAN: 5,
    SCREENSHOT_REVIEW: 20,
    JOURNAL_ASSISTANT: 100,
    PSYCHOLOGY_INSIGHTS: 10,
    DAILY_REVIEW: 31,
    AI_TRADE_CAPTURE: Infinity,
  },
  ELITE: {
    TRADE_REVIEW: 100,
    WEEKLY_COACH: 50,
    ANALYTICS_ASSISTANT: 100,
    SUPPORT_ASSISTANT: 200,
    EDGE_FINDER: 25,
    TRADING_PLAN: 20,
    SCREENSHOT_REVIEW: 50,
    JOURNAL_ASSISTANT: 200,
    PSYCHOLOGY_INSIGHTS: 30,
    DAILY_REVIEW: 31,
    AI_TRADE_CAPTURE: Infinity,
  },
  MENTOR: {
    TRADE_REVIEW: Infinity,
    WEEKLY_COACH: Infinity,
    ANALYTICS_ASSISTANT: Infinity,
    SUPPORT_ASSISTANT: Infinity,
    EDGE_FINDER: Infinity,
    TRADING_PLAN: Infinity,
    SCREENSHOT_REVIEW: Infinity,
    JOURNAL_ASSISTANT: Infinity,
    PSYCHOLOGY_INSIGHTS: Infinity,
    DAILY_REVIEW: Infinity,
    MENTOR_SUMMARY: Infinity,
    AI_TRADE_CAPTURE: 300,
  },
};

/**
 * Returns UTC start of the current month (or for the given reference date)
 */
const getStartOfUtcMonth = (date = new Date()) => {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1, 0, 0, 0, 0));
};

/**
 * Resolves user object ensuring role, subscriptionPlan, and subscriptionStatus are present
 */
const resolveUser = async (userIdOrUser, txOrPrisma = prisma) => {
  if (userIdOrUser && typeof userIdOrUser === 'object' && userIdOrUser.id && (userIdOrUser.subscriptionPlan !== undefined || userIdOrUser.role)) {
    return userIdOrUser;
  }
  const userId = typeof userIdOrUser === 'string' ? userIdOrUser : userIdOrUser?.id;
  if (!userId) return null;

  return txOrPrisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      role: true,
      subscriptionPlan: true,
      subscriptionStatus: true,
      hasUsedMentorTrial: true,
      mentorTrialExpiresAt: true,
      mentorTier: true,
    },
  });
};

/**
 * Evaluates whether a user can create the requested number of trades in the current UTC month
 */
const canCreateTrades = async (userIdOrUser, countToAdd = 1, txOrPrisma = prisma) => {
  const user = await resolveUser(userIdOrUser, txOrPrisma);
  const userPlanKey = getEffectivePlanKey(user);
  const planConfig = getPlanConfig(userPlanKey);

  if (planConfig.tradeLimit === Infinity) {
    return {
      allowed: true,
      current: 0,
      limit: Infinity,
      remaining: Infinity,
      plan: userPlanKey,
    };
  }

  const userId = user?.id || (typeof userIdOrUser === 'string' ? userIdOrUser : (userIdOrUser?.id || null));
  if (!userId) {
    return {
      allowed: true,
      current: 0,
      limit: planConfig.tradeLimit,
      remaining: planConfig.tradeLimit,
      plan: userPlanKey,
    };
  }

  const startOfMonth = getStartOfUtcMonth();

  const currentCount = await txOrPrisma.trade.count({
    where: {
      tradingAccount: { userId },
      createdAt: { gte: startOfMonth },
    },
  });

  const remaining = Math.max(0, planConfig.tradeLimit - currentCount);

  if (currentCount + countToAdd > planConfig.tradeLimit) {
    const requiredPlan = userPlanKey === 'FREE' ? 'STARTER' : 'PRO';
    return {
      allowed: false,
      current: currentCount,
      limit: planConfig.tradeLimit,
      remaining,
      plan: userPlanKey,
      requiredPlan,
      payload: buildLimitReachedPayload({
        feature: 'trades',
        current: currentCount,
        limit: planConfig.tradeLimit,
        userPlan: userPlanKey,
        requiredPlan,
        customMessage: countToAdd > 1
          ? `You have ${remaining} trade${remaining === 1 ? '' : 's'} remaining this month on your ${userPlanKey} plan, but this operation requires ${countToAdd}. Upgrade to ${requiredPlan} to continue.`
          : undefined,
      }),
    };
  }

  return {
    allowed: true,
    current: currentCount,
    limit: planConfig.tradeLimit,
    remaining: planConfig.tradeLimit - (currentCount + countToAdd),
    plan: userPlanKey,
  };
};

/**
 * Evaluates whether a user can create an additional trading account
 */
const canCreateAccount = async (userIdOrUser, txOrPrisma = prisma) => {
  const user = await resolveUser(userIdOrUser, txOrPrisma);
  const userPlanKey = getEffectivePlanKey(user);
  const planConfig = getPlanConfig(userPlanKey);

  if (planConfig.accountLimit === Infinity) {
    return {
      allowed: true,
      current: 0,
      limit: Infinity,
      plan: userPlanKey,
    };
  }

  const userId = user?.id || (typeof userIdOrUser === 'string' ? userIdOrUser : (userIdOrUser?.id || null));
  if (!userId) {
    return {
      allowed: true,
      current: 0,
      limit: planConfig.accountLimit,
      plan: userPlanKey,
    };
  }

  const accountCount = await txOrPrisma.tradingAccount.count({
    where: {
      userId,
    },
  });

  if (accountCount >= planConfig.accountLimit) {
    const requiredPlan = userPlanKey === 'FREE' ? 'STARTER' : 'PRO';
    return {
      allowed: false,
      current: accountCount,
      limit: planConfig.accountLimit,
      plan: userPlanKey,
      requiredPlan,
      payload: buildLimitReachedPayload({
        feature: 'accounts',
        current: accountCount,
        limit: planConfig.accountLimit,
        userPlan: userPlanKey,
        requiredPlan,
      }),
    };
  }

  return {
    allowed: true,
    current: accountCount,
    limit: planConfig.accountLimit,
    plan: userPlanKey,
  };
};

/**
 * Evaluates whether a user can connect an additional automated MT4/MT5 cloud sync account
 */
const canConnectCloudSyncAccount = async (userIdOrUser, txOrPrisma = prisma) => {
  const user = await resolveUser(userIdOrUser, txOrPrisma);
  const userPlanKey = getEffectivePlanKey(user);
  const planConfig = getPlanConfig(user || userPlanKey);

  // Super admin / admin bypass
  if (user?.role === 'ADMIN' || user?.role === 'SUPER_ADMIN') {
    return { allowed: true, current: 0, limit: Infinity, plan: userPlanKey };
  }

  // Feature gate: mt5Sync must be enabled
  if (!hasFeatureAccess(user, 'mt5Sync')) {
    return {
      allowed: false,
      current: 0,
      limit: 0,
      plan: userPlanKey,
      requiredPlan: 'STARTER_SYNC',
      payload: buildLimitReachedPayload({
        feature: 'mt5_sync',
        current: 0,
        limit: 0,
        userPlan: userPlanKey,
        requiredPlan: 'STARTER_SYNC',
        customMessage: 'MetaTrader (MT4/MT5) Cloud Sync requires a Starter Sync, Pro Sync, or Mega Academy plan. Upgrade to unlock automated cloud sync.'
      })
    };
  }

  const limit = planConfig.cloudSyncAccountLimit || (userPlanKey === 'STARTER_SYNC' || userPlanKey === 'SYNC_PLUS' ? 2 : (userPlanKey === 'MENTOR' && user?.mentorTier === 'MEGA' ? 2 : 5));
  const userId = user?.id;
  if (!userId) {
    return { allowed: false, current: 0, limit, plan: userPlanKey };
  }

  const currentSyncedCount = await txOrPrisma.tradingAccount.count({
    where: {
      userId,
      cloudSyncEnabled: true,
    },
  });

  if (currentSyncedCount >= limit) {
    const isStarterSync = userPlanKey === 'STARTER_SYNC' || userPlanKey === 'SYNC_PLUS';
    const isBaseMega = userPlanKey === 'MENTOR' && user?.mentorTier === 'MEGA';
    const requiredPlan = isStarterSync ? 'PRO_SYNC' : (isBaseMega ? 'MEGA_PRO_SYNC' : 'PRO_SYNC');
    const customMessage = isStarterSync
      ? `You have reached your Starter Sync limit of 2 active synced MetaTrader accounts. Upgrade to Pro Sync to connect up to 5 accounts.`
      : isBaseMega
      ? `You have reached your Mega Academy limit of 2 active synced MetaTrader accounts. Upgrade to Mega Academy x Pro Sync to connect up to 5 accounts.`
      : `You have reached your ${planConfig.name} limit of ${limit} active synced MetaTrader accounts. Please disconnect an existing synced account to connect a new one.`;

    return {
      allowed: false,
      current: currentSyncedCount,
      limit,
      plan: userPlanKey,
      requiredPlan,
      payload: buildLimitReachedPayload({
        feature: 'mt5_sync',
        current: currentSyncedCount,
        limit,
        userPlan: userPlanKey,
        requiredPlan,
        customMessage
      })
    };
  }

  return {
    allowed: true,
    current: currentSyncedCount,
    limit,
    plan: userPlanKey,
  };
};

/**
 * Evaluates whether a screenshot can be attached to a specific trade based on user's plan limit
 */
const canAttachScreenshot = async (tradeId, userIdOrUser, countToAdd = 1, txOrPrisma = prisma) => {
  const user = await resolveUser(userIdOrUser, txOrPrisma);
  const userPlanKey = getEffectivePlanKey(user);
  const planConfig = getPlanConfig(userPlanKey);

  if (planConfig.screenshotLimit === Infinity) {
    return {
      allowed: true,
      current: 0,
      limit: Infinity,
      plan: userPlanKey,
    };
  }

  const currentCount = await txOrPrisma.tradeScreenshot.count({
    where: { tradeId },
  });

  if (currentCount + countToAdd > planConfig.screenshotLimit) {
    const requiredPlan = userPlanKey === 'FREE' ? 'STARTER' : 'PRO';
    return {
      allowed: false,
      current: currentCount,
      limit: planConfig.screenshotLimit,
      plan: userPlanKey,
      requiredPlan,
      payload: buildLimitReachedPayload({
        feature: 'screenshots',
        current: currentCount,
        limit: planConfig.screenshotLimit,
        userPlan: userPlanKey,
        requiredPlan,
      }),
    };
  }

  return {
    allowed: true,
    current: currentCount,
    limit: planConfig.screenshotLimit,
    plan: userPlanKey,
  };
};

/**
 * Authoritative check for AI feature quotas and user settings
 */
const checkAiAllowance = async (userIdOrUser, rawFeatureType, txOrPrisma = prisma) => {
  // Normalize legacy CHAT_SUPPORT alias to valid Prisma AiFeatureType enum value ANALYTICS_ASSISTANT
  const featureType = rawFeatureType === 'CHAT_SUPPORT' ? 'ANALYTICS_ASSISTANT' : rawFeatureType;
  const user = await resolveUser(userIdOrUser, txOrPrisma);
  const plan = getEffectivePlanKey(user);
  const userId = user?.id || (typeof userIdOrUser === 'string' ? userIdOrUser : (userIdOrUser?.id || null));
  if (!userId) {
    return { allowed: true, current: 0, limit: Infinity, plan };
  }

  const userSettings = await txOrPrisma.userSettings.findUnique({
    where: { userId },
  });

  if (userSettings && userSettings.enableJahzAi === false) {
    return {
      allowed: false,
      payload: {
        error: 'AI_DISABLED_IN_SETTINGS',
        message: 'JAHZ AI is disabled in your privacy settings. Enable it under JAHZ AI → AI Privacy & Usage to continue.',
      },
    };
  }

  if (['TRADE_REVIEW', 'EDGE_FINDER', 'WEEKLY_COACH', 'DAILY_REVIEW', 'ANALYTICS_ASSISTANT'].includes(featureType)) {
    if (userSettings && userSettings.allowTradeDataAnalysis === false) {
      return {
        allowed: false,
        payload: {
          error: 'TRADE_ANALYSIS_DISABLED',
          message: 'Trade data analysis is disabled in your privacy settings. Enable it under JAHZ AI → AI Privacy & Usage to query your trading analytics.',
        },
      };
    }
  }

  if (featureType === 'SCREENSHOT_REVIEW') {
    const isAllowed = userSettings
      ? (userSettings.allowScreenshotAnalysis === true || userSettings.includeScreenshots === true)
      : true;
    if (!isAllowed) {
      return {
        allowed: false,
        payload: {
          error: 'SCREENSHOT_ANALYSIS_DISABLED',
          message: 'Screenshot analysis is disabled in your privacy settings. Enable "Include screenshots" or "Allow screenshot analysis" in Settings to use this feature.',
        },
      };
    }
  }

  const startOfMonth = getStartOfUtcMonth();

  // FREE TIER: Shared pool of 2 requests across allowed features (TRADE_REVIEW, ANALYTICS_ASSISTANT)
  // plus a dedicated monthly allowance for App Support Mode (SUPPORT_ASSISTANT).
  if (plan === 'FREE') {
    if (featureType === 'SUPPORT_ASSISTANT') {
      const limit = AI_FEATURE_LIMITS.FREE.SUPPORT_ASSISTANT;
      const usageCount = await txOrPrisma.aiRequest.count({
        where: {
          userId,
          featureType: 'SUPPORT_ASSISTANT',
          status: { notIn: ['FAILED', 'CANCELLED'] },
          createdAt: { gte: startOfMonth },
        },
      });

      if (usageCount >= limit) {
        return {
          allowed: false,
          payload: buildLimitReachedPayload({
            feature: 'ai',
            current: usageCount,
            limit,
            userPlan: 'FREE',
            requiredPlan: 'STARTER',
            customMessage: `You have reached your Free plan monthly limit of ${limit} JAHZ AI App Support questions. Upgrade to Starter or Pro for expanded support access, or use the Support Chat tab.`,
          }),
        };
      }
      return { allowed: true, current: usageCount, limit, plan: 'FREE' };
    }

    if (AI_FEATURE_LIMITS.FREE.allowedFeatures.includes(featureType)) {
      const limit = AI_FEATURE_LIMITS.FREE.SHARED_TRIAL;
      const usageCount = await txOrPrisma.aiRequest.count({
        where: {
          userId,
          featureType: { in: AI_FEATURE_LIMITS.FREE.allowedFeatures },
          status: { notIn: ['FAILED', 'CANCELLED'] },
          createdAt: { gte: startOfMonth },
        },
      });

      if (usageCount >= limit) {
        return {
          allowed: false,
          payload: buildLimitReachedPayload({
            feature: 'ai',
            current: usageCount,
            limit,
            userPlan: 'FREE',
            requiredPlan: 'STARTER',
            customMessage: `You've used your Free trial limit of ${limit} AI requests this month. Upgrade to Starter or Pro to continue receiving AI feedback and insights.`,
          }),
        };
      }
      return { allowed: true, current: usageCount, limit, plan: 'FREE' };
    }

    // Attempting a feature not available on Free tier
    const isStarterSupported = Boolean(AI_FEATURE_LIMITS.STARTER[featureType]);
    return {
      allowed: false,
      payload: buildLimitReachedPayload({
        feature: featureType === 'AI_TRADE_CAPTURE'
          ? 'ai_trade_capture'
          : (featureType === 'WEEKLY_COACH' ? 'weekly_coach' : 'ai'),
        current: 0,
        limit: 0,
        userPlan: 'FREE',
        requiredPlan: isStarterSupported ? 'STARTER' : 'PRO',
      }),
    };
  }

  // ADMIN / SUPER_ADMIN always bypass AI usage caps
  if (user?.role === 'ADMIN' || user?.role === 'SUPER_ADMIN') {
    return { allowed: true, current: 0, limit: Infinity, plan };
  }

  // STARTER, PRO, MENTOR, ADMIN
  const planLimits = AI_FEATURE_LIMITS[plan] || {};
  let limit = planLimits[featureType];

  // Mentors: Mega Academy coaches receive unlimited AI trade captures; Private Cohort & Growth get 300/mo
  if (plan === 'MENTOR' && featureType === 'AI_TRADE_CAPTURE') {
    const isMega = user?.mentorTier === 'MEGA' || user?.mentorTier === 'MEGA_PRO_SYNC';
    limit = isMega ? Infinity : (planLimits[featureType] || 300);
  }

  if (limit === undefined) {
    return {
      allowed: false,
      payload: buildLimitReachedPayload({
        feature: featureType === 'AI_TRADE_CAPTURE' ? 'ai_trade_capture' : 'ai',
        current: 0,
        limit: 0,
        userPlan: plan,
        requiredPlan: 'PRO',
      }),
    };
  }

  if (limit === Infinity) {
    return { allowed: true, current: 0, limit: Infinity, plan };
  }

  // Specific handler for AI_TRADE_CAPTURE: counts trades logged via AI in current month
  if (featureType === 'AI_TRADE_CAPTURE') {
    const usageCount = await txOrPrisma.trade.count({
      where: {
        tradingAccount: { userId },
        classificationSource: 'AI_SUGGESTION',
        createdAt: { gte: startOfMonth },
      },
    });

    if (usageCount >= limit) {
      const reqPlan = plan === 'MENTOR' ? 'MEGA' : (plan === 'STARTER' ? 'PRO' : 'PRO_SYNC');
      return {
        allowed: false,
        current: usageCount,
        limit,
        plan,
        payload: buildLimitReachedPayload({
          feature: 'ai_trade_capture',
          current: usageCount,
          limit,
          userPlan: plan,
          requiredPlan: reqPlan,
          customMessage: plan === 'MENTOR'
            ? `You've reached your ${user?.mentorTier === 'GROWTH' ? 'Growth Community' : 'Private Cohort'} plan limit of ${limit} AI trade captures this month. Upgrade to Mega Academy for unlimited AI trade logging.`
            : undefined,
        }),
      };
    }

    return { allowed: true, current: usageCount, limit, remaining: limit - usageCount, plan };
  }

  let usageCount = 0;
  if (featureType === 'PSYCHOLOGY_INSIGHTS') {
    usageCount = await txOrPrisma.aiRequest.count({
      where: {
        userId,
        status: { notIn: ['FAILED', 'CANCELLED'] },
        createdAt: { gte: startOfMonth },
        OR: [
          { featureType: 'PSYCHOLOGY_INSIGHTS' },
          { featureType: 'ANALYTICS_ASSISTANT', inputSnapshot: { path: ['subtype'], equals: 'PSYCHOLOGY_INSIGHTS' } },
        ],
      },
    });
  } else if (featureType === 'ANALYTICS_ASSISTANT') {
    const [totalAnalytics, legacyPsychCount] = await Promise.all([
      txOrPrisma.aiRequest.count({
        where: {
          userId,
          featureType: 'ANALYTICS_ASSISTANT',
          status: { notIn: ['FAILED', 'CANCELLED'] },
          createdAt: { gte: startOfMonth },
        },
      }),
      txOrPrisma.aiRequest.count({
        where: {
          userId,
          featureType: 'ANALYTICS_ASSISTANT',
          status: { notIn: ['FAILED', 'CANCELLED'] },
          createdAt: { gte: startOfMonth },
          inputSnapshot: { path: ['subtype'], equals: 'PSYCHOLOGY_INSIGHTS' },
        },
      }),
    ]);
    usageCount = Math.max(0, totalAnalytics - legacyPsychCount);
  } else {
    usageCount = await txOrPrisma.aiRequest.count({
      where: {
        userId,
        featureType,
        status: { notIn: ['FAILED', 'CANCELLED'] },
        createdAt: { gte: startOfMonth },
      },
    });
  }

  if (usageCount >= limit) {
    return {
      allowed: false,
      payload: buildLimitReachedPayload({
        feature: 'ai',
        current: usageCount,
        limit,
        userPlan: plan,
        requiredPlan: plan === 'STARTER' ? 'PRO' : 'MENTOR',
      }),
    };
  }

  return { allowed: true, current: usageCount, limit, plan };
};

/**
 * Checks whether user has access to a specific feature flag (e.g. emotionTracking, propFirmAccess, etc.)
 */
const hasFeatureAccess = (userOrPlanKey, featureKey) => {
  const planConfig = getPlanConfig(userOrPlanKey);
  const planKey = typeof userOrPlanKey === 'string' ? userOrPlanKey : getEffectivePlanKey(userOrPlanKey);

  // Admins always have access
  if (typeof userOrPlanKey === 'object' && (userOrPlanKey?.role === 'ADMIN' || userOrPlanKey?.role === 'SUPER_ADMIN')) {
    return true;
  }

  // Mentor tier check for mt5Sync: MEGA and MEGA_PRO_SYNC tiers have MT4/MT5 Cloud Sync
  if (featureKey === 'mt5Sync') {
    if (planKey === 'MENTOR') {
      if (typeof userOrPlanKey === 'object' && userOrPlanKey !== null) {
        return userOrPlanKey.mentorTier === 'MEGA' || userOrPlanKey.mentorTier === 'MEGA_PRO_SYNC';
      }
      return false;
    }
  }

  return Boolean(planConfig[featureKey]);
};

/**
 * Resolves full quota summary for dashboard or usage indicators
 */
const getQuotaSummary = async (userIdOrUser, txOrPrisma = prisma) => {
  const user = await resolveUser(userIdOrUser, txOrPrisma);
  const planKey = getEffectivePlanKey(user);
  const planConfig = getPlanConfig(user || planKey);
  const userId = user?.id;

  if (!userId) {
    return {
      plan: planKey,
      planName: planConfig.name,
      trades: { current: 0, limit: planConfig.tradeLimit, remaining: planConfig.tradeLimit },
      accounts: { current: 0, limit: planConfig.accountLimit, remaining: planConfig.accountLimit },
      screenshotsPerTradeLimit: planConfig.screenshotLimit,
      features: {},
    };
  }

  const startOfMonth = getStartOfUtcMonth();

  const [tradeCount, activeAccountCount] = await Promise.all([
    txOrPrisma.trade.count({
      where: {
        tradingAccount: { userId },
        createdAt: { gte: startOfMonth },
      },
    }),
    txOrPrisma.tradingAccount.count({
      where: {
        userId,
      },
    }),
  ]);

  return {
    plan: planKey,
    planName: planConfig.name,
    trades: {
      current: tradeCount,
      limit: planConfig.tradeLimit,
      remaining: planConfig.tradeLimit === Infinity ? Infinity : Math.max(0, planConfig.tradeLimit - tradeCount),
    },
    accounts: {
      current: activeAccountCount,
      limit: planConfig.accountLimit,
      remaining: planConfig.accountLimit === Infinity ? Infinity : Math.max(0, planConfig.accountLimit - activeAccountCount),
    },
    screenshotsPerTradeLimit: planConfig.screenshotLimit,
    features: {
      mt5Sync: Boolean(planConfig.mt5Sync),
      emotionTracking: Boolean(planConfig.emotionTracking),
      ruleViolations: Boolean(planConfig.ruleViolations),
      propFirmAccess: Boolean(planConfig.propFirmAccess),
      reportsAccess: Boolean(planConfig.reportsAccess),
      mentorAccess: Boolean(planConfig.mentorAccess),
      aiTradeCapture: Boolean(planConfig.aiTradeCapture),
    },
  };
};

/**
 * Computes which trading accounts exceed the user's active plan accountLimit.
 * Oldest `accountLimit` accounts (createdAt ASC, id ASC) stay fully writable; excess accounts become read-only
 * (viewable and deletable, but blocked from edits, new trades, imports, and cash-flow mutations).
 */
const getReadOnlyAccountIds = async (userIdOrUser, txOrPrisma = prisma) => {
  const user = await resolveUser(userIdOrUser, txOrPrisma);
  const userPlanKey = getEffectivePlanKey(user);
  const planConfig = getPlanConfig(userPlanKey);

  if (user?.role === 'ADMIN' || user?.role === 'SUPER_ADMIN' || planConfig.accountLimit === Infinity) {
    return { readOnlyIds: new Set(), limit: Infinity, plan: userPlanKey };
  }

  const userId = user?.id || (typeof userIdOrUser === 'string' ? userIdOrUser : (userIdOrUser?.id || null));
  if (!userId) {
    return { readOnlyIds: new Set(), limit: planConfig.accountLimit, plan: userPlanKey };
  }

  const ordered = await txOrPrisma.tradingAccount.findMany({
    where: { userId },
    select: { id: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });

  const readOnlyIds = new Set(ordered.slice(planConfig.accountLimit).map((a) => a.id));
  return { readOnlyIds, limit: planConfig.accountLimit, plan: userPlanKey };
};

/**
 * Checks whether a specific owned trading account is writable under the user's current plan.
 */
const getAccountAccessStatus = async (userIdOrUser, accountId, txOrPrisma = prisma) => {
  if (!accountId) return { allowed: true, isReadOnly: false, limit: Infinity };
  const { readOnlyIds, limit, plan } = await getReadOnlyAccountIds(userIdOrUser, txOrPrisma);
  if (!readOnlyIds.has(accountId)) {
    return { allowed: true, isReadOnly: false, limit, plan };
  }
  const requiredPlan = plan === 'FREE' ? 'STARTER' : 'PRO';
  return {
    allowed: false,
    isReadOnly: true,
    limit,
    plan,
    requiredPlan,
    payload: buildLimitReachedPayload({
      feature: 'accounts_readonly',
      current: readOnlyIds.size + limit,
      limit,
      userPlan: plan,
      requiredPlan,
    }),
  };
};

module.exports = {
  AI_FEATURE_LIMITS,
  getStartOfUtcMonth,
  resolveUser,
  canCreateTrades,
  canCreateAccount,
  getReadOnlyAccountIds,
  getAccountAccessStatus,
  canConnectCloudSyncAccount,
  canAttachScreenshot,
  checkAiAllowance,
  hasFeatureAccess,
  getQuotaSummary,
};
