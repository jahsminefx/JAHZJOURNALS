const cron = require('node-cron');
const { cleanupStalledAiRequests } = require('../controllers/aiController');
const { syncAllCloudAccounts } = require('../controllers/mtCloudSyncController');
const { startSubscriptionCron } = require('../services/subscriptionCron');
const { sendWeeklyExecutiveDigest } = require('../services/executiveDigestService');
const { triggerAlertSweepJob } = require('../jobs/queues/economicAlertQueue');
const { initDailyReminderScheduler } = require('../services/reminderSchedulerService');
const { dispatchScheduledSurveyInvites } = require('../services/feedbackSurveyService');
const calendarService = require('../services/calendarService');
const economicAlertService = require('../services/economicAlertService');

let actualUpdateUnsubscribe = null;
let surveySchedulerTask = null;

// Schedulers & Background Sweepers
const startSchedulers = () => {
  // Start automated promotion & subscription expiration sweeper
  startSubscriptionCron();

  // Initial sweep on server startup for orphan requests left in QUEUED/PROCESSING
  cleanupStalledAiRequests(null, 60000).catch((err) => {
    console.warn('[CRON] Initial stalled AI cleanup warning:', err?.message);
  });

  // Subscribe to calendar actual releases once cleanly
  if (typeof calendarService.subscribeToActualUpdates === 'function' && !actualUpdateUnsubscribe) {
    actualUpdateUnsubscribe = calendarService.subscribeToActualUpdates((payload) => {
      if (payload && Array.isArray(payload.updatedEvents) && payload.updatedEvents.length > 0) {
        economicAlertService
          .processActualUpdateBatch(payload.updatedEvents)
          .catch((e) => console.warn('[CalendarActualAlert] Batch error:', e?.message));
      }
    });
  }

  // Stalled AI Request Auto-Sweeper - Runs every minute
  cron.schedule('*/1 * * * *', async () => {
    try {
      const count = await cleanupStalledAiRequests(null, 60000);
      if (count > 0) {
        console.log(`[CRON] Swept and expired ${count} stalled AI generation request(s).`);
      }
    } catch (error) {
      console.error('[CRON] Error during stalled AI request cleanup:', error);
    }
  });

  // MetaTrader Cloud Auto-Sync - Runs every 5 minutes
  cron.schedule('*/5 * * * *', async () => {
    try {
      const result = await syncAllCloudAccounts();
      if (result.totalAccounts > 0 && (result.totalImported > 0 || result.totalEnriched > 0)) {
        console.log(
          `[CRON] MT Auto-Sync: ${result.totalImported} imported, ${result.totalEnriched} enriched across ${result.totalAccounts} accounts`
        );
      }
    } catch (error) {
      console.error('[CRON] Error during MT cloud auto-sync:', error);
    }
  });

  // Economic News Alert Sweeper - Runs every 2 minutes
  cron.schedule('*/2 * * * *', async () => {
    try {
      const summary = await triggerAlertSweepJob();
      if (summary && summary.dispatchedAlerts > 0) {
        console.log(
          `[CRON] Dispatched ${summary.dispatchedAlerts} economic news alert(s) across ${summary.evaluatedUsers} active user preferences.`
        );
      }
    } catch (error) {
      console.error('[CRON] Error during economic alerts sweep:', error);
    }
  });

  // Timezone-Aware Trading-Day Journal, Weekly Planning, Weekly Review & Incomplete Trade Reminders
  // Uses the singleton scheduler (every 15 minutes) so cron tasks are never double-registered.
  initDailyReminderScheduler();

  // Weekly Automated Executive Digest - Monday 08:00 AM UTC
  cron.schedule('0 8 * * 1', async () => {
    console.log('[CRON] Executing Weekly Automated Executive Digest Dispatcher');
    try {
      const result = await sendWeeklyExecutiveDigest();
      console.log(
        `[CRON] Weekly Executive Digest completed. Recipient: ${result.recipient}, Success: ${result.success}`
      );
    } catch (error) {
      console.error('[CRON] Error during weekly executive digest dispatch:', error);
    }
  });

  // Automated New-User (24-36h) & Inactive-User (5-7d zero trades) Feedback Survey Invites - Hourly at :15
  if (!surveySchedulerTask) {
    surveySchedulerTask = cron.schedule('15 * * * *', async () => {
      try {
        const result = await dispatchScheduledSurveyInvites();
        if (
          result.newUserNotified > 0 ||
          result.newUserEmailed > 0 ||
          result.inactiveUserNotified > 0 ||
          result.inactiveUserEmailed > 0
        ) {
          console.log('[CRON] Feedback Survey Invites:', result);
        }
      } catch (error) {
        console.error('[CRON] Error dispatching feedback survey invites:', error);
      }
    });
  }
};

module.exports = { startSchedulers };
