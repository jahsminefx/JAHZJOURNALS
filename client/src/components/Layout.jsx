import React, { useState, useEffect, useRef } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import Sidebar from './Sidebar';
import DashboardTopBar from './DashboardTopBar';
import FoundingTraderWelcomeModal from './FoundingTraderWelcomeModal';
import FeedbackSurveyModal from './FeedbackSurveyModal';
import UnifiedAssistantWidget from './UnifiedAssistantWidget';
import PushNotificationBanner from './PushNotificationBanner';
import { syncPushSubscription } from '../utils/pushNotificationHelper';

const Layout = () => {
  const [isMobileOpen, setIsMobileOpen] = useState(false);
  const location = useLocation();
  const mainRef = useRef(null);

  // Silently sync device push subscription if permission already granted
  useEffect(() => {
    syncPushSubscription().catch(() => {});
  }, []);

  // Scroll restoration on route navigation (inner scroll container + window)
  useEffect(() => {
    window.scrollTo(0, 0);
    if (mainRef.current) {
      mainRef.current.scrollTo({ top: 0, left: 0 });
    }
  }, [location.pathname, location.search]);

  return (
    <div className="flex flex-col lg:flex-row h-[100dvh] overflow-hidden bg-background text-foreground font-sans antialiased selection:bg-emerald-500/20 selection:text-emerald-300">
      {/* Mobile Top Bar (<1024px) */}
      <DashboardTopBar onOpenDrawer={() => setIsMobileOpen(true)} />

      {/* Responsive Sidebar & Mobile Drawer */}
      <Sidebar 
        isMobileOpen={isMobileOpen} 
        onCloseMobile={() => setIsMobileOpen(false)} 
      />

      <FoundingTraderWelcomeModal />
      <FeedbackSurveyModal />

      {/* Main Content Area */}
      <main ref={mainRef} className="flex-1 min-w-0 overflow-y-auto relative pb-6 pt-2 lg:pt-0">
        <div className="p-4 sm:p-6 lg:p-8 max-w-[1600px] mx-auto space-y-6">
          <PushNotificationBanner />
          <Outlet />
        </div>
      </main>

      {/* Single Unified Floating Widget (JAHZ AI + Feedback) */}
      <UnifiedAssistantWidget />
    </div>
  );
};

export default Layout;
