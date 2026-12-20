import React, { useEffect, useRef, useState } from 'react';
import { X, Flag, Loader2, AlertCircle } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../utils/api';
import { CustomSelect } from '../common/CustomSelect';
import { REPORT_CATEGORY_OPTIONS } from './communityConstants';

const CommunityReportModal = ({ target, onClose, onReported }) => {
  const modalRef = useRef(null);
  const [category, setCategory] = useState('SPAM_SCAM');
  const [details, setDetails] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const isOpen = Boolean(target);

  useEffect(() => {
    if (!isOpen) return;
    setCategory('SPAM_SCAM');
    setDetails('');
    setError('');
  }, [isOpen, target?.targetId]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose?.();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKey);
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await api.post('/community/reports', {
        targetType: target.targetType,
        targetId: target.targetId,
        category,
        details: details.trim() || undefined,
      });
      toast.success('Report submitted. Thank you for helping keep Community safe.');
      onReported?.();
      onClose?.();
    } catch (err) {
      setError(err.response?.data?.message || 'Unable to submit report right now.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/65 backdrop-blur-sm p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="community-report-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      <div
        ref={modalRef}
        className="w-full max-w-md rounded-2xl border border-border bg-surface text-foreground shadow-2xl overflow-hidden"
      >
        <div className="flex items-center justify-between border-b border-border px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-rose-500/15 text-rose-600 dark:text-rose-400">
              <Flag size={17} />
            </div>
            <div>
              <h2 id="community-report-title" className="text-base font-bold">
                Report {target.targetType === 'REPLY' ? 'Reply' : 'Post'}
              </h2>
              <p className="text-xs text-muted">Reports are private and reviewed by moderators.</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close report dialog"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-muted hover:text-foreground hover:bg-surface-muted transition"
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {error && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300" role="alert">
              <AlertCircle size={15} className="shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-foreground mb-1.5">
              Reason
            </label>
            <CustomSelect
              value={category}
              onChange={(val) => setCategory(val)}
              options={REPORT_CATEGORY_OPTIONS}
              placeholder="Select a category"
            />
          </div>

          <div>
            <div className="flex items-center justify-between">
              <label htmlFor="comm-report-details" className="block text-xs font-bold uppercase tracking-wider text-foreground">
                Details (optional)
              </label>
              <span className="text-[11px] text-muted">{details.length}/500</span>
            </div>
            <textarea
              id="comm-report-details"
              value={details}
              onChange={(e) => setDetails(e.target.value)}
              maxLength={500}
              rows={3}
              placeholder="Briefly describe the issue (no external links)."
              className="mt-1.5 block w-full rounded-xl border border-border bg-surface-muted px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted focus:border-emerald-500 focus:bg-surface focus:outline-none resize-none"
            />
          </div>

          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-1">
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
              className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-rose-600 hover:bg-rose-500 px-5 py-2 text-sm font-bold text-white transition disabled:opacity-60"
            >
              {submitting && <Loader2 size={15} className="animate-spin" />}
              Submit Report
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default CommunityReportModal;
