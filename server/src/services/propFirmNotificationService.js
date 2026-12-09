const { dispatchToUser } = require('./notificationOrchestratorService');
const {
  NOTIFICATION_CATEGORIES,
  getOrCreateNotificationPreference,
  getUserLocalClock,
} = require('./notificationPreferenceService');
const { getPropFirmComplianceReport, COMPLIANCE_STATUS } = require('./propFirmRuleEngine');

const TRACKING_DISCLAIMER =
  'JAHZJOURNALS tracking alert based on your recorded journal/sync data — not financial advice or a broker-authoritative determination.';

/**
 * Evaluates a prop-firm account compliance snapshot and emits warning/breach alerts
 * when recorded risk utilization crosses thresholds (>=75%) or breaches rules.
 */
const evaluateAndNotifyPropFirmRisk = async ({
  tradingAccountId,
  userId,
  referenceDate = new Date(),
}) => {
  if (!tradingAccountId || !userId) return { checked: false, dispatched: [] };

  const report = await getPropFirmComplianceReport(tradingAccountId, userId, referenceDate);
  if (!report) return { checked: false, dispatched: [] };

  const pref = await getOrCreateNotificationPreference(userId);
  const clock = getUserLocalClock(referenceDate, pref.timezone);
  const dateKey = clock.dateKey;
  const dispatched = [];

  const dailyLossEnabled =
    report.dailyLoss?.enabled !== false && Number(report.dailyLoss?.limitAmount || 0) > 0;
  const dailyPct = Number(report.dailyLoss?.utilizationPercent || 0);
  const dailyStatus = report.dailyLoss?.status;
  const maxDdEnabled = Number(report.overallDrawdown?.limitAmount || 0) > 0;
  const maxDdPct = Number(report.overallDrawdown?.utilizationPercent || 0);
  const maxDdStatus = report.overallDrawdown?.status;
  const profitTargetPct = Number(report.challengeProgress?.progressPercent || 0);
  const phaseNumber = report.challengeProgress?.phaseNumber || report.phase?.phaseNumber || 1;
  const actionUrl = `/prop-firm?accountId=${tradingAccountId}`;

  // 1. Daily loss threshold alerts
  if (dailyLossEnabled) {
    if (dailyPct >= 100 || dailyStatus === COMPLIANCE_STATUS.BREACH_DETECTED) {
      const r = await dispatchToUser({
        userId,
        type: 'PROP_FIRM_RULE_VIOLATION',
        preferenceCategory: NOTIFICATION_CATEGORIES.PROP_FIRM_RISK,
        category: 'ALERT',
        title: 'Daily Loss Limit Reached (Tracking Alert)',
        message: `Recorded data shows ${dailyPct.toFixed(0)}% of your configured daily loss allowance used on "${report.accountName}". ${TRACKING_DISCLAIMER}`,
        pushTitle: 'Prop-Firm Tracking Alert',
        pushPreview: 'Daily loss threshold alert on a tracked prop-firm account. Review in JAHZJOURNALS.',
        actionUrl,
        channels: ['IN_APP', 'PUSH'],
        idempotencyKey: `pf_daily_breach_${tradingAccountId}_${dateKey}`,
        cooldownMinutes: 180,
        cooldownKey: `pf_daily_breach_${tradingAccountId}`,
        metadata: { tradingAccountId, utilizationPct: dailyPct },
      });
      dispatched.push({ kind: 'DAILY_LOSS_BREACH', result: r });
    } else if (dailyPct >= 75) {
      const r = await dispatchToUser({
        userId,
        type: 'PROP_FIRM_DAILY_LOSS_WARNING',
        preferenceCategory: NOTIFICATION_CATEGORIES.PROP_FIRM_RISK,
        category: 'WARNING',
        title: 'Approaching Daily Loss Limit (Tracking Alert)',
        message: `Recorded data indicates ${dailyPct.toFixed(0)}% of your daily loss buffer has been reached on "${report.accountName}". ${TRACKING_DISCLAIMER}`,
        pushTitle: 'Daily Loss Buffer Alert',
        pushPreview: 'Approaching configured daily loss limit on a tracked account. Open to inspect.',
        actionUrl,
        channels: ['IN_APP', 'PUSH'],
        idempotencyKey: `pf_daily_warn_${tradingAccountId}_${dateKey}`,
        cooldownMinutes: 240,
        cooldownKey: `pf_daily_warn_${tradingAccountId}`,
        metadata: { tradingAccountId, utilizationPct: dailyPct },
      });
      dispatched.push({ kind: 'DAILY_LOSS_WARNING', result: r });
    }
  }

  // 2. Maximum drawdown threshold alerts
  if (maxDdEnabled) {
    if (maxDdPct >= 100 || maxDdStatus === COMPLIANCE_STATUS.BREACH_DETECTED) {
      const r = await dispatchToUser({
        userId,
        type: 'PROP_FIRM_RULE_VIOLATION',
        preferenceCategory: NOTIFICATION_CATEGORIES.PROP_FIRM_RISK,
        category: 'ALERT',
        title: 'Maximum Drawdown Reached (Tracking Alert)',
        message: `Recorded data shows ${maxDdPct.toFixed(0)}% of your maximum drawdown limit reached on "${report.accountName}". ${TRACKING_DISCLAIMER}`,
        pushTitle: 'Prop-Firm Drawdown Alert',
        pushPreview: 'Maximum drawdown tracking threshold alert recorded. Open JAHZJOURNALS.',
        actionUrl,
        channels: ['IN_APP', 'PUSH'],
        idempotencyKey: `pf_dd_breach_${tradingAccountId}_${dateKey}`,
        cooldownMinutes: 180,
        cooldownKey: `pf_dd_breach_${tradingAccountId}`,
        metadata: { tradingAccountId, utilizationPct: maxDdPct },
      });
      dispatched.push({ kind: 'MAX_DD_BREACH', result: r });
    } else if (maxDdPct >= 75) {
      const r = await dispatchToUser({
        userId,
        type: 'PROP_FIRM_MAX_DRAWDOWN_WARNING',
        preferenceCategory: NOTIFICATION_CATEGORIES.PROP_FIRM_RISK,
        category: 'WARNING',
        title: 'Approaching Maximum Drawdown (Tracking Alert)',
        message: `Recorded data indicates ${maxDdPct.toFixed(0)}% of your maximum drawdown allowance is in use on "${report.accountName}". ${TRACKING_DISCLAIMER}`,
        pushTitle: 'Max Drawdown Buffer Alert',
        pushPreview: 'Approaching configured maximum drawdown on a tracked account.',
        actionUrl,
        channels: ['IN_APP', 'PUSH'],
        idempotencyKey: `pf_dd_warn_${tradingAccountId}_${dateKey}`,
        cooldownMinutes: 240,
        cooldownKey: `pf_dd_warn_${tradingAccountId}`,
        metadata: { tradingAccountId, utilizationPct: maxDdPct },
      });
      dispatched.push({ kind: 'MAX_DD_WARNING', result: r });
    }
  }

  // 3. Challenge phase milestone when phase target is achieved (non-breached)
  if (
    report.compliance?.isPassing &&
    !report.compliance?.isBreached &&
    profitTargetPct >= 100
  ) {
    const r = await dispatchToUser({
      userId,
      type: 'PROP_FIRM_PHASE_MILESTONE',
      preferenceCategory: NOTIFICATION_CATEGORIES.PROP_FIRM_RISK,
      category: 'SUCCESS',
      title: `Phase ${phaseNumber} Target Reached (Tracking Alert)`,
      message: `Based on your recorded trades, Phase ${phaseNumber} rules and target appear satisfied on "${report.accountName}". ${TRACKING_DISCLAIMER}`,
      pushTitle: 'Challenge Milestone Reached',
      pushPreview: 'A tracked challenge phase milestone was reached in JAHZJOURNALS.',
      actionUrl,
      channels: ['IN_APP', 'PUSH'],
      idempotencyKey: `pf_milestone_${tradingAccountId}_p${phaseNumber}`,
      metadata: { tradingAccountId, phaseNumber },
    });
    dispatched.push({ kind: 'PHASE_MILESTONE', result: r });
  }

  return { checked: true, report, dispatched };
};

const notifyPropFirmRuleViolation = async ({
  userId,
  tradingAccountId = null,
  ruleTitle = 'Trading Rule',
  violationId = null,
}) => {
  if (!userId) return null;
  const actionUrl = tradingAccountId ? `/prop-firm?accountId=${tradingAccountId}` : '/rules';
  return dispatchToUser({
    userId,
    type: 'PROP_FIRM_RULE_VIOLATION',
    preferenceCategory: NOTIFICATION_CATEGORIES.PROP_FIRM_RISK,
    category: 'ALERT',
    title: `Rule Violation Recorded: ${ruleTitle}`,
    message: `A rule check noted a violation against "${ruleTitle}". ${TRACKING_DISCLAIMER}`,
    pushTitle: 'Rule Violation Recorded',
    pushPreview: 'A tracked trading rule violation was recorded in JAHZJOURNALS.',
    actionUrl,
    channels: ['IN_APP', 'PUSH'],
    idempotencyKey: violationId ? `pf_rule_viol_${violationId}` : null,
    cooldownMinutes: 60,
    cooldownKey: `pf_rule_${tradingAccountId || 'global'}_${ruleTitle}`,
    metadata: { tradingAccountId, violationId, ruleTitle },
  });
};

const notifyPropFirmPhaseMilestone = async ({
  userId,
  tradingAccountId,
  phaseNumber = 1,
  newStatus = 'PHASE_ADVANCED',
}) => {
  if (!userId || !tradingAccountId) return null;
  return dispatchToUser({
    userId,
    type: 'PROP_FIRM_PHASE_MILESTONE',
    preferenceCategory: NOTIFICATION_CATEGORIES.PROP_FIRM_RISK,
    category: 'SUCCESS',
    title: `Prop-Firm Phase Milestone Updated (Phase ${phaseNumber})`,
    message: `Your tracked prop-firm account progressed (${newStatus}). ${TRACKING_DISCLAIMER}`,
    pushTitle: 'Prop-Firm Milestone Update',
    pushPreview: 'Your tracked prop-firm challenge progress was updated.',
    actionUrl: `/prop-firm?accountId=${tradingAccountId}`,
    channels: ['IN_APP', 'PUSH'],
    idempotencyKey: `pf_phase_${tradingAccountId}_${phaseNumber}_${newStatus}`,
    metadata: { tradingAccountId, phaseNumber, newStatus },
  });
};

const notifyPropFirmPayoutEvent = async ({
  userId,
  tradingAccountId,
  payoutId,
  status = 'REQUESTED',
  isManualRequest = false,
}) => {
  if (!userId || !payoutId) return null;
  const normalized = String(status || 'REQUESTED').toUpperCase();
  const type =
    normalized === 'REQUESTED' ? 'PROP_FIRM_PAYOUT_REQUESTED' : 'PROP_FIRM_PAYOUT_STATUS';
  const category =
    normalized === 'PAID' || normalized === 'APPROVED'
      ? 'SUCCESS'
      : normalized === 'REJECTED' || normalized === 'CANCELLED'
        ? 'WARNING'
        : 'INFO';

  // Per UX rule: manual payout request recorded by the user gets IN_APP confirmation rather than push spam
  const channels = isManualRequest ? ['IN_APP'] : ['IN_APP', 'PUSH'];

  return dispatchToUser({
    userId,
    type,
    preferenceCategory: NOTIFICATION_CATEGORIES.PROP_FIRM_RISK,
    category,
    title: `Prop-Firm Payout ${normalized.charAt(0) + normalized.slice(1).toLowerCase()}`,
    message: `Your tracked payout record is marked ${normalized}. ${TRACKING_DISCLAIMER}`,
    pushTitle: 'Payout Tracking Update',
    pushPreview: 'Your tracked payout status was updated in JAHZJOURNALS.',
    actionUrl: tradingAccountId ? `/prop-firm?accountId=${tradingAccountId}` : '/prop-firm',
    channels,
    idempotencyKey: `pf_payout_${payoutId}_${normalized}`,
    metadata: { tradingAccountId, payoutId, status: normalized },
  });
};

module.exports = {
  TRACKING_DISCLAIMER,
  evaluateAndNotifyPropFirmRisk,
  notifyPropFirmRuleViolation,
  notifyPropFirmPhaseMilestone,
  notifyPropFirmPayoutEvent,
};
