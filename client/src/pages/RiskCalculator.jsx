import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { 
  Calculator, ShieldCheck, AlertTriangle, AlertCircle, CheckCircle2, 
  ArrowRight, Copy, Check, Sliders, ChevronDown, ChevronUp, Info, RefreshCw, Layers,
  Bookmark, Trash2
} from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../utils/api';
import { useAuth } from '../context/useAuth';
import Navbar from '../components/Navbar';
import Footer from '../components/Footer';
import SEO from '../components/SEO';
import Breadcrumbs from '../components/Breadcrumbs';
import { FadeIn, Reveal } from '../components/motion/MotionSystem';
import { useBrandMedia } from '../context/BrandMediaContext';
import YouTubeVideoSection from '../components/common/YouTubeVideoSection';
import { INSTRUMENT_SPECS, SPECIFICATION_SOURCES, getInstrumentSpec } from '../config/instrumentSpecs.js';
import { getMarketData, resolveExecutionPrice } from '../services/marketDataService.js';
import {
  getSavedBrokerProfiles,
  DEFAULT_BROKER_PROFILE,
  normalizeBrokerProfiles,
  setCachedBrokerProfiles,
  saveBrokerProfile,
  deleteBrokerProfile,
} from '../services/brokerProfileService.js';
import { 
  calculatePositionSize, 
  calculateReverseStopLoss, 
  calculateReverseRisk, 
  generateRiskScenarios,
  evaluateTradeRiskCheck 
} from '../services/riskCalculatorService.js';
import { SUPPORTED_CURRENCIES, getCurrencySymbol } from '../services/currencyConversionService.js';
import { FormSelect } from '../components/common/CustomSelect';

const RISK_PRESETS = [0.25, 0.5, 1.0, 1.5, 2.0];
const RR_PRESETS = [1, 2, 3, 5];
const CURRENCIES = SUPPORTED_CURRENCIES.map(c => c.code);

const RiskCalculator = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { user } = useAuth();
  const { featureVideos } = useBrandMedia();

  // Accounts & User Settings
  const [accounts, setAccounts] = useState([]);
  const [selectedAccountId, setSelectedAccountId] = useState('');
  const [userSettings, setUserSettings] = useState(null);
  const [openTrades, setOpenTrades] = useState([]);

  // Broker Profiles State (DB-backed when authenticated, localStorage fallback for guests)
  const [brokerProfiles, setBrokerProfiles] = useState(() => getSavedBrokerProfiles());
  const [selectedProfileId, setSelectedProfileId] = useState(DEFAULT_BROKER_PROFILE.id);
  const [newProfileName, setNewProfileName] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);

  // Form State
  const [accountBalance, setAccountBalance] = useState('10000');
  const [accountCurrency, setAccountCurrency] = useState('USD');
  const [pair, setPair] = useState('EURUSD');
  const [direction, setDirection] = useState('BUY');
  const [entryPrice, setEntryPrice] = useState('1.1000');
  const [stopLoss, setStopLoss] = useState('1.0980');
  const [takeProfit, setTakeProfit] = useState('1.1060');
  const [riskPercent, setRiskPercent] = useState('1.0');
  const [manualRiskAmount, setManualRiskAmount] = useState('');

  // Execution Costs & Broker Custom Specs
  const [spreadPips, setSpreadPips] = useState('0');
  const [slippagePips, setSlippagePips] = useState('0');
  const [commissionPerLot, setCommissionPerLot] = useState('0');

  // Broker Spec Accordion State
  const [specSource, setSpecSource] = useState(SPECIFICATION_SOURCES.STANDARD);
  const [isBrokerSpecsOpen, setIsBrokerSpecsOpen] = useState(false);
  const [customContractSize, setCustomContractSize] = useState('');
  const [customTickSize, setCustomTickSize] = useState('');
  const [customTickValue, setCustomTickValue] = useState('');
  const [customLotStep, setCustomLotStep] = useState('0.01');
  const [customMinLot, setCustomMinLot] = useState('0.01');
  const [customMaxLot, setCustomMaxLot] = useState('100');

  // Secondary Tools Accordion State
  const [isAdvancedToolsOpen, setIsAdvancedToolsOpen] = useState(false);
  const [manualConversionRate, setManualConversionRate] = useState('');
  const [reverseMode, setReverseMode] = useState('OFF'); // 'OFF' | 'REVERSE_SL' | 'REVERSE_RISK'
  const [manualLotSize, setManualLotSize] = useState('0.50');

  // UI state
  const [isCopied, setIsCopied] = useState(false);

  // Market Data Feed
  const marketData = useMemo(() => getMarketData(pair), [pair]);

  // Standard Spec
  const standardSpec = useMemo(() => getInstrumentSpec(pair), [pair]);

  // Active Custom Spec
  const activeCustomSpec = useMemo(() => {
    if (specSource !== SPECIFICATION_SOURCES.CUSTOM) return null;
    return {
      contractSize: customContractSize || standardSpec.contractSize,
      tickSize: customTickSize || standardSpec.tickSize,
      tickValue: customTickValue || standardSpec.tickValue,
      lotStep: customLotStep || standardSpec.lotStep,
      minLot: customMinLot || standardSpec.minLot,
      maxLot: customMaxLot || standardSpec.maxLot,
    };
  }, [specSource, customContractSize, customTickSize, customTickValue, customLotStep, customMinLot, customMaxLot, standardSpec]);

  // Load Accounts & User Preferences (only when authenticated)
  useEffect(() => {
    if (!user) return;
    let cancelled = false;

    const fetchData = async () => {
      try {
        const [accRes, settingsRes, openTradesRes] = await Promise.all([
          api.get('/accounts').catch(() => ({ data: [] })),
          api.get('/users/settings').catch(() => ({ data: null })),
          api.get('/trades?status=ACTIVE').catch(() => ({ data: { trades: [] } })),
        ]);
        if (cancelled) return;

        const fetchedAccounts = accRes.data || [];
        setAccounts(fetchedAccounts);
        if (settingsRes.data) {
          setUserSettings(settingsRes.data);
          if (Array.isArray(settingsRes.data.brokerProfiles) && settingsRes.data.brokerProfiles.length > 0) {
            const hydrated = normalizeBrokerProfiles(settingsRes.data.brokerProfiles);
            setBrokerProfiles(hydrated);
            setCachedBrokerProfiles(hydrated);
          }
        }

        const fetchedOpenTrades = openTradesRes.data?.trades || openTradesRes.data || [];
        setOpenTrades(Array.isArray(fetchedOpenTrades) ? fetchedOpenTrades : []);

        const paramAccId = searchParams.get('accountId');
        const targetAcc = fetchedAccounts.find(a => a.id === paramAccId) || fetchedAccounts[0];
        if (targetAcc) {
          setSelectedAccountId(targetAcc.id);
          const bal = targetAcc.currentBalance ?? targetAcc.accountBalance ?? targetAcc.startingBalance ?? 10000;
          setAccountBalance(String(bal));
          if (targetAcc.currency) setAccountCurrency(targetAcc.currency);
        }
      } catch (_) {}
    };

    fetchData();
    return () => {
      cancelled = true;
    };
  }, [user, searchParams]);

  // Open trade risk strictly scoped to the selected trading account
  const existingOpenTradeRisk = useMemo(() => {
    if (!selectedAccountId) return 0;
    return openTrades
      .filter((t) => t.tradingAccountId === selectedAccountId)
      .reduce((sum, t) => sum + (Number(t.riskAmount) || 0), 0);
  }, [openTrades, selectedAccountId]);

  const applyBrokerProfile = (profile) => {
    if (!profile) return;
    setSelectedProfileId(profile.id);
    if (profile.defaultSpreadPips !== undefined) setSpreadPips(String(profile.defaultSpreadPips));
    if (profile.defaultSlippagePips !== undefined) setSlippagePips(String(profile.defaultSlippagePips));
    if (profile.commissionPerLot !== undefined) setCommissionPerLot(String(profile.commissionPerLot));

    const override = profile.instrumentOverrides?.[pair];
    if (override) {
      setSpecSource(SPECIFICATION_SOURCES.CUSTOM);
      setCustomContractSize(override.contractSize !== undefined ? String(override.contractSize) : '');
      setCustomTickSize(override.tickSize !== undefined ? String(override.tickSize) : '');
      setCustomTickValue(override.tickValue !== undefined ? String(override.tickValue) : '');
      setCustomLotStep(override.lotStep !== undefined ? String(override.lotStep) : '0.01');
      setCustomMinLot(override.minLot !== undefined ? String(override.minLot) : '0.01');
      setCustomMaxLot(override.maxLot !== undefined ? String(override.maxLot) : '100');
    } else {
      setSpecSource(SPECIFICATION_SOURCES.STANDARD);
      setCustomContractSize('');
      setCustomTickSize('');
      setCustomTickValue('');
      setCustomLotStep('0.01');
      setCustomMinLot('0.01');
      setCustomMaxLot('100');
    }
  };

  const handleSaveBrokerProfile = async () => {
    const trimmedName = newProfileName.trim();
    if (!trimmedName) {
      toast.error('Please enter a name for the broker profile.');
      return;
    }
    if (savingProfile) return;

    const toPositiveOrUndefined = (val) => {
      if (val === '' || val === null || val === undefined) return undefined;
      const n = Number(val);
      return Number.isFinite(n) && n > 0 ? n : undefined;
    };

    const existingCustomOverride = {};
    const cContract = toPositiveOrUndefined(customContractSize);
    const cTickSize = toPositiveOrUndefined(customTickSize);
    const cTickValue = toPositiveOrUndefined(customTickValue);
    const cLotStep = toPositiveOrUndefined(customLotStep);
    const cMinLot = toPositiveOrUndefined(customMinLot);
    const cMaxLot = toPositiveOrUndefined(customMaxLot);
    if (cContract !== undefined) existingCustomOverride.contractSize = cContract;
    if (cTickSize !== undefined) existingCustomOverride.tickSize = cTickSize;
    if (cTickValue !== undefined) existingCustomOverride.tickValue = cTickValue;
    if (cLotStep !== undefined) existingCustomOverride.lotStep = cLotStep;
    if (cMinLot !== undefined) existingCustomOverride.minLot = cMinLot;
    if (cMaxLot !== undefined) existingCustomOverride.maxLot = cMaxLot;

    const profilePayload = {
      id: `broker_profile_${Date.now()}`,
      name: trimmedName,
      accountCurrency: accountCurrency || 'USD',
      commissionPerLot: Math.max(0, Number(commissionPerLot) || 0),
      commissionType: 'ROUND_TRIP',
      defaultSpreadPips: Math.max(0, Number(spreadPips) || 0),
      defaultSlippagePips: Math.max(0, Number(slippagePips) || 0),
      instrumentOverrides:
        specSource === SPECIFICATION_SOURCES.CUSTOM && Object.keys(existingCustomOverride).length > 0
          ? { [pair]: existingCustomOverride }
          : {},
      updatedAt: new Date().toISOString(),
    };

    const nextProfiles = normalizeBrokerProfiles([
      ...brokerProfiles.filter((p) => p.id !== DEFAULT_BROKER_PROFILE.id),
      profilePayload,
    ]);

    if (!user) {
      const saved = saveBrokerProfile(profilePayload);
      if (!saved) {
        toast.error('Failed to save broker profile locally.');
        return;
      }
      const updatedLocal = getSavedBrokerProfiles();
      setBrokerProfiles(updatedLocal);
      setSelectedProfileId(saved.id);
      setNewProfileName('');
      toast.success(`Saved broker profile "${trimmedName}" locally.`);
      return;
    }

    setSavingProfile(true);
    try {
      const { data } = await api.put('/users/settings/risk', { brokerProfiles: nextProfiles });
      const persisted = normalizeBrokerProfiles(data?.brokerProfiles || nextProfiles);
      setBrokerProfiles(persisted);
      setCachedBrokerProfiles(persisted);
      setUserSettings((prev) => ({ ...(prev || {}), brokerProfiles: persisted }));
      setSelectedProfileId(profilePayload.id);
      setNewProfileName('');
      toast.success(`Saved broker profile "${trimmedName}" to your account.`);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to save broker profile.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleDeleteBrokerProfile = async (profileId) => {
    if (!profileId || profileId === DEFAULT_BROKER_PROFILE.id || savingProfile) return;
    const nextProfiles = normalizeBrokerProfiles(brokerProfiles.filter((p) => p.id !== profileId));

    if (!user) {
      if (deleteBrokerProfile(profileId)) {
        setBrokerProfiles(getSavedBrokerProfiles());
        if (selectedProfileId === profileId) {
          applyBrokerProfile(DEFAULT_BROKER_PROFILE);
        }
        toast.success('Broker profile deleted.');
      }
      return;
    }

    setSavingProfile(true);
    try {
      const { data } = await api.put('/users/settings/risk', { brokerProfiles: nextProfiles });
      const persisted = normalizeBrokerProfiles(data?.brokerProfiles || nextProfiles);
      setBrokerProfiles(persisted);
      setCachedBrokerProfiles(persisted);
      setUserSettings((prev) => ({ ...(prev || {}), brokerProfiles: persisted }));
      if (selectedProfileId === profileId) {
        applyBrokerProfile(DEFAULT_BROKER_PROFILE);
      }
      toast.success('Broker profile deleted.');
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to delete broker profile.');
    } finally {
      setSavingProfile(false);
    }
  };

  // Account Dropdown Handler
  const handleAccountChange = (e) => {
    const accId = e.target.value;
    setSelectedAccountId(accId);
    const acc = accounts.find(a => a.id === accId);
    if (acc) {
      const bal = acc.currentBalance ?? acc.accountBalance ?? acc.startingBalance ?? 10000;
      setAccountBalance(String(bal));
      if (acc.currency) setAccountCurrency(acc.currency);
    }
  };

  const selectedAccount = useMemo(() => {
    return accounts.find(a => a.id === selectedAccountId) || null;
  }, [accounts, selectedAccountId]);

  // Price Mode Click Handlers
  const handleApplyMarketPrice = (mode) => {
    const resolved = resolveExecutionPrice({ marketData, direction, priceMode: mode });
    if (resolved) {
      setEntryPrice(String(resolved));
      toast.success(`Entry set to ${mode} price (${resolved})`);
    } else {
      toast.error('Market price feed unavailable for this selection');
    }
  };

  // Main Calculation Result
  const calc = useMemo(() => {
    return calculatePositionSize({
      balance: accountBalance,
      riskPercent,
      riskAmountInput: manualRiskAmount,
      entryPrice,
      stopLoss,
      takeProfit,
      direction,
      pair,
      accountCurrency,
      customSpec: activeCustomSpec,
      manualConversionRate,
      spreadPips,
      slippagePips,
      commissionPerLot,
      marketData,
    });
  }, [accountBalance, riskPercent, manualRiskAmount, entryPrice, stopLoss, takeProfit, direction, pair, accountCurrency, activeCustomSpec, manualConversionRate, spreadPips, slippagePips, commissionPerLot, marketData]);

  // Single Compact Safety Evaluation
  const riskCheck = useMemo(() => {
    return evaluateTradeRiskCheck({
      calculationResult: calc,
      userSettings: userSettings?.tradingPreferences || userSettings || {},
      account: selectedAccount,
      existingOpenTradeRisk,
    });
  }, [calc, userSettings, selectedAccount, existingOpenTradeRisk]);

  // Scenario Simulator Matrix
  const scenarioMatrix = useMemo(() => {
    return generateRiskScenarios({
      balance: accountBalance,
      entryPrice,
      stopLoss,
      direction,
      pair,
      accountCurrency,
      customSpec: activeCustomSpec,
      manualConversionRate,
      spreadPips,
      slippagePips,
      commissionPerLot,
    });
  }, [accountBalance, entryPrice, stopLoss, direction, pair, accountCurrency, activeCustomSpec, manualConversionRate, spreadPips, slippagePips, commissionPerLot]);

  // Reverse Calculations
  const reverseSLResult = useMemo(() => {
    if (reverseMode !== 'REVERSE_SL') return null;
    return calculateReverseStopLoss({
      balance: accountBalance,
      riskPercent,
      lotSize: manualLotSize,
      pair,
      entryPrice,
      direction,
      accountCurrency,
      customSpec: activeCustomSpec,
      manualConversionRate,
    });
  }, [reverseMode, accountBalance, riskPercent, manualLotSize, pair, entryPrice, direction, accountCurrency, activeCustomSpec, manualConversionRate]);

  const reverseRiskResult = useMemo(() => {
    if (reverseMode !== 'REVERSE_RISK') return null;
    return calculateReverseRisk({
      balance: accountBalance,
      lotSize: manualLotSize,
      entryPrice,
      stopLoss,
      direction,
      pair,
      accountCurrency,
      customSpec: activeCustomSpec,
      manualConversionRate,
    });
  }, [reverseMode, accountBalance, manualLotSize, entryPrice, stopLoss, direction, pair, accountCurrency, activeCustomSpec, manualConversionRate]);

  // R:R Quick Preset
  const applyRRPreset = (rrMultiplier) => {
    const entry = Number(entryPrice);
    const slPips = calc.stopLossPips;
    if (!entry || !slPips) {
      toast.error('Enter Entry Price and Stop Loss first');
      return;
    }
    const targetPipsDistance = slPips * rrMultiplier * calc.spec.pipSize;
    let newTP = direction === 'BUY' ? entry + targetPipsDistance : entry - targetPipsDistance;
    setTakeProfit(newTP.toFixed(calc.spec.pricePrecision || 5));
  };

  // Reset Calculator
  const handleReset = () => {
    setEntryPrice('1.1000');
    setStopLoss('1.0980');
    setTakeProfit('1.1060');
    setRiskPercent('1.0');
    setManualRiskAmount('');
    setSpreadPips('0');
    setSlippagePips('0');
    setCommissionPerLot('0');
    setSpecSource(SPECIFICATION_SOURCES.STANDARD);
    setManualConversionRate('');
    setReverseMode('OFF');
    toast.success('Calculator reset to default settings');
  };

  // Copy Summary
  const handleCopySummary = () => {
    const sym = getCurrencySymbol(accountCurrency);
    const text = `[JAHZJOURNALS RISK CALCULATOR]
Pair: ${pair} (${direction}) | Position Size: ${calc.safeLotSize} lots
Entry: ${entryPrice} | SL: ${stopLoss} (${calc.stopLossPips} pips)
Target Risk: ${sym}${calc.targetCapitalAtRisk} (${riskPercent}%)
Actual Risk: ${sym}${calc.estimatedTotalRisk} (Buffer: ${sym}${calc.unusedRiskBuffer})
R:R Ratio: 1:${calc.riskRewardRatio || 'N/A'}
Safety Check: ${riskCheck.status === 'PASS' ? '✅ SAFE' : riskCheck.status === 'WARN' ? '⚠️ REVIEW REQUIRED' : '🚨 BLOCKED'}`;

    navigator.clipboard.writeText(text);
    setIsCopied(true);
    toast.success('Position summary copied');
    setTimeout(() => setIsCopied(false), 2000);
  };

  // Apply to New Trade
  const handleApplyToNewTrade = () => {
    if (!riskCheck.isPassed) {
      toast.error('Cannot apply trade: Risk and safety evaluation is BLOCKED.');
      return;
    }

    const query = new URLSearchParams({
      pair,
      direction,
      entryPrice,
      stopLoss,
      takeProfit,
      lotSize: String(calc.safeLotSize),
      riskAmount: String(calc.estimatedTotalRisk),
      tradingAccountId: selectedAccountId || '',
    }).toString();

    navigate(`/trades/new?${query}`);
  };

  const calculatorContent = (
    <div className="max-w-6xl mx-auto space-y-5 font-sans text-foreground pb-12">
      <SEO 
        title="Forex Position Size & Lot Size Risk Calculator | JAHZJOURNALS"
        description="Free Forex, Gold (XAUUSD), Indices (US30, NAS100), and Crypto position size and risk calculator. Calculate exact broker-safe lot sizes, stop loss pips, and multi-currency account risk."
        canonical="https://jahzjournal.com/risk-calculator"
      />

      <Breadcrumbs />

      {/* Sleek Compact Header */}
      <FadeIn direction="up" delay={0} duration={560} distance={14}>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-surface p-4 rounded-2xl border border-border/80 shadow-md">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-emerald-500/10 border border-emerald-500/20 rounded-xl text-emerald-400">
              <Calculator size={22} />
            </div>
            <div>
              <h1 className="text-base sm:text-lg font-black text-foreground tracking-tight">
                Position Size & Risk Calculator
              </h1>
              <p className="text-xs text-muted">
                Deterministic broker-aware lot sizing & pre-trade risk check.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 self-start sm:self-auto">
            <button
              type="button"
              onClick={handleReset}
              className="px-3 py-1.5 bg-surface-muted hover:bg-surface border border-border rounded-xl text-xs font-bold text-muted hover:text-foreground flex items-center gap-1.5 transition-all cursor-pointer"
            >
              <RefreshCw size={13} /> Reset
            </button>
          </div>
        </div>
      </FadeIn>

      {/* Main 2-Column Desktop Grid Layout */}
      <div className="grid gap-5 lg:grid-cols-12 items-start">
        
        {/* LEFT COLUMN — TRADE SETUP (7 Columns) */}
        <FadeIn direction="up" delay={80} duration={600} distance={16} className="lg:col-span-7 space-y-5">
          <div className="bg-surface p-5 sm:p-6 rounded-2xl border border-border shadow-xl space-y-4">
            <h2 className="text-xs font-bold uppercase tracking-wider text-foreground flex items-center gap-2 border-b border-border pb-3">
              <Calculator size={16} className="text-emerald-400" />
              1. Trade Setup
            </h2>

            {/* Account & Currency Selection */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-muted mb-1">Trading Account</label>
                <FormSelect
                  value={selectedAccountId}
                  onChange={handleAccountChange}
                  className="w-full bg-surface-muted border border-border rounded-xl px-3 py-2 text-xs font-bold text-foreground focus:border-emerald-500 focus:outline-none"
                >
                  <option value="">Custom Trading Account</option>
                  {accounts.map((acc) => {
                    const accName = acc.name || acc.accountName || acc.propFirmName || acc.brokerName || 'Trading Account';
                    const rawBal = acc.currentBalance ?? acc.accountBalance ?? acc.startingBalance ?? 0;
                    const numBal = Number(rawBal);
                    const formattedBal = Number.isNaN(numBal) ? '0' : numBal.toLocaleString();
                    const accSym = getCurrencySymbol(acc.currency || 'USD');
                    return (
                      <option key={acc.id} value={acc.id}>
                        {accName} ({accSym}{formattedBal}) {acc.isPropFirmAccount ? '🏆 Prop Firm' : ''}
                      </option>
                    );
                  })}
                </FormSelect>
              </div>

              <div>
                <label className="block text-xs font-semibold text-muted mb-1">Account Currency</label>
                <FormSelect
                  value={accountCurrency}
                  onChange={(e) => setAccountCurrency(e.target.value)}
                  className="w-full bg-surface-muted border border-border rounded-xl px-3 py-2 text-xs font-bold text-foreground focus:border-emerald-500 focus:outline-none"
                >
                  {CURRENCIES.map(c => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </FormSelect>
              </div>
            </div>

            {/* Balance & Risk % Row */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-muted mb-1">Account Balance ({accountCurrency})</label>
                <input
                  type="number"
                  step="any"
                  value={accountBalance}
                  onChange={(e) => setAccountBalance(e.target.value)}
                  className="w-full bg-surface-muted border border-border rounded-xl px-3.5 py-2 text-sm font-bold text-emerald-400 focus:border-emerald-500 focus:outline-none"
                  placeholder="10000"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-semibold text-muted">Risk Percentage (%)</label>
                  <span className="text-[11px] font-bold text-amber-400 font-mono">{getCurrencySymbol(accountCurrency)}{calc.targetCapitalAtRisk}</span>
                </div>
                <input
                  type="number"
                  step="0.1"
                  value={riskPercent}
                  onChange={(e) => {
                    setRiskPercent(e.target.value);
                    setManualRiskAmount('');
                  }}
                  className="w-full bg-surface-muted border border-border rounded-xl px-3.5 py-2 text-sm font-bold text-amber-400 focus:border-amber-500 focus:outline-none"
                  placeholder="1.0"
                />
              </div>
            </div>

            {/* Quick Risk Presets */}
            <div className="flex items-center justify-between gap-2 pt-0.5">
              <span className="text-[11px] font-semibold text-muted">Quick Risk Presets:</span>
              <div className="flex flex-wrap gap-1.5">
                {RISK_PRESETS.map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => {
                      setRiskPercent(String(p));
                      setManualRiskAmount('');
                    }}
                    className={`px-2.5 py-1 text-xs font-bold rounded-lg border transition-all ${
                      Number(riskPercent) === p ? 'bg-amber-500/20 border-amber-500 text-amber-400' : 'bg-surface-muted border-border text-muted hover:text-foreground'
                    }`}
                  >
                    {p}%
                  </button>
                ))}
              </div>
            </div>

            {/* Instrument & Direction Row */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-border/80">
              <div>
                <label className="block text-xs font-semibold text-muted mb-1">Instrument / Pair</label>
                <FormSelect
                  value={pair}
                  onChange={(e) => {
                    const newPair = e.target.value;
                    setPair(newPair);
                    const md = getMarketData(newPair);
                    if (md.mid) setEntryPrice(String(md.mid));
                  }}
                  className="w-full bg-surface-muted border border-border rounded-xl px-3 py-2 text-xs font-bold text-foreground focus:border-emerald-500 focus:outline-none"
                >
                  {Object.keys(INSTRUMENT_SPECS).map((sym) => (
                    <option key={sym} value={sym}>
                      {INSTRUMENT_SPECS[sym].displayName} ({INSTRUMENT_SPECS[sym].assetClass})
                    </option>
                  ))}
                </FormSelect>
              </div>

              <div>
                <label className="block text-xs font-semibold text-muted mb-1">Trade Direction</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setDirection('BUY')}
                    className={`py-2 text-xs font-bold rounded-xl border transition-all ${
                      direction === 'BUY' ? 'bg-emerald-500/20 border-emerald-500 text-emerald-400' : 'border-border text-muted hover:text-foreground'
                    }`}
                  >
                    📈 BUY (Long)
                  </button>
                  <button
                    type="button"
                    onClick={() => setDirection('SELL')}
                    className={`py-2 text-xs font-bold rounded-xl border transition-all ${
                      direction === 'SELL' ? 'bg-rose-500/20 border-rose-500 text-rose-400' : 'border-border text-muted hover:text-foreground'
                    }`}
                  >
                    📉 SELL (Short)
                  </button>
                </div>
              </div>
            </div>

            {/* Entry, Stop Loss, Take Profit Row */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-semibold text-muted">Entry Price</label>
                  {marketData.bid && (
                    <div className="flex gap-1 text-[10px]">
                      <button type="button" onClick={() => handleApplyMarketPrice('ASK')} className="text-emerald-400 hover:underline font-semibold">Ask</button>
                      <span className="text-muted">|</span>
                      <button type="button" onClick={() => handleApplyMarketPrice('BID')} className="text-rose-400 hover:underline font-semibold">Bid</button>
                    </div>
                  )}
                </div>
                <input
                  type="number"
                  step="any"
                  value={entryPrice}
                  onChange={(e) => setEntryPrice(e.target.value)}
                  className="w-full bg-surface-muted border border-border rounded-xl px-3 py-2 text-xs font-mono font-bold text-foreground focus:border-emerald-500 focus:outline-none"
                  placeholder="1.1000"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-semibold text-muted">Stop Loss</label>
                  <span className="text-[10px] text-muted font-mono">{calc.stopLossPips} pips</span>
                </div>
                <input
                  type="number"
                  step="any"
                  value={stopLoss}
                  onChange={(e) => setStopLoss(e.target.value)}
                  className="w-full bg-surface-muted border border-border rounded-xl px-3 py-2 text-xs font-mono font-bold text-rose-400 focus:border-rose-500 focus:outline-none"
                  placeholder="1.0980"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-semibold text-muted">Take Profit</label>
                  <span className="text-[10px] text-muted font-mono">{calc.takeProfitPips} pips</span>
                </div>
                <input
                  type="number"
                  step="any"
                  value={takeProfit}
                  onChange={(e) => setTakeProfit(e.target.value)}
                  className="w-full bg-surface-muted border border-border rounded-xl px-3 py-2 text-xs font-mono font-bold text-emerald-400 focus:border-emerald-500 focus:outline-none"
                  placeholder="1.1060"
                />
              </div>
            </div>

            {/* Quick R:R Presets */}
            <div className="flex items-center justify-between gap-2 pt-1">
              <span className="text-[11px] font-semibold text-muted">Quick Target R:R:</span>
              <div className="flex gap-1.5">
                {RR_PRESETS.map((multiplier) => (
                  <button
                    key={multiplier}
                    type="button"
                    onClick={() => applyRRPreset(multiplier)}
                    className="px-2.5 py-1 bg-surface-muted border border-border rounded-lg text-xs font-bold text-muted hover:text-emerald-400 hover:border-emerald-500/50 transition-all"
                  >
                    1:{multiplier}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </FadeIn>

        {/* RIGHT COLUMN — RESULTS, SAFETY & ACTIONS (5 Columns) */}
        <FadeIn direction="up" delay={150} duration={620} distance={16} className="lg:col-span-5 space-y-5">

          {/* SECTION 2 — POSITION SIZE RESULT (HERO DISPLAY CARD) */}
          <div className="bg-surface p-6 rounded-2xl border border-emerald-500/40 shadow-2xl space-y-5 relative overflow-hidden">
            <div className="absolute -right-8 -top-8 h-28 w-28 rounded-full bg-emerald-500/10 blur-xl pointer-events-none" />

            <div className="text-center space-y-1">
              <span className="text-xs font-black uppercase tracking-widest text-muted">Calculated Position Size</span>
              <div className="text-5xl sm:text-6xl font-black text-emerald-400 tracking-tight my-1">
                {calc.safeLotSize} <span className="text-xl text-emerald-500 font-bold">LOTS</span>
              </div>
              <p className="text-[11px] text-muted">
                Safe Executable Lot (Step: <span className="font-mono font-bold text-foreground">{calc.lotStep}</span>)
              </p>
            </div>

            {/* Compact Results Grid */}
            <div className="grid grid-cols-2 gap-2 text-xs pt-3 border-t border-border/80">
              <div className="p-2.5 bg-surface-muted rounded-xl border border-border">
                <span className="text-muted block text-[10px]">Target Risk ({riskPercent}%)</span>
                <span className="font-bold font-mono text-foreground">{getCurrencySymbol(accountCurrency)}{calc.targetCapitalAtRisk}</span>
              </div>
              <div className="p-2.5 bg-surface-muted rounded-xl border border-border">
                <span className="text-muted block text-[10px]">Actual Executable Risk</span>
                <span className="font-bold font-mono text-rose-400">{getCurrencySymbol(accountCurrency)}{calc.estimatedTotalRisk}</span>
              </div>
              <div className="p-2.5 bg-surface-muted rounded-xl border border-border">
                <span className="text-muted block text-[10px]">Stop Loss Distance</span>
                <span className="font-bold font-mono text-foreground">{calc.stopLossPips} pips</span>
              </div>
              <div className="p-2.5 bg-surface-muted rounded-xl border border-border">
                <span className="text-muted block text-[10px]">Target Risk / Reward</span>
                <span className="font-bold font-mono text-emerald-400">1 : {calc.riskRewardRatio || 'N/A'}</span>
              </div>
            </div>
          </div>

          {/* SECTION 3 — CAN I TAKE THIS TRADE? (SAFETY CHECK CARD) */}
          <div className={`p-5 rounded-2xl border shadow-xl space-y-3 ${
            riskCheck.status === 'PASS' 
              ? 'bg-emerald-500/5 border-emerald-500/40' 
              : riskCheck.status === 'WARN'
                ? 'bg-amber-500/5 border-amber-500/40'
                : 'bg-rose-500/5 border-rose-500/40'
          }`}>
            <div className="flex items-center justify-between border-b border-border/60 pb-2.5">
              <h3 className="text-xs font-black uppercase tracking-wider text-foreground">Can I Take This Trade?</h3>
              <span className={`px-3 py-0.5 rounded-full text-xs font-black uppercase tracking-wide ${
                riskCheck.status === 'PASS'
                  ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                  : riskCheck.status === 'WARN'
                    ? 'bg-amber-500/20 text-amber-400 border border-amber-500/30'
                    : 'bg-rose-500/20 text-rose-400 border border-rose-500/30'
              }`}>
                {riskCheck.status === 'PASS' ? '✅ SAFE TO EXECUTE' : riskCheck.status === 'WARN' ? '⚠️ REVIEW REQUIRED' : '🚨 TRADE BLOCKED'}
              </span>
            </div>

            <p className="text-xs font-semibold text-foreground leading-relaxed">
              {riskCheck.summaryMessage}
            </p>

            {/* Consolidated Bullet Checklist */}
            <div className="space-y-1.5 pt-1 text-xs">
              {riskCheck.checklist.map((item, idx) => (
                <div key={idx} className="flex items-center justify-between">
                  <span className="text-muted flex items-center gap-1.5 text-[11px]">
                    {item.status === 'PASS' && <CheckCircle2 size={13} className="text-emerald-400 shrink-0" />}
                    {item.status === 'WARN' && <AlertTriangle size={13} className="text-amber-400 shrink-0" />}
                    {item.status === 'FAIL' && <AlertCircle size={13} className="text-rose-400 shrink-0" />}
                    <span>{item.label}</span>
                  </span>
                  <span className="font-mono text-[10px] font-bold text-foreground">{item.detail}</span>
                </div>
              ))}
            </div>
          </div>

          {/* SECTION 5 — PRIMARY ACTIONS & MANDATORY DISCLAIMER */}
          <div className="space-y-3">
            <button
              type="button"
              onClick={handleApplyToNewTrade}
              disabled={!riskCheck.isPassed}
              className={`w-full py-3.5 px-4 font-black text-xs rounded-xl shadow-lg transition-all flex items-center justify-center gap-2 ${
                riskCheck.isPassed 
                  ? 'bg-emerald-500 hover:bg-emerald-400 text-slate-950 shadow-emerald-500/20' 
                  : 'bg-surface-muted text-muted cursor-not-allowed border border-border'
              }`}
            >
              <span>Apply Position Size to New Trade</span>
              <ArrowRight size={16} />
            </button>

            <button
              type="button"
              onClick={handleCopySummary}
              className="w-full py-2 bg-surface-muted hover:bg-surface border border-border rounded-xl text-xs font-bold text-muted hover:text-foreground transition-all flex items-center justify-center gap-1.5"
            >
              {isCopied ? <Check size={14} className="text-emerald-400" /> : <Copy size={14} />}
              <span>{isCopied ? 'Summary Copied!' : 'Copy Summary'}</span>
            </button>

            {/* MANDATORY BROKER DISCLAIMER */}
            <div className="p-3 bg-surface-muted/50 border border-border rounded-xl text-[11px] text-muted-foreground flex gap-2 items-start leading-relaxed">
              <Info size={15} className="shrink-0 text-amber-400 mt-0.5" />
              <p>
                <strong>Broker Specification Disclaimer:</strong> Broker contract specifications can vary by broker. Always verify tick size, tick value, contract size, lot step and minimum/maximum lot requirements with your broker before executing a live trade.
              </p>
            </div>
          </div>

        </FadeIn>
      </div>

      {/* SECTION 4 — BROKER SPECIFICATION (COLLAPSED BY DEFAULT) */}
      <div className="bg-surface rounded-2xl border border-border shadow-md overflow-hidden">
        <button
          type="button"
          onClick={() => setIsBrokerSpecsOpen(!isBrokerSpecsOpen)}
          className="w-full px-5 py-3.5 flex items-center justify-between text-xs font-bold text-muted hover:text-foreground transition-all"
        >
          <span className="flex items-center gap-2">
            <Sliders size={15} className="text-emerald-400" />
            Broker Specification: <span className="text-foreground">{calc.isCustomSpec ? 'Custom Broker Spec' : `Standard (${pair})`}</span>
          </span>
          {isBrokerSpecsOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
        </button>

        {isBrokerSpecsOpen && (
          <div className="p-5 bg-surface-muted/30 border-t border-border space-y-4 text-xs">
            {/* Saved Broker Profiles Bar */}
            <div className="p-3 bg-surface rounded-xl border border-border space-y-2.5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <span className="font-semibold text-muted flex items-center gap-1.5">
                  <Bookmark size={13} className="text-emerald-400" />
                  Saved Broker Profile:
                </span>
                <div className="flex items-center gap-2">
                  <FormSelect
                    aria-label="Saved Broker Profile"
                    value={selectedProfileId}
                    onChange={(e) => {
                      const chosen = brokerProfiles.find((p) => p.id === e.target.value);
                      if (chosen) applyBrokerProfile(chosen);
                    }}
                    className="bg-surface-muted border border-border rounded-lg px-2.5 py-1 text-xs font-semibold text-foreground focus:border-emerald-500 focus:outline-none"
                  >
                    {brokerProfiles.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </FormSelect>
                  {selectedProfileId !== DEFAULT_BROKER_PROFILE.id && (
                    <button
                      type="button"
                      onClick={() => handleDeleteBrokerProfile(selectedProfileId)}
                      disabled={savingProfile}
                      title="Delete selected broker profile"
                      aria-label="Delete selected broker profile"
                      className="p-1.5 rounded-lg border border-border text-rose-400 hover:bg-rose-500/10 disabled:opacity-50"
                    >
                      <Trash2 size={13} />
                    </button>
                  )}
                </div>
              </div>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-1 border-t border-border/60">
                <input
                  type="text"
                  value={newProfileName}
                  onChange={(e) => setNewProfileName(e.target.value)}
                  placeholder="Save current broker spec as (e.g. IC Markets Raw)..."
                  className="flex-1 bg-surface-muted border border-border rounded-lg px-2.5 py-1.5 text-xs text-foreground focus:border-emerald-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleSaveBrokerProfile}
                  disabled={savingProfile}
                  className="px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs transition-all disabled:opacity-50"
                >
                  {savingProfile ? 'Saving...' : 'Save Broker Profile'}
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between">
              <span className="font-semibold text-muted">Specification Source:</span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setSpecSource(SPECIFICATION_SOURCES.STANDARD)}
                  className={`px-3 py-1 rounded-lg border text-xs font-bold transition-all ${
                    specSource === SPECIFICATION_SOURCES.STANDARD ? 'bg-emerald-500/20 border-emerald-500 text-emerald-400' : 'border-border text-muted'
                  }`}
                >
                  Standard Spec
                </button>
                <button
                  type="button"
                  onClick={() => setSpecSource(SPECIFICATION_SOURCES.CUSTOM)}
                  className={`px-3 py-1 rounded-lg border text-xs font-bold transition-all ${
                    specSource === SPECIFICATION_SOURCES.CUSTOM ? 'bg-purple-500/20 border-purple-500 text-purple-400' : 'border-border text-muted'
                  }`}
                >
                  Custom Broker Spec
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              <div className="bg-surface p-3 rounded-xl border border-border">
                <span className="text-muted block text-[10px]">Contract Size</span>
                <span className="font-mono font-bold text-foreground">{calc.spec.contractSize}</span>
              </div>
              <div className="bg-surface p-3 rounded-xl border border-border">
                <span className="text-muted block text-[10px]">Tick Size</span>
                <span className="font-mono font-bold text-foreground">{calc.spec.tickSize}</span>
              </div>
              <div className="bg-surface p-3 rounded-xl border border-border">
                <span className="text-muted block text-[10px]">Tick Value / Lot</span>
                <span className="font-mono font-bold text-foreground">{getCurrencySymbol(accountCurrency)}{calc.tickValuePerLot}</span>
              </div>
              <div className="bg-surface p-3 rounded-xl border border-border">
                <span className="text-muted block text-[10px]">Lot Step</span>
                <span className="font-mono font-bold text-foreground">{calc.lotStep}</span>
              </div>
              <div className="bg-surface p-3 rounded-xl border border-border">
                <span className="text-muted block text-[10px]">Min Lot</span>
                <span className="font-mono font-bold text-foreground">{calc.minLot}</span>
              </div>
              <div className="bg-surface p-3 rounded-xl border border-border">
                <span className="text-muted block text-[10px]">Max Lot</span>
                <span className="font-mono font-bold text-foreground">{calc.maxLot}</span>
              </div>
            </div>

            {specSource === SPECIFICATION_SOURCES.CUSTOM && (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 pt-2 border-t border-border">
                <div>
                  <label className="block text-[10px] font-semibold text-muted mb-1">Custom Contract Size</label>
                  <input
                    type="number"
                    value={customContractSize}
                    onChange={(e) => setCustomContractSize(e.target.value)}
                    placeholder={String(standardSpec.contractSize)}
                    className="w-full bg-surface border border-border rounded-lg px-2.5 py-1.5 font-mono text-xs text-foreground focus:border-emerald-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-semibold text-muted mb-1">Custom Tick Size</label>
                  <input
                    type="number"
                    step="any"
                    value={customTickSize}
                    onChange={(e) => setCustomTickSize(e.target.value)}
                    placeholder={String(standardSpec.tickSize)}
                    className="w-full bg-surface border border-border rounded-lg px-2.5 py-1.5 font-mono text-xs text-foreground focus:border-emerald-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-semibold text-muted mb-1">Custom Tick Value</label>
                  <input
                    type="number"
                    step="any"
                    value={customTickValue}
                    onChange={(e) => setCustomTickValue(e.target.value)}
                    placeholder={String(standardSpec.tickValue)}
                    className="w-full bg-surface border border-border rounded-lg px-2.5 py-1.5 font-mono text-xs text-foreground focus:border-emerald-500 focus:outline-none"
                  />
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* SECONDARY / ADVANCED TOOLS (COLLAPSED BY DEFAULT) */}
      <div className="bg-surface rounded-2xl border border-border shadow-md overflow-hidden">
        <button
          type="button"
          onClick={() => setIsAdvancedToolsOpen(!isAdvancedToolsOpen)}
          className="w-full px-5 py-3.5 flex items-center justify-between text-xs font-bold text-muted hover:text-foreground transition-all"
        >
          <span className="flex items-center gap-2">
            <Layers size={15} className="text-amber-400" />
            Advanced Tools & Execution Costs
          </span>
          {isAdvancedToolsOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
        </button>

        {isAdvancedToolsOpen && (
          <div className="p-5 bg-surface-muted/30 border-t border-border space-y-6 text-xs">
            
            {/* Execution Costs Inputs */}
            <div>
              <h4 className="font-bold text-foreground mb-2">Execution Cost Adjustments</h4>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-muted mb-1">Spread (Pips)</label>
                  <input
                    type="number"
                    step="0.1"
                    value={spreadPips}
                    onChange={(e) => setSpreadPips(e.target.value)}
                    className="w-full bg-surface border border-border rounded-xl px-3 py-2 font-mono font-bold text-foreground focus:border-emerald-500 focus:outline-none"
                    placeholder="0.0"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-muted mb-1">Slippage Buffer (Pips)</label>
                  <input
                    type="number"
                    step="0.1"
                    value={slippagePips}
                    onChange={(e) => setSlippagePips(e.target.value)}
                    className="w-full bg-surface border border-border rounded-xl px-3 py-2 font-mono font-bold text-amber-400 focus:border-amber-500 focus:outline-none"
                    placeholder="0.0"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-muted mb-1">Commission ({getCurrencySymbol(accountCurrency)} / Lot)</label>
                  <input
                    type="number"
                    step="0.5"
                    value={commissionPerLot}
                    onChange={(e) => setCommissionPerLot(e.target.value)}
                    className="w-full bg-surface border border-border rounded-xl px-3 py-2 font-mono font-bold text-sky-400 focus:border-sky-500 focus:outline-none"
                    placeholder="0.00"
                  />
                </div>
              </div>
            </div>

            {/* Risk Scenario Simulator Matrix Table */}
            <div>
              <h4 className="font-bold text-foreground mb-2">Risk Scenario Simulator Matrix</h4>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-surface text-muted font-bold text-[11px]">
                    <tr>
                      <th className="p-2 rounded-l-lg">Target Risk %</th>
                      <th className="p-2">Target Amount</th>
                      <th className="p-2">Safe Lot Size</th>
                      <th className="p-2">Actual Total Risk</th>
                      <th className="p-2 rounded-r-lg">Unused Buffer</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60">
                    {scenarioMatrix.map((sc, idx) => (
                      <tr key={idx} className={Number(riskPercent) === sc.riskPercent ? 'bg-amber-500/10 font-bold' : 'hover:bg-surface/50'}>
                        <td className="p-2 text-amber-400 font-bold">{sc.riskPercent}%</td>
                        <td className="p-2 font-mono">{getCurrencySymbol(accountCurrency)}{sc.targetCapitalAtRisk}</td>
                        <td className="p-2 font-mono text-emerald-400">{sc.safeLotSize} lots</td>
                        <td className="p-2 font-mono text-rose-400">{getCurrencySymbol(accountCurrency)}{sc.estimatedTotalRisk}</td>
                        <td className="p-2 font-mono text-sky-400">+{getCurrencySymbol(accountCurrency)}{sc.unusedRiskBuffer}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Reverse Calculator */}
            <div className="pt-2 border-t border-border">
              <div className="flex items-center justify-between mb-2">
                <h4 className="font-bold text-foreground">Reverse Risk Calculator</h4>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setReverseMode(reverseMode === 'REVERSE_SL' ? 'OFF' : 'REVERSE_SL')}
                    className={`px-2.5 py-1 text-xs font-bold rounded-lg border transition-all ${
                      reverseMode === 'REVERSE_SL' ? 'bg-emerald-500/20 border-emerald-500 text-emerald-400' : 'border-border text-muted'
                    }`}
                  >
                    Reverse Stop Loss
                  </button>
                  <button
                    type="button"
                    onClick={() => setReverseMode(reverseMode === 'REVERSE_RISK' ? 'OFF' : 'REVERSE_RISK')}
                    className={`px-2.5 py-1 text-xs font-bold rounded-lg border transition-all ${
                      reverseMode === 'REVERSE_RISK' ? 'bg-amber-500/20 border-amber-500 text-amber-400' : 'border-border text-muted'
                    }`}
                  >
                    Reverse Risk
                  </button>
                </div>
              </div>

              {reverseMode === 'REVERSE_SL' && reverseSLResult && (
                <div className="p-3 bg-surface rounded-xl border border-border space-y-1">
                  <span className="text-muted block text-[11px]">Maximum Stop Loss Distance for {manualLotSize} lots:</span>
                  <span className="font-bold font-mono text-emerald-400 text-sm">{reverseSLResult.maxStopLossPips} pips</span>
                  <span className="text-muted block text-[10px]">Suggested Stop Price: {reverseSLResult.suggestedStopLossPrice}</span>
                </div>
              )}

              {reverseMode === 'REVERSE_RISK' && reverseRiskResult && (
                <div className="p-3 bg-surface rounded-xl border border-border space-y-1">
                  <span className="text-muted block text-[11px]">Calculated Monetary Risk for {manualLotSize} lots:</span>
                  <span className="font-bold font-mono text-rose-400 text-sm">{getCurrencySymbol(accountCurrency)}{reverseRiskResult.riskAmount} ({reverseRiskResult.riskPercent}%)</span>
                </div>
              )}
            </div>

          </div>
        )}
      </div>

      {/* Optional Video Walkthrough (hidden when unconfigured) */}
      <YouTubeVideoSection
        video={featureVideos?.calculator}
        eyebrow="Video Walkthrough"
        defaultTitle="How to Use the Position Size Calculator"
        ctaTo="/register"
        ctaLabel="Save Your Risk Profiles Free"
      />

      {/* Educational Documentation for Traders & Search Engines */}
      <Reveal direction="up">
        <section className="bg-surface rounded-2xl border border-border p-6 sm:p-8 space-y-6 text-sm text-muted leading-relaxed">
          <h2 className="text-lg sm:text-xl font-black text-foreground">
            How to Calculate Position Size in Forex, Gold (XAUUSD) &amp; Indices
          </h2>
          <p>
            Accurate position sizing is the cornerstone of institutional risk management and prop firm challenge survival. Whether you are trading major currency pairs like <strong>EUR/USD</strong> and <strong>GBP/USD</strong>, commodities like <strong>XAU/USD (Gold)</strong>, or indices such as <strong>US30</strong> and <strong>NAS100</strong>, calculating your exact lot size before order execution ensures a single losing trade never breaches your daily drawdown limit.
          </p>
          <div className="grid gap-4 md:grid-cols-3">
            <div className="motion-card-hover motion-card-glow p-4 rounded-xl bg-surface-muted border border-border space-y-2">
              <h3 className="font-bold text-foreground">1. The Position Size Formula</h3>
              <p className="text-xs">
                <strong>Lot Size = Capital at Risk ÷ (Stop Loss Distance in Pips × Pip Value per Standard Lot)</strong>. Our calculator automatically adjusts contract sizes across 5-digit Forex pairs, 2-digit JPY pairs, Metals, and CFDs.
              </p>
            </div>
            <div className="motion-card-hover motion-card-glow p-4 rounded-xl bg-surface-muted border border-border space-y-2">
              <h3 className="font-bold text-foreground">2. Multi-Currency Account Conversion</h3>
              <p className="text-xs">
                Trading USD-quoted pairs from a non-USD account (such as EUR, GBP, NGN, CAD, AUD, or ZAR) requires converting the quote currency pip value into your account base currency so your real monetary risk stays exact.
              </p>
            </div>
            <div className="motion-card-hover motion-card-glow p-4 rounded-xl bg-surface-muted border border-border space-y-2">
              <h3 className="font-bold text-foreground">3. Prop Firm Drawdown Protection</h3>
              <p className="text-xs">
                Most evaluation challenges enforce a strict 4% to 5% maximum daily loss limit. Risking 0.5% to 1.0% per trade setup gives you a statistical buffer to weather normal losing streaks while maintaining positive expectancy.
              </p>
            </div>
          </div>
        </section>
      </Reveal>

    </div>
  );

  if (!user) {
    return (
      <div className="min-h-screen bg-background text-foreground">
        <Navbar />
        <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-6">
          {calculatorContent}
        </main>
        <Footer />
      </div>
    );
  }

  return calculatorContent;
};

export default RiskCalculator;
