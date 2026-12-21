const currencyService = require('../services/fx/currencyService');
const { getSpotQuote, normalizeSymbol } = require('../services/marketDataService');

/**
 * GET /api/fx/rates
 * Public endpoint returning live/cached/fallback USD-base FX rates for Risk Calculator currency conversion.
 */
const getPublicFxRates = async (req, res) => {
  try {
    const table = await currencyService.getRateTable();

    if (table && table.rates && table.source !== 'UNAVAILABLE') {
      return res.json({
        base: 'USD',
        rates: table.rates,
        source: table.source,
        fetchedAt: table.fetchedAt ? new Date(table.fetchedAt).toISOString() : null,
        expiresAt: table.expiresAt ? new Date(table.expiresAt).toISOString() : null,
        supportedCurrencies: currencyService.getSupportedCurrencies(),
      });
    }

    // Honest fallback benchmark rates when external FX API is unreachable and cache is empty
    return res.json({
      base: 'USD',
      rates: { ...currencyService.fxRateProvider.MOCK_BASE_USD_RATES },
      source: 'FALLBACK',
      fetchedAt: null,
      expiresAt: null,
      supportedCurrencies: currencyService.getSupportedCurrencies(),
    });
  } catch (error) {
    console.warn('[MarketDataController] Failed to serve FX rates:', error.message);
    return res.json({
      base: 'USD',
      rates: { ...currencyService.fxRateProvider.MOCK_BASE_USD_RATES },
      source: 'FALLBACK',
      fetchedAt: null,
      expiresAt: null,
      supportedCurrencies: currencyService.getSupportedCurrencies(),
    });
  }
};

/**
 * GET /api/market-data/quote?symbol=EURUSD
 * Public plug-and-play spot quote endpoint. Returns { configured: false, available: false } when MARKET_DATA_API_KEY is unset.
 */
const getPublicMarketQuote = async (req, res) => {
  try {
    const rawSymbol = req.query.symbol;
    if (!rawSymbol || typeof rawSymbol !== 'string' || !normalizeSymbol(rawSymbol)) {
      return res.status(400).json({ message: 'Please provide a valid trading symbol.' });
    }

    const quote = await getSpotQuote(rawSymbol);
    return res.json(quote);
  } catch (error) {
    console.warn('[MarketDataController] Failed to serve market quote:', error.message);
    return res.status(500).json({ message: 'Unable to fetch market quote right now.' });
  }
};

module.exports = {
  getPublicFxRates,
  getPublicMarketQuote,
};
