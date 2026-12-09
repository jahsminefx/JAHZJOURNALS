const { dispatchToUser } = require('./notificationOrchestratorService');
const { NOTIFICATION_CATEGORIES } = require('./notificationPreferenceService');

const CATEGORY = NOTIFICATION_CATEGORIES.ACCOUNT_TRANSACTIONS;

/**
 * In-app confirmation for manual deposit/withdrawal/payout/fee/adjustment actions.
 * Never triggers a lock-screen push for manual user actions.
 */
const notifyManualTransactionRecorded = async ({
  userId,
  accountId,
  transactionId,
  transactionType = 'ADJUSTMENT',
  accountName = 'Trading Account',
}) => {
  if (!userId) return null;
  const normalizedType = String(transactionType || 'ADJUSTMENT').toUpperCase();
  return dispatchToUser({
    userId,
    type: 'ACCOUNT_TRANSACTION_RECORDED',
    preferenceCategory: CATEGORY,
    category: 'SUCCESS',
    title: `${normalizedType} Recorded`,
    message: `A ${normalizedType.toLowerCase()} entry was recorded on "${accountName}". View details inside your account ledger.`,
    actionUrl: `/accounts?accountId=${accountId}`,
    channels: ['IN_APP'],
    idempotencyKey: transactionId ? `acct_tx_${transactionId}` : null,
    metadata: { accountId, transactionId, transactionType: normalizedType },
  });
};

/**
 * Privacy-safe notification for MetaTrader / broker trade sync events.
 */
const notifyBrokerTradeSync = async ({
  userId,
  accountId,
  newCount = 0,
  updatedCount = 0,
  tradeId = null,
  title = 'MetaTrader Sync Update',
  message = null,
  syncKey = null,
}) => {
  if (!userId) return null;
  const safeMessage =
    message ||
    (newCount > 0 && updatedCount > 0
      ? `${newCount} trade(s) logged and ${updatedCount} updated from broker sync.`
      : newCount > 0
        ? `${newCount} new trade(s) logged from broker sync.`
        : `${updatedCount || 1} synced trade(s) updated.`);

  return dispatchToUser({
    userId,
    type: 'TRADE_SYNC',
    preferenceCategory: CATEGORY,
    category: 'INFO',
    title,
    message: safeMessage,
    pushTitle: 'Broker Trade Sync',
    pushPreview: 'New synced trade activity was logged in JAHZJOURNALS.',
    actionUrl: tradeId ? `/trades/${tradeId}` : '/trades',
    channels: ['IN_APP', 'PUSH'],
    idempotencyKey: syncKey || null,
    cooldownMinutes: syncKey ? 0 : 2,
    cooldownKey: `trade_sync_${accountId}`,
    metadata: { accountId, newCount, updatedCount, tradeId },
  });
};

/**
 * Notifies user when automated broker sync imports cash-flow entries or flags items needing review.
 */
const notifyBrokerCashflowImport = async ({
  userId,
  accountId,
  importedCount = 0,
  needsReviewCount = 0,
  syncBatchKey = null,
}) => {
  if (!userId || (importedCount <= 0 && needsReviewCount <= 0)) return null;

  const needsReview = needsReviewCount > 0;
  return dispatchToUser({
    userId,
    type: needsReview ? 'BROKER_CASHFLOW_IMPORT_REVIEW' : 'BROKER_CASHFLOW_IMPORT_COMPLETED',
    preferenceCategory: CATEGORY,
    category: needsReview ? 'WARNING' : 'INFO',
    title: needsReview
      ? 'Imported Broker Cash Flows Need Review'
      : 'Broker Cash-Flow Import Complete',
    message: needsReview
      ? `${needsReviewCount} imported broker cash-flow item(s) could not be automatically classified and need review in your ledger.`
      : `${importedCount} broker cash-flow movement(s) were synchronized to your account ledger.`,
    pushTitle: needsReview ? 'Cash-Flow Review Needed' : 'Cash-Flow Import Complete',
    pushPreview: needsReview
      ? 'Imported broker cash-flow movements require review in JAHZJOURNALS.'
      : 'Broker cash-flow movements were imported into your account ledger.',
    actionUrl: `/accounts?accountId=${accountId}&tab=transactions`,
    channels: ['IN_APP', 'PUSH'],
    idempotencyKey: syncBatchKey ? `cashflow_import_${syncBatchKey}` : null,
    metadata: { accountId, importedCount, needsReviewCount },
  });
};

/**
 * Alerts the user when an account cloud sync connection disconnects or hits repeated failures.
 */
const notifyAccountSyncIssue = async ({
  userId,
  accountId,
  accountName = 'Synced Account',
  status = 'FAILING',
}) => {
  if (!userId || !accountId) return null;
  const isDisconnected = String(status).toUpperCase() === 'DISCONNECTED';
  const dateKey = new Date().toISOString().slice(0, 10);

  return dispatchToUser({
    userId,
    type: isDisconnected ? 'ACCOUNT_SYNC_DISCONNECTED' : 'ACCOUNT_SYNC_FAILING',
    preferenceCategory: CATEGORY,
    category: 'ALERT',
    title: isDisconnected
      ? 'Broker Sync Disconnected'
      : 'Broker Sync Experiencing Errors',
    message: isDisconnected
      ? `Cloud broker sync for "${accountName}" disconnected. Please verify your investor credentials in Account Sync settings.`
      : `Cloud broker sync for "${accountName}" encountered repeated sync failures and requires attention.`,
    pushTitle: isDisconnected ? 'Account Sync Disconnected' : 'Account Sync Issue',
    pushPreview: 'A synced broker connection needs your attention in JAHZJOURNALS.',
    actionUrl: `/accounts?accountId=${accountId}`,
    channels: ['IN_APP', 'PUSH'],
    idempotencyKey: `sync_issue_${accountId}_${status}_${dateKey}`,
    cooldownMinutes: 360,
    cooldownKey: `sync_issue_${accountId}`,
    metadata: { accountId, status },
  });
};

module.exports = {
  notifyManualTransactionRecorded,
  notifyBrokerTradeSync,
  notifyBrokerCashflowImport,
  notifyAccountSyncIssue,
};
