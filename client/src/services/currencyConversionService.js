/**
 * Currency Conversion Service for JAHZJOURNALS Risk Calculator & Account Engine
 * Hydrates live USD FX rates from GET /api/fx/rates when available and honestly tracks
 * rate source (LIVE | CACHED | FALLBACK | MANUAL | ENTRY_PRICE | UNAVAILABLE).
 */

export const RATE_SOURCES = {
  LIVE: 'LIVE',
  CACHED: 'CACHED',
  FALLBACK: 'FALLBACK',
  MANUAL: 'MANUAL',
  ENTRY_PRICE: 'ENTRY_PRICE',
  UNAVAILABLE: 'UNAVAILABLE',
};

export const SUPPORTED_CURRENCIES = [
  { code: 'USD', name: 'US Dollar ($)', symbol: '$' },
  { code: 'EUR', name: 'Euro (€)', symbol: '€' },
  { code: 'GBP', name: 'British Pound (£)', symbol: '£' },
  { code: 'NGN', name: 'Nigerian Naira (₦)', symbol: '₦' },
  { code: 'CAD', name: 'Canadian Dollar (C$)', symbol: 'C$' },
  { code: 'AUD', name: 'Australian Dollar (A$)', symbol: 'A$' },
  { code: 'CHF', name: 'Swiss Franc (CHF)', symbol: 'CHF ' },
  { code: 'JPY', name: 'Japanese Yen (¥)', symbol: '¥' },
  { code: 'NZD', name: 'New Zealand Dollar (NZ$)', symbol: 'NZ$' },
  { code: 'ZAR', name: 'South African Rand (R)', symbol: 'R ' },
  { code: 'SGD', name: 'Singapore Dollar (S$)', symbol: 'S$' },
  { code: 'AED', name: 'UAE Dirham (AED)', symbol: 'AED ' },
  { code: 'INR', name: 'Indian Rupee (₹)', symbol: '₹' },
  { code: 'KES', name: 'Kenyan Shilling (KSh)', symbol: 'KSh ' },
  { code: 'GHS', name: 'Ghanaian Cedi (GH₵)', symbol: 'GH₵ ' },
];

export const SUPPORTED_QUOTE_CURRENCIES = [
  'USD', 'EUR', 'GBP', 'JPY', 'CHF', 'CAD', 'AUD', 'NZD',
  'ZAR', 'SGD', 'HKD', 'MXN', 'TRY', 'SEK', 'NOK', 'CNH',
  'AED', 'INR', 'NGN', 'KES', 'GHS',
];

export const CURRENCY_SYMBOLS = SUPPORTED_CURRENCIES.reduce((acc, curr) => {
  acc[curr.code] = curr.symbol;
  return acc;
}, {
  HKD: 'HK$',
  MXN: 'MX$',
  TRY: '₺',
  SEK: 'kr ',
  NOK: 'kr ',
  CNH: '¥',
});

export const getCurrencySymbol = (currency = 'USD') => {
  const code = String(currency || 'USD').toUpperCase();
  return CURRENCY_SYMBOLS[code] || `${code} `;
};

// Static offline reference benchmark rates (1 USD = X Target Currency)
// NEVER labeled as LIVE — always marked RATE_SOURCES.FALLBACK when live API is not loaded.
const DEFAULT_USD_RATES = {
  USD: 1.0,
  EUR: 0.92,
  GBP: 0.78,
  NGN: 1550.0,
  CAD: 1.36,
  AUD: 1.52,
  CHF: 0.88,
  JPY: 152.5,
  NZD: 1.65,
  ZAR: 18.2,
  SGD: 1.34,
  AED: 3.67,
  INR: 83.5,
  KES: 129.0,
  GHS: 15.5,
  HKD: 7.78,
  MXN: 19.8,
  TRY: 34.5,
  SEK: 10.65,
  NOK: 10.9,
  CNH: 7.24,
};

let hydratedFxTable = {
  rates: null,
  source: null,
  fetchedAt: null,
};

export function hydrateLiveFxRates({ rates, source = RATE_SOURCES.LIVE, fetchedAt = null } = {}) {
  if (!rates || typeof rates !== 'object') return false;
  const cleaned = {};
  for (const [k, v] of Object.entries(rates)) {
    const num = Number(v);
    if (Number.isFinite(num) && num > 0) {
      cleaned[String(k).toUpperCase()] = num;
    }
  }
  if (!cleaned.USD) cleaned.USD = 1.0;
  hydratedFxTable = {
    rates: cleaned,
    source: source === RATE_SOURCES.LIVE ? RATE_SOURCES.LIVE : (source === RATE_SOURCES.CACHED ? RATE_SOURCES.CACHED : RATE_SOURCES.FALLBACK),
    fetchedAt: fetchedAt || new Date().toISOString(),
  };
  return true;
}

export function clearLiveFxRates() {
  hydratedFxTable = { rates: null, source: null, fetchedAt: null };
}

export function getFxCacheStatus() {
  return {
    isHydrated: Boolean(hydratedFxTable.rates),
    source: hydratedFxTable.source || RATE_SOURCES.FALLBACK,
    fetchedAt: hydratedFxTable.fetchedAt,
  };
}

export async function fetchLiveFxRates() {
  try {
    const { default: api } = await import('../utils/api.js');
    const response = await api.get('/fx/rates');
    const data = response?.data;
    if (data && data.rates && typeof data.rates === 'object') {
      hydrateLiveFxRates({
        rates: data.rates,
        source: data.source || RATE_SOURCES.FALLBACK,
        fetchedAt: data.fetchedAt || null,
      });
      return getFxCacheStatus();
    }
  } catch {
    // Gracefully retain fallback benchmark rates
  }
  return getFxCacheStatus();
}

/**
 * Returns exchange rate details between accountCurrency and quoteCurrency.
 * Precedence:
 *   1. Explicit manual rate override (MANUAL)
 *   2. Direct currency match (accountCurrency === quoteCurrency)
 *   3. Exact USD<quote> entry price when account is USD (e.g. USDJPY @ 150 -> 1/150)
 *   4. Hydrated backend FX rates (LIVE / CACHED)
 *   5. Static reference table (FALLBACK — never falsely labeled LIVE)
 *   6. Unknown currency (UNAVAILABLE)
 */
export const getExchangeRateDetails = ({
  accountCurrency = 'USD',
  quoteCurrency = 'USD',
  manualRate = null,
  entryPrice = 1.0,
  pairSymbol = 'EURUSD',
}) => {
  const accUpper = String(accountCurrency || 'USD').toUpperCase();
  const quoteUpper = String(quoteCurrency || 'USD').toUpperCase();

  // 1. Manual rate supplied by trader
  if (manualRate !== null && manualRate !== undefined && manualRate !== '') {
    const numericManual = Number(manualRate);
    if (!Number.isNaN(numericManual) && numericManual > 0) {
      return {
        rate: numericManual,
        source: RATE_SOURCES.MANUAL,
        isDirectMatch: false,
        isAvailable: true,
        fetchedAt: null,
        label: `1 ${quoteUpper} = ${numericManual < 0.01 ? numericManual.toFixed(6) : numericManual.toFixed(4)} ${accUpper}`,
        note: `Using manually supplied rate (${numericManual}).`,
      };
    }
  }

  // 2. Direct match (e.g. USD account trading EURUSD or XAUUSD)
  if (accUpper === quoteUpper) {
    return {
      rate: 1.0,
      source: hydratedFxTable.source || RATE_SOURCES.LIVE,
      isDirectMatch: true,
      isAvailable: true,
      fetchedAt: hydratedFxTable.fetchedAt,
      label: `1 ${accUpper} = 1 ${quoteUpper}`,
      note: 'Account currency matches instrument quote currency.',
    };
  }

  const cleanPair = String(pairSymbol || '').replace(/[^A-Z0-9]/gi, '').toUpperCase();
  const numEntry = Number(entryPrice) || 0;

  // 3. Exact USD<quote> pair for USD account uses entry price directly (e.g. USDJPY @ 150.00)
  if (accUpper === 'USD' && cleanPair === `USD${quoteUpper}` && numEntry > 0) {
    const directRate = 1.0 / numEntry;
    return {
      rate: directRate,
      source: RATE_SOURCES.ENTRY_PRICE,
      isDirectMatch: false,
      isAvailable: true,
      fetchedAt: null,
      label: `1 ${quoteUpper} = ${directRate < 0.01 ? directRate.toFixed(6) : directRate.toFixed(4)} ${accUpper}`,
      note: `Derived directly from ${cleanPair} entry price (${numEntry}).`,
    };
  }

  // 4/5. Hydrated backend FX table or static FALLBACK reference rates
  const usingHydrated = Boolean(hydratedFxTable.rates);
  const usdRates = {
    ...DEFAULT_USD_RATES,
    ...(usingHydrated ? hydratedFxTable.rates : {}),
  };

  if (cleanPair === `USD${quoteUpper}` && numEntry > 0) {
    usdRates[quoteUpper] = numEntry;
  }
  if (cleanPair === `USD${accUpper}` && numEntry > 0) {
    usdRates[accUpper] = numEntry;
  }

  const hasKnownRate = Boolean(usdRates[accUpper] && usdRates[quoteUpper]);
  const quoteUsdRate = usdRates[quoteUpper] || 1.0;
  const accUsdRate = usdRates[accUpper] || 1.0;
  const computedRate = accUsdRate / quoteUsdRate;

  const rateSource = !hasKnownRate
    ? RATE_SOURCES.UNAVAILABLE
    : (usingHydrated && hydratedFxTable.rates[accUpper] && hydratedFxTable.rates[quoteUpper]
      ? hydratedFxTable.source
      : RATE_SOURCES.FALLBACK);

  const sourceLabel = rateSource === RATE_SOURCES.LIVE
    ? 'Live FX rate'
    : rateSource === RATE_SOURCES.CACHED
      ? 'Cached FX rate'
      : rateSource === RATE_SOURCES.FALLBACK
        ? 'Reference fallback rate'
        : 'Unavailable';

  return {
    rate: computedRate,
    source: rateSource,
    isDirectMatch: false,
    isAvailable: hasKnownRate,
    fetchedAt: usingHydrated ? hydratedFxTable.fetchedAt : null,
    label: `1 ${quoteUpper} = ${computedRate < 0.01 ? computedRate.toFixed(6) : computedRate.toFixed(4)} ${accUpper}`,
    note: `${sourceLabel} for ${quoteUpper} to ${accUpper}.`,
  };
};

/**
 * Converts monetary amount from Quote Currency to Account Currency
 */
export const convertCurrency = (amountInQuoteCurrency, rateDetails) => {
  if (amountInQuoteCurrency === null || amountInQuoteCurrency === undefined) return 0;
  return Number(amountInQuoteCurrency) * rateDetails.rate;
};
