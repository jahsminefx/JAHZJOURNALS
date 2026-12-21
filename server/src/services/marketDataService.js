const axios = require('axios');

const SYMBOL_REGEX = /^[A-Z0-9]{2,12}(?:[./_-][A-Z0-9]{1,8})?[#+]?$/;

const { normalizeInstrumentKey } = require('./instrumentService');

const SYMBOL_ALIASES = {
  USTEC: 'NAS100',
  NDX100: 'NAS100',
  NAS: 'NAS100',
  NASDAQ: 'NAS100',
  US100: 'NAS100',
  US500: 'SPX500',
  SP500: 'SPX500',
  SPX: 'SPX500',
  DJ30: 'US30',
  WS30: 'US30',
  DOW: 'US30',
  DE40: 'GER40',
  DE30: 'GER40',
  GER30: 'GER40',
  DAX: 'GER40',
  DAX40: 'GER40',
  FTSE100: 'UK100',
  CAC40: 'FRA40',
  NIKKEI: 'JP225',
  N225: 'JP225',
  GOLD: 'XAUUSD',
  SILVER: 'XAGUSD',
  PLATINUM: 'XPTUSD',
  WTI: 'USOIL',
  CL: 'USOIL',
  BRENT: 'UKOIL',
  XBRUSD: 'UKOIL',
  NGAS: 'NATGAS',
};

const TWELVE_DATA_INDEX_MAP = {
  NAS100: 'NDX',
  US30: 'DJI',
  SPX500: 'SPX',
  US2000: 'RUT',
  GER40: 'DAX',
  UK100: 'FTSE',
  FRA40: 'FCHI',
  JP225: 'N225',
  AUS200: 'AXJO',
  HK50: 'HSI',
  USOIL: 'WTI/USD',
  UKOIL: 'XBR/USD',
  NATGAS: 'NG/USD',
};

const KNOWN_CURRENCIES_AND_METALS = new Set([
  'USD', 'EUR', 'GBP', 'JPY', 'CHF', 'CAD', 'AUD', 'NZD',
  'ZAR', 'MXN', 'TRY', 'SEK', 'NOK', 'SGD', 'HKD', 'CNH',
  'NGN', 'INR', 'AED', 'KES', 'GHS',
  'XAU', 'XAG', 'XPT', 'XPD',
  'BTC', 'ETH', 'SOL', 'XRP', 'LTC', 'BNB',
]);

// Cache keyed by normalized symbol
const quoteCache = new Map();
const pendingRequests = new Map();
let customHttpFetcher = null;

function getCacheTtlMs() {
  const sec = Number(process.env.MARKET_DATA_CACHE_TTL_SECONDS);
  const effectiveSec = Number.isFinite(sec) && sec > 0 ? Math.min(sec, 3600) : 60;
  return effectiveSec * 1000;
}

function getProviderName() {
  return String(process.env.MARKET_DATA_PROVIDER || 'twelvedata').trim().toLowerCase() || 'twelvedata';
}

function getApiKey() {
  const key = String(process.env.MARKET_DATA_API_KEY || '').trim();
  return key.length > 0 ? key : null;
}

function isMarketDataConfigured() {
  return Boolean(getApiKey());
}

function normalizeSymbol(rawSymbol) {
  if (!rawSymbol || typeof rawSymbol !== 'string') return null;
  const trimmed = rawSymbol.trim().toUpperCase();
  if (!SYMBOL_REGEX.test(trimmed)) return null;

  const key = normalizeInstrumentKey(trimmed);
  if (!key || key.length < 2 || key.length > 20) return null;
  return SYMBOL_ALIASES[key] || key;
}

function mapSymbolForProvider(rawSymbol, provider = getProviderName()) {
  const symbol = normalizeSymbol(rawSymbol);
  if (!symbol) return null;

  if (provider === 'twelvedata') {
    if (TWELVE_DATA_INDEX_MAP[symbol]) {
      return TWELVE_DATA_INDEX_MAP[symbol];
    }
    // 6-character FX / Metal / Crypto pairs -> AAA/BBB
    if (symbol.length === 6) {
      const base = symbol.slice(0, 3);
      const quote = symbol.slice(3, 6);
      if (KNOWN_CURRENCIES_AND_METALS.has(base) && KNOWN_CURRENCIES_AND_METALS.has(quote)) {
        return `${base}/${quote}`;
      }
    }
    // 7-char crypto/USD edge case (e.g. DOGEUSD -> DOGE/USD)
    if (symbol.length > 6 && symbol.endsWith('USD')) {
      const base = symbol.slice(0, -3);
      if (KNOWN_CURRENCIES_AND_METALS.has(base)) {
        return `${base}/USD`;
      }
    }
  }

  return symbol;
}

function buildUnavailablePayload({ symbol, provider, configured }) {
  return {
    configured,
    available: false,
    source: 'UNAVAILABLE',
    provider,
    symbol,
    price: null,
    bid: null,
    ask: null,
    hasBidAskSpread: false,
    fetchedAt: null,
    expiresAt: null,
  };
}

async function fetchFromTwelveData(providerSymbol, apiKey) {
  const url = `https://api.twelvedata.com/price?symbol=${encodeURIComponent(providerSymbol)}&apikey=${encodeURIComponent(apiKey)}`;
  if (customHttpFetcher) {
    return customHttpFetcher({ url, providerSymbol, provider: 'twelvedata' });
  }
  const response = await axios.get(url, { timeout: 4000 });
  return response.data;
}

async function getSpotQuote(rawSymbol) {
  const symbol = normalizeSymbol(rawSymbol);
  const provider = getProviderName();
  const apiKey = getApiKey();

  if (!symbol) {
    return buildUnavailablePayload({ symbol: null, provider, configured: Boolean(apiKey) });
  }

  if (!apiKey) {
    return buildUnavailablePayload({ symbol, provider, configured: false });
  }

  const now = Date.now();
  const ttlMs = getCacheTtlMs();
  const cached = quoteCache.get(symbol);

  if (cached && cached.expiresAtMs > now) {
    return {
      configured: true,
      available: true,
      source: 'CACHED',
      provider: cached.provider,
      symbol,
      price: cached.price,
      bid: cached.bid,
      ask: cached.ask,
      hasBidAskSpread: cached.hasBidAskSpread,
      fetchedAt: cached.fetchedAt,
      expiresAt: new Date(cached.expiresAtMs).toISOString(),
    };
  }

  if (pendingRequests.has(symbol)) {
    return pendingRequests.get(symbol);
  }

  const requestPromise = (async () => {
    try {
      const providerSymbol = mapSymbolForProvider(symbol, provider);
      if (!providerSymbol) {
        return buildUnavailablePayload({ symbol, provider, configured: true });
      }

      if (provider !== 'twelvedata') {
        return buildUnavailablePayload({ symbol, provider, configured: true });
      }

      const data = await fetchFromTwelveData(providerSymbol, apiKey);
      const numericPrice = Number(data?.price);
      const rawBid = Number(data?.bid);
      const rawAsk = Number(data?.ask);
      const hasBidAskSpread = Number.isFinite(rawBid) && rawBid > 0 && Number.isFinite(rawAsk) && rawAsk > 0 && rawAsk >= rawBid;

      if (!data || data.status === 'error' || !Number.isFinite(numericPrice) || numericPrice <= 0) {
        throw new Error(data?.message || 'Invalid spot quote payload');
      }

      const fetchedAt = new Date().toISOString();
      const expiresAtMs = Date.now() + ttlMs;
      const entry = {
        provider,
        symbol,
        price: numericPrice,
        bid: hasBidAskSpread ? rawBid : null,
        ask: hasBidAskSpread ? rawAsk : null,
        hasBidAskSpread,
        fetchedAt,
        expiresAtMs,
      };
      quoteCache.set(symbol, entry);

      return {
        configured: true,
        available: true,
        source: 'LIVE',
        provider,
        symbol,
        price: numericPrice,
        bid: entry.bid,
        ask: entry.ask,
        hasBidAskSpread,
        fetchedAt,
        expiresAt: new Date(expiresAtMs).toISOString(),
      };
    } catch (error) {
      // Never log API keys or full request URLs
      console.warn(`[MarketDataService] Quote fetch failed for ${symbol} (${provider}): ${error?.message || 'unknown error'}`);

      if (cached) {
        return {
          configured: true,
          available: true,
          source: 'CACHED',
          provider: cached.provider,
          symbol,
          price: cached.price,
          bid: cached.bid,
          ask: cached.ask,
          hasBidAskSpread: cached.hasBidAskSpread,
          fetchedAt: cached.fetchedAt,
          expiresAt: new Date(cached.expiresAtMs).toISOString(),
        };
      }

      return buildUnavailablePayload({ symbol, provider, configured: true });
    } finally {
      pendingRequests.delete(symbol);
    }
  })();

  pendingRequests.set(symbol, requestPromise);
  return requestPromise;
}

function clearMarketDataCache() {
  quoteCache.clear();
  pendingRequests.clear();
}

function _setHttpFetcherForTest(fetcherFn) {
  customHttpFetcher = fetcherFn || null;
}

module.exports = {
  normalizeSymbol,
  mapSymbolForProvider,
  isMarketDataConfigured,
  getSpotQuote,
  clearMarketDataCache,
  _setHttpFetcherForTest,
};
