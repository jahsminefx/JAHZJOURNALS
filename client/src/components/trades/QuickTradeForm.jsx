import React, { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import api from '../../utils/api';
import { parseRiskRewardInput } from '../../utils/tradeCalculations';
import { normalizeSymbol } from '../../config/instrumentSpecs';
import { dialog } from '../common/dialog';
import TradeSetupSection from './quick/TradeSetupSection';
import TradePriceRiskSection from './quick/TradePriceRiskSection';
import CalculatedTradeSummary from './quick/CalculatedTradeSummary';
import TradeQuickContextSection from './quick/TradeQuickContextSection';

const compactPayload = (data) => Object.fromEntries(
  Object.entries(data).map(([key, value]) => [key, value === '' ? null : value]),
);

const QuickTradeForm = ({
  initialData,
  accounts,
  strategies,
  userSettings = null,
  brokerProfiles = [],
  calculatorContext = null,
  isEditMode,
  tradeId,
}) => {
  const [isSaving, setIsSaving] = useState(false);
  const [screenshotFiles, setScreenshotFiles] = useState([]);
  const [preTradeError, setPreTradeError] = useState(null);
  const [ruleBlocks, setRuleBlocks] = useState([]);
  const [lastSubmitAction, setLastSubmitAction] = useState('SAVE');
  const navigate = useNavigate();

  const { register, handleSubmit, watch, control, setValue } = useForm({ defaultValues: initialData });
  const status = watch('status');

  const uploadScreenshots = async (targetTradeId) => {
    for (const screenshot of screenshotFiles) {
      const formData = new FormData();
      formData.append('image', screenshot.file);
      formData.append('screenshotType', screenshot.screenshotType);
      formData.append('note', screenshot.note || '');
      await api.post(`/trades/${targetTradeId}/screenshots`, formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
    }
  };

  const getActiveBrokerContext = (pairValue) => {
    const profileId = calculatorContext?.brokerProfileId;
    if (!profileId || !Array.isArray(brokerProfiles)) return {};
    const profile = brokerProfiles.find((p) => p.id === profileId);
    if (!profile) return {};
    const key = normalizeSymbol(pairValue || '');
    const customSpec = profile.instrumentOverrides?.[key] || profile.instrumentOverrides?.[String(pairValue || '').toUpperCase()] || null;
    return {
      customSpec,
      spreadPips: profile.defaultSpreadPips || 0,
      slippagePips: profile.defaultSlippagePips || 0,
      commissionPerLot: profile.commissionPerLot || 0,
      commissionType: profile.commissionType || 'ROUND_TRIP',
    };
  };

  const onSubmit = async (data, actionType = 'SAVE') => {
    const parsedRR = parseRiskRewardInput(data.riskRewardRatio);
    if (!parsedRR.valid) {
      toast.error(parsedRR.error);
      return;
    }

    setLastSubmitAction(actionType);
    setPreTradeError(null);
    setRuleBlocks([]);
    setIsSaving(true);

    try {
      const payload = compactPayload(data);
      payload.riskRewardRatio = parsedRR.value;
      payload.isManualRiskReward = Boolean(data.isManualRiskReward && parsedRR.value !== null);
      delete payload.initialStopLoss;
      delete payload.breakEvenActivated;
      let newOrUpdateTradeId = tradeId;

      // 1. Pre-trade rule evaluation check (FAIL-CLOSED on service/network failure!)
      if (!isEditMode) {
        let evaluation = null;
        try {
          const brokerCtx = getActiveBrokerContext(payload.pair);
          const evalRes = await api.post('/trades/pre-trade-check', {
            ...payload,
            ...brokerCtx,
          });
          evaluation = evalRes.data;
        } catch (err) {
          const msg = err.response?.data?.message || 'Unable to verify pre-trade risk rules right now. Trade was not saved.';
          setPreTradeError(msg);
          toast.error('Pre-trade risk check unavailable — retry before saving.', { duration: 5000 });
          setIsSaving(false);
          return;
        }

        if (!evaluation || evaluation.allowed === false) {
          const blocks = evaluation?.hardBlocks?.length ? evaluation.hardBlocks : ['Trade blocked by account or prop-firm rules.'];
          setRuleBlocks(blocks);
          toast.error(`Trade Blocked: ${blocks[0]}`, { duration: 6000 });
          setIsSaving(false);
          return;
        }

        if (evaluation.warnings?.length > 0) {
          const proceed = await dialog.confirm({
            title: 'Rule check warnings',
            message: `The following rule warnings were detected:\n\n• ${evaluation.warnings.join('\n• ')}\n\nDo you want to overrule these warnings and save anyway?`,
            confirmText: 'Overrule & save',
            cancelText: 'Review trade',
            variant: 'warning',
          });
          if (!proceed) {
            setIsSaving(false);
            return;
          }
        }
      }

      if (isEditMode) {
        await api.put(`/trades/${tradeId}`, payload);
      } else {
        const response = await api.post('/trades', payload);
        newOrUpdateTradeId = response.data.id;
      }

      if (screenshotFiles.length > 0) {
        await uploadScreenshots(newOrUpdateTradeId);
      }

      toast.success(isEditMode ? 'Trade updated — nice work.' : 'Trade logged. Keep building the record.');

      if (actionType === 'REVIEW') {
        navigate(`/trades/${newOrUpdateTradeId}/review`);
      } else {
        navigate(`/trades/${newOrUpdateTradeId}`);
      }
    } catch (error) {
      const serverCode = error.response?.data?.code;
      const serverBlocks = error.response?.data?.hardBlocks;
      if (serverCode === 'PROP_FIRM_RULE_VIOLATION' && Array.isArray(serverBlocks) && serverBlocks.length > 0) {
        setRuleBlocks(serverBlocks);
      }
      toast.error(error.response?.data?.message || 'Something went wrong saving your trade. Let\'s try again.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="bg-surface p-6 sm:p-8 rounded-2xl shadow-sm border border-border">
      <form className="space-y-8">
        {preTradeError && (
          <div role="alert" className="p-4 rounded-xl border border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2">
              <AlertTriangle size={16} className="shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">Pre-trade risk check unavailable</p>
                <p className="mt-0.5">{preTradeError}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleSubmit((data) => onSubmit(data, lastSubmitAction))}
              disabled={isSaving}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 text-slate-950 font-bold hover:bg-amber-400 shrink-0 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw size={13} />
              Retry Rule Check
            </button>
          </div>
        )}

        {ruleBlocks.length > 0 && (
          <div role="alert" className="p-4 rounded-xl border border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300 text-xs space-y-1">
            <p className="font-bold">Trade blocked by risk rules</p>
            <ul className="list-disc pl-5 space-y-0.5">
              {ruleBlocks.map((b, idx) => (
                <li key={idx}>{b}</li>
              ))}
            </ul>
          </div>
        )}

        <TradeSetupSection register={register} control={control} accounts={accounts} status={status} />
        <TradePriceRiskSection
          register={register}
          status={status}
          setValue={setValue}
          watch={watch}
          accounts={accounts}
          userSettings={userSettings}
          brokerProfiles={brokerProfiles}
          calculatorContext={calculatorContext}
        />
        <CalculatedTradeSummary watch={watch} status={status} />
        <TradeQuickContextSection register={register} watch={watch} strategies={strategies} screenshotFiles={screenshotFiles} setScreenshotFiles={setScreenshotFiles} />

        <div className="pt-6 flex flex-col sm:flex-row items-center justify-end gap-3 border-t border-border">
          <button type="button" onClick={() => navigate(-1)} className="w-full sm:w-auto px-5 py-2.5 border border-border bg-surface-muted hover:bg-surface-muted/80 rounded-xl text-xs font-bold text-foreground transition shadow-sm">
            Go Back
          </button>
          <button
            type="button"
            onClick={handleSubmit((data) => onSubmit(data, 'SAVE'))}
            disabled={isSaving}
            className="w-full sm:w-auto px-5 py-2.5 bg-slate-900 hover:bg-slate-800 text-white dark:bg-slate-800 dark:hover:bg-slate-700 rounded-xl text-xs font-bold shadow-sm transition disabled:opacity-70"
          >
            {isSaving ? 'Saving...' : (isEditMode ? 'Save Changes' : 'Save Trade')}
          </button>
          <button
            type="button"
            onClick={handleSubmit((data) => onSubmit(data, 'REVIEW'))}
            disabled={isSaving}
            className="w-full sm:w-auto px-6 py-2.5 bg-emerald-500 hover:bg-emerald-400 text-slate-950 rounded-xl text-xs font-black shadow-sm transition disabled:opacity-70"
          >
            Save &amp; Begin Review
          </button>
        </div>
      </form>
    </div>
  );
};

export default QuickTradeForm;
