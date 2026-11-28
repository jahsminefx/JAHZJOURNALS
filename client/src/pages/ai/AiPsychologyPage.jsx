import React, { useState, useEffect } from 'react';
import { BrainCircuit, Activity, HeartPulse, AlertCircle, Loader2, RefreshCw } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../utils/api';

const AiPsychologyPage = () => {
  const [loading, setLoading] = useState(false);
  const [initialLoading, setInitialLoading] = useState(true);
  const [profile, setProfile] = useState(null);
  const [errorMessage, setErrorMessage] = useState(null);

  useEffect(() => {
    let active = true;
    const loadLatest = async () => {
      try {
        const { data } = await api.get('/ai/psychology/latest');
        if (active && data?.request?.structuredOutput) {
          setProfile(data.request.structuredOutput);
        }
      } catch (_) {
        // Silent initial load fallback
      } finally {
        if (active) setInitialLoading(false);
      }
    };
    loadLatest();
    return () => { active = false; };
  }, []);

  const pollRequestStatus = (requestId) => new Promise((resolve, reject) => {
    let attempts = 0;
    const interval = setInterval(async () => {
      attempts += 1;
      try {
        const { data } = await api.get(`/ai/requests/${requestId}`);
        if (data.status === 'COMPLETED') {
          clearInterval(interval);
          resolve(data.structuredOutput);
        } else if (data.status === 'FAILED' || data.status === 'CANCELLED') {
          clearInterval(interval);
          reject(new Error(data.errorMessage || 'Psychology analysis could not be completed.'));
        } else if (attempts >= 30) {
          clearInterval(interval);
          reject(new Error('Psychology analysis timed out. Please try again.'));
        }
      } catch (err) {
        clearInterval(interval);
        reject(err);
      }
    }, 2000);
  });

  const generateProfile = async () => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const { data } = await api.post('/ai/psychology');
      const output = await pollRequestStatus(data.requestId);
      setProfile(output);
      toast.success('Psychological profile generated from your journal data!');
    } catch (err) {
      const msg = err.response?.data?.message || err.message || 'Failed to generate psychological profile.';
      setErrorMessage(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  };

  if (initialLoading) {
    return (
      <div className="min-h-screen pb-16 bg-background flex justify-center py-20">
        <Loader2 size={36} className="animate-spin text-muted" />
      </div>
    );
  }

  return (
    <div className="min-h-screen pb-16 bg-background">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 py-8">
        
        <div className="mb-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
           <div>
             <div className="flex items-center gap-3 mb-2">
               <div className="p-2 bg-indigo-500/20 text-indigo-500 rounded-lg">
                 <BrainCircuit size={24} />
               </div>
               <h1 className="text-2xl font-bold text-foreground">Psychology & Discipline</h1>
             </div>
             <p className="text-muted text-sm max-w-2xl">
               Uncover behavioral patterns that affect your edge. JAHZ AI correlates your emotion logs, rule violations, and trade outcomes.
             </p>
           </div>
           
           <button 
             onClick={generateProfile}
             disabled={loading}
             className="flex items-center gap-2 px-5 py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg shadow-lg shadow-indigo-900/20 font-medium transition-all disabled:opacity-50"
           >
             {loading ? <Loader2 size={18} className="animate-spin" /> : (profile ? <RefreshCw size={18} /> : <Activity size={18} />)}
             {profile ? 'Refresh Behavior Analysis' : 'Analyze My Behavior'}
           </button>
        </div>

        {errorMessage && (
          <div className="mb-6 p-4 rounded-xl bg-rose-500/10 border border-rose-500/20 text-sm text-rose-500">
            {errorMessage}
          </div>
        )}

        {loading ? (
             <div className="bg-surface border border-border rounded-xl p-16 flex flex-col items-center justify-center min-h-[400px]">
               <Activity size={48} className="text-indigo-500 animate-pulse mb-6" />
               <h3 className="text-lg font-bold text-foreground">Mapping Emotional Triggers...</h3>
               <p className="text-muted text-sm text-center max-w-md mt-2">
                 Analyzing emotion logs, trade intervals, plan adherence, and rule violations to build your psychological profile.
               </p>
             </div>
        ) : !profile ? (
             <div className="bg-surface border border-border rounded-xl p-12 text-center shadow-sm">
               <HeartPulse size={48} className="text-muted mx-auto mb-6" />
               <h3 className="text-lg font-bold text-foreground mb-3">No Profile Generated Yet</h3>
               <p className="text-sm text-muted max-w-md mx-auto">
                 Click the button above to let JAHZ AI synthesize your closed trades, emotion logs, and rule violation history into actionable behavioral insights.
               </p>
             </div>
        ) : (
             <div className="space-y-6">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                   <div className="bg-indigo-500/10 border border-indigo-500/20 rounded-xl p-5">
                      <h4 className="text-sm font-semibold text-indigo-500 mb-1">Tilt Vulnerability</h4>
                      <p className="text-2xl font-bold text-foreground">{profile.tiltVulnerability}</p>
                      <p className="text-xs text-muted mt-2">{profile.tiltExplanation}</p>
                   </div>
                   <div className="bg-surface border border-border rounded-xl p-5">
                      <h4 className="text-sm font-semibold text-muted mb-1">Dominant Emotion</h4>
                      <p className="text-2xl font-bold text-amber-500">{profile.dominantEmotion}</p>
                      <p className="text-xs text-muted mt-2">{profile.dominantEmotionImpact}</p>
                   </div>
                   <div className="bg-surface border border-border rounded-xl p-5">
                      <h4 className="text-sm font-semibold text-muted mb-1">Discipline Score</h4>
                      <p className="text-2xl font-bold text-emerald-500">{profile.disciplineScore} / 100</p>
                      <p className="text-xs text-muted mt-2">{profile.disciplineTrend}</p>
                   </div>
                </div>

                <div className="bg-surface border border-border rounded-xl p-6 shadow-sm">
                   <h3 className="font-bold text-foreground mb-4 flex items-center gap-2">
                     <AlertCircle size={18} className="text-rose-500" /> Behavioral Leaks ({profile.sampleSize} trades analyzed)
                   </h3>
                   <div className="space-y-4">
                      {(profile.behavioralLeaks || []).map((leak, idx) => (
                        <div key={idx} className="p-4 bg-surface-muted rounded-lg border border-border">
                           <h4 className="font-semibold text-foreground mb-1">{leak.title}</h4>
                           <p className="text-sm text-muted mb-2">{leak.observation}</p>
                           <p className="text-xs font-bold text-indigo-400">JAHZ Coach Action: {leak.coachAction}</p>
                        </div>
                      ))}
                   </div>
                   {profile.disclaimer && (
                     <p className="text-xs text-muted mt-4">{profile.disclaimer}</p>
                   )}
                </div>
             </div>
        )}
      </div>
    </div>
  );
};

export default AiPsychologyPage;
