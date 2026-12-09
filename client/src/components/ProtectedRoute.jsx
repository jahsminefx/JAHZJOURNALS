import React from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../context/useAuth';
import { resolveSafeRedirectPath } from '../utils/safeRedirect';
import SEO from './SEO';

const ProtectedRoute = () => {
  const { user, isAuthLoading } = useAuth();
  const location = useLocation();

  if (isAuthLoading) {
    return null;
  }

  if (!user) {
    const currentPath = `${location.pathname || ''}${location.search || ''}${location.hash || ''}`;
    const safeTarget = resolveSafeRedirectPath(currentPath, '');
    const loginDest = safeTarget ? `/login?redirect=${encodeURIComponent(safeTarget)}` : '/login';
    return <Navigate to={loginDest} replace />;
  }

  return (
    <>
      <SEO noindex={true} />
      <Outlet />
    </>
  );
};

export default ProtectedRoute;
