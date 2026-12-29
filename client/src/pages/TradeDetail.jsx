import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams, Link } from 'react-router-dom';
import { 
  ArrowLeft, Edit3, Image as ImageIcon, Trash2, Brain, Maximize2, Share2,
  GraduationCap, AlertTriangle, CheckCircle2, MessageSquare, Send, Check, X, RotateCcw
} from 'lucide-react';
import toast from 'react-hot-toast';
import api, { resolveImageUrl } from '../utils/api';
import { useAuth } from '../context/useAuth';
import DeleteTradeDialog from '../components/trades/DeleteTradeDialog';
import ImageModal from '../components/common/ImageModal';
import { dialog } from '../components/common/dialog';
import ShareTradeModal from '../components/share/ShareTradeModal';
import ShareTradeToCohortModal from '../components/share/ShareTradeToCohortModal';
import TradeOutcomeBadge from '../components/trades/TradeOutcomeBadge';
import { formatRiskReward, getTradingSessionLabel, parseRiskRewardInput } from '../utils/tradeCalculations';
import { ShieldCheck } from 'lucide-react';

const TradeDetail = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const [trade, setTrade] = useState(null);
  const [loading, setLoading] = useState(true);
  const [deletingTrade, setDeletingTrade] = useState(false);
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);
  const [showShareModal, setShowShareModal] = useState(false);
  const [showCohortShareModal, setShowCohortShareModal] = useState(false);
  const [isGeneratingAi, setIsGeneratingAi] = useState(false);
  const [analyzingScreenshotId, setAnalyzingScreenshotId] = useState(null);
  const [applyingSetupId, setApplyingSetupId] = useState(null);
  const [visionInsights, setVisionInsights] = useState({});
  const [aiInsight, setAiInsight] = useState(null);
  const [activeModalImage, setActiveModalImage] = useState(null);
  const { user } = useAuth();
  const [replyTextMap, setReplyTextMap] = useState({});
  const [submittingReplyId, setSubmittingReplyId] = useState(null);
  const [isEditingRR, setIsEditingRR] = useState(false);
  const [rrInput, setRrInput] = useState('');
  const [rrError, setRrError] = useState('');
  const [savingRR, setSavingRR] = useState(false);

  const startEditRR = () => {
    setRrInput(
      trade?.riskRewardRatio !== null && trade?.riskRewardRatio !== undefined
        ? String(trade.riskRewardRatio)
        : ''
    );
    setRrError('');
    setIsEditingRR(true);
  };

  const cancelEditRR = () => {
    setIsEditingRR(false);
    setRrError('');
  };

  const saveRR = async () => {
    const parsed = parseRiskRewardInput(rrInput);
    if (!parsed.valid) {
      setRrError(parsed.error);
      return;
    }
    setSavingRR(true);
    setRrError('');
    try {
      const { data } = await api.put(`/trades/${id}`, {
        riskRewardRatio: parsed.value,
        isManualRiskReward: parsed.value !== null,
      });
      setTrade((prev) => ({
        ...prev,
        riskRewardRatio: data.riskRewardRatio,
        isManualRiskReward: data.isManualRiskReward,
      }));
      setIsEditingRR(false);
      toast.success('Risk/Reward updated.');
    } catch (err) {
      const msg = err.response?.data?.message || 'Failed to update Risk/Reward.';
      setRrError(msg);
      toast.error(msg);
    } finally {
      setSavingRR(false);
    }
  };

  const resetAutoRR = async () => {
    setSavingRR(true);
    setRrError('');
    try {
      const { data } = await api.put(`/trades/${id}`, {
        riskRewardRatio: null,
        isManualRiskReward: false,
      });
      setTrade((prev) => ({
        ...prev,
        riskRewardRatio: data.riskRewardRatio,
        isManualRiskReward: data.isManualRiskReward,
      }));
      setIsEditingRR(false);
      toast.success('Risk/Reward reset to auto.');
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to reset Risk/Reward.');
    } finally {
      setSavingRR(false);
    }
  };

  const handleSendFeedbackReply = async (feedbackId) => {
    const text = (replyTextMap[feedbackId] || '').trim();
    if (!text) return;
    setSubmittingReplyId(feedbackId);
    try {
      const { data } = await api.post(`/mentors/trades/${id}/feedback/${feedbackId}/reply`, { reply: text });
      toast.success('Reply sent to your mentor!');
      setReplyTextMap(prev => ({ ...prev, [feedbackId]: '' }));
      setTrade(prev => ({
        ...prev,
        mentorFeedbacks: (prev.mentorFeedbacks || []).map(fb => fb.id === feedbackId ? { ...fb, studentReply: data.studentReply, studentRepliedAt: data.studentRepliedAt } : fb)
      }));
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to send reply.');
    } finally {
      setSubmittingReplyId(null);
    }
  };

  const fetchTrade = useCallback(async () => {
    try {
      const { data } = await api.get(`/trades/${id}`);
      setTrade(data);
      if (data.aiReviews && data.aiReviews.length > 0) {
        const review = data.aiReviews[0];
        const output = review.structuredOutput || {};
        const strengthsList = Array.isArray(output.strengths) ? output.strengths : (review.strengths ? review.strengths.split(',').filter(Boolean) : []);
        const weaknessesList = Array.isArray(output.weaknesses) ? output.weaknesses : (Array.isArray(output.mistakes) ? output.mistakes : (review.mistakes ? review.mistakes.split(',').filter(Boolean) : []));
        const advice = output.actionableAdvice || output.recommendedAction || output.summary || review.recommendation || '';

        if (strengthsList.length > 0 || weaknessesList.length > 0 || advice) {
          setAiInsight({
            strengths: strengthsList,
            weaknesses: weaknessesList,
            actionableAdvice: advice,
            ruleFeedback: output.ruleFeedback || [],
            psychologyFeedback: output.psychologyFeedback || [],
            disciplineScore: output.disciplineScore ?? review.disciplineScore,
            disclaimer: output.educationalDisclaimer || output.disclaimer || null
          });
        } else {
          setAiInsight(null);
        }
      } else {
        setAiInsight(null);
      }
    } catch (error) {
      toast.error(error.response?.data?.message || 'Couldn\'t load this trade. Let\'s try again.');
    }

    try {
      const visionRes = await api.get(`/ai/vision-insights/trade/${id}`);
      const insightsMap = {};
      visionRes.data.forEach(req => {
         if (req.inputSnapshot?.screenshotId && !insightsMap[req.inputSnapshot.screenshotId]) {
             insightsMap[req.inputSnapshot.screenshotId] = req;
         }
      });
      setVisionInsights(insightsMap);
    } catch (error) {
      console.error(error);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    fetchTrade();
  }, [fetchTrade]);

  const requestAiReview = async () => {
    setIsGeneratingAi(true);
    toast.loading('Analyzing trade execution data...', { id: 'aiToast' });
    try {
      await api.post(`/ai/trade-insight/${id}`);
      toast.loading('Analysis queued. Please wait...', { id: 'aiToast' });
      // The poll effect will catch it and refresh automatically
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to queue AI insight.', { id: 'aiToast' });
      setIsGeneratingAi(false);
    }
  };

  // Poll for completion if a review is processing
  useEffect(() => {
    let intervalId;
    const activeReview = trade?.aiReviews?.[0];
    const isTradeAiProcessing = activeReview && (activeReview.reviewStatus === 'PROCESSING' || activeReview.reviewStatus === 'QUEUED');
    const isVisionProcessing = Object.values(visionInsights).some(v => v.status === 'QUEUED' || v.status === 'PROCESSING');

    if (isTradeAiProcessing || isVisionProcessing) {
      if (isTradeAiProcessing) setIsGeneratingAi(true);
      
      intervalId = setInterval(async () => {
        try {
           await fetchTrade();
           
           // Toast conditions manually inside effect scope could be complex, relying on fetchTrade state updating
        } catch (e) {
          console.error(e);
        }
      }, 3000);
    } else {
      setIsGeneratingAi(false);
      setAnalyzingScreenshotId(null);
    }

    return () => {
      if (intervalId) clearInterval(intervalId);
    };
  }, [trade?.aiReviews, visionInsights, fetchTrade]);

  const deleteTrade = async () => {
    if (!trade || deletingTrade) return;

    setDeletingTrade(true);
    try {
      await api.delete(`/trades/${id}`);
      toast.success('Trade removed from your journal.');
      navigate('/trades');
    } catch (error) {
      toast.error(error.response?.data?.message || 'Couldn\'t remove that trade right now.');
    } finally {
      setDeletingTrade(false);
    }
  };

  const analyzeScreenshotImage = async (screenshotId) => {
    setAnalyzingScreenshotId(screenshotId);
    toast.loading('Queueing chart for AI analysis...', { id: 'visionAiToast' });
    try {
      await api.post(`/ai/vision-analysis`, { screenshotId });
      toast.success('Vision AI Analysis queued!', { id: 'visionAiToast' });
      fetchTrade(); // Refresh to show processing status
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to process chart vision.', { id: 'visionAiToast' });
      setAnalyzingScreenshotId(null);
    }
  };

  const applyVisionSetupToTrade = async (screenshotId, output) => {
    if (!output || applyingSetupId) return;
    const updates = {};
    const summary = [];
    if (output.detectedTimeframe && !trade.entryTimeframe) {
      updates.entryTimeframe = output.detectedTimeframe;
      summary.push(`Entry Timeframe -> ${output.detectedTimeframe}`);
    }
    if (output.marketStructure && !trade.htfBias) {
      updates.htfBias = output.marketStructure;
      summary.push(`HTF Bias -> ${output.marketStructure}`);
    }
    const noteParts = [];
    if (output.setupType) noteParts.push(`Setup: ${output.setupType}`);
    if (output.supportResistanceLevels?.length) noteParts.push(`S/R Levels: ${output.supportResistanceLevels.join(', ')}`);
    if (output.keyZones?.length) noteParts.push(`Key Zones: ${output.keyZones.join(', ')}`);
    if (output.confluences?.length) noteParts.push(`Confluences: ${output.confluences.join(', ')}`);
    if (noteParts.length > 0) {
      const visionBlock = `[Vision Setup Notes] ${noteParts.join(' | ')}`;
      const existingReason = trade.entryReason || '';
      if (!existingReason.includes('[Vision Setup Notes]')) {
        updates.entryReason = existingReason ? `${existingReason}\n\n${visionBlock}` : visionBlock;
        summary.push('Entry Thesis -> append Vision S/R & setup notes');
      }
    }
    if (Object.keys(updates).length === 0) {
      toast('All detected setup fields are already filled on this trade.');
      return;
    }
    const ok = await dialog.confirm({
      title: 'Apply extracted setup to trade?',
      message: `This will fill only missing fields (never overwriting existing entries):\n${summary.join('\n')}`,
      confirmText: 'Apply Details',
      cancelText: 'Cancel',
    });
    if (!ok) return;
    setApplyingSetupId(screenshotId);
    try {
      await api.put(`/trades/${id}`, updates);
      toast.success('Extracted setup details applied to trade.');
      await fetchTrade();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not apply extracted setup details.');
    } finally {
      setApplyingSetupId(null);
    }
  };

  if (loading) return <div className="text-center py-12 text-muted">Loading your trade...</div>;
  if (!trade) return <div className="text-center py-12 text-red-400">We couldn't find that trade.</div>;

  const screenshots = trade.screenshots || [];
  const emotionLogs = trade.emotionLogs || [];
  const ruleViolations = trade.ruleViolations || [];
  const riskGuardViolations = trade.riskGuardViolations || [];
  const normalizedRgTitles = new Set(riskGuardViolations.map((rg) => String(rg?.title || '').trim().toLowerCase()).filter(Boolean));
  const uniqueManualViolations = ruleViolations.filter((v) => !normalizedRgTitles.has(String(v?.tradeRule?.name || '').trim().toLowerCase()));
  const totalFlaggedViolations = riskGuardViolations.length + uniqueManualViolations.length;

  return (
    <div className="max-w-6xl mx-auto space-y-6 font-sans">
      <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
        <div className="flex items-center space-x-4 min-w-0">
          <Link to="/trades" aria-label="Back to trades" className="min-h-[44px] min-w-[44px] flex items-center justify-center p-2 bg-surface-muted text-muted rounded-lg hover:bg-surface-muted hover:text-gray-900 dark:hover:text-foreground transition-colors shrink-0">
            <ArrowLeft size={20} />
          </Link>
          <div className="min-w-0">
            <h2 className="text-xl sm:text-2xl font-bold text-foreground flex flex-wrap items-center gap-2 sm:gap-3">
              {trade.pair}
              <span className={`text-xs sm:text-sm px-3 py-1 rounded-full shrink-0 ${trade.direction === 'BUY' ? 'bg-green-500/20 text-green-700 dark:text-green-400' : 'bg-red-500/20 text-red-700 dark:text-red-400'}`}>
                {trade.direction}
              </span>
            </h2>
            <p className="text-sm text-muted">{new Date(trade.entryTime || trade.createdAt).toLocaleString()}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 sm:gap-3">
          <button
            onClick={requestAiReview}
            disabled={isGeneratingAi}
            className="inline-flex min-h-[44px] sm:min-h-[40px] whitespace-nowrap items-center justify-center gap-2 rounded-lg border border-purple-500/50 bg-purple-500/10 px-4 py-2 text-sm font-bold text-purple-700 dark:text-purple-400 hover:bg-purple-500/20 disabled:opacity-50"
          >
            <Brain size={18} />
            {isGeneratingAi ? 'Analyzing...' : aiInsight ? 'Re-analyze' : 'AI Mentor'}
          </button>
          <Link to={`/trades/${id}/review`} className="inline-flex min-h-[44px] sm:min-h-[40px] whitespace-nowrap items-center justify-center gap-2 rounded-lg border border-green-500/50 bg-green-500/10 px-4 py-2 text-sm font-bold text-emerald-700 dark:text-green-400 hover:bg-green-500/20">
            Deep Review
          </Link>
          <button
            type="button"
            onClick={() => setShowShareModal(true)}
            className="inline-flex min-h-[44px] sm:min-h-[40px] whitespace-nowrap items-center justify-center gap-2 rounded-lg border border-indigo-500/50 bg-indigo-500/10 px-4 py-2 text-sm font-bold text-indigo-700 dark:text-indigo-300 hover:bg-indigo-500/20"
          >
            <Share2 size={18} />
            Share Trade
          </button>
          {(user?.role === 'MENTOR' || user?.subscriptionPlan === 'MENTOR' || user?.role === 'ADMIN' || user?.role === 'SUPER_ADMIN') && (
            <button
              type="button"
              onClick={() => setShowCohortShareModal(true)}
              className="inline-flex min-h-[44px] sm:min-h-[40px] whitespace-nowrap items-center justify-center gap-2 rounded-lg border border-emerald-500/50 bg-emerald-500/10 px-4 py-2 text-sm font-bold text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/20 shadow-xs"
              title="Broadcast this trade breakdown to your academy cohorts"
            >
              <GraduationCap size={18} />
              Share to Academy
            </button>
          )}
          <Link to={`/trades/${id}/edit`} className="inline-flex min-h-[44px] sm:min-h-[40px] whitespace-nowrap items-center justify-center gap-2 rounded-lg bg-green-500 px-4 py-2 text-sm font-bold text-gray-900 hover:bg-green-400">
            <Edit3 size={18} />
            Quick Edit
          </Link>
          <button
            type="button"
            onClick={() => setShowDeleteDialog(true)}
            disabled={deletingTrade}
            className="inline-flex min-h-[44px] sm:min-h-[40px] whitespace-nowrap items-center justify-center gap-2 rounded-lg border border-red-500/50 bg-red-500/10 px-4 py-2 text-sm font-bold text-red-700 dark:text-red-300 hover:bg-red-500/20 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <Trash2 size={18} />
            {deletingTrade ? 'Removing...' : 'Remove'}
          </button>
        </div>
      </div>

      <DeleteTradeDialog
        trade={trade}
        isOpen={showDeleteDialog}
        isDeleting={deletingTrade}
        onCancel={() => setShowDeleteDialog(false)}
        onConfirm={deleteTrade}
      />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-6">
          {/* Academy Mentor Feedback Section */}
          {trade.mentorFeedbacks && trade.mentorFeedbacks.length > 0 && (
            <div className="space-y-4">
              {trade.mentorFeedbacks.map((fb) => (
                <div 
                  key={fb.id} 
                  className={`p-6 rounded-xl border shadow-lg ${
                    fb.isViolationWarning 
                      ? 'bg-rose-500/10 border-rose-500/30' 
                      : 'bg-emerald-500/10 border-emerald-500/30'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/40 pb-3 mb-4">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-full bg-surface border border-border flex items-center justify-center font-bold text-foreground">
                        {fb.mentor?.avatarUrl ? (
                          <img src={resolveImageUrl(fb.mentor.avatarUrl)} alt={fb.mentor.name} className="w-full h-full rounded-full object-cover" />
                        ) : (
                          <GraduationCap className="text-emerald-500" size={20} />
                        )}
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-foreground">{fb.mentor?.name || 'Academy Mentor'}</span>
                          <span className="text-xs bg-emerald-500/20 text-emerald-400 font-medium px-2 py-0.5 rounded-full">
                            Verified Mentor
                          </span>
                        </div>
                        <span className="text-xs text-muted">
                          {new Date(fb.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      {fb.grade && (
                        <span className="px-3 py-1 bg-surface border border-border rounded-lg text-sm font-bold text-foreground">
                          Grade: <span className="text-emerald-400">{fb.grade}</span>
                        </span>
                      )}
                      {fb.status === 'RESOLVED' && (
                        <span className="px-2.5 py-1 bg-blue-500/20 text-blue-400 text-xs font-semibold rounded-md flex items-center gap-1">
                          <CheckCircle2 size={13} /> Resolved
                        </span>
                      )}
                    </div>
                  </div>

                  {fb.isViolationWarning && (
                    <div className="mb-4 p-3.5 bg-rose-500/15 dark:bg-rose-500/20 border border-rose-500/40 rounded-lg flex items-start gap-2.5 text-rose-700 dark:text-rose-300">
                      <AlertTriangle className="shrink-0 mt-0.5" size={18} />
                      <div className="text-xs leading-relaxed">
                        <strong className="font-semibold block text-sm text-rose-800 dark:text-rose-200">Academy Risk Guard Breach</strong>
                        {fb.violationDetails?.message || 'Trade executed in breach of Academy risk policies.'}
                      </div>
                    </div>
                  )}

                  <div className="text-sm text-foreground/90 leading-relaxed whitespace-pre-wrap mb-4">
                    {fb.feedback}
                  </div>

                  {fb.recommendation && (
                    <div className="p-3 bg-surface/50 border border-border/50 rounded-lg text-xs text-muted mb-4">
                      <span className="font-semibold text-foreground block mb-0.5">Mentor Recommendation:</span>
                      {fb.recommendation}
                    </div>
                  )}

                  {/* Student Reply Display */}
                  {fb.studentReply ? (
                    <div className="mt-4 pt-3 border-t border-border/40 bg-surface/30 p-3.5 rounded-lg">
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <span className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                          <MessageSquare size={13} className="text-blue-400" /> Student Reflection / Reply:
                        </span>
                        {fb.studentRepliedAt && (
                          <span className="text-[11px] text-muted">
                            {new Date(fb.studentRepliedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                          </span>
                        )}
                      </div>
                      <p className="text-sm text-foreground/90 italic">"{fb.studentReply}"</p>
                    </div>
                  ) : (
                    user && user.id === trade.tradingAccount?.userId && (
                      <div className="mt-4 pt-3 border-t border-border/40">
                        <div className="flex gap-2">
                          <input
                            type="text"
                            placeholder="Acknowledge feedback or reply to your mentor..."
                            value={replyTextMap[fb.id] || ''}
                            onChange={(e) => setReplyTextMap(prev => ({ ...prev, [fb.id]: e.target.value }))}
                            onKeyDown={(e) => { if (e.key === 'Enter') handleSendFeedbackReply(fb.id); }}
                            className="flex-1 bg-surface border border-border rounded-lg px-3 py-1.5 text-xs text-foreground placeholder:text-muted focus:outline-none focus:border-primary"
                          />
                          <button
                            onClick={() => handleSendFeedbackReply(fb.id)}
                            disabled={submittingReplyId === fb.id || !(replyTextMap[fb.id] || '').trim()}
                            className="px-3 py-1.5 bg-primary hover:bg-primary/90 disabled:opacity-50 text-white rounded-lg text-xs font-semibold flex items-center gap-1 transition"
                          >
                            <Send size={12} /> {submittingReplyId === fb.id ? 'Sending...' : 'Reply'}
                          </button>
                        </div>
                      </div>
                    )
                  )}
                </div>
              ))}
            </div>
          )}

          {aiInsight && (
            <div className="bg-purple-500/10 p-6 rounded-xl border border-purple-500/30 shadow-lg">
              <h3 className="text-lg font-bold text-purple-400 border-b border-purple-500/30 pb-2 mb-4 flex items-center gap-2">
                <Brain size={20} /> AI Mentor Breakdown
              </h3>
              <div className="grid md:grid-cols-2 gap-6">
                <div>
                  <h4 className="font-semibold text-muted mb-2">Strengths</h4>
                  <ul className="list-disc list-inside text-sm text-muted space-y-1">
                    {aiInsight.strengths?.map((str, idx) => <li key={idx}>{str}</li>)}
                  </ul>
                </div>
                <div>
                  <h4 className="font-semibold text-muted mb-2">Weaknesses</h4>
                  <ul className="list-disc list-inside text-sm text-muted space-y-1">
                    {aiInsight.weaknesses?.map((wk, idx) => <li key={idx}>{wk}</li>) || aiInsight.mistakes?.map((wk, idx) => <li key={idx}>{wk}</li>) || <li>None recorded</li>}
                  </ul>
                </div>
              </div>
              
              {(aiInsight.ruleFeedback?.length > 0 || aiInsight.psychologyFeedback?.length > 0) && (
                <div className="grid md:grid-cols-2 gap-6 mt-4 pt-4 border-t border-purple-500/30">
                  {aiInsight.ruleFeedback?.length > 0 && (
                    <div>
                      <h4 className="font-semibold text-muted mb-2">Discipline & Rules</h4>
                      <ul className="list-disc list-inside text-sm text-muted space-y-1">
                        {aiInsight.ruleFeedback.map((fb, idx) => <li key={idx}>{fb}</li>)}
                      </ul>
                    </div>
                  )}
                  {aiInsight.psychologyFeedback?.length > 0 && (
                    <div>
                      <h4 className="font-semibold text-muted mb-2">Psychology</h4>
                      <ul className="list-disc list-inside text-sm text-muted space-y-1">
                        {aiInsight.psychologyFeedback.map((fb, idx) => <li key={idx}>{fb}</li>)}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              <div className="mt-4 pt-4 border-t border-purple-500/30">
                <h4 className="font-semibold text-purple-700 dark:text-purple-300 mb-2 flex justify-between">
                  <span>Actionable Advice</span>
                  {aiInsight.disciplineScore !== undefined && (
                    <span className="text-sm font-normal">Discipline Score: {aiInsight.disciplineScore}/100</span>
                  )}
                </h4>
                <p className="text-sm text-purple-800/85 dark:text-purple-200/80 italic">"{aiInsight.actionableAdvice || aiInsight.recommendedAction}"</p>
                {aiInsight.disclaimer && (
                  <p className="text-xs text-muted mt-2 opacity-70">Disclaimer: {aiInsight.disclaimer}</p>
                )}
              </div>
            </div>
          )}

          <div className="bg-surface-muted p-6 rounded-xl border border-border shadow-lg">
            <h3 className="text-lg font-bold text-emerald-600 dark:text-green-400 border-b border-border pb-2 mb-4">Trade Context</h3>
            <div className="grid grid-cols-2 md:grid-cols-3 gap-4 text-sm">
              <div><span className="block text-muted">Setup</span><span className="font-medium text-foreground">{trade.setup?.name || 'N/A'}</span></div>
              <div><span className="block text-muted">Strategy</span><span className="font-medium text-foreground">{trade.strategy?.name || 'N/A'}</span></div>
              <div className="min-w-0"><span className="block text-muted">Session</span><span className="font-medium text-foreground truncate block" title={getTradingSessionLabel(trade.session)}>{getTradingSessionLabel(trade.session)}</span></div>
              <div><span className="block text-muted">Timeframe</span><span className="font-medium text-foreground">{trade.entryTimeframe || 'N/A'}</span></div>
              <div><span className="block text-muted">Followed Plan</span><span className="font-medium text-foreground">{trade.followedPlan === null ? 'N/A' : trade.followedPlan ? 'Yes' : 'No'}</span></div>
              <div><span className="block text-muted">A+ Setup</span><span className="font-medium text-foreground">{trade.isAPlusSetup === null ? 'N/A' : trade.isAPlusSetup ? 'Yes' : 'No'}</span></div>
            </div>
            <div className="mt-4 grid gap-4 md:grid-cols-2">
              <div>
                <span className="block text-muted mb-1">Thoughts Before</span>
                <p className="text-muted leading-relaxed bg-surface p-3 rounded-lg min-h-24">{trade.notesBefore || 'No thoughts recorded yet.'}</p>
              </div>
              <div>
                <span className="block text-muted mb-1">Reflections After</span>
                <p className="text-muted leading-relaxed bg-surface p-3 rounded-lg min-h-24">{trade.notesAfter || 'No reflections recorded yet.'}</p>
              </div>
            </div>
          </div>

          <div className="bg-surface-muted p-6 rounded-xl border border-border shadow-lg">
            <h3 className="text-lg font-bold text-emerald-600 dark:text-green-400 border-b border-border pb-2 mb-4">Chart Screenshots</h3>
            {screenshots.length === 0 ? (
              <div className="text-center py-8">
                <ImageIcon size={48} className="mx-auto text-muted/60 mb-3" />
                <p className="text-muted">No charts attached yet. Add them in the review.</p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {screenshots.map((screenshot) => {
                  const visionData = visionInsights[screenshot.id];
                  const isProcessing = visionData?.status === 'QUEUED' || visionData?.status === 'PROCESSING' || analyzingScreenshotId === screenshot.id;
                  
                  return (
                    <div key={screenshot.id} className="rounded-lg border border-border bg-surface p-3">
                      <div
                        className="group relative cursor-pointer overflow-hidden rounded-lg border border-border/60"
                        onClick={() => setActiveModalImage(screenshot)}
                        title="Click to view full screen chart"
                      >
                        <img
                          src={resolveImageUrl(screenshot.imageUrl)}
                          alt={screenshot.note || screenshot.screenshotType}
                          className="w-full object-cover transition-transform duration-200 group-hover:scale-105"
                        />
                        <div className="absolute inset-0 flex items-center justify-center bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity">
                          <span className="inline-flex items-center gap-1.5 rounded-lg bg-surface/90 px-3 py-1.5 text-xs font-semibold text-foreground shadow-lg">
                            <Maximize2 size={14} /> View Full Chart
                          </span>
                        </div>
                      </div>
                      <div className="mt-3">
                        <div className="flex items-center justify-between pb-2 border-b border-border mb-2">
                           <p className="text-xs font-semibold text-muted">{screenshot.screenshotType}</p>
                           <button 
                             onClick={() => analyzeScreenshotImage(screenshot.id)}
                             disabled={isProcessing}
                             className="text-xs flex items-center gap-1 text-purple-600 dark:text-purple-400 hover:text-purple-700 dark:hover:text-purple-300 disabled:opacity-50"
                           >
                              <Brain size={12} /> {isProcessing ? 'Analyzing...' : 'Analyze with AI'}
                           </button>
                        </div>
                        {screenshot.note && <p className="text-xs text-muted whitespace-pre-wrap mb-2">User Note: {screenshot.note}</p>}
                        
                        {visionData && (
                           <div className="mt-2 p-3 bg-purple-500/10 rounded-md border border-purple-500/20 text-xs">
                             <div className="flex justify-between items-center mb-1">
                               <p className="font-bold text-purple-700 dark:text-purple-400">AI Observation</p>
                               {visionData.status === 'FAILED' && <span className="text-red-600 dark:text-red-400">Failed</span>}
                               {visionData.status === 'COMPLETED' && <span className="text-emerald-600 dark:text-green-400 text-[10px]">Confidence: {visionData.structuredOutput?.confidenceLevel}</span>}
                             </div>
                             {visionData.status === 'COMPLETED' && visionData.structuredOutput && (
                               <div className="space-y-2 mt-2">
                                  {(visionData.structuredOutput.detectedPair || visionData.structuredOutput.detectedTimeframe || visionData.structuredOutput.detectedDirection || visionData.structuredOutput.setupType || visionData.structuredOutput.marketStructure) && (
                                    <div className="flex flex-wrap gap-1.5">
                                      {visionData.structuredOutput.detectedPair && <span className="px-2 py-0.5 rounded bg-surface border border-border text-[10px] font-semibold text-foreground">{visionData.structuredOutput.detectedPair}</span>}
                                      {visionData.structuredOutput.detectedTimeframe && <span className="px-2 py-0.5 rounded bg-surface border border-border text-[10px] font-semibold text-foreground">{visionData.structuredOutput.detectedTimeframe}</span>}
                                      {visionData.structuredOutput.detectedDirection && <span className="px-2 py-0.5 rounded bg-surface border border-border text-[10px] font-semibold text-foreground">{visionData.structuredOutput.detectedDirection}</span>}
                                      {visionData.structuredOutput.setupType && <span className="px-2 py-0.5 rounded bg-purple-500/20 text-purple-700 dark:text-purple-300 text-[10px] font-semibold">{visionData.structuredOutput.setupType}</span>}
                                      {visionData.structuredOutput.marketStructure && <span className="px-2 py-0.5 rounded bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 text-[10px] font-semibold">{visionData.structuredOutput.marketStructure}</span>}
                                    </div>
                                  )}
                                  {visionData.structuredOutput.observations?.length > 0 && (
                                    <ul className="list-disc list-inside text-purple-900/85 dark:text-purple-200/90 leading-relaxed space-y-1">
                                      {visionData.structuredOutput.observations.map((obs, i) => {
                                        let text = obs;
                                        if (typeof obs === 'string' && (obs.startsWith('{') || obs.startsWith('['))) {
                                          try {
                                            const parsed = JSON.parse(obs);
                                            text = typeof parsed === 'object' ? Object.values(parsed).filter(Boolean).join(' ') : parsed;
                                          } catch (_) {}
                                        }
                                        return <li key={i}>{text}</li>;
                                      })}
                                    </ul>
                                  )}
                                  {visionData.structuredOutput.supportResistanceLevels?.length > 0 && (
                                    <p className="text-purple-800 dark:text-purple-200"><span className="font-semibold">S/R Levels:</span> {visionData.structuredOutput.supportResistanceLevels.join(', ')}</p>
                                  )}
                                  {visionData.structuredOutput.keyZones?.length > 0 && (
                                    <p className="text-purple-800 dark:text-purple-200"><span className="font-semibold">Key Zones:</span> {visionData.structuredOutput.keyZones.join(', ')}</p>
                                  )}
                                  {visionData.structuredOutput.patterns?.length > 0 && (
                                    <p className="text-purple-700 dark:text-purple-300"><span className="font-semibold">Patterns:</span> {visionData.structuredOutput.patterns.join(', ')}</p>
                                  )}
                                  {visionData.structuredOutput.confluences?.length > 0 && (
                                    <p className="text-purple-700 dark:text-purple-300"><span className="font-semibold">Confluences:</span> {visionData.structuredOutput.confluences.join(', ')}</p>
                                  )}
                                  {(visionData.structuredOutput.detectedTimeframe || visionData.structuredOutput.marketStructure || visionData.structuredOutput.setupType || visionData.structuredOutput.supportResistanceLevels?.length > 0 || visionData.structuredOutput.keyZones?.length > 0) && (
                                    <button type="button" onClick={() => applyVisionSetupToTrade(screenshot.id, visionData.structuredOutput)} disabled={applyingSetupId === screenshot.id} className="mt-1 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-purple-600 hover:bg-purple-500 text-white text-[11px] font-semibold transition disabled:opacity-50">
                                      <Check size={11} /> {applyingSetupId === screenshot.id ? 'Applying...' : 'Apply Setup Details to Trade'}
                                    </button>
                                  )}
                                  <p className="text-muted opacity-75 mt-2 italic border-l-2 border-purple-500/30 pl-2">
                                    {visionData.structuredOutput.educationalDisclaimer} {visionData.structuredOutput.uncertaintyNotice}
                                  </p>
                               </div>
                             )}
                           </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="bg-surface-muted p-6 rounded-xl border border-border shadow-lg">
            <h3 className="text-lg font-bold text-green-400 border-b border-border pb-2 mb-4">How You Felt</h3>
            {emotionLogs.length === 0 ? (
              <p className="text-sm text-muted">No emotions logged yet. Reflect on how you felt during the review.</p>
            ) : (
              <div className="space-y-3">
                {emotionLogs.map((log) => (
                  <div key={log.id} className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-3 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <p className="font-medium text-foreground">{log.emotion} <span className="text-sm text-muted">at {log.stage}</span></p>
                      <p className="text-sm text-muted">Intensity {log.intensity}/10{log.note ? ` - ${log.note}` : ''}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="space-y-6">
          <div className="bg-surface-muted p-6 rounded-xl border border-border shadow-lg">
            <h3 className="text-lg font-bold text-green-400 border-b border-border pb-2 mb-4">Outcome & Execution</h3>
            <div className="space-y-3">
              <div className="flex justify-between"><span className="text-muted">Status</span><span className="font-medium text-foreground">{trade.status}</span></div>
              <div className="flex justify-between items-center"><span className="text-muted">Result</span><TradeOutcomeBadge trade={trade} /></div>
              {trade.breakEvenActivated && (
                <div className="space-y-1.5 bg-amber-500/10 border border-amber-500/20 rounded-lg p-2.5 text-xs text-amber-700 dark:text-amber-400">
                  <div className="flex justify-between items-center gap-2">
                  <span className="flex items-center gap-1 font-semibold"><ShieldCheck size={14} /> Protected at Break-Even</span>
                  <span className="font-mono text-muted-foreground">{trade.breakEvenPrice ? `@ ${trade.breakEvenPrice}` : (trade.breakEvenEvidenceSource || 'User Confirmed')}</span>
                  </div>
                  {(trade.riskRewardRatio === null || trade.riskRewardRatio === undefined) && !isEditingRR && (
                    <div className="flex items-center justify-between gap-2 pt-1 border-t border-amber-500/20 text-[11px]">
                      <span className="text-amber-800 dark:text-amber-300/90">SL moved to break-even — R:R is unset.</span>
                      <button
                        type="button"
                        onClick={startEditRR}
                        className="font-bold text-indigo-600 dark:text-indigo-400 hover:underline shrink-0"
                      >
                        Set R:R
                      </button>
                    </div>
                  )}
                </div>
              )}
              {(trade.grossProfit !== null && trade.grossProfit !== undefined || trade.commission !== null && trade.commission !== undefined) && (
                <div className="pt-2 border-t border-border/60 text-xs space-y-1">
                  {trade.grossProfit !== null && trade.grossProfit !== undefined && <div className="flex justify-between"><span className="text-muted">Gross P/L:</span><span className="font-mono text-foreground">${trade.grossProfit}</span></div>}
                  {trade.commission !== null && trade.commission !== undefined && <div className="flex justify-between"><span className="text-muted">Commission:</span><span className="font-mono text-rose-400">${trade.commission}</span></div>}
                  {trade.swap !== null && trade.swap !== undefined && <div className="flex justify-between"><span className="text-muted">Swap:</span><span className="font-mono text-muted-foreground">${trade.swap}</span></div>}
                </div>
              )}
              <div className="flex justify-between"><span className="text-muted">P/L</span><span className={`font-bold ${trade.profitLossAmount > 0 ? 'text-green-400' : trade.profitLossAmount < 0 ? 'text-red-400' : 'text-muted'}`}>{trade.profitLossAmount > 0 ? '+$' : '$'}{trade.profitLossAmount || 0}</span></div>
              <div className="space-y-1.5">
                <div className="flex justify-between items-center gap-2">
                  <span className="text-muted">Risk/Reward</span>
                  {!isEditingRR ? (
                    <div className="flex items-center gap-2">
                      {trade.isManualRiskReward && (
                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border border-indigo-500/20">
                          Manual
                        </span>
                      )}
                      <span className="font-medium text-foreground">{formatRiskReward(trade.riskRewardRatio)}</span>
                      <button
                        type="button"
                        onClick={startEditRR}
                        title="Edit Risk/Reward Ratio"
                        aria-label="Edit Risk/Reward Ratio"
                        className="p-1 rounded-md text-muted hover:text-foreground hover:bg-surface border border-transparent hover:border-border transition-colors"
                      >
                        <Edit3 size={13} />
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-1.5">
                      <div className={`flex items-center bg-surface border rounded-lg px-2 py-1 text-xs font-semibold w-28 ${
                        rrError ? 'border-rose-500' : 'border-border focus-within:border-emerald-500'
                      }`}>
                        <span className="text-muted mr-1 select-none">1 :</span>
                        <input
                          type="text"
                          inputMode="decimal"
                          value={rrInput}
                          onChange={(e) => {
                            setRrInput(e.target.value);
                            if (rrError) setRrError('');
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              saveRR();
                            } else if (e.key === 'Escape') {
                              e.preventDefault();
                              cancelEditRR();
                            }
                          }}
                          placeholder="2.5"
                          disabled={savingRR}
                          autoFocus
                          aria-label="Risk Reward Ratio Value"
                          className="w-full min-w-0 bg-transparent text-foreground focus:outline-none"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={saveRR}
                        disabled={savingRR}
                        title="Save R:R"
                        aria-label="Save R:R"
                        className="p-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 transition disabled:opacity-50"
                      >
                        <Check size={13} />
                      </button>
                      {trade.isManualRiskReward && (
                        <button
                          type="button"
                          onClick={resetAutoRR}
                          disabled={savingRR}
                          title="Reset to Auto"
                          aria-label="Reset to Auto"
                          className="p-1.5 rounded-lg bg-surface border border-border text-indigo-600 dark:text-indigo-400 hover:bg-surface-muted transition disabled:opacity-50"
                        >
                          <RotateCcw size={13} />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={cancelEditRR}
                        disabled={savingRR}
                        title="Cancel"
                        aria-label="Cancel R:R edit"
                        className="p-1.5 rounded-lg bg-surface border border-border text-muted hover:text-foreground transition disabled:opacity-50"
                      >
                        <X size={13} />
                      </button>
                    </div>
                  )}
                </div>
                {isEditingRR && rrError && (
                  <p className="text-[11px] font-semibold text-rose-600 dark:text-rose-400 text-right">{rrError}</p>
                )}
              </div>
              <div className="flex justify-between"><span className="text-muted">Risk Amount</span><span className="font-medium text-foreground">{trade.riskAmount || 'N/A'}</span></div>
              
              {/* SL / TP & Modification Details */}
              <div className="pt-3 border-t border-border/80 space-y-2">
                <div className="flex justify-between text-xs">
                  <span className="text-muted">Entry Price:</span>
                  <span className="font-bold font-mono text-foreground">{trade.entryPrice ?? 'N/A'}</span>
                </div>
                <div className="flex justify-between text-xs">
                  <span className="text-muted">Stop Loss:</span>
                  <span className="font-bold font-mono text-rose-400 flex items-center gap-1">
                    {trade.stopLoss ?? 'N/A'}
                    {trade.initialStopLoss && trade.initialStopLoss !== trade.stopLoss && (
                      <span className="text-[10px] text-muted line-through font-normal">({trade.initialStopLoss})</span>
                    )}
                  </span>
                </div>
                <div className="flex justify-between text-xs">
                  <span className="text-muted">Take Profit:</span>
                  <span className="font-bold font-mono text-emerald-400 flex items-center gap-1">
                    {trade.takeProfit ?? 'N/A'}
                    {trade.initialTakeProfit && trade.initialTakeProfit !== trade.takeProfit && (
                      <span className="text-[10px] text-muted line-through font-normal">({trade.initialTakeProfit})</span>
                    )}
                  </span>
                </div>
              </div>

              {/* SL/TP Modification Log */}
              {Array.isArray(trade.slTpHistory) && trade.slTpHistory.length > 0 && (
                <div className="mt-3 pt-3 border-t border-border/80 space-y-2">
                  <p className="text-xs font-bold text-foreground">Modification Log</p>
                  <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
                    {trade.slTpHistory.map((item, idx) => (
                      <div key={idx} className="rounded-lg bg-surface p-2 text-[11px] space-y-0.5 border border-border/50">
                        <div className="flex justify-between font-semibold text-emerald-400">
                          <span>{item.note || 'Modified'}</span>
                          <span className="text-[10px] text-muted">{new Date(item.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                        </div>
                        {item.newStopLoss !== undefined && item.previousStopLoss !== undefined && (
                          <p className="text-muted">SL: {item.previousStopLoss} &rarr; <span className="text-foreground font-mono font-bold">{item.newStopLoss}</span></p>
                        )}
                        {item.newTakeProfit !== undefined && item.previousTakeProfit !== undefined && (
                          <p className="text-muted">TP: {item.previousTakeProfit} &rarr; <span className="text-foreground font-mono font-bold">{item.newTakeProfit}</span></p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="bg-surface-muted p-6 rounded-xl border border-border shadow-lg">
            <h3 className="text-lg font-bold text-green-400 border-b border-border pb-2 mb-4 flex items-center justify-between">
              <span>Rules Broken</span>
              {totalFlaggedViolations > 0 && (
                <span className="text-xs px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-400 font-bold border border-rose-500/30">
                  {totalFlaggedViolations} Flagged
                </span>
              )}
            </h3>
            {ruleViolations.length === 0 && (!trade.riskGuardViolations || trade.riskGuardViolations.length === 0) ? (
              <p className="text-sm text-muted">No rules broken — well done.</p>
            ) : (
              <div className="space-y-3">
                {trade.riskGuardViolations && trade.riskGuardViolations.map((v, idx) => (
                  <div key={`rg-${idx}`} className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-bold text-rose-600 dark:text-rose-400 text-sm flex items-center gap-1.5">
                        <AlertTriangle size={14} className="text-rose-600 dark:text-rose-400" />
                        {v.title}
                      </p>
                      <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-rose-500/15 dark:bg-rose-500/20 text-rose-700 dark:text-rose-300">
                        Limit: {v.ruleLimit} vs Actual: {v.actualValue}
                      </span>
                    </div>
                    <p className="text-xs text-foreground">{v.message}</p>
                    {v.evidence && <p className="text-[11px] text-muted italic">Evidence: {v.evidence}</p>}
                  </div>
                ))}
                {uniqueManualViolations.map((violation) => (
                  <div key={violation.id} className="rounded-lg border border-border bg-surface p-3">
                    <p className="font-medium text-foreground">{violation.tradeRule?.name || 'Rule'}</p>
                    <p className="text-xs text-muted">{violation.severity}{violation.note ? ` - ${violation.note}` : ''}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      <ImageModal
        isOpen={!!activeModalImage}
        onClose={() => setActiveModalImage(null)}
        imageUrl={activeModalImage?.imageUrl}
        title={activeModalImage?.screenshotType}
        note={activeModalImage?.note}
      />

      <ShareTradeToCohortModal
        isOpen={showCohortShareModal}
        onClose={() => setShowCohortShareModal(false)}
        trade={trade}
      />
      <ShareTradeModal
        isOpen={showShareModal}
        onClose={() => setShowShareModal(false)}
        trade={trade}
      />
    </div>
  );
};

export default TradeDetail;
