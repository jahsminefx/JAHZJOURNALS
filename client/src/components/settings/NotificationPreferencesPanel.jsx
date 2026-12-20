import React, { useEffect, useState, useCallback } from 'react';
import {
  Bell,
  BellOff,
  BellRing,
  CheckCircle2,
  Clock,
  Globe,
  Laptop,
  Mail,
  Moon,
  RefreshCw,
  Save,
  Send,
  ShieldAlert,
  Smartphone,
  Trash2,
} from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../utils/api';
import { useAuth } from '../../context/useAuth';
import { CustomSelect } from '../common/CustomSelect';
import dialog from '../common/dialog/dialogService';
import {
  isPushNotificationSupported,
  getPushPermissionState,
  getPushBackendStatus,
  enablePushNotifications,
  disablePushNotifications,
  removePushDevice,
  sendTestPushNotification,
} from '../../utils/pushNotificationHelper';

const TIMEZONE_OPTIONS = [
  { value: 'UTC', label: 'UTC (Coordinated Universal Time)' },
  { value: 'America/New_York', label: 'America/New_York (New York / EST-EDT)' },
  { value: 'America/Chicago', label: 'America/Chicago (Chicago / CST-CDT)' },
  { value: 'America/Los_Angeles', label: 'America/Los_Angeles (Los Angeles / PST-PDT)' },
  { value: 'Europe/London', label: 'Europe/London (London / GMT-BST)' },
  { value: 'Europe/Berlin', label: 'Europe/Berlin (Frankfurt / CET-CEST)' },
  { value: 'Africa/Lagos', label: 'Africa/Lagos (WAT / UTC+1)' },
  { value: 'Africa/Johannesburg', label: 'Africa/Johannesburg (SAST / UTC+2)' },
  { value: 'Asia/Dubai', label: 'Asia/Dubai (GST / UTC+4)' },
  { value: 'Asia/Singapore', label: 'Asia/Singapore (SGT / UTC+8)' },
  { value: 'Asia/Tokyo', label: 'Asia/Tokyo (JST / UTC+9)' },
  { value: 'Australia/Sydney', label: 'Australia/Sydney (AEST-AEDT)' },
];

const DIGEST_OPTIONS = [
  { value: 'IMMEDIATE', label: 'Immediate (deliver alerts as events happen)' },
  { value: 'DAILY_DIGEST', label: 'Daily Summary Preference' },
  { value: 'WEEKLY_DIGEST', label: 'Weekly Summary Preference' },
];

const WEEKDAY_OPTIONS = [
  { value: '0', label: 'Sunday' },
  { value: '1', label: 'Monday' },
  { value: '2', label: 'Tuesday' },
  { value: '3', label: 'Wednesday' },
  { value: '4', label: 'Thursday' },
  { value: '5', label: 'Friday' },
  { value: '6', label: 'Saturday' },
];

const TRADING_DAY_BUTTONS = [
  { day: 1, short: 'Mon', label: 'Monday' },
  { day: 2, short: 'Tue', label: 'Tuesday' },
  { day: 3, short: 'Wed', label: 'Wednesday' },
  { day: 4, short: 'Thu', label: 'Thursday' },
  { day: 5, short: 'Fri', label: 'Friday' },
  { day: 6, short: 'Sat', label: 'Saturday' },
  { day: 0, short: 'Sun', label: 'Sunday' },
];

const DEFAULT_TRADING_DAYS = [1, 2, 3, 4, 5];

const LEAD_TIME_OPTIONS = [
  { value: '5', label: '5 minutes before' },
  { value: '15', label: '15 minutes before' },
  { value: '30', label: '30 minutes before' },
  { value: '60', label: '60 minutes before' },
];

const CATEGORY_ORDER = [
  {
    key: 'review_reminders',
    section: 'CORE',
    label: 'Review & Journal Reminders',
    description: 'Daily journal check-in (only when unlogged), weekly review reminders, and incomplete trades.',
  },
  {
    key: 'ai_analysis',
    section: 'CORE',
    label: 'JAHZ AI & Analysis Updates',
    description: 'Trade extraction status, AI Trade Review, Weekly AI Coach, Vision analysis, and Edge Finder.',
  },
  {
    key: 'prop_firm_risk',
    section: 'CORE',
    label: 'Prop-Firm & Risk Alerts',
    description: 'Daily loss buffer warnings, max drawdown alerts, rule violations, milestones, and payout updates.',
  },
  {
    key: 'economic_calendar',
    section: 'CORE',
    label: 'Economic Calendar Alerts',
    description: 'High-impact upcoming releases, optional actual releases, and schedule revision notices.',
  },
  {
    key: 'account_transactions',
    section: 'CORE',
    label: 'Account & Transaction Alerts',
    description: 'In-app cash-flow confirmations, broker cash-flow imports, and cloud sync connection alerts.',
  },
  {
    key: 'security_billing_support',
    section: 'CORE',
    label: 'Security, Billing & Support',
    description: 'New sign-ins, password changes, subscription payments, support replies, and service status.',
  },
  {
    key: 'cohort_announcements',
    section: 'COHORT',
    label: 'Cohort Announcements & Resources',
    description: 'Published Academy announcements, shared setups/lessons, and session schedule updates.',
  },
  {
    key: 'cohort_assignments',
    section: 'COHORT',
    label: 'Cohort Assignments',
    description: 'New published assignments and material assignment updates (instructions, due date, resources).',
  },
  {
    key: 'cohort_feedback',
    section: 'COHORT',
    label: 'Mentor Feedback & Coaching Reviews',
    description: 'Feedback on shared trades or assignments, coaching summaries, and student feedback replies.',
  },
  {
    key: 'cohort_messages',
    section: 'COHORT',
    label: 'Direct Mentor & Student Messages',
    description: 'Private 1-on-1 coaching messages inside your active Academy cohort.',
  },
  {
    key: 'cohort_discussions',
    section: 'COHORT',
    label: 'Cohort Discussions',
    description: 'Discussion posts, pinned prompts, enabled replies, direct replies, and moderation notices.',
  },
  {
    key: 'cohort_mentor_activity',
    section: 'COHORT',
    label: 'Mentor Roster, Trade Shares & Submissions',
    description: 'Student shared trades, assignment submissions, and cohort join/leave alerts for mentors.',
  },
  {
    key: 'community',
    section: 'CORE',
    label: 'Community Replies & Mentions',
    description: 'Replies to your Community posts and direct @username mentions. Never sent for every new post.',
  },
  {
    key: 'community_moderation',
    section: 'CORE',
    label: 'Community Safety & Moderation Updates',
    description: 'Updates on moderation actions affecting your content or reports you submitted.',
  },
  {
    key: 'admin_operations',
    section: 'ADMIN_OPS',
    label: 'Super Admin & Platform Operations',
    description: 'New trader signups, paid subscriptions, payment failures, support tickets, bug reports, and feature requests.',
  },
  {
    key: 'marketing_updates',
    section: 'CORE',
    label: 'Marketing & Product Updates (Opt-In)',
    description: 'New feature releases, trading guides, and promotional offers. Disabled unless you opt in.',
    isOptIn: true,
  },
];

const NotificationPreferencesPanel = () => {
  const { user } = useAuth();
  const isStaff = ['SUPER_ADMIN', 'ADMIN', 'SUPPORT'].includes(user?.role);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [pushLoading, setPushLoading] = useState(false);
  const [testLoading, setTestLoading] = useState(false);
  const [removingSubId, setRemovingSubId] = useState(null);

  const [prefs, setPrefs] = useState(null);
  const [pushPermission, setPushPermission] = useState('default');
  const [pushStatus, setPushStatus] = useState({ subscribed: false, count: 0, subscriptions: [] });

  const loadAll = useCallback(async () => {
    try {
      setLoading(true);
      const [prefRes, perm, status] = await Promise.all([
        api.get('/notifications/preferences'),
        getPushPermissionState(),
        getPushBackendStatus(),
      ]);
      setPrefs(prefRes.data?.preferences || null);
      setPushPermission(perm);
      setPushStatus(status);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not load notification preferences.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleCategoryChannelToggle = (catKey, channelKey) => {
    setPrefs((prev) => {
      if (!prev) return prev;
      if (catKey === 'marketing_updates' && !prev.marketingUpdatesEnabled) {
        return prev;
      }
      const curCat = prev.categoryPreferences?.[catKey] || {
        inApp: true,
        push: true,
        email: false,
      };
      return {
        ...prev,
        categoryPreferences: {
          ...prev.categoryPreferences,
          [catKey]: {
            ...curCat,
            [channelKey]: !curCat[channelKey],
          },
        },
      };
    });
  };

  const handleMarketingOptInToggle = () => {
    setPrefs((prev) => {
      if (!prev) return prev;
      const next = !prev.marketingUpdatesEnabled;
      return {
        ...prev,
        marketingUpdatesEnabled: next,
        categoryPreferences: {
          ...prev.categoryPreferences,
          marketing_updates: next
            ? {
                inApp: prev.categoryPreferences?.marketing_updates?.inApp || true,
                push: prev.categoryPreferences?.marketing_updates?.push || true,
                email: prev.categoryPreferences?.marketing_updates?.email || true,
              }
            : { inApp: false, push: false, email: false },
        },
      };
    });
  };

  const toggleDailyReminderDay = (dayNum) => {
    setPrefs((prev) => {
      if (!prev) return prev;
      const current = Array.isArray(prev.dailyReminderDays)
        ? prev.dailyReminderDays
        : DEFAULT_TRADING_DAYS;
      const exists = current.includes(dayNum);
      const next = exists
        ? current.filter((d) => d !== dayNum)
        : [...current, dayNum].sort((a, b) => a - b);
      return { ...prev, dailyReminderDays: next };
    });
  };

  const resetForexDefaultDays = () => {
    setPrefs((prev) => (prev ? { ...prev, dailyReminderDays: [...DEFAULT_TRADING_DAYS] } : prev));
  };

  const handleSave = async () => {
    if (!prefs) return;
    try {
      setSaving(true);
      const res = await api.put('/notifications/preferences', {
        timezone: prefs.timezone,
        quietHoursEnabled: prefs.quietHoursEnabled,
        quietHoursStart: prefs.quietHoursStart,
        quietHoursEnd: prefs.quietHoursEnd,
        digestFrequency: prefs.digestFrequency,
        dailyReminderEnabled: Boolean(prefs.dailyReminderEnabled),
        dailyReminderTime: prefs.dailyReminderTime,
        dailyReminderDays: Array.isArray(prefs.dailyReminderDays)
          ? prefs.dailyReminderDays
          : DEFAULT_TRADING_DAYS,
        sundayPlanningReminderEnabled: Boolean(prefs.sundayPlanningReminderEnabled),
        sundayPlanningReminderTime: prefs.sundayPlanningReminderTime || '18:00',
        weeklyReviewDay: Number(prefs.weeklyReviewDay),
        weeklyReviewTime: prefs.weeklyReviewTime,
        maxDailyPushCount: Number(prefs.maxDailyPushCount),
        calendarAlertsEnabled: prefs.calendarAlertsEnabled,
        calendarLeadTimeMinutes: Number(prefs.calendarLeadTimeMinutes),
        marketingUpdatesEnabled: prefs.marketingUpdatesEnabled,
        categoryPreferences: prefs.categoryPreferences,
      });
      if (res.data?.preferences) {
        setPrefs(res.data.preferences);
      }
      toast.success('Notification preferences saved.');
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to save notification preferences.');
    } finally {
      setSaving(false);
    }
  };

  const handleEnableBrowserPush = async () => {
    try {
      setPushLoading(true);
      await enablePushNotifications();
      const [perm, status] = await Promise.all([getPushPermissionState(), getPushBackendStatus()]);
      setPushPermission(perm);
      setPushStatus(status);
      toast.success('Push notifications enabled for this browser.');
    } catch (err) {
      const perm = await getPushPermissionState();
      setPushPermission(perm);
      toast.error(err.message || 'Could not enable browser push notifications.');
    } finally {
      setPushLoading(false);
    }
  };

  const handleDisableThisBrowserPush = async () => {
    const confirmed = await dialog.confirm({
      title: 'Disconnect This Browser',
      message: 'This device will stop receiving browser push notifications until you re-enable them here.',
      confirmText: 'Disconnect Device',
      cancelText: 'Keep Enabled',
      variant: 'warning',
    });
    if (!confirmed) return;

    try {
      setPushLoading(true);
      await disablePushNotifications();
      const status = await getPushBackendStatus();
      setPushStatus(status);
      toast.success('Browser push disabled for this device.');
    } catch {
      toast.error('Failed to disconnect browser push subscription.');
    } finally {
      setPushLoading(false);
    }
  };

  const handleRemoveDevice = async (sub) => {
    const confirmed = await dialog.confirm({
      title: 'Remove Registered Device',
      message: `Remove "${sub.deviceLabel || 'this device'}" from receiving JAHZJOURNALS push notifications?`,
      confirmText: 'Remove Device',
      cancelText: 'Cancel',
      variant: 'danger',
    });
    if (!confirmed) return;

    try {
      setRemovingSubId(sub.id);
      await removePushDevice(sub.id);
      const status = await getPushBackendStatus();
      setPushStatus(status);
      toast.success('Device removed.');
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to remove device subscription.');
    } finally {
      setRemovingSubId(null);
    }
  };

  const handleSendTest = async () => {
    try {
      setTestLoading(true);
      const res = await sendTestPushNotification();
      toast.success(res.message || 'Test push notification dispatched.');
    } catch (err) {
      toast.error(err.response?.data?.message || err.message || 'Test push failed.');
    } finally {
      setTestLoading(false);
    }
  };

  if (loading || !prefs) {
    return (
      <div className="rounded-2xl border border-border bg-surface p-6 text-sm text-muted">
        Loading notification preferences...
      </div>
    );
  }

  const browserSupported = isPushNotificationSupported();
  const tzOptions = TIMEZONE_OPTIONS.some((o) => o.value === prefs.timezone)
    ? TIMEZONE_OPTIONS
    : [{ value: prefs.timezone || 'UTC', label: prefs.timezone || 'UTC' }, ...TIMEZONE_OPTIONS];

  return (
    <div className="space-y-6">
      {/* 1. Browser Push & Multi-Device Management */}
      <section className="rounded-2xl border border-border bg-surface p-5 sm:p-6 shadow-sm space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-border pb-4">
          <div className="flex items-start gap-3">
            <div className="p-2.5 rounded-xl bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/20">
              <BellRing size={20} />
            </div>
            <div>
              <h3 className="text-base font-bold text-foreground">Browser Push & Registered Devices</h3>
              <p className="text-xs text-muted mt-0.5 leading-relaxed">
                Receive lock-screen-safe alerts across desktop and mobile without exposing financial figures.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {browserSupported && pushPermission !== 'denied' && (
              <>
                <button
                  type="button"
                  onClick={handleEnableBrowserPush}
                  disabled={pushLoading}
                  className="min-h-[44px] sm:min-h-[36px] inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 px-3.5 py-2 text-xs font-bold text-white transition disabled:opacity-60"
                >
                  <Bell size={14} />
                  <span>{pushStatus.subscribed ? 'Sync This Device' : 'Enable Browser Push'}</span>
                </button>
                {pushStatus.subscribed && (
                  <>
                    <button
                      type="button"
                      onClick={handleSendTest}
                      disabled={testLoading}
                      className="min-h-[44px] sm:min-h-[36px] inline-flex items-center gap-1.5 rounded-xl border border-border bg-surface-muted hover:bg-surface px-3.5 py-2 text-xs font-semibold text-foreground transition disabled:opacity-60"
                    >
                      <Send size={13} />
                      <span>{testLoading ? 'Sending...' : 'Send Test'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleDisableThisBrowserPush}
                      disabled={pushLoading}
                      className="min-h-[44px] sm:min-h-[36px] inline-flex items-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 px-3.5 py-2 text-xs font-semibold text-rose-700 dark:text-rose-400 transition disabled:opacity-60"
                    >
                      <BellOff size={13} />
                      <span>Disconnect</span>
                    </button>
                  </>
                )}
              </>
            )}
          </div>
        </div>

        {/* Calm explanation if permission was denied */}
        {pushPermission === 'denied' && (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs leading-relaxed text-amber-950 dark:text-amber-200 space-y-2">
            <div className="flex items-center gap-2 font-bold">
              <ShieldAlert size={16} className="text-amber-700 dark:text-amber-400 shrink-0" />
              <span>Browser notifications are currently blocked on this device</span>
            </div>
            <p>
              JAHZJOURNALS respects your browser choice and will not pop up permission prompts again. You will still see all alerts in your In-App Notification Center.
            </p>
            <p className="text-[11px] opacity-90">
              To re-enable manually: open the lock/site-settings icon in your browser address bar, set Notifications to <strong>Allow</strong>, reload the page, and click Refresh Status below.
            </p>
            <button
              type="button"
              onClick={loadAll}
              className="min-h-[44px] sm:min-h-[32px] inline-flex items-center gap-1.5 rounded-lg border border-amber-600/30 bg-amber-500/10 px-3 py-2 sm:py-1.5 text-xs sm:text-[11px] font-bold hover:bg-amber-500/20 transition"
            >
              <RefreshCw size={12} />
              <span>Refresh Permission Status</span>
            </button>
          </div>
        )}

        {!browserSupported && (
          <div className="rounded-xl border border-border bg-surface-muted/60 p-3.5 text-xs text-muted">
            Web Push notifications are unavailable in this browser environment. In-App Notification Center and optional email alerts remain available.
          </div>
        )}

        {/* Registered Push Devices List */}
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-muted">
            <span>Connected Push Devices ({pushStatus.subscriptions?.length || 0})</span>
            <span className="inline-flex items-center gap-1 text-[11px]">
              <CheckCircle2 size={12} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span>Multi-device supported (single in-app record per alert)</span>
            </span>
          </div>

          {Array.isArray(pushStatus.subscriptions) && pushStatus.subscriptions.length > 0 ? (
            <div className="grid gap-2.5 sm:grid-cols-2">
              {pushStatus.subscriptions.map((sub) => {
                const isMobile = /iphone|ipad|android/i.test(sub.userAgent || sub.deviceLabel || '');
                return (
                  <div
                    key={sub.id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-border bg-surface-muted/50 px-3.5 py-2.5 text-xs"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="p-2 rounded-lg bg-surface border border-border text-muted shrink-0">
                        {isMobile ? <Smartphone size={15} /> : <Laptop size={15} />}
                      </div>
                      <div className="min-w-0">
                        <p className="font-semibold text-foreground truncate">
                          {sub.deviceLabel || 'Registered Browser'}
                        </p>
                        <p className="text-[11px] text-muted truncate">
                          {sub.endpointHost || 'Push Service'}{' '}
                          {sub.lastSuccessAt
                            ? `• Last active ${new Date(sub.lastSuccessAt).toLocaleDateString()}`
                            : ''}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemoveDevice(sub)}
                      disabled={removingSubId === sub.id}
                      className="p-1.5 rounded-lg text-muted hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-500/10 transition shrink-0"
                      aria-label="Remove device"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="text-xs text-muted py-2">
              No devices registered for push notifications yet.
            </p>
          )}
        </div>
      </section>

      {/* 2. Quiet Hours, Timezone & Delivery Schedule */}
      <section className="rounded-2xl border border-border bg-surface p-5 sm:p-6 shadow-sm space-y-5">
        <div className="flex items-start gap-3 border-b border-border pb-4">
          <div className="p-2.5 rounded-xl bg-indigo-500/10 text-indigo-700 dark:text-indigo-400 border border-indigo-500/20">
            <Moon size={20} />
          </div>
          <div>
            <h3 className="text-base font-bold text-foreground">Quiet Hours, Timezone & Schedule</h3>
            <p className="text-xs text-muted mt-0.5 leading-relaxed">
              Control when browser pushes stay silent, your reminder schedule, and economic alert lead time.
            </p>
          </div>
        </div>

        <div className="grid gap-4 md:grid-cols-2 min-w-0">
          <div className="min-w-0">
            <label className="block text-xs font-bold uppercase tracking-wider text-foreground mb-1.5">
              <span className="inline-flex items-center gap-1.5">
                <Globe size={13} /> Timezone (IANA)
              </span>
            </label>
            <CustomSelect
              value={prefs.timezone || 'UTC'}
              onChange={(val) => setPrefs((p) => ({ ...p, timezone: val }))}
              options={tzOptions}
              aria-label="Timezone"
            />
          </div>

          <div className="min-w-0">
            <label className="block text-xs font-bold uppercase tracking-wider text-foreground mb-1.5">
              Digest Delivery Mode
            </label>
            <CustomSelect
              value={prefs.digestFrequency || 'IMMEDIATE'}
              onChange={(val) => setPrefs((p) => ({ ...p, digestFrequency: val }))}
              options={DIGEST_OPTIONS}
              aria-label="Digest Delivery Mode"
            />
          </div>
        </div>

        {/* Quiet Hours controls */}
        <div className="rounded-xl border border-border bg-surface-muted/40 p-4 space-y-3">
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-semibold text-foreground">Enable Quiet Hours for Push Alerts</p>
              <p className="text-xs text-muted max-w-3xl leading-relaxed">
                Suppresses non-critical push alerts during sleeping hours in your timezone. Scheduled daily & Sunday reminders falling inside quiet hours are skipped without delayed catch-up.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={Boolean(prefs.quietHoursEnabled)}
              onClick={() => setPrefs((p) => ({ ...p, quietHoursEnabled: !p.quietHoursEnabled }))}
              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                prefs.quietHoursEnabled ? 'bg-emerald-600' : 'bg-slate-400 dark:bg-slate-600'
              }`}
            >
              <span
                className={`inline-block h-4 w-4 transform rounded-full bg-white transition ${
                  prefs.quietHoursEnabled ? 'translate-x-6' : 'translate-x-1'
                }`}
              />
            </button>
          </div>

          {prefs.quietHoursEnabled && (
            <div className="grid gap-4 sm:grid-cols-2 pt-2 border-t border-border/60">
              <label className="block text-xs font-semibold text-foreground">
                Quiet Start (24h HH:MM)
                <input
                  type="time"
                  value={prefs.quietHoursStart || '22:00'}
                  onChange={(e) => setPrefs((p) => ({ ...p, quietHoursStart: e.target.value }))}
                  className="mt-1.5 block w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm text-foreground outline-none focus:border-emerald-500"
                />
              </label>
              <label className="block text-xs font-semibold text-foreground">
                Quiet End (24h HH:MM)
                <input
                  type="time"
                  value={prefs.quietHoursEnd || '07:00'}
                  onChange={(e) => setPrefs((p) => ({ ...p, quietHoursEnd: e.target.value }))}
                  className="mt-1.5 block w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm text-foreground outline-none focus:border-emerald-500"
                />
              </label>
            </div>
          )}
        </div>

        {/* Daily Trading Reminder Schedule (Mon-Fri Default, Timezone-Aware) */}
        <div className="rounded-xl border border-border bg-surface-muted/40 p-4 space-y-4">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="text-sm font-semibold text-foreground">Daily Trading Sanctuary Reminder</p>
              <p className="text-xs text-muted mt-0.5 max-w-3xl leading-relaxed">
                Sends once at your chosen local time in <span className="font-semibold text-foreground">{prefs.timezone || 'UTC'}</span> only when you have not logged a trade or daily review yet. Defaults to Monday–Friday trading days; weekends are off by default.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-label="Enable daily trading reminder"
              aria-checked={prefs.dailyReminderEnabled !== false}
              onClick={() =>
                setPrefs((p) => ({ ...p, dailyReminderEnabled: p.dailyReminderEnabled === false }))
              }
              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                prefs.dailyReminderEnabled !== false ? 'bg-emerald-600' : 'bg-slate-400 dark:bg-slate-600'
              }`}
            >
              <span
                className={`inline-block h-4 w-4 transform rounded-full bg-white transition ${
                  prefs.dailyReminderEnabled !== false ? 'translate-x-6' : 'translate-x-1'
                }`}
              />
            </button>
          </div>

          <div className="grid gap-4 sm:grid-cols-[200px_1fr] pt-2 border-t border-border/60 items-start min-w-0">
            <label className="block text-xs font-semibold text-foreground min-w-0">
              <span className="inline-flex items-center gap-1">
                <Clock size={12} /> Preferred Reminder Time
              </span>
              <input
                type="time"
                disabled={prefs.dailyReminderEnabled === false}
                value={prefs.dailyReminderTime || '08:00'}
                onChange={(e) => setPrefs((p) => ({ ...p, dailyReminderTime: e.target.value }))}
                className="mt-1.5 block w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm text-foreground outline-none focus:border-emerald-500 disabled:opacity-50"
              />
            </label>

            <div className="min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                <span className="text-xs font-semibold text-foreground">Active Reminder Days</span>
                <button
                  type="button"
                  onClick={resetForexDefaultDays}
                  className="min-h-[44px] sm:min-h-0 px-2 -mx-2 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 hover:underline"
                >
                  Mon–Fri Default
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {TRADING_DAY_BUTTONS.map((d) => {
                  const activeDays = Array.isArray(prefs.dailyReminderDays)
                    ? prefs.dailyReminderDays
                    : DEFAULT_TRADING_DAYS;
                  const isActive = activeDays.includes(d.day);
                  return (
                    <button
                      key={d.day}
                      type="button"
                      disabled={prefs.dailyReminderEnabled === false}
                      aria-pressed={isActive}
                      aria-label={`Toggle ${d.label} reminder`}
                      onClick={() => toggleDailyReminderDay(d.day)}
                      className={`min-h-[44px] sm:min-h-[34px] min-w-[44px] sm:min-w-0 px-3 sm:px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition disabled:opacity-50 ${
                        isActive
                          ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                          : 'bg-surface text-muted border-border hover:text-foreground hover:border-slate-400 dark:hover:border-slate-500'
                      }`}
                    >
                      {d.short}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        {/* Optional Sunday Weekly-Planning Reminder (Opt-in, Disabled by Default) */}
        <div className="rounded-xl border border-border bg-surface-muted/40 p-4 space-y-3">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="text-sm font-semibold text-foreground">
                Sunday Weekly-Planning Reminder (Optional Opt-In)
              </p>
              <p className="text-xs text-muted mt-0.5 max-w-3xl leading-relaxed">
                &ldquo;Plan your trading week — Review last week and prepare your rules for the week ahead.&rdquo; Personal self-review reminder only (disabled by default; not a trading signal or financial advice).
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-label="Enable Sunday weekly planning reminder"
              aria-checked={Boolean(prefs.sundayPlanningReminderEnabled)}
              onClick={() =>
                setPrefs((p) => ({
                  ...p,
                  sundayPlanningReminderEnabled: !p.sundayPlanningReminderEnabled,
                }))
              }
              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                prefs.sundayPlanningReminderEnabled ? 'bg-emerald-600' : 'bg-slate-400 dark:bg-slate-600'
              }`}
            >
              <span
                className={`inline-block h-4 w-4 transform rounded-full bg-white transition ${
                  prefs.sundayPlanningReminderEnabled ? 'translate-x-6' : 'translate-x-1'
                }`}
              />
            </button>
          </div>

          {prefs.sundayPlanningReminderEnabled && (
            <div className="grid gap-4 sm:grid-cols-2 pt-2 border-t border-border/60">
              <label className="block text-xs font-semibold text-foreground">
                Sunday Planning Time (24h HH:MM)
                <input
                  type="time"
                  value={prefs.sundayPlanningReminderTime || '18:00'}
                  onChange={(e) =>
                    setPrefs((p) => ({ ...p, sundayPlanningReminderTime: e.target.value }))
                  }
                  className="mt-1.5 block w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm text-foreground outline-none focus:border-emerald-500"
                />
              </label>
            </div>
          )}
        </div>

        {/* Weekly Performance Review schedule */}
        <div className="grid gap-4 sm:grid-cols-2 min-w-0">
          <div className="min-w-0">
            <label className="block text-xs font-semibold text-foreground mb-1.5">
              Weekly Review Day
            </label>
            <CustomSelect
              value={String(prefs.weeklyReviewDay ?? 5)}
              onChange={(val) => setPrefs((p) => ({ ...p, weeklyReviewDay: Number(val) }))}
              options={WEEKDAY_OPTIONS}
              aria-label="Weekly Review Day"
            />
          </div>

          <label className="block text-xs font-semibold text-foreground min-w-0">
            Weekly Review Time
            <input
              type="time"
              value={prefs.weeklyReviewTime || '18:00'}
              onChange={(e) => setPrefs((p) => ({ ...p, weeklyReviewTime: e.target.value }))}
              className="mt-1.5 block w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm text-foreground outline-none focus:border-emerald-500"
            />
          </label>
        </div>

        {/* High-impact calendar master & lead time */}
        <div className="rounded-xl border border-border bg-surface-muted/40 p-4 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-foreground">High-Impact Economic Calendar Alerts</p>
              <p className="text-xs text-muted max-w-3xl leading-relaxed">
                Monitors your selected currencies and watchlist pairs. Feed delivery depends on upstream calendar updates and is not real-time broker data.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <div className="w-full sm:w-44 min-w-0">
                <CustomSelect
                  value={String(prefs.calendarLeadTimeMinutes ?? 15)}
                  onChange={(val) =>
                    setPrefs((p) => ({ ...p, calendarLeadTimeMinutes: Number(val) }))
                  }
                  options={LEAD_TIME_OPTIONS}
                  aria-label="Economic alert lead time"
                  disabled={!prefs.calendarAlertsEnabled}
                />
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={Boolean(prefs.calendarAlertsEnabled)}
                onClick={() =>
                  setPrefs((p) => ({ ...p, calendarAlertsEnabled: !p.calendarAlertsEnabled }))
                }
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                  prefs.calendarAlertsEnabled ? 'bg-emerald-600' : 'bg-slate-400 dark:bg-slate-600'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white transition ${
                    prefs.calendarAlertsEnabled ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* 3. Versioned Per-Category & Per-Channel Preference Matrix */}
      <section className="rounded-2xl border border-border bg-surface p-5 sm:p-6 shadow-sm space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-border pb-4">
          <div>
            <h3 className="text-base font-bold text-foreground">Category & Channel Controls</h3>
            <p className="text-xs text-muted mt-0.5">
              Choose In-App, Browser Push, and Email delivery independently for each notification category.
            </p>
          </div>
          <span className="text-[11px] font-mono text-muted">Schema v{prefs.schemaVersion || 3}</span>
        </div>

        {/* Strict Explicit Marketing Opt-In Banner */}
        <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <p className="text-sm font-bold text-foreground">Opt in to Marketing & Product Updates</p>
            <p className="text-xs text-muted mt-0.5">
              Disabled by default. Enable only if you want new feature launches, blog guides, and promotional announcements.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={Boolean(prefs.marketingUpdatesEnabled)}
            onClick={handleMarketingOptInToggle}
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
              prefs.marketingUpdatesEnabled ? 'bg-emerald-600' : 'bg-slate-400 dark:bg-slate-600'
            }`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full bg-white transition ${
                prefs.marketingUpdatesEnabled ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </button>
        </div>

        {/* Category rows (responsive flex cards on mobile, aligned table grid on desktop) */}
        {[
          {
            id: 'CORE',
            heading: 'Trading Journal, AI & Account Categories',
            subtitle: null,
            items: CATEGORY_ORDER.filter((c) => c.section === 'CORE'),
          },
          {
            id: 'COHORT',
            heading: 'Academy & Cohort Notification Controls',
            subtitle:
              'In-app cohort notifications start enabled. Browser push alerts are opt-in and always honor your browser permission and quiet hours.',
            items: CATEGORY_ORDER.filter((c) => c.section === 'COHORT'),
          },
          ...(isStaff
            ? [
                {
                  id: 'ADMIN_OPS',
                  heading: 'Super Admin & Staff Operations',
                  subtitle:
                    'Platform signups, subscriptions, payment failures, support tickets, bug reports, and feature requests. Kept isolated from your personal trader daily push allowance.',
                  items: CATEGORY_ORDER.filter((c) => c.section === 'ADMIN_OPS'),
                },
              ]
            : []),
        ].map((group) => (
          <div key={group.id} className="space-y-2.5">
            <div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-foreground">
                {group.heading}
              </h4>
              {group.subtitle && (
                <p className="text-xs text-muted mt-0.5">{group.subtitle}</p>
              )}
            </div>

            <div className="divide-y divide-border rounded-xl border border-border overflow-hidden">
              <div className="hidden md:grid md:grid-cols-[1fr_90px_90px_90px] bg-surface-muted/70 px-4 py-2.5 text-[11px] font-bold uppercase tracking-wider text-muted">
                <span>Notification Category</span>
                <span className="text-center">In-App</span>
                <span className="text-center">Push</span>
                <span className="text-center">Email</span>
              </div>

              {group.items.map((cat) => {
                const defaultInApp = true;
                const defaultPush = cat.section === 'COHORT' ? false : true;
                const state = prefs.categoryPreferences?.[cat.key] || {
                  inApp: cat.isOptIn ? false : defaultInApp,
                  push: cat.isOptIn ? false : defaultPush,
                  email: false,
                };
                const isLockedOff = Boolean(cat.isOptIn && !prefs.marketingUpdatesEnabled);

                return (
                  <div
                    key={cat.key}
                    className="grid grid-cols-1 md:grid-cols-[1fr_90px_90px_90px] gap-3 items-center px-4 py-3.5 bg-surface hover:bg-surface-muted/30 transition"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-foreground">{cat.label}</p>
                      <p className="text-xs text-muted mt-0.5 max-w-3xl leading-relaxed">{cat.description}</p>
                    </div>

                    {(['inApp', 'push', 'email']).map((ch) => {
                      const labels = { inApp: 'In-App', push: 'Push', email: 'Email' };
                      const checked = Boolean(state[ch]);
                      return (
                        <div key={ch} className="flex md:justify-center items-center justify-between gap-2">
                          <span className="md:hidden text-xs font-medium text-muted flex items-center gap-1.5">
                            {ch === 'email' ? <Mail size={12} /> : <Bell size={12} />}
                            {labels[ch]}
                          </span>
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={isLockedOff}
                            onChange={() => handleCategoryChannelToggle(cat.key, ch)}
                            aria-label={`${cat.label} ${labels[ch]}`}
                            className="h-4 w-4 rounded border-border accent-emerald-600 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                          />
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </div>
        ))}

        <div className="flex justify-end pt-2">
          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="min-h-[44px] w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 px-5 py-2.5 text-sm font-bold text-white shadow-sm transition disabled:opacity-60"
          >
            <Save size={15} />
            <span>{saving ? 'Saving Preferences...' : 'Save Notification Preferences'}</span>
          </button>
        </div>
      </section>
    </div>
  );
};

export default NotificationPreferencesPanel;
