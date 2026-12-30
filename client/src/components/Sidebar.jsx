import React, { useState, useEffect, useRef } from 'react';
import { NavLink, useNavigate, useLocation } from 'react-router-dom';
import { 
  Home, LineChart, Briefcase, PlusCircle, Calculator, Compass, Settings, 
  LogOut, Wallet, ShieldCheck, Layers, Sparkles, User as UserIcon, X, 
  ChevronLeft, ChevronRight, Bell, Tag, CalendarCheck, Calendar, Users, GraduationCap, Headphones, MessageSquare
} from 'lucide-react';

import toast from 'react-hot-toast';
import { useAuth } from '../context/useAuth';
import BrandLogo from './BrandLogo';
import UpgradeCard from './dashboard/UpgradeCard';
import FoundingTraderBadge from './FoundingTraderBadge';
import AiTradeCaptureModal from './trades/AiTradeCaptureModal';
import api from '../utils/api';
import { canLogTradesWithAi } from '../utils/planHelpers';

const LOCAL_STORAGE_COLLAPSED_KEY = 'jahzjournals-sidebar-collapsed';

const Sidebar = ({ isMobileOpen, onCloseMobile }) => {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [isAiCaptureOpen, setIsAiCaptureOpen] = useState(false);
  const [unreadNotificationsCount, setUnreadNotificationsCount] = useState(0);

  useEffect(() => {
    let mounted = true;
    const fetchCount = async () => {
      try {
        const res = await api.get('/notifications/unread-count');
        if (mounted) setUnreadNotificationsCount(res.data?.unreadCount || 0);
      } catch {
        // silent fail in sidebar
      }
    };
    const onNotifUpdate = (event) => {
      if (!mounted) return;
      if (typeof event?.detail?.unreadCount === 'number') {
        setUnreadNotificationsCount(event.detail.unreadCount);
      } else {
        fetchCount();
      }
    };
    if (user) fetchCount();
    window.addEventListener('jahzjournal:notifications-updated', onNotifUpdate);
    return () => {
      mounted = false;
      window.removeEventListener('jahzjournal:notifications-updated', onNotifUpdate);
    };
  }, [user, location.pathname]);

  // Persistent collapsed state for desktop/tablet
  const [isCollapsed, setIsCollapsed] = useState(() => {
    try {
      return localStorage.getItem(LOCAL_STORAGE_COLLAPSED_KEY) === 'true';
    } catch {
      return false;
    }
  });

  // Touch gesture tracking for mobile swipe-to-close
  const touchStartX = useRef(0);
  const touchCurrentX = useRef(0);
  const prevPathnameRef = useRef(location.pathname);

  const toggleCollapse = () => {
    setIsCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(LOCAL_STORAGE_COLLAPSED_KEY, String(next));
      } catch {
        // ignore storage failures
      }
      return next;
    });
  };

  // Close mobile drawer on route changes
  useEffect(() => {
    if (prevPathnameRef.current !== location.pathname) {
      prevPathnameRef.current = location.pathname;
      if (isMobileOpen && onCloseMobile) {
        onCloseMobile();
      }
    }
  }, [location.pathname, isMobileOpen, onCloseMobile]);

  // ESC key handler, modal visibility signal & body scroll lock when mobile drawer is open
  useEffect(() => {
    if (isMobileOpen) {
      document.body.style.overflow = 'hidden';
      window.dispatchEvent(
        new CustomEvent('jahz-modal-visibility', { detail: { open: true, modal: 'mobile-drawer' } })
      );
      const handleKeyDown = (e) => {
        if (e.key === 'Escape') {
          onCloseMobile?.();
        }
      };
      window.addEventListener('keydown', handleKeyDown);
      return () => {
        document.body.style.overflow = '';
        window.removeEventListener('keydown', handleKeyDown);
        window.dispatchEvent(
          new CustomEvent('jahz-modal-visibility', { detail: { open: false, modal: 'mobile-drawer' } })
        );
      };
    } else {
      document.body.style.overflow = '';
    }
  }, [isMobileOpen, onCloseMobile]);

  // Touch swipe gesture handlers
  const handleTouchStart = (e) => {
    touchStartX.current = e.touches[0].clientX;
    touchCurrentX.current = e.touches[0].clientX;
  };

  const handleTouchMove = (e) => {
    touchCurrentX.current = e.touches[0].clientX;
  };

  const handleTouchEnd = () => {
    if (touchStartX.current - touchCurrentX.current > 50) {
      onCloseMobile?.();
    }
  };

  const canAccessMentor =
    user?.role === 'ADMIN' ||
    user?.role === 'SUPER_ADMIN' ||
    ((user?.subscriptionPlan === 'MENTOR' || user?.role === 'MENTOR') && user?.subscriptionStatus === 'ACTIVE');

  const navItems = [
    { name: 'Dashboard', path: '/dashboard', icon: Home, exact: true },
    { name: 'Accounts', path: '/accounts', icon: Wallet, exact: true },
    { name: 'Trades', path: '/trades', icon: Briefcase, exact: true },
    { name: 'Analytics', path: '/analytics', icon: LineChart },
    { name: 'Log with JAHZ AI', action: 'ai-capture', icon: Sparkles },
    { name: 'New Trade', path: '/trades/new', icon: PlusCircle },
    { name: 'Rules', path: '/rules', icon: ShieldCheck },
    { name: 'Strategies', path: '/strategies', icon: Layers },
    { name: 'Calculator', path: '/risk-calculator', icon: Calculator },
    { name: 'Calendar', path: '/calendar', icon: Calendar },
    { name: 'Daily Review', path: '/daily-review', icon: CalendarCheck },
    { name: 'Weekly Review', path: '/weekly-review', icon: Compass },
    { name: 'JAHZ AI', path: '/ai', icon: Sparkles, prefix: '/ai' },
    ...(canAccessMentor
      ? [{ name: 'Mentor Workspace', path: '/mentor-workspace', icon: Users, prefix: '/mentor-workspace' }]
      : []),
    { name: 'My Academies', path: '/student-cohorts', icon: GraduationCap, prefix: '/student-cohorts' },
    { name: 'Community', path: '/community', icon: MessageSquare, prefix: '/community' },
    { name: 'Offers & Promos', path: '/promotions', icon: Tag, prefix: '/promotions' },
    { name: 'Notifications', path: '/notifications', icon: Bell },
    { name: 'Upgrade Plan', path: '/pricing', icon: Sparkles },
    { name: 'Settings', path: '/settings', icon: Settings },
    { name: 'Support', path: '/support', icon: Headphones, prefix: '/support' },
  ];

  const handleLogout = async () => {
    try {
      await logout();
      toast.success('Your session is securely closed.');
      navigate('/login', { replace: true });
    } catch (error) {
      toast.error(error.response?.data?.message || 'We couldn\'t close your session safely.');
    }
  };

  const isItemActive = (item) => {
    if (item.exact) return location.pathname === item.path;
    if (item.prefix) return location.pathname.startsWith(item.prefix);
    return location.pathname === item.path;
  };

  const renderSidebarContent = (collapsed) => (
    <div className="flex flex-col h-full overflow-y-auto hide-scrollbar select-none">
      {/* Sidebar Header & Brand */}
      <div className="px-3.5 py-4 border-b border-border flex items-center justify-between h-16 shrink-0">
        <BrandLogo to="/dashboard" size="sm" showText={!collapsed} />
        
        {/* Toggle Button for Desktop/Tablet */}
        <button
          type="button"
          onClick={toggleCollapse}
          className="hidden lg:flex items-center justify-center h-8 w-8 rounded-lg text-muted hover:text-foreground hover:bg-surface-muted transition-colors shrink-0"
          title={collapsed ? 'Expand Sidebar' : 'Collapse Sidebar'}
        >
          {collapsed ? <ChevronRight size={18} /> : <ChevronLeft size={18} />}
        </button>

        {/* Close Button for Mobile Drawer */}
        {onCloseMobile && (
          <button
            type="button"
            onClick={onCloseMobile}
            className="lg:hidden flex items-center justify-center h-8 w-8 rounded-lg text-muted hover:text-foreground hover:bg-surface-muted transition-colors shrink-0"
          >
            <X size={20} />
          </button>
        )}
      </div>

      {/* User Profile Card Header */}
      <div className={`p-3.5 border-b border-border/60 bg-surface-muted/40 ${collapsed ? 'flex justify-center p-2.5' : ''}`}>
        <div className="flex items-center gap-3">
          <div className="h-10 w-10 rounded-full bg-emerald-500/20 text-emerald-500 flex items-center justify-center overflow-hidden shrink-0 ring-2 ring-emerald-500/30">
            {user?.avatarUrl ? (
              <img src={user.avatarUrl} alt="Avatar" className="h-full w-full object-cover" />
            ) : (
              <UserIcon size={20} />
            )}
          </div>
          {!collapsed && (
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-bold text-foreground leading-snug">{user?.name || 'Trader'}</p>
              <p className="truncate text-[11px] text-muted-foreground leading-tight">{user?.email || 'trader@jahzjournals.com'}</p>
              {user?.subscriptions?.[0]?.source === 'PROMOTION' && (
                <div className="mt-1">
                  <FoundingTraderBadge 
                    subscription={user.subscriptions[0]} 
                    badgeName={user.subscriptions[0].promotion?.badge?.name || 'Founding Trader'}
                    badgeColor={user.subscriptions[0].promotion?.badge?.color || 'amber'}
                  />
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Navigation Links */}
      <nav className="flex-1 py-3 px-3 space-y-1">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = isItemActive(item);

          if (item.action === 'ai-capture') {
            const canUseAiLogging = canLogTradesWithAi(user);
            return (
              <button
                key={item.name}
                type="button"
                onClick={() => {
                  onCloseMobile?.();
                  if (!canUseAiLogging) {
                    toast.error('Logging trades with JAHZ AI is available starting on the Starter plan (50/mo). Please upgrade to unlock.');
                    navigate('/pricing');
                    return;
                  }
                  setIsAiCaptureOpen(true);
                }}
                title={collapsed ? (canUseAiLogging ? 'Log Trade with JAHZ AI' : 'Log Trade with JAHZ AI (Starter+)') : undefined}
                className={`flex items-center w-full px-3.5 py-2.5 rounded-xl transition-all duration-200 group text-left ${
                  isAiCaptureOpen
                    ? 'bg-gradient-to-r from-indigo-500/20 via-purple-500/20 to-indigo-600/20 text-indigo-600 dark:text-indigo-400 font-bold border border-indigo-500/30 shadow-xs'
                    : 'text-indigo-600 dark:text-indigo-400 hover:text-indigo-700 dark:hover:text-indigo-300 hover:bg-indigo-500/10 font-semibold'
                } ${collapsed ? 'justify-center px-2' : ''}`}
              >
                <Icon size={19} className={`shrink-0 text-indigo-600 dark:text-indigo-400 group-hover:scale-110 transition-transform ${collapsed ? '' : 'mr-3'}`} />
                {!collapsed && (
                  <span className="flex-1 flex items-center justify-between min-w-0">
                    <span className="text-sm truncate font-bold bg-gradient-to-r from-indigo-600 via-purple-600 to-indigo-600 dark:from-indigo-400 dark:via-purple-300 dark:to-indigo-300 bg-clip-text text-transparent">
                      {item.name}
                    </span>
                    <span className={`ml-1.5 px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wider rounded-md border ${
                      canUseAiLogging
                        ? 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/30'
                        : 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30'
                    }`}>
                      {canUseAiLogging ? 'AI' : 'STARTER'}
                    </span>
                  </span>
                )}
              </button>
            );
          }

          return (
            <NavLink
              key={item.name}
              to={item.path}
              title={collapsed ? item.name : undefined}
              className={
                `flex items-center px-3.5 py-2.5 rounded-xl transition-all duration-200 group ${
                  active 
                    ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 font-bold shadow-xs' 
                    : 'text-muted hover:bg-surface-muted hover:text-foreground dark:text-muted dark:hover:bg-surface-muted dark:hover:text-foreground font-medium'
                } ${collapsed ? 'justify-center px-2' : ''}`
              }
            >
              <Icon size={19} className={`shrink-0 ${collapsed ? '' : 'mr-3'}`} />
              {!collapsed && (
                <span className="flex-1 flex items-center justify-between min-w-0">
                  <span className="text-sm truncate">{item.name}</span>
                  {item.path === '/notifications' && unreadNotificationsCount > 0 ? (
                    <span className="ml-1.5 px-1.5 py-0.5 text-[10px] font-bold rounded-full bg-emerald-600 text-white">
                      {unreadNotificationsCount > 99 ? '99+' : unreadNotificationsCount}
                    </span>
                  ) : item.badge ? (
                    <span className="ml-1.5 px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wider rounded-md bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30">
                      {item.badge}
                    </span>
                  ) : null}
                </span>
              )}
            </NavLink>
          );
        })}

        {/* Admin Console Link (if admin) */}
        {user && (user.role === 'SUPER_ADMIN' || user.role === 'ADMIN') && (
          <NavLink
            to="/admin"
            title={collapsed ? 'Admin Console' : undefined}
            className={({ isActive }) =>
              `flex items-center px-3.5 py-2.5 rounded-xl transition-all duration-200 mt-4 border border-rose-500/20 bg-rose-500/5 ${
                isActive ? 'text-rose-600 dark:text-rose-400 font-bold' : 'text-rose-500/80 hover:bg-rose-500/10 hover:text-rose-500 font-medium'
              } ${collapsed ? 'justify-center px-2' : ''}`
            }
          >
            <ShieldCheck size={19} className={`shrink-0 ${collapsed ? '' : 'mr-3'}`} />
            {!collapsed && <span className="text-sm font-bold truncate">Admin Console</span>}
          </NavLink>
        )}
      </nav>

      {/* Footer & User Actions */}
      <div className="p-3 border-t border-border space-y-3 shrink-0">
        {!collapsed && <UpgradeCard compact />}

        <button
          type="button"
          onClick={handleLogout}
          title={collapsed ? 'Logout' : undefined}
          className={`flex items-center w-full px-3 py-2 rounded-xl text-xs font-bold text-muted hover:text-red-500 dark:text-muted dark:hover:text-red-400 hover:bg-red-500/10 transition-colors ${
            collapsed ? 'justify-center' : ''
          }`}
        >
          <LogOut size={18} className={`${collapsed ? '' : 'mr-2.5'}`} />
          {!collapsed && <span>Logout</span>}
        </button>

        {/* Version & App Branding at Bottom */}
        {!collapsed && (
          <div className="pt-1 px-1 text-[10px] text-muted-foreground flex justify-between items-center opacity-75 font-semibold">
            <span className="font-ethnocentric tracking-wider"><span className="text-rose-500">JAHZ</span><span className="text-emerald-500">JOURNALS</span></span>
            <span>v1.3.0</span>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <>
      {/* Permanent Desktop & Tablet Sidebar */}
      <aside 
        className={`hidden lg:flex flex-col shrink-0 bg-background border-r border-border h-full transition-all duration-300 ease-in-out ${
          isCollapsed ? 'w-20' : 'w-68'
        }`}
      >
        {renderSidebarContent(isCollapsed)}
      </aside>

      {/* Mobile Slide-Out Drawer (Width 80%, max 320px, left-side, touch swipe to close) */}
      {isMobileOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          {/* Dark Blurred Overlay Backdrop */}
          <div
            onClick={onCloseMobile}
            className="fixed inset-0 bg-black/70 backdrop-blur-md transition-opacity duration-300 ease-in-out animate-fade-in"
          />

          {/* Sliding Drawer Container */}
          <div
            onTouchStart={handleTouchStart}
            onTouchMove={handleTouchMove}
            onTouchEnd={handleTouchEnd}
            className="relative w-[80vw] max-w-[320px] h-full bg-background border-r border-border rounded-r-2xl shadow-2xl z-50 animate-slide-right flex flex-col pt-safe pb-safe"
          >
            {renderSidebarContent(false)}
          </div>
        </div>
      )}
      {/* AI Trade Capture Modal */}
      <AiTradeCaptureModal
        isOpen={isAiCaptureOpen}
        onClose={() => setIsAiCaptureOpen(false)}
        onTradeSaved={() => {
          window.dispatchEvent(new CustomEvent('trade-saved'));
          navigate('/trades');
        }}
      />
    </>
  );
};

export default Sidebar;
