import React from 'react';
import { Link } from 'react-router-dom';
import { Compass, ArrowLeft, Home as HomeIcon } from 'lucide-react';
import { useAuth } from '../context/useAuth';

const NotFoundPage = () => {
  const { user } = useAuth();

  return (
    <div className="min-h-screen bg-background text-foreground flex items-center justify-center p-6">
      <div className="max-w-md w-full rounded-2xl border border-border bg-surface p-8 text-center shadow-xl">
        <div className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-500">
          <Compass size={28} />
        </div>
        <p className="text-xs font-bold uppercase tracking-widest text-emerald-500">404 — Page Not Found</p>
        <h1 className="mt-2 text-2xl font-bold text-foreground">This sanctuary path doesn’t exist</h1>
        <p className="mt-2 text-sm text-muted leading-relaxed">
          The page you tried to open may have moved, expired, or been mistyped.
        </p>
        <div className="mt-6 flex flex-col sm:flex-row gap-3 justify-center">
          <Link
            to={user ? '/dashboard' : '/'}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-500 px-5 py-2.5 text-sm font-semibold text-gray-950 hover:bg-emerald-400 transition"
          >
            <HomeIcon size={16} />
            {user ? 'Go to Dashboard' : 'Go to Home'}
          </Link>
          <Link
            to={user ? '/trades' : '/login'}
            className="inline-flex items-center justify-center gap-2 rounded-xl border border-border bg-background px-5 py-2.5 text-sm font-semibold text-foreground hover:bg-surface-muted transition"
          >
            <ArrowLeft size={16} />
            {user ? 'View Trades' : 'Sign In'}
          </Link>
        </div>
      </div>
    </div>
  );
};

export default NotFoundPage;
