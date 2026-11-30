import React, { useState, useEffect, useRef } from 'react';
import { BookOpen, Target, Shield, Zap, Sparkles, Loader2, CheckCircle2, AlertCircle, FileText } from 'lucide-react';
import api from '../../utils/api';
import toast from 'react-hot-toast';

const AiTradingPlanPage = () => {
  const [loading, setLoading] = useState(false);
  const [initialLoading, setInitialLoading] = useState(true);
  const [planResult, setPlanResult] = useState(null);
  const [errorMsg, setErrorMsg] = useState(null);
  const [form, setForm] = useState({
    strategy: '',
    pairs: '',
    risk: '',
    goals: ''
  });
  const pollIntervalRef = useRef(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    const loadLatestPlan = async () => {
      try {
        const { data } = await api.get('/ai/usage');
        if (!mountedRef.current) return;
        const latest = (data?.requests || []).find(
          (r) => r.featureType === 'TRADING_PLAN' && r.status === 'COMPLETED' && r.structuredOutput
        );
        if (latest?.structuredOutput) {
          setPlanResult(latest.structuredOutput);
        }
      } catch {
        // Non-blocking hydration
      } finally {
        if (mountedRef.current) setInitialLoading(false);
      }
    };
    loadLatestPlan();

    return () => {
      mountedRef.current = false;
      if (pollIntervalRef.current) {
        clearInterval(pollIntervalRef.current);
        pollIntervalRef.current = null;
      }
    };
  }, []);

  const pollRequestStatus = (requestId) => {
    let attempts = 0;
    const maxAttempts = 30; // 60 seconds max

    return new Promise((resolve, reject) => {
      if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
      pollIntervalRef.current = setInterval(async () => {
        if (!mountedRef.current) {
          clearInterval(pollIntervalRef.current);
          pollIntervalRef.current = null;
          return;
        }
        attempts += 1;
        try {
          const { data } = await api.get(`/ai/requests/${requestId}`);
          if (!mountedRef.current) {
            clearInterval(pollIntervalRef.current);
            pollIntervalRef.current = null;
            return;
          }
          if (data.status === 'COMPLETED') {
            clearInterval(pollIntervalRef.current);
            pollIntervalRef.current = null;
            resolve(data.structuredOutput || data);
          } else if (data.status === 'FAILED' || data.status === 'CANCELLED') {
            clearInterval(pollIntervalRef.current);
            pollIntervalRef.current = null;
            reject(new Error(data.errorMessage || 'Trading plan generation failed.'));
          } else if (attempts >= maxAttempts) {
            clearInterval(pollIntervalRef.current);
            pollIntervalRef.current = null;
            reject(new Error('Trading plan generation timed out. Check AI History or try again.'));
          }
        } catch (err) {
          clearInterval(pollIntervalRef.current);
          pollIntervalRef.current = null;
          reject(err);
        }
      }, 2000);
    });
  };

  const handleGenerate = async (e) => {
    e.preventDefault();
    if (!form.strategy.trim() || !form.risk.trim()) {
      return toast.error('Strategy and Risk parameters are required.');
    }

    setLoading(true);
    setErrorMsg(null);
    try {
      const { data } = await api.post('/ai/trading-plan', form);
      let finalResult = null;
      if (data?.structuredOutput) {
        finalResult = data.structuredOutput;
      } else if (data?.requestId) {
        toast.loading('Structuring your personalized trading plan...', { id: 'aiPlanToast' });
        finalResult = await pollRequestStatus(data.requestId);
      } else {
        finalResult = data;
      }

      if (!mountedRef.current) return;
      setPlanResult(finalResult);
      toast.success('Trading plan generated and saved!', { id: 'aiPlanToast' });
    } catch (error) {
      if (!mountedRef.current) return;
      const msg = error.response?.data?.message || error.message || 'Failed to generate trading plan.';
      setErrorMsg(msg);
      toast.error(msg, { id: 'aiPlanToast' });
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  };

  return (
    <div className="min-h-screen pb-16 bg-background">
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-8">
        
        <div className="mb-8">
          <div className="flex items-center gap-3 mb-2">
            <div className="p-2 bg-amber-500/20 text-amber-500 rounded-lg">
              <BookOpen size={24} />
            </div>
            <h1 className="text-2xl font-bold text-foreground">Trading Plan Generator</h1>
          </div>
          <p className="text-muted text-sm">
            Work with JAHZ AI to structure an objective, rule-based trading plan that aligns with your specific style and risk appetite.
          </p>
        </div>

        <div className="bg-surface border border-border rounded-xl shadow-sm p-6 sm:p-8">
           <form onSubmit={handleGenerate} className="space-y-6">
             
             <div>
               <label className="flex items-center gap-2 text-sm font-semibold text-foreground mb-2">
                 <Target size={16} className="text-amber-500" /> Trading Strategy / Style
               </label>
               <textarea 
                 required
                 value={form.strategy}
                 onChange={e => setForm({...form, strategy: e.target.value})}
                 placeholder="e.g. ICT Silver Bullet, Support & Resistance, Supply & Demand..."
                 className="w-full bg-surface-muted border border-border rounded-lg p-3 text-sm focus:border-amber-500 focus:ring-1 focus:ring-amber-500 outline-none"
                 rows={3}
               />
             </div>

             <div>
               <label className="flex items-center gap-2 text-sm font-semibold text-foreground mb-2">
                 <Zap size={16} className="text-amber-500" /> Pairs / Instruments Traded
               </label>
               <input 
                 type="text"
                 value={form.pairs}
                 onChange={e => setForm({...form, pairs: e.target.value})}
                 placeholder="e.g. EURUSD, GBPJPY, XAUUSD, NAS100..."
                 className="w-full bg-surface-muted border border-border rounded-lg p-3 text-sm focus:border-amber-500 focus:ring-1 focus:ring-amber-500 outline-none"
               />
             </div>

             <div>
               <label className="flex items-center gap-2 text-sm font-semibold text-foreground mb-2">
                 <Shield size={16} className="text-amber-500" /> Risk Management Rules
               </label>
               <textarea 
                 required
                 value={form.risk}
                 onChange={e => setForm({...form, risk: e.target.value})}
                 placeholder="Describe max daily loss, max position size, scaling mechanisms..."
                 className="w-full bg-surface-muted border border-border rounded-lg p-3 text-sm focus:border-amber-500 focus:ring-1 focus:ring-amber-500 outline-none"
                 rows={3}
               />
             </div>

             <div>
               <label className="flex items-center gap-2 text-sm font-semibold text-foreground mb-2">
                 <Sparkles size={16} className="text-amber-500" /> Personal Goals / Weaknesses
               </label>
               <textarea 
                 value={form.goals}
                 onChange={e => setForm({...form, goals: e.target.value})}
                 placeholder="e.g. I want to stop overtrading. I struggle with holding too long..."
                 className="w-full bg-surface-muted border border-border rounded-lg p-3 text-sm focus:border-amber-500 focus:ring-1 focus:ring-amber-500 outline-none"
                 rows={3}
               />
             </div>

             <div className="pt-4 flex justify-end">
               <button 
                 type="submit" 
                 disabled={loading}
                 className="flex items-center gap-2 px-6 py-3 bg-amber-500 hover:bg-amber-600 text-white rounded-lg shadow-lg shadow-amber-900/20 font-bold transition-all disabled:opacity-50"
               >
                 {loading ? <Loader2 size={18} className="animate-spin" /> : <Sparkles size={18} />}
                 Generate Ultimate Plan
               </button>
             </div>

           </form>
        </div>

        {errorMsg && (
          <div className="mt-6 p-4 bg-rose-500/10 border border-rose-500/30 rounded-xl text-rose-400 text-xs font-semibold flex items-center gap-2.5">
            <AlertCircle size={18} className="shrink-0 text-rose-400" />
            <span>{errorMsg}</span>
          </div>
        )}

        {initialLoading && !planResult && !loading && (
          <div className="mt-6 bg-surface border border-border rounded-xl p-6 flex items-center justify-center gap-2 text-xs text-muted">
            <Loader2 size={16} className="animate-spin text-amber-500" />
            <span>Checking for saved trading plan...</span>
          </div>
        )}

        {planResult && (
          <div className="mt-8 bg-surface border border-amber-500/30 rounded-xl shadow-sm p-6 sm:p-8 space-y-5">
            <div className="flex items-center justify-between border-b border-border pb-4">
              <div className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-amber-500">
                <CheckCircle2 size={16} />
                <span>{planResult.title || 'Generated Trading Plan'}</span>
              </div>
              <span className="inline-flex items-center gap-1 text-[11px] text-muted">
                <FileText size={13} /> Saved in AI History
              </span>
            </div>

            {typeof planResult === 'string' ? (
              <div className="text-sm text-foreground whitespace-pre-wrap leading-relaxed">{planResult}</div>
            ) : (
              <div className="space-y-4">
                {(planResult.executiveSummary || planResult.summary) && (
                  <p className="text-sm text-foreground leading-relaxed whitespace-pre-wrap">
                    {planResult.executiveSummary || planResult.summary}
                  </p>
                )}
                {Array.isArray(planResult.coreRules) && planResult.coreRules.length > 0 && (
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-wider text-amber-500 mb-2">Core Execution Rules</h3>
                    <ul className="space-y-1.5 text-sm text-muted list-disc list-inside">
                      {planResult.coreRules.map((rule, idx) => (
                        <li key={idx}>{rule}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {Array.isArray(planResult.riskParameters) && planResult.riskParameters.length > 0 && (
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-500 mb-2">Risk Parameters</h3>
                    <ul className="space-y-1.5 text-sm text-muted list-disc list-inside">
                      {planResult.riskParameters.map((item, idx) => (
                        <li key={idx}>{item}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {Array.isArray(planResult.routineChecklist) && planResult.routineChecklist.length > 0 && (
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-wider text-sky-500 mb-2">Routine Checklist</h3>
                    <ul className="space-y-1.5 text-sm text-muted list-disc list-inside">
                      {planResult.routineChecklist.map((step, idx) => (
                        <li key={idx}>{step}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {!planResult.executiveSummary &&
                  !planResult.summary &&
                  !(planResult.coreRules?.length > 0) &&
                  !(planResult.riskParameters?.length > 0) &&
                  !(planResult.routineChecklist?.length > 0) &&
                  Object.keys(planResult).length > 0 && (
                    <pre className="p-4 rounded-xl bg-surface-muted border border-border text-xs text-foreground whitespace-pre-wrap overflow-x-auto leading-relaxed">
                      {JSON.stringify(planResult, null, 2)}
                    </pre>
                  )}
              </div>
            )}
          </div>
        )}

      </div>
    </div>
  );
};

export default AiTradingPlanPage;
