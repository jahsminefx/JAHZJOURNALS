import React, { useEffect, useRef, useState } from 'react';
import { X, ShieldCheck, CheckCircle2, AlertCircle, Loader2, UserRound, Lock } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../utils/api';
import { COMMUNITY_GUIDELINES_RULES, COMMUNITY_DISCLAIMER } from './communityConstants';

/**
 * Accessible modal for Community username onboarding, identity privacy preference,
 * and first-post Community Guidelines acknowledgement.
 */
const CommunityIdentityModal = ({
  isOpen,
  mode = 'onboard', // 'onboard' | 'guidelines' | 'edit'
  meState,
  onClose,
  onSaved,
}) => {
  const modalRef = useRef(null);
  const firstInputRef = useRef(null);
  const prevFocusRef = useRef(null);

  const [username, setUsername] = useState('');
  const [displayPreference, setDisplayPreference] = useState('USERNAME');
  const [bio, setBio] = useState('');
  const [acceptedGuidelines, setAcceptedGuidelines] = useState(false);
  const [availability, setAvailability] = useState({ status: 'idle', message: '' });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    setUsername(meState?.profile?.username || '');
    setDisplayPreference(meState?.profile?.displayPreference || 'USERNAME');
    setBio(meState?.profile?.bio || '');
    setAcceptedGuidelines(Boolean(meState?.guidelinesAccepted));
    setAvailability({ status: 'idle', message: '' });
    setError('');
  }, [isOpen, meState]);

  // Focus trap, Escape handling & body scroll lock
  useEffect(() => {
    if (!isOpen) return undefined;
    prevFocusRef.current = document.activeElement;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const focusTimer = setTimeout(() => {
      firstInputRef.current?.focus();
    }, 40);

    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose?.();
        return;
      }
      if (e.key === 'Tab' && modalRef.current) {
        const items = modalRef.current.querySelectorAll(
          'button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        );
        if (items.length === 0) return;
        const first = items[0];
        const last = items[items.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      clearTimeout(focusTimer);
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
      prevFocusRef.current?.focus?.();
    };
  }, [isOpen, onClose]);

  // Debounced live username availability check
  useEffect(() => {
    if (!isOpen || mode === 'guidelines') return undefined;
    const trimmed = username.trim();
    const currentUsername = meState?.profile?.username || '';
    if (!trimmed) {
      setAvailability({ status: 'idle', message: '' });
      return undefined;
    }
    if (trimmed.toLowerCase() === currentUsername.toLowerCase() && currentUsername) {
      setAvailability({ status: 'current', message: 'Your current username' });
      return undefined;
    }
    if (trimmed.length < 3) {
      setAvailability({ status: 'invalid', message: 'Use 3 to 20 characters.' });
      return undefined;
    }
    if (!/^[a-zA-Z0-9_]{3,20}$/.test(trimmed)) {
      setAvailability({
        status: 'invalid',
        message: 'Letters, numbers, and underscores only.',
      });
      return undefined;
    }

    let cancelled = false;
    setAvailability({ status: 'checking', message: 'Checking availability...' });
    const timer = setTimeout(async () => {
      try {
        const { data } = await api.get('/community/usernames/check', {
          params: { username: trimmed },
        });
        if (cancelled) return;
        if (data.available) {
          setAvailability({ status: 'available', message: 'Available!' });
        } else {
          setAvailability({ status: 'taken', message: data.reason || 'Unavailable.' });
        }
      } catch {
        if (!cancelled) {
          setAvailability({ status: 'idle', message: '' });
        }
      }
    }, 300);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [username, isOpen, mode, meState?.profile?.username]);

  if (!isOpen) return null;

  const canChangeUsername =
    !meState?.hasProfile || meState?.usernameEligibility?.canChange !== false;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    if (mode === 'guidelines') {
      if (!acceptedGuidelines) {
        setError('Please confirm that you have read and agree to the Community Guidelines.');
        return;
      }
      setSubmitting(true);
      try {
        await api.post('/community/me/guidelines', {});
        toast.success('Community Guidelines accepted.');
        await onSaved?.();
        onClose?.();
      } catch (err) {
        setError(err.response?.data?.message || 'Unable to save guidelines acknowledgement.');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (!meState?.hasProfile && !username.trim()) {
      setError('Please choose a unique username to join discussions.');
      return;
    }
    if (['invalid', 'taken'].includes(availability.status)) {
      setError(availability.message || 'Please choose a valid, available username.');
      return;
    }
    if (!meState?.guidelinesAccepted && !acceptedGuidelines) {
      setError('Please agree to the Community Guidelines to continue.');
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        displayPreference,
        bio: bio.trim(),
        acceptGuidelines: acceptedGuidelines ? true : undefined,
      };
      if (canChangeUsername && username.trim()) {
        payload.username = username.trim();
      }
      const { data } = await api.patch('/community/me/profile', payload);
      toast.success(data?.message || 'Community identity saved.');
      await onSaved?.();
      onClose?.();
    } catch (err) {
      setError(err.response?.data?.message || 'Could not save your Community profile.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/65 backdrop-blur-sm p-3 sm:p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="community-identity-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      <div
        ref={modalRef}
        className="w-full max-w-xl max-h-[92vh] overflow-y-auto rounded-2xl border border-border bg-surface text-foreground shadow-2xl"
      >
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-border bg-surface px-5 py-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 shrink-0">
              {mode === 'guidelines' ? <ShieldCheck size={18} /> : <UserRound size={18} />}
            </div>
            <div className="min-w-0">
              <h2 id="community-identity-title" className="text-base font-bold text-foreground truncate">
                {mode === 'guidelines'
                  ? 'Community Guidelines'
                  : mode === 'edit'
                    ? 'Community Identity & Privacy'
                    : 'Set Up Your Community Identity'}
              </h2>
              <p className="text-xs text-muted truncate">
                {mode === 'guidelines'
                  ? 'Please review before posting in JAHZJOURNALS Community.'
                  : 'Your email, balances, trades, and cohorts are always private.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-muted hover:text-foreground hover:bg-surface-muted transition"
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-5">
          {error && (
            <div className="flex items-start gap-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300" role="alert">
              <AlertCircle size={16} className="shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {mode !== 'guidelines' && (
            <>
              {/* Username input */}
              <div>
                <label htmlFor="comm-username-input" className="block text-xs font-bold uppercase tracking-wider text-foreground">
                  Username
                </label>
                <p className="mt-0.5 text-xs text-muted">
                  3–20 letters, numbers, or underscores. Unique platform-wide. Can be changed once every 30 days.
                </p>
                <div className="relative mt-2">
                  <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-semibold text-muted">
                    @
                  </span>
                  <input
                    ref={firstInputRef}
                    id="comm-username-input"
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    disabled={!canChangeUsername}
                    placeholder="e.g. disciplined_fx"
                    maxLength={20}
                    autoComplete="off"
                    spellCheck={false}
                    className="block w-full rounded-xl border border-border bg-surface-muted pl-8 pr-10 py-2.5 text-sm text-foreground placeholder:text-muted focus:border-emerald-500 focus:bg-surface focus:outline-none disabled:opacity-60 disabled:cursor-not-allowed"
                  />
                  {availability.status === 'checking' && (
                    <Loader2 size={16} className="animate-spin absolute right-3 top-1/2 -translate-y-1/2 text-muted" />
                  )}
                  {availability.status === 'available' && (
                    <CheckCircle2 size={16} className="absolute right-3 top-1/2 -translate-y-1/2 text-emerald-500" />
                  )}
                  {['invalid', 'taken'].includes(availability.status) && (
                    <AlertCircle size={16} className="absolute right-3 top-1/2 -translate-y-1/2 text-rose-500" />
                  )}
                </div>
                {!canChangeUsername && meState?.usernameEligibility?.daysRemaining > 0 && (
                  <p className="mt-1.5 flex items-center gap-1.5 text-xs text-amber-600 dark:text-amber-400">
                    <Lock size={12} />
                    Next username change allowed in {meState.usernameEligibility.daysRemaining} day(s).
                  </p>
                )}
                {availability.message && canChangeUsername && (
                  <p
                    className={`mt-1.5 text-xs font-medium ${
                      availability.status === 'available'
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : ['invalid', 'taken'].includes(availability.status)
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-muted'
                    }`}
                  >
                    {availability.message}
                  </p>
                )}
              </div>

              {/* Public identity preference */}
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-foreground">
                  Show me in Community as
                </p>
                <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setDisplayPreference('USERNAME')}
                    className={`rounded-xl border p-3 text-left transition min-h-[56px] ${
                      displayPreference === 'USERNAME'
                        ? 'border-emerald-500 bg-emerald-500/10 ring-1 ring-emerald-500/30'
                        : 'border-border bg-surface-muted/60 hover:bg-surface-muted'
                    }`}
                  >
                    <div className="text-sm font-bold text-foreground">My username</div>
                    <div className="text-xs text-muted mt-0.5 truncate">
                      Default · @{username.trim() || 'your_handle'}
                    </div>
                  </button>
                  <button
                    type="button"
                    disabled={!meState?.hasValidRealName}
                    onClick={() => setDisplayPreference('REAL_NAME')}
                    className={`rounded-xl border p-3 text-left transition min-h-[56px] disabled:opacity-50 disabled:cursor-not-allowed ${
                      displayPreference === 'REAL_NAME'
                        ? 'border-emerald-500 bg-emerald-500/10 ring-1 ring-emerald-500/30'
                        : 'border-border bg-surface-muted/60 hover:bg-surface-muted'
                    }`}
                  >
                    <div className="text-sm font-bold text-foreground">My real name</div>
                    <div className="text-xs text-muted mt-0.5 truncate">
                      {meState?.realNamePreview || 'Add a profile name in Settings first'}
                    </div>
                  </button>
                </div>
              </div>

              {/* Optional bio */}
              <div>
                <div className="flex items-center justify-between">
                  <label htmlFor="comm-bio-input" className="block text-xs font-bold uppercase tracking-wider text-foreground">
                    Short bio (optional)
                  </label>
                  <span className="text-[11px] text-muted">{bio.length}/240</span>
                </div>
                <textarea
                  id="comm-bio-input"
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  maxLength={240}
                  rows={2}
                  placeholder="Share your trading focus or journaling style (no links)."
                  className="mt-2 block w-full rounded-xl border border-border bg-surface-muted px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted focus:border-emerald-500 focus:bg-surface focus:outline-none resize-none"
                />
              </div>
            </>
          )}

          {/* Guidelines list */}
          {(mode === 'guidelines' || !meState?.guidelinesAccepted) && (
            <div className="rounded-xl border border-border bg-surface-muted/60 p-4 space-y-3">
              <div className="flex items-center gap-2 text-sm font-bold text-foreground">
                <ShieldCheck size={16} className="text-emerald-500 shrink-0" />
                <span>Community Safety Rules</span>
              </div>
              <ul className="space-y-2">
                {COMMUNITY_GUIDELINES_RULES.map((rule) => (
                  <li key={rule.title} className="text-xs leading-relaxed">
                    <span className="font-semibold text-foreground">{rule.title}:</span>{' '}
                    <span className="text-muted">{rule.detail}</span>
                  </li>
                ))}
              </ul>
              <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] font-medium text-amber-800 dark:text-amber-200">
                {COMMUNITY_DISCLAIMER}
              </p>

              <label className="flex items-start gap-2.5 pt-1 cursor-pointer select-none">
                <input
                  ref={mode === 'guidelines' ? firstInputRef : undefined}
                  type="checkbox"
                  checked={acceptedGuidelines}
                  onChange={(e) => setAcceptedGuidelines(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-border text-emerald-600 focus:ring-emerald-500 accent-emerald-500"
                />
                <span className="text-xs font-medium text-foreground">
                  I agree to follow the JAHZJOURNALS Community Guidelines.
                </span>
              </label>
            </div>
          )}

          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] rounded-xl border border-border bg-surface-muted px-4 py-2 text-sm font-semibold text-foreground hover:bg-surface-elevated transition"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 px-5 py-2 text-sm font-bold text-white transition disabled:opacity-60"
            >
              {submitting && <Loader2 size={15} className="animate-spin" />}
              {mode === 'guidelines'
                ? 'Accept Guidelines'
                : mode === 'edit'
                  ? 'Save Changes'
                  : 'Save & Enter Community'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default CommunityIdentityModal;
