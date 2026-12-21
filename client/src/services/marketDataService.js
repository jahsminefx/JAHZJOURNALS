/**
 * Market Data Service for JAHZJOURNALS Risk Calculator
 * Honestly distinguishes real backend-fetched LIVE/CACHED quotes from static REFERENCE presets.
 * Never labels hardcoded sample prices as LIVE market data.
 */

import { INSTRUMENT_SPECS, normalizeSymbol } from '../config/instrumentSpecs.js';

export const MARKET_DATA_STATUS = {
  LIVE: 'LIVE',
  CACHED: 'CACHED',
  REFERENCE: 'REFERENCE',
  MANUAL: 'MANUAL',
  UNAVAILABLE: 'UNAVAILABLE',
};

// Populated ONLY when the backend returns a real quote from GET /api/market-data/quote
const LIVE_QUOTE_CACHE = new Map();
let marketDataConfigured = null;

export function hydrateLiveMarketQuote(pairSymbol, quote) {
  const key = normalizeSymbol(pairSymbol);
  if (!key || !quote || !quote.available || !(Number(quote.price) > 0)) return null;
  const price = Number(quote.price);
  const rawBid = Number(quote.bid);
  const rawAsk = Number(quote.ask);
  const hasBidAskSpread = Boolean(
    quote.hasBidAskSpread !== false &&
    Number.isFinite(rawBid) && rawBid > 0 &&
    Number.isFinite(rawAsk) && rawAsk > 0 &&
    rawAsk >= rawBid
  );
  const entry = {
    symbol: key,
    price,
    bid: hasBidAskSpread ? rawBid : null,
    ask: hasBidAskSpread ? rawAsk : null,
    mid: price,
    hasBidAskSpread,
    spreadPips: Number(quote.spreadPips) >= 0 ? Number(quote.spreadPips) : 0,
    timestamp: quote.fetchedAt || new Date().toISOString(),
    source: quote.source === MARKET_DATA_STATUS.LIVE ? MARKET_DATA_STATUS.LIVE : MARKET_DATA_STATUS.CACHED,
    provider: quote.provider || 'Market Feed',
    configured: true,
    available: true,
  };
  LIVE_QUOTE_CACHE.set(key, entry);
  marketDataConfigured = true;
  return entry;
}

export function clearLiveMarketQuotes() {
  LIVE_QUOTE_CACHE.clear();
  marketDataConfigured = null;
}

export function isLiveMarketDataConfigured() {
  return marketDataConfigured === true;
}

/**
 * Probes GET /api/market-data/quote for a real spot price.
 * Returns { configured: boolean, available: boolean, ... } cleanly when unconfigured.
 */
export async function fetchLiveMarketQuote(pairSymbol) {
  const key = normalizeSymbol(pairSymbol);
  if (!key) {
    return getMarketData(pairSymbol);
  }
  try {
    const { default: api } = await import('../utils/api.js');
    const response = await api.get(`/market-data/quote?symbol=${encodeURIComponent(key)}`);
    const data = response?.data;
    if (data && data.configured === false) {
      marketDataConfigured = false;
      return {
        ...getMarketData(key),
        configured: false,
        available: false,
      };
    }
    if (data && data.available && Number(data.price) > 0) {
      const hydrated = hydrateLiveMarketQuote(key, data);
      return {
        ...hydrated,
        statusMessage: hydrated.source === MARKET_DATA_STATUS.LIVE
          ? 'Live market quote loaded.'
          : 'Cached market quote loaded.',
      };
    }
    marketDataConfigured = Boolean(data?.configured);
    return {
      ...getMarketData(key),
      configured: Boolean(data?.configured),
      available: false,
    };
  } catch {
    return {
      ...getMarketData(key),
      configured: Boolean(marketDataConfigured),
      available: false,
    };
  }
}

/**
 * Synchronous lookup:
 *   1. Real hydrated LIVE/CACHED quote from backend API (if MARKET_DATA_API_KEY is active)
 *   2. Static REFERENCE sample price from INSTRUMENT_SPECS (never labeled LIVE)
 *   3. UNAVAILABLE for unknown symbols
 */
export const getMarketData = (pairSymbol) => {
  if (!pairSymbol) {
    return {
      symbol: 'EURUSD',
      bid: null,
      ask: null,
      mid: null,
      spreadPips: 0,
      timestamp: null,
      source: MARKET_DATA_STATUS.UNAVAILABLE,
      provider: 'None',
      configured: Boolean(marketDataConfigured),
      available: false,
      statusMessage: 'Enter entry price manually.',
    };
  }

  const key = normalizeSymbol(pairSymbol);

  if (LIVE_QUOTE_CACHE.has(key)) {
    const cached = LIVE_QUOTE_CACHE.get(key);
    return {
      ...cached,
      statusMessage: cached.source === MARKET_DATA_STATUS.LIVE
        ? 'Live market quote.'
        : 'Cached market quote.',
    };
  }

  if (INSTRUMENT_SPECS[key]) {
    const spec = INSTRUMENT_SPECS[key];
    const ref = spec.referencePrice;
    return {
      symbol: key,
      bid: ref,
      ask: ref,
      mid: ref,
      spreadPips: 0,
      timestamp: null,
      source: MARKET_DATA_STATUS.REFERENCE,
      provider: 'Reference Preset',
      configured: Boolean(marketDataConfigured),
      available: false,
      statusMessage: 'Manual entry mode — sample reference price shown. Verify price with your broker.',
    };
  }

  return {
    symbol: key,
    bid: null,
    ask: null,
    mid: null,
    spreadPips: 0,
    timestamp: null,
    source: MARKET_DATA_STATUS.UNAVAILABLE,
    provider: 'None',
    configured: Boolean(marketDataConfigured),
    available: false,
    statusMessage: 'Enter entry price manually for this symbol.',
  };
};

/**
 * Select price based on direction and price mode: 'ASK' | 'BID' | 'MID'
 */
export const resolveExecutionPrice = ({ marketData, direction = 'BUY', priceMode = 'DEFAULT' }) => {
  if (!marketData || !marketData.bid || !marketData.ask) return null;

  if (priceMode === 'ASK') return marketData.ask;
  if (priceMode === 'BID') return marketData.bid;
  if (priceMode === 'MID') return marketData.mid;

  return direction === 'BUY' ? marketData.ask : marketData.bid;
};
