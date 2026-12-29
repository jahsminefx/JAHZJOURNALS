import React, { useState, useEffect, useRef } from 'react';
import { Wand2, Plus, Replace, X, RefreshCw, MessageSquarePlus } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../../utils/api';

const MAX_POLL_ATTEMPTS = 30;
const MAX_CONSECUTIVE_ERRORS = 3;

const AiDraftHelper = ({
  getValues,
  setValue,
  fieldName,
  draftType,
  trade = null,
  ruleViolations = [],
  emotionLogs = [],
}) => {
  const [isProcessing, setIsProcessing] = useState(false);
  const [draftResult, setDraftResult] = useState(null);
  const [requestId, setRequestId] = useState(null);
  const [showRawInput, setShowRawInput] = useState(false);
  const [rawReflection, setRawReflection] = useState('');
  const pollCountRef = useRef(0);
  const errorCountRef = useRef(0);

  const buildTradePayload = () => {
    const formValues = getValues ? getValues() : {};
    return {
      ...formValues,
      id: trade?.id || formValues.id,
      pair: trade?.pair || formValues.pair,
      direction: trade?.direction || formValues.direction,
      setupType: trade?.setup?.name || trade?.setupType || formValues.setupType,
      result: trade?.result || formValues.result,
      profitLossAmount: trade?.profitLossAmount ?? formValues.profitLossAmount,
      riskRewardRatio: trade?.riskRewardRatio ?? formValues.riskRewardRatio,
      ruleViolations: Array.isArray(ruleViolations) ? ruleViolations : [],
      emotionLogs: Array.isArray(emotionLogs) ? emotionLogs : [],
      ...(rawReflection.trim() ? { rawReflection: rawReflection.trim() } : {}),
    };
  };

  const generateDraft = async () => {
    if (isProcessing) return;
    setIsProcessing(true);
    setDraftResult(null);
    pollCountRef.current = 0;
    errorCountRef.current = 0;
    try {
      const tradeData = buildTradePayload();
      const { data } = await api.post('/ai/journal-draft', { draftType, tradeData });
      setRequestId(data.requestId);
      toast.success('AI is structuring your draft...', { id: 'aiDraftToast' });
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to start AI generation.');
      setIsProcessing(false);
    }
  };

  const cancelPolling = () => {
    setIsProcessing(false);
    setRequestId(null);
    pollCountRef.current = 0;
    errorCountRef.current = 0;
    toast('AI draft cancelled.', { id: 'aiDraftToast' });
  };

  useEffect(() => {
    let intervalId;
    if (requestId && isProcessing) {
      intervalId = setInterval(async () => {
        pollCountRef.current += 1;
        if (pollCountRef.current > MAX_POLL_ATTEMPTS) {
          clearInterval(intervalId);
          setIsProcessing(false);
          setRequestId(null);
          toast.error('AI draft timed out. Please try again.', { id: 'aiDraftToast' });
          return;
        }

        try {
          const { data } = await api.get(`/ai/journal-draft/${requestId}`);
          errorCountRef.current = 0;
          if (data.status === 'COMPLETED') {
            setDraftResult(data.structuredOutput);
            setIsProcessing(false);
            setRequestId(null);
            setRawReflection('');
            setShowRawInput(false);
            toast.success('Draft generated!', { id: 'aiDraftToast' });
            clearInterval(intervalId);
          } else if (data.status === 'FAILED') {
            setIsProcessing(false);
            setRequestId(null);
            toast.error(data.errorMessage || 'Failed to generate draft.', { id: 'aiDraftToast' });
            clearInterval(intervalId);
          }
        } catch (err) {
          console.error(err);
          errorCountRef.current += 1;
          if (errorCountRef.current >= MAX_CONSECUTIVE_ERRORS) {
            clearInterval(intervalId);
            setIsProcessing(false);
            setRequestId(null);
            toast.error('Lost connection while checking draft status. Please retry.', { id: 'aiDraftToast' });
          }
        }
      }, 3000);
    }
    return () => {
      if (intervalId) clearInterval(intervalId);
    };
  }, [requestId, isProcessing]);

  if (isProcessing) {
    return (
      <div className="flex items-center justify-between gap-2 text-xs text-purple-500 dark:text-purple-400 mt-2">
        <span className="inline-flex items-center gap-2">
          <RefreshCw size={12} className="animate-spin" /> Analyzing trade context...
        </span>
        <button
          type="button"
          onClick={cancelPolling}
          className="text-[11px] text-muted hover:text-foreground underline"
        >
          Cancel
        </button>
      </div>
    );
  }

  if (draftResult) {
    return (
      <div className="mt-3 p-4 bg-purple-500/10 border border-purple-500/20 rounded-lg text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
          <p className="font-semibold text-purple-600 dark:text-purple-400">AI Draft Suggestion</p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => {
                const current = getValues(fieldName) || '';
                setValue(fieldName, current ? `${current}\n\n${draftResult.draft}` : draftResult.draft);
                setDraftResult(null);
              }}
              className="flex items-center gap-1 px-2 py-1 bg-surface border border-green-500/30 text-green-600 dark:text-green-400 rounded hover:bg-green-500/10 transition text-xs"
            >
              <Plus size={12} /> Append
            </button>
            <button
              type="button"
              onClick={() => {
                setValue(fieldName, draftResult.draft);
                setDraftResult(null);
              }}
              className="flex items-center gap-1 px-2 py-1 bg-surface border border-yellow-500/30 text-yellow-600 dark:text-yellow-500 rounded hover:bg-yellow-500/10 transition text-xs"
            >
              <Replace size={12} /> Replace
            </button>
            <button
              type="button"
              onClick={() => setDraftResult(null)}
              className="flex items-center gap-1 px-2 py-1 bg-surface border border-red-500/30 text-red-600 dark:text-red-400 rounded hover:bg-red-500/10 transition text-xs"
            >
              <X size={12} /> Discard
            </button>
          </div>
        </div>
        <p className="text-foreground leading-relaxed whitespace-pre-wrap">{draftResult.draft}</p>

        {draftResult.fieldsUsed?.length > 0 && (
          <p className="mt-2 text-[11px] text-muted">
            Based on: {draftResult.fieldsUsed.join(', ')}
          </p>
        )}
        {draftResult.missingInformation?.length > 0 && (
          <p className="mt-2 text-xs text-muted italic border-l-2 border-purple-500/30 pl-2">
            Missing to improve reflection: {draftResult.missingInformation.join(', ')}
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="mt-2 space-y-2">
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={generateDraft}
          className="flex items-center gap-1.5 text-xs text-purple-600 dark:text-purple-400 hover:text-purple-500 dark:hover:text-purple-300 transition font-medium"
        >
          <Wand2 size={12} /> AI Smart Draft
        </button>
        <button
          type="button"
          onClick={() => setShowRawInput((v) => !v)}
          className="flex items-center gap-1 text-[11px] text-muted hover:text-foreground transition"
        >
          <MessageSquarePlus size={12} /> {showRawInput ? 'Hide quick note' : 'Turn rough note into draft'}
        </button>
      </div>
      {showRawInput && (
        <div className="p-2.5 bg-surface border border-border rounded-lg space-y-2">
          <textarea
            rows={2}
            value={rawReflection}
            onChange={(e) => setRawReflection(e.target.value)}
            placeholder="Write casually (e.g. entered early on FOMO, closed at +1.2R when momentum stalled)..."
            className="w-full bg-background border border-border rounded-md py-1.5 px-2.5 text-xs text-foreground focus:outline-none focus:border-purple-500 resize-none"
          />
          <button
            type="button"
            onClick={generateDraft}
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-purple-600 hover:bg-purple-500 text-white text-xs font-semibold transition"
          >
            <Wand2 size={11} /> Structure with AI
          </button>
        </div>
      )}
    </div>
  );
};

export default AiDraftHelper;
