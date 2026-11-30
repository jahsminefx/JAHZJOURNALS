import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { CheckCircle2, MailCheck, RefreshCw, XCircle } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../utils/api';
import { useAuth } from '../context/useAuth';
import AuthLayout from '../components/AuthLayout';

const VerifyEmailPage = () => {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user, refreshUser } = useAuth();

  const token = (searchParams.get('token') || '').trim();
  const [status, setStatus] = useState(() => (token ? 'verifying' : 'missing'));
  const [message, setMessage] = useState('');
  const [resending, setResending] = useState(false);
  const autoVerifiedRef = useRef(false);

  const runVerification = async () => {
    if (!token) {
      setStatus('missing');
      setMessage('Verification link is missing or incomplete. Please check the full link from your email.');
      return;
    }

    setStatus('verifying');
    setMessage('');
    try {
      const { data } = await api.post('/auth/verify-email/confirm', { token });
      setStatus('success');
      setMessage(data?.message || 'Your email has been verified successfully.');
      if (user && refreshUser) {
        await refreshUser().catch(() => {});
      }
    } catch (error) {
      setStatus('error');
      setMessage(error.response?.data?.message || 'This verification link is invalid or has expired.');
    }
  };

  useEffect(() => {
    if (autoVerifiedRef.current) return;
    autoVerifiedRef.current = true;
    runVerification();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  const handleResend = async () => {
    setResending(true);
    try {
      const { data } = await api.post('/auth/verify-email/request');
      toast.success(data?.message || 'A fresh verification link has been sent to your email.');
    } catch (error) {
      toast.error(error.response?.data?.message || 'Could not resend verification email right now.');
    } finally {
      setResending(false);
    }
  };

  return (
    <AuthLayout
      title="Email Verification"
      subtitle="Confirming your JAHZJOURNALS email address."
      backTo={user ? '/dashboard' : '/login'}
    >
      {status === 'verifying' && (
        <div className="space-y-4 text-center py-4">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
            <MailCheck size={28} className="animate-pulse" />
          </div>
          <h3 className="text-base font-bold text-foreground">Verifying your email...</h3>
          <p className="text-xs text-muted">Please wait a moment while we validate your verification link.</p>
        </div>
      )}

      {status === 'success' && (
        <div className="space-y-5 text-center py-2">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 shadow-lg">
            <CheckCircle2 size={32} />
          </div>
          <div>
            <h3 className="text-base font-bold text-foreground">Email Verified</h3>
            <p className="mt-1.5 text-xs text-muted leading-relaxed">{message}</p>
          </div>
          <button
            type="button"
            onClick={() => navigate(user ? '/dashboard' : '/login')}
            className="w-full py-3.5 px-4 bg-emerald-400 hover:bg-emerald-300 text-gray-950 font-bold text-xs rounded-xl shadow-lg shadow-emerald-500/20 transition-all"
          >
            {user ? 'Go to Dashboard' : 'Continue to Sign In'}
          </button>
        </div>
      )}

      {(status === 'error' || status === 'missing') && (
        <div className="space-y-5 text-center py-2">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-rose-500/10 text-rose-400 border border-rose-500/20">
            <XCircle size={32} />
          </div>
          <div>
            <h3 className="text-base font-bold text-foreground">Verification Failed</h3>
            <p className="mt-1.5 text-xs text-muted leading-relaxed">
              {message || 'This verification link is invalid or has expired.'}
            </p>
          </div>
          <div className="space-y-2.5">
            {token && (
              <button
                type="button"
                onClick={runVerification}
                className="w-full flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-gray-950 font-bold text-xs transition"
              >
                <RefreshCw size={15} />
                Retry Verification
              </button>
            )}
            {user && !user.emailVerified && (
              <button
                type="button"
                onClick={handleResend}
                disabled={resending}
                className="w-full py-3 px-4 rounded-xl border border-border bg-surface hover:bg-surface-muted text-foreground font-semibold text-xs transition disabled:opacity-60"
              >
                {resending ? 'Sending new link...' : 'Resend Verification Email'}
              </button>
            )}
            <Link
              to={user ? '/dashboard' : '/login'}
              className="block w-full py-3 px-4 rounded-xl border border-border text-xs font-semibold text-muted hover:text-foreground transition"
            >
              {user ? 'Return to Dashboard' : 'Back to Sign In'}
            </Link>
          </div>
        </div>
      )}
    </AuthLayout>
  );
};

export default VerifyEmailPage;
