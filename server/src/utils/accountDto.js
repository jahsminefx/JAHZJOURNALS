/**
 * Strips sensitive encrypted credentials / webhook secrets from TradingAccount objects
 * before serializing HTTP responses or personal data exports.
 * One-time token generation endpoints can opt into { includeSyncToken: true }.
 */
const sanitizeTradingAccountDto = (account, { includeSyncToken = false } = {}) => {
  if (!account || typeof account !== 'object') {
    return account;
  }

  const { cloudInvestorPassword, syncToken, ...safe } = account;

  return {
    ...safe,
    ...(includeSyncToken && syncToken ? { syncToken } : {}),
    hasCloudInvestorPassword: Boolean(cloudInvestorPassword),
    hasSyncToken: Boolean(syncToken),
  };
};

const sanitizePropFirmAccountDto = (propFirm) => {
  if (!propFirm || typeof propFirm !== 'object') {
    return propFirm;
  }

  if (propFirm.tradingAccount) {
    return {
      ...propFirm,
      tradingAccount: sanitizeTradingAccountDto(propFirm.tradingAccount),
    };
  }

  return propFirm;
};

module.exports = {
  sanitizeTradingAccountDto,
  sanitizePropFirmAccountDto,
};
