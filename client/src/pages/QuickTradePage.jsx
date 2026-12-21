import React, { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams, useLocation } from 'react-router-dom';
import toast from 'react-hot-toast';
import api from '../utils/api';
import { loadSettings } from '../utils/settings';
import { normalizeBrokerProfiles } from '../services/brokerProfileService';
import QuickTradeForm from '../components/trades/QuickTradeForm';

const toDateTimeLocal = (value) => {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const offset = date.getTimezoneOffset() * 60000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
};

const getFirstInstrument = (value) => String(value || '').split(',')[0]?.trim().toUpperCase() || '';

const parsePositiveParam = (raw) => {
  if (raw === null || raw === undefined || raw === '') return '';
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? String(n) : '';
};

const getNewTradeDefaults = (settings, accounts) => {
  const defaultAccount = accounts.find((account) => account.id === settings.trading.defaultTradingAccountId) || accounts[0];

  return {
    tradingAccountId: defaultAccount?.id || '',
    pair: getFirstInstrument(settings.trading.mainPairs),
    direction: 'BUY',
    status: 'PLANNED',
    result: 'OPEN',
    strategyId: '',
    riskRewardRatio: '',
    isManualRiskReward: false,
    initialStopLoss: '',
    breakEvenActivated: false,
  };
};

const QuickTradePage = () => {
  const { id } = useParams();
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const prefill = location.state?.prefill || null;
  const isEditMode = Boolean(id);
  const [isLoading, setIsLoading] = useState(true);
  const [accounts, setAccounts] = useState([]);
  const [strategies, setStrategies] = useState([]);
  const [userSettings, setUserSettings] = useState(null);
  const [brokerProfiles, setBrokerProfiles] = useState(() => normalizeBrokerProfiles([]));
  const [calculatorContext, setCalculatorContext] = useState(null);
  const [initialData, setInitialData] = useState(null);

  useEffect(() => {
    const fetchInitialData = async () => {
      setIsLoading(true);
      try {
        const settings = loadSettings();
        const [accountsResponse, strategiesResponse, settingsResponse, tradeResponse] = await Promise.all([
          api.get('/accounts'),
          api.get('/strategies'),
          api.get('/users/settings').catch(() => ({ data: null })),
          isEditMode ? api.get(`/trades/${id}`) : Promise.resolve({ data: null }),
        ]);

        const rawAccounts = accountsResponse.data || [];
        setAccounts(rawAccounts);
        setStrategies(strategiesResponse.data || []);

        const fetchedSettings = settingsResponse?.data || null;
        setUserSettings(fetchedSettings);
        if (Array.isArray(fetchedSettings?.brokerProfiles)) {
          setBrokerProfiles(normalizeBrokerProfiles(fetchedSettings.brokerProfiles));
        }

        if (tradeResponse.data) {
          const trade = tradeResponse.data;
          setCalculatorContext(null);
          setInitialData({
            tradingAccountId: trade.tradingAccountId,
            pair: trade.pair || '',
            direction: trade.direction || 'BUY',
            status: trade.status || 'PLANNED',
            result: trade.result || 'OPEN',
            entryPrice: trade.entryPrice ?? '',
            exitPrice: trade.exitPrice ?? '',
            stopLoss: trade.stopLoss ?? '',
            takeProfit: trade.takeProfit ?? '',
            lotSize: trade.lotSize ?? '',
            riskAmount: trade.riskAmount ?? '',
            riskRewardRatio: trade.riskRewardRatio ?? '',
            isManualRiskReward: Boolean(trade.isManualRiskReward),
            initialStopLoss: trade.initialStopLoss ?? '',
            breakEvenActivated: Boolean(trade.breakEvenActivated),
            entryTime: toDateTimeLocal(trade.entryTime),
            exitTime: toDateTimeLocal(trade.exitTime),
            profitLossAmount: trade.profitLossAmount ?? '',
            strategyId: trade.strategyId || '',
            setupId: trade.setupId || '',
            entryReason: trade.entryReason || '',
          });
        } else if (rawAccounts.length > 0) {
          const defaults = getNewTradeDefaults(settings, rawAccounts);
          const paramPair = searchParams.get('pair')?.trim().toUpperCase() || '';
          const rawDir = searchParams.get('direction')?.trim().toUpperCase() || '';
          const paramDirection = rawDir === 'BUY' || rawDir === 'SELL' ? rawDir : '';
          const paramEntry = parsePositiveParam(searchParams.get('entryPrice'));
          const paramSL = parsePositiveParam(searchParams.get('stopLoss'));
          const paramTP = parsePositiveParam(searchParams.get('takeProfit'));
          const paramLot = parsePositiveParam(searchParams.get('lotSize'));
          const paramRisk = parsePositiveParam(searchParams.get('riskAmount'));
          const paramRiskPercent = parsePositiveParam(searchParams.get('riskPercent'));
          const paramCurrency = searchParams.get('accountCurrency')?.trim().toUpperCase() || '';
          const paramBrokerProfileId = searchParams.get('brokerProfileId')?.trim() || '';
          const rawAccId = searchParams.get('tradingAccountId')?.trim() || '';
          const ownedParamAccount = rawAccId && rawAccounts.some((a) => a.id === rawAccId) ? rawAccId : '';
          const paramRR = parsePositiveParam(searchParams.get('riskRewardRatio'));

          const transferredFromCalculator = Boolean(paramLot || paramRisk || paramBrokerProfileId);
          setCalculatorContext(
            transferredFromCalculator
              ? {
                  transferredFromCalculator: true,
                  brokerProfileId: paramBrokerProfileId || null,
                  riskPercent: paramRiskPercent ? Number(paramRiskPercent) : null,
                  accountCurrency: paramCurrency || null,
                  sourceAccountId: ownedParamAccount || null,
                }
              : null
          );

          const prefillData = prefill ? {
            ...(prefill.tradingAccountId ? { tradingAccountId: prefill.tradingAccountId } : {}),
            ...(prefill.pair ? { pair: prefill.pair } : {}),
            ...(prefill.direction ? { direction: prefill.direction } : {}),
            ...(prefill.status ? { status: prefill.status } : {}),
            ...(prefill.result ? { result: prefill.result } : {}),
            ...(prefill.entryPrice !== undefined && prefill.entryPrice !== null ? { entryPrice: prefill.entryPrice } : {}),
            ...(prefill.exitPrice !== undefined && prefill.exitPrice !== null ? { exitPrice: prefill.exitPrice } : {}),
            ...(prefill.stopLoss !== undefined && prefill.stopLoss !== null ? { stopLoss: prefill.stopLoss } : {}),
            ...(prefill.takeProfit !== undefined && prefill.takeProfit !== null ? { takeProfit: prefill.takeProfit } : {}),
            ...(prefill.lotSize !== undefined && prefill.lotSize !== null ? { lotSize: prefill.lotSize } : {}),
            ...(prefill.riskAmount !== undefined && prefill.riskAmount !== null ? { riskAmount: prefill.riskAmount } : {}),
            ...(prefill.profitLossAmount !== undefined && prefill.profitLossAmount !== null ? { profitLossAmount: prefill.profitLossAmount } : {}),
            ...(prefill.riskRewardRatio !== undefined && prefill.riskRewardRatio !== null ? { riskRewardRatio: prefill.riskRewardRatio } : {}),
            isManualRiskReward: Boolean(prefill.isManualRiskReward),
            ...(prefill.initialStopLoss !== undefined && prefill.initialStopLoss !== null ? { initialStopLoss: prefill.initialStopLoss } : {}),
            breakEvenActivated: Boolean(prefill.breakEvenActivated),
            ...(prefill.entryTime ? { entryTime: toDateTimeLocal(prefill.entryTime) } : {}),
            ...(prefill.exitTime ? { exitTime: toDateTimeLocal(prefill.exitTime) } : {}),
            ...(prefill.strategyId ? { strategyId: prefill.strategyId } : {}),
            ...(prefill.setupId ? { setupId: prefill.setupId } : {}),
            ...(prefill.entryReason ? { entryReason: prefill.entryReason } : {}),
          } : {};

          setInitialData({
            ...defaults,
            ...prefillData,
            ...(ownedParamAccount ? { tradingAccountId: ownedParamAccount } : {}),
            ...(paramPair ? { pair: paramPair } : {}),
            ...(paramDirection ? { direction: paramDirection } : {}),
            ...(paramEntry ? { entryPrice: paramEntry } : {}),
            ...(paramSL ? { stopLoss: paramSL } : {}),
            ...(paramTP ? { takeProfit: paramTP } : {}),
            ...(paramLot ? { lotSize: paramLot } : {}),
            ...(paramRisk ? { riskAmount: paramRisk } : {}),
            ...(paramRR ? { riskRewardRatio: paramRR, isManualRiskReward: true } : {}),
          });
        }
      } catch (error) {
        toast.error(error.response?.data?.message || 'We had trouble loading your trade. Let\'s try again.');
      } finally {
        setIsLoading(false);
      }
    };

    fetchInitialData();
  }, [id, isEditMode, searchParams, prefill]);

  if (isLoading) {
    return <div className="text-center py-12 text-muted">Gathering your details...</div>;
  }

  return (
    <div className="max-w-4xl mx-auto font-sans text-foreground">
      <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between px-2">
        <div>
          <h2 className="text-2xl font-bold text-foreground">{isEditMode ? 'Quick Edit' : 'Quick Log Trade'}</h2>
          <p className="text-sm text-muted">Capture the key details of your execution.</p>
        </div>
        {isEditMode && (
          <Link to={`/trades/${id}`} className="text-sm text-green-400 hover:text-green-300">Back to trade</Link>
        )}
      </div>

      {accounts.length === 0 ? (
        <div className="bg-surface-muted p-8 rounded-xl text-center">
          <p className="text-muted mb-4">You&apos;ll need a trading account before you can log trades.</p>
          <Link to="/accounts/new" className="px-4 py-2 bg-green-500 text-gray-900 rounded-lg">Create Your First Account</Link>
        </div>
      ) : initialData && (
        <QuickTradeForm
          key={id || 'new'}
          initialData={initialData}
          accounts={accounts}
          strategies={strategies}
          userSettings={userSettings}
          brokerProfiles={brokerProfiles}
          calculatorContext={calculatorContext}
          isEditMode={isEditMode}
          tradeId={id}
        />
      )}
    </div>
  );
};

export default QuickTradePage;
