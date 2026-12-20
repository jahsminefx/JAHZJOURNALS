const prisma = require('../config/prisma');
const propFirmRuleEngine = require('./propFirmRuleEngine');
const { isAccountTransactionsEnabled } = require('../config/featureFlags');
const { ensureOpeningBalanceBaseline } = require('./accountTransactionService');
const { reconcileAccountBalance } = require('./accountBalanceService');
const { roundMoney } = require('../utils/accountLedgerMath');
const { sanitizeExternalUrl } = require('../utils/urlValidation');

/**
 * List all payouts for a prop firm account
 */
async function listPayouts(tradingAccountId, userId) {
  const account = await prisma.tradingAccount.findFirst({
    where: { id: tradingAccountId, userId },
    include: { propFirmAccount: true },
  });

  if (!account || !account.propFirmAccount) {
    return null;
  }

  const payouts = await prisma.propFirmPayout.findMany({
    where: { propFirmAccountId: account.propFirmAccount.id },
    orderBy: { requestDate: 'desc' },
  });

  const totalPaid = payouts
    .filter((p) => p.status === 'PAID')
    .reduce((sum, p) => sum + (p.netTraderPayout || 0), 0);

  const totalPending = payouts
    .filter((p) => p.status === 'REQUESTED' || p.status === 'UNDER_REVIEW' || p.status === 'APPROVED')
    .reduce((sum, p) => sum + (p.netTraderPayout || 0), 0);

  return {
    payouts,
    summary: {
      totalPaid: Number(totalPaid.toFixed(2)),
      totalPending: Number(totalPending.toFixed(2)),
      payoutCount: payouts.length,
      profitSplitPercent: account.propFirmAccount.profitSplitPercent ?? 80,
      payoutFrequency: account.propFirmAccount.payoutFrequency || 'BI_WEEKLY',
      firstPayoutDate: account.propFirmAccount.firstPayoutDate,
    },
  };
}

/**
 * Submit a payout request
 */
async function requestPayout(tradingAccountId, userId, payload) {
  const account = await prisma.tradingAccount.findFirst({
    where: { id: tradingAccountId, userId },
    include: { propFirmAccount: true },
  });

  const domainError = (message, statusCode = 400) => {
    const err = new Error(message);
    err.statusCode = statusCode;
    return err;
  };

  if (!account || !account.propFirmAccount) {
    throw domainError('Prop-firm account not found.', 404);
  }

  const propFirm = account.propFirmAccount;
  const isFunded =
    propFirm.accountStatus === 'FUNDED' ||
    ['INSTANT_FUNDED', 'ALREADY_FUNDED'].includes(propFirm.evaluationType);

  if (!isFunded) {
    throw domainError('Payouts are only available for funded prop-firm accounts.');
  }

  const compliance = await propFirmRuleEngine.getPropFirmComplianceReport(tradingAccountId, userId);
  if (!compliance) {
    throw domainError('Unable to verify account compliance status.');
  }

  if (
    compliance.overallDrawdown.status === 'BREACH_DETECTED' ||
    compliance.dailyLoss.status === 'BREACH_DETECTED'
  ) {
    throw domainError('Cannot request payout: Account has breached risk rules.');
  }

  const amountRequested = Number(payload.amountRequested);
  if (!amountRequested || amountRequested <= 0) {
    throw domainError('Valid payout amount requested is required.');
  }

  const startingBalance = Number(account.startingBalance || 0);
  const currentBalance = compliance.currentBalance;
  const availableProfit = compliance.cashFlowSummary?.availableProfitForPayout !== undefined
    ? Number(compliance.cashFlowSummary.availableProfitForPayout)
    : Math.max(0, currentBalance - startingBalance);

  const pendingPayouts = await prisma.propFirmPayout.aggregate({
    where: {
      propFirmAccountId: propFirm.id,
      status: { in: ['REQUESTED', 'UNDER_REVIEW', 'APPROVED'] },
    },
    _sum: { amountRequested: true },
  });
  const totalPendingRequested = Number(pendingPayouts?._sum?.amountRequested || 0);
  const remainingAvailableProfit = Math.max(0, Number((availableProfit - totalPendingRequested).toFixed(2)));

  if (amountRequested > remainingAvailableProfit) {
    throw domainError(
      `Requested payout of $${amountRequested.toFixed(2)} exceeds remaining available profit of $${remainingAvailableProfit.toFixed(2)} (after $${totalPendingRequested.toFixed(2)} in pending requests).`
    );
  }

  if (propFirm.minimumPayoutAmount && amountRequested < propFirm.minimumPayoutAmount) {
    throw domainError(
      `Requested amount is below the firm minimum payout threshold of $${propFirm.minimumPayoutAmount.toFixed(2)}.`
    );
  }

  const splitPercent = propFirm.profitSplitPercent ?? 80;
  const firmFee = Number(payload.firmFeeOrDeduction) || 0;
  const grossTraderShare = amountRequested * (splitPercent / 100);
  const netTraderPayout = Math.max(0, Number((grossTraderShare - firmFee).toFixed(2)));

  const payout = await prisma.propFirmPayout.create({
    data: {
      propFirmAccountId: propFirm.id,
      amountRequested,
      profitSplitPercent: splitPercent,
      netTraderPayout,
      firmFeeOrDeduction: firmFee,
      status: 'REQUESTED',
      paymentMethod: payload.paymentMethod || 'CRYPTO_USDT',
      transactionReference: payload.transactionReference || null,
      highWaterMarkAtRequest: compliance.overallDrawdown.highWaterMark,
      balanceAtRequest: currentBalance,
      notes: payload.notes || null,
    },
  });

  const { notifyPropFirmPayoutEvent } = require('./propFirmNotificationService');
  notifyPropFirmPayoutEvent({
    userId,
    tradingAccountId,
    payoutId: payout.id,
    status: 'REQUESTED',
    isManualRequest: true,
  }).catch((e) => console.warn('[PropFirmPayout] Request alert warning:', e.message));

  return payout;
}

/**
 * Update payout status (e.g. approve, mark paid, reject, or upload certificate)
 */
async function updatePayout(payoutId, userId, payload) {
  const safeCertificateUrl = payload?.certificateUrl !== undefined
    ? sanitizeExternalUrl(payload.certificateUrl, { allowRelative: false, fieldName: 'Certificate URL' })
    : undefined;

  let metaForNotification = null;
  const updated = await prisma.$transaction(async (tx) => {
    const existing = await tx.propFirmPayout.findFirst({
      where: {
        id: payoutId,
        propFirmAccount: {
          tradingAccount: { userId },
        },
      },
      include: {
        accountTransaction: true,
        propFirmAccount: {
          include: {
            tradingAccount: true,
          },
        },
      },
    });

    if (!existing) {
      const err = new Error('Payout record not found.');
      err.statusCode = 404;
      throw err;
    }

    const updated = await tx.propFirmPayout.update({
      where: { id: payoutId },
      data: {
        ...(payload.status && { status: payload.status }),
        ...(payload.scheduledDate && { scheduledDate: new Date(payload.scheduledDate) }),
        ...(payload.processedDate && { processedDate: new Date(payload.processedDate) }),
        ...(payload.transactionReference && { transactionReference: payload.transactionReference }),
        ...(safeCertificateUrl !== undefined && { certificateUrl: safeCertificateUrl }),
        ...(payload.notes && { notes: payload.notes }),
      },
    });

    const tradingAccount = existing.propFirmAccount?.tradingAccount;
    const nextStatus = payload.status || existing.status;

    if (tradingAccount && isAccountTransactionsEnabled({ id: userId })) {
      if (nextStatus === 'PAID') {
        await ensureOpeningBalanceBaseline(tx, tradingAccount);
        const grossAmount = roundMoney(existing.amountRequested);
        const occurredAt = payload.processedDate
          ? new Date(payload.processedDate)
          : (updated.processedDate || new Date());
        const methodLabel = existing.paymentMethod || 'Prop-Firm';
        const noteParts = [
          `Prop-firm payout (${methodLabel})`,
          `Gross: ${grossAmount.toFixed(2)} ${tradingAccount.currency || 'USD'}`,
          `Trader Net (${existing.profitSplitPercent}%): ${Number(existing.netTraderPayout || 0).toFixed(2)}`,
        ];
        if (updated.transactionReference) noteParts.push(`Ref: ${updated.transactionReference}`);
        if (updated.notes) noteParts.push(updated.notes);
        const generatedNote = noteParts.join(' · ').slice(0, 500);

        if (existing.accountTransaction) {
          await tx.accountTransaction.update({
            where: { id: existing.accountTransaction.id },
            data: {
              archivedAt: null,
              archivedByUserId: null,
              archiveReason: null,
              amount: grossAmount,
              signedAmount: roundMoney(-grossAmount),
              occurredAt,
              note: generatedNote,
              editedAt: new Date(),
            },
          });
        } else {
          await tx.accountTransaction.create({
            data: {
              userId,
              tradingAccountId: tradingAccount.id,
              type: 'PAYOUT',
              direction: 'OUTFLOW',
              amount: grossAmount,
              signedAmount: roundMoney(-grossAmount),
              currency: tradingAccount.currency || 'USD',
              occurredAt,
              note: generatedNote,
              idempotencyKey: `prop-payout:${existing.id}`,
              linkedPropFirmPayoutId: existing.id,
            },
          });
        }

        await reconcileAccountBalance(tradingAccount.id, tx, { force: true });
      } else if (
        existing.accountTransaction
        && !existing.accountTransaction.archivedAt
        && nextStatus !== 'PAID'
      ) {
        const now = new Date();
        const priorHistory = Array.isArray(existing.accountTransaction.editHistory)
          ? existing.accountTransaction.editHistory
          : [];
        await tx.accountTransaction.update({
          where: { id: existing.accountTransaction.id },
          data: {
            archivedAt: now,
            archivedByUserId: userId,
            archiveReason: `Prop-firm payout changed to ${nextStatus}`,
            editHistory: [
              ...priorHistory,
              {
                action: 'ARCHIVE',
                archivedAt: now.toISOString(),
                archivedByUserId: userId,
                reason: `Prop-firm payout marked ${nextStatus}`,
                previous: {
                  type: existing.accountTransaction.type,
                  direction: existing.accountTransaction.direction,
                  amount: roundMoney(existing.accountTransaction.amount),
                  signedAmount: roundMoney(existing.accountTransaction.signedAmount),
                  occurredAt: existing.accountTransaction.occurredAt?.toISOString?.() || existing.accountTransaction.occurredAt,
                  note: existing.accountTransaction.note ?? null,
                },
              },
            ],
          },
        });
        await reconcileAccountBalance(tradingAccount.id, tx, { force: true });
      }
    }

    if (payload.status && nextStatus !== existing.status) {
      metaForNotification = {
        userId,
        tradingAccountId: tradingAccount?.id || null,
        payoutId: updated.id,
        status: nextStatus,
      };
    }

    return updated;
  });

  if (metaForNotification) {
    const { notifyPropFirmPayoutEvent } = require('./propFirmNotificationService');
    notifyPropFirmPayoutEvent(metaForNotification).catch((e) =>
      console.warn('[PropFirmPayout] Status alert warning:', e.message)
    );
  }

  return updated;
}

module.exports = {
  listPayouts,
  requestPayout,
  updatePayout,
};
