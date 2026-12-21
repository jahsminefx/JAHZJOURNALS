const makeFx = (symbol, displayName, baseCurrency, quoteCurrency, isJpy = false, isExotic = false) => ({
  symbol,
  displayName,
  assetClass: 'FOREX',
  decimalPlaces: isJpy ? 3 : 5,
  pipSize: isJpy ? 0.01 : 0.0001,
  tickSize: isJpy ? 0.001 : 0.00001,
  contractSize: 100000,
  baseCurrency,
  quoteCurrency,
  minimumLotSize: 0.01,
  maximumLotSize: isExotic ? 50 : 100,
  lotSizeStep: 0.01,
  calculationSupportStatus: isExotic ? 'BROKER_DEPENDENT' : 'VERIFIED',
});

const makeSpec = (spec) => ({
  minimumLotSize: 0.01,
  maximumLotSize: 100,
  lotSizeStep: 0.01,
  calculationSupportStatus: 'BROKER_DEPENDENT',
  ...spec,
});

const ALIAS_MAP = {
  USTEC: 'NAS100',
  NDX100: 'NAS100',
  US100: 'NAS100',
  US500: 'SPX500',
  SP500: 'SPX500',
  SPX: 'SPX500',
  DJ30: 'US30',
  WS30: 'US30',
  DE40: 'GER40',
  DE30: 'GER40',
  GER30: 'GER40',
  DAX: 'GER40',
  DAX40: 'GER40',
  FTSE100: 'UK100',
  CAC40: 'FRA40',
  N225: 'JP225',
  NIKKEI: 'JP225',
  GOLD: 'XAUUSD',
  SILVER: 'XAGUSD',
  PLATINUM: 'XPTUSD',
  WTI: 'USOIL',
  BRENT: 'UKOIL',
  XBRUSD: 'UKOIL',
  NGAS: 'NATGAS',
};

const instruments = {
  // 7 Forex Majors
  EURUSD: makeFx('EURUSD', 'Euro / US Dollar', 'EUR', 'USD'),
  GBPUSD: makeFx('GBPUSD', 'British Pound / US Dollar', 'GBP', 'USD'),
  USDJPY: makeFx('USDJPY', 'US Dollar / Japanese Yen', 'USD', 'JPY', true),
  USDCHF: makeFx('USDCHF', 'US Dollar / Swiss Franc', 'USD', 'CHF'),
  USDCAD: makeFx('USDCAD', 'US Dollar / Canadian Dollar', 'USD', 'CAD'),
  AUDUSD: makeFx('AUDUSD', 'Australian Dollar / US Dollar', 'AUD', 'USD'),
  NZDUSD: makeFx('NZDUSD', 'New Zealand Dollar / US Dollar', 'NZD', 'USD'),

  // 21 Forex Crosses
  EURGBP: makeFx('EURGBP', 'Euro / British Pound', 'EUR', 'GBP'),
  EURJPY: makeFx('EURJPY', 'Euro / Japanese Yen', 'EUR', 'JPY', true),
  EURCHF: makeFx('EURCHF', 'Euro / Swiss Franc', 'EUR', 'CHF'),
  EURCAD: makeFx('EURCAD', 'Euro / Canadian Dollar', 'EUR', 'CAD'),
  EURAUD: makeFx('EURAUD', 'Euro / Australian Dollar', 'EUR', 'AUD'),
  EURNZD: makeFx('EURNZD', 'Euro / New Zealand Dollar', 'EUR', 'NZD'),
  GBPJPY: makeFx('GBPJPY', 'British Pound / Japanese Yen', 'GBP', 'JPY', true),
  GBPCHF: makeFx('GBPCHF', 'British Pound / Swiss Franc', 'GBP', 'CHF'),
  GBPCAD: makeFx('GBPCAD', 'British Pound / Canadian Dollar', 'GBP', 'CAD'),
  GBPAUD: makeFx('GBPAUD', 'British Pound / Australian Dollar', 'GBP', 'AUD'),
  GBPNZD: makeFx('GBPNZD', 'British Pound / New Zealand Dollar', 'GBP', 'NZD'),
  AUDJPY: makeFx('AUDJPY', 'Australian Dollar / Japanese Yen', 'AUD', 'JPY', true),
  AUDCHF: makeFx('AUDCHF', 'Australian Dollar / Swiss Franc', 'AUD', 'CHF'),
  AUDCAD: makeFx('AUDCAD', 'Australian Dollar / Canadian Dollar', 'AUD', 'CAD'),
  AUDNZD: makeFx('AUDNZD', 'Australian Dollar / New Zealand Dollar', 'AUD', 'NZD'),
  NZDJPY: makeFx('NZDJPY', 'New Zealand Dollar / Japanese Yen', 'NZD', 'JPY', true),
  NZDCHF: makeFx('NZDCHF', 'New Zealand Dollar / Swiss Franc', 'NZD', 'CHF'),
  NZDCAD: makeFx('NZDCAD', 'New Zealand Dollar / Canadian Dollar', 'NZD', 'CAD'),
  CADJPY: makeFx('CADJPY', 'Canadian Dollar / Japanese Yen', 'CAD', 'JPY', true),
  CADCHF: makeFx('CADCHF', 'Canadian Dollar / Swiss Franc', 'CAD', 'CHF'),
  CHFJPY: makeFx('CHFJPY', 'Swiss Franc / Japanese Yen', 'CHF', 'JPY', true),

  // 5 Forex Exotics
  USDZAR: makeFx('USDZAR', 'US Dollar / South African Rand', 'USD', 'ZAR', false, true),
  USDMXN: makeFx('USDMXN', 'US Dollar / Mexican Peso', 'USD', 'MXN', false, true),
  USDTRY: makeFx('USDTRY', 'US Dollar / Turkish Lira', 'USD', 'TRY', false, true),
  USDSEK: makeFx('USDSEK', 'US Dollar / Swedish Krona', 'USD', 'SEK', false, true),
  USDSGD: makeFx('USDSGD', 'US Dollar / Singapore Dollar', 'USD', 'SGD', false, true),

  // 4 Metals
  XAUUSD: makeSpec({ symbol: 'XAUUSD', displayName: 'Gold / US Dollar', assetClass: 'METAL', decimalPlaces: 2, pipSize: 0.1, tickSize: 0.01, contractSize: 100, baseCurrency: 'XAU', quoteCurrency: 'USD', maximumLotSize: 50 }),
  XAGUSD: makeSpec({ symbol: 'XAGUSD', displayName: 'Silver / US Dollar', assetClass: 'METAL', decimalPlaces: 3, pipSize: 0.01, tickSize: 0.001, contractSize: 5000, baseCurrency: 'XAG', quoteCurrency: 'USD', maximumLotSize: 50 }),
  XAUEUR: makeSpec({ symbol: 'XAUEUR', displayName: 'Gold / Euro', assetClass: 'METAL', decimalPlaces: 2, pipSize: 0.1, tickSize: 0.01, contractSize: 100, baseCurrency: 'XAU', quoteCurrency: 'EUR', maximumLotSize: 50 }),
  XPTUSD: makeSpec({ symbol: 'XPTUSD', displayName: 'Platinum / US Dollar', assetClass: 'METAL', decimalPlaces: 2, pipSize: 0.1, tickSize: 0.01, contractSize: 100, baseCurrency: 'XPT', quoteCurrency: 'USD', maximumLotSize: 50 }),

  // 10 Indices
  NAS100: makeSpec({ symbol: 'NAS100', displayName: 'NAS100 / US Tech 100', assetClass: 'INDEX', decimalPlaces: 1, pipSize: 1, tickSize: 0.1, contractSize: 1, baseCurrency: 'USD', quoteCurrency: 'USD', maximumLotSize: 500 }),
  US30: makeSpec({ symbol: 'US30', displayName: 'US30 / Dow Jones 30', assetClass: 'INDEX', decimalPlaces: 1, pipSize: 1, tickSize: 1, contractSize: 1, baseCurrency: 'USD', quoteCurrency: 'USD', maximumLotSize: 500 }),
  SPX500: makeSpec({ symbol: 'SPX500', displayName: 'SPX500 / S&P 500', assetClass: 'INDEX', decimalPlaces: 1, pipSize: 1, tickSize: 0.1, contractSize: 1, baseCurrency: 'USD', quoteCurrency: 'USD', maximumLotSize: 500 }),
  US2000: makeSpec({ symbol: 'US2000', displayName: 'US2000 / Russell 2000', assetClass: 'INDEX', decimalPlaces: 1, pipSize: 1, tickSize: 0.1, contractSize: 1, baseCurrency: 'USD', quoteCurrency: 'USD', maximumLotSize: 500 }),
  GER40: makeSpec({ symbol: 'GER40', displayName: 'GER40 / DAX 40', assetClass: 'INDEX', decimalPlaces: 1, pipSize: 1, tickSize: 0.1, contractSize: 1, baseCurrency: 'EUR', quoteCurrency: 'EUR', maximumLotSize: 500 }),
  UK100: makeSpec({ symbol: 'UK100', displayName: 'UK100 / FTSE 100', assetClass: 'INDEX', decimalPlaces: 1, pipSize: 1, tickSize: 0.1, contractSize: 1, baseCurrency: 'GBP', quoteCurrency: 'GBP', maximumLotSize: 500 }),
  FRA40: makeSpec({ symbol: 'FRA40', displayName: 'FRA40 / CAC 40', assetClass: 'INDEX', decimalPlaces: 1, pipSize: 1, tickSize: 0.1, contractSize: 1, baseCurrency: 'EUR', quoteCurrency: 'EUR', maximumLotSize: 500 }),
  JP225: makeSpec({ symbol: 'JP225', displayName: 'JP225 / Nikkei 225', assetClass: 'INDEX', decimalPlaces: 1, pipSize: 1, tickSize: 1, contractSize: 1, baseCurrency: 'JPY', quoteCurrency: 'JPY', maximumLotSize: 500 }),
  AUS200: makeSpec({ symbol: 'AUS200', displayName: 'AUS200 / ASX 200', assetClass: 'INDEX', decimalPlaces: 1, pipSize: 1, tickSize: 0.1, contractSize: 1, baseCurrency: 'AUD', quoteCurrency: 'AUD', maximumLotSize: 500 }),
  HK50: makeSpec({ symbol: 'HK50', displayName: 'HK50 / Hang Seng 50', assetClass: 'INDEX', decimalPlaces: 1, pipSize: 1, tickSize: 1, contractSize: 1, baseCurrency: 'HKD', quoteCurrency: 'HKD', maximumLotSize: 500 }),

  // 6 Crypto CFDs
  BTCUSD: makeSpec({ symbol: 'BTCUSD', displayName: 'Bitcoin / US Dollar', assetClass: 'CRYPTO', decimalPlaces: 2, pipSize: 1, tickSize: 0.01, contractSize: 1, baseCurrency: 'BTC', quoteCurrency: 'USD' }),
  ETHUSD: makeSpec({ symbol: 'ETHUSD', displayName: 'Ethereum / US Dollar', assetClass: 'CRYPTO', decimalPlaces: 2, pipSize: 0.1, tickSize: 0.01, contractSize: 1, baseCurrency: 'ETH', quoteCurrency: 'USD' }),
  SOLUSD: makeSpec({ symbol: 'SOLUSD', displayName: 'Solana / US Dollar', assetClass: 'CRYPTO', decimalPlaces: 2, pipSize: 0.01, tickSize: 0.01, contractSize: 1, baseCurrency: 'SOL', quoteCurrency: 'USD' }),
  XRPUSD: makeSpec({ symbol: 'XRPUSD', displayName: 'Ripple / US Dollar', assetClass: 'CRYPTO', decimalPlaces: 4, pipSize: 0.001, tickSize: 0.0001, contractSize: 1000, baseCurrency: 'XRP', quoteCurrency: 'USD' }),
  LTCUSD: makeSpec({ symbol: 'LTCUSD', displayName: 'Litecoin / US Dollar', assetClass: 'CRYPTO', decimalPlaces: 2, pipSize: 0.01, tickSize: 0.01, contractSize: 1, baseCurrency: 'LTC', quoteCurrency: 'USD' }),
  BNBUSD: makeSpec({ symbol: 'BNBUSD', displayName: 'BNB / US Dollar', assetClass: 'CRYPTO', decimalPlaces: 2, pipSize: 0.01, tickSize: 0.01, contractSize: 1, baseCurrency: 'BNB', quoteCurrency: 'USD' }),

  // 3 Energy / Commodities
  USOIL: makeSpec({ symbol: 'USOIL', displayName: 'USOIL / WTI Crude Oil', assetClass: 'ENERGY', decimalPlaces: 2, pipSize: 0.01, tickSize: 0.01, contractSize: 1000, baseCurrency: 'USD', quoteCurrency: 'USD' }),
  UKOIL: makeSpec({ symbol: 'UKOIL', displayName: 'UKOIL / Brent Crude Oil', assetClass: 'ENERGY', decimalPlaces: 2, pipSize: 0.01, tickSize: 0.01, contractSize: 1000, baseCurrency: 'USD', quoteCurrency: 'USD' }),
  NATGAS: makeSpec({ symbol: 'NATGAS', displayName: 'NATGAS / Natural Gas', assetClass: 'ENERGY', decimalPlaces: 3, pipSize: 0.001, tickSize: 0.001, contractSize: 10000, baseCurrency: 'USD', quoteCurrency: 'USD' }),
};

const normalizeInstrumentKey = (symbol) => {
  const raw = String(symbol || '').trim().toUpperCase();
  if (!raw) return '';
  const strippedDotted = raw.replace(/(\.MICRO|\.MIN|\.STD|\.RAW|\.PRO|\.ECN|\.M|\.I|\.C|#|\+)$/i, '');
  const clean = strippedDotted.replace(/[^A-Z0-9]/g, '');
  if (instruments[clean]) return clean;
  if (ALIAS_MAP[clean]) return ALIAS_MAP[clean];

  // Stem-verified single-character broker suffix stripping (e.g. EURUSDm, XAUUSDm, GBPUSDc, EURUSDi)
  if (clean.length >= 4 && /[MCIE]$/.test(clean)) {
    const stem = clean.slice(0, -1);
    if (instruments[stem]) return stem;
    if (ALIAS_MAP[stem]) return ALIAS_MAP[stem];
  }
  return clean;
};

const getInstrumentConfig = (symbol) => instruments[normalizeInstrumentKey(symbol)] || null;

const isVerifiedInstrument = (symbol) => getInstrumentConfig(symbol)?.calculationSupportStatus === 'VERIFIED';

module.exports = {
  instruments,
  ALIAS_MAP,
  normalizeInstrumentKey,
  getInstrumentConfig,
  isVerifiedInstrument,
};
