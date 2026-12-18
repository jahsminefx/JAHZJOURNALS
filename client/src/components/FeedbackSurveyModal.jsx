import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { X, Clock, MessageSquareHeart, Send, AlertCircle } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../utils/api';
import { useAuth } from '../context/useAuth';

const STAFF_ROLES = new Set(['SUPER_ADMIN', 'ADMIN', 'SUPPORT', 'MODERATOR']);
const VALID_SURVEY_TYPES = new Set(['NEW_USER', 'INACTIVE_USER']);

const INITIAL_ANSWERS = {
  broughtYou: '',
  mainGoal: '',
  mainGoalOther: '',
  signupHesitation: '',
  firstWeekImprovement: '',
  stoppedGettingStarted: '',
  expectedFirstAction: '',
  unclearOrDifficult: '',
  returnValue: '',
};

const FeedbackSurveyModal = () => {
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();

  const [survey, setSurvey] = useState(null);
  const [isOpen, setIsOpen] = useState(false);
  const [answers, setAnswers] = useState(INITIAL_ANSWERS);
  const [submittedVia, setSubmittedVia] = useState('IN_APP_MODAL');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const inFlightRef = useRef(false);
  const checkedAutoUserIdRef = useRef(null);
  const checkedDirectParamRef = useRef(null);
  const setSearchParamsRef = useRef(setSearchParams);
  setSearchParamsRef.current = setSearchParams;

  const rawSurveyParam = searchParams.get('survey');
  const normalizedSurveyParam = rawSurveyParam
    ? String(rawSurveyParam).trim().toUpperCase()
    : '';
  const directSurveyType = VALID_SURVEY_TYPES.has(normalizedSurveyParam)
    ? normalizedSurveyParam
    : '';

  const clearSurveyQueryParam = useCallback(() => {
    setSearchParamsRef.current(
      (prev) => {
        if (!prev.has('survey')) return prev;
        const next = new URLSearchParams(prev);
        next.delete('survey');
        return next;
      },
      { replace: true }
    );
  }, []);

  // Reset per-user refs when logging out / switching user
  useEffect(() => {
    if (!user?.id) {
      checkedAutoUserIdRef.current = null;
      checkedDirectParamRef.current = null;
      setIsOpen(false);
      setSurvey(null);
      setAnswers(INITIAL_ANSWERS);
      setErrorMsg('');
    }
  }, [user?.id]);

  // Hide unified floating AI/Support widget whenever this modal is open
  useEffect(() => {
    window.dispatchEvent(
      new CustomEvent('jahz-modal-visibility', {
        detail: { open: isOpen, modal: 'feedback-survey' },
      })
    );
    return () => {
      if (isOpen) {
        window.dispatchEvent(
          new CustomEvent('jahz-modal-visibility', {
            detail: { open: false, modal: 'feedback-survey' },
          })
        );
      }
    };
  }, [isOpen]);

  const userId = user?.id || null;
  const userRole = user?.role || null;
  const isImpersonating = Boolean(user?.isImpersonating);
  const onboardingCompleted = Boolean(user?.onboardingCompleted);

  // Check for explicit ?survey= link or timed automatic prompt
  useEffect(() => {
    if (!userId) return;
    if (isImpersonating || STAFF_ROLES.has(userRole)) return;

    let cancelled = false;

    const loadDirectSurvey = async () => {
      const requestKey = `${userId}:${directSurveyType}`;
      if (checkedDirectParamRef.current === requestKey) return;
      try {
        const { data } = await api.get('/surveys/pending', {
          params: { type: directSurveyType },
        });
        if (cancelled) return;
        checkedDirectParamRef.current = requestKey;
        if (data?.survey) {
          setSurvey(data.survey);
          setAnswers(INITIAL_ANSWERS);
          setSubmittedVia('EMAIL_LINK');
          setErrorMsg('');
          setIsOpen(true);
        } else if (data?.alreadyCompleted) {
          toast.success('Thanks — you already completed this check-in.');
          clearSurveyQueryParam();
        }
      } catch {
        // Leave checkedDirectParamRef unset so navigation/retry can recover
      }
    };

    if (directSurveyType) {
      loadDirectSurvey();
      return () => {
        cancelled = true;
      };
    }

    if (!onboardingCompleted) return;
    if (checkedAutoUserIdRef.current === userId) return;

    const timer = setTimeout(async () => {
      if (cancelled) return;
      // Avoid stacking on top of another active dialog (e.g. Founding Trader welcome)
      if (typeof document !== 'undefined' && document.querySelector('[role="dialog"]')) {
        return;
      }
      checkedAutoUserIdRef.current = userId;
      try {
        const { data } = await api.get('/surveys/pending');
        if (cancelled) return;
        if (data?.survey) {
          setSurvey(data.survey);
          setAnswers(INITIAL_ANSWERS);
          setSubmittedVia('IN_APP_MODAL');
          setErrorMsg('');
          setIsOpen(true);
        }
      } catch {
        // Fail silently for background check
      }
    }, 1500);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [userId, userRole, isImpersonating, onboardingCompleted, directSurveyType, clearSurveyQueryParam]);

  const handleCloseAfterAction = useCallback(() => {
    checkedDirectParamRef.current = null;
    setIsOpen(false);
    setSurvey(null);
    setErrorMsg('');
    clearSurveyQueryParam();
  }, [clearSurveyQueryParam]);

  const handleSnooze = useCallback(async () => {
    if (!survey || inFlightRef.current) return;
    inFlightRef.current = true;
    setSubmitting(true);
    setErrorMsg('');
    try {
      await api.post(`/surveys/${survey.type}/snooze`);
      toast("Got it — we'll ask again in 12 hours.", { icon: '⏰' });
      handleCloseAfterAction();
    } catch (error) {
      const msg = error?.response?.data?.message || 'Could not pause right now. Please try again.';
      setErrorMsg(msg);
      toast.error(msg);
    } finally {
      inFlightRef.current = false;
      setSubmitting(false);
    }
  }, [survey, handleCloseAfterAction]);

  const handleDismiss = useCallback(async () => {
    if (!survey || inFlightRef.current) return;
    inFlightRef.current = true;
    setSubmitting(true);
    setErrorMsg('');
    try {
      await api.post(`/surveys/${survey.type}/dismiss`);
      handleCloseAfterAction();
    } catch (error) {
      const msg = error?.response?.data?.message || 'Could not dismiss right now. Please try again.';
      setErrorMsg(msg);
      toast.error(msg);
    } finally {
      inFlightRef.current = false;
      setSubmitting(false);
    }
  }, [survey, handleCloseAfterAction]);

  // Body scroll lock & Escape triggers 12h snooze
  useEffect(() => {
    if (!isOpen) return undefined;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && !inFlightRef.current) {
        handleSnooze();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, handleSnooze]);

  const updateAnswer = (key, value) => {
    setAnswers((prev) => ({ ...prev, [key]: value }));
    if (errorMsg) setErrorMsg('');
  };

  const toggleChip = (key, chip) => {
    setAnswers((prev) => {
      const current = String(prev[key] || '').trim();
      return {
        ...prev,
        [key]: current === chip ? '' : chip,
      };
    });
    if (errorMsg) setErrorMsg('');
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!survey || inFlightRef.current) return;

    if (survey.type === 'NEW_USER') {
      if (!String(answers.broughtYou || '').trim()) {
        setErrorMsg('Please share what brought you to JAHZJOURNALS.');
        return;
      }
      if (!String(answers.mainGoal || '').trim()) {
        setErrorMsg('Please select what you are mainly trying to improve.');
        return;
      }
    } else if (!String(answers.stoppedGettingStarted || '').trim()) {
      setErrorMsg('Please share what stopped you from getting started.');
      return;
    }

    const payload =
      survey.type === 'NEW_USER'
        ? {
            broughtYou: String(answers.broughtYou || '').trim(),
            mainGoal: answers.mainGoal,
            mainGoalOther:
              answers.mainGoal === 'Other' ? String(answers.mainGoalOther || '').trim() : '',
            signupHesitation: String(answers.signupHesitation || '').trim(),
            firstWeekImprovement: String(answers.firstWeekImprovement || '').trim(),
            submittedVia,
          }
        : {
            stoppedGettingStarted: String(answers.stoppedGettingStarted || '').trim(),
            expectedFirstAction: String(answers.expectedFirstAction || '').trim(),
            unclearOrDifficult: String(answers.unclearOrDifficult || '').trim(),
            returnValue: String(answers.returnValue || '').trim(),
            submittedVia,
          };

    inFlightRef.current = true;
    setSubmitting(true);
    setErrorMsg('');

    try {
      await api.post(`/surveys/${survey.type}/submit`, payload);
      toast.success('Thank you! Your feedback helps us make JAHZJOURNALS better.');
      setAnswers(INITIAL_ANSWERS);
      handleCloseAfterAction();
    } catch (error) {
      const msg =
        error?.response?.data?.message ||
        'Could not save your feedback right now. Your answers are still here — please try again.';
      setErrorMsg(msg);
      toast.error(msg);
    } finally {
      inFlightRef.current = false;
      setSubmitting(false);
    }
  };

  if (!isOpen || !survey) return null;

  return (
    <div
      className="fixed inset-0 z-[95] flex items-center justify-center bg-black/75 p-3 sm:p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="feedback-survey-title"
    >
      <div className="relative w-full max-w-lg max-h-[90dvh] flex flex-col overflow-hidden rounded-2xl border border-border bg-surface text-foreground shadow-2xl">
        {/* Top Accent Header */}
        <div className="relative px-5 pt-5 pb-4 sm:px-6 border-b border-border bg-gradient-to-br from-emerald-500/10 via-surface to-surface shrink-0">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                <MessageSquareHeart size={13} />
                <span>1-Minute Check-In &bull; {survey.questions.length} Quick Questions</span>
              </div>
              <h2
                id="feedback-survey-title"
                className="mt-2.5 text-lg sm:text-xl font-bold tracking-tight text-foreground"
              >
                {survey.title}
              </h2>
              <p className="mt-1 text-xs sm:text-sm text-muted-foreground leading-relaxed">
                {survey.intro}
              </p>
            </div>
            <button
              type="button"
              onClick={handleSnooze}
              disabled={submitting}
              aria-label="Remind me later in 12 hours"
              title="Remind me later (12 hours)"
              className="min-h-[44px] min-w-[44px] -mr-2 -mt-1 flex items-center justify-center rounded-xl text-muted-foreground hover:text-foreground hover:bg-surface-muted transition shrink-0 disabled:opacity-50"
            >
              <X size={20} />
            </button>
          </div>
        </div>

        {/* Questions Form */}
        <form onSubmit={handleSubmit} className="flex-1 min-h-0 flex flex-col">
          <div className="flex-1 overflow-y-auto px-5 py-4 sm:px-6 sm:py-5 space-y-5">
            {errorMsg && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs sm:text-sm text-red-600 dark:text-red-400"
              >
                <AlertCircle size={16} className="shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
            )}

            {survey.questions.map((q, idx) => {
              const val = answers[q.key] || '';

              return (
                <div key={q.key} className="space-y-2">
                  <label
                    htmlFor={`survey-q-${q.key}`}
                    className="block text-sm font-semibold text-foreground"
                  >
                    <span className="text-emerald-600 dark:text-emerald-400 mr-1.5">
                      {idx + 1}.
                    </span>
                    {q.label}
                    {q.required ? (
                      <span className="text-rose-500 ml-1" aria-hidden="true">
                        *
                      </span>
                    ) : (
                      <span className="text-xs font-normal text-muted-foreground ml-1.5">
                        (Optional)
                      </span>
                    )}
                  </label>

                  {q.type === 'text_with_chips' && (
                    <div className="space-y-2.5">
                      {Array.isArray(q.chips) && q.chips.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {q.chips.map((chip) => {
                            const selected = String(val).trim() === chip;
                            return (
                              <button
                                key={chip}
                                type="button"
                                onClick={() => toggleChip(q.key, chip)}
                                className={`min-h-[38px] sm:min-h-[34px] px-3 py-1.5 rounded-full text-xs font-medium border transition ${
                                  selected
                                    ? 'bg-emerald-500/15 border-emerald-500 text-emerald-700 dark:text-emerald-300 font-semibold'
                                    : 'bg-surface-muted border-border text-muted-foreground hover:text-foreground hover:border-foreground/30'
                                }`}
                              >
                                {chip}
                              </button>
                            );
                          })}
                        </div>
                      )}
                      <input
                        id={`survey-q-${q.key}`}
                        type="text"
                        value={val}
                        maxLength={q.maxLength || 500}
                        onChange={(e) => updateAnswer(q.key, e.target.value)}
                        placeholder={q.placeholder}
                        className="w-full min-h-[44px] rounded-xl border border-border bg-surface-muted/50 px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground/70 focus:outline-none focus:ring-2 focus:ring-emerald-500/40 focus:border-emerald-500 transition"
                      />
                    </div>
                  )}

                  {q.type === 'single_select' && (
                    <div className="space-y-2.5">
                      <div
                        id={`survey-q-${q.key}`}
                        className="grid grid-cols-1 sm:grid-cols-2 gap-2"
                        role="radiogroup"
                        aria-label={q.label}
                      >
                        {q.options.map((opt) => {
                          const selected = val === opt;
                          return (
                            <button
                              key={opt}
                              type="button"
                              role="radio"
                              aria-checked={selected}
                              onClick={() => updateAnswer(q.key, opt)}
                              className={`min-h-[44px] px-3.5 py-2.5 rounded-xl border text-left text-xs sm:text-sm font-medium transition flex items-center justify-between gap-2 ${
                                selected
                                  ? 'bg-emerald-500/15 border-emerald-500 text-emerald-700 dark:text-emerald-300 font-semibold shadow-xs'
                                  : 'bg-surface-muted/50 border-border text-foreground hover:bg-surface-muted hover:border-foreground/30'
                              }`}
                            >
                              <span className="truncate">{opt}</span>
                              <span
                                className={`h-4 w-4 rounded-full border shrink-0 flex items-center justify-center ${
                                  selected
                                    ? 'border-emerald-500 bg-emerald-500'
                                    : 'border-muted-foreground/50'
                                }`}
                              >
                                {selected && (
                                  <span className="h-1.5 w-1.5 rounded-full bg-slate-950" />
                                )}
                              </span>
                            </button>
                          );
                        })}
                      </div>

                      {val === 'Other' && q.otherKey && (
                        <input
                          type="text"
                          value={answers[q.otherKey] || ''}
                          maxLength={q.otherMaxLength || 200}
                          onChange={(e) => updateAnswer(q.otherKey, e.target.value)}
                          placeholder={q.otherPlaceholder || 'Tell us more...'}
                          className="w-full min-h-[44px] rounded-xl border border-border bg-surface-muted/50 px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground/70 focus:outline-none focus:ring-2 focus:ring-emerald-500/40 focus:border-emerald-500 transition"
                        />
                      )}
                    </div>
                  )}

                  {q.type === 'text' && (
                    <input
                      id={`survey-q-${q.key}`}
                      type="text"
                      value={val}
                      maxLength={q.maxLength || 500}
                      onChange={(e) => updateAnswer(q.key, e.target.value)}
                      placeholder={q.placeholder}
                      className="w-full min-h-[44px] rounded-xl border border-border bg-surface-muted/50 px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground/70 focus:outline-none focus:ring-2 focus:ring-emerald-500/40 focus:border-emerald-500 transition"
                    />
                  )}

                  {q.type === 'textarea' && (
                    <textarea
                      id={`survey-q-${q.key}`}
                      rows={3}
                      value={val}
                      maxLength={q.maxLength || 600}
                      onChange={(e) => updateAnswer(q.key, e.target.value)}
                      placeholder={q.placeholder}
                      className="w-full rounded-xl border border-border bg-surface-muted/50 px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground/70 focus:outline-none focus:ring-2 focus:ring-emerald-500/40 focus:border-emerald-500 transition resize-y min-h-[84px]"
                    />
                  )}
                </div>
              );
            })}
          </div>

          {/* Sticky Footer Actions */}
          <div className="px-5 py-4 sm:px-6 border-t border-border bg-surface-muted/40 space-y-2.5 shrink-0">
            <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2.5">
              <button
                type="button"
                onClick={handleSnooze}
                disabled={submitting}
                className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-border bg-surface px-4 py-2.5 text-xs sm:text-sm font-semibold text-foreground hover:bg-surface-muted transition disabled:opacity-50"
              >
                <Clock size={15} className="text-muted-foreground shrink-0" />
                <span>Remind me later</span>
                <span className="text-[11px] font-normal text-muted-foreground">(12h)</span>
              </button>

              <button
                type="submit"
                disabled={submitting}
                className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 px-5 py-2.5 text-sm font-bold text-slate-950 transition shadow-sm disabled:opacity-60"
              >
                <Send size={15} />
                <span>{submitting ? 'Saving...' : 'Send Feedback'}</span>
              </button>
            </div>

            <div className="flex items-center justify-between gap-2 pt-0.5 text-[11px] text-muted-foreground">
              <span>Trading journal &amp; analytics feedback &mdash; not signals or financial advice.</span>
              <button
                type="button"
                onClick={handleDismiss}
                disabled={submitting}
                className="shrink-0 underline underline-offset-2 hover:text-foreground transition py-1 px-1 disabled:opacity-50"
              >
                No thanks
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};

export default FeedbackSurveyModal;
