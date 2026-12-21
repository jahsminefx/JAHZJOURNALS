import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Calculator, AlertTriangle, AlertCircle, CheckCircle2,
  ArrowRight, Copy, Check, Sliders, ChevronDown, ChevronUp, Info, RefreshCw, Layers,
  Bookmark, Trash2, Globe, Activity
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
import {
  INSTRUMENT_SPECS,
  SPECIFICATION_SOURCES,
  getInstrumentSpec,
  normalizeSymbol,
} from '../config/instrumentSpecs.js';
import {
  getMarketData,
  fetchLiveMarketQuote,
  resolveExecutionPrice,
  MARKET_DATA_STATUS,
} from '../services/marketDataService.js';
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
  evaluateTradeRiskCheck,
} from '../services/riskCalculatorService.js';
import {
  SUPPORTED_CURRENCIES,
  SUPPORTED_QUOTE_CURRENCIES,
  RATE_SOURCES,
  getCurrencySymbol,
  fetchLiveFxRates,
  getFxCacheStatus,
} from '../services/currencyConversionService.js';
import { FormSelect } from '../components/common/CustomSelect';
import InstrumentSelector from '../components/calculator/InstrumentSelector';

const RISK_PRESETS = [0.25, 0.5, 1.0, 1.5, 2.0];
const RR_PRESETS = [1, 2, 3, 5];
const CURRENCIES = SUPPORTED_CURRENCIES.map((c) => c.code);

const FX_BADGE_MAP = {
  [RATE_SOURCES.LIVE]: { label: 'Live FX', cls: 'bg-emerald-500/15 text-emerald-500 dark:text-emerald-400 border-emerald-500/30' },
  [RATE_SOURCES.CACHED]: { label: 'Cached FX', cls: 'bg-amber-500/15 text-amber-500 dark:text-amber-400 border-amber-500/30' },
  [RATE_SOURCES.ENTRY_PRICE]: { label: 'From Entry Price', cls: 'bg-sky-500/15 text-sky-500 dark:text-sky-400 border-sky-500/30' },
  [RATE_SOURCES.MANUAL]: { label: 'Manual Override', cls: 'bg-purple-500/15 text-purple-500 dark:text-purple-400 border-purple-500/30' },
  [RATE_SOURCES.FALLBACK]: { label: 'Reference Rate', cls: 'bg-slate-500/15 text-muted border-border' },
  [RATE_SOURCES.UNAVAILABLE]: { label: 'Rate Unavailable', cls: 'bg-rose-500/15 text-rose-500 dark:text-rose-400 border-rose-500/30' },
};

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

  // Live FX & Optional Live Market Quote State
  const [fxVersion, setFxVersion] = useState(0);
  const [liveQuote, setLiveQuote] = useState(() => getMarketData('EURUSD'));
  const [loadingQuote, setLoadingQuote] = useState(false);

  // Core Form State
  const [accountBalance, setAccountBalance] = useState('10000');
  const [accountCurrency, setAccountCurrency] = useState('USD');
  const [pair, setPair] = useState('EURUSD');
  const [isCustomSymbol, setIsCustomSymbol] = useState(false);
  const [direction, setDirection] = useState('BUY');

  // Risk Input Mode ('PERCENT' | 'AMOUNT')
  const [riskInputMode, setRiskInputMode] = useState('PERCENT');
  const [riskPercent, setRiskPercent] = useState('1.0');
  const [manualRiskAmount, setManualRiskAmount] = useState('');

  // Stop Loss Input Mode ('PRICE' | 'PIPS')
  const [slInputMode, setSlInputMode] = useState('PRICE');
  const [entryPrice, setEntryPrice] = useState('');
  const [stopLoss, setStopLoss] = useState('');
  const [takeProfit, setTakeProfit] = useState('');
  const [stopLossPipsInput, setStopLossPipsInput] = useState('20');
  const [takeProfitPipsInput, setTakeProfitPipsInput] = useState('60');

  // Execution Costs
  const [spreadPips, setSpreadPips] = useState('0');
  const [slippagePips, setSlippagePips] = useState('0');
  const [commissionPerLot, setCommissionPerLot] = useState('0');
  const [commissionType, setCommissionType] = useState('ROUND_TRIP');

  // Broker Spec Accordion State
  const [specSource, setSpecSource] = useState(SPECIFICATION_SOURCES.STANDARD);
  const [isBrokerSpecsOpen, setIsBrokerSpecsOpen] = useState(false);
  const [customContractSize, setCustomContractSize] = useState('');
  const [customPipSize, setCustomPipSize] = useState('');
  const [customTickSize, setCustomTickSize] = useState('');
  const [customTickValue, setCustomTickValue] = useState('');
  const [customQuoteCurrency, setCustomQuoteCurrency] = useState('USD');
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

  // Hydrate Live FX Rates once on mount (works for guests and logged-in users)
  useEffect(() => {
    let active = true;
    fetchLiveFxRates().then(() => {
      if (active) setFxVersion((v) => v + 1);
    });
    return () => {
      active = false;
    };
  }, []);

  // Probe optional backend live spot quote (cleanly silent when MARKET_DATA_API_KEY is unset)
  const refreshSpotQuote = useCallback(async (symbolToFetch, { populateEntry = false } = {}) => {
    if (!symbolToFetch) return;
    setLoadingQuote(true);
    try {
      const quote = await fetchLiveMarketQuote(symbolToFetch);
      setLiveQuote(quote);
      if (populateEntry && quote?.available && Number(quote.price) > 0) {
        const spec = getInstrumentSpec(symbolToFetch);
        const precision = Math.min(Math.max(spec.pricePrecision ?? 5, 0), 6);
        const roundedEntry = Number(quote.price).toFixed(precision);
        setEntryPrice(roundedEntry);
        toast.success(`Live quote loaded: ${roundedEntry}`);
      } else if (populateEntry && quote?.configured === false) {
        toast.error('Live market quotes are not configured on this server.');
      }
    } finally {
      setLoadingQuote(false);
    }
  }, []);

  useEffect(() => {
    if (isCustomSymbol) {
      setLiveQuote(getMarketData(pair));
      return undefined;
    }
    let active = true;
    fetchLiveMarketQuote(pair).then((quote) => {
      if (active) setLiveQuote(quote);
    });
    return () => {
      active = false;
    };
  }, [pair, isCustomSymbol]);

  const marketData = liveQuote;
  const standardSpec = useMemo(() => getInstrumentSpec(pair), [pair]);

  // Active Custom Spec — NEVER silently seeds tickValue from standardSpec.tickValue
  const activeCustomSpec = useMemo(() => {
    if (specSource !== SPECIFICATION_SOURCES.CUSTOM) return null;
    const specObj = {
      contractSize: customContractSize || standardSpec.contractSize,
      pipSize: customPipSize || standardSpec.pipSize,
      tickSize: customTickSize || standardSpec.tickSize,
      lotStep: customLotStep || standardSpec.lotStep,
      minLot: customMinLot || standardSpec.minLot,
      maxLot: customMaxLot || standardSpec.maxLot,
    };
    if (customTickValue !== '' && customTickValue !== null && customTickValue !== undefined) {
      specObj.tickValue = customTickValue;
    }
    if (isCustomSymbol && customQuoteCurrency) {
      specObj.quoteCurrency = customQuoteCurrency;
      specObj.customSymbol = true;
    }
    return specObj;
  }, [
    specSource,
    customContractSize,
    customPipSize,
    customTickSize,
    customTickValue,
    customLotStep,
    customMinLot,
    customMaxLot,
    isCustomSymbol,
    customQuoteCurrency,
    standardSpec,
  ]);

  // Load Accounts & User Preferences (only when authenticated); clear state on logout/user switch
  useEffect(() => {
    if (!user) {
      setAccounts([]);
      setSelectedAccountId('');
      setUserSettings(null);
      setOpenTrades([]);
      setBrokerProfiles([DEFAULT_BROKER_PROFILE]);
      setSelectedProfileId(DEFAULT_BROKER_PROFILE.id);
      return undefined;
    }
    let cancelled = false;
    setBrokerProfiles([DEFAULT_BROKER_PROFILE]);
    setSelectedProfileId(DEFAULT_BROKER_PROFILE.id);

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
        const fetchedSettings = settingsRes.data || null;
        if (fetchedSettings) {
          setUserSettings(fetchedSettings);
          if (Array.isArray(fetchedSettings.brokerProfiles) && fetchedSettings.brokerProfiles.length > 0) {
            const hydrated = normalizeBrokerProfiles(fetchedSettings.brokerProfiles);
            setBrokerProfiles(hydrated);
            setCachedBrokerProfiles(hydrated);
          }
        }

        const fetchedOpenTrades = openTradesRes.data?.trades || openTradesRes.data || [];
        setOpenTrades(Array.isArray(fetchedOpenTrades) ? fetchedOpenTrades : []);

        const paramAccId = searchParams.get('accountId');
        const targetAcc = fetchedAccounts.find((a) => a.id === paramAccId) || fetchedAccounts[0];
        if (targetAcc) {
          setSelectedAccountId(targetAcc.id);
          const bal = targetAcc.currentBalance ?? targetAcc.accountBalance ?? targetAcc.startingBalance ?? 10000;
          setAccountBalance(String(bal));
          if (targetAcc.currency) setAccountCurrency(targetAcc.currency);
          const prefRisk = targetAcc.defaultRiskPercent ?? targetAcc.riskPerTradePercent ?? fetchedSettings?.defaultRiskPercent;
          if (prefRisk !== null && prefRisk !== undefined && Number(prefRisk) > 0) {
            setRiskPercent(String(prefRisk));
          }
        } else if (fetchedSettings?.defaultRiskPercent && Number(fetchedSettings.defaultRiskPercent) > 0) {
          setRiskPercent(String(fetchedSettings.defaultRiskPercent));
        }
      } catch {
        // Ignore transient background hydration failure on public calculator
      }
    };

    fetchData();
    return () => {
      cancelled = true;
    };
  }, [user, searchParams]);

  // Open trade count & risk strictly scoped to the selected trading account
  const selectedAccountOpenTrades = useMemo(() => {
    if (!selectedAccountId) return [];
    return openTrades.filter((t) => t.tradingAccountId === selectedAccountId);
  }, [openTrades, selectedAccountId]);

  const existingOpenTradeRisk = useMemo(() => {
    return selectedAccountOpenTrades.reduce((sum, t) => sum + (Number(t.riskAmount) || 0), 0);
  }, [selectedAccountOpenTrades]);

  const loadOverrideFields = (override, fallbackSpec) => {
    if (override) {
      setSpecSource(SPECIFICATION_SOURCES.CUSTOM);
      setCustomContractSize(override.contractSize !== undefined ? String(override.contractSize) : '');
      setCustomPipSize(override.pipSize !== undefined ? String(override.pipSize) : '');
      setCustomTickSize(override.tickSize !== undefined ? String(override.tickSize) : '');
      setCustomTickValue(override.tickValue !== undefined ? String(override.tickValue) : '');
      setCustomQuoteCurrency(override.quoteCurrency || fallbackSpec?.quoteCurrency || 'USD');
      setCustomLotStep(override.lotStep !== undefined ? String(override.lotStep) : String(fallbackSpec?.lotStep ?? '0.01'));
      setCustomMinLot(override.minLot !== undefined ? String(override.minLot) : String(fallbackSpec?.minLot ?? '0.01'));
      setCustomMaxLot(override.maxLot !== undefined ? String(override.maxLot) : String(fallbackSpec?.maxLot ?? '100'));
    } else {
      setSpecSource(SPECIFICATION_SOURCES.STANDARD);
      setCustomContractSize('');
      setCustomPipSize('');
      setCustomTickSize('');
      setCustomTickValue('');
      setCustomQuoteCurrency(fallbackSpec?.quoteCurrency || 'USD');
      setCustomLotStep(String(fallbackSpec?.lotStep ?? '0.01'));
      setCustomMinLot(String(fallbackSpec?.minLot ?? '0.01'));
      setCustomMaxLot(String(fallbackSpec?.maxLot ?? '100'));
    }
  };

  const applyBrokerProfile = (profile, symbolOverride = pair) => {
    if (!profile) return;
    setSelectedProfileId(profile.id);
    if (profile.accountCurrency) setAccountCurrency(profile.accountCurrency);
    if (profile.defaultSpreadPips !== undefined) setSpreadPips(String(profile.defaultSpreadPips));
    if (profile.defaultSlippagePips !== undefined) setSlippagePips(String(profile.defaultSlippagePips));
    if (profile.commissionPerLot !== undefined) setCommissionPerLot(String(profile.commissionPerLot));
    setCommissionType(String(profile.commissionType || 'ROUND_TRIP').toUpperCase());

    const targetSpec = getInstrumentSpec(symbolOverride);
    const normSym = normalizeSymbol(symbolOverride);
    const override = profile.instrumentOverrides?.[normSym] || profile.instrumentOverrides?.[symbolOverride];
    if (override?.customSymbol) {
      setIsCustomSymbol(true);
    } else if (INSTRUMENT_SPECS[normSym]) {
      setIsCustomSymbol(false);
    }
    loadOverrideFields(override, targetSpec);
  };

  // Switch built-in instrument cleanly (coherent SL/TP defaults in Price mode; preserve pips in Pips mode)
  const handleSelectInstrument = (newPair) => {
    const normalized = normalizeSymbol(newPair);
    const nextSpec = getInstrumentSpec(normalized);
    setPair(normalized);
    setIsCustomSymbol(false);
    setManualConversionRate('');

    setEntryPrice('');
    setStopLoss('');
    setTakeProfit('');

    const activeProfile = brokerProfiles.find((p) => p.id === selectedProfileId);
    const override = activeProfile?.instrumentOverrides?.[normalized];
    loadOverrideFields(override, nextSpec);
  };

  const handleSelectCustomSymbol = (symbolText, quoteCurrency) => {
    const clean = String(symbolText || '').trim().toUpperCase();
    if (!clean) return;
    setPair(clean);
    setIsCustomSymbol(true);
    setManualConversionRate('');
    setCustomQuoteCurrency(quoteCurrency || 'USD');
    setSpecSource(SPECIFICATION_SOURCES.CUSTOM);
    setCustomContractSize('');
    setCustomPipSize('');
    setCustomTickSize('');
    setCustomTickValue('');
    setIsBrokerSpecsOpen(true);

    if (slInputMode === 'PRICE') {
      setEntryPrice('');
      setStopLoss('');
      setTakeProfit('');
    }
    toast.success(`Custom symbol "${clean}" selected — enter your broker spec below.`);
  };

  const handleSaveBrokerProfile = async ({ updateExisting = false, explicitName = null } = {}) => {
    const trimmedName = (explicitName ?? newProfileName).trim();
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

    const currentOverride = {};
    const cContract = toPositiveOrUndefined(customContractSize);
    const cPipSize = toPositiveOrUndefined(customPipSize);
    const cTickSize = toPositiveOrUndefined(customTickSize);
    const cTickValue = toPositiveOrUndefined(customTickValue);
    const cLotStep = toPositiveOrUndefined(customLotStep);
    const cMinLot = toPositiveOrUndefined(customMinLot);
    const cMaxLot = toPositiveOrUndefined(customMaxLot);
    if (cContract !== undefined) currentOverride.contractSize = cContract;
    if (cPipSize !== undefined) currentOverride.pipSize = cPipSize;
    if (cTickSize !== undefined) currentOverride.tickSize = cTickSize;
    if (cTickValue !== undefined) currentOverride.tickValue = cTickValue;
    if (cLotStep !== undefined) currentOverride.lotStep = cLotStep;
    if (cMinLot !== undefined) currentOverride.minLot = cMinLot;
    if (cMaxLot !== undefined) currentOverride.maxLot = cMaxLot;
    if (isCustomSymbol && customQuoteCurrency) {
      currentOverride.quoteCurrency = customQuoteCurrency;
      currentOverride.customSymbol = true;
    }

    // Independent new profile creation NEVER clones another selected profile's overrides.
    // Updating an existing profile (explicit updateExisting or matching name) merges overrides per symbol.
    const existingByName = brokerProfiles.find(
      (p) => p.id !== DEFAULT_BROKER_PROFILE.id && p.name.toLowerCase() === trimmedName.toLowerCase()
    );
    const activeBase = updateExisting
      ? brokerProfiles.find((p) => p.id === selectedProfileId && p.id !== DEFAULT_BROKER_PROFILE.id)
      : existingByName;
    const mergedOverrides = activeBase ? { ...(activeBase.instrumentOverrides || {}) } : {};
    const pairKey = normalizeSymbol(pair) || pair;

    if (specSource === SPECIFICATION_SOURCES.CUSTOM && Object.keys(currentOverride).length > 0) {
      mergedOverrides[pairKey] = currentOverride;
    }

    const profileId = activeBase?.id || `broker_profile_${Date.now()}`;
    const profilePayload = {
      id: profileId,
      name: trimmedName,
      accountCurrency: accountCurrency || 'USD',
      commissionPerLot: Math.max(0, Number(commissionPerLot) || 0),
      commissionType: commissionType || 'ROUND_TRIP',
      defaultSpreadPips: Math.max(0, Number(spreadPips) || 0),
      defaultSlippagePips: Math.max(0, Number(slippagePips) || 0),
      instrumentOverrides: mergedOverrides,
      updatedAt: new Date().toISOString(),
    };

    const nextProfiles = normalizeBrokerProfiles([
      ...brokerProfiles.filter((p) => p.id !== DEFAULT_BROKER_PROFILE.id && p.id !== profileId),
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
      setSelectedProfileId(profileId);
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

  // Account Dropdown Handler (syncs balance, currency, and risk preference hierarchy)
  const handleAccountChange = (e) => {
    const accId = e.target.value;
    setSelectedAccountId(accId);
    const acc = accounts.find((a) => a.id === accId);
    if (acc) {
      const bal = acc.currentBalance ?? acc.accountBalance ?? acc.startingBalance ?? 10000;
      setAccountBalance(String(bal));
      if (acc.currency) setAccountCurrency(acc.currency);
      const prefRisk = acc.defaultRiskPercent ?? acc.riskPerTradePercent ?? userSettings?.defaultRiskPercent;
      if (prefRisk !== null && prefRisk !== undefined && Number(prefRisk) > 0) {
        setRiskInputMode('PERCENT');
        setRiskPercent(String(prefRisk));
        setManualRiskAmount('');
      }
    }
  };

  const selectedAccount = useMemo(
    () => accounts.find((a) => a.id === selectedAccountId) || null,
    [accounts, selectedAccountId]
  );

  // Direction toggle (keeps coherent SL/TP side when in Price mode)
  const handleDirectionChange = (nextDir) => {
    if (nextDir === direction) return;
    setDirection(nextDir);
    if (slInputMode === 'PRICE') {
      const e = Number(entryPrice);
      const sl = Number(stopLoss);
      const tp = Number(takeProfit);
      if (e > 0 && sl > 0) {
        const slDist = Math.abs(e - sl);
        const prec = Math.min(Math.max(standardSpec.pricePrecision ?? 5, 0), 6);
        setStopLoss((nextDir === 'BUY' ? Math.max(e - slDist, standardSpec.pipSize) : e + slDist).toFixed(prec));
        if (tp > 0) {
          const tpDist = Math.abs(tp - e);
          setTakeProfit((nextDir === 'BUY' ? e + tpDist : Math.max(e - tpDist, standardSpec.pipSize)).toFixed(prec));
        }
      }
    }
  };

  // Price Mode Click Handlers (only when live spot quote is configured & available)
  const handleApplyMarketPrice = (mode) => {
    const resolved = resolveExecutionPrice({ marketData, direction, priceMode: mode });
    if (resolved) {
      const prec = Math.min(Math.max(standardSpec.pricePrecision ?? 5, 0), 6);
      setEntryPrice(Number(resolved).toFixed(prec));
      toast.success(`Entry set to ${mode} price (${Number(resolved).toFixed(prec)})`);
    } else {
      toast.error('Live market quote unavailable for this symbol.');
    }
  };

  const effectiveRiskAmountInput = riskInputMode === 'AMOUNT' ? manualRiskAmount : '';
  const effectiveStopLossPipsInput = slInputMode === 'PIPS' ? stopLossPipsInput : null;
  const effectiveTakeProfitPipsInput = slInputMode === 'PIPS' ? takeProfitPipsInput : null;

  // Main Calculation Result (fxVersion forces recompute when live FX table hydrates)
  // Pass entryPrice ONLY in PRICE mode so stale referencePrice never overrides live FX on USD<quote> pairs in By Pips mode.
  const calc = useMemo(() => {
    return calculatePositionSize({
      balance: accountBalance,
      riskPercent,
      riskAmountInput: effectiveRiskAmountInput,
      entryPrice: slInputMode === 'PRICE' ? entryPrice : 0,
      stopLoss: slInputMode === 'PRICE' ? stopLoss : 0,
      takeProfit: slInputMode === 'PRICE' ? takeProfit : 0,
      stopLossPipsInput: effectiveStopLossPipsInput,
      takeProfitPipsInput: effectiveTakeProfitPipsInput,
      direction,
      pair,
      accountCurrency,
      customSpec: activeCustomSpec,
      manualConversionRate,
      spreadPips,
      slippagePips,
      commissionPerLot,
      commissionType,
      marketData,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    fxVersion,
    accountBalance,
    riskPercent,
    effectiveRiskAmountInput,
    entryPrice,
    stopLoss,
    takeProfit,
    slInputMode,
    effectiveStopLossPipsInput,
    effectiveTakeProfitPipsInput,
    direction,
    pair,
    accountCurrency,
    activeCustomSpec,
    manualConversionRate,
    spreadPips,
    slippagePips,
    commissionPerLot,
    commissionType,
    marketData,
  ]);

  // Single Compact Safety Evaluation
  const riskCheck = useMemo(() => {
    return evaluateTradeRiskCheck({
      calculationResult: calc,
      userSettings: userSettings?.tradingPreferences || userSettings || {},
      account: selectedAccount,
      existingOpenTradeRisk,
      openTradesCount: selectedAccountOpenTrades.length,
    });
  }, [calc, userSettings, selectedAccount, existingOpenTradeRisk, selectedAccountOpenTrades.length]);

  // Scenario Simulator Matrix
  const scenarioMatrix = useMemo(() => {
    return generateRiskScenarios({
      balance: accountBalance,
      entryPrice: slInputMode === 'PRICE' ? entryPrice : 0,
      stopLoss: slInputMode === 'PRICE' ? stopLoss : 0,
      stopLossPipsInput: effectiveStopLossPipsInput,
      direction,
      pair,
      accountCurrency,
      customSpec: activeCustomSpec,
      manualConversionRate,
      spreadPips,
      slippagePips,
      commissionPerLot,
      commissionType,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    fxVersion,
    accountBalance,
    entryPrice,
    stopLoss,
    slInputMode,
    effectiveStopLossPipsInput,
    direction,
    pair,
    accountCurrency,
    activeCustomSpec,
    manualConversionRate,
    spreadPips,
    slippagePips,
    commissionPerLot,
    commissionType,
  ]);

  // Reverse Calculations (pass entryPrice ONLY in PRICE mode so stale entry never overrides live FX in Pips mode)
  const reverseSLResult = useMemo(() => {
    if (reverseMode !== 'REVERSE_SL') return null;
    return calculateReverseStopLoss({
      balance: accountBalance,
      riskPercent,
      riskAmountInput: effectiveRiskAmountInput,
      lotSize: manualLotSize,
      pair,
      entryPrice: slInputMode === 'PRICE' ? entryPrice : 0,
      direction,
      accountCurrency,
      customSpec: activeCustomSpec,
      manualConversionRate,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fxVersion, reverseMode, accountBalance, riskPercent, effectiveRiskAmountInput, manualLotSize, pair, slInputMode, entryPrice, direction, accountCurrency, activeCustomSpec, manualConversionRate]);

  const reverseRiskResult = useMemo(() => {
    if (reverseMode !== 'REVERSE_RISK') return null;
    return calculateReverseRisk({
      balance: accountBalance,
      lotSize: manualLotSize,
      entryPrice: slInputMode === 'PRICE' ? entryPrice : 0,
      stopLoss: slInputMode === 'PRICE' ? stopLoss : 0,
      stopLossPipsInput: effectiveStopLossPipsInput,
      direction,
      pair,
      accountCurrency,
      customSpec: activeCustomSpec,
      manualConversionRate,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fxVersion, reverseMode, accountBalance, manualLotSize, slInputMode, entryPrice, stopLoss, effectiveStopLossPipsInput, direction, pair, accountCurrency, activeCustomSpec, manualConversionRate]);

  // R:R Quick Preset (works in BOTH Price mode and Pips mode!)
  const applyRRPreset = (rrMultiplier) => {
    const slPips = calc.stopLossPips;
    if (!slPips) {
      toast.error('Enter Stop Loss distance first');
      return;
    }
    if (slInputMode === 'PIPS') {
      setTakeProfitPipsInput(String(Number((slPips * rrMultiplier).toFixed(1))));
      return;
    }
    const entry = Number(entryPrice);
    if (!entry) {
      toast.error('Enter Entry Price and Stop Loss first');
      return;
    }
    const targetDistance = slPips * rrMultiplier * calc.spec.pipSize;
    const newTP = direction === 'BUY' ? entry + targetDistance : entry - targetDistance;
    setTakeProfit(newTP.toFixed(calc.spec.pricePrecision ?? 5));
  };

  // Reset Calculator (resets pair + all modes coherently)
  const handleReset = () => {
    setPair('EURUSD');
    setIsCustomSymbol(false);
    setDirection('BUY');
    setRiskInputMode('PERCENT');
    setRiskPercent('1.0');
    setManualRiskAmount('');
    setSlInputMode('PRICE');
    setEntryPrice('');
    setStopLoss('');
    setTakeProfit('');
    setStopLossPipsInput('20');
    setTakeProfitPipsInput('60');
    setSpreadPips('0');
    setSlippagePips('0');
    setCommissionPerLot('0');
    setCommissionType('ROUND_TRIP');
    setSpecSource(SPECIFICATION_SOURCES.STANDARD);
    setCustomContractSize('');
    setCustomPipSize('');
    setCustomTickSize('');
    setCustomTickValue('');
    setCustomQuoteCurrency('USD');
    setCustomLotStep('0.01');
    setCustomMinLot('0.01');
    setCustomMaxLot('100');
    setManualConversionRate('');
    setReverseMode('OFF');
    setManualLotSize('0.50');
    toast.success('Calculator reset to default settings');
  };

  // Copy Summary
  const handleCopySummary = () => {
    const sym = getCurrencySymbol(accountCurrency);
    const priceLine = slInputMode === 'PRICE'
      ? `Entry: ${entryPrice || 'N/A'} | SL: ${stopLoss || 'N/A'} (${calc.stopLossPips} pips)`
      : `Stop Loss: ${calc.stopLossPips} pips${takeProfitPipsInput ? ` | TP: ${calc.takeProfitPips} pips` : ''}`;
    const text = `[JAHZJOURNALS RISK CALCULATOR]
Pair: ${pair} (${direction}) | Position Size: ${calc.safeLotSize} lots
${priceLine}
Target Risk: ${sym}${calc.targetCapitalAtRisk} (${calc.riskPercent}%)
Actual Risk: ${sym}${calc.estimatedTotalRisk} (Buffer: ${sym}${calc.unusedRiskBuffer})
R:R Ratio: 1:${calc.riskRewardRatio || 'N/A'}
Safety Check: ${riskCheck.status === 'PASS' ? '✅ SAFE' : riskCheck.status === 'WARN' ? '⚠️ REVIEW REQUIRED' : '🚨 BLOCKED'}`;

    navigator.clipboard.writeText(text);
    setIsCopied(true);
    toast.success('Position summary copied');
    setTimeout(() => setIsCopied(false), 2000);
  };

  // Apply to New Trade (cleanly omits blank prices when in Pips mode)
  const handleApplyToNewTrade = () => {
    if (!riskCheck.isPassed) {
      toast.error('Cannot apply trade: Risk and safety evaluation is BLOCKED.');
      return;
    }
    if (!(calc.safeLotSize > 0)) {
      toast.error('Enter your Entry and Stop Loss (or pip distance) to calculate a position size first.');
      return;
    }

    const params = new URLSearchParams({
      pair,
      direction,
      lotSize: String(calc.safeLotSize),
      riskAmount: String(calc.estimatedTotalRisk),
      riskPercent: String(calc.riskPercent),
      accountCurrency,
    });
    if (selectedAccountId) params.set('tradingAccountId', selectedAccountId);
    if (selectedProfileId && selectedProfileId !== DEFAULT_BROKER_PROFILE.id) {
      params.set('brokerProfileId', selectedProfileId);
    }
    if (slInputMode === 'PRICE') {
      if (entryPrice) params.set('entryPrice', entryPrice);
      if (stopLoss) params.set('stopLoss', stopLoss);
      if (takeProfit) params.set('takeProfit', takeProfit);
    } else if (entryPrice) {
      params.set('entryPrice', entryPrice);
    }
    if (calc.riskRewardRatio) params.set('riskRewardRatio', String(calc.riskRewardRatio));

    navigate(`/trades/new?${params.toString()}`);
  };

  const currencySym = getCurrencySymbol(accountCurrency);
  const fxCacheMeta = getFxCacheStatus();
  const needsFxConversion = !calc.rateDetails?.isDirectMatch;
  const fxBadge = FX_BADGE_MAP[calc.rateDetails?.source] || FX_BADGE_MAP[RATE_SOURCES.FALLBACK];
  const hasRealLiveQuote = Boolean(marketData?.available && (marketData.source === MARKET_DATA_STATUS.LIVE || marketData.source === MARKET_DATA_STATUS.CACHED));
  const activeProfileObj = brokerProfiles.find((p) => p.id === selectedProfileId) || DEFAULT_BROKER_PROFILE;
  const activeAccountLabel = selectedAccount
    ? (selectedAccount.name || selectedAccount.accountName || selectedAccount.propFirmName || selectedAccount.brokerName || 'Trading Account')
    : 'Custom Account';
  const activePriceSourceLabel = hasRealLiveQuote
    ? marketData.source
    : slInputMode === 'PRICE'
      ? 'MANUAL'
      : 'PIPS ONLY';
  const activeSpecSourceLabel = specSource === SPECIFICATION_SOURCES.CUSTOM ? 'CUSTOM' : 'STANDARD';
  const activeFxSourceLabel = calc.rateDetails?.isDirectMatch
    ? 'DIRECT'
    : (calc.rateDetails?.source || RATE_SOURCES.FALLBACK);

  const calculatorContent = (
    <div className="max-w-6xl mx-auto space-y-5 font-sans text-foreground pb-12">
      <SEO
        title="Forex Position Size & Lot Size Risk Calculator | JAHZJOURNALS"
        description="Free Forex, Gold (XAUUSD), Indices (US30, NAS100, GER40), Crypto, and Energy position size calculator. 56 built-in instruments plus custom symbols with live FX conversion."
        canonical="https://jahzjournal.com/risk-calculator"
      />

      <Breadcrumbs />

      {/* Sleek Compact Header */}
      <FadeIn direction="up" delay={0} duration={560} distance={14}>
        <div className="scroll-mt-24 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-surface p-4 rounded-2xl border border-border/80 shadow-md">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2.5 bg-emerald-500/10 border border-emerald-500/20 rounded-xl text-emerald-500 dark:text-emerald-400 shrink-0">
              <Calculator size={22} />
            </div>
            <div className="min-w-0">
              <h1 className="text-base sm:text-lg font-black text-foreground tracking-tight">
                Position Size &amp; Risk Calculator
              </h1>
              <p className="text-xs text-muted">
                56 built-in instruments + custom symbols · Live FX conversion &amp; broker-safe lot sizing.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 self-start sm:self-auto shrink-0">
            <span
              className={`hidden sm:inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-bold border ${
                fxCacheMeta.source === RATE_SOURCES.LIVE
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-500 dark:text-emerald-400'
                  : 'bg-surface-muted border-border text-muted'
              }`}
            >
              <Globe size={11} />
              {fxCacheMeta.source === RATE_SOURCES.LIVE ? 'FX Live' : fxCacheMeta.source === RATE_SOURCES.CACHED ? 'FX Cached' : 'FX Reference'}
            </span>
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

      {/* Compact Active Context Feedback Strip */}
      <div
        className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-2.5 bg-surface/80 border border-border/80 rounded-xl text-[11px] text-muted"
        role="status"
        aria-label="Active calculation context"
        data-testid="calculator-context-strip"
      >
        <span className="truncate max-w-[220px]">
          <strong className="text-foreground">Account:</strong> {activeAccountLabel} ({accountCurrency})
        </span>
        <span className="hidden sm:inline text-border">•</span>
        <span className="truncate max-w-[180px]">
          <strong className="text-foreground">Profile:</strong> {activeProfileObj.name}
        </span>
        <span className="hidden sm:inline text-border">•</span>
        <span>
          <strong className="text-foreground">Spec:</strong>{' '}
          <span className={activeSpecSourceLabel === 'CUSTOM' ? 'text-purple-500 dark:text-purple-400 font-semibold' : 'font-semibold'}>
            {activeSpecSourceLabel}
          </span>
        </span>
        <span className="hidden sm:inline text-border">•</span>
        <span>
          <strong className="text-foreground">FX:</strong>{' '}
          <span className={activeFxSourceLabel === 'LIVE' || activeFxSourceLabel === 'DIRECT' ? 'text-emerald-500 dark:text-emerald-400 font-semibold' : 'font-semibold'}>
            {activeFxSourceLabel}
          </span>
        </span>
        <span className="hidden sm:inline text-border">•</span>
        <span>
          <strong className="text-foreground">Price:</strong>{' '}
          <span className={activePriceSourceLabel === 'LIVE' ? 'text-emerald-500 dark:text-emerald-400 font-semibold' : 'font-semibold'}>
            {activePriceSourceLabel}
          </span>
        </span>
      </div>

      {/* Main 2-Column Desktop Grid Layout */}
      <div className="grid gap-5 lg:grid-cols-12 items-start">

        {/* LEFT COLUMN — TRADE SETUP (7 Columns) */}
        <FadeIn direction="up" delay={80} duration={600} distance={16} className="lg:col-span-7 space-y-5 min-w-0">
          <div className="bg-surface p-5 sm:p-6 rounded-2xl border border-border shadow-xl space-y-4">
            <h2 className="text-xs font-bold uppercase tracking-wider text-foreground flex items-center gap-2 border-b border-border pb-3">
              <Calculator size={16} className="text-emerald-500 dark:text-emerald-400" />
              1. Trade Setup
            </h2>

            {/* Account & Currency Selection */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2 min-w-0">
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
                  onChange={(e) => {
                    setAccountCurrency(e.target.value);
                    setManualConversionRate('');
                  }}
                  className="w-full bg-surface-muted border border-border rounded-xl px-3 py-2 text-xs font-bold text-foreground focus:border-emerald-500 focus:outline-none"
                >
                  {CURRENCIES.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </FormSelect>
              </div>
            </div>

            {/* Balance & Risk (% or Cash Amount) Row */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-muted mb-1">Account Balance ({accountCurrency})</label>
                <input
                  type="number"
                  step="any"
                  inputMode="decimal"
                  value={accountBalance}
                  onChange={(e) => setAccountBalance(e.target.value)}
                  className="w-full bg-surface-muted border border-border rounded-xl px-3.5 py-2 text-sm font-bold text-emerald-500 dark:text-emerald-400 focus:border-emerald-500 focus:outline-none"
                  placeholder="10000"
                />
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <div className="inline-flex rounded-lg border border-border bg-surface-muted p-0.5" role="group" aria-label="Risk input mode">
                    <button
                      type="button"
                      onClick={() => {
                        if (riskInputMode !== 'PERCENT') {
                          setRiskInputMode('PERCENT');
                          setManualRiskAmount('');
                        }
                      }}
                      className={`px-2 py-0.5 rounded-md text-[10px] font-bold transition-colors cursor-pointer ${
                        riskInputMode === 'PERCENT' ? 'bg-amber-500/20 text-amber-500 dark:text-amber-400' : 'text-muted hover:text-foreground'
                      }`}
                    >
                      Risk %
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (riskInputMode !== 'AMOUNT') {
                          setRiskInputMode('AMOUNT');
                          if (!manualRiskAmount) {
                            const computed = ((Number(accountBalance) || 0) * (Number(riskPercent) || 0)) / 100;
                            setManualRiskAmount(computed > 0 ? String(Number(computed.toFixed(2))) : '100');
                          }
                        }
                      }}
                      className={`px-2 py-0.5 rounded-md text-[10px] font-bold transition-colors cursor-pointer ${
                        riskInputMode === 'AMOUNT' ? 'bg-amber-500/20 text-amber-500 dark:text-amber-400' : 'text-muted hover:text-foreground'
                      }`}
                    >
                      {currencySym.trim()} Cash
                    </button>
                  </div>
                  <span className="text-[11px] font-bold text-amber-500 dark:text-amber-400 font-mono truncate">
                    {riskInputMode === 'PERCENT'
                      ? `${currencySym}${calc.targetCapitalAtRisk}`
                      : `${calc.riskPercent}%`}
                  </span>
                </div>

                {riskInputMode === 'PERCENT' ? (
                  <input
                    type="number"
                    step="0.1"
                    inputMode="decimal"
                    aria-label="Risk percentage"
                    value={riskPercent}
                    onChange={(e) => {
                      setRiskPercent(e.target.value);
                      setManualRiskAmount('');
                    }}
                    className="w-full bg-surface-muted border border-border rounded-xl px-3.5 py-2 text-sm font-bold text-amber-500 dark:text-amber-400 focus:border-amber-500 focus:outline-none"
                    placeholder="1.0"
                  />
                ) : (
                  <input
                    type="number"
                    step="any"
                    inputMode="decimal"
                    aria-label="Risk cash amount"
                    value={manualRiskAmount}
                    onChange={(e) => {
                      setManualRiskAmount(e.target.value);
                      const bal = Number(accountBalance) || 0;
                      const amt = Number(e.target.value) || 0;
                      if (bal > 0) setRiskPercent(String(Number(((amt / bal) * 100).toFixed(2))));
                    }}
                    className="w-full bg-surface-muted border border-border rounded-xl px-3.5 py-2 text-sm font-bold text-amber-500 dark:text-amber-400 focus:border-amber-500 focus:outline-none"
                    placeholder="50"
                  />
                )}
              </div>
            </div>

            {/* Quick Risk Presets */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
              <span className="text-[11px] font-semibold text-muted">Quick Risk Presets:</span>
              <div className="flex flex-wrap gap-1.5">
                {RISK_PRESETS.map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => {
                      setRiskInputMode('PERCENT');
                      setRiskPercent(String(p));
                      setManualRiskAmount('');
                    }}
                    className={`px-2.5 py-1 text-xs font-bold rounded-lg border transition-all cursor-pointer ${
                      riskInputMode === 'PERCENT' && Number(riskPercent) === p
                        ? 'bg-amber-500/20 border-amber-500 text-amber-500 dark:text-amber-400'
                        : 'bg-surface-muted border-border text-muted hover:text-foreground'
                    }`}
                  >
                    {p}%
                  </button>
                ))}
              </div>
            </div>

            {/* Instrument Selector & Direction Row */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-border/80 items-start">
              <div>
                <label className="block text-xs font-semibold text-muted mb-1">Instrument / Pair</label>
                <InstrumentSelector
                  value={pair}
                  isCustomSymbol={isCustomSymbol}
                  customQuoteCurrency={customQuoteCurrency}
                  onSelectInstrument={handleSelectInstrument}
                  onSelectCustomSymbol={handleSelectCustomSymbol}
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-muted mb-1">Trade Direction</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => handleDirectionChange('BUY')}
                    className={`min-h-[40px] py-2 text-xs font-bold rounded-xl border transition-all cursor-pointer ${
                      direction === 'BUY'
                        ? 'bg-emerald-500/20 border-emerald-500 text-emerald-500 dark:text-emerald-400'
                        : 'border-border text-muted hover:text-foreground'
                    }`}
                  >
                    📈 BUY (Long)
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDirectionChange('SELL')}
                    className={`min-h-[40px] py-2 text-xs font-bold rounded-xl border transition-all cursor-pointer ${
                      direction === 'SELL'
                        ? 'bg-rose-500/20 border-rose-500 text-rose-500 dark:text-rose-400'
                        : 'border-border text-muted hover:text-foreground'
                    }`}
                  >
                    📉 SELL (Short)
                  </button>
                </div>

                {/* Live Spot Quote pill (shown ONLY when server MARKET_DATA_API_KEY is active) */}
                {hasRealLiveQuote && (
                  <div className="mt-2 flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-[11px]">
                    <span className="flex items-center gap-1.5 font-semibold text-emerald-500 dark:text-emerald-400 truncate">
                      <Activity size={12} />
                      {marketData.source === MARKET_DATA_STATUS.LIVE ? 'Live' : 'Cached'}: {marketData.price}
                    </span>
                    <button
                      type="button"
                      onClick={() => refreshSpotQuote(pair, { populateEntry: true })}
                      disabled={loadingQuote}
                      className="text-[10px] font-bold text-foreground hover:underline shrink-0 cursor-pointer disabled:opacity-50"
                    >
                      {loadingQuote ? 'Loading...' : 'Use Live Price'}
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* FX Conversion Transparency Strip (shown when quoteCurrency !== accountCurrency) */}
            {needsFxConversion && (
              <div className="p-3 rounded-xl bg-surface-muted/70 border border-border flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${fxBadge.cls}`}>
                    {fxBadge.label}
                  </span>
                  <span className="font-mono font-bold text-foreground text-[11px]">
                    {calc.rateDetails?.label}
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <label className="text-[10px] font-semibold text-muted whitespace-nowrap">Override Rate:</label>
                  <input
                    type="number"
                    step="any"
                    inputMode="decimal"
                    aria-label="Manual FX conversion rate override"
                    value={manualConversionRate}
                    onChange={(e) => setManualConversionRate(e.target.value)}
                    placeholder={calc.rateDetails?.rate ? String(Number(calc.rateDetails.rate.toFixed(6))) : 'Auto'}
                    className="w-24 bg-surface border border-border rounded-lg px-2 py-1 text-[11px] font-mono text-foreground focus:border-purple-500 focus:outline-none"
                  />
                  {manualConversionRate && (
                    <button
                      type="button"
                      onClick={() => setManualConversionRate('')}
                      className="text-[10px] text-muted hover:text-foreground cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Stop Loss Input Mode Toggle: By Price vs By Pips */}
            <div className="pt-2 border-t border-border/80 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-muted">Stop Loss Input Mode</span>
                <div className="inline-flex rounded-lg border border-border bg-surface-muted p-0.5" role="group" aria-label="Stop loss input mode">
                  <button
                    type="button"
                    onClick={() => setSlInputMode('PRICE')}
                    className={`px-2.5 py-1 rounded-md text-[10px] font-bold transition-colors cursor-pointer ${
                      slInputMode === 'PRICE' ? 'bg-emerald-500/20 text-emerald-500 dark:text-emerald-400' : 'text-muted hover:text-foreground'
                    }`}
                  >
                    By Price
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (slInputMode !== 'PIPS') {
                        setSlInputMode('PIPS');
                        if (calc.stopLossPips > 0) setStopLossPipsInput(String(calc.stopLossPips));
                        if (calc.takeProfitPips > 0) setTakeProfitPipsInput(String(calc.takeProfitPips));
                      }
                    }}
                    className={`px-2.5 py-1 rounded-md text-[10px] font-bold transition-colors cursor-pointer ${
                      slInputMode === 'PIPS' ? 'bg-emerald-500/20 text-emerald-500 dark:text-emerald-400' : 'text-muted hover:text-foreground'
                    }`}
                  >
                    By Pips
                  </button>
                </div>
              </div>

              {slInputMode === 'PRICE' ? (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-xs font-semibold text-muted">Entry Price</label>
                      {hasRealLiveQuote && marketData.hasBidAskSpread && (
                        <div className="flex gap-1 text-[10px]">
                          <button type="button" onClick={() => handleApplyMarketPrice('ASK')} className="text-emerald-500 dark:text-emerald-400 hover:underline font-semibold cursor-pointer">Ask</button>
                          <span className="text-muted">|</span>
                          <button type="button" onClick={() => handleApplyMarketPrice('BID')} className="text-rose-500 dark:text-rose-400 hover:underline font-semibold cursor-pointer">Bid</button>
                        </div>
                      )}
                    </div>
                    <input
                      type="number"
                      step="any"
                      inputMode="decimal"
                      aria-label="Entry price"
                      value={entryPrice}
                      onChange={(e) => setEntryPrice(e.target.value)}
                      className="w-full bg-surface-muted border border-border rounded-xl px-3 py-2 text-xs font-mono font-bold text-foreground focus:border-emerald-500 focus:outline-none"
                      placeholder="Entry price"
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
                      inputMode="decimal"
                      aria-label="Stop loss price"
                      value={stopLoss}
                      onChange={(e) => setStopLoss(e.target.value)}
                      className="w-full bg-surface-muted border border-border rounded-xl px-3 py-2 text-xs font-mono font-bold text-rose-500 dark:text-rose-400 focus:border-rose-500 focus:outline-none"
                      placeholder="Stop price"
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
                      inputMode="decimal"
                      aria-label="Take profit price"
                      value={takeProfit}
                      onChange={(e) => setTakeProfit(e.target.value)}
                      className="w-full bg-surface-muted border border-border rounded-xl px-3 py-2 text-xs font-mono font-bold text-emerald-500 dark:text-emerald-400 focus:border-emerald-500 focus:outline-none"
                      placeholder="Optional TP"
                    />
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-muted mb-1">Stop Loss Distance (Pips)</label>
                    <input
                      type="number"
                      step="0.1"
                      inputMode="decimal"
                      aria-label="Stop loss distance in pips"
                      value={stopLossPipsInput}
                      onChange={(e) => setStopLossPipsInput(e.target.value)}
                      className="w-full bg-surface-muted border border-border rounded-xl px-3.5 py-2 text-sm font-mono font-bold text-rose-500 dark:text-rose-400 focus:border-rose-500 focus:outline-none"
                      placeholder="20"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-muted mb-1">Take Profit Target (Pips, optional)</label>
                    <input
                      type="number"
                      step="0.1"
                      inputMode="decimal"
                      aria-label="Take profit distance in pips"
                      value={takeProfitPipsInput}
                      onChange={(e) => setTakeProfitPipsInput(e.target.value)}
                      className="w-full bg-surface-muted border border-border rounded-xl px-3.5 py-2 text-sm font-mono font-bold text-emerald-500 dark:text-emerald-400 focus:border-emerald-500 focus:outline-none"
                      placeholder="60"
                    />
                  </div>
                </div>
              )}

              {/* Quick R:R Presets */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                <span className="text-[11px] font-semibold text-muted">Quick Target R:R:</span>
                <div className="flex gap-1.5">
                  {RR_PRESETS.map((multiplier) => (
                    <button
                      key={multiplier}
                      type="button"
                      onClick={() => applyRRPreset(multiplier)}
                      className="px-2.5 py-1 bg-surface-muted border border-border rounded-lg text-xs font-bold text-muted hover:text-emerald-500 dark:hover:text-emerald-400 hover:border-emerald-500/50 transition-all cursor-pointer"
                    >
                      1:{multiplier}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </FadeIn>

        {/* RIGHT COLUMN — RESULTS, SAFETY & ACTIONS (5 Columns) */}
        <FadeIn direction="up" delay={150} duration={620} distance={16} className="lg:col-span-5 space-y-5 min-w-0">

          {/* SECTION 2 — POSITION SIZE RESULT (HERO DISPLAY CARD) */}
          <div className="bg-surface p-6 rounded-2xl border border-emerald-500/40 shadow-2xl space-y-5 relative overflow-hidden">
            <div className="absolute -right-8 -top-8 h-28 w-28 rounded-full bg-emerald-500/10 blur-xl pointer-events-none" />

            <div className="text-center space-y-1">
              <span className="text-xs font-black uppercase tracking-widest text-muted">Calculated Position Size</span>
              <div className="text-5xl sm:text-6xl font-black text-emerald-500 dark:text-emerald-400 tracking-tight my-1">
                {calc.safeLotSize} <span className="text-xl text-emerald-500 font-bold">LOTS</span>
              </div>
              <p className="text-[11px] text-muted">
                Safe Executable Lot (Step: <span className="font-mono font-bold text-foreground">{calc.lotStep}</span> · {calc.units.toLocaleString()} units)
              </p>
            </div>

            {/* Compact Results Grid */}
            <div className="grid grid-cols-2 gap-2 text-xs pt-3 border-t border-border/80">
              <div className="p-2.5 bg-surface-muted rounded-xl border border-border">
                <span className="text-muted block text-[10px]">Target Risk ({calc.riskPercent}%)</span>
                <span className="font-bold font-mono text-foreground">{currencySym}{calc.targetCapitalAtRisk}</span>
              </div>
              <div className="p-2.5 bg-surface-muted rounded-xl border border-border">
                <span className="text-muted block text-[10px]">Actual Executable Risk</span>
                <span className="font-bold font-mono text-rose-500 dark:text-rose-400">{currencySym}{calc.estimatedTotalRisk}</span>
              </div>
              <div className="p-2.5 bg-surface-muted rounded-xl border border-border">
                <span className="text-muted block text-[10px]">Stop Loss Distance</span>
                <span className="font-bold font-mono text-foreground">{calc.stopLossPips} pips</span>
              </div>
              <div className="p-2.5 bg-surface-muted rounded-xl border border-border">
                <span className="text-muted block text-[10px]">Target Risk / Reward</span>
                <span className="font-bold font-mono text-emerald-500 dark:text-emerald-400">
                  1 : {calc.riskRewardRatio || 'N/A'}
                  {calc.potentialProfitAmount > 0 && (
                    <span className="text-[10px] text-muted font-normal ml-1">(+{currencySym}{calc.potentialProfitAmount})</span>
                  )}
                </span>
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
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-2.5">
              <h3 className="text-xs font-black uppercase tracking-wider text-foreground">Can I Take This Trade?</h3>
              <span className={`px-3 py-0.5 rounded-full text-xs font-black uppercase tracking-wide ${
                riskCheck.status === 'PASS'
                  ? 'bg-emerald-500/20 text-emerald-500 dark:text-emerald-400 border border-emerald-500/30'
                  : riskCheck.status === 'WARN'
                    ? 'bg-amber-500/20 text-amber-500 dark:text-amber-400 border border-amber-500/30'
                    : 'bg-rose-500/20 text-rose-500 dark:text-rose-400 border border-rose-500/30'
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
                <div key={idx} className="flex items-center justify-between gap-2">
                  <span className="text-muted flex items-center gap-1.5 text-[11px] min-w-0">
                    {item.status === 'PASS' && <CheckCircle2 size={13} className="text-emerald-500 dark:text-emerald-400 shrink-0" />}
                    {item.status === 'WARN' && <AlertTriangle size={13} className="text-amber-500 dark:text-amber-400 shrink-0" />}
                    {item.status === 'FAIL' && <AlertCircle size={13} className="text-rose-500 dark:text-rose-400 shrink-0" />}
                    <span className="truncate">{item.label}</span>
                  </span>
                  <span className="font-mono text-[10px] font-bold text-foreground shrink-0 text-right">{item.detail}</span>
                </div>
              ))}
            </div>
          </div>

          {/* SECTION 5 — PRIMARY ACTIONS & MANDATORY DISCLAIMER */}
          <div className="space-y-3">
            <button
              type="button"
              onClick={handleApplyToNewTrade}
              disabled={!riskCheck.isPassed || !(calc.safeLotSize > 0)}
              className={`w-full py-3.5 px-4 font-black text-xs rounded-xl shadow-lg transition-all flex items-center justify-center gap-2 ${
                riskCheck.isPassed && calc.safeLotSize > 0
                  ? 'bg-emerald-500 hover:bg-emerald-400 text-slate-950 shadow-emerald-500/20 cursor-pointer'
                  : 'bg-surface-muted text-muted cursor-not-allowed border border-border'
              }`}
            >
              <span>Apply Position Size to New Trade</span>
              <ArrowRight size={16} />
            </button>

            <button
              type="button"
              onClick={handleCopySummary}
              className="w-full py-2 bg-surface-muted hover:bg-surface border border-border rounded-xl text-xs font-bold text-muted hover:text-foreground transition-all flex items-center justify-center gap-1.5 cursor-pointer"
            >
              {isCopied ? <Check size={14} className="text-emerald-500 dark:text-emerald-400" /> : <Copy size={14} />}
              <span>{isCopied ? 'Summary Copied!' : 'Copy Summary'}</span>
            </button>

            {/* MANDATORY BROKER DISCLAIMER */}
            <div className="p-3 bg-surface-muted/50 border border-border rounded-xl text-[11px] text-muted-foreground flex gap-2 items-start leading-relaxed">
              <Info size={15} className="shrink-0 text-amber-500 dark:text-amber-400 mt-0.5" />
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
          className="w-full px-5 py-3.5 flex items-center justify-between text-xs font-bold text-muted hover:text-foreground transition-all cursor-pointer"
        >
          <span className="flex items-center gap-2">
            <Sliders size={15} className="text-emerald-500 dark:text-emerald-400" />
            Broker Specification: <span className="text-foreground">{calc.isCustomSpec ? `Custom (${pair})` : `Standard (${pair})`}</span>
          </span>
          {isBrokerSpecsOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
        </button>

        {isBrokerSpecsOpen && (
          <div className="p-5 bg-surface-muted/30 border-t border-border space-y-4 text-xs">
            {/* Saved Broker Profiles Bar */}
            <div className="p-3 bg-surface rounded-xl border border-border space-y-2.5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <span className="font-semibold text-muted flex items-center gap-1.5">
                  <Bookmark size={13} className="text-emerald-500 dark:text-emerald-400" />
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
                      className="p-1.5 rounded-lg border border-border text-rose-500 dark:text-rose-400 hover:bg-rose-500/10 disabled:opacity-50 cursor-pointer"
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
                  placeholder="Save new broker profile as (e.g. IC Markets Raw)..."
                  className="flex-1 bg-surface-muted border border-border rounded-lg px-2.5 py-1.5 text-xs text-foreground focus:border-emerald-500 focus:outline-none"
                />
                {selectedProfileId !== DEFAULT_BROKER_PROFILE.id && (
                  <button
                    type="button"
                    onClick={() => {
                      const active = brokerProfiles.find((p) => p.id === selectedProfileId);
                      if (active) handleSaveBrokerProfile({ updateExisting: true, explicitName: active.name });
                    }}
                    disabled={savingProfile}
                    className="px-3 py-1.5 rounded-lg border border-emerald-500/40 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10 font-bold text-xs transition-all disabled:opacity-50 cursor-pointer"
                  >
                    Update Selected
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleSaveBrokerProfile({ updateExisting: false })}
                  disabled={savingProfile}
                  className="px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs transition-all disabled:opacity-50 cursor-pointer"
                >
                  {savingProfile ? 'Saving...' : 'Save as New'}
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-muted">Specification Source:</span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setSpecSource(SPECIFICATION_SOURCES.STANDARD)}
                  className={`px-3 py-1 rounded-lg border text-xs font-bold transition-all cursor-pointer ${
                    specSource === SPECIFICATION_SOURCES.STANDARD ? 'bg-emerald-500/20 border-emerald-500 text-emerald-500 dark:text-emerald-400' : 'border-border text-muted'
                  }`}
                >
                  Standard Spec
                </button>
                <button
                  type="button"
                  onClick={() => setSpecSource(SPECIFICATION_SOURCES.CUSTOM)}
                  className={`px-3 py-1 rounded-lg border text-xs font-bold transition-all cursor-pointer ${
                    specSource === SPECIFICATION_SOURCES.CUSTOM ? 'bg-purple-500/20 border-purple-500 text-purple-500 dark:text-purple-400' : 'border-border text-muted'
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
                <span className="text-muted block text-[10px]">Pip / Tick Size</span>
                <span className="font-mono font-bold text-foreground">{calc.spec.pipSize} / {calc.spec.tickSize}</span>
              </div>
              <div className="bg-surface p-3 rounded-xl border border-border">
                <span className="text-muted block text-[10px]">Pip Value / Lot</span>
                <span className="font-mono font-bold text-foreground">{currencySym}{calc.pipValuePerLot}</span>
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
              <div className="space-y-3 pt-2 border-t border-border">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-[10px] font-semibold text-muted mb-1">Custom Contract Size</label>
                    <input
                      type="number"
                      step="any"
                      aria-label="Custom contract size"
                      value={customContractSize}
                      onChange={(e) => setCustomContractSize(e.target.value)}
                      placeholder={String(standardSpec.contractSize)}
                      className="w-full bg-surface border border-border rounded-lg px-2.5 py-1.5 font-mono text-xs text-foreground focus:border-emerald-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold text-muted mb-1">Pip Size</label>
                    <input
                      type="number"
                      step="any"
                      aria-label="Custom pip size"
                      value={customPipSize}
                      onChange={(e) => setCustomPipSize(e.target.value)}
                      placeholder={String(standardSpec.pipSize)}
                      className="w-full bg-surface border border-border rounded-lg px-2.5 py-1.5 font-mono text-xs text-foreground focus:border-emerald-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold text-muted mb-1">Tick Size</label>
                    <input
                      type="number"
                      step="any"
                      aria-label="Custom tick size"
                      value={customTickSize}
                      onChange={(e) => setCustomTickSize(e.target.value)}
                      placeholder={String(standardSpec.tickSize)}
                      className="w-full bg-surface border border-border rounded-lg px-2.5 py-1.5 font-mono text-xs text-foreground focus:border-emerald-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold text-muted mb-1">Tick Value Override</label>
                    <input
                      type="number"
                      step="any"
                      aria-label="Custom tick value override"
                      value={customTickValue}
                      onChange={(e) => setCustomTickValue(e.target.value)}
                      placeholder="Auto"
                      className="w-full bg-surface border border-border rounded-lg px-2.5 py-1.5 font-mono text-xs text-foreground focus:border-emerald-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold text-muted mb-1">Lot Step</label>
                    <input
                      type="number"
                      step="any"
                      aria-label="Custom lot step"
                      value={customLotStep}
                      onChange={(e) => setCustomLotStep(e.target.value)}
                      placeholder="0.01"
                      className="w-full bg-surface border border-border rounded-lg px-2.5 py-1.5 font-mono text-xs text-foreground focus:border-emerald-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold text-muted mb-1">Min Lot</label>
                    <input
                      type="number"
                      step="any"
                      aria-label="Custom minimum lot"
                      value={customMinLot}
                      onChange={(e) => setCustomMinLot(e.target.value)}
                      placeholder="0.01"
                      className="w-full bg-surface border border-border rounded-lg px-2.5 py-1.5 font-mono text-xs text-foreground focus:border-emerald-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold text-muted mb-1">Max Lot</label>
                    <input
                      type="number"
                      step="any"
                      aria-label="Custom maximum lot"
                      value={customMaxLot}
                      onChange={(e) => setCustomMaxLot(e.target.value)}
                      placeholder="100"
                      className="w-full bg-surface border border-border rounded-lg px-2.5 py-1.5 font-mono text-xs text-foreground focus:border-emerald-500 focus:outline-none"
                    />
                  </div>
                  {isCustomSymbol && (
                    <div>
                      <label className="block text-[10px] font-semibold text-muted mb-1">Quote Currency</label>
                      <select
                        value={customQuoteCurrency}
                        onChange={(e) => setCustomQuoteCurrency(e.target.value)}
                        aria-label="Custom broker spec quote currency"
                        className="w-full bg-surface border border-border rounded-lg px-2.5 py-1.5 text-xs font-bold text-foreground focus:border-emerald-500 focus:outline-none"
                      >
                        {SUPPORTED_QUOTE_CURRENCIES.map((c) => (
                          <option key={c} value={c}>{c}</option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
                <p className="text-[10px] text-muted">
                  Optional Tick Value Override — leave blank to auto-calculate from Contract Size × Tick Size (in quote currency).
                </p>
                {calc.customSpecValidation && !calc.customSpecValidation.isValid && calc.customSpecValidation.errors?.length > 0 && (
                  <div role="alert" className="p-3 rounded-xl border border-rose-500/40 bg-rose-500/10 text-rose-600 dark:text-rose-300 text-[11px] space-y-1">
                    <p className="font-bold">Invalid custom broker specification:</p>
                    <ul className="list-disc pl-4 space-y-0.5">
                      {calc.customSpecValidation.errors.map((errMsg, idx) => (
                        <li key={idx}>{errMsg}</li>
                      ))}
                    </ul>
                  </div>
                )}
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
          className="w-full px-5 py-3.5 flex items-center justify-between text-xs font-bold text-muted hover:text-foreground transition-all cursor-pointer"
        >
          <span className="flex items-center gap-2">
            <Layers size={15} className="text-amber-500 dark:text-amber-400" />
            Advanced Tools &amp; Execution Costs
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
                    className="w-full bg-surface border border-border rounded-xl px-3 py-2 font-mono font-bold text-amber-500 dark:text-amber-400 focus:border-amber-500 focus:outline-none"
                    placeholder="0.0"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label className="block font-semibold text-muted">Commission ({currencySym} / Lot)</label>
                    <select
                      aria-label="Commission type"
                      value={commissionType}
                      onChange={(e) => setCommissionType(e.target.value)}
                      className="bg-surface border border-border rounded-md px-1.5 py-0.5 text-[10px] font-bold text-foreground focus:border-sky-500 focus:outline-none"
                    >
                      <option value="ROUND_TRIP">Round Trip</option>
                      <option value="PER_SIDE">Per Side (×2)</option>
                    </select>
                  </div>
                  <input
                    type="number"
                    step="0.5"
                    value={commissionPerLot}
                    onChange={(e) => setCommissionPerLot(e.target.value)}
                    className="w-full bg-surface border border-border rounded-xl px-3 py-2 font-mono font-bold text-sky-500 dark:text-sky-400 focus:border-sky-500 focus:outline-none"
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
                      <tr key={idx} className={Number(calc.riskPercent) === sc.riskPercent ? 'bg-amber-500/10 font-bold' : 'hover:bg-surface/50'}>
                        <td className="p-2 text-amber-500 dark:text-amber-400 font-bold">{sc.riskPercent}%</td>
                        <td className="p-2 font-mono">{currencySym}{sc.targetCapitalAtRisk}</td>
                        <td className="p-2 font-mono text-emerald-500 dark:text-emerald-400">{sc.safeLotSize} lots</td>
                        <td className="p-2 font-mono text-rose-500 dark:text-rose-400">{currencySym}{sc.estimatedTotalRisk}</td>
                        <td className="p-2 font-mono text-sky-500 dark:text-sky-400">+{currencySym}{sc.unusedRiskBuffer}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Reverse Calculator */}
            <div className="pt-2 border-t border-border space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="font-bold text-foreground">Reverse Risk Calculator</h4>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setReverseMode(reverseMode === 'REVERSE_SL' ? 'OFF' : 'REVERSE_SL')}
                    className={`px-2.5 py-1 text-xs font-bold rounded-lg border transition-all cursor-pointer ${
                      reverseMode === 'REVERSE_SL' ? 'bg-emerald-500/20 border-emerald-500 text-emerald-500 dark:text-emerald-400' : 'border-border text-muted'
                    }`}
                  >
                    Reverse Stop Loss
                  </button>
                  <button
                    type="button"
                    onClick={() => setReverseMode(reverseMode === 'REVERSE_RISK' ? 'OFF' : 'REVERSE_RISK')}
                    className={`px-2.5 py-1 text-xs font-bold rounded-lg border transition-all cursor-pointer ${
                      reverseMode === 'REVERSE_RISK' ? 'bg-amber-500/20 border-amber-500 text-amber-500 dark:text-amber-400' : 'border-border text-muted'
                    }`}
                  >
                    Reverse Risk
                  </button>
                </div>
              </div>

              {reverseMode !== 'OFF' && (
                <div className="flex flex-col sm:flex-row sm:items-end gap-3">
                  <div className="sm:w-44">
                    <label className="block text-[10px] font-semibold text-muted mb-1">Planned Lot Size</label>
                    <input
                      type="number"
                      step="0.01"
                      inputMode="decimal"
                      aria-label="Reverse calculator lot size"
                      value={manualLotSize}
                      onChange={(e) => setManualLotSize(e.target.value)}
                      placeholder="0.50"
                      className="w-full bg-surface border border-border rounded-xl px-3 py-2 font-mono font-bold text-foreground focus:border-emerald-500 focus:outline-none"
                    />
                  </div>

                  {reverseMode === 'REVERSE_SL' && reverseSLResult && (
                    <div className="flex-1 p-3 bg-surface rounded-xl border border-border space-y-1">
                      <span className="text-muted block text-[11px]">Maximum Stop Loss Distance for {manualLotSize || 0} lots:</span>
                      <span className="font-bold font-mono text-emerald-500 dark:text-emerald-400 text-sm">{reverseSLResult.maxStopLossPips} pips</span>
                      {reverseSLResult.suggestedStopLossPrice !== null && (
                        <span className="text-muted block text-[10px]">Suggested Stop Price: {reverseSLResult.suggestedStopLossPrice}</span>
                      )}
                    </div>
                  )}

                  {reverseMode === 'REVERSE_RISK' && reverseRiskResult && (
                    <div className="flex-1 p-3 bg-surface rounded-xl border border-border space-y-1">
                      <span className="text-muted block text-[11px]">Calculated Monetary Risk for {manualLotSize || 0} lots:</span>
                      <span className="font-bold font-mono text-rose-500 dark:text-rose-400 text-sm">{currencySym}{reverseRiskResult.riskAmount} ({reverseRiskResult.riskPercent}%)</span>
                    </div>
                  )}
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
            Accurate position sizing is the cornerstone of institutional risk management and prop firm challenge survival. Whether you are trading all 28 Forex majors and crosses, commodities like <strong>XAU/USD (Gold)</strong> and <strong>Oil</strong>, global indices such as <strong>US30</strong>, <strong>NAS100</strong>, <strong>GER40</strong>, and <strong>JP225</strong>, or crypto CFDs like <strong>BTCUSD</strong>, calculating your exact lot size before execution ensures a single losing trade never breaches your daily drawdown limit.
          </p>
          <div className="grid gap-4 md:grid-cols-3">
            <div className="motion-card-hover motion-card-glow p-4 rounded-xl bg-surface-muted border border-border space-y-2">
              <h3 className="font-bold text-foreground">1. The Position Size Formula</h3>
              <p className="text-xs">
                <strong>Lot Size = Capital at Risk ÷ (Stop Loss Distance in Pips × Pip Value per Standard Lot)</strong>. Our calculator automatically adjusts contract sizes across 5-digit Forex pairs, JPY pairs, Metals, Indices, Crypto, and Energy.
              </p>
            </div>
            <div className="motion-card-hover motion-card-glow p-4 rounded-xl bg-surface-muted border border-border space-y-2">
              <h3 className="font-bold text-foreground">2. Multi-Currency Account Conversion</h3>
              <p className="text-xs">
                Trading non-USD indices or pairs from a different account currency (such as EUR, GBP, NGN, CAD, AUD, or ZAR) uses live FX conversion rates so your real monetary risk stays exact.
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
        <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-24">
          {calculatorContent}
        </main>
        <Footer />
      </div>
    );
  }

  return calculatorContent;
};

export default RiskCalculator;
