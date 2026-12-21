import test from 'node:test';
import assert from 'node:assert/strict';
import { 
  calculatePositionSize, 
  calculateReverseStopLoss, 
  calculateReverseRisk, 
  generateRiskScenarios,
  evaluateTradeRiskCheck,
  floorToStep,
  getStepDecimals,
  resolveEffectiveCommissionPerLot,
  resolveDailyLossLimitAmount,
} from '../src/services/riskCalculatorService.js';
import { getInstrumentSpec, BUILT_IN_INSTRUMENT_LIST, normalizeSymbol, getDefaultSetupPrices, searchInstruments, SPECIFICATION_SOURCES } from '../src/config/instrumentSpecs.js';
import { validateCustomBrokerSpec } from '../src/config/brokerSpecs.js';
import { getExchangeRateDetails, convertCurrency, hydrateLiveFxRates, clearLiveFxRates, RATE_SOURCES } from '../src/services/currencyConversionService.js';
import { getMarketData, resolveExecutionPrice, hydrateLiveMarketQuote, clearLiveMarketQuotes, MARKET_DATA_STATUS } from '../src/services/marketDataService.js';
import {
  getSavedBrokerProfiles,
  saveBrokerProfile,
  deleteBrokerProfile,
  clearCachedBrokerProfiles,
  BROKER_PROFILES_STORAGE_KEY,
  LEGACY_BROKER_PROFILES_STORAGE_KEY,
  DEFAULT_BROKER_PROFILE,
} from '../src/services/brokerProfileService.js';

// ==========================================
// 1. STANDARD INSTRUMENT TESTS (1 - 6)
// ==========================================

test('1. Standard EURUSD calculation', () => {
  const res = calculatePositionSize({ balance: 10000, riskPercent: 1.0, entryPrice: 1.1000, stopLoss: 1.0980, direction: 'BUY', pair: 'EURUSD' });
  assert.equal(res.targetCapitalAtRisk, 100);
  assert.equal(res.stopLossPips, 20);
  assert.equal(res.safeLotSize, 0.50);
  assert.equal(res.estimatedTotalRisk, 100);
});

test('2. Standard USDJPY calculation', () => {
  const res = calculatePositionSize({ balance: 10000, riskPercent: 1.0, entryPrice: 150.00, stopLoss: 149.50, direction: 'BUY', pair: 'USDJPY' });
  assert.equal(res.stopLossPips, 50);
  assert.equal(res.safeLotSize, 0.30);
  assert.equal(res.estimatedTotalRisk, 100);
});

test('3. Standard GBPJPY cross pair calculation', () => {
  const res = calculatePositionSize({ balance: 10000, riskPercent: 1.0, entryPrice: 195.00, stopLoss: 194.00, direction: 'BUY', pair: 'GBPJPY', manualConversionRate: 1 / 150.00 });
  assert.equal(res.stopLossPips, 100);
  assert.equal(res.safeLotSize, 0.15);
});

test('4. Standard XAUUSD (Gold) calculation', () => {
  const res = calculatePositionSize({ balance: 10000, riskPercent: 1.0, entryPrice: 2400.00, stopLoss: 2390.00, direction: 'BUY', pair: 'XAUUSD' });
  assert.equal(res.stopLossPips, 100);
  assert.equal(res.safeLotSize, 0.10);
  assert.equal(res.units, 10);
});

test('5. Standard NAS100 index calculation', () => {
  const res = calculatePositionSize({ balance: 10000, riskPercent: 1.0, entryPrice: 19500, stopLoss: 19450, direction: 'BUY', pair: 'NAS100' });
  assert.equal(res.stopLossPips, 50);
  assert.equal(res.safeLotSize, 2.0);
});

test('6. Standard US30 index calculation', () => {
  const res = calculatePositionSize({ balance: 10000, riskPercent: 1.0, entryPrice: 39000, stopLoss: 38900, direction: 'BUY', pair: 'US30' });
  assert.equal(res.stopLossPips, 100);
  assert.equal(res.safeLotSize, 1.0);
});

// ==========================================
// 2. CUSTOM BROKER SPECIFICATIONS (7 - 12)
// ==========================================

test('7. Custom contract size calculation (Gold 10oz micro contract)', () => {
  const res = calculatePositionSize({ balance: 10000, riskPercent: 1.0, entryPrice: 2400.00, stopLoss: 2390.00, direction: 'BUY', pair: 'XAUUSD', customSpec: { contractSize: 10, pipSize: 0.10, tickSize: 0.01, lotStep: 0.01, minLot: 0.01, maxLot: 100 } });
  assert.equal(res.isCustomSpec, true);
  assert.equal(res.safeLotSize, 1.0);
});

test('8. Custom tick size calculation', () => {
  const res = calculatePositionSize({ balance: 10000, riskPercent: 1.0, entryPrice: 1.1000, stopLoss: 1.0980, direction: 'BUY', pair: 'EURUSD', customSpec: { contractSize: 100000, tickSize: 0.0001, pipSize: 0.0001, lotStep: 0.01, minLot: 0.01, maxLot: 100 } });
  assert.equal(res.safeLotSize, 0.50);
});

test('9. Custom tick value methodology calculation', () => {
  const res = calculatePositionSize({ balance: 10000, riskPercent: 1.0, entryPrice: 19500, stopLoss: 19450, direction: 'BUY', pair: 'NAS100', customSpec: { contractSize: 1, tickSize: 0.1, tickValue: 0.20, lotStep: 0.01, minLot: 0.01, maxLot: 100 } });
  assert.equal(res.calculationMethod, 'BROKER_TICK_VALUE');
  assert.equal(res.safeLotSize, 1.0);
});

test('10. Custom lot step calculation (0.1 step)', () => {
  const res = calculatePositionSize({ balance: 10000, riskPercent: 1.0, entryPrice: 1.1000, stopLoss: 1.0985, direction: 'BUY', pair: 'EURUSD', customSpec: { contractSize: 100000, pipSize: 0.0001, tickSize: 0.00001, lotStep: 0.1, minLot: 0.1, maxLot: 100 } });
  assert.equal(res.safeLotSize, 0.6);
});

test('11. Custom min lot calculation (Blocked below min)', () => {
  const res = calculatePositionSize({ balance: 10000, riskPercent: 1.0, entryPrice: 1.1000, stopLoss: 1.0980, direction: 'BUY', pair: 'EURUSD', customSpec: { contractSize: 100000, pipSize: 0.0001, tickSize: 0.00001, lotStep: 0.01, minLot: 1.0, maxLot: 100 } });
  assert.equal(res.isBelowMinLot, true);
  assert.equal(res.safeLotSize, 0);
});

test('12. Custom max lot capping calculation', () => {
  const res = calculatePositionSize({ balance: 100000, riskPercent: 5.0, entryPrice: 1.1000, stopLoss: 1.0980, direction: 'BUY', pair: 'EURUSD', customSpec: { contractSize: 100000, pipSize: 0.0001, tickSize: 0.00001, lotStep: 0.01, minLot: 0.01, maxLot: 10.0 } });
  assert.equal(res.isCappedAtMaxLot, true);
  assert.equal(res.safeLotSize, 10.0);
});

// ==========================================
// 3. FLOOR ROUNDING & STEP TESTS (13 - 15)
// ==========================================

test('13. Floor rounding at 0.01 step', () => {
  assert.equal(floorToStep(0.5379, 0.01), 0.53);
});

test('14. Floor rounding at 0.1 step', () => {
  assert.equal(floorToStep(0.5379, 0.1), 0.5);
});

test('15. Floor rounding at 0.001 step', () => {
  assert.equal(floorToStep(0.5379, 0.001), 0.537);
});

// ==========================================
// 4. BOUNDARY & ACTUAL RISK TESTS (16 - 18)
// ==========================================

test('16. Minimum lot violation check', () => {
  const calc = calculatePositionSize({ balance: 1000, riskPercent: 0.1, entryPrice: 1.1000, stopLoss: 1.0980, direction: 'BUY', pair: 'EURUSD' });
  const check = evaluateTradeRiskCheck({ calculationResult: calc });
  assert.equal(check.isPassed, false);
  assert.equal(check.status, 'FAIL');
});

test('17. Maximum lot capping warning check', () => {
  const calc = calculatePositionSize({ balance: 100000, riskPercent: 5.0, entryPrice: 1.1000, stopLoss: 1.0980, direction: 'BUY', pair: 'EURUSD', customSpec: { contractSize: 100000, pipSize: 0.0001, tickSize: 0.00001, lotStep: 0.01, minLot: 0.01, maxLot: 10.0 } });
  const check = evaluateTradeRiskCheck({ calculationResult: calc });
  assert.ok(check.warnings.some(w => w.includes('exceeded your broker\'s maximum lot size')));
});

test('18. Actual risk after floor rounding calculation', () => {
  const res = calculatePositionSize({ balance: 10000, riskPercent: 1.0, entryPrice: 1.1000, stopLoss: 1.0985, direction: 'BUY', pair: 'EURUSD' });
  assert.equal(res.targetCapitalAtRisk, 100);
  assert.equal(res.safeLotSize, 0.66);
  assert.equal(res.estimatedTotalRisk, 99.00);
  assert.equal(res.unusedRiskBuffer, 1.00);
});

// ==========================================
// 5. CURRENCY CONVERSION TESTS (19 - 25)
// ==========================================

test('19. USD account direct matching calculation', () => {
  const details = getExchangeRateDetails({ accountCurrency: 'USD', quoteCurrency: 'USD' });
  assert.equal(details.rate, 1.0);
  assert.equal(details.isDirectMatch, true);
});

test('20. EUR account rate calculation', () => {
  const details = getExchangeRateDetails({ accountCurrency: 'EUR', quoteCurrency: 'USD', manualRate: 0.92 });
  assert.equal(details.rate, 0.92);
  assert.equal(details.source, 'MANUAL');
});

test('21. GBP account rate calculation', () => {
  const details = getExchangeRateDetails({ accountCurrency: 'GBP', quoteCurrency: 'USD', manualRate: 0.78 });
  assert.equal(details.rate, 0.78);
});

test('22. NGN account rate calculation', () => {
  const details = getExchangeRateDetails({ accountCurrency: 'NGN', quoteCurrency: 'USD', manualRate: 1500 });
  assert.equal(details.rate, 1500);
  assert.equal(convertCurrency(100, details), 150000);
});

test('23. JPY account rate calculation', () => {
  const details = getExchangeRateDetails({ accountCurrency: 'JPY', quoteCurrency: 'USD', manualRate: 150 });
  assert.equal(details.rate, 150);
});

test('24. Missing conversion rate handling', () => {
  const details = getExchangeRateDetails({ accountCurrency: 'XYZ', quoteCurrency: 'USD' });
  assert.equal(details.isAvailable, false);
  assert.equal(details.source, 'UNAVAILABLE');
});

test('25. Manual conversion rate override', () => {
  const details = getExchangeRateDetails({ accountCurrency: 'EUR', quoteCurrency: 'USD', manualRate: 0.90 });
  assert.equal(details.source, 'MANUAL');
  assert.equal(details.rate, 0.90);
});

// ==========================================
// 6. SETUP & BOUNDARY TESTS (26 - 35)
// ==========================================

test('26. Valid BUY calculation', () => {
  const res = calculatePositionSize({ balance: 10000, riskPercent: 1, entryPrice: 1.1000, stopLoss: 1.0980, direction: 'BUY', pair: 'EURUSD' });
  assert.equal(res.isInvalidSetup, false);
  assert.equal(res.safeLotSize, 0.50);
});

test('27. Valid SELL calculation', () => {
  const res = calculatePositionSize({ balance: 10000, riskPercent: 1, entryPrice: 1.1000, stopLoss: 1.1020, direction: 'SELL', pair: 'EURUSD' });
  assert.equal(res.isInvalidSetup, false);
  assert.equal(res.safeLotSize, 0.50);
});

test('28. Invalid entry price handling', () => {
  const res = calculatePositionSize({ balance: 10000, riskPercent: 1, entryPrice: 0, stopLoss: 1.0980, direction: 'BUY', pair: 'EURUSD' });
  assert.equal(res.safeLotSize, 0);
});

test('29. Invalid stop loss price structure', () => {
  const res = calculatePositionSize({ balance: 10000, riskPercent: 1, entryPrice: 1.1000, stopLoss: 1.1050, direction: 'BUY', pair: 'EURUSD' });
  assert.equal(res.isInvalidSetup, true);
  assert.equal(res.safeLotSize, 0);
});

test('30. Zero risk percentage handling', () => {
  const res = calculatePositionSize({ balance: 10000, riskPercent: 0, entryPrice: 1.1000, stopLoss: 1.0980, direction: 'BUY', pair: 'EURUSD' });
  assert.equal(res.targetCapitalAtRisk, 0);
  assert.equal(res.safeLotSize, 0);
});

test('31. Negative risk handling', () => {
  const res = calculatePositionSize({ balance: 10000, riskPercent: -1, entryPrice: 1.1000, stopLoss: 1.0980, direction: 'BUY', pair: 'EURUSD' });
  assert.equal(res.targetCapitalAtRisk, 0);
  assert.equal(res.safeLotSize, 0);
});

test('32. Zero account balance handling', () => {
  const res = calculatePositionSize({ balance: 0, riskPercent: 1, entryPrice: 1.1000, stopLoss: 1.0980, direction: 'BUY', pair: 'EURUSD' });
  assert.equal(res.targetCapitalAtRisk, 0);
  assert.equal(res.safeLotSize, 0);
});

test('33. Negative account balance handling', () => {
  const res = calculatePositionSize({ balance: -5000, riskPercent: 1, entryPrice: 1.1000, stopLoss: 1.0980, direction: 'BUY', pair: 'EURUSD' });
  assert.equal(res.targetCapitalAtRisk, 0);
  assert.equal(res.safeLotSize, 0);
});

test('34. Invalid custom tick value validation', () => {
  const val = validateCustomBrokerSpec({ contractSize: 100000, tickSize: 0.0001, tickValue: -1, lotStep: 0.01, minLot: 0.01, maxLot: 100 });
  assert.equal(val.isValid, false);
  assert.ok(val.errors.some(e => e.includes('Tick Value')));
});

test('35. Invalid custom contract size validation', () => {
  const val = validateCustomBrokerSpec({ contractSize: 0, tickSize: 0.0001, lotStep: 0.01, minLot: 0.01, maxLot: 100 });
  assert.equal(val.isValid, false);
  assert.ok(val.errors.some(e => e.includes('Contract Size')));
});

// ==========================================
// 7. PROP FIRM & SAFETY TESTS (36 - 40)
// ==========================================

test('36. Prop-firm daily loss limit breach check', () => {
  const calc = calculatePositionSize({ balance: 10000, riskPercent: 2.5, entryPrice: 1.1000, stopLoss: 1.0980, direction: 'BUY', pair: 'EURUSD' });
  const check = evaluateTradeRiskCheck({ calculationResult: calc, account: { propFirmAccount: { dailyLossLimit: 200 }, todayLossAmount: 50 } });
  assert.equal(check.isPassed, false);
  assert.equal(check.status, 'FAIL');
});

test('37. Low Risk/Reward ratio warning check', () => {
  const calc = calculatePositionSize({ balance: 10000, riskPercent: 1, entryPrice: 1.1000, stopLoss: 1.0980, takeProfit: 1.1010, direction: 'BUY', pair: 'EURUSD' });
  const check = evaluateTradeRiskCheck({ calculationResult: calc, userSettings: { minimumRiskRewardRatio: 1.5 } });
  assert.equal(check.status, 'WARN');
  assert.ok(check.warnings.some(w => w.includes('below your minimum target')));
});

test('38. Quick Trade helper integration output consistency', () => {
  const res = calculatePositionSize({ balance: 10000, riskPercent: 1, entryPrice: 1.1000, stopLoss: 1.0980, direction: 'BUY', pair: 'EURUSD' });
  assert.equal(res.safeLotSize, 0.50);
  assert.equal(res.estimatedTotalRisk, 100);
});

test('39. Reverse SL calculation consistency', () => {
  const res = calculateReverseStopLoss({ balance: 10000, riskPercent: 1, lotSize: 0.50, pair: 'EURUSD', entryPrice: 1.1000, direction: 'BUY' });
  assert.equal(res.maxStopLossPips, 20);
  assert.equal(res.suggestedStopLossPrice, 1.0980);
});

test('40. Comprehensive custom broker specification validator', () => {
  const valid = validateCustomBrokerSpec({ contractSize: 100000, tickSize: 0.00001, lotStep: 0.01, minLot: 0.01, maxLot: 100 });
  assert.equal(valid.isValid, true);
});

// ==========================================
// 8. V3 MARKET DATA TESTS (41 - 44)
// ==========================================

test('41. Static preset lookup for EURUSD honestly reports REFERENCE (never fake LIVE)', () => {
  clearLiveMarketQuotes();
  const md = getMarketData('EURUSD');
  assert.equal(md.symbol, 'EURUSD');
  assert.equal(md.source, MARKET_DATA_STATUS.REFERENCE);
  assert.equal(md.available, false);
  assert.ok(md.bid > 0);
  assert.ok(md.ask > 0);
});

test('42. Hydrated live quote reports LIVE and resolves BUY execution price on Ask side', () => {
  clearLiveMarketQuotes();
  hydrateLiveMarketQuote('EURUSD', { available: true, source: 'LIVE', price: 1.0912, bid: 1.0910, ask: 1.0912, provider: 'twelvedata' });
  const md = getMarketData('EURUSD');
  assert.equal(md.source, MARKET_DATA_STATUS.LIVE);
  assert.equal(resolveExecutionPrice({ marketData: md, direction: 'BUY' }), 1.0912);
  clearLiveMarketQuotes();
});

test('43. Resolve SELL execution price on Bid side', () => {
  clearLiveMarketQuotes();
  hydrateLiveMarketQuote('EURUSD', { available: true, source: 'LIVE', price: 1.0912, bid: 1.0910, ask: 1.0912, provider: 'twelvedata' });
  const md = getMarketData('EURUSD');
  assert.equal(resolveExecutionPrice({ marketData: md, direction: 'SELL' }), 1.0910);
  clearLiveMarketQuotes();
});

test('44. Market data lookup for unknown pair falls back to UNAVAILABLE', () => {
  clearLiveMarketQuotes();
  const md = getMarketData('UNKNOWN_PAIR_999');
  assert.equal(md.source, MARKET_DATA_STATUS.UNAVAILABLE);
  assert.equal(md.bid, null);
});

// ==========================================
// 9. V3 BROKER PROFILES TESTS (45 - 48)
// ==========================================

test('45. Get saved broker profiles returns default profile', () => {
  const profiles = getSavedBrokerProfiles();
  assert.ok(Array.isArray(profiles));
  assert.ok(profiles.length > 0);
  assert.equal(profiles[0].id, DEFAULT_BROKER_PROFILE.id);
});

test('46. Save new custom broker profile', () => {
  const newProfile = { name: 'FTMO Standard', accountCurrency: 'USD', commissionPerLot: 6 };
  const saved = saveBrokerProfile(newProfile);
  assert.ok(saved.id);
  assert.equal(saved.name, 'FTMO Standard');

  const all = getSavedBrokerProfiles();
  assert.ok(all.some(p => p.id === saved.id));
  deleteBrokerProfile(saved.id); // cleanup
});

test('47. Delete broker profile', () => {
  const temp = saveBrokerProfile({ name: 'Temp Profile' });
  const deleted = deleteBrokerProfile(temp.id);
  assert.equal(deleted, true);
});

test('48. Default broker profile deletion is protected', () => {
  const deleted = deleteBrokerProfile(DEFAULT_BROKER_PROFILE.id);
  assert.equal(deleted, false);
});

// ==========================================
// 10. V3 EXECUTION COSTS TESTS (49 - 53)
// ==========================================

test('49. Calculation with zero execution costs', () => {
  const res = calculatePositionSize({ balance: 10000, riskPercent: 1.0, entryPrice: 1.1000, stopLoss: 1.0980, direction: 'BUY', pair: 'EURUSD', spreadPips: 0, slippagePips: 0, commissionPerLot: 0 });
  assert.equal(res.safeLotSize, 0.50);
  assert.equal(res.actualPriceRisk, 100);
  assert.equal(res.actualSpreadCost, 0);
  assert.equal(res.actualCommissionCost, 0);
  assert.equal(res.estimatedTotalRisk, 100);
});

test('50. Calculation with spread cost included', () => {
  // Balance: $10k, Risk: 1% ($100), SL: 20 pips, Spread: 5 pips -> Total distance 25 pips -> 100 / (25 * 10) = 0.40 lots
  const res = calculatePositionSize({ balance: 10000, riskPercent: 1.0, entryPrice: 1.1000, stopLoss: 1.0980, direction: 'BUY', pair: 'EURUSD', spreadPips: 5.0 });
  assert.equal(res.safeLotSize, 0.40);
  assert.equal(res.actualPriceRisk, 80);
  assert.equal(res.actualSpreadCost, 20);
  assert.equal(res.estimatedTotalRisk, 100);
});

test('51. Calculation with slippage buffer included', () => {
  // Balance: $10k, Risk: 1% ($100), SL: 20 pips, Slippage: 5 pips -> 100 / (25 * 10) = 0.40 lots
  const res = calculatePositionSize({ balance: 10000, riskPercent: 1.0, entryPrice: 1.1000, stopLoss: 1.0980, direction: 'BUY', pair: 'EURUSD', slippagePips: 5.0 });
  assert.equal(res.safeLotSize, 0.40);
  assert.equal(res.actualSlippageCost, 20);
  assert.equal(res.estimatedTotalRisk, 100);
});

test('52. Calculation with commission per lot included', () => {
  // Balance: $10k, Risk: 1% ($100), SL: 20 pips ($200/lot), Commission: $10/lot -> Cost/lot = $210 -> 100 / 210 = 0.476 -> safe 0.47 lots
  const res = calculatePositionSize({ balance: 10000, riskPercent: 1.0, entryPrice: 1.1000, stopLoss: 1.0980, direction: 'BUY', pair: 'EURUSD', commissionPerLot: 10.0 });
  assert.equal(res.safeLotSize, 0.47);
  assert.equal(res.actualPriceRisk, 94);
  assert.equal(res.actualCommissionCost, 4.70);
  assert.equal(res.estimatedTotalRisk, 98.70);
});

test('53. Combined costs (Spread + Slippage + Commission) guarantee Total Risk <= Target Risk', () => {
  const res = calculatePositionSize({ balance: 10000, riskPercent: 1.0, entryPrice: 1.1000, stopLoss: 1.0980, direction: 'BUY', pair: 'EURUSD', spreadPips: 2.0, slippagePips: 1.0, commissionPerLot: 7.0 });
  assert.ok(res.estimatedTotalRisk <= res.targetCapitalAtRisk);
});

// ==========================================
// 11. V3 SCENARIO SIMULATOR TESTS (54 - 56)
// ==========================================

test('54. Risk scenario matrix generation produces 5 standard target scenarios', () => {
  const scenarios = generateRiskScenarios({ balance: 10000, entryPrice: 1.1000, stopLoss: 1.0980, direction: 'BUY', pair: 'EURUSD' });
  assert.equal(scenarios.length, 5);
  assert.equal(scenarios[0].riskPercent, 0.25);
  assert.equal(scenarios[2].riskPercent, 1.0);
  assert.equal(scenarios[2].safeLotSize, 0.50);
});

test('55. Risk scenario matrix lot sizes scale deterministically', () => {
  const scenarios = generateRiskScenarios({ balance: 10000, entryPrice: 1.1000, stopLoss: 1.0980, direction: 'BUY', pair: 'EURUSD' });
  assert.equal(scenarios[0].safeLotSize, 0.12);
  assert.equal(scenarios[1].safeLotSize, 0.25);
  assert.equal(scenarios[2].safeLotSize, 0.50);
  assert.equal(scenarios[3].safeLotSize, 0.75);
  assert.equal(scenarios[4].safeLotSize, 1.00);
});

test('56. Scenario matrix respects floor rounding for each scenario', () => {
  const scenarios = generateRiskScenarios({ balance: 10000, entryPrice: 1.1000, stopLoss: 1.0985, direction: 'BUY', pair: 'EURUSD' });
  scenarios.forEach(sc => {
    assert.ok(sc.estimatedTotalRisk <= sc.targetCapitalAtRisk);
  });
});

// ==========================================
// 12. V3 COMBINED PROP-FIRM RISK TESTS (57 - 60)
// ==========================================

test('57. Combined prop-firm risk (Existing Open Risk + New Trade Risk) within limit', () => {
  const calc = calculatePositionSize({ balance: 10000, riskPercent: 1.0, entryPrice: 1.1000, stopLoss: 1.0980, direction: 'BUY', pair: 'EURUSD' });
  const check = evaluateTradeRiskCheck({ calculationResult: calc, account: { propFirmAccount: { dailyLossLimit: 300 }, todayLossAmount: 50 }, existingOpenTradeRisk: 50 });
  assert.equal(check.isPassed, true);
  assert.equal(check.propFirmDetails.combinedRisk, 150);
});

test('58. Combined prop-firm risk breach triggers HARD BLOCK', () => {
  const calc = calculatePositionSize({ balance: 10000, riskPercent: 1.0, entryPrice: 1.1000, stopLoss: 1.0980, direction: 'BUY', pair: 'EURUSD' });
  const check = evaluateTradeRiskCheck({ calculationResult: calc, account: { propFirmAccount: { dailyLossLimit: 200 }, todayLossAmount: 50 }, existingOpenTradeRisk: 100 });
  // New trade $100 + Existing $100 = $200. Remaining allowance is $150 ($200 daily limit - $50 today loss). Combined $200 > remaining $150!
  assert.equal(check.isPassed, false);
  assert.equal(check.status, 'FAIL');
  assert.ok(check.hardBlocks.some(b => b.includes('EXCEEDS COMBINED PROP-FIRM DAILY LIMIT')));
});

test('59. 11-point safety checklist renders all 11 categories', () => {
  const calc = calculatePositionSize({ balance: 10000, riskPercent: 1.0, entryPrice: 1.1000, stopLoss: 1.0980, direction: 'BUY', pair: 'EURUSD', spreadPips: 1, slippagePips: 0.5, commissionPerLot: 5 });
  const check = evaluateTradeRiskCheck({ calculationResult: calc });
  assert.equal(check.checklist.length, 11);
});

test('60. Failed safety evaluation blocks Apply to New Trade transition', () => {
  const calc = calculatePositionSize({ balance: 10000, riskPercent: 5.0, entryPrice: 1.1000, stopLoss: 1.0980, direction: 'BUY', pair: 'EURUSD' });
  const check = evaluateTradeRiskCheck({ calculationResult: calc, account: { propFirmAccount: { dailyLossLimit: 200 }, todayLossAmount: 0 } });
  assert.equal(check.isPassed, false);
});

// ==========================================
// 13. UPGRADE TESTS: 56 INSTRUMENTS, HONEST FX, CUSTOM MATH, NEW MODES (61 - 71)
// ==========================================

test('61. Built-in instrument catalog contains all 56 instruments including all 28 Forex pairs', () => {
  assert.equal(BUILT_IN_INSTRUMENT_LIST.length, 56);
  assert.equal(normalizeSymbol('USTEC'), 'NAS100');
  assert.equal(normalizeSymbol('DE40.m'), 'GER40');
  assert.equal(normalizeSymbol('GOLD'), 'XAUUSD');
  assert.equal(normalizeSymbol('WTI'), 'USOIL');
  assert.equal(normalizeSymbol('BRENT'), 'UKOIL');
  assert.ok(searchInstruments('dax').some((i) => i.symbol === 'GER40'));
  assert.ok(searchInstruments('gold').some((i) => i.symbol === 'XAUUSD'));
});

test('62. Coherent default setup prices prevent stale SL/TP when switching pairs', () => {
  const goldDefaults = getDefaultSetupPrices('XAUUSD', 'BUY');
  const res = calculatePositionSize({
    balance: 10000,
    riskPercent: 1.0,
    entryPrice: goldDefaults.entryPrice,
    stopLoss: goldDefaults.stopLoss,
    takeProfit: goldDefaults.takeProfit,
    direction: 'BUY',
    pair: 'XAUUSD',
  });
  assert.equal(res.isInvalidSetup, false);
  assert.equal(res.stopLossPips, 50);
  assert.equal(res.safeLotSize, 0.2);
});

test('63. Non-USD index (GER40 EUR, UK100 GBP, JP225 JPY, HK50 HKD) converts cleanly with hydrated FX', () => {
  clearLiveFxRates();
  hydrateLiveFxRates({
    rates: { USD: 1, EUR: 0.9, GBP: 0.8, JPY: 150, HKD: 7.8 },
    source: 'LIVE',
    fetchedAt: new Date().toISOString(),
  });
  const ger = calculatePositionSize({ balance: 10000, riskPercent: 1.0, entryPrice: 19400, stopLoss: 19350, direction: 'BUY', pair: 'GER40', accountCurrency: 'USD' });
  assert.equal(ger.rateDetails.source, RATE_SOURCES.LIVE);
  // 1 EUR = 1/0.9 = 1.1111 USD; 50 pts * 1.1111 = $55.56/lot; $100 / 55.56 = 1.80 lots
  assert.equal(ger.safeLotSize, 1.8);

  const uk = calculatePositionSize({ balance: 10000, riskPercent: 1.0, entryPrice: 8250, stopLoss: 8225, direction: 'BUY', pair: 'UK100', accountCurrency: 'USD' });
  assert.equal(uk.rateDetails.source, RATE_SOURCES.LIVE);
  assert.ok(uk.safeLotSize > 0);

  const hk = calculatePositionSize({ balance: 10000, riskPercent: 1.0, entryPrice: 20400, stopLoss: 20300, direction: 'BUY', pair: 'HK50', accountCurrency: 'USD' });
  assert.equal(hk.rateDetails.source, RATE_SOURCES.LIVE);
  assert.ok(hk.safeLotSize > 0);
  clearLiveFxRates();
});

test('64. Static fallback FX rates are labeled FALLBACK (never fake LIVE)', () => {
  clearLiveFxRates();
  const details = getExchangeRateDetails({ accountCurrency: 'USD', quoteCurrency: 'EUR', pairSymbol: 'XAUEUR' });
  assert.equal(details.source, RATE_SOURCES.FALLBACK);
  assert.equal(details.isAvailable, true);
});

test('65. Fixed cash risk mode (riskAmountInput = 50 on $10k) computes exact 0.5% and lot size', () => {
  const res = calculatePositionSize({ balance: 10000, riskPercent: 1.0, riskAmountInput: 50, entryPrice: 1.1000, stopLoss: 1.0980, direction: 'BUY', pair: 'EURUSD' });
  assert.equal(res.targetCapitalAtRisk, 50);
  assert.equal(res.riskPercent, 0.5);
  assert.equal(res.safeLotSize, 0.25);
  assert.equal(res.estimatedTotalRisk, 50);
});

test('66. Stop Loss in Pips mode with TP pips calculates lot size, profit, and R:R cleanly without prices', () => {
  const res = calculatePositionSize({ balance: 10000, riskPercent: 1.0, stopLossPipsInput: 25, takeProfitPipsInput: 75, direction: 'BUY', pair: 'EURUSD' });
  assert.equal(res.stopLossPips, 25);
  assert.equal(res.takeProfitPips, 75);
  assert.equal(res.safeLotSize, 0.4);
  assert.equal(res.estimatedTotalRisk, 100);
  assert.equal(res.potentialProfitAmount, 300);
  assert.equal(res.riskRewardRatio, 3);
});

test('67. Custom contract size without tickValue override recalculates lot size AND actual risk consistently', () => {
  // Micro Gold 10oz instead of 100oz; SL $10 -> 1 lot loses $100 -> 1.00 lot for $100 risk
  const res = calculatePositionSize({
    balance: 10000,
    riskPercent: 1.0,
    entryPrice: 2650,
    stopLoss: 2640,
    takeProfit: 2670,
    direction: 'BUY',
    pair: 'XAUUSD',
    customSpec: { contractSize: 10, pipSize: 0.1, tickSize: 0.01, lotStep: 0.01, minLot: 0.01, maxLot: 100 },
  });
  assert.equal(res.calculationMethod, 'STANDARD_CONTRACT');
  assert.equal(res.safeLotSize, 1.0);
  assert.equal(res.actualPriceRisk, 100);
  assert.equal(res.potentialProfitAmount, 200);
});

test('68. Custom symbol with explicit quote currency calculates properly', () => {
  const res = calculatePositionSize({
    balance: 10000,
    riskPercent: 1.0,
    stopLossPipsInput: 50,
    direction: 'BUY',
    pair: 'V75CUSTOM',
    accountCurrency: 'USD',
    customSpec: { contractSize: 1, pipSize: 1, tickSize: 0.01, lotStep: 0.01, minLot: 0.01, maxLot: 100, quoteCurrency: 'USD', customSymbol: true },
  });
  assert.equal(res.isCustomSpec, true);
  assert.equal(res.safeLotSize, 2.0);
  assert.equal(res.estimatedTotalRisk, 100);
});

test('69. evaluateTradeRiskCheck respects userSettings.riskPerTrade over fallback 2.0', () => {
  const calc = calculatePositionSize({ balance: 10000, riskPercent: 1.5, entryPrice: 1.1000, stopLoss: 1.0980, direction: 'BUY', pair: 'EURUSD' });
  const check = evaluateTradeRiskCheck({ calculationResult: calc, userSettings: { riskPerTrade: 1.0 } });
  assert.equal(check.status, 'WARN');
  assert.ok(check.warnings.some((w) => w.includes('exceeds your max limit of 1%')));
});

test('70. Reverse Stop Loss & Reverse Risk respect custom contract size and cash risk mode', () => {
  const rsl = calculateReverseStopLoss({
    balance: 10000,
    riskPercent: 2.0,
    riskAmountInput: 50,
    lotSize: 0.5,
    pair: 'XAUUSD',
    entryPrice: 2650,
    direction: 'BUY',
    customSpec: { contractSize: 10, pipSize: 0.1, tickSize: 0.01, lotStep: 0.01, minLot: 0.01, maxLot: 100 },
  });
  // 0.5 lots of 10oz = $0.50 per 0.10 pip -> $50 / $0.50 = 100 pips ($10 move -> 2640)
  assert.equal(rsl.maxStopLossPips, 100);
  assert.equal(rsl.suggestedStopLossPrice, 2640);

  const rr = calculateReverseRisk({
    balance: 10000,
    lotSize: 0.5,
    entryPrice: 2650,
    stopLoss: 2640,
    direction: 'BUY',
    pair: 'XAUUSD',
    customSpec: { contractSize: 10, pipSize: 0.1, tickSize: 0.01, lotStep: 0.01, minLot: 0.01, maxLot: 100 },
  });
  assert.equal(rr.riskAmount, 50);
  assert.equal(rr.riskPercent, 0.5);
});

test('71. Safety checklist item #8 honestly shows Manual Price Entry for REFERENCE preset', () => {
  clearLiveMarketQuotes();
  const md = getMarketData('EURUSD');
  const calc = calculatePositionSize({ balance: 10000, riskPercent: 1.0, entryPrice: 1.085, stopLoss: 1.083, direction: 'BUY', pair: 'EURUSD', marketData: md });
  const check = evaluateTradeRiskCheck({ calculationResult: calc });
  const feedCheck = check.checklist.find((item) => item.category === '8. MARKET DATA CHECK');
  assert.ok(feedCheck);
  assert.ok(feedCheck.detail.includes('Manual Price Entry'));
  assert.equal(check.checklist.length, 11);
});

// ==========================================
// 14. PHASE H RELIABILITY & PARITY TESTS (72 - 82)
// ==========================================

test('72. lotStep precision (1.0, 0.1, 0.01, 0.001, 0.0001) never rounds risk upward', () => {
  assert.equal(getStepDecimals(1.0), 0);
  assert.equal(getStepDecimals(0.1), 1);
  assert.equal(getStepDecimals(0.01), 2);
  assert.equal(getStepDecimals(0.001), 3);
  assert.equal(getStepDecimals(0.0001), 4);

  const steps = [1.0, 0.1, 0.01, 0.001, 0.0001];
  for (const step of steps) {
    const res = calculatePositionSize({
      balance: 10000,
      riskPercent: 1.0,
      entryPrice: 1.1000,
      stopLoss: 1.0987, // produces fractional lot 0.76923...
      direction: 'BUY',
      pair: 'EURUSD',
      customSpec: {
        contractSize: 100000,
        pipSize: 0.0001,
        tickSize: 0.00001,
        lotStep: step,
        minLot: step,
        maxLot: 100,
      },
    });
    assert.ok(res.estimatedTotalRisk <= res.targetCapitalAtRisk, `step=${step} overshot risk: ${res.estimatedTotalRisk} > ${res.targetCapitalAtRisk}`);
    // Verify safeLotSize is an exact multiple of step (within tiny FP tolerance)
    const ratio = res.safeLotSize / step;
    assert.ok(Math.abs(ratio - Math.round(ratio)) < 1e-9, `step=${step}, lot=${res.safeLotSize}`);
  }

  // Explicitly ensure 0.001 does NOT round 0.76923 up to 0.77
  const milli = calculatePositionSize({
    balance: 10000,
    riskPercent: 1.0,
    entryPrice: 1.1000,
    stopLoss: 1.0987,
    direction: 'BUY',
    pair: 'EURUSD',
    customSpec: { contractSize: 100000, pipSize: 0.0001, tickSize: 0.00001, lotStep: 0.001, minLot: 0.001, maxLot: 100 },
  });
  assert.equal(milli.safeLotSize, 0.769);
});

test('73. units strictly respects custom contractSize (Micro Gold 10oz => 2 lots = 20 units)', () => {
  const res = calculatePositionSize({
    balance: 10000,
    riskPercent: 1.0,
    entryPrice: 2650,
    stopLoss: 2645, // $5 move -> 10oz * $5 = $50/lot -> 2.0 lots
    direction: 'BUY',
    pair: 'XAUUSD',
    customSpec: { contractSize: 10, pipSize: 0.1, tickSize: 0.01, lotStep: 0.01, minLot: 0.01, maxLot: 100 },
  });
  assert.equal(res.safeLotSize, 2.0);
  assert.equal(res.units, 20);
  assert.equal(res.estimatedTotalRisk, 100);
});

test('74. PER_SIDE doubles commission to round-turn; ROUND_TRIP does NOT double', () => {
  assert.equal(resolveEffectiveCommissionPerLot(3.5, 'PER_SIDE'), 7.0);
  assert.equal(resolveEffectiveCommissionPerLot(7.0, 'ROUND_TRIP'), 7.0);

  const perSide = calculatePositionSize({
    balance: 10000,
    riskPercent: 1.0,
    entryPrice: 1.1000,
    stopLoss: 1.0980,
    direction: 'BUY',
    pair: 'EURUSD',
    commissionPerLot: 3.5,
    commissionType: 'PER_SIDE',
  });
  const roundTrip = calculatePositionSize({
    balance: 10000,
    riskPercent: 1.0,
    entryPrice: 1.1000,
    stopLoss: 1.0980,
    direction: 'BUY',
    pair: 'EURUSD',
    commissionPerLot: 7.0,
    commissionType: 'ROUND_TRIP',
  });
  assert.equal(perSide.effectiveCommissionPerLot, 7.0);
  assert.equal(roundTrip.effectiveCommissionPerLot, 7.0);
  assert.equal(perSide.safeLotSize, roundTrip.safeLotSize);
  assert.equal(perSide.actualCommissionCost, roundTrip.actualCommissionCost);
  assert.equal(perSide.estimatedTotalRisk, roundTrip.estimatedTotalRisk);
});

test('75. By Pips mode on USDJPY uses hydrated LIVE FX rate without stale referencePrice override', () => {
  clearLiveFxRates();
  hydrateLiveFxRates({
    rates: { USD: 1, JPY: 155 },
    source: 'LIVE',
    fetchedAt: new Date().toISOString(),
  });
  const res = calculatePositionSize({
    balance: 10000,
    riskPercent: 1.0,
    entryPrice: 0, // By Pips mode clears entryPrice
    stopLossPipsInput: 50,
    direction: 'BUY',
    pair: 'USDJPY',
    accountCurrency: 'USD',
  });
  assert.equal(res.rateDetails.source, RATE_SOURCES.LIVE);
  // 1 lot USDJPY = 1000 JPY/pip / 155 = $6.4516/pip -> 50 pips = $322.58/lot -> $100 / $322.58 = 0.31 lots
  assert.equal(res.safeLotSize, 0.31);
  assert.ok(res.estimatedTotalRisk <= res.targetCapitalAtRisk);
  clearLiveFxRates();
});

test('76. resolveDailyLossLimitAmount converts % to currency across USD and NGN cleanly', () => {
  const usd = resolveDailyLossLimitAmount({
    account: { startingBalance: 10000, currency: 'USD' },
    userSettings: { dailyLossLimit: 3 },
  });
  assert.equal(usd.enabled, true);
  assert.equal(usd.limitAmount, 300);
  assert.equal(usd.limitPercent, 3);

  const ngn = resolveDailyLossLimitAmount({
    account: { startingBalance: 1000000, currency: 'NGN' },
    userSettings: { dailyLossLimit: 2 },
  });
  assert.equal(ngn.enabled, true);
  assert.equal(ngn.limitAmount, 20000);
  assert.equal(ngn.limitPercent, 2);

  const zero = resolveDailyLossLimitAmount({
    account: { startingBalance: 10000 },
    userSettings: { dailyLossLimit: 0 },
  });
  assert.equal(zero.enabled, false);
  assert.equal(zero.limitAmount, null);

  const disabled = resolveDailyLossLimitAmount({
    account: { startingBalance: 10000, propFirmAccount: { dailyLossEnabled: false, dailyLossPercent: 5 } },
    userSettings: { dailyLossLimit: 3 },
  });
  assert.equal(disabled.enabled, false);
  assert.equal(disabled.source, 'DISABLED');

  const explicit = resolveDailyLossLimitAmount({
    account: { startingBalance: 10000, propFirmAccount: { dailyLossAmount: 450 } },
    userSettings: { dailyLossLimit: 3 },
  });
  assert.equal(explicit.enabled, true);
  assert.equal(explicit.limitAmount, 450);
  assert.equal(explicit.source, 'PROP_FIRM_AMOUNT');
});

test('77. Stem-verified broker suffix normalization handles non-dotted suffixes without corrupting real symbols', () => {
  assert.equal(normalizeSymbol('EURUSDm'), 'EURUSD');
  assert.equal(normalizeSymbol('XAUUSDm'), 'XAUUSD');
  assert.equal(normalizeSymbol('GBPUSDc'), 'GBPUSD');
  assert.equal(normalizeSymbol('EURUSDi'), 'EURUSD');
  assert.equal(normalizeSymbol('XAUUSD.raw'), 'XAUUSD');
  assert.equal(normalizeSymbol('XLMUSD'), 'XLMUSD');
  assert.equal(normalizeSymbol('BOOM1000'), 'BOOM1000');
});

test('78. clearCachedBrokerProfiles clears v3 and legacy storage keys completely', () => {
  const store = new Map();
  const prev = globalThis.localStorage;
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  try {
    store.set(BROKER_PROFILES_STORAGE_KEY, JSON.stringify([{ id: 'user-a', name: 'Private A' }]));
    store.set(LEGACY_BROKER_PROFILES_STORAGE_KEY, JSON.stringify([{ id: 'legacy-a', name: 'Legacy A' }]));
    clearCachedBrokerProfiles();
    assert.equal(store.has(BROKER_PROFILES_STORAGE_KEY), false);
    assert.equal(store.has(LEGACY_BROKER_PROFILES_STORAGE_KEY), false);
  } finally {
    globalThis.localStorage = prev;
  }
});

test('79. evaluateTradeRiskCheck blocks BREACHED account, overall drawdown breach, and respects dailyLossEnabled: false', () => {
  const calc = calculatePositionSize({ balance: 10000, riskPercent: 1.0, entryPrice: 1.1000, stopLoss: 1.0980, direction: 'BUY', pair: 'EURUSD' });

  const breached = evaluateTradeRiskCheck({
    calculationResult: calc,
    account: { startingBalance: 10000, currentBalance: 9500, propFirmAccount: { accountStatus: 'BREACHED' } },
  });
  assert.equal(breached.isPassed, false);
  assert.ok(breached.hardBlocks.some((b) => b.includes('ACCOUNT STATUS BLOCK')));

  const ddBreach = evaluateTradeRiskCheck({
    calculationResult: calc,
    account: {
      startingBalance: 10000,
      currentBalance: 9050,
      propFirmAccount: { maximumLossPercent: 10, dailyLossEnabled: false }, // $50 left overall
    },
  });
  assert.equal(ddBreach.isPassed, false);
  assert.ok(ddBreach.hardBlocks.some((b) => b.includes('OVERALL DRAWDOWN LIMIT')));

  const dailyDisabled = evaluateTradeRiskCheck({
    calculationResult: calc,
    account: {
      startingBalance: 10000,
      currentBalance: 10000,
      todayLossAmount: 900,
      propFirmAccount: { dailyLossEnabled: false, dailyLossPercent: 5 },
    },
  });
  assert.equal(dailyDisabled.isPassed, true);
  assert.equal(dailyDisabled.hardBlocks.length, 0);
});

test('80. evaluateTradeRiskCheck checks maxRiskPerTradePercent, maxOpenPositions, and invalid custom spec', () => {
  const calc = calculatePositionSize({ balance: 10000, riskPercent: 1.5, entryPrice: 1.1000, stopLoss: 1.0980, direction: 'BUY', pair: 'EURUSD' });
  const riskWarn = evaluateTradeRiskCheck({
    calculationResult: calc,
    account: { startingBalance: 10000, currentBalance: 10000, propFirmAccount: { maxRiskPerTradePercent: 1.0, maxOpenPositions: 2 } },
    openTradesCount: 2,
  });
  assert.equal(riskWarn.isPassed, false);
  assert.ok(riskWarn.warnings.some((w) => w.includes('prop-firm max risk per trade')));
  assert.ok(riskWarn.hardBlocks.some((b) => b.includes('MAX OPEN POSITIONS')));

  const badSpecCalc = calculatePositionSize({
    balance: 10000,
    riskPercent: 1.0,
    entryPrice: 1.1000,
    stopLoss: 1.0980,
    direction: 'BUY',
    pair: 'EURUSD',
    customSpec: { contractSize: 100000, tickSize: 0.0001, lotStep: 0.01, minLot: 5, maxLot: 1 },
  });
  const badSpecCheck = evaluateTradeRiskCheck({ calculationResult: badSpecCalc });
  assert.equal(badSpecCheck.isPassed, false);
  assert.ok(badSpecCheck.hardBlocks.some((b) => b.includes('INVALID BROKER SPEC')));
});

test('81. evaluateTradeRiskCheck formats breach amounts with account currency symbol (NGN/EUR/GBP)', () => {
  const cases = [
    { currency: 'NGN', sym: '₦', balance: 10000000, dailyLossAmount: 200000 },
    { currency: 'EUR', sym: '€', balance: 10000, dailyLossAmount: 200 },
    { currency: 'GBP', sym: '£', balance: 10000, dailyLossAmount: 200 },
  ];
  for (const { currency, sym, balance, dailyLossAmount } of cases) {
    const calc = calculatePositionSize({ balance, riskPercent: 5.0, entryPrice: 1.1000, stopLoss: 1.0980, direction: 'BUY', pair: 'EURUSD', accountCurrency: currency });
    const check = evaluateTradeRiskCheck({
      calculationResult: calc,
      account: { currency, startingBalance: balance, currentBalance: balance, propFirmAccount: { dailyLossAmount } },
    });
    assert.equal(check.isPassed, false);
    assert.ok(check.hardBlocks.some((b) => b.includes(sym)), `Expected ${sym} in ${check.hardBlocks.join(' | ')}`);
  }
});

test('82. generateRiskScenarios propagates PER_SIDE commission mode across all scenarios', () => {
  const perSideScenarios = generateRiskScenarios({
    balance: 10000,
    entryPrice: 1.1000,
    stopLoss: 1.0980,
    direction: 'BUY',
    pair: 'EURUSD',
    commissionPerLot: 3.5,
    commissionType: 'PER_SIDE',
  });
  const roundTripScenarios = generateRiskScenarios({
    balance: 10000,
    entryPrice: 1.1000,
    stopLoss: 1.0980,
    direction: 'BUY',
    pair: 'EURUSD',
    commissionPerLot: 7.0,
    commissionType: 'ROUND_TRIP',
  });
  assert.equal(perSideScenarios.length, 5);
  for (let i = 0; i < 5; i += 1) {
    assert.equal(perSideScenarios[i].safeLotSize, roundTripScenarios[i].safeLotSize);
    assert.equal(perSideScenarios[i].actualCommissionCost, roundTripScenarios[i].actualCommissionCost);
  }
});
