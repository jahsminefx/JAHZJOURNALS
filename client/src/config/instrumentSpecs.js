/**
 * Centralized Instrument Specifications Model for JAHZJOURNALS Risk Calculator
 * Covers 56 built-in instruments across Forex Majors (7), Crosses (21), Exotics (5),
 * Metals (4), Global Indices (10), Crypto CFDs (6), and Energy/Commodities (3),
 * plus broker alias normalization and Custom Symbol override support.
 */

export const ASSET_CLASSES = {
  FOREX: 'FOREX',
  METALS: 'METALS',
  INDICES: 'INDICES',
  CRYPTO: 'CRYPTO',
  ENERGY: 'ENERGY',
  CUSTOM: 'CUSTOM',
};

export const SPECIFICATION_SOURCES = {
  STANDARD: 'STANDARD',
  BROKER: 'BROKER',
  CUSTOM: 'CUSTOM',
};

export const INSTRUMENT_CATEGORIES = [
  { id: 'ALL', label: 'All' },
  { id: 'FOREX_MAJORS', label: 'Forex Majors' },
  { id: 'FOREX_CROSSES', label: 'Forex Crosses' },
  { id: 'FOREX_EXOTICS', label: 'Forex Exotics' },
  { id: ASSET_CLASSES.METALS, label: 'Metals' },
  { id: ASSET_CLASSES.INDICES, label: 'Indices' },
  { id: ASSET_CLASSES.CRYPTO, label: 'Crypto' },
  { id: ASSET_CLASSES.ENERGY, label: 'Energy' },
];

export const QUICK_PICK_SYMBOLS = ['EURUSD', 'GBPUSD', 'USDJPY', 'XAUUSD', 'NAS100', 'US30'];

export const SYMBOL_ALIASES = {
  USTEC: 'NAS100',
  NDX100: 'NAS100',
  NDX: 'NAS100',
  US100: 'NAS100',
  NASDAQ: 'NAS100',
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
  FTSE: 'UK100',
  CAC40: 'FRA40',
  N225: 'JP225',
  NIKKEI: 'JP225',
  ASX200: 'AUS200',
  HSI: 'HK50',
  GOLD: 'XAUUSD',
  SILVER: 'XAGUSD',
  PLATINUM: 'XPTUSD',
  WTI: 'USOIL',
  CL: 'USOIL',
  BRENT: 'UKOIL',
  XBRUSD: 'UKOIL',
  NGAS: 'NATGAS',
};

const makeFx = ({
  symbol,
  name,
  categoryGroup,
  baseCurrency,
  quoteCurrency,
  referencePrice,
  isJpy = false,
  isExotic = false,
  referenceSlPips = 20,
  referenceTpPips = 60,
  aliases = [],
}) => {
  const pipSize = isJpy ? 0.01 : 0.0001;
  const tickSize = isJpy ? 0.001 : 0.00001;
  const contractSize = 100000;
  return {
    symbol,
    displayName: `${baseCurrency}/${quoteCurrency}`,
    name,
    assetClass: ASSET_CLASSES.FOREX,
    categoryGroup,
    baseCurrency,
    quoteCurrency,
    pipSize,
    tickSize,
    contractSize,
    pipValue: contractSize * pipSize,
    tickValue: contractSize * tickSize,
    lotStep: 0.01,
    minLot: 0.01,
    maxLot: isExotic ? 50.0 : 100.0,
    pricePrecision: isJpy ? 3 : 5,
    decimals: isJpy ? 3 : 5,
    volumePrecision: 2,
    unitsPerLot: contractSize,
    referencePrice,
    referenceSlPips,
    referenceTpPips,
    aliases,
    specificationSource: SPECIFICATION_SOURCES.STANDARD,
  };
};

const makeNonFx = ({
  symbol,
  displayName,
  name,
  assetClass,
  baseCurrency,
  quoteCurrency = 'USD',
  pipSize,
  tickSize,
  contractSize,
  pricePrecision,
  referencePrice,
  referenceSlPips,
  referenceTpPips,
  maxLot = 100.0,
  aliases = [],
  note,
}) => ({
  symbol,
  displayName,
  name,
  assetClass,
  categoryGroup: assetClass,
  baseCurrency,
  quoteCurrency,
  pipSize,
  tickSize,
  contractSize,
  pipValue: contractSize * pipSize,
  tickValue: contractSize * tickSize,
  lotStep: 0.01,
  minLot: 0.01,
  maxLot,
  pricePrecision,
  decimals: pricePrecision,
  volumePrecision: 2,
  unitsPerLot: contractSize,
  referencePrice,
  referenceSlPips,
  referenceTpPips,
  aliases,
  ...(note ? { note } : {}),
  specificationSource: SPECIFICATION_SOURCES.STANDARD,
});

export const INSTRUMENT_SPECS = {
  // ===== 7 Forex Majors =====
  EURUSD: makeFx({ symbol: 'EURUSD', name: 'Euro / US Dollar', categoryGroup: 'FOREX_MAJORS', baseCurrency: 'EUR', quoteCurrency: 'USD', referencePrice: 1.0850 }),
  GBPUSD: makeFx({ symbol: 'GBPUSD', name: 'British Pound / US Dollar', categoryGroup: 'FOREX_MAJORS', baseCurrency: 'GBP', quoteCurrency: 'USD', referencePrice: 1.2700 }),
  USDJPY: makeFx({ symbol: 'USDJPY', name: 'US Dollar / Japanese Yen', categoryGroup: 'FOREX_MAJORS', baseCurrency: 'USD', quoteCurrency: 'JPY', referencePrice: 152.50, isJpy: true, referenceSlPips: 30, referenceTpPips: 90 }),
  USDCHF: makeFx({ symbol: 'USDCHF', name: 'US Dollar / Swiss Franc', categoryGroup: 'FOREX_MAJORS', baseCurrency: 'USD', quoteCurrency: 'CHF', referencePrice: 0.8850 }),
  USDCAD: makeFx({ symbol: 'USDCAD', name: 'US Dollar / Canadian Dollar', categoryGroup: 'FOREX_MAJORS', baseCurrency: 'USD', quoteCurrency: 'CAD', referencePrice: 1.3800 }),
  AUDUSD: makeFx({ symbol: 'AUDUSD', name: 'Australian Dollar / US Dollar', categoryGroup: 'FOREX_MAJORS', baseCurrency: 'AUD', quoteCurrency: 'USD', referencePrice: 0.6550 }),
  NZDUSD: makeFx({ symbol: 'NZDUSD', name: 'New Zealand Dollar / US Dollar', categoryGroup: 'FOREX_MAJORS', baseCurrency: 'NZD', quoteCurrency: 'USD', referencePrice: 0.6000 }),

  // ===== 21 Forex Crosses (completing all 28 standard major/minor pairs) =====
  EURGBP: makeFx({ symbol: 'EURGBP', name: 'Euro / British Pound', categoryGroup: 'FOREX_CROSSES', baseCurrency: 'EUR', quoteCurrency: 'GBP', referencePrice: 0.8550, referenceSlPips: 15, referenceTpPips: 45 }),
  EURJPY: makeFx({ symbol: 'EURJPY', name: 'Euro / Japanese Yen', categoryGroup: 'FOREX_CROSSES', baseCurrency: 'EUR', quoteCurrency: 'JPY', referencePrice: 165.50, isJpy: true, referenceSlPips: 35, referenceTpPips: 105 }),
  EURCHF: makeFx({ symbol: 'EURCHF', name: 'Euro / Swiss Franc', categoryGroup: 'FOREX_CROSSES', baseCurrency: 'EUR', quoteCurrency: 'CHF', referencePrice: 0.9600 }),
  EURCAD: makeFx({ symbol: 'EURCAD', name: 'Euro / Canadian Dollar', categoryGroup: 'FOREX_CROSSES', baseCurrency: 'EUR', quoteCurrency: 'CAD', referencePrice: 1.4950, referenceSlPips: 25, referenceTpPips: 75 }),
  EURAUD: makeFx({ symbol: 'EURAUD', name: 'Euro / Australian Dollar', categoryGroup: 'FOREX_CROSSES', baseCurrency: 'EUR', quoteCurrency: 'AUD', referencePrice: 1.6550, referenceSlPips: 30, referenceTpPips: 90 }),
  EURNZD: makeFx({ symbol: 'EURNZD', name: 'Euro / New Zealand Dollar', categoryGroup: 'FOREX_CROSSES', baseCurrency: 'EUR', quoteCurrency: 'NZD', referencePrice: 1.8050, referenceSlPips: 35, referenceTpPips: 105 }),
  GBPJPY: makeFx({ symbol: 'GBPJPY', name: 'British Pound / Japanese Yen', categoryGroup: 'FOREX_CROSSES', baseCurrency: 'GBP', quoteCurrency: 'JPY', referencePrice: 193.50, isJpy: true, referenceSlPips: 40, referenceTpPips: 120, aliases: ['GJ'] }),
  GBPCHF: makeFx({ symbol: 'GBPCHF', name: 'British Pound / Swiss Franc', categoryGroup: 'FOREX_CROSSES', baseCurrency: 'GBP', quoteCurrency: 'CHF', referencePrice: 1.1250, referenceSlPips: 25, referenceTpPips: 75 }),
  GBPCAD: makeFx({ symbol: 'GBPCAD', name: 'British Pound / Canadian Dollar', categoryGroup: 'FOREX_CROSSES', baseCurrency: 'GBP', quoteCurrency: 'CAD', referencePrice: 1.7500, referenceSlPips: 30, referenceTpPips: 90 }),
  GBPAUD: makeFx({ symbol: 'GBPAUD', name: 'British Pound / Australian Dollar', categoryGroup: 'FOREX_CROSSES', baseCurrency: 'GBP', quoteCurrency: 'AUD', referencePrice: 1.9350, referenceSlPips: 35, referenceTpPips: 105 }),
  GBPNZD: makeFx({ symbol: 'GBPNZD', name: 'British Pound / New Zealand Dollar', categoryGroup: 'FOREX_CROSSES', baseCurrency: 'GBP', quoteCurrency: 'NZD', referencePrice: 2.1100, referenceSlPips: 40, referenceTpPips: 120 }),
  AUDJPY: makeFx({ symbol: 'AUDJPY', name: 'Australian Dollar / Japanese Yen', categoryGroup: 'FOREX_CROSSES', baseCurrency: 'AUD', quoteCurrency: 'JPY', referencePrice: 99.80, isJpy: true, referenceSlPips: 30, referenceTpPips: 90 }),
  AUDCHF: makeFx({ symbol: 'AUDCHF', name: 'Australian Dollar / Swiss Franc', categoryGroup: 'FOREX_CROSSES', baseCurrency: 'AUD', quoteCurrency: 'CHF', referencePrice: 0.5800 }),
  AUDCAD: makeFx({ symbol: 'AUDCAD', name: 'Australian Dollar / Canadian Dollar', categoryGroup: 'FOREX_CROSSES', baseCurrency: 'AUD', quoteCurrency: 'CAD', referencePrice: 0.9050 }),
  AUDNZD: makeFx({ symbol: 'AUDNZD', name: 'Australian Dollar / New Zealand Dollar', categoryGroup: 'FOREX_CROSSES', baseCurrency: 'AUD', quoteCurrency: 'NZD', referencePrice: 1.0920 }),
  NZDJPY: makeFx({ symbol: 'NZDJPY', name: 'New Zealand Dollar / Japanese Yen', categoryGroup: 'FOREX_CROSSES', baseCurrency: 'NZD', quoteCurrency: 'JPY', referencePrice: 91.50, isJpy: true, referenceSlPips: 30, referenceTpPips: 90 }),
  NZDCHF: makeFx({ symbol: 'NZDCHF', name: 'New Zealand Dollar / Swiss Franc', categoryGroup: 'FOREX_CROSSES', baseCurrency: 'NZD', quoteCurrency: 'CHF', referencePrice: 0.5310 }),
  NZDCAD: makeFx({ symbol: 'NZDCAD', name: 'New Zealand Dollar / Canadian Dollar', categoryGroup: 'FOREX_CROSSES', baseCurrency: 'NZD', quoteCurrency: 'CAD', referencePrice: 0.8280 }),
  CADJPY: makeFx({ symbol: 'CADJPY', name: 'Canadian Dollar / Japanese Yen', categoryGroup: 'FOREX_CROSSES', baseCurrency: 'CAD', quoteCurrency: 'JPY', referencePrice: 110.50, isJpy: true, referenceSlPips: 30, referenceTpPips: 90 }),
  CADCHF: makeFx({ symbol: 'CADCHF', name: 'Canadian Dollar / Swiss Franc', categoryGroup: 'FOREX_CROSSES', baseCurrency: 'CAD', quoteCurrency: 'CHF', referencePrice: 0.6410 }),
  CHFJPY: makeFx({ symbol: 'CHFJPY', name: 'Swiss Franc / Japanese Yen', categoryGroup: 'FOREX_CROSSES', baseCurrency: 'CHF', quoteCurrency: 'JPY', referencePrice: 172.30, isJpy: true, referenceSlPips: 35, referenceTpPips: 105 }),

  // ===== 5 Forex Exotics =====
  USDZAR: makeFx({ symbol: 'USDZAR', name: 'US Dollar / South African Rand', categoryGroup: 'FOREX_EXOTICS', baseCurrency: 'USD', quoteCurrency: 'ZAR', referencePrice: 18.2000, isExotic: true, referenceSlPips: 500, referenceTpPips: 1500 }),
  USDMXN: makeFx({ symbol: 'USDMXN', name: 'US Dollar / Mexican Peso', categoryGroup: 'FOREX_EXOTICS', baseCurrency: 'USD', quoteCurrency: 'MXN', referencePrice: 19.8000, isExotic: true, referenceSlPips: 500, referenceTpPips: 1500 }),
  USDTRY: makeFx({ symbol: 'USDTRY', name: 'US Dollar / Turkish Lira', categoryGroup: 'FOREX_EXOTICS', baseCurrency: 'USD', quoteCurrency: 'TRY', referencePrice: 34.5000, isExotic: true, referenceSlPips: 500, referenceTpPips: 1500 }),
  USDSEK: makeFx({ symbol: 'USDSEK', name: 'US Dollar / Swedish Krona', categoryGroup: 'FOREX_EXOTICS', baseCurrency: 'USD', quoteCurrency: 'SEK', referencePrice: 10.6500, isExotic: true, referenceSlPips: 250, referenceTpPips: 750 }),
  USDSGD: makeFx({ symbol: 'USDSGD', name: 'US Dollar / Singapore Dollar', categoryGroup: 'FOREX_EXOTICS', baseCurrency: 'USD', quoteCurrency: 'SGD', referencePrice: 1.3400, isExotic: true, referenceSlPips: 25, referenceTpPips: 75 }),

  // ===== 4 Precious Metals =====
  XAUUSD: makeNonFx({ symbol: 'XAUUSD', displayName: 'XAU/USD (Gold)', name: 'Gold / US Dollar', assetClass: ASSET_CLASSES.METALS, baseCurrency: 'XAU', quoteCurrency: 'USD', pipSize: 0.10, tickSize: 0.01, contractSize: 100, pricePrecision: 2, referencePrice: 2650.00, referenceSlPips: 50, referenceTpPips: 150, aliases: ['GOLD'], note: 'Standard contract: 1 lot = 100 oz Gold.' }),
  XAGUSD: makeNonFx({ symbol: 'XAGUSD', displayName: 'XAG/USD (Silver)', name: 'Silver / US Dollar', assetClass: ASSET_CLASSES.METALS, baseCurrency: 'XAG', quoteCurrency: 'USD', pipSize: 0.01, tickSize: 0.001, contractSize: 5000, pricePrecision: 3, referencePrice: 31.200, referenceSlPips: 30, referenceTpPips: 90, maxLot: 50.0, aliases: ['SILVER'], note: 'Standard contract: 1 lot = 5,000 oz Silver.' }),
  XAUEUR: makeNonFx({ symbol: 'XAUEUR', displayName: 'XAU/EUR (Gold Euro)', name: 'Gold / Euro', assetClass: ASSET_CLASSES.METALS, baseCurrency: 'XAU', quoteCurrency: 'EUR', pipSize: 0.10, tickSize: 0.01, contractSize: 100, pricePrecision: 2, referencePrice: 2440.00, referenceSlPips: 50, referenceTpPips: 150 }),
  XPTUSD: makeNonFx({ symbol: 'XPTUSD', displayName: 'XPT/USD (Platinum)', name: 'Platinum / US Dollar', assetClass: ASSET_CLASSES.METALS, baseCurrency: 'XPT', quoteCurrency: 'USD', pipSize: 0.10, tickSize: 0.01, contractSize: 100, pricePrecision: 2, referencePrice: 980.00, referenceSlPips: 40, referenceTpPips: 120, maxLot: 50.0, aliases: ['PLATINUM'] }),

  // ===== 10 Global Equity Indices =====
  NAS100: makeNonFx({ symbol: 'NAS100', displayName: 'NAS100 / US Tech 100', name: 'Nasdaq 100 Index', assetClass: ASSET_CLASSES.INDICES, baseCurrency: 'USD', quoteCurrency: 'USD', pipSize: 1.0, tickSize: 0.1, contractSize: 1, pricePrecision: 1, referencePrice: 20500.0, referenceSlPips: 50, referenceTpPips: 150, maxLot: 500.0, aliases: ['USTEC', 'NDX100', 'NDX', 'US100', 'NASDAQ'], note: '1 contract = $1 per index point move.' }),
  US30: makeNonFx({ symbol: 'US30', displayName: 'US30 / Dow Jones 30', name: 'Dow Jones Industrial Average', assetClass: ASSET_CLASSES.INDICES, baseCurrency: 'USD', quoteCurrency: 'USD', pipSize: 1.0, tickSize: 1.0, contractSize: 1, pricePrecision: 1, referencePrice: 43000.0, referenceSlPips: 100, referenceTpPips: 300, maxLot: 500.0, aliases: ['DJ30', 'WS30', 'DOW'] }),
  SPX500: makeNonFx({ symbol: 'SPX500', displayName: 'SPX500 / S&P 500', name: 'S&P 500 Index', assetClass: ASSET_CLASSES.INDICES, baseCurrency: 'USD', quoteCurrency: 'USD', pipSize: 1.0, tickSize: 0.1, contractSize: 1, pricePrecision: 1, referencePrice: 5900.0, referenceSlPips: 20, referenceTpPips: 60, maxLot: 500.0, aliases: ['US500', 'SP500', 'SPX'] }),
  US2000: makeNonFx({ symbol: 'US2000', displayName: 'US2000 / Russell 2000', name: 'Russell 2000 Index', assetClass: ASSET_CLASSES.INDICES, baseCurrency: 'USD', quoteCurrency: 'USD', pipSize: 1.0, tickSize: 0.1, contractSize: 1, pricePrecision: 1, referencePrice: 2250.0, referenceSlPips: 20, referenceTpPips: 60, maxLot: 500.0 }),
  GER40: makeNonFx({ symbol: 'GER40', displayName: 'GER40 / DAX 40', name: 'Germany DAX 40 Index', assetClass: ASSET_CLASSES.INDICES, baseCurrency: 'EUR', quoteCurrency: 'EUR', pipSize: 1.0, tickSize: 0.1, contractSize: 1, pricePrecision: 1, referencePrice: 19400.0, referenceSlPips: 50, referenceTpPips: 150, maxLot: 500.0, aliases: ['DE40', 'DE30', 'GER30', 'DAX', 'DAX40'], note: 'Quoted in EUR. Auto-converted to account currency.' }),
  UK100: makeNonFx({ symbol: 'UK100', displayName: 'UK100 / FTSE 100', name: 'UK FTSE 100 Index', assetClass: ASSET_CLASSES.INDICES, baseCurrency: 'GBP', quoteCurrency: 'GBP', pipSize: 1.0, tickSize: 0.1, contractSize: 1, pricePrecision: 1, referencePrice: 8250.0, referenceSlPips: 25, referenceTpPips: 75, maxLot: 500.0, aliases: ['FTSE100', 'FTSE'], note: 'Quoted in GBP. Auto-converted to account currency.' }),
  FRA40: makeNonFx({ symbol: 'FRA40', displayName: 'FRA40 / CAC 40', name: 'France CAC 40 Index', assetClass: ASSET_CLASSES.INDICES, baseCurrency: 'EUR', quoteCurrency: 'EUR', pipSize: 1.0, tickSize: 0.1, contractSize: 1, pricePrecision: 1, referencePrice: 7450.0, referenceSlPips: 25, referenceTpPips: 75, maxLot: 500.0, aliases: ['CAC40'], note: 'Quoted in EUR. Auto-converted to account currency.' }),
  JP225: makeNonFx({ symbol: 'JP225', displayName: 'JP225 / Nikkei 225', name: 'Japan Nikkei 225 Index', assetClass: ASSET_CLASSES.INDICES, baseCurrency: 'JPY', quoteCurrency: 'JPY', pipSize: 1.0, tickSize: 1.0, contractSize: 1, pricePrecision: 1, referencePrice: 38900.0, referenceSlPips: 150, referenceTpPips: 450, maxLot: 500.0, aliases: ['N225', 'NIKKEI'], note: 'Quoted in JPY. Auto-converted to account currency.' }),
  AUS200: makeNonFx({ symbol: 'AUS200', displayName: 'AUS200 / ASX 200', name: 'Australia ASX 200 Index', assetClass: ASSET_CLASSES.INDICES, baseCurrency: 'AUD', quoteCurrency: 'AUD', pipSize: 1.0, tickSize: 0.1, contractSize: 1, pricePrecision: 1, referencePrice: 8200.0, referenceSlPips: 25, referenceTpPips: 75, maxLot: 500.0, aliases: ['ASX200'], note: 'Quoted in AUD. Auto-converted to account currency.' }),
  HK50: makeNonFx({ symbol: 'HK50', displayName: 'HK50 / Hang Seng 50', name: 'Hong Kong Hang Seng 50', assetClass: ASSET_CLASSES.INDICES, baseCurrency: 'HKD', quoteCurrency: 'HKD', pipSize: 1.0, tickSize: 1.0, contractSize: 1, pricePrecision: 1, referencePrice: 20400.0, referenceSlPips: 100, referenceTpPips: 300, maxLot: 500.0, aliases: ['HSI'], note: 'Quoted in HKD. Auto-converted to account currency.' }),

  // ===== 6 Crypto CFDs =====
  BTCUSD: makeNonFx({ symbol: 'BTCUSD', displayName: 'BTC/USD (Bitcoin)', name: 'Bitcoin / US Dollar', assetClass: ASSET_CLASSES.CRYPTO, baseCurrency: 'BTC', quoteCurrency: 'USD', pipSize: 1.0, tickSize: 0.01, contractSize: 1, pricePrecision: 2, referencePrice: 90000.00, referenceSlPips: 1000, referenceTpPips: 3000 }),
  ETHUSD: makeNonFx({ symbol: 'ETHUSD', displayName: 'ETH/USD (Ethereum)', name: 'Ethereum / US Dollar', assetClass: ASSET_CLASSES.CRYPTO, baseCurrency: 'ETH', quoteCurrency: 'USD', pipSize: 0.1, tickSize: 0.01, contractSize: 1, pricePrecision: 2, referencePrice: 3100.00, referenceSlPips: 500, referenceTpPips: 1500 }),
  SOLUSD: makeNonFx({ symbol: 'SOLUSD', displayName: 'SOL/USD (Solana)', name: 'Solana / US Dollar', assetClass: ASSET_CLASSES.CRYPTO, baseCurrency: 'SOL', quoteCurrency: 'USD', pipSize: 0.01, tickSize: 0.01, contractSize: 1, pricePrecision: 2, referencePrice: 210.00, referenceSlPips: 500, referenceTpPips: 1500 }),
  XRPUSD: makeNonFx({ symbol: 'XRPUSD', displayName: 'XRP/USD (Ripple)', name: 'Ripple / US Dollar', assetClass: ASSET_CLASSES.CRYPTO, baseCurrency: 'XRP', quoteCurrency: 'USD', pipSize: 0.001, tickSize: 0.0001, contractSize: 1000, pricePrecision: 4, referencePrice: 1.1500, referenceSlPips: 50, referenceTpPips: 150 }),
  LTCUSD: makeNonFx({ symbol: 'LTCUSD', displayName: 'LTC/USD (Litecoin)', name: 'Litecoin / US Dollar', assetClass: ASSET_CLASSES.CRYPTO, baseCurrency: 'LTC', quoteCurrency: 'USD', pipSize: 0.01, tickSize: 0.01, contractSize: 1, pricePrecision: 2, referencePrice: 85.00, referenceSlPips: 300, referenceTpPips: 900 }),
  BNBUSD: makeNonFx({ symbol: 'BNBUSD', displayName: 'BNB/USD (BNB)', name: 'BNB / US Dollar', assetClass: ASSET_CLASSES.CRYPTO, baseCurrency: 'BNB', quoteCurrency: 'USD', pipSize: 0.01, tickSize: 0.01, contractSize: 1, pricePrecision: 2, referencePrice: 620.00, referenceSlPips: 1000, referenceTpPips: 3000 }),

  // ===== 3 Energy / Commodities =====
  USOIL: makeNonFx({ symbol: 'USOIL', displayName: 'USOIL (WTI Crude)', name: 'WTI Crude Oil', assetClass: ASSET_CLASSES.ENERGY, baseCurrency: 'USD', quoteCurrency: 'USD', pipSize: 0.01, tickSize: 0.01, contractSize: 1000, pricePrecision: 2, referencePrice: 70.00, referenceSlPips: 50, referenceTpPips: 150, aliases: ['WTI', 'CL'] }),
  UKOIL: makeNonFx({ symbol: 'UKOIL', displayName: 'UKOIL (Brent Crude)', name: 'Brent Crude Oil', assetClass: ASSET_CLASSES.ENERGY, baseCurrency: 'USD', quoteCurrency: 'USD', pipSize: 0.01, tickSize: 0.01, contractSize: 1000, pricePrecision: 2, referencePrice: 74.00, referenceSlPips: 50, referenceTpPips: 150, aliases: ['BRENT', 'XBRUSD'] }),
  NATGAS: makeNonFx({ symbol: 'NATGAS', displayName: 'NATGAS (Natural Gas)', name: 'Natural Gas', assetClass: ASSET_CLASSES.ENERGY, baseCurrency: 'USD', quoteCurrency: 'USD', pipSize: 0.001, tickSize: 0.001, contractSize: 10000, pricePrecision: 3, referencePrice: 2.950, referenceSlPips: 50, referenceTpPips: 150, aliases: ['NGAS'] }),
};

export const BUILT_IN_INSTRUMENT_LIST = Object.values(INSTRUMENT_SPECS);

export function normalizeSymbol(pairSymbol) {
  if (!pairSymbol) return '';
  const raw = String(pairSymbol).trim().toUpperCase();
  const stripped = raw.replace(/(\.MICRO|\.MIN|\.STD|\.RAW|\.PRO|\.ECN|\.M|\.I|\.C|#|\+)$/i, '');
  const clean = stripped.replace(/[^A-Z0-9]/g, '');
  if (INSTRUMENT_SPECS[clean]) return clean;
  if (SYMBOL_ALIASES[clean]) return SYMBOL_ALIASES[clean];

  // Stem-verified single-character broker suffix stripping (e.g. EURUSDm, XAUUSDm, GBPUSDc, EURUSDi)
  if (clean.length >= 4 && /[MCIE]$/.test(clean)) {
    const stem = clean.slice(0, -1);
    if (INSTRUMENT_SPECS[stem]) return stem;
    if (SYMBOL_ALIASES[stem]) return SYMBOL_ALIASES[stem];
  }
  return clean;
}

/**
 * Returns spec for a built-in symbol, alias, heuristic fallback, or custom symbol override.
 */
export const getInstrumentSpec = (pairSymbol, customOverride = null) => {
  if (!pairSymbol) {
    const base = { ...INSTRUMENT_SPECS.EURUSD };
    return customOverride ? applyOverride(base, customOverride) : base;
  }

  const normalized = normalizeSymbol(pairSymbol);

  let baseSpec = null;
  if (INSTRUMENT_SPECS[normalized]) {
    baseSpec = { ...INSTRUMENT_SPECS[normalized] };
  } else if (normalized.includes('JPY')) {
    baseSpec = {
      symbol: normalized,
      name: pairSymbol,
      displayName: pairSymbol,
      assetClass: ASSET_CLASSES.FOREX,
      categoryGroup: 'FOREX_CROSSES',
      baseCurrency: normalized.replace('JPY', '') || 'USD',
      quoteCurrency: 'JPY',
      pipSize: 0.01,
      tickSize: 0.001,
      contractSize: 100000,
      pipValue: 1000.0,
      tickValue: 100.0,
      lotStep: 0.01,
      minLot: 0.01,
      maxLot: 100.0,
      pricePrecision: 3,
      decimals: 3,
      volumePrecision: 2,
      unitsPerLot: 100000,
      referencePrice: 150.0,
      referenceSlPips: 30,
      referenceTpPips: 90,
      specificationSource: SPECIFICATION_SOURCES.STANDARD,
    };
  } else if (normalized.includes('XAU') || normalized.includes('GOLD')) {
    baseSpec = { ...INSTRUMENT_SPECS.XAUUSD, symbol: normalized };
  } else if (normalized.includes('NAS') || normalized.includes('US30') || normalized.includes('SPX')) {
    baseSpec = {
      symbol: normalized,
      name: pairSymbol,
      displayName: pairSymbol,
      assetClass: ASSET_CLASSES.INDICES,
      categoryGroup: ASSET_CLASSES.INDICES,
      baseCurrency: 'USD',
      quoteCurrency: 'USD',
      pipSize: 1.0,
      tickSize: 0.1,
      contractSize: 1,
      pipValue: 1.0,
      tickValue: 0.1,
      lotStep: 0.01,
      minLot: 0.01,
      maxLot: 500.0,
      pricePrecision: 1,
      decimals: 1,
      volumePrecision: 2,
      unitsPerLot: 1,
      referencePrice: 10000.0,
      referenceSlPips: 50,
      referenceTpPips: 150,
      specificationSource: SPECIFICATION_SOURCES.STANDARD,
    };
  } else {
    baseSpec = {
      symbol: normalized,
      name: pairSymbol,
      displayName: String(pairSymbol).toUpperCase(),
      assetClass: customOverride?.customSymbol ? ASSET_CLASSES.CUSTOM : ASSET_CLASSES.FOREX,
      categoryGroup: customOverride?.customSymbol ? ASSET_CLASSES.CUSTOM : 'FOREX_EXOTICS',
      baseCurrency: normalized.length === 6 ? normalized.slice(0, 3) : normalized,
      quoteCurrency: normalized.length === 6 ? normalized.slice(3, 6) : 'USD',
      pipSize: 0.0001,
      tickSize: 0.00001,
      contractSize: 100000,
      pipValue: 10.0,
      tickValue: 1.0,
      lotStep: 0.01,
      minLot: 0.01,
      maxLot: 100.0,
      pricePrecision: 5,
      decimals: 5,
      volumePrecision: 2,
      unitsPerLot: 100000,
      referencePrice: 1.0,
      referenceSlPips: 20,
      referenceTpPips: 60,
      specificationSource: SPECIFICATION_SOURCES.STANDARD,
    };
  }

  return customOverride ? applyOverride(baseSpec, customOverride) : baseSpec;
};

function applyOverride(baseSpec, override) {
  if (!override || typeof override !== 'object') return baseSpec;
  const merged = { ...baseSpec };
  if (override.quoteCurrency) merged.quoteCurrency = String(override.quoteCurrency).toUpperCase();
  if (override.contractSize > 0) merged.contractSize = Number(override.contractSize);
  if (override.pipSize > 0) merged.pipSize = Number(override.pipSize);
  if (override.tickSize > 0) merged.tickSize = Number(override.tickSize);
  if (override.lotStep > 0) merged.lotStep = Number(override.lotStep);
  if (override.minLot > 0) merged.minLot = Number(override.minLot);
  if (override.maxLot > 0) merged.maxLot = Number(override.maxLot);
  if (override.decimals !== undefined && override.decimals !== null && Number.isInteger(Number(override.decimals))) {
    merged.decimals = Number(override.decimals);
    merged.pricePrecision = Number(override.decimals);
  }
  merged.unitsPerLot = merged.contractSize;
  merged.pipValue = merged.contractSize * merged.pipSize;
  if (override.tickValue !== undefined && override.tickValue !== null && override.tickValue !== '' && Number(override.tickValue) > 0) {
    merged.tickValue = Number(override.tickValue);
  } else {
    merged.tickValue = merged.contractSize * merged.tickSize;
  }
  merged.specificationSource = SPECIFICATION_SOURCES.CUSTOM;
  return merged;
}

/**
 * Generates coherent sample Entry / Stop Loss / Take Profit strings for a symbol & direction.
 */
export function getDefaultSetupPrices(symbol, direction = 'BUY') {
  const spec = getInstrumentSpec(symbol);
  const entry = spec.referencePrice || 1.0;
  const slDist = (spec.referenceSlPips || 20) * spec.pipSize;
  const tpDist = (spec.referenceTpPips || 60) * spec.pipSize;
  const prec = Math.min(Math.max(spec.pricePrecision ?? 5, 0), 6);

  const isBuy = String(direction || 'BUY').toUpperCase() === 'BUY';
  const sl = isBuy ? Math.max(entry - slDist, spec.pipSize) : entry + slDist;
  const tp = isBuy ? entry + tpDist : Math.max(entry - tpDist, spec.pipSize);

  return {
    entryPrice: entry.toFixed(prec),
    stopLoss: sl.toFixed(prec),
    takeProfit: tp.toFixed(prec),
  };
}

/**
 * Filters built-in instruments by search query (symbol, displayName, name, aliases) and category group.
 */
export function searchInstruments(query = '', categoryGroup = 'ALL') {
  const cleanQuery = String(query || '').trim().toLowerCase();
  const compactQuery = cleanQuery.replace(/[^a-z0-9]/g, '');

  return BUILT_IN_INSTRUMENT_LIST.filter((item) => {
    if (categoryGroup && categoryGroup !== 'ALL' && item.categoryGroup !== categoryGroup) {
      return false;
    }
    if (!cleanQuery) return true;

    const haystacks = [
      item.symbol.toLowerCase(),
      item.displayName.toLowerCase(),
      item.name.toLowerCase(),
      item.quoteCurrency.toLowerCase(),
      ...(item.aliases || []).map((a) => a.toLowerCase()),
    ];

    return haystacks.some((h) => h.includes(cleanQuery) || h.replace(/[^a-z0-9]/g, '').includes(compactQuery));
  });
}
