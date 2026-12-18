const prisma = require('../config/prisma');
const { getCanonicalPublicAppUrl } = require('../utils/publicAppUrl');
const { dispatchToUser } = require('./notificationOrchestratorService');
const { NOTIFICATION_CATEGORIES } = require('./notificationPreferenceService');
const {
  sendNewUserSurveyInviteEmail,
  sendInactiveUserSurveyInviteEmail,
} = require('./emailService');
const {
  SURVEY_TIMING,
  SURVEY_DEFINITIONS,
  classifySurveyThemes,
  extractAcquisitionSource,
} = require('./feedbackSurveyDefinitions');

const ELIGIBLE_ROLES = ['TRADER', 'MENTOR'];
const HOUR_MS = 60 * 60 * 1000;

let sweepInFlight = false;

const getPendingSurveyForUser = async (
  userId,
  { now = new Date(), requestedType = null, isImpersonating = false } = {}
) => {
  if (!userId) {
    return { survey: null, reason: 'UNAUTHENTICATED', snoozeHours: SURVEY_TIMING.SNOOZE_HOURS };
  }

  if (isImpersonating) {
    return {
      survey: null,
      reason: 'IMPERSONATION_SESSION',
      snoozeHours: SURVEY_TIMING.SNOOZE_HOURS,
    };
  }

  const [user, surveyStates, surveyResponses, tradeCount] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        role: true,
        isDisabled: true,
        onboardingCompleted: true,
        createdAt: true,
      },
    }),
    prisma.userSurveyState.findMany({
      where: { userId },
    }),
    prisma.feedbackSurveyResponse.findMany({
      where: { userId },
      select: { surveyType: true, createdAt: true },
    }),
    prisma.trade.count({
      where: { tradingAccount: { userId } },
    }),
  ]);

  if (!user || user.isDisabled || !ELIGIBLE_ROLES.includes(user.role)) {
    return {
      survey: null,
      reason: 'INELIGIBLE_ROLE',
      snoozeHours: SURVEY_TIMING.SNOOZE_HOURS,
    };
  }

  const stateByType = new Map(surveyStates.map((s) => [s.surveyType, s]));
  const completedTypes = new Set(surveyResponses.map((r) => r.surveyType));
  for (const state of surveyStates) {
    if (state.status === 'COMPLETED') {
      completedTypes.add(state.surveyType);
    }
  }

  const nowMs = now instanceof Date ? now.getTime() : new Date(now).getTime();
  const createdMs = new Date(user.createdAt).getTime();
  const ageHours = Math.max(0, (nowMs - createdMs) / HOUR_MS);

  // Direct link flow (?survey=NEW_USER or ?survey=INACTIVE_USER)
  if (requestedType && SURVEY_DEFINITIONS[requestedType]) {
    if (completedTypes.has(requestedType)) {
      return {
        survey: null,
        alreadyCompleted: true,
        reason: 'ALREADY_COMPLETED',
        snoozeHours: SURVEY_TIMING.SNOOZE_HOURS,
      };
    }

    const existingState = stateByType.get(requestedType);
    const updatedState = await prisma.userSurveyState.upsert({
      where: {
        userId_surveyType: { userId, surveyType: requestedType },
      },
      create: {
        userId,
        surveyType: requestedType,
        status: 'PENDING',
        firstPromptedAt: new Date(nowMs),
        lastPromptedAt: new Date(nowMs),
      },
      update: {
        firstPromptedAt: existingState?.firstPromptedAt || new Date(nowMs),
        lastPromptedAt: new Date(nowMs),
      },
    });

    return {
      survey: SURVEY_DEFINITIONS[requestedType],
      state: updatedState,
      openedDirectly: true,
      alreadyCompleted: false,
      snoozedUntil: updatedState.snoozedUntil || null,
      snoozeHours: SURVEY_TIMING.SNOOZE_HOURS,
      ageHours: Math.floor(ageHours),
      tradeCount,
    };
  }

  // Automatic in-app prompt eligibility requires onboarding completion first
  if (!user.onboardingCompleted) {
    return {
      survey: null,
      reason: 'ONBOARDING_INCOMPLETE',
      snoozeHours: SURVEY_TIMING.SNOOZE_HOURS,
    };
  }

  // Respect an active 12-hour snooze across surveys so we don't nag right after "Remind me later"
  const activeSnoozeState = surveyStates.find(
    (s) => s.status === 'SNOOZED' && s.snoozedUntil && nowMs < new Date(s.snoozedUntil).getTime()
  );
  if (activeSnoozeState) {
    return {
      survey: null,
      reason: 'SNOOZED',
      snoozedUntil: activeSnoozeState.snoozedUntil,
      snoozeHours: SURVEY_TIMING.SNOOZE_HOURS,
    };
  }

  const isAvailable = (type) => {
    if (completedTypes.has(type)) return false;
    const state = stateByType.get(type);
    if (!state) return true;
    if (state.status === 'COMPLETED' || state.status === 'DISMISSED') return false;
    if (state.snoozedUntil && nowMs < new Date(state.snoozedUntil).getTime()) return false;
    return true;
  };

  let selectedType = null;
  if (
    ageHours >= SURVEY_TIMING.INACTIVE_USER.minAgeHours &&
    tradeCount === 0 &&
    isAvailable('INACTIVE_USER')
  ) {
    selectedType = 'INACTIVE_USER';
  } else if (
    ageHours >= SURVEY_TIMING.NEW_USER.minAgeHours &&
    isAvailable('NEW_USER')
  ) {
    selectedType = 'NEW_USER';
  }

  if (!selectedType) {
    return {
      survey: null,
      alreadyCompleted: false,
      snoozedUntil: null,
      snoozeHours: SURVEY_TIMING.SNOOZE_HOURS,
      ageHours: Math.floor(ageHours),
      tradeCount,
    };
  }

  const existingState = stateByType.get(selectedType);
  const nowDate = new Date(nowMs);
  const state = await prisma.userSurveyState.upsert({
    where: {
      userId_surveyType: { userId, surveyType: selectedType },
    },
    create: {
      userId,
      surveyType: selectedType,
      status: 'PENDING',
      firstPromptedAt: nowDate,
      lastPromptedAt: nowDate,
    },
    update: {
      status: 'PENDING',
      snoozedUntil: null,
      firstPromptedAt: existingState?.firstPromptedAt || nowDate,
      lastPromptedAt: nowDate,
    },
  });

  return {
    survey: SURVEY_DEFINITIONS[selectedType],
    state,
    alreadyCompleted: false,
    snoozedUntil: null,
    snoozeHours: SURVEY_TIMING.SNOOZE_HOURS,
    ageHours: Math.floor(ageHours),
    tradeCount,
  };
};

const snoozeSurveyForUser = async (userId, surveyType, { now = new Date() } = {}) => {
  const [user, existingResponse, existingState] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, role: true, isDisabled: true },
    }),
    prisma.feedbackSurveyResponse.findUnique({
      where: { userId_surveyType: { userId, surveyType } },
      select: { id: true },
    }),
    prisma.userSurveyState.findUnique({
      where: { userId_surveyType: { userId, surveyType } },
      select: { status: true },
    }),
  ]);

  if (!user || user.isDisabled) {
    const err = new Error('User not found.');
    err.statusCode = 404;
    throw err;
  }

  if (existingResponse || existingState?.status === 'COMPLETED') {
    return {
      alreadyCompleted: true,
      status: 'COMPLETED',
      snoozedUntil: null,
      snoozeHours: SURVEY_TIMING.SNOOZE_HOURS,
    };
  }

  const nowMs = now instanceof Date ? now.getTime() : new Date(now).getTime();
  const nowDate = new Date(nowMs);
  const snoozedUntil = new Date(nowMs + SURVEY_TIMING.SNOOZE_HOURS * HOUR_MS);

  const state = await prisma.userSurveyState.upsert({
    where: { userId_surveyType: { userId, surveyType } },
    create: {
      userId,
      surveyType,
      status: 'SNOOZED',
      snoozedUntil,
      snoozeCount: 1,
      firstPromptedAt: nowDate,
      lastPromptedAt: nowDate,
    },
    update: {
      status: 'SNOOZED',
      snoozedUntil,
      snoozeCount: { increment: 1 },
      lastPromptedAt: nowDate,
    },
  });

  return {
    alreadyCompleted: false,
    status: state.status,
    snoozedUntil: state.snoozedUntil,
    snoozeCount: state.snoozeCount,
    snoozeHours: SURVEY_TIMING.SNOOZE_HOURS,
  };
};

const dismissSurveyForUser = async (userId, surveyType, { now = new Date() } = {}) => {
  const [user, existingResponse, existingState] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, isDisabled: true },
    }),
    prisma.feedbackSurveyResponse.findUnique({
      where: { userId_surveyType: { userId, surveyType } },
      select: { id: true },
    }),
    prisma.userSurveyState.findUnique({
      where: { userId_surveyType: { userId, surveyType } },
      select: { status: true },
    }),
  ]);

  if (!user || user.isDisabled) {
    const err = new Error('User not found.');
    err.statusCode = 404;
    throw err;
  }

  if (existingResponse || existingState?.status === 'COMPLETED') {
    return { alreadyCompleted: true, status: 'COMPLETED' };
  }

  const nowDate = now instanceof Date ? now : new Date(now);
  const state = await prisma.userSurveyState.upsert({
    where: { userId_surveyType: { userId, surveyType } },
    create: {
      userId,
      surveyType,
      status: 'DISMISSED',
      dismissedAt: nowDate,
      snoozedUntil: null,
      firstPromptedAt: nowDate,
      lastPromptedAt: nowDate,
    },
    update: {
      status: 'DISMISSED',
      dismissedAt: nowDate,
      snoozedUntil: null,
    },
  });

  return { alreadyCompleted: false, status: state.status };
};

const buildCleanAnswers = (surveyType, rawAnswers) => {
  if (surveyType === 'NEW_USER') {
    const cleaned = {
      broughtYou: String(rawAnswers.broughtYou || '').trim(),
      mainGoal: String(rawAnswers.mainGoal || '').trim(),
      signupHesitation: String(rawAnswers.signupHesitation || '').trim(),
      firstWeekImprovement: String(rawAnswers.firstWeekImprovement || '').trim(),
    };
    if (cleaned.mainGoal === 'Other' && rawAnswers.mainGoalOther) {
      cleaned.mainGoalOther = String(rawAnswers.mainGoalOther).trim();
    }
    return {
      cleanedAnswers: cleaned,
      primaryGoal: cleaned.mainGoal,
      acquisitionSource: extractAcquisitionSource(cleaned.broughtYou),
    };
  }

  const cleaned = {
    stoppedGettingStarted: String(rawAnswers.stoppedGettingStarted || '').trim(),
    expectedFirstAction: String(rawAnswers.expectedFirstAction || '').trim(),
    unclearOrDifficult: String(rawAnswers.unclearOrDifficult || '').trim(),
    returnValue: String(rawAnswers.returnValue || '').trim(),
  };

  return {
    cleanedAnswers: cleaned,
    primaryGoal: null,
    acquisitionSource: null,
  };
};

const submitSurveyForUser = async (userId, surveyType, payload, { now = new Date() } = {}) => {
  const [user, tradeCount] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, role: true, isDisabled: true, createdAt: true },
    }),
    prisma.trade.count({
      where: { tradingAccount: { userId } },
    }),
  ]);

  if (!user || user.isDisabled) {
    const err = new Error('User not found.');
    err.statusCode = 404;
    throw err;
  }

  const nowDate = now instanceof Date ? now : new Date(now);
  const ageHours = Math.max(
    0,
    Math.floor((nowDate.getTime() - new Date(user.createdAt).getTime()) / HOUR_MS)
  );

  const { cleanedAnswers, primaryGoal, acquisitionSource } = buildCleanAnswers(
    surveyType,
    payload
  );
  const { primaryTheme, themes } = classifySurveyThemes(surveyType, cleanedAnswers);
  const submittedVia = payload.submittedVia || 'IN_APP_MODAL';

  try {
    const txResult = await prisma.$transaction(async (tx) => {
      const existing = await tx.feedbackSurveyResponse.findUnique({
        where: { userId_surveyType: { userId, surveyType } },
      });

      if (existing) {
        return { alreadySubmitted: true, response: existing };
      }

      const created = await tx.feedbackSurveyResponse.create({
        data: {
          userId,
          surveyType,
          answers: cleanedAnswers,
          primaryGoal,
          acquisitionSource,
          primaryTheme,
          themes,
          themeSource: 'AUTO',
          tradesAtSubmission: tradeCount,
          hoursSinceSignup: ageHours,
          submittedVia,
        },
      });

      await tx.userSurveyState.upsert({
        where: { userId_surveyType: { userId, surveyType } },
        create: {
          userId,
          surveyType,
          status: 'COMPLETED',
          completedAt: nowDate,
          snoozedUntil: null,
          firstPromptedAt: nowDate,
          lastPromptedAt: nowDate,
        },
        update: {
          status: 'COMPLETED',
          completedAt: nowDate,
          snoozedUntil: null,
          lastPromptedAt: nowDate,
        },
      });

      return { alreadySubmitted: false, response: created };
    });

    return txResult;
  } catch (error) {
    if (error?.code === 'P2002') {
      const existing = await prisma.feedbackSurveyResponse.findUnique({
        where: { userId_surveyType: { userId, surveyType } },
      });
      if (existing) {
        return { alreadySubmitted: true, response: existing };
      }
    }
    throw error;
  }
};

const sendSingleSurveyInvite = async ({
  user,
  surveyType,
  baseUrl,
  sendEmails,
  nowDate,
}) => {
  const def = SURVEY_DEFINITIONS[surveyType];
  const actionUrl = `/dashboard?survey=${surveyType}`;
  const surveyUrl = `${baseUrl}${actionUrl}`;
  const preferencesUrl = `${baseUrl}/settings?section=notifications`;

  const notifResult = await dispatchToUser({
    userId: user.id,
    type: 'FEEDBACK_SURVEY',
    preferenceCategory: NOTIFICATION_CATEGORIES.REVIEW_REMINDERS,
    category: 'INFO',
    title: def.inAppInviteTitle,
    message: def.inAppInviteMessage,
    pushTitle: def.inAppInviteTitle,
    pushPreview: def.inAppInviteMessage,
    actionUrl,
    eventType: 'SURVEY_INVITE',
    targetRecordId: surveyType,
    channels: ['IN_APP'],
    idempotencyKey: `feedback_survey_invite_${surveyType}_${user.id}`,
    bypassQuietHours: true,
    metadata: { surveyType },
    now: nowDate,
  });

  const notified = !notifResult?.deduplicated && !notifResult?.skipped;

  let emailed = false;
  if (sendEmails && user.emailVerified) {
    const emailResult =
      surveyType === 'NEW_USER'
        ? await sendNewUserSurveyInviteEmail(user, surveyUrl, preferencesUrl)
        : await sendInactiveUserSurveyInviteEmail(user, surveyUrl, preferencesUrl);
    emailed = Boolean(emailResult?.success);
  }

  await prisma.userSurveyState.upsert({
    where: { userId_surveyType: { userId: user.id, surveyType } },
    create: {
      userId: user.id,
      surveyType,
      status: 'PENDING',
      inviteNotificationAt: nowDate,
      inviteEmailSentAt: emailed ? nowDate : null,
    },
    update: {
      inviteNotificationAt: nowDate,
      ...(emailed ? { inviteEmailSentAt: nowDate } : {}),
    },
  });

  return { notified, emailed };
};

const dispatchScheduledSurveyInvites = async ({
  now = new Date(),
  sendEmails = process.env.SURVEY_EMAIL_INVITES_ENABLED !== 'false',
} = {}) => {
  if (sweepInFlight) {
    return {
      skipped: true,
      newUserNotified: 0,
      newUserEmailed: 0,
      inactiveUserNotified: 0,
      inactiveUserEmailed: 0,
    };
  }

  sweepInFlight = true;
  try {
    const nowDate = now instanceof Date ? now : new Date(now);
    const nowMs = nowDate.getTime();
    const baseUrl = getCanonicalPublicAppUrl();

    const newUserStart = new Date(
      nowMs - SURVEY_TIMING.NEW_USER.inviteWindowEndHours * HOUR_MS
    );
    const newUserEnd = new Date(
      nowMs - SURVEY_TIMING.NEW_USER.inviteWindowStartHours * HOUR_MS
    );

    const inactiveStart = new Date(
      nowMs - SURVEY_TIMING.INACTIVE_USER.inviteWindowEndHours * HOUR_MS
    );
    const inactiveEnd = new Date(
      nowMs - SURVEY_TIMING.INACTIVE_USER.inviteWindowStartHours * HOUR_MS
    );

    const [newUserCandidates, inactiveCandidates] = await Promise.all([
      prisma.user.findMany({
        where: {
          role: { in: ELIGIBLE_ROLES },
          isDisabled: false,
          createdAt: { gte: newUserStart, lte: newUserEnd },
          surveyResponses: { none: { surveyType: 'NEW_USER' } },
          surveyStates: {
            none: {
              surveyType: 'NEW_USER',
              OR: [
                { status: { in: ['COMPLETED', 'DISMISSED'] } },
                { inviteNotificationAt: { not: null } },
              ],
            },
          },
        },
        select: { id: true, name: true, email: true, emailVerified: true },
        take: 200,
      }),
      prisma.user.findMany({
        where: {
          role: { in: ELIGIBLE_ROLES },
          isDisabled: false,
          createdAt: { gte: inactiveStart, lte: inactiveEnd },
          tradingAccounts: { none: { trades: { some: {} } } },
          surveyResponses: { none: { surveyType: 'INACTIVE_USER' } },
          surveyStates: {
            none: {
              surveyType: 'INACTIVE_USER',
              OR: [
                { status: { in: ['COMPLETED', 'DISMISSED'] } },
                { inviteNotificationAt: { not: null } },
              ],
            },
          },
        },
        select: { id: true, name: true, email: true, emailVerified: true },
        take: 200,
      }),
    ]);

    let newUserNotified = 0;
    let newUserEmailed = 0;
    for (const user of newUserCandidates) {
      try {
        const res = await sendSingleSurveyInvite({
          user,
          surveyType: 'NEW_USER',
          baseUrl,
          sendEmails,
          nowDate,
        });
        if (res.notified) newUserNotified += 1;
        if (res.emailed) newUserEmailed += 1;
      } catch (err) {
        console.warn('[FeedbackSurvey] Failed NEW_USER invite for user', user.id, err?.message);
      }
    }

    let inactiveUserNotified = 0;
    let inactiveUserEmailed = 0;
    for (const user of inactiveCandidates) {
      try {
        const res = await sendSingleSurveyInvite({
          user,
          surveyType: 'INACTIVE_USER',
          baseUrl,
          sendEmails,
          nowDate,
        });
        if (res.notified) inactiveUserNotified += 1;
        if (res.emailed) inactiveUserEmailed += 1;
      } catch (err) {
        console.warn(
          '[FeedbackSurvey] Failed INACTIVE_USER invite for user',
          user.id,
          err?.message
        );
      }
    }

    return {
      newUserNotified,
      newUserEmailed,
      inactiveUserNotified,
      inactiveUserEmailed,
    };
  } finally {
    sweepInFlight = false;
  }
};

module.exports = {
  ELIGIBLE_ROLES,
  getPendingSurveyForUser,
  snoozeSurveyForUser,
  dismissSurveyForUser,
  submitSurveyForUser,
  dispatchScheduledSurveyInvites,
};
