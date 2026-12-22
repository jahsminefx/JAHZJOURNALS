import React, { useEffect, useState } from 'react';
import { BookOpen, Eye, Loader2, Send, ShieldCheck, X, AlertTriangle } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../utils/api';
import CommunityStructuredCard from './CommunityStructuredCard';
import {
  DISCUSSION_TYPES,
  NEW_MEMBER_REVIEW_EXPLANATION,
} from './communityConstants';

const EMPTY_MARKET = { instrument: '', timeframe: '', thesis: '', invalidation: '', reviewing: '' };
const EMPTY_REFLECTION = {
  instrument: '',
  setupContext: '',
  whatDidWell: '',
  whatToImprove: '',
  ruleFollowedOrBroken: '',
  lessonForNextTime: '',
};

const CommunityComposerModal = ({
  isOpen,
  channelName,
  editingPost = null,
  meState,
  onClose,
  onSubmit,
  submitting = false,
}) => {
  const [discussionType, setDiscussionType] = useState('QUESTION');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [marketFields, setMarketFields] = useState(EMPTY_MARKET);
  const [reflectionFields, setReflectionFields] = useState(EMPTY_REFLECTION);

  // Privacy-safe journal reflection picker
  const [pickerOpen, setPickerOpen] = useState(false);
  const [candidates, setCandidates] = useState([]);
  const [loadingCandidates, setLoadingCandidates] = useState(false);
  const [selectedTradeId, setSelectedTradeId] = useState('');
  const [previewCard, setPreviewCard] = useState(null);
  const [loadingPreview, setLoadingPreview] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    if (editingPost) {
      setDiscussionType(editingPost.discussionType || 'QUESTION');
      setTitle(editingPost.title || '');
      setBody(editingPost.body || '');
      if (editingPost.discussionType === 'MARKET_CONTEXT' && editingPost.structuredData) {
        setMarketFields({ ...EMPTY_MARKET, ...editingPost.structuredData });
      } else {
        setMarketFields(EMPTY_MARKET);
      }
      if (editingPost.discussionType === 'JOURNAL_REFLECTION' && editingPost.structuredData) {
        setReflectionFields({ ...EMPTY_REFLECTION, ...editingPost.structuredData });
      } else {
        setReflectionFields(EMPTY_REFLECTION);
      }
    } else {
      setDiscussionType('QUESTION');
      setTitle('');
      setBody('');
      setMarketFields(EMPTY_MARKET);
      setReflectionFields(EMPTY_REFLECTION);
    }
    setPickerOpen(false);
    setSelectedTradeId('');
    setPreviewCard(null);
  }, [isOpen, editingPost]);

  if (!isOpen) return null;

  const loadCandidates = async () => {
    setPickerOpen(true);
    setLoadingCandidates(true);
    try {
      const { data } = await api.get('/community/reflection-candidates');
      setCandidates(data.trades || []);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Unable to load journal trades.');
    } finally {
      setLoadingCandidates(false);
    }
  };

  const handlePreviewCard = async () => {
    if (!selectedTradeId) {
      toast.error('Select a trade from your journal first.');
      return;
    }
    setLoadingPreview(true);
    try {
      const { data } = await api.post('/community/reflection-preview', {
        tradeId: selectedTradeId,
        setupContext: reflectionFields.setupContext.trim(),
        whatDidWell: reflectionFields.whatDidWell.trim(),
        whatToImprove: reflectionFields.whatToImprove.trim(),
        ruleFollowedOrBroken: reflectionFields.ruleFollowedOrBroken.trim(),
        lessonForNextTime: reflectionFields.lessonForNextTime.trim(),
      });
      setPreviewCard(data.card);
      toast.success('Privacy-safe preview ready.');
    } catch (err) {
      toast.error(err.response?.data?.message || 'Unable to generate preview.');
    } finally {
      setLoadingPreview(false);
    }
  };

  const handleFormSubmit = (e) => {
    e.preventDefault();
    const payload = {
      discussionType,
      title: title.trim(),
      body: body.trim(),
    };

    if (discussionType === 'MARKET_CONTEXT') {
      const hasAll =
        marketFields.instrument.trim() &&
        marketFields.timeframe.trim() &&
        marketFields.thesis.trim() &&
        marketFields.invalidation.trim() &&
        marketFields.reviewing.trim();
      if (!hasAll) {
        toast.error('Please complete all Market Context template fields.');
        return;
      }
      payload.structuredData = {
        instrument: marketFields.instrument.trim(),
        timeframe: marketFields.timeframe.trim(),
        thesis: marketFields.thesis.trim(),
        invalidation: marketFields.invalidation.trim(),
        reviewing: marketFields.reviewing.trim(),
      };
    }

    if (discussionType === 'JOURNAL_REFLECTION') {
      const hasAll =
        reflectionFields.instrument.trim() &&
        reflectionFields.whatDidWell.trim() &&
        reflectionFields.whatToImprove.trim() &&
        reflectionFields.ruleFollowedOrBroken.trim() &&
        reflectionFields.lessonForNextTime.trim();
      if (!hasAll) {
        toast.error('Please complete the Journal Reflection template fields.');
        return;
      }
      payload.structuredData = {
        instrument: reflectionFields.instrument.trim(),
        setupContext: reflectionFields.setupContext.trim(),
        whatDidWell: reflectionFields.whatDidWell.trim(),
        whatToImprove: reflectionFields.whatToImprove.trim(),
        ruleFollowedOrBroken: reflectionFields.ruleFollowedOrBroken.trim(),
        lessonForNextTime: reflectionFields.lessonForNextTime.trim(),
      };
    }

    if (!editingPost && selectedTradeId && previewCard) {
      payload.reflectionInput = {
        tradeId: selectedTradeId,
        setupContext: reflectionFields.setupContext.trim(),
        whatDidWell: reflectionFields.whatDidWell.trim(),
        whatToImprove: reflectionFields.whatToImprove.trim(),
        ruleFollowedOrBroken: reflectionFields.ruleFollowedOrBroken.trim(),
        lessonForNextTime: reflectionFields.lessonForNextTime.trim(),
      };
    }

    onSubmit(payload);
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/65 backdrop-blur-sm p-3 sm:p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="comm-composer-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      <div className="w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-2xl border border-border bg-surface text-foreground shadow-2xl">
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-border bg-surface px-5 py-4">
          <div className="min-w-0">
            <h2 id="comm-composer-title" className="text-base font-black text-foreground truncate">
              {editingPost ? 'Edit Discussion' : `Start discussion in #${channelName || 'Channel'}`}
            </h2>
            <p className="text-xs text-muted mt-0.5">
              Choose a discussion type for clearer, higher-signal feedback.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close composer"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-muted hover:text-foreground hover:bg-surface-muted transition"
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleFormSubmit} className="p-5 space-y-4">
          {!editingPost && meState?.requiresReview && (
            <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200">
              <ShieldCheck size={16} className="shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                <strong>Beta quality review:</strong> {NEW_MEMBER_REVIEW_EXPLANATION} ({meState.approvedContributionsCount}/{meState.reviewThreshold} approved).
              </span>
            </div>
          )}

          {/* Required Discussion Type selector */}
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-muted mb-2">Discussion Type *</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {DISCUSSION_TYPES.map((dt) => {
                const active = discussionType === dt.value;
                return (
                  <button
                    key={dt.value}
                    type="button"
                    onClick={() => setDiscussionType(dt.value)}
                    className={`text-left rounded-xl border p-2.5 transition min-h-[54px] ${
                      active
                        ? 'border-emerald-500 bg-emerald-500/10 ring-1 ring-emerald-500/30'
                        : 'border-border bg-surface-muted/50 hover:bg-surface-muted'
                    }`}
                  >
                    <div className="text-xs font-bold text-foreground">{dt.label}</div>
                    <div className="text-[11px] text-muted mt-0.5 line-clamp-2">{dt.description}</div>
                  </button>
                );
              })}
            </div>
          </div>

          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Clear, concise discussion title"
            maxLength={140}
            required
            className="w-full min-h-[44px] rounded-xl border border-border bg-surface-muted px-3.5 py-2 text-sm font-semibold text-foreground placeholder:text-muted focus:border-emerald-500 focus:bg-surface focus:outline-none"
          />

          {/* Market Context Template */}
          {discussionType === 'MARKET_CONTEXT' && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3.5 space-y-2.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <input
                  type="text"
                  value={marketFields.instrument}
                  onChange={(e) => setMarketFields((p) => ({ ...p, instrument: e.target.value }))}
                  placeholder="Instrument or market (e.g. EURUSD)"
                  maxLength={30}
                  required
                  className="min-h-[40px] rounded-xl border border-border bg-surface px-3 text-xs text-foreground"
                />
                <input
                  type="text"
                  value={marketFields.timeframe}
                  onChange={(e) => setMarketFields((p) => ({ ...p, timeframe: e.target.value }))}
                  placeholder="Timeframe (e.g. H4 / M15)"
                  maxLength={24}
                  required
                  className="min-h-[40px] rounded-xl border border-border bg-surface px-3 text-xs text-foreground"
                />
              </div>
              <textarea
                rows={2}
                value={marketFields.thesis}
                onChange={(e) => setMarketFields((p) => ({ ...p, thesis: e.target.value }))}
                placeholder="My thesis or observation (no buy/sell signals)"
                maxLength={600}
                required
                className="w-full rounded-xl border border-border bg-surface p-2.5 text-xs text-foreground resize-y"
              />
              <textarea
                rows={2}
                value={marketFields.invalidation}
                onChange={(e) => setMarketFields((p) => ({ ...p, invalidation: e.target.value }))}
                placeholder="What would invalidate this idea?"
                maxLength={400}
                required
                className="w-full rounded-xl border border-border bg-surface p-2.5 text-xs text-foreground resize-y"
              />
              <input
                type="text"
                value={marketFields.reviewing}
                onChange={(e) => setMarketFields((p) => ({ ...p, reviewing: e.target.value }))}
                placeholder="What am I reviewing or learning?"
                maxLength={400}
                required
                className="w-full min-h-[40px] rounded-xl border border-border bg-surface px-3 text-xs text-foreground"
              />
              <p className="flex items-center gap-1.5 text-[11px] font-medium text-amber-800 dark:text-amber-200">
                <AlertTriangle size={12} className="shrink-0" aria-hidden="true" />
                Reminder: This is discussion, not a signal or financial advice.
              </p>
            </div>
          )}

          {/* Journal Reflection Template + Optional Privacy-Safe Card Picker */}
          {discussionType === 'JOURNAL_REFLECTION' && (
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
                  <BookOpen size={14} aria-hidden="true" />
                  Journal Reflection Template (no P&amp;L or balance required)
                </span>
                {!editingPost && (
                  <button
                    type="button"
                    onClick={loadCandidates}
                    className="min-h-[34px] rounded-lg border border-emerald-500/40 bg-surface px-2.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/10"
                  >
                    Share a reflection from Journal
                  </button>
                )}
              </div>

              {pickerOpen && !editingPost && (
                <div className="rounded-xl border border-border bg-surface p-3 space-y-2.5">
                  <div className="text-[11px] text-muted">
                    Only safe metadata (pair, timeframe, session, strategy, plan adherence) is used — never balances, lot sizes, P&amp;L, broker details, screenshots, or credentials.
                  </div>
                  {loadingCandidates ? (
                    <div className="text-xs text-muted flex items-center gap-1.5">
                      <Loader2 size={13} className="animate-spin" /> Loading your trades...
                    </div>
                  ) : candidates.length === 0 ? (
                    <div className="text-xs text-muted">No logged journal trades found yet. You can fill in the reflection manually below.</div>
                  ) : (
                    <div className="space-y-2">
                      <select
                        value={selectedTradeId}
                        onChange={(e) => {
                          const id = e.target.value;
                          setSelectedTradeId(id);
                          setPreviewCard(null);
                          const match = candidates.find((c) => c.id === id);
                          if (match) {
                            setReflectionFields((p) => ({
                              ...p,
                              instrument: `${match.pair}${match.timeframe ? ` · ${match.timeframe}` : ''}`,
                            }));
                          }
                        }}
                        className="w-full min-h-[40px] rounded-xl border border-border bg-surface-muted px-3 text-xs text-foreground"
                      >
                        <option value="">Choose a trade from your journal...</option>
                        {candidates.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.pair} · {c.direction} {c.timeframe ? `· ${c.timeframe}` : ''} · {c.outcomeLabel} {c.entryDate ? `(${c.entryDate})` : ''}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={!selectedTradeId || loadingPreview}
                        onClick={handlePreviewCard}
                        className="min-h-[36px] inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 px-3 text-xs font-bold text-white disabled:opacity-50"
                      >
                        {loadingPreview ? <Loader2 size={13} className="animate-spin" /> : <Eye size={13} />}
                        Preview safe reflection card
                      </button>
                    </div>
                  )}
                </div>
              )}

              <input
                type="text"
                value={reflectionFields.instrument}
                onChange={(e) => setReflectionFields((p) => ({ ...p, instrument: e.target.value }))}
                placeholder="Instrument and timeframe (e.g. XAUUSD · M15)"
                maxLength={50}
                required
                className="w-full min-h-[40px] rounded-xl border border-border bg-surface px-3 text-xs text-foreground"
              />
              <input
                type="text"
                value={reflectionFields.setupContext}
                onChange={(e) => setReflectionFields((p) => ({ ...p, setupContext: e.target.value }))}
                placeholder="Setup or context (optional)"
                maxLength={320}
                className="w-full min-h-[40px] rounded-xl border border-border bg-surface px-3 text-xs text-foreground"
              />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <textarea
                  rows={2}
                  value={reflectionFields.whatDidWell}
                  onChange={(e) => setReflectionFields((p) => ({ ...p, whatDidWell: e.target.value }))}
                  placeholder="What I did well"
                  maxLength={400}
                  required
                  className="rounded-xl border border-border bg-surface p-2.5 text-xs text-foreground resize-y"
                />
                <textarea
                  rows={2}
                  value={reflectionFields.whatToImprove}
                  onChange={(e) => setReflectionFields((p) => ({ ...p, whatToImprove: e.target.value }))}
                  placeholder="What I would improve"
                  maxLength={400}
                  required
                  className="rounded-xl border border-border bg-surface p-2.5 text-xs text-foreground resize-y"
                />
                <input
                  type="text"
                  value={reflectionFields.ruleFollowedOrBroken}
                  onChange={(e) => setReflectionFields((p) => ({ ...p, ruleFollowedOrBroken: e.target.value }))}
                  placeholder="Rule followed or broken"
                  maxLength={280}
                  required
                  className="min-h-[40px] rounded-xl border border-border bg-surface px-3 text-xs text-foreground"
                />
                <input
                  type="text"
                  value={reflectionFields.lessonForNextTime}
                  onChange={(e) => setReflectionFields((p) => ({ ...p, lessonForNextTime: e.target.value }))}
                  placeholder="Lesson for next time"
                  maxLength={400}
                  required
                  className="min-h-[40px] rounded-xl border border-border bg-surface px-3 text-xs text-foreground"
                />
              </div>

              {previewCard && (
                <div className="pt-1">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-muted mb-1">
                    Preview before publishing
                  </div>
                  <CommunityStructuredCard reflectionCard={previewCard} />
                </div>
              )}
            </div>
          )}

          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            rows={4}
            maxLength={4000}
            required
            placeholder="Share your thoughts cleanly. Plain text only — no external links, affiliate promotions, or trade signals. Use @username to mention a member."
            className="w-full rounded-xl border border-border bg-surface-muted px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted focus:border-emerald-500 focus:bg-surface focus:outline-none resize-y"
          />

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <span className="text-[11px] text-muted">{body.length}/4000 · Education &amp; review only</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[42px] rounded-xl border border-border bg-surface-muted px-4 text-xs font-semibold text-foreground"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting || !title.trim() || !body.trim()}
                className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 px-5 text-xs font-bold text-white disabled:opacity-50"
              >
                {submitting ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
                {editingPost ? 'Save changes' : meState?.requiresReview ? 'Submit for review' : 'Publish discussion'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};

export default CommunityComposerModal;
