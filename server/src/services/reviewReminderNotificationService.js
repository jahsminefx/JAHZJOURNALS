const prisma = require('../config/prisma');
const { dispatchToUser } = require('./notificationOrchestratorService');
const {
  NOTIFICATION_CATEGORIES,
  DEFAULT_DAILY_REMINDER_DAYS,
  normalizeDailyReminderDays,
  isMinuteWithinQuietHours,
  isWithinQuietHours,
  getOrCreateNotificationPreference,
  getUserLocalClock,
  parseHHMMToMinutes,
} = require('./notificationPreferenceService');
const { sendWeeklyReviewReminderEmail } = require('./emailService');
const { getCanonicalPublicAppUrl } = require('../utils/publicAppUrl');

const SCHEDULE_WINDOW_MINUTES = 15;
let scheduledSweepInFlight = false;

const findUtcForLocalDateTime = (
  year,
  month,
  day,
  hour = 0,
  minute = 0,
  timezone = 'UTC'
) => {
  const desiredAsUtc = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  let candidateMs = desiredAsUtc;
  for (let i = 0; i < 3; i++) {
    const c = getUserLocalClock(new Date(candidateMs), timezone);
    const actualAsUtc = Date.UTC(c.year, c.month - 1, c.day, c.hour, c.minute, 0, 0);
    const diffMs = desiredAsUtc - actualAsUtc;
    if (diffMs === 0) break;
    candidateMs += diffMs;
  }
  return new Date(candidateMs);
};

const buildLocalDateBoundsUtc = (now, timezone) => {
  const clock = getUserLocalClock(now, timezone);
  const nextUtcCal = new Date(Date.UTC(clock.year, clock.month - 1, clock.day + 1));
  const start = findUtcForLocalDateTime(
    clock.year,
    clock.month,
    clock.day,
    0,
    0,
    clock.timezone
  );
  const end = findUtcForLocalDateTime(
    nextUtcCal.getUTCFullYear(),
    nextUtcCal.getUTCMonth() + 1,
    nextUtcCal.getUTCDate(),
    0,
    0,
    clock.timezone
  );
  return { clock, start, end };
};

/**
 * Evaluates weekday/active-day membership, quiet hours (non-catchup), and the forward-only [0, 15) min delivery window.
 */
const evaluateScheduleWindow = ({
  now = new Date(),
  pref = {},
  targetHHMM = '08:00',
  activeDays = null,
  force = false,
}) => {
  const clock = getUserLocalClock(now, pref.timezone);
  const targetMinutes = parseHHMMToMinutes(targetHHMM, 8 * 60);

  if (force) {
    return { eligible: true, clock, targetMinutes };
  }

  if (Array.isArray(activeDays) && !activeDays.includes(clock.weekday)) {
    return { eligible: false, reason: 'INACTIVE_REMINDER_DAY', clock, targetMinutes };
  }

  // Suppress if either current local time OR scheduled reminder time falls inside quiet hours
  // so no delayed catch-up fires right after quiet hours end.
  const quietNow = isWithinQuietHours(now, pref).inQuietHours;
  const quietAtTarget = isMinuteWithinQuietHours(targetMinutes, pref);
  if (quietNow || quietAtTarget) {
    return { eligible: false, reason: 'QUIET_HOURS_SUPPRESSED', clock, targetMinutes };
  }

  const delta = clock.minutesSinceMidnight - targetMinutes;
  if (delta < 0 || delta >= SCHEDULE_WINDOW_MINUTES) {
    return { eligible: false, reason: 'OUTSIDE_SCHEDULE_WINDOW', clock, targetMinutes };
  }

  return { eligible: true, clock, targetMinutes };
};

const getIsoWeekKey = (clock) => {
  const utc = new Date(Date.UTC(clock.year, clock.month - 1, clock.day));
  const dayNum = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((utc - yearStart) / 86400000 + 1) / 7);
  return `${utc.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
};

/**
 * Sends a daily trading check-in on the user's configured active trading days (Mon-Fri by default)
 * in the user's selected timezone, skipping weekends, quiet hours (no catch-up), and days with logged activity.
 */
const sendDailyJournalReminderForUser = async (userId, options = {}) => {
  const now = options.now instanceof Date ? options.now : new Date();
  const force = Boolean(options.force);
  const pref = await getOrCreateNotificationPreference(userId);

  if (!pref.dailyReminderEnabled) {
    return { skipped: true, reason: 'DAILY_REMINDER_DISABLED' };
  }

  const activeDays = normalizeDailyReminderDays(
    pref.dailyReminderDays,
    DEFAULT_DAILY_REMINDER_DAYS
  );
  if (!force && activeDays.length === 0) {
    return { skipped: true, reason: 'NO_ACTIVE_REMINDER_DAYS' };
  }

  const gate = evaluateScheduleWindow({
    now,
    pref,
    targetHHMM: pref.dailyReminderTime || '08:00',
    activeDays,
    force,
  });
  if (!gate.eligible) {
    return { skipped: true, reason: gate.reason };
  }

  const { clock, start, end } = buildLocalDateBoundsUtc(now, pref.timezone);

  const [todayTradeCount, todayReviewCount] = await Promise.all([
    prisma.trade.count({
      where: {
        tradingAccount: { userId },
        createdAt: { gte: start, lt: end },
      },
    }),
    prisma.dailyReview.count({
      where: {
        userId,
        OR: [
          {
            reviewDate: {
              gte: new Date(Date.UTC(clock.year, clock.month - 1, clock.day, 0, 0, 0)),
              lte: new Date(Date.UTC(clock.year, clock.month - 1, clock.day, 23, 59, 59, 999)),
            },
          },
          { createdAt: { gte: start, lt: end } },
        ],
      },
    }),
  ]);

  if (todayTradeCount > 0 || todayReviewCount > 0) {
    return { skipped: true, reason: 'ACTIVITY_ALREADY_LOGGED_TODAY' };
  }

  const title = options.customTitle || 'Daily Trading Sanctuary Check-in';
  const message = options.customMessage || 'Good morning, Trader! Plan your trade.';

  return dispatchToUser({
    userId,
    type: 'DAILY_JOURNAL_REMINDER',
    preferenceCategory: NOTIFICATION_CATEGORIES.REVIEW_REMINDERS,
    category: 'REMINDER',
    title,
    message,
    pushTitle: title,
    pushPreview: message,
    actionUrl: '/daily-review',
    channels: ['IN_APP', 'PUSH'],
    idempotencyKey: `daily_journal_${userId}_${clock.dateKey}`,
    metadata: {
      localDate: clock.dateKey,
      localWeekday: clock.weekday,
      timezone: clock.timezone,
      scheduledTime: pref.dailyReminderTime || '08:00',
      reminderKind: 'daily_trading_checkin',
    },
    now,
  });
};

/**
 * Opt-in only Sunday weekly-planning reminder (disabled by default).
 * Never framed as a trading signal or financial advice.
 */
const sendSundayPlanningReminderForUser = async (userId, options = {}) => {
  const now = options.now instanceof Date ? options.now : new Date();
  const force = Boolean(options.force);
  const pref = await getOrCreateNotificationPreference(userId);

  if (!pref.sundayPlanningReminderEnabled) {
    return { skipped: true, reason: 'SUNDAY_PLANNING_DISABLED' };
  }

  const gate = evaluateScheduleWindow({
    now,
    pref,
    targetHHMM: pref.sundayPlanningReminderTime || '18:00',
    activeDays: [0],
    force,
  });
  if (!gate.eligible) {
    return { skipped: true, reason: gate.reason };
  }

  const { clock } = gate;
  return dispatchToUser({
    userId,
    type: 'SUNDAY_WEEKLY_PLANNING_REMINDER',
    preferenceCategory: NOTIFICATION_CATEGORIES.REVIEW_REMINDERS,
    category: 'INFO',
    title: 'Plan your trading week',
    message: 'Review last week and prepare your rules for the week ahead.',
    pushTitle: 'Plan your trading week',
    pushPreview: 'Review last week and prepare your rules for the week ahead.',
    actionUrl: '/weekly-review',
    channels: ['IN_APP', 'PUSH'],
    idempotencyKey: `sunday_weekly_planning_${userId}_${clock.dateKey}`,
    metadata: {
      localDate: clock.dateKey,
      localWeekday: clock.weekday,
      timezone: clock.timezone,
      scheduledTime: pref.sundayPlanningReminderTime || '18:00',
      reminderKind: 'sunday_weekly_planning',
    },
    now,
  });
};

/**
 * Sends a weekly review reminder ONLY when no WeeklyReview has been saved in the current week window.
 */
const sendWeeklyReviewReminderForUser = async (userId, options = {}) => {
  const now = options.now instanceof Date ? options.now : new Date();
  const force = Boolean(options.force);
  const pref = await getOrCreateNotificationPreference(userId);
  const clock = getUserLocalClock(now, pref.timezone);

  if (!force) {
    if ((clock.weekday === 0 || clock.weekday === 6) && !pref.sundayPlanningReminderEnabled) {
      return { skipped: true, reason: 'WEEKEND_OPT_IN_REQUIRED' };
    }
    if (clock.weekday === 0 && pref.sundayPlanningReminderEnabled) {
      return { skipped: true, reason: 'HANDLED_BY_SUNDAY_PLANNING' };
    }
    const gate = evaluateScheduleWindow({
      now,
      pref,
      targetHHMM: pref.weeklyReviewTime || '18:00',
      activeDays: [pref.weeklyReviewDay],
      force: false,
    });
    if (!gate.eligible) {
      return { skipped: true, reason: gate.reason };
    }
  }

  const sevenDaysAgo = new Date(now.getTime() - 6 * 24 * 60 * 60 * 1000);
  const recentWeekly = await prisma.weeklyReview.count({
    where: {
      userId,
      createdAt: { gte: sevenDaysAgo },
    },
  });

  if (recentWeekly > 0) {
    return { skipped: true, reason: 'WEEKLY_REVIEW_ALREADY_LOGGED' };
  }

  const weekKey = getIsoWeekKey(clock);
  const dashboardUrl = `${getCanonicalPublicAppUrl()}/weekly-review`;

  return dispatchToUser({
    userId,
    type: 'WEEKLY_REVIEW_REMINDER',
    preferenceCategory: NOTIFICATION_CATEGORIES.REVIEW_REMINDERS,
    category: 'REMINDER',
    title: 'Weekly Performance Review',
    message:
      'Review your weekly execution consistency, rule adherence, and key lessons in your Weekly Review.',
    pushTitle: 'Weekly Review Ready',
    pushPreview: 'Time for your scheduled weekly trading review in JAHZJOURNALS.',
    actionUrl: '/weekly-review',
    channels: ['IN_APP', 'PUSH', 'EMAIL'],
    idempotencyKey: `weekly_review_${userId}_${weekKey}`,
    emailHandler: async (user) => sendWeeklyReviewReminderEmail(user, dashboardUrl),
    now,
  });
};

/**
 * Reminds a user at most once per day about recently closed trades missing journal notes or setup tagging.
 */
const sendIncompleteTradeReminderForUser = async (userId, options = {}) => {
  const now = options.now instanceof Date ? options.now : new Date();
  const pref = await getOrCreateNotificationPreference(userId);
  const clock = getUserLocalClock(now, pref.timezone);

  const minAge = new Date(now.getTime() - 4 * 60 * 60 * 1000);
  const maxAge = new Date(now.getTime() - 48 * 60 * 60 * 1000);

  const incompleteTrades = await prisma.trade.findMany({
    where: {
      tradingAccount: { userId },
      status: 'CLOSED',
      createdAt: { gte: maxAge, lte: minAge },
      notesAfter: null,
      entryReason: null,
      setupId: null,
    },
    select: { id: true, pair: true },
    orderBy: { createdAt: 'desc' },
    take: 5,
  });

  if (incompleteTrades.length === 0) {
    return { skipped: true, reason: 'NO_INCOMPLETE_TRADES' };
  }

  const count = incompleteTrades.length;
  const actionUrl = count === 1 ? `/trades/${incompleteTrades[0].id}` : '/trades';

  return dispatchToUser({
    userId,
    type: 'INCOMPLETE_TRADE_REMINDER',
    preferenceCategory: NOTIFICATION_CATEGORIES.REVIEW_REMINDERS,
    category: 'REMINDER',
    title:
      count === 1
        ? '1 Closed Trade Needs Journal Notes'
        : `${count} Closed Trades Need Journal Notes`,
    message:
      'Adding your entry reason, setup tag, and post-trade reflection improves Edge Finder accuracy.',
    pushTitle: 'Incomplete Trade Journal',
    pushPreview:
      count === 1
        ? 'A recent closed trade is missing journal notes.'
        : `${count} recent closed trades are missing journal notes.`,
    actionUrl,
    channels: ['IN_APP', 'PUSH'],
    idempotencyKey: `incomplete_trades_${userId}_${clock.dateKey}`,
    maxDailyForType: 1,
    cooldownMinutes: 12 * 60,
    now,
  });
};

/**
 * Sweeps active users on their personal local schedule for daily trading, Sunday planning (opt-in),
 * weekly review, and incomplete-trade reminders.
 */
const dispatchScheduledReviewReminders = async (options = {}) => {
  const now = options.now instanceof Date ? options.now : new Date();
  const force = Boolean(options.force);
  const customTitle = options.customTitle || null;
  const customMessage = options.customMessage || null;
  const targetUserIds =
    Array.isArray(options.userIds) && options.userIds.length > 0 ? options.userIds : null;

  const isGlobalScheduledTick = !force && !targetUserIds;
  if (isGlobalScheduledTick && scheduledSweepInFlight) {
    return {
      evaluated: 0,
      dailySent: 0,
      sundayPlanningSent: 0,
      weeklySent: 0,
      incompleteSent: 0,
      skipped: true,
      reason: 'SWEEP_ALREADY_IN_FLIGHT',
    };
  }

  if (isGlobalScheduledTick) {
    scheduledSweepInFlight = true;
  }

  try {
    const users = await prisma.user.findMany({
      where: {
        isDisabled: false,
        ...(targetUserIds ? { id: { in: targetUserIds } } : {}),
      },
      select: { id: true },
    });

    const stats = {
      evaluated: users.length,
      dailySent: 0,
      sundayPlanningSent: 0,
      weeklySent: 0,
      incompleteSent: 0,
      skipped: 0,
      deduplicated: 0,
      errors: 0,
    };

    const track = (res, sentField) => {
      if (!res) return;
      if (res.skipped) {
        stats.skipped++;
      } else if (res.deduplicated) {
        stats.deduplicated++;
      } else {
        stats[sentField]++;
      }
    };

    for (const u of users) {
      try {
        const daily = await sendDailyJournalReminderForUser(u.id, {
          now,
          force,
          customTitle,
          customMessage,
        });
        track(daily, 'dailySent');

        const sundayPlanning = await sendSundayPlanningReminderForUser(u.id, { now, force });
        track(sundayPlanning, 'sundayPlanningSent');

        const weekly = await sendWeeklyReviewReminderForUser(u.id, { now, force });
        track(weekly, 'weeklySent');

        const incomplete = await sendIncompleteTradeReminderForUser(u.id, { now });
        track(incomplete, 'incompleteSent');
      } catch (err) {
        stats.errors++;
        console.error(`[ReviewReminder] Error for user ${u.id}:`, err.message);
      }
    }

    return stats;
  } finally {
    if (isGlobalScheduledTick) {
      scheduledSweepInFlight = false;
    }
  }
};

module.exports = {
  SCHEDULE_WINDOW_MINUTES,
  buildLocalDateBoundsUtc,
  evaluateScheduleWindow,
  sendDailyJournalReminderForUser,
  sendSundayPlanningReminderForUser,
  sendWeeklyReviewReminderForUser,
  sendIncompleteTradeReminderForUser,
  dispatchScheduledReviewReminders,
};
