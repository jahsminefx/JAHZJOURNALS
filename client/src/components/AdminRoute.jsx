import React from 'react';
import { Link, Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../context/useAuth';
import SEO from './SEO';

const STAFF_ROLES = ['SUPER_ADMIN', 'ADMIN', 'SUPPORT'];

const AdminRoute = ({ allowedRoles = STAFF_ROLES }) => {
  const { user, isAuthLoading, isLoading } = useAuth();
  const location = useLocation();

  const loading = isAuthLoading ?? isLoading;

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-emerald-500 border-r-transparent"></div>
      </div>
    );
  }

  if (!user) {
    const redirectTarget = location.pathname + location.search;
    return <Navigate to={`/login?redirect=${encodeURIComponent(redirectTarget)}`} replace />;
  }

  const isStaff = STAFF_ROLES.includes(user.role);
  if (!isStaff) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-background text-foreground">
        <div className="rounded-xl border border-red-500/20 bg-red-500/5 p-8 text-center max-w-sm">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-red-500/10 text-red-500">
            <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>
          </div>
          <h1 className="text-xl font-bold">Access Denied</h1>
          <p className="mt-2 text-sm text-muted">You do not have the required administrative clearance to view this page.</p>
          <a href="/dashboard" className="mt-6 inline-block rounded-lg bg-emerald-500 px-4 py-2 text-sm font-bold text-gray-950 hover:bg-emerald-400">
            Return to Dashboard
          </a>
        </div>
      </div>
    );
  }

  if (!allowedRoles.includes(user.role)) {
    if (user.role === 'SUPPORT' && (location.pathname === '/admin' || location.pathname === '/admin/')) {
      return <Navigate to="/admin/customer-success" replace />;
    }

    const portalHome = user.role === 'SUPPORT' ? '/admin/customer-success' : '/admin';
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center bg-background text-foreground p-4">
        <div className="rounded-xl border border-amber-500/25 bg-surface p-8 text-center max-w-md shadow-sm">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-amber-500/10 text-amber-500 font-bold text-lg">
            !
          </div>
          <h1 className="text-xl font-bold text-foreground">Access Restricted</h1>
          <p className="mt-2 text-sm text-muted">
            Your role (<span className="font-semibold text-foreground">{user.role}</span>) does not have permission to view this section.
          </p>
          <Link
            to={portalHome}
            className="mt-6 inline-block rounded-lg bg-emerald-500 px-4 py-2 text-sm font-bold text-gray-950 hover:bg-emerald-400 transition"
          >
            Go to Your Portal Home
          </Link>
        </div>
      </div>
    );
  }

  return (
    <>
      <SEO noindex={true} />
      <Outlet />
    </>
  );
};

export default AdminRoute;
