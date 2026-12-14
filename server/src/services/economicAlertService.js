const crypto = require('crypto');
const prisma = require('../config/prisma');
const calendarService = require('./calendarService');
const { sendPushToUser } = require('./pushNotificationService');
const {
  cleanPairString,
  cleanCurrencyString,
  matchEventToUserPreferences,
  generateDeterministicEventId,
  buildAlertNotificationContent,
  buildDeduplicationKey,
  SUPPORTED_FOREX_PAIRS,
  SUPPORTED_CURRENCIES,
  TARGETING_MODES,
  normalizeImpact,
} = require('./currencyMatchingService');

const ALLOWED_CATEGORY_IDS = calendarService.EVENT_CATEGORIES.map((c) => c.id);
const ALLOWED_CALENDAR_IMPACTS = ['High', 'Medium', 'Low', 'Holiday'];
const ALLOWED_DEFAULT_VIEWS = ['today', 'tomorrow', 'this_week', 'upcoming'];

const DEFAULT_CALENDAR_PREFERENCES = {
  useDeviceTimezone: true,
  timezone: 'UTC',
  timeFormat: '12h',
  defaultView: 'this_week',
  showCompleted: true,
  density: 'comfortable',
  currencies: [],
  impacts: [],
  categories: [],
  watchedPairsOnly: false,
  includeCorrelatedCurrencies: false,
  watchedPairs: [],
  preNewsBufferMinutes: 5,
  postNewsBufferMinutes: 5,
};

function clampBufferMinutes(val, fallback = 5) {
  const num = Number.parseInt(val, 10);
  if (Number.isNaN(num) || num < 1 || num > 60) return fallback;
  return num;
}

function normalizeCalendarImpactLabel(val) {
  if (!val || typeof val !== 'string') return null;
  const lower = val.trim().toLowerCase();
  if (lower === 'high') return 'High';
  if (lower === 'medium') return 'Medium';
  if (lower === 'low') return 'Low';
  if (lower === 'holiday' || lower === 'holidays') return 'Holiday';
  return null;
}

/**
 * Validates and sanitizes calendar preferences with safe fallbacks for invalid/unsupported inputs.
 */
function validateAndSanitizeCalendarPreferences(input = {}, fallback = DEFAULT_CALENDAR_PREFERENCES) {
  const src = input && typeof input === 'object' ? input : {};
  const fb = fallback && typeof fallback === 'object' ? fallback : DEFAULT_CALENDAR_PREFERENCES;

  const useDeviceTimezone =
    typeof src.useDeviceTimezone === 'boolean' ? src.useDeviceTimezone : Boolean(fb.useDeviceTimezone);

  let timezone = typeof src.timezone === 'string' ? src.timezone.trim() : fb.timezone;
  if (!calendarService.isValidTimeZone(timezone)) {
    timezone = calendarService.isValidTimeZone(fb.timezone) ? fb.timezone : 'UTC';
  }

  const timeFormat = src.timeFormat === '24h' || src.timeFormat === '12h' ? src.timeFormat : fb.timeFormat;
  const defaultView = ALLOWED_DEFAULT_VIEWS.includes(src.defaultView) ? src.defaultView : fb.defaultView;
  const showCompleted = typeof src.showCompleted === 'boolean' ? src.showCompleted : Boolean(fb.showCompleted);
  const density = src.density === 'compact' || src.density === 'comfortable' ? src.density : fb.density;

  const currencies = Array.isArray(src.currencies)
    ? [...new Set(src.currencies.map(cleanCurrencyString).filter((c) => SUPPORTED_CURRENCIES.includes(c)))]
    : [...(fb.currencies || [])];

  const impacts = Array.isArray(src.impacts)
    ? [...new Set(src.impacts.map(normalizeCalendarImpactLabel).filter((i) => ALLOWED_CALENDAR_IMPACTS.includes(i)))]
    : [...(fb.impacts || [])];

  const categories = Array.isArray(src.categories)
    ? [...new Set(src.categories.map((c) => String(c || '').trim().toUpperCase()).filter((c) => ALLOWED_CATEGORY_IDS.includes(c)))]
    : [...(fb.categories || [])];

  const watchedPairsOnly =
    typeof src.watchedPairsOnly === 'boolean' ? src.watchedPairsOnly : Boolean(fb.watchedPairsOnly);
  const includeCorrelatedCurrencies =
    typeof src.includeCorrelatedCurrencies === 'boolean'
      ? src.includeCorrelatedCurrencies
      : Boolean(fb.includeCorrelatedCurrencies);

  const watchedPairs = Array.isArray(src.watchedPairs)
    ? [...new Set(src.watchedPairs.map(cleanPairString).filter(Boolean))]
    : [...(fb.watchedPairs || [])];

  const preNewsBufferMinutes = clampBufferMinutes(src.preNewsBufferMinutes, fb.preNewsBufferMinutes);
  const postNewsBufferMinutes = clampBufferMinutes(src.postNewsBufferMinutes, fb.postNewsBufferMinutes);

  return {
    useDeviceTimezone,
    timezone,
    timeFormat,
    defaultView,
    showCompleted,
    density,
    currencies,
    impacts,
    categories,
    watchedPairsOnly,
    includeCorrelatedCurrencies,
    watchedPairs,
    preNewsBufferMinutes,
    postNewsBufferMinutes,
  };
}

const DEFAULT_PREFERENCE = {
  isEnabled: true,
  targetingMode: TARGETING_MODES.CURRENCIES_AND_PAIRS,
  currencies: ['USD', 'EUR', 'GBP'],
  pairs: ['EURUSD', 'GBPUSD', 'USDJPY', 'XAUUSD'],
  impactLevels: ['HIGH'],
  leadTimesMinutes: [30],
};

/**
 * Retrieves or initializes alert preferences for a user
 */
async function getUserAlertPreferences(userId) {
  if (!userId) throw new Error('User ID is required');

  let preference = await prisma.economicNewsAlertPreference.findUnique({
    where: { userId },
  });

  if (!preference) {
    preference = await prisma.economicNewsAlertPreference.create({
      data: {
        userId,
        ...DEFAULT_PREFERENCE,
      },
    });
  }

  return preference;
}

/**
 * Toggles global alert switch without wiping out any saved configurations
 */
async function toggleGlobalAlerts(userId, isEnabled) {
  if (!userId) throw new Error('User ID is required');
  if (typeof isEnabled !== 'boolean') throw new Error('isEnabled boolean is required');

  return await prisma.economicNewsAlertPreference.upsert({
    where: { userId },
    update: { isEnabled },
    create: {
      userId,
      ...DEFAULT_PREFERENCE,
      isEnabled,
    },
  });
}

/**
 * Updates a user's alert preferences with input validation (V1.1: Supports Targeting Mode & Currencies)
 */
async function updateUserAlertPreferences(userId, updates = {}) {
  if (!userId) throw new Error('User ID is required');

  const dataToUpdate = {};

  if (typeof updates.isEnabled === 'boolean') {
    dataToUpdate.isEnabled = updates.isEnabled;
  }

  if (updates.targetingMode && Object.values(TARGETING_MODES).includes(updates.targetingMode)) {
    dataToUpdate.targetingMode = updates.targetingMode;
  }

  if (Array.isArray(updates.currencies)) {
    dataToUpdate.currencies = updates.currencies
      .map(c => cleanCurrencyString(c))
      .filter(Boolean);
  }

  if (Array.isArray(updates.pairs)) {
    dataToUpdate.pairs = updates.pairs
      .map(p => cleanPairString(p))
      .filter(Boolean);
  }

  if (Array.isArray(updates.impactLevels)) {
    dataToUpdate.impactLevels = updates.impactLevels
      .map(i => normalizeImpact(i))
      .filter(Boolean);
  }

  if (Array.isArray(updates.leadTimesMinutes)) {
    const validTimes = updates.leadTimesMinutes
      .map(m => Number.parseInt(m, 10))
      .filter(m => !Number.isNaN(m) && m > 0 && m <= 1440); // 1 min to 24h
    dataToUpdate.leadTimesMinutes = validTimes.length > 0 ? validTimes : [30];
  }

  if (Array.isArray(updates.categories)) {
    dataToUpdate.categories = [...new Set(
      updates.categories
        .map((c) => String(c || '').trim().toUpperCase())
        .filter((c) => ALLOWED_CATEGORY_IDS.includes(c))
    )];
  }

  return await prisma.economicNewsAlertPreference.upsert({
    where: { userId },
    update: dataToUpdate,
    create: {
      userId,
      ...DEFAULT_PREFERENCE,
      ...dataToUpdate,
    },
  });
}

/**
 * Formats a release date according to the user's timezone
 */
function formatReleaseTime(date, timezone) {
  try {
    const d = new Date(date);
    return new Intl.DateTimeFormat('en-US', {
      timeZone: timezone || 'UTC',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
      timeZoneName: 'short',
    }).format(d);
  } catch (err) {
    return new Date(date).toTimeString().slice(0, 5) + ' UTC';
  }
}

/**
 * Formats lead time in a human-friendly string
 */
function formatLeadTimeString(leadMinutes) {
  if (leadMinutes === 1440) return '24 hours';
  if (leadMinutes > 1440) return `${Math.round(leadMinutes / 1440)} day(s)`;
  if (leadMinutes >= 60) return `${Math.round(leadMinutes / 60)} hour(s)`;
  return `${leadMinutes} minutes`;
}

const recordAlertLogs = async ({ userId, rows, notificationId, pushResult }) => {
  if (!Array.isArray(rows) || rows.length === 0) return;

  await prisma.economicNewsAlertLog.createMany({
    data: rows.map((r) => ({
      userId,
      eventId: r.eventId,
      leadMinutes: r.leadMinutes,
      channel: 'IN_APP',
      pair: r.pairLabel,
      matchedCurrencies: r.matchedCurrencies,
      matchedPairs: r.matchedPairs,
      impact: r.impact,
      eventTitle: r.eventTitle,
      eventCountry: r.eventCountry,
      eventDate: r.eventDate,
      notificationId,
      status: 'DELIVERED',
    })),
    skipDuplicates: true,
  });

  if (pushResult && pushResult.sent > 0) {
    await prisma.economicNewsAlertLog
      .createMany({
        data: rows.map((r) => ({
          userId,
          eventId: r.eventId,
          leadMinutes: r.leadMinutes,
          channel: 'PUSH',
          pair: r.pairLabel,
          matchedCurrencies: r.matchedCurrencies,
          matchedPairs: r.matchedPairs,
          impact: r.impact,
          eventTitle: r.eventTitle,
          eventCountry: r.eventCountry,
          eventDate: r.eventDate,
          notificationId,
          status: pushResult.dryRun ? 'DRY_RUN' : 'DELIVERED',
        })),
        skipDuplicates: true,
      })
      .catch(() => {});
  }
};

/**
 * Dispatches an alert across enabled channels idempotently (V1.1: Context-aware content & set-based deduplication)
 */
async function dispatchAlertToUser({ user, preference, event, matchResult, leadMinutes }) {
  // Enforce server-side global switch
  if (!preference || preference.isEnabled === false) {
    return [];
  }

  const eventId = generateDeterministicEventId(event);
  const eventDate = new Date(event.date);
  const releaseTimeStr = formatReleaseTime(eventDate, user.timezone);
  const timeRemainingStr = formatLeadTimeString(leadMinutes);

  const { title, message: baseMessage } = buildAlertNotificationContent({
    event,
    matchResult,
    releaseTimeStr,
    timeRemainingStr,
  });
  const message = `${baseMessage} Feed timing reflects upstream calendar provider updates.`;

  const matchedCurrencies = matchResult.matchedCurrencies || [];
  const matchedPairs = matchResult.matchedPairs || [];
  const pairLabel = matchedPairs.length > 0 ? matchedPairs.join(', ') : matchResult.eventCurrency;

  const results = [];

  try {
    const existingLog = await prisma.economicNewsAlertLog.findUnique({
      where: {
        user_event_lead_channel: {
          userId: user.id,
          eventId,
          leadMinutes,
          channel: 'IN_APP',
        },
      },
    });

    if (!existingLog) {
      const { dispatchToUser } = require('./notificationOrchestratorService');
      const { NOTIFICATION_CATEGORIES } = require('./notificationPreferenceService');

      const dispatchRes = await dispatchToUser({
        userId: user.id,
        type: 'ECONOMIC_NEWS',
        preferenceCategory: NOTIFICATION_CATEGORIES.ECONOMIC_CALENDAR,
        category: 'ECONOMIC_ALERT',
        title,
        message,
        pushTitle: `Upcoming ${matchResult.eventCurrency} Calendar Event`,
        pushPreview: `${event.title} is scheduled in ${timeRemainingStr}. Open Calendar to review.`,
        actionUrl: '/calendar',
        channels: ['IN_APP', 'PUSH'],
        idempotencyKey: `econ_alert_${user.id}_${eventId}_${leadMinutes}`,
        metadata: {
          eventId,
          leadMinutes,
          country: matchResult.eventCurrency,
          impact: matchResult.eventImpact,
          matchedPairs,
        },
      });

      if (dispatchRes?.skipped) {
        results.push({ channel: 'IN_APP', skipped: true, reason: dispatchRes.reason });
        return results;
      }

      const notifId = dispatchRes?.notification?.id || null;
      await recordAlertLogs({
        userId: user.id,
        notificationId: notifId,
        pushResult: dispatchRes?.pushResult,
        rows: [
          {
            eventId,
            leadMinutes,
            pairLabel,
            matchedCurrencies,
            matchedPairs,
            impact: matchResult.eventImpact,
            eventTitle: event.title,
            eventCountry: matchResult.eventCurrency,
            eventDate,
          },
        ],
      });

      results.push({ channel: 'IN_APP', success: true, notificationId: notifId });
      if (dispatchRes?.pushResult && dispatchRes.pushResult.sent > 0) {
        results.push({ channel: 'PUSH', success: true, sent: dispatchRes.pushResult.sent });
      }
    } else {
      results.push({ channel: 'IN_APP', skipped: true, reason: 'ALREADY_DELIVERED' });
    }
  } catch (err) {
    if (err.code === 'P2002') {
      results.push({ channel: 'IN_APP', skipped: true, reason: 'ALREADY_DELIVERED' });
    } else {
      console.error(`[EconomicAlerts] Failed alert dispatch to user ${user.id}:`, err);
      results.push({ channel: 'IN_APP', success: false, error: err.message });
    }
  }

  return results;
}

/**
 * Dispatches 1 grouped calendar notification when multiple matching events share the same release slot & lead time,
 * preventing simultaneous push bursts on CPI / NFP / FOMC dates while still logging every event idempotently.
 */
async function dispatchAlertBatchToUser({ user, preference, items = [], leadMinutes }) {
  if (!preference || preference.isEnabled === false || !Array.isArray(items) || items.length === 0) {
    return [];
  }

  const dedupedByEventId = new Map();
  for (const item of items) {
    if (!item?.event || !item?.matchResult) continue;
    const eventId = item.eventId || generateDeterministicEventId(item.event);
    if (!dedupedByEventId.has(eventId)) {
      dedupedByEventId.set(eventId, { eventId, event: item.event, matchResult: item.matchResult });
    }
  }

  const candidates = Array.from(dedupedByEventId.values()).sort((a, b) =>
    a.eventId.localeCompare(b.eventId)
  );
  if (candidates.length === 0) return [];

  const existingLogs = await prisma.economicNewsAlertLog.findMany({
    where: {
      userId: user.id,
      leadMinutes,
      channel: 'IN_APP',
      eventId: { in: candidates.map((c) => c.eventId) },
    },
    select: { eventId: true },
  });
  const sentIds = new Set(existingLogs.map((l) => l.eventId));
  const unsent = candidates.filter((c) => !sentIds.has(c.eventId));

  if (unsent.length === 0) {
    return [{ channel: 'IN_APP', skipped: true, reason: 'ALREADY_DELIVERED' }];
  }

  if (unsent.length === 1) {
    return dispatchAlertToUser({
      user,
      preference,
      event: unsent[0].event,
      matchResult: unsent[0].matchResult,
      leadMinutes,
    });
  }

  const primary = unsent[0];
  const eventDate = new Date(primary.event.date);
  const releaseTimeStr = formatReleaseTime(eventDate, user.timezone);
  const timeRemainingStr = formatLeadTimeString(leadMinutes);
  const uniqueCurrencies = [...new Set(unsent.map((u) => u.matchResult.eventCurrency).filter(Boolean))];
  const uniquePairs = [...new Set(unsent.flatMap((u) => u.matchResult.matchedPairs || []))];

  const isSingleCurrency = uniqueCurrencies.length === 1;
  const currencyLabel = isSingleCurrency ? uniqueCurrencies[0] : 'economic';
  const count = unsent.length;
  const remaining = count - 1;

  const title = isSingleCurrency
    ? `Upcoming ${uniqueCurrencies[0]} Calendar (${count} Events)`
    : `Upcoming Calendar Releases (${count} Events)`;
  const pushTitle = title;
  const pushPreview = `${primary.event.title} and ${remaining} other ${currencyLabel} release${remaining === 1 ? '' : 's'} scheduled in ${timeRemainingStr}.`;

  const shownTitles = unsent
    .slice(0, 5)
    .map((u) => u.event.title)
    .join(', ');
  const moreSuffix = count > 5 ? `, and ${count - 5} more` : '';
  const message = `${shownTitles}${moreSuffix} scheduled for ${releaseTimeStr} (in ~${timeRemainingStr}). Feed timing reflects upstream calendar provider updates.`;

  const slotMinute = Math.floor(eventDate.getTime() / 60000);
  const shortHash = crypto
    .createHash('sha1')
    .update(unsent.map((u) => u.eventId).join('|'))
    .digest('hex')
    .slice(0, 10);

  const results = [];
  try {
    const { dispatchToUser } = require('./notificationOrchestratorService');
    const { NOTIFICATION_CATEGORIES } = require('./notificationPreferenceService');

    const dispatchRes = await dispatchToUser({
      userId: user.id,
      type: 'ECONOMIC_NEWS',
      preferenceCategory: NOTIFICATION_CATEGORIES.ECONOMIC_CALENDAR,
      category: 'ECONOMIC_ALERT',
      title,
      message,
      pushTitle,
      pushPreview,
      actionUrl: '/calendar',
      channels: ['IN_APP', 'PUSH'],
      idempotencyKey: `econ_batch_${user.id}_${slotMinute}_${leadMinutes}_${shortHash}`,
      metadata: {
        batchCount: count,
        eventIds: unsent.map((u) => u.eventId),
        leadMinutes,
        currencies: uniqueCurrencies,
        matchedPairs: uniquePairs,
      },
    });

    if (dispatchRes?.skipped) {
      results.push({ channel: 'IN_APP', skipped: true, reason: dispatchRes.reason });
      return results;
    }

    const notifId = dispatchRes?.notification?.id || null;
    await recordAlertLogs({
      userId: user.id,
      notificationId: notifId,
      pushResult: dispatchRes?.pushResult,
      rows: unsent.map((u) => {
        const mc = u.matchResult.matchedCurrencies || [];
        const mp = u.matchResult.matchedPairs || [];
        return {
          eventId: u.eventId,
          leadMinutes,
          pairLabel: mp.length > 0 ? mp.join(', ') : u.matchResult.eventCurrency,
          matchedCurrencies: mc,
          matchedPairs: mp,
          impact: u.matchResult.eventImpact,
          eventTitle: u.event.title,
          eventCountry: u.matchResult.eventCurrency,
          eventDate: new Date(u.event.date),
        };
      }),
    });

    results.push({ channel: 'IN_APP', success: true, notificationId: notifId, batchCount: count });
    if (dispatchRes?.pushResult && dispatchRes.pushResult.sent > 0) {
      results.push({ channel: 'PUSH', success: true, sent: dispatchRes.pushResult.sent, batchCount: count });
    }
  } catch (err) {
    if (err.code === 'P2002') {
      results.push({ channel: 'IN_APP', skipped: true, reason: 'ALREADY_DELIVERED' });
    } else {
      console.error(`[EconomicAlerts] Failed batched alert dispatch to user ${user.id}:`, err);
      results.push({ channel: 'IN_APP', success: false, error: err.message });
    }
  }

  return results;
}

/**
 * Core alert processing engine
 * Sweeps upcoming economic events and dispatches notifications for matching user preferences,
 * grouping simultaneous releases per (user, minute, leadTime) into one push summary.
 */
async function processEconomicAlerts(referenceTime = new Date(), options = {}) {
  const now = referenceTime.getTime();
  const targetUserIds = Array.isArray(options.userIds) && options.userIds.length > 0 ? options.userIds : null;

  // 1. Fetch all active user alert configurations (Server-side Global ON/OFF enforced)
  const activePreferences = await prisma.economicNewsAlertPreference.findMany({
    where: {
      isEnabled: true,
      ...(targetUserIds ? { userId: { in: targetUserIds } } : {}),
    },
    include: {
      user: {
        select: {
          id: true,
          email: true,
          name: true,
          timezone: true,
          isDisabled: true,
        },
      },
    },
  });

  if (activePreferences.length === 0) {
    return { evaluatedUsers: 0, dispatchedAlerts: 0 };
  }

  // 2. Fetch upcoming events (next 25 hours to cover 24h lead time)
  const events = Array.isArray(options.events) ? options.events : await calendarService.getEvents();
  if (!events || events.length === 0) {
    return { evaluatedUsers: activePreferences.length, dispatchedAlerts: 0 };
  }

  let totalDispatches = 0;

  // Filter events within future window: up to 25 hours
  const futureEvents = events.filter((e) => {
    if (!e.date) return false;
    const eventTime = new Date(e.date).getTime();
    return eventTime > now && eventTime <= now + 25 * 60 * 60 * 1000;
  });

  for (const pref of activePreferences) {
    const user = pref.user;
    if (!user || user.isDisabled) continue;

    const userLeadTimes = Array.isArray(pref.leadTimesMinutes) && pref.leadTimesMinutes.length > 0
      ? pref.leadTimesMinutes
      : [30];

    const buckets = new Map();
    for (const event of futureEvents) {
      const eventTime = new Date(event.date).getTime();
      const diffMinutes = Math.floor((eventTime - now) / 60000);
      if (diffMinutes <= 0) continue;

      const slotMinute = Math.floor(eventTime / 60000);
      for (const leadTime of userLeadTimes) {
        const isWithinWindow = diffMinutes <= leadTime && diffMinutes >= Math.max(0, leadTime - 4);
        if (!isWithinWindow) continue;

        const matchResult = matchEventToUserPreferences(event, pref);
        if (!matchResult.matched) continue;

        const bucketKey = `${slotMinute}_${leadTime}`;
        if (!buckets.has(bucketKey)) {
          buckets.set(bucketKey, { leadMinutes: leadTime, items: [] });
        }
        buckets.get(bucketKey).items.push({
          event,
          matchResult,
          eventId: generateDeterministicEventId(event),
        });
      }
    }

    for (const bucket of buckets.values()) {
      const dispatchResults = await dispatchAlertBatchToUser({
        user,
        preference: pref,
        items: bucket.items,
        leadMinutes: bucket.leadMinutes,
      });

      const successCount = dispatchResults.filter((r) => r.success).length;
      totalDispatches += successCount;
    }
  }

  return {
    evaluatedUsers: activePreferences.length,
    evaluatedEvents: futureEvents.length,
    dispatchedAlerts: totalDispatches,
  };
}

/**
 * Retrieves past economic news alert history for a user
 */
async function getUserAlertHistory(userId, { limit = 30, offset = 0 } = {}) {
  if (!userId) throw new Error('User ID is required');

  const [logs, total] = await Promise.all([
    prisma.economicNewsAlertLog.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: Math.min(Number(limit) || 30, 100),
      skip: Number(offset) || 0,
    }),
    prisma.economicNewsAlertLog.count({
      where: { userId },
    }),
  ]);

  return { logs, total };
}

/**
 * Retrieves unified Calendar Preferences + Alert Preferences + user's watched pairs
 */
async function getUserCalendarPreferences(userId) {
  if (!userId) throw new Error('User ID is required');

  const [alertPreference, userRecord, userSettings] = await Promise.all([
    getUserAlertPreferences(userId),
    prisma.user.findUnique({
      where: { id: userId },
      select: { mainTradingPairs: true, timezone: true },
    }),
    prisma.userSettings.findUnique({
      where: { userId },
      select: { mainPairs: true },
    }),
  ]);

  const settingsPairs = userSettings?.mainPairs
    ? String(userSettings.mainPairs).split(/[,;\s]+/).map(cleanPairString).filter(Boolean)
    : [];
  const profilePairs = Array.isArray(userRecord?.mainTradingPairs)
    ? userRecord.mainTradingPairs.map(cleanPairString).filter(Boolean)
    : [];
  const alertPairs = Array.isArray(alertPreference?.pairs)
    ? alertPreference.pairs.map(cleanPairString).filter(Boolean)
    : [];

  const userWatchedPairs = [...new Set([...profilePairs, ...settingsPairs, ...alertPairs])];
  const hasSavedCalendarPreferences = Boolean(alertPreference?.calendarPreferences);
  const rawCalPrefs = alertPreference?.calendarPreferences || {};

  // If user has a profile timezone saved and hasn't explicitly configured calendarPreferences yet, seed fallback
  const fallbackWithUserTz = {
    ...DEFAULT_CALENDAR_PREFERENCES,
    timezone:
      userRecord?.timezone && calendarService.isValidTimeZone(userRecord.timezone)
        ? userRecord.timezone
        : DEFAULT_CALENDAR_PREFERENCES.timezone,
  };

  const calendarPreferences = validateAndSanitizeCalendarPreferences(rawCalPrefs, fallbackWithUserTz);
  if (calendarPreferences.watchedPairs.length === 0 && userWatchedPairs.length > 0) {
    calendarPreferences.watchedPairs = userWatchedPairs;
  }

  return {
    calendarPreferences,
    alertPreferences: alertPreference,
    userWatchedPairs,
    hasSavedCalendarPreferences,
  };
}

/**
 * Updates unified Calendar Preferences (and optional Alert Preferences) in the user's account
 */
async function updateUserCalendarPreferences(userId, payload = {}) {
  if (!userId) throw new Error('User ID is required');

  const existing = await getUserCalendarPreferences(userId);
  const calInput = payload.calendarPreferences && typeof payload.calendarPreferences === 'object'
    ? payload.calendarPreferences
    : payload;

  const sanitizedCalendarPrefs = validateAndSanitizeCalendarPreferences(
    calInput,
    existing.calendarPreferences
  );

  // Sync alert preferences if provided in payload
  let updatedAlertPrefs = existing.alertPreferences;
  if (payload.alertPreferences && typeof payload.alertPreferences === 'object') {
    updatedAlertPrefs = await updateUserAlertPreferences(userId, payload.alertPreferences);
  }

  const saved = await prisma.economicNewsAlertPreference.update({
    where: { userId },
    data: {
      calendarPreferences: sanitizedCalendarPrefs,
    },
  });

  // Also persist user timezone preference if explicit IANA zone chosen
  if (!sanitizedCalendarPrefs.useDeviceTimezone && calendarService.isValidTimeZone(sanitizedCalendarPrefs.timezone)) {
    await prisma.user.update({
      where: { id: userId },
      data: { timezone: sanitizedCalendarPrefs.timezone },
    }).catch(() => {});
  }

  return {
    calendarPreferences: sanitizedCalendarPrefs,
    alertPreferences: updatedAlertPrefs || saved,
    userWatchedPairs: existing.userWatchedPairs,
    hasSavedCalendarPreferences: true,
  };
}

/**
 * Sends a real in-app (+ Web Push if subscribed) test economic alert to the user
 */
async function sendTestEconomicAlert(userId) {
  if (!userId) throw new Error('User ID is required');

  const [pref, user] = await Promise.all([
    getUserAlertPreferences(userId),
    prisma.user.findUnique({ where: { id: userId }, select: { id: true, name: true, timezone: true } }),
  ]);

  const currenciesStr = (pref.currencies || ['USD']).slice(0, 4).join(', ') || 'USD';
  const impactsStr = (pref.impactLevels || ['HIGH']).join(', ') || 'HIGH';
  const leadStr = (pref.leadTimesMinutes || [30]).map((m) => `${m}m`).join(', ') || '30m';

  const title = 'Test Economic News Alert — JAHZJOURNALS';
  const message = `Your news alert delivery is working. Monitoring ${currenciesStr} (${impactsStr} impact) with ${leadStr} lead time.`;

  const notification = await prisma.notification.create({
    data: {
      type: 'ECONOMIC_NEWS',
      category: 'ECONOMIC_ALERT',
      title,
      message,
      actionUrl: '/calendar',
      isGlobal: false,
      senderId: 'SYSTEM',
      targetUsers: [userId],
    },
  });

  await prisma.notificationRecipient.create({
    data: {
      notificationId: notification.id,
      userId,
      status: 'UNREAD',
    },
  });

  let pushResult = { count: 0, sent: 0 };
  try {
    pushResult = await sendPushToUser(userId, {
      title,
      body: message,
      url: '/calendar',
      tag: 'jahz-calendar-test-alert',
    });
  } catch (err) {
    console.warn('[EconomicAlerts] Push delivery skipped during test alert:', err.message);
  }

  return {
    notificationId: notification.id,
    deliveredInApp: true,
    pushResult,
    recipientName: user?.name || 'Trader',
  };
}

/**
 * Dispatches an actual-released or calendar revision/delay notice for matching users
 * who enabled release/revision alerts. Never claims guaranteed sub-second feed latency.
 */
async function dispatchEventActualReleasedAlert(event, usersOverride = null) {
  if (!event || !event.title || !event.country || !event.date) return { sent: 0 };
  const actualStr = event.actual ? String(event.actual).trim() : '';
  if (!actualStr) return { sent: 0 };

  const { dispatchToUser } = require('./notificationOrchestratorService');
  const { NOTIFICATION_CATEGORIES } = require('./notificationPreferenceService');
  const eventId = generateDeterministicEventId(event);
  const actualTag = Buffer.from(actualStr).toString('base64').replace(/[^A-Za-z0-9]/g, '').slice(0, 12);

  const prefs = usersOverride || await prisma.economicNewsAlertPreference.findMany({
    where: { isEnabled: true, notifyOnRelease: true },
    include: {
      user: { select: { id: true, timezone: true, isDisabled: true } },
    },
  });

  let sent = 0;
  for (const pref of prefs) {
    if (!pref.user || pref.user.isDisabled || pref.notifyOnRelease !== true) continue;
    const match = matchEventToUserPreferences(event, pref);
    if (!match.matched) continue;

    const forecastPart = event.forecast ? ` | Forecast: ${event.forecast}` : '';
    const res = await dispatchToUser({
      userId: pref.user.id,
      type: 'ECONOMIC_ACTUAL_RELEASED',
      preferenceCategory: NOTIFICATION_CATEGORIES.ECONOMIC_CALENDAR,
      category: 'ECONOMIC_ALERT',
      title: `Actual Released: ${event.country} — ${event.title}`,
      message: `Reported Actual: ${actualStr}${forecastPart}. Source timing depends on upstream calendar feed publication and is not real-time broker data.`,
      pushTitle: `Calendar Release: ${event.country}`,
      pushPreview: `Actual figure posted for ${event.title}. Open Calendar to view.`,
      actionUrl: '/calendar',
      channels: ['IN_APP', 'PUSH'],
      idempotencyKey: `econ_actual_${pref.user.id}_${eventId}_${actualTag}`,
      metadata: { eventId, country: event.country, impact: match.eventImpact },
    });
    if (!res?.skipped && !res?.deduplicated) sent++;
  }

  return { sent };
}

async function dispatchCalendarRevisionOrDelayNotice({
  event,
  statusType = 'REVISED',
  note = '',
  usersOverride = null,
}) {
  if (!event || !event.title || !event.country) return { sent: 0 };
  const { dispatchToUser } = require('./notificationOrchestratorService');
  const { NOTIFICATION_CATEGORIES } = require('./notificationPreferenceService');
  const eventId = generateDeterministicEventId(event);
  const tag = String(statusType || 'REVISED').toUpperCase();

  const prefs = usersOverride || await prisma.economicNewsAlertPreference.findMany({
    where: { isEnabled: true, notifyOnRevision: true },
    include: {
      user: { select: { id: true, timezone: true, isDisabled: true } },
    },
  });

  let sent = 0;
  for (const pref of prefs) {
    if (!pref.user || pref.user.isDisabled || pref.notifyOnRevision === false) continue;
    const match = matchEventToUserPreferences(event, pref);
    if (!match.matched) continue;

    const res = await dispatchToUser({
      userId: pref.user.id,
      type: 'ECONOMIC_CALENDAR_REVISION',
      preferenceCategory: NOTIFICATION_CATEGORIES.ECONOMIC_CALENDAR,
      category: 'INFO',
      title: `Calendar Notice (${tag}): ${event.title}`,
      message:
        note ||
        `Upstream calendar provider updated or delayed schedule/data for ${event.title} (${event.country}).`,
      pushTitle: `Calendar ${tag}: ${event.country}`,
      pushPreview: `Schedule or data update posted for ${event.title}.`,
      actionUrl: '/calendar',
      channels: ['IN_APP', 'PUSH'],
      idempotencyKey: `econ_rev_${pref.user.id}_${eventId}_${tag}`,
      metadata: { eventId, statusType: tag },
    });
    if (!res?.skipped && !res?.deduplicated) sent++;
  }

  return { sent };
}

async function processActualUpdateBatch(updatedEvents = [], usersOverride = null) {
  if (!Array.isArray(updatedEvents) || updatedEvents.length === 0) return { sent: 0 };

  const validEvents = updatedEvents.filter(
    (ev) => ev && ev.title && ev.country && ev.date && String(ev.actual || '').trim()
  );
  if (validEvents.length === 0) return { sent: 0 };

  const prefs =
    usersOverride ||
    (await prisma.economicNewsAlertPreference.findMany({
      where: { isEnabled: true, notifyOnRelease: true },
      include: {
        user: { select: { id: true, timezone: true, isDisabled: true } },
      },
    }));

  const { dispatchToUser } = require('./notificationOrchestratorService');
  const { NOTIFICATION_CATEGORIES } = require('./notificationPreferenceService');

  let total = 0;
  for (const pref of prefs) {
    if (!pref.user || pref.user.isDisabled || pref.notifyOnRelease !== true) continue;

    const matched = [];
    for (const ev of validEvents) {
      const m = matchEventToUserPreferences(ev, pref);
      if (m.matched) {
        const eventId = generateDeterministicEventId(ev);
        const actualStr = String(ev.actual).trim();
        const actualTag = Buffer.from(actualStr)
          .toString('base64')
          .replace(/[^A-Za-z0-9]/g, '')
          .slice(0, 12);
        matched.push({ ev, match: m, eventId, actualStr, actualTag });
      }
    }

    if (matched.length === 0) continue;

    if (matched.length === 1) {
      const r = await dispatchEventActualReleasedAlert(matched[0].ev, [pref]).catch(() => ({
        sent: 0,
      }));
      total += r.sent || 0;
      continue;
    }

    matched.sort((a, b) => a.eventId.localeCompare(b.eventId));
    const uniqueCurrencies = [...new Set(matched.map((x) => x.ev.country.trim().toUpperCase()))];
    const currencyLabel = uniqueCurrencies.length === 1 ? uniqueCurrencies[0] : 'Calendar';
    const primary = matched[0];
    const summaryLines = matched
      .slice(0, 5)
      .map((x) => `${x.ev.title}: ${x.actualStr}`)
      .join('; ');
    const moreSuffix = matched.length > 5 ? `; and ${matched.length - 5} more` : '';
    const shortHash = crypto
      .createHash('sha1')
      .update(matched.map((x) => `${x.eventId}:${x.actualTag}`).join('|'))
      .digest('hex')
      .slice(0, 10);

    const res = await dispatchToUser({
      userId: pref.user.id,
      type: 'ECONOMIC_ACTUAL_RELEASED',
      preferenceCategory: NOTIFICATION_CATEGORIES.ECONOMIC_CALENDAR,
      category: 'ECONOMIC_ALERT',
      title: `Calendar Releases (${matched.length} Events): ${currencyLabel}`,
      message: `${summaryLines}${moreSuffix}. Source timing depends on upstream calendar feed publication and is not real-time broker data.`,
      pushTitle: `Calendar Releases: ${currencyLabel}`,
      pushPreview: `${primary.ev.title} and ${matched.length - 1} other actual figures posted. Open Calendar to view.`,
      actionUrl: '/calendar',
      channels: ['IN_APP', 'PUSH'],
      idempotencyKey: `econ_actual_batch_${pref.user.id}_${shortHash}`,
      metadata: {
        batchCount: matched.length,
        eventIds: matched.map((x) => x.eventId),
        currencies: uniqueCurrencies,
      },
    }).catch(() => null);

    if (res && !res.skipped && !res.deduplicated) {
      total++;
    }
  }

  return { sent: total };
}

module.exports = {
  DEFAULT_PREFERENCE,
  DEFAULT_CALENDAR_PREFERENCES,
  validateAndSanitizeCalendarPreferences,
  getUserAlertPreferences,
  updateUserAlertPreferences,
  toggleGlobalAlerts,
  dispatchAlertToUser,
  dispatchAlertBatchToUser,
  processEconomicAlerts,
  getUserAlertHistory,
  getUserCalendarPreferences,
  updateUserCalendarPreferences,
  sendTestEconomicAlert,
  dispatchEventActualReleasedAlert,
  dispatchCalendarRevisionOrDelayNotice,
  processActualUpdateBatch,
  formatReleaseTime,
  formatLeadTimeString,
};
