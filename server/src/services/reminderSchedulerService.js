const cron = require('node-cron');
const prisma = require('../config/prisma');
const { dispatchBroadcast } = require('./notificationOrchestratorService');
const { NOTIFICATION_CATEGORIES } = require('./notificationPreferenceService');
const { dispatchUnreadBlogPostReminders } = require('./blogNotificationService');
const { dispatchScheduledReviewReminders } = require('./reviewReminderNotificationService');

let scheduledTask = null;

/**
 * Triggers daily journal & review reminders.
 * Automated cron runs check per-user local schedule + skip users who already logged trades/reviews today.
 */
async function triggerDailyRemindersNow(customTitleOrOptions = null, customMessage = null) {
  try {
    if (customTitleOrOptions && typeof customTitleOrOptions === 'object') {
      return await dispatchScheduledReviewReminders({
        force: Boolean(customTitleOrOptions.force),
        now: customTitleOrOptions.now instanceof Date ? customTitleOrOptions.now : new Date(),
        userIds: Array.isArray(customTitleOrOptions.userIds) ? customTitleOrOptions.userIds : null,
        customTitle: customTitleOrOptions.customTitle || null,
        customMessage: customTitleOrOptions.customMessage || null,
      });
    }

    const customTitle = typeof customTitleOrOptions === 'string' ? customTitleOrOptions : null;
    if (customTitle || customMessage) {
      return await dispatchScheduledReviewReminders({
        force: true,
        customTitle: customTitle || null,
        customMessage: customMessage || null,
      });
    }

    return await dispatchScheduledReviewReminders({ force: false });
  } catch (err) {
    console.error('[Daily Reminder Scheduler] Error triggering daily reminders:', err);
    return {
      evaluated: 0,
      dailySent: 0,
      sundayPlanningSent: 0,
      weeklySent: 0,
      incompleteSent: 0,
      error: err.message,
    };
  }
}

/**
 * Runs every 15 minutes to dispatch timezone-aware trading-day, weekly-planning, weekly review,
 * and incomplete-trade reminders without double-sending or delaying quiet-hours catch-up.
 * Guarded as a singleton so duplicate init calls never register multiple cron workers.
 */
function initDailyReminderScheduler() {
  if (scheduledTask) {
    return scheduledTask;
  }

  console.log('Initializing Timezone-Aware Trading-Day Reminder Scheduler (Cron: */15 * * * *)...');

  scheduledTask = cron.schedule('*/15 * * * *', async () => {
    await triggerDailyRemindersNow({ force: false });
  });

  return scheduledTask;
}

function isDailyReminderSchedulerRunning() {
  return Boolean(scheduledTask);
}

function stopDailyReminderScheduler() {
  if (scheduledTask && typeof scheduledTask.stop === 'function') {
    scheduledTask.stop();
  }
  scheduledTask = null;
}

/**
 * Initializes the automated unread blog post reminder scheduler (strictly opt-in).
 * Runs daily at 14:00 UTC.
 */
function initBlogReminderScheduler() {
  console.log('Initializing Unread Blog Post Reminder Scheduler (Cron: 0 14 * * * - Daily at 02:00 PM UTC)...');

  cron.schedule('0 14 * * *', async () => {
    try {
      await dispatchUnreadBlogPostReminders();
    } catch (e) {
      console.error('[Blog Reminder Scheduler Error]:', e);
    }
  });
}

module.exports = {
  triggerDailyRemindersNow,
  initDailyReminderScheduler,
  isDailyReminderSchedulerRunning,
  stopDailyReminderScheduler,
  initBlogReminderScheduler,
  dispatchUnreadBlogPostReminders,
  prisma,
};
