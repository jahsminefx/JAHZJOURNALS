const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const prisma = require('../src/config/prisma');
const propFirmRiskGuard = require('../src/services/propFirmRiskGuardService');
const propFirmRuleEngine = require('../src/services/propFirmRuleEngine');

describe('PropFirmRiskGuardService — Unit & Safety Guard Test Suite', () => {
  test('1. Helper functions correctly approximate pip size and pip value per lot', () => {
    assert.equal(propFirmRiskGuard.getPipSize('EURUSD'), 0.0001);
    assert.equal(propFirmRiskGuard.getPipSize('GBPJPY'), 0.01);
    assert.equal(propFirmRiskGuard.getPipSize('XAUUSD'), 0.1);
    assert.equal(propFirmRiskGuard.getPipSize('US30'), 1.0);

    assert.equal(propFirmRiskGuard.getApproxPipValuePerLot('EURUSD'), 10.0);
    assert.equal(propFirmRiskGuard.getApproxPipValuePerLot('XAUUSD'), 10.0);
  });

  test('2. Proposed trade within safe limits returns SAFE status and canExecuteSafely = true', async () => {
    // Stub getPropFirmComplianceReport
    const originalGetReport = propFirmRuleEngine.getPropFirmComplianceReport;
    propFirmRuleEngine.getPropFirmComplianceReport = async () => ({
      tradingAccountId: 'acc-1',
      accountName: '100k Challenge',
      currentBalance: 100000,
      dailyLoss: {
        enabled: true,
        limitAmount: 5000,
        remainingAllowanceAmount: 4500,
      },
      overallDrawdown: {
        drawdownType: 'STATIC',
        liquidationFloor: 90000,
        highWaterMark: 100000,
        drawdownLimitAmount: 10000,
        remainingAllowanceAmount: 10000,
      },
    });

    try {
      const evaluation = await propFirmRiskGuard.evaluateProposedTrade({
        tradingAccountId: 'acc-1',
        userId: 'user-1',
        lotSize: 1.0,
        entryPrice: 1.1000,
        stopLoss: 1.0980, // 20 pips = $200 risk
        pair: 'EURUSD',
        direction: 'BUY',
      });

      assert.equal(evaluation.status, 'SAFE');
      assert.equal(evaluation.canExecuteSafely, true);
      assert.equal(evaluation.estimatedTradeRisk, 200);
      assert.equal(evaluation.dailyLoss.remainingAfterTrade, 4300);
      assert.equal(evaluation.hardBlocks.length, 0);
    } finally {
      propFirmRuleEngine.getPropFirmComplianceReport = originalGetReport;
    }
  });

  test('3. Proposed trade exceeding daily loss allowance triggers POTENTIAL_BREACH and canExecuteSafely = false', async () => {
    const originalGetReport = propFirmRuleEngine.getPropFirmComplianceReport;
    propFirmRuleEngine.getPropFirmComplianceReport = async () => ({
      tradingAccountId: 'acc-2',
      accountName: '100k Challenge',
      currentBalance: 96000,
      dailyLoss: {
        enabled: true,
        limitAmount: 5000,
        remainingAllowanceAmount: 800, // Only $800 left today
      },
      overallDrawdown: {
        drawdownType: 'STATIC',
        liquidationFloor: 90000,
        highWaterMark: 100000,
        drawdownLimitAmount: 10000,
        remainingAllowanceAmount: 6000,
      },
    });

    try {
      const evaluation = await propFirmRiskGuard.evaluateProposedTrade({
        tradingAccountId: 'acc-2',
        userId: 'user-1',
        estimatedRiskAmount: 1200, // Proposed risk $1,200 > $800
        pair: 'EURUSD',
      });

      assert.equal(evaluation.status, 'POTENTIAL_BREACH');
      assert.equal(evaluation.canExecuteSafely, false);
      assert.ok(evaluation.hardBlocks.some((b) => b.includes('Daily Loss Breach Risk')));
    } finally {
      propFirmRuleEngine.getPropFirmComplianceReport = originalGetReport;
    }
  });

  test('4. Trade consuming near-threshold risk triggers CRITICAL warning', async () => {
    const originalGetReport = propFirmRuleEngine.getPropFirmComplianceReport;
    propFirmRuleEngine.getPropFirmComplianceReport = async () => ({
      tradingAccountId: 'acc-3',
      accountName: '100k Challenge',
      currentBalance: 98000,
      dailyLoss: {
        enabled: true,
        limitAmount: 5000,
        remainingAllowanceAmount: 1000,
      },
      overallDrawdown: {
        drawdownType: 'STATIC',
        liquidationFloor: 90000,
        highWaterMark: 100000,
        drawdownLimitAmount: 10000,
        remainingAllowanceAmount: 8000,
      },
    });

    try {
      // Limit 5000 * 0.15 = 750 margin threshold. Risk 500 leaves 500 <= 750 -> CRITICAL
      const evaluation = await propFirmRiskGuard.evaluateProposedTrade({
        tradingAccountId: 'acc-3',
        userId: 'user-1',
        estimatedRiskAmount: 500,
      });

      assert.equal(evaluation.status, 'CRITICAL');
      assert.equal(evaluation.canExecuteSafely, true);
      assert.ok(evaluation.warnings.some((w) => w.includes('Critical Margin')));
    } finally {
      propFirmRuleEngine.getPropFirmComplianceReport = originalGetReport;
    }
  });

  test('5. Server-side risk recalculation overrides tampered low client estimatedRiskAmount', async () => {
    const originalGetReport = propFirmRuleEngine.getPropFirmComplianceReport;
    propFirmRuleEngine.getPropFirmComplianceReport = async () => ({
      tradingAccountId: 'acc-5',
      accountName: '100k Challenge',
      currency: 'USD',
      currentBalance: 100000,
      dailyLoss: { enabled: true, limitAmount: 5000, remainingAllowanceAmount: 150 },
      overallDrawdown: {
        drawdownType: 'STATIC',
        liquidationFloor: 90000,
        highWaterMark: 100000,
        drawdownLimitAmount: 10000,
        remainingAllowanceAmount: 10000,
      },
    });

    try {
      // 1.0 lot EURUSD with 20-pip SL = $200 real risk, even though client claims $10
      const evaluation = await propFirmRiskGuard.evaluateProposedTrade({
        tradingAccountId: 'acc-5',
        userId: 'user-1',
        lotSize: 1.0,
        entryPrice: 1.1000,
        stopLoss: 1.0980,
        pair: 'EURUSD',
        direction: 'BUY',
        estimatedRiskAmount: 10,
      });

      assert.equal(evaluation.serverCalculatedRisk, 200);
      assert.equal(evaluation.estimatedTradeRisk, 200);
      assert.equal(evaluation.status, 'POTENTIAL_BREACH');
      assert.equal(evaluation.canExecuteSafely, false);
      assert.ok(evaluation.hardBlocks.some((b) => b.includes('Daily Loss Breach Risk')));
    } finally {
      propFirmRuleEngine.getPropFirmComplianceReport = originalGetReport;
    }
  });

  test('6. BREACHED and FAILED account statuses trigger hard block', async () => {
    const originalGetReport = propFirmRuleEngine.getPropFirmComplianceReport;
    for (const badStatus of ['BREACHED', 'FAILED']) {
      propFirmRuleEngine.getPropFirmComplianceReport = async () => ({
        tradingAccountId: `acc-${badStatus}`,
        accountName: 'Locked Challenge',
        currency: 'USD',
        accountStatus: badStatus,
        currentBalance: 90000,
        dailyLoss: { enabled: true, limitAmount: 5000, remainingAllowanceAmount: 5000 },
        overallDrawdown: {
          drawdownType: 'STATIC',
          liquidationFloor: 90000,
          highWaterMark: 100000,
          drawdownLimitAmount: 10000,
          remainingAllowanceAmount: 5000,
        },
      });
      try {
        const evaluation = await propFirmRiskGuard.evaluateProposedTrade({
          tradingAccountId: `acc-${badStatus}`,
          userId: 'user-1',
          estimatedRiskAmount: 50,
          pair: 'EURUSD',
        });
        assert.equal(evaluation.status, 'POTENTIAL_BREACH');
        assert.equal(evaluation.canExecuteSafely, false);
        assert.ok(evaluation.hardBlocks.some((b) => b.includes(`marked ${badStatus}`)));
      } finally {
        propFirmRuleEngine.getPropFirmComplianceReport = originalGetReport;
      }
    }
  });

  test('7. Enforces maxLotSize, maxOpenPositions, normalized restrictedSymbols (EURUSDm), and existingOpenRisk', async () => {
    const originalGetReport = propFirmRuleEngine.getPropFirmComplianceReport;
    const originalFindUnique = prisma.propFirmAccount.findUnique;
    const originalFindMany = prisma.trade.findMany;

    propFirmRuleEngine.getPropFirmComplianceReport = async () => ({
      tradingAccountId: 'acc-rules',
      accountName: 'Strict Rules Account',
      currency: 'USD',
      currentBalance: 100000,
      dailyLoss: { enabled: true, limitAmount: 5000, remainingAllowanceAmount: 400 },
      overallDrawdown: {
        drawdownType: 'STATIC',
        liquidationFloor: 90000,
        highWaterMark: 100000,
        drawdownLimitAmount: 10000,
        remainingAllowanceAmount: 10000,
      },
    });
    prisma.propFirmAccount.findUnique = async () => ({
      accountStatus: 'ACTIVE',
      restrictedSymbols: ['EURUSD'],
      maxLotSize: 2.0,
      maxOpenPositions: 2,
      maxRiskPerTradePercent: 0.5,
    });
    prisma.trade.findMany = async () => ([
      { id: 't1', riskAmount: 180 },
      { id: 't2', riskAmount: 150 },
    ]);

    try {
      const evaluation = await propFirmRiskGuard.evaluateProposedTrade({
        tradingAccountId: 'acc-rules',
        userId: 'user-1',
        lotSize: 2.5,
        entryPrice: 1.1000,
        stopLoss: 1.0996, // 4 pips * $25 = $100 new risk; open risk $330 -> combined $430 > $400 remaining
        pair: 'EURUSDm',
        direction: 'BUY',
      });

      assert.equal(evaluation.canExecuteSafely, false);
      assert.equal(evaluation.existingOpenRisk, 330);
      assert.equal(evaluation.combinedRisk, 430);
      assert.ok(evaluation.hardBlocks.some((b) => b.includes('Restricted Symbol')));
      assert.ok(evaluation.hardBlocks.some((b) => b.includes('Max Lot Exceeded')));
      assert.ok(evaluation.hardBlocks.some((b) => b.includes('Max Open Positions Exceeded')));
      assert.ok(evaluation.hardBlocks.some((b) => b.includes('Daily Loss Breach Risk')));
    } finally {
      propFirmRuleEngine.getPropFirmComplianceReport = originalGetReport;
      prisma.propFirmAccount.findUnique = originalFindUnique;
      prisma.trade.findMany = originalFindMany;
    }
  });

  test('8. maxSafeLotSize floors strictly to lotStep (0.001 and 0.01) and never rounds risk upward', async () => {
    const originalGetReport = propFirmRuleEngine.getPropFirmComplianceReport;
    propFirmRuleEngine.getPropFirmComplianceReport = async () => ({
      tradingAccountId: 'acc-floor',
      accountName: 'Precision Account',
      currency: 'USD',
      currentBalance: 10000,
      dailyLoss: { enabled: true, limitAmount: 500, remainingAllowanceAmount: 100 },
      overallDrawdown: {
        drawdownType: 'STATIC',
        liquidationFloor: 9000,
        highWaterMark: 10000,
        drawdownLimitAmount: 1000,
        remainingAllowanceAmount: 1000,
      },
    });

    try {
      // 13-pip SL EURUSD = $130/lot -> $100 allowance = 0.7692307... lots
      const res001 = await propFirmRiskGuard.evaluateProposedTrade({
        tradingAccountId: 'acc-floor',
        userId: 'user-1',
        lotSize: 0.5,
        entryPrice: 1.1000,
        stopLoss: 1.0987,
        pair: 'EURUSD',
        direction: 'BUY',
        customSpec: { contractSize: 100000, pipSize: 0.0001, tickSize: 0.00001, lotStep: 0.001, minLot: 0.001, maxLot: 100 },
      });
      assert.equal(res001.maxSafeLotSize, 0.769);
      assert.ok(res001.maxSafeLotSize * 130 <= 100);

      const res01 = await propFirmRiskGuard.evaluateProposedTrade({
        tradingAccountId: 'acc-floor',
        userId: 'user-1',
        lotSize: 0.5,
        entryPrice: 1.1000,
        stopLoss: 1.0987,
        pair: 'EURUSD',
        direction: 'BUY',
        customSpec: { contractSize: 100000, pipSize: 0.0001, tickSize: 0.00001, lotStep: 0.01, minLot: 0.01, maxLot: 100 },
      });
      assert.equal(res01.maxSafeLotSize, 0.76);
      assert.ok(res01.maxSafeLotSize * 130 <= 100);
    } finally {
      propFirmRuleEngine.getPropFirmComplianceReport = originalGetReport;
    }
  });
});
