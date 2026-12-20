const prisma = require('../config/prisma');
const {
  isNotificationCategoryFeatureEnabled,
  isNotificationPushEnabled,
} = require('../config/featureFlags');

const SCHEMA_VERSION = 3;

const NOTIFICATION_CATEGORIES = {
  REVIEW_REMINDERS: 'review_reminders',
  AI_ANALYSIS: 'ai_analysis',
  PROP_FIRM_RISK: 'prop_firm_risk',
  ECONOMIC_CALENDAR: 'economic_calendar',
  ACCOUNT_TRANSACTIONS: 'account_transactions',
  SECURITY_BILLING_SUPPORT: 'security_billing_support',
  COHORT_ANNOUNCEMENTS: 'cohort_announcements',
  COHORT_ASSIGNMENTS: 'cohort_assignments',
  COHORT_FEEDBACK: 'cohort_feedback',
  COHORT_MESSAGES: 'cohort_messages',
  COHORT_DISCUSSIONS: 'cohort_discussions',
  COHORT_MENTOR_ACTIVITY: 'cohort_mentor_activity',
  COMMUNITY: 'community',
  COMMUNITY_MODERATION: 'community_moderation',
  ADMIN_OPERATIONS: 'admin_operations',
  MARKETING_UPDATES: 'marketing_updates',
};

const CATEGORY_METADATA = {
  [NOTIFICATION_CATEGORIES.REVIEW_REMINDERS]: {
    label: 'Review & Journal Reminders',
    description: 'Daily journal check-ins, weekly reviews, and incomplete trade drafts.',
    defaults: { inApp: true, push: true, email: false },
  },
  [NOTIFICATION_CATEGORIES.AI_ANALYSIS]: {
    label: 'JAHZ AI & Analysis Updates',
    description: 'AI trade extraction, trade reviews, screenshot vision, Edge Finder, and coach summaries.',
    defaults: { inApp: true, push: true, email: false },
  },
  [NOTIFICATION_CATEGORIES.PROP_FIRM_RISK]: {
    label: 'Prop-Firm & Risk Alerts',
    description: 'Daily loss buffer warnings, drawdown tracking, rule breaches, milestones, and payout tracking.',
    defaults: { inApp: true, push: true, email: false },
  },
  [NOTIFICATION_CATEGORIES.ECONOMIC_CALENDAR]: {
    label: 'Economic Calendar Alerts',
    description: 'High-impact upcoming events, actual releases, and schedule revision notices.',
    defaults: { inApp: true, push: true, email: false },
  },
  [NOTIFICATION_CATEGORIES.ACCOUNT_TRANSACTIONS]: {
    label: 'Account & Transaction Alerts',
    description: 'Recorded deposits/withdrawals, broker cash-flow imports, and sync connection health.',
    defaults: { inApp: true, push: true, email: false },
  },
  [NOTIFICATION_CATEGORIES.SECURITY_BILLING_SUPPORT]: {
    label: 'Security, Billing & Support',
    description: 'Login/password security events, subscription payments, support replies, and service status.',
    defaults: { inApp: true, push: true, email: true },
  },
  [NOTIFICATION_CATEGORIES.COHORT_ANNOUNCEMENTS]: {
    label: 'Cohort Announcements & Resources',
    description: 'Academy announcements, shared lessons/setups, and session schedule updates from your mentor.',
    defaults: { inApp: true, push: false, email: false },
  },
  [NOTIFICATION_CATEGORIES.COHORT_ASSIGNMENTS]: {
    label: 'Cohort Assignments',
    description: 'New assignments published and material assignment updates (instructions, due date, resources).',
    defaults: { inApp: true, push: false, email: false },
  },
  [NOTIFICATION_CATEGORIES.COHORT_FEEDBACK]: {
    label: 'Mentor Feedback & Coaching Reviews',
    description: 'Feedback on shared trades or assignments, coaching summaries, and student feedback replies.',
    defaults: { inApp: true, push: false, email: false },
  },
  [NOTIFICATION_CATEGORIES.COHORT_MESSAGES]: {
    label: 'Direct Mentor & Student Messages',
    description: 'Private 1-on-1 coaching messages within an active Academy cohort.',
    defaults: { inApp: true, push: false, email: false },
  },
  [NOTIFICATION_CATEGORIES.COHORT_DISCUSSIONS]: {
    label: 'Cohort Discussions',
    description: 'Mentor discussion threads, announcements, pinned prompts, direct replies, and moderation alerts.',
    defaults: { inApp: true, push: false, email: false },
  },
  [NOTIFICATION_CATEGORIES.COHORT_MENTOR_ACTIVITY]: {
    label: 'Mentor Roster, Trade Shares & Submissions',
    description: 'Student shared trades, assignment submissions, and cohort join/leave updates for mentors.',
    defaults: { inApp: true, push: false, email: false },
  },
  [NOTIFICATION_CATEGORIES.COMMUNITY]: {
    label: 'Community Replies & Mentions',
    description: 'Replies to your Community posts and direct @username mentions. Never sent for every new post.',
    defaults: { inApp: true, push: true, email: false },
  },
  [NOTIFICATION_CATEGORIES.COMMUNITY_MODERATION]: {
    label: 'Community Safety & Moderation Updates',
    description: 'Updates on moderation actions affecting your content or reports you submitted.',
    defaults: { inApp: true, push: false, email: false },
  },
  [NOTIFICATION_CATEGORIES.ADMIN_OPERATIONS]: {
    label: 'Super Admin & Platform Operations',
    description: 'New trader signups, paid subscriptions, payment failures, support tickets, bug reports, and feature requests.',
    defaults: { inApp: true, push: true, email: false },
    staffOnly: true,
  },
  [NOTIFICATION_CATEGORIES.MARKETING_UPDATES]: {
    label: 'Marketing & Product Updates',
    description: 'New feature announcements, educational blog posts, and promotional offers (opt-in only).',
    defaults: { inApp: false, push: false, email: false },
    optInOnly: true,
  },
};

const VALID_DIGEST_FREQUENCIES = new Set(['IMMEDIATE', 'DAILY_DIGEST', 'WEEKLY_DIGEST']);
const HHMM_REGEX = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DEFAULT_DAILY_REMINDER_DAYS = [1, 2, 3, 4, 5]; // Monday-Friday (0=Sunday .. 6=Saturday)

const normalizeDailyReminderDays = (days, fallback = DEFAULT_DAILY_REMINDER_DAYS) => {
  if (!Array.isArray(days)) return [...fallback];
  const valid = new Set();
  for (const d of days) {
    const n = Number(d);
    if (Number.isInteger(n) && n >= 0 && n <= 6) {
      valid.add(n);
    }
  }
  return Array.from(valid).sort((a, b) => a - b);
};

const validateDailyReminderDaysInput = (days) => {
  if (!Array.isArray(days)) return false;
  return days.every((d) => typeof d !== 'boolean' && Number.isInteger(Number(d)) && Number(d) >= 0 && Number(d) <= 6);
};

const isValidTimeZone = (tz) => {
  if (!tz || typeof tz !== 'string') return false;
  const trimmed = tz.trim();
  if (!trimmed || trimmed.length > 80) return false;
  try {
    Intl.DateTimeFormat('en-US', { timeZone: trimmed });
    return true;
  } catch {
    return false;
  }
};

const normalizeTimeZone = (tz, fallback = 'UTC') => {
  if (isValidTimeZone(tz)) return tz.trim();
  if (isValidTimeZone(fallback)) return fallback.trim();
  return 'UTC';
};

const isValidHHMM = (value) => typeof value === 'string' && HHMM_REGEX.test(value.trim());

const normalizeHHMM = (value, fallback) => {
  if (isValidHHMM(value)) return value.trim();
  return fallback;
};

const parseHHMMToMinutes = (hhmm, fallbackMinutes = 0) => {
  if (!isValidHHMM(hhmm)) return fallbackMinutes;
  const [h, m] = hhmm.trim().split(':').map(Number);
  return h * 60 + m;
};

/**
 * Returns local calendar & wall-clock components in an IANA timezone safely (DST aware).
 */
const getUserLocalClock = (date = new Date(), timezone = 'UTC') => {
  const safeTz = normalizeTimeZone(timezone, 'UTC');
  const d = date instanceof Date ? date : new Date(date);
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: safeTz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });

  const parts = {};
  for (const part of formatter.formatToParts(d)) {
    if (part.type !== 'literal') {
      parts[part.type] = part.value;
    }
  }

  const weekdayMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const year = Number(parts.year);
  const month = Number(parts.month);
  const day = Number(parts.day);
  const hour = Number(parts.hour) % 24;
  const minute = Number(parts.minute);
  const weekday = weekdayMap[parts.weekday] ?? d.getUTCDay();
  const minutesSinceMidnight = hour * 60 + minute;
  const pad2 = (n) => String(n).padStart(2, '0');

  return {
    timezone: safeTz,
    year,
    month,
    day,
    weekday,
    hour,
    minute,
    minutesSinceMidnight,
    localTimeStr: `${pad2(hour)}:${pad2(minute)}`,
    dateKey: `${parts.year}-${parts.month}-${parts.day}`,
  };
};

const isMinuteWithinQuietHours = (minutesSinceMidnight, pref = {}) => {
  if (!pref || !pref.quietHoursEnabled) return false;
  const startMinutes = parseHHMMToMinutes(pref.quietHoursStart, 22 * 60);
  const endMinutes = parseHHMMToMinutes(pref.quietHoursEnd, 7 * 60);
  if (startMinutes === endMinutes) return false;
  if (startMinutes < endMinutes) {
    return minutesSinceMidnight >= startMinutes && minutesSinceMidnight < endMinutes;
  }
  // Overnight wrap-around (e.g. 22:00 to 07:00)
  return minutesSinceMidnight >= startMinutes || minutesSinceMidnight < endMinutes;
};

/**
 * Evaluates whether `now` falls within user quiet hours (handling overnight wrap-around like 22:00 -> 07:00).
 */
const isWithinQuietHours = (now = new Date(), pref = {}) => {
  const timezone = normalizeTimeZone(pref?.timezone, 'UTC');
  const clock = getUserLocalClock(now, timezone);
  const startMinutes = parseHHMMToMinutes(pref?.quietHoursStart, 22 * 60);
  const endMinutes = parseHHMMToMinutes(pref?.quietHoursEnd, 7 * 60);
  const current = clock.minutesSinceMidnight;

  return {
    inQuietHours: isMinuteWithinQuietHours(current, pref),
    timezone,
    localMinutes: current,
    localTimeStr: clock.localTimeStr,
    dateKey: clock.dateKey,
    startMinutes,
    endMinutes,
  };
};

const buildDefaultCategoryPreferences = (legacySettings = null, calendarPref = null, marketingOptedIn = false) => {
  const inAppGlobal = legacySettings ? legacySettings.inAppNotifications !== false : true;
  const emailGlobal = legacySettings ? Boolean(legacySettings.emailNotifications) : false;
  const calEnabled = calendarPref ? calendarPref.isEnabled !== false : true;

  const result = {};
  for (const [key, meta] of Object.entries(CATEGORY_METADATA)) {
    if (key === NOTIFICATION_CATEGORIES.MARKETING_UPDATES) {
      result[key] = {
        inApp: Boolean(marketingOptedIn),
        push: Boolean(marketingOptedIn),
        email: Boolean(marketingOptedIn),
      };
      continue;
    }

    let inApp = meta.defaults.inApp && inAppGlobal;
    let push = meta.defaults.push;
    let email = meta.defaults.email;

    if (key === NOTIFICATION_CATEGORIES.REVIEW_REMINDERS && legacySettings) {
      email = Boolean(emailGlobal && legacySettings.weeklyReviewReminders);
    } else if (key === NOTIFICATION_CATEGORIES.ECONOMIC_CALENDAR) {
      inApp = calEnabled && inAppGlobal;
      push = calEnabled;
    }

    result[key] = { inApp, push, email };
  }
  return result;
};

const normalizeCategoryPreferences = (raw, defaults, marketingUpdatesEnabled = false) => {
  const input = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const normalized = {};

  for (const key of Object.keys(CATEGORY_METADATA)) {
    const base = defaults[key] || CATEGORY_METADATA[key].defaults;
    const candidate = input[key] && typeof input[key] === 'object' ? input[key] : {};

    if (key === NOTIFICATION_CATEGORIES.MARKETING_UPDATES) {
      if (!marketingUpdatesEnabled) {
        normalized[key] = { inApp: false, push: false, email: false };
      } else {
        normalized[key] = {
          inApp: candidate.inApp !== undefined ? Boolean(candidate.inApp) : true,
          push: candidate.push !== undefined ? Boolean(candidate.push) : true,
          email: candidate.email !== undefined ? Boolean(candidate.email) : true,
        };
      }
      continue;
    }

    normalized[key] = {
      inApp: candidate.inApp !== undefined ? Boolean(candidate.inApp) : Boolean(base.inApp),
      push: candidate.push !== undefined ? Boolean(candidate.push) : Boolean(base.push),
      email: candidate.email !== undefined ? Boolean(candidate.email) : Boolean(base.email),
    };
  }

  return normalized;
};

const formatPreferenceDto = (record, user = null, legacySettings = null, calendarPref = null) => {
  const timezone = normalizeTimeZone(
    record?.timezone || user?.timezone || 'UTC',
    'UTC'
  );
  const marketingUpdatesEnabled = Boolean(record?.marketingUpdatesEnabled);
  const defaults = buildDefaultCategoryPreferences(legacySettings, calendarPref, marketingUpdatesEnabled);
  const categoryPreferences = normalizeCategoryPreferences(
    record?.categoryPreferences,
    defaults,
    marketingUpdatesEnabled
  );

  return {
    id: record.id,
    userId: record.userId,
    schemaVersion: record.schemaVersion || SCHEMA_VERSION,
    timezone,
    quietHoursEnabled: Boolean(record.quietHoursEnabled),
    quietHoursStart: normalizeHHMM(record.quietHoursStart, '22:00'),
    quietHoursEnd: normalizeHHMM(record.quietHoursEnd, '07:00'),
    digestFrequency: VALID_DIGEST_FREQUENCIES.has(record.digestFrequency)
      ? record.digestFrequency
      : 'IMMEDIATE',
    dailyReminderEnabled:
      record.dailyReminderEnabled !== undefined ? Boolean(record.dailyReminderEnabled) : true,
    dailyReminderTime: normalizeHHMM(record.dailyReminderTime, '08:00'),
    dailyReminderDays: Array.isArray(record.dailyReminderDays)
      ? normalizeDailyReminderDays(record.dailyReminderDays, DEFAULT_DAILY_REMINDER_DAYS)
      : [...DEFAULT_DAILY_REMINDER_DAYS],
    sundayPlanningReminderEnabled: Boolean(record.sundayPlanningReminderEnabled),
    sundayPlanningReminderTime: normalizeHHMM(record.sundayPlanningReminderTime, '18:00'),
    weeklyReviewDay: Number.isInteger(record.weeklyReviewDay) ? record.weeklyReviewDay : 5,
    weeklyReviewTime: normalizeHHMM(record.weeklyReviewTime, '18:00'),
    maxDailyPushCount: Math.max(1, Math.min(100, Number(record.maxDailyPushCount) || 12)),
    categoryPreferences,
    categoriesMeta: CATEGORY_METADATA,
    calendarAlertsEnabled: Boolean(record.calendarAlertsEnabled),
    calendarLeadTimeMinutes: Math.max(1, Math.min(120, Number(record.calendarLeadTimeMinutes) || 15)),
    marketingUpdatesEnabled,
    marketingOptedInAt: record.marketingOptedInAt || null,
    pushPromptDismissedAt: record.pushPromptDismissedAt || null,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
};

/**
 * Fetches or initializes a versioned NotificationPreference row for a user.
 * Marketing updates are strictly disabled (`false`) by default (opt-in required).
 */
const getOrCreateNotificationPreference = async (userId) => {
  if (!userId) {
    throw new Error('userId is required for notification preferences');
  }

  const [existing, user, legacySettings, calendarPref] = await Promise.all([
    prisma.notificationPreference.findUnique({ where: { userId } }),
    prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, timezone: true },
    }),
    prisma.userSettings.findUnique({ where: { userId } }),
    prisma.economicNewsAlertPreference.findUnique({ where: { userId } }),
  ]);

  if (!user) {
    throw new Error('User not found');
  }

  if (existing) {
    return formatPreferenceDto(existing, user, legacySettings, calendarPref);
  }

  const resolvedTz = normalizeTimeZone(user.timezone || 'UTC', 'UTC');
  const defaults = buildDefaultCategoryPreferences(legacySettings, calendarPref, false);
  const leadMinutes =
    Array.isArray(calendarPref?.leadTimesMinutes) && calendarPref.leadTimesMinutes.length > 0
      ? Number(calendarPref.leadTimesMinutes[0]) || 15
      : 15;

  let created;
  try {
    created = await prisma.notificationPreference.upsert({
      where: { userId },
      update: {},
      create: {
        userId,
        schemaVersion: SCHEMA_VERSION,
        timezone: resolvedTz,
        quietHoursEnabled: false,
        quietHoursStart: '22:00',
        quietHoursEnd: '07:00',
        digestFrequency: 'IMMEDIATE',
        dailyReminderEnabled: legacySettings ? legacySettings.dailyJournalingReminders !== false : true,
        dailyReminderTime: '08:00',
        dailyReminderDays: [...DEFAULT_DAILY_REMINDER_DAYS],
        sundayPlanningReminderEnabled: false,
        sundayPlanningReminderTime: '18:00',
        weeklyReviewDay: 5,
        weeklyReviewTime: '18:00',
        maxDailyPushCount: 12,
        categoryPreferences: defaults,
        calendarAlertsEnabled: calendarPref ? calendarPref.isEnabled !== false : true,
        calendarLeadTimeMinutes: Math.max(1, Math.min(120, leadMinutes)),
        marketingUpdatesEnabled: false,
        marketingOptedInAt: null,
      },
    });
  } catch (err) {
    if (err?.code === 'P2002') {
      const raced = await prisma.notificationPreference.findUnique({ where: { userId } });
      if (raced) return formatPreferenceDto(raced, user, legacySettings, calendarPref);
    }
    throw err;
  }

  return formatPreferenceDto(created, user, legacySettings, calendarPref);
};

/**
 * Validates and persists user notification preferences and syncs compatible legacy settings.
 */
const updateNotificationPreference = async (userId, payload = {}) => {
  const current = await getOrCreateNotificationPreference(userId);
  const errors = [];

  if (payload.timezone !== undefined && !isValidTimeZone(payload.timezone)) {
    errors.push('Invalid IANA timezone identifier.');
  }
  if (payload.quietHoursStart !== undefined && !isValidHHMM(payload.quietHoursStart)) {
    errors.push('quietHoursStart must be formatted as HH:MM (24-hour).');
  }
  if (payload.quietHoursEnd !== undefined && !isValidHHMM(payload.quietHoursEnd)) {
    errors.push('quietHoursEnd must be formatted as HH:MM (24-hour).');
  }
  if (
    payload.dailyReminderEnabled !== undefined &&
    typeof payload.dailyReminderEnabled !== 'boolean'
  ) {
    errors.push('dailyReminderEnabled must be a boolean.');
  }
  if (payload.dailyReminderTime !== undefined && !isValidHHMM(payload.dailyReminderTime)) {
    errors.push('dailyReminderTime must be formatted as HH:MM (24-hour).');
  }
  if (
    payload.dailyReminderDays !== undefined &&
    !validateDailyReminderDaysInput(payload.dailyReminderDays)
  ) {
    errors.push(
      'dailyReminderDays must be an array of weekday integers between 0 (Sunday) and 6 (Saturday).'
    );
  }
  if (
    payload.sundayPlanningReminderEnabled !== undefined &&
    typeof payload.sundayPlanningReminderEnabled !== 'boolean'
  ) {
    errors.push('sundayPlanningReminderEnabled must be a boolean.');
  }
  if (
    payload.sundayPlanningReminderTime !== undefined &&
    !isValidHHMM(payload.sundayPlanningReminderTime)
  ) {
    errors.push('sundayPlanningReminderTime must be formatted as HH:MM (24-hour).');
  }
  if (payload.weeklyReviewTime !== undefined && !isValidHHMM(payload.weeklyReviewTime)) {
    errors.push('weeklyReviewTime must be formatted as HH:MM (24-hour).');
  }
  if (
    payload.weeklyReviewDay !== undefined &&
    (!Number.isInteger(Number(payload.weeklyReviewDay)) ||
      Number(payload.weeklyReviewDay) < 0 ||
      Number(payload.weeklyReviewDay) > 6)
  ) {
    errors.push('weeklyReviewDay must be an integer between 0 (Sunday) and 6 (Saturday).');
  }
  if (
    payload.digestFrequency !== undefined &&
    !VALID_DIGEST_FREQUENCIES.has(payload.digestFrequency)
  ) {
    errors.push('digestFrequency must be IMMEDIATE, DAILY_DIGEST, or WEEKLY_DIGEST.');
  }
  if (errors.length > 0) {
    const err = new Error(errors.join(' '));
    err.statusCode = 400;
    throw err;
  }

  const nextTimezone =
    payload.timezone !== undefined ? payload.timezone.trim() : current.timezone;
  const nextQuietEnabled =
    payload.quietHoursEnabled !== undefined
      ? Boolean(payload.quietHoursEnabled)
      : current.quietHoursEnabled;
  const nextQuietStart =
    payload.quietHoursStart !== undefined
      ? payload.quietHoursStart.trim()
      : current.quietHoursStart;
  const nextQuietEnd =
    payload.quietHoursEnd !== undefined ? payload.quietHoursEnd.trim() : current.quietHoursEnd;
  const nextDigest =
    payload.digestFrequency !== undefined ? payload.digestFrequency : current.digestFrequency;
  const nextDailyReminderEnabled =
    payload.dailyReminderEnabled !== undefined
      ? Boolean(payload.dailyReminderEnabled)
      : current.dailyReminderEnabled;
  const nextDailyReminderTime =
    payload.dailyReminderTime !== undefined
      ? payload.dailyReminderTime.trim()
      : current.dailyReminderTime;
  const nextDailyReminderDays =
    payload.dailyReminderDays !== undefined
      ? normalizeDailyReminderDays(payload.dailyReminderDays, DEFAULT_DAILY_REMINDER_DAYS)
      : normalizeDailyReminderDays(current.dailyReminderDays, DEFAULT_DAILY_REMINDER_DAYS);
  const nextSundayPlanningEnabled =
    payload.sundayPlanningReminderEnabled !== undefined
      ? Boolean(payload.sundayPlanningReminderEnabled)
      : current.sundayPlanningReminderEnabled;
  const nextSundayPlanningTime =
    payload.sundayPlanningReminderTime !== undefined
      ? payload.sundayPlanningReminderTime.trim()
      : current.sundayPlanningReminderTime;
  const nextWeeklyDay =
    payload.weeklyReviewDay !== undefined ? Number(payload.weeklyReviewDay) : current.weeklyReviewDay;
  const nextWeeklyTime =
    payload.weeklyReviewTime !== undefined
      ? payload.weeklyReviewTime.trim()
      : current.weeklyReviewTime;
  const nextMaxDailyPush =
    payload.maxDailyPushCount !== undefined
      ? Math.max(1, Math.min(100, Number(payload.maxDailyPushCount) || 12))
      : current.maxDailyPushCount;

  const nextCalendarEnabled =
    payload.calendarAlertsEnabled !== undefined
      ? Boolean(payload.calendarAlertsEnabled)
      : current.calendarAlertsEnabled;
  const nextCalendarLead =
    payload.calendarLeadTimeMinutes !== undefined
      ? Math.max(1, Math.min(120, Number(payload.calendarLeadTimeMinutes) || 15))
      : current.calendarLeadTimeMinutes;

  const nextMarketingEnabled =
    payload.marketingUpdatesEnabled !== undefined
      ? Boolean(payload.marketingUpdatesEnabled)
      : current.marketingUpdatesEnabled;

  let nextMarketingOptedInAt = current.marketingOptedInAt;
  if (nextMarketingEnabled && !current.marketingUpdatesEnabled) {
    nextMarketingOptedInAt = new Date();
  } else if (!nextMarketingEnabled) {
    nextMarketingOptedInAt = null;
  }

  const nextPushPromptDismissedAt =
    payload.pushPromptDismissedAt !== undefined
      ? payload.pushPromptDismissedAt
        ? new Date(payload.pushPromptDismissedAt)
        : null
      : current.pushPromptDismissedAt;

  // Merge category preferences safely
  const incomingCategories =
    payload.categoryPreferences && typeof payload.categoryPreferences === 'object'
      ? payload.categoryPreferences
      : {};
  const mergedCategories = {};
  for (const key of Object.keys(CATEGORY_METADATA)) {
    const base = current.categoryPreferences[key] || CATEGORY_METADATA[key].defaults;
    const patch =
      incomingCategories[key] && typeof incomingCategories[key] === 'object'
        ? incomingCategories[key]
        : {};
    mergedCategories[key] = {
      inApp: patch.inApp !== undefined ? Boolean(patch.inApp) : Boolean(base.inApp),
      push: patch.push !== undefined ? Boolean(patch.push) : Boolean(base.push),
      email: patch.email !== undefined ? Boolean(patch.email) : Boolean(base.email),
    };
  }

  // Keep economic calendar category aligned when calendarAlertsEnabled is explicitly toggled
  if (
    payload.calendarAlertsEnabled !== undefined &&
    incomingCategories[NOTIFICATION_CATEGORIES.ECONOMIC_CALENDAR] === undefined
  ) {
    mergedCategories[NOTIFICATION_CATEGORIES.ECONOMIC_CALENDAR] = {
      inApp: nextCalendarEnabled,
      push: nextCalendarEnabled,
      email: mergedCategories[NOTIFICATION_CATEGORIES.ECONOMIC_CALENDAR].email,
    };
  }

  // Strictly enforce marketing opt-in invariant
  const finalCategories = normalizeCategoryPreferences(
    mergedCategories,
    current.categoryPreferences,
    nextMarketingEnabled
  );

  // If user newly enabled marketingUpdatesEnabled without overriding channel flags, enable channels by default on opt-in
  if (
    nextMarketingEnabled &&
    !current.marketingUpdatesEnabled &&
    incomingCategories[NOTIFICATION_CATEGORIES.MARKETING_UPDATES] === undefined
  ) {
    finalCategories[NOTIFICATION_CATEGORIES.MARKETING_UPDATES] = {
      inApp: true,
      push: true,
      email: true,
    };
  }

  const anyInAppEnabled = Object.entries(finalCategories).some(([cat, ch]) => {
    if (cat === NOTIFICATION_CATEGORIES.MARKETING_UPDATES && !nextMarketingEnabled) return false;
    return Boolean(ch.inApp);
  });
  const anyEmailEnabled = Object.entries(finalCategories).some(([cat, ch]) => {
    if (cat === NOTIFICATION_CATEGORIES.MARKETING_UPDATES && !nextMarketingEnabled) return false;
    return Boolean(ch.email);
  });

  const legacySync = {
    inAppNotifications: anyInAppEnabled,
    emailNotifications: anyEmailEnabled,
    dailyJournalingReminders: Boolean(
      nextDailyReminderEnabled &&
        (finalCategories.review_reminders?.inApp || finalCategories.review_reminders?.push)
    ),
    weeklyReviewReminders: Boolean(
      finalCategories.review_reminders?.email || finalCategories.review_reminders?.push
    ),
    riskLimitWarnings: Boolean(
      finalCategories.prop_firm_risk?.inApp || finalCategories.prop_firm_risk?.push
    ),
    propFirmDrawdownWarnings: Boolean(
      finalCategories.prop_firm_risk?.inApp || finalCategories.prop_firm_risk?.push
    ),
    productUpdates: Boolean(
      nextMarketingEnabled &&
        (finalCategories.marketing_updates?.inApp || finalCategories.marketing_updates?.email)
    ),
    loginAlerts: Boolean(
      finalCategories.security_billing_support?.inApp ||
        finalCategories.security_billing_support?.push
    ),
    renewalReminders: Boolean(
      finalCategories.security_billing_support?.email ||
        finalCategories.security_billing_support?.inApp
    ),
    mentorFeedbackNotifications: Boolean(
      finalCategories.cohort_feedback?.inApp || finalCategories.cohort_feedback?.push
    ),
  };

  const updated = await prisma.$transaction(async (tx) => {
    const pref = await tx.notificationPreference.update({
      where: { userId },
      data: {
        schemaVersion: SCHEMA_VERSION,
        timezone: nextTimezone,
        quietHoursEnabled: nextQuietEnabled,
        quietHoursStart: nextQuietStart,
        quietHoursEnd: nextQuietEnd,
        digestFrequency: nextDigest,
        dailyReminderEnabled: nextDailyReminderEnabled,
        dailyReminderTime: nextDailyReminderTime,
        dailyReminderDays: nextDailyReminderDays,
        sundayPlanningReminderEnabled: nextSundayPlanningEnabled,
        sundayPlanningReminderTime: nextSundayPlanningTime,
        weeklyReviewDay: nextWeeklyDay,
        weeklyReviewTime: nextWeeklyTime,
        maxDailyPushCount: nextMaxDailyPush,
        categoryPreferences: finalCategories,
        calendarAlertsEnabled: nextCalendarEnabled,
        calendarLeadTimeMinutes: nextCalendarLead,
        marketingUpdatesEnabled: nextMarketingEnabled,
        marketingOptedInAt: nextMarketingOptedInAt,
        pushPromptDismissedAt: nextPushPromptDismissedAt,
      },
    });

    await tx.user.update({
      where: { id: userId },
      data: { timezone: nextTimezone },
    });

    await tx.userSettings.upsert({
      where: { userId },
      create: {
        userId,
        ...legacySync,
      },
      update: legacySync,
    });

    // Keep EconomicNewsAlertPreference aligned when calendar prefs exist or fields explicitly changed
    const existingEcon = await tx.economicNewsAlertPreference.findUnique({ where: { userId } });
    if (existingEcon || payload.calendarAlertsEnabled !== undefined || payload.calendarLeadTimeMinutes !== undefined) {
      await tx.economicNewsAlertPreference.upsert({
        where: { userId },
        create: {
          userId,
          isEnabled: nextCalendarEnabled,
          leadTimesMinutes: [nextCalendarLead],
        },
        update: {
          ...(payload.calendarAlertsEnabled !== undefined ? { isEnabled: nextCalendarEnabled } : {}),
          ...(payload.calendarLeadTimeMinutes !== undefined
            ? {
                leadTimesMinutes: Array.from(
                  new Set([
                    nextCalendarLead,
                    ...(Array.isArray(existingEcon?.leadTimesMinutes)
                      ? existingEcon.leadTimesMinutes
                      : []),
                  ])
                ).slice(0, 5),
              }
            : {}),
        },
      });
    }

    return pref;
  });

  return formatPreferenceDto(updated, { id: userId, timezone: nextTimezone }, null, null);
};

/**
 * Resolves whether each channel (IN_APP, PUSH, EMAIL) should deliver for a user + notification category.
 */
const resolveEffectiveChannelPolicy = async ({
  userId,
  category = NOTIFICATION_CATEGORIES.SECURITY_BILLING_SUPPORT,
  requestedChannels = ['IN_APP'],
  isCriticalSecurity = false,
  isMandatoryServiceAlert = false,
  bypassQuietHours = false,
  now = new Date(),
}) => {
  const pref = await getOrCreateNotificationPreference(userId);
  const categoryKey = Object.values(NOTIFICATION_CATEGORIES).includes(category)
    ? category
    : NOTIFICATION_CATEGORIES.SECURITY_BILLING_SUPPORT;
  const catConfig = pref.categoryPreferences[categoryKey] || {
    inApp: true,
    push: false,
    email: false,
  };

  const featureOn = isNotificationCategoryFeatureEnabled(categoryKey);
  const quiet = isWithinQuietHours(now, pref);
  const reqSet = new Set(
    (Array.isArray(requestedChannels) ? requestedChannels : ['IN_APP']).map((c) =>
      String(c).toUpperCase()
    )
  );

  const reasons = {
    inApp: null,
    push: null,
    email: null,
  };

  let allowInApp = reqSet.has('IN_APP');
  let allowPush = reqSet.has('PUSH');
  let allowEmail = reqSet.has('EMAIL');

  if (!featureOn && !isCriticalSecurity && !isMandatoryServiceAlert) {
    return {
      allowInApp: false,
      allowPush: false,
      allowEmail: false,
      reasons: {
        inApp: 'CATEGORY_FEATURE_DISABLED',
        push: 'CATEGORY_FEATURE_DISABLED',
        email: 'CATEGORY_FEATURE_DISABLED',
      },
      quiet,
      preference: pref,
    };
  }

  // Strict opt-in check for marketing updates
  if (categoryKey === NOTIFICATION_CATEGORIES.MARKETING_UPDATES && !pref.marketingUpdatesEnabled) {
    return {
      allowInApp: false,
      allowPush: false,
      allowEmail: false,
      reasons: {
        inApp: 'MARKETING_OPT_IN_REQUIRED',
        push: 'MARKETING_OPT_IN_REQUIRED',
        email: 'MARKETING_OPT_IN_REQUIRED',
      },
      quiet,
      preference: pref,
    };
  }

  // Category-level controls
  if (allowInApp && !catConfig.inApp && !isCriticalSecurity && !isMandatoryServiceAlert) {
    allowInApp = false;
    reasons.inApp = 'USER_CATEGORY_INAPP_DISABLED';
  }

  if (allowPush) {
    if (!isNotificationPushEnabled()) {
      allowPush = false;
      reasons.push = 'GLOBAL_PUSH_FEATURE_DISABLED';
    } else if (!catConfig.push && !isMandatoryServiceAlert) {
      allowPush = false;
      reasons.push = 'USER_CATEGORY_PUSH_DISABLED';
    } else if (
      quiet.inQuietHours &&
      !bypassQuietHours &&
      !isCriticalSecurity &&
      !isMandatoryServiceAlert
    ) {
      allowPush = false;
      reasons.push = 'QUIET_HOURS_ACTIVE';
    }
  }

  if (allowEmail) {
    if (!catConfig.email && !isCriticalSecurity && !isMandatoryServiceAlert) {
      allowEmail = false;
      reasons.email = 'USER_CATEGORY_EMAIL_DISABLED';
    }
  }

  // Calendar master flag check
  if (categoryKey === NOTIFICATION_CATEGORIES.ECONOMIC_CALENDAR && !pref.calendarAlertsEnabled) {
    allowInApp = false;
    allowPush = false;
    allowEmail = false;
    reasons.inApp = 'CALENDAR_ALERTS_DISABLED';
    reasons.push = 'CALENDAR_ALERTS_DISABLED';
    reasons.email = 'CALENDAR_ALERTS_DISABLED';
  }

  return {
    allowInApp,
    allowPush,
    allowEmail,
    reasons,
    quiet,
    preference: pref,
  };
};

module.exports = {
  SCHEMA_VERSION,
  NOTIFICATION_CATEGORIES,
  CATEGORY_METADATA,
  DEFAULT_DAILY_REMINDER_DAYS,
  normalizeDailyReminderDays,
  isValidTimeZone,
  normalizeTimeZone,
  isValidHHMM,
  parseHHMMToMinutes,
  getUserLocalClock,
  isMinuteWithinQuietHours,
  isWithinQuietHours,
  getOrCreateNotificationPreference,
  updateNotificationPreference,
  resolveEffectiveChannelPolicy,
};
