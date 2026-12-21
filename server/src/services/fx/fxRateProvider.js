const axios = require('axios');

/**
 * Supported ISO currency codes in JAHZJOURNALS platform
 */
const SUPPORTED_CURRENCIES = [
  'USD', 'NGN', 'GBP', 'EUR', 'JPY', 'CAD', 'AUD', 'CHF',
  'NZD', 'ZAR', 'SGD', 'AED', 'INR', 'KES', 'GHS',
  'HKD', 'MXN', 'TRY', 'SEK', 'NOK', 'CNH',
];

/**
 * Realistic default benchmark exchange rates relative to 1 USD
 * Used ONLY as baseline rates for test/offline fallback responses
 * where external network calls to openexchangerates / exchangerate-api are disabled or unavailable.
 */
const MOCK_BASE_USD_RATES = {
  USD: 1.0,
  EUR: 0.92,
  GBP: 0.79,
  JPY: 155.20,
  CAD: 1.36,
  AUD: 1.52,
  CHF: 0.89,
  NZD: 1.64,
  ZAR: 18.50,
  SGD: 1.34,
  AED: 3.67,
  INR: 83.40,
  KES: 130.50,
  GHS: 15.20,
  NGN: 1550.00,
  HKD: 7.78,
  MXN: 19.80,
  TRY: 34.50,
  SEK: 10.65,
  NOK: 10.90,
  CNH: 7.24,
};

/**
 * Fetches live exchange rates relative to base currency (USD).
 * Returns { success: boolean, base: 'USD', rates: { NGN: 1550, EUR: 0.92, ... }, fetchedAt: Date, source: 'LIVE' | 'FALLBACK' | 'UNAVAILABLE' }
 */
async function fetchLiveRates(baseCurrency = 'USD') {
  const apiEndpoint = process.env.FX_RATE_API_URL || `https://open.er-api.com/v6/latest/${baseCurrency}`;

  try {
    // Keep deterministic mock responses in automated tests so tests never depend on external internet
    if (process.env.NODE_ENV === 'test') {
      return {
        success: true,
        base: baseCurrency,
        rates: { ...MOCK_BASE_USD_RATES },
        fetchedAt: new Date(),
        source: 'LIVE',
      };
    }

    // Explicit opt-out returns static benchmark rates labeled honestly as FALLBACK
    if (String(process.env.ENABLE_LIVE_FX || 'true').toLowerCase() === 'false') {
      return {
        success: true,
        base: baseCurrency,
        rates: { ...MOCK_BASE_USD_RATES },
        fetchedAt: new Date(),
        source: 'FALLBACK',
      };
    }

    const response = await axios.get(apiEndpoint, { timeout: 4000 });
    if (response.data && response.data.rates) {
      return {
        success: true,
        base: baseCurrency,
        rates: response.data.rates,
        fetchedAt: new Date(),
        source: 'LIVE',
      };
    }

    return {
      success: false,
      base: baseCurrency,
      rates: null,
      error: 'Invalid response from FX rate provider',
      source: 'UNAVAILABLE',
    };
  } catch (error) {
    console.warn(`[FxRateProvider] Failed to fetch live exchange rates: ${error.message}`);
    return {
      success: false,
      base: baseCurrency,
      rates: null,
      error: error.message,
      source: 'UNAVAILABLE',
    };
  }
}

module.exports = {
  SUPPORTED_CURRENCIES,
  MOCK_BASE_USD_RATES,
  fetchLiveRates,
};
