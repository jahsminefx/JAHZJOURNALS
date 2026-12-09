import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Bell,
  CheckCheck,
  MessageSquare,
  Sparkles,
  AlertTriangle,
  Info,
  Trash2,
  ExternalLink,
  Archive,
  ArchiveRestore,
  ChevronLeft,
  ChevronRight,
  Search,
  MailOpen,
  Settings as SettingsIcon,
  X,
  Send,
  User,
  ShieldCheck,
  Paperclip,
  Clock,
  BookOpen,
} from 'lucide-react';
import api from '../utils/api';
import toast from 'react-hot-toast';
import { useAuth } from '../context/useAuth';
import { CustomSelect } from '../components/common/CustomSelect';
import dialog from '../components/common/dialog/dialogService';
import { resolveSafeRedirectPath } from '../utils/safeRedirect';

const resolveNotificationTargetUrl = (notif = {}, user = null) => {
  const isMentor = user?.role === 'MENTOR' || user?.subscriptionPlan === 'MENTOR';
  const rawUrl = String(notif.actionUrl || '').trim();

  if (rawUrl && rawUrl !== '/notifications') {
    if (rawUrl === '/mentors/groups') return '/mentor-workspace';
    return rawUrl;
  }

  const title = String(notif.title || '').toLowerCase();
  const message = String(notif.message || '').toLowerCase();
  const category = String(notif.category || '').toUpperCase();

  if (title.includes('direct message') || title.includes('new message')) {
    return isMentor ? '/mentor-workspace?tab=messages' : '/student-cohorts?tab=chat';
  }
  if (title.includes('mentor trade shared') || message.includes('shared a ') || message.includes('breakdown with your academy')) {
    return '/student-cohorts?tab=trade_shares';
  }
  if (title.includes('announcement')) {
    return '/student-cohorts?tab=announcements';
  }
  if (title.includes('feedback on your trade') || title.includes('mentor risk warning') || title.includes('coaching summary')) {
    return '/student-cohorts?tab=my_reviews';
  }
  if (title.includes('student replied to feedback') || category === 'STUDENT_REPLY') {
    return '/mentor-workspace?tab=roster';
  }
  if (title.includes('assignment submitted') || category === 'SUBMISSION') {
    return '/mentor-workspace?tab=roster';
  }
  if (title.includes('assignment') || category === 'ASSIGNMENT' || category === 'ASSIGNMENT_REVIEW') {
    return '/student-cohorts?tab=assignments';
  }
  if (
    title.includes('student enrolled') ||
    title.includes('accepted invitation') ||
    title.includes('student left cohort')
  ) {
    return '/mentor-workspace?tab=roster';
  }
  if (title.includes('academy invitation') || title.includes('invited you to join') || title.includes('academy membership')) {
    return '/student-cohorts';
  }
  if (category === 'MENTOR_UPDATE') {
    return isMentor ? '/mentor-workspace' : '/student-cohorts';
  }
  if (category.includes('SUPPORT') || title.includes('support')) {
    return '/support';
  }
  if (category === 'AI_COACH' || title.includes('ai')) {
    return '/ai';
  }
  if (category === 'RISK_WARNING' || title.includes('drawdown') || title.includes('risk')) {
    return '/accounts';
  }
  if (title.includes('promotion') || title.includes('offer')) {
    return '/promotions';
  }
  if (title.includes('trade')) {
    return '/trades';
  }
  return '/dashboard';
};

const PREF_CATEGORY_FILTER_OPTIONS = [
  { value: 'ALL', label: 'All Categories' },
  { value: 'review_reminders', label: 'Review & Journal' },
  { value: 'ai_analysis', label: 'JAHZ AI & Analysis' },
  { value: 'prop_firm_risk', label: 'Prop-Firm & Risk' },
  { value: 'economic_calendar', label: 'Economic Calendar' },
  { value: 'account_transactions', label: 'Accounts & Sync' },
  { value: 'security_billing_support', label: 'Security, Billing & Support' },
  { value: 'cohort_announcements', label: 'Cohort Announcements' },
  { value: 'cohort_assignments', label: 'Cohort Assignments' },
  { value: 'cohort_feedback', label: 'Cohort Feedback' },
  { value: 'cohort_messages', label: 'Cohort Direct Messages' },
  { value: 'cohort_discussions', label: 'Cohort Discussions' },
  { value: 'cohort_mentor_activity', label: 'Cohort Mentor Activity' },
  { value: 'marketing_updates', label: 'Marketing & Guides' },
];

const emitUnreadSync = (nextUnread) => {
  window.dispatchEvent(
    new CustomEvent('jahzjournal:notifications-updated', {
      detail: { unreadCount: nextUnread },
    })
  );
};

const Notifications = () => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);

  const [activeTab, setActiveTab] = useState('ACTIVE'); // 'ACTIVE' | 'UNREAD' | 'ARCHIVED'
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  // Chat Thread Modal State
  const [selectedThreadId, setSelectedThreadId] = useState(null);
  const [threadDetails, setThreadDetails] = useState(null);
  const [loadingThread, setLoadingThread] = useState(false);
  const [userReplyText, setUserReplyText] = useState('');
  const [sendingUserReply, setSendingUserReply] = useState(false);
  const chatBottomRef = useRef(null);

  const fetchNotifications = useCallback(async (targetPage = page) => {
    try {
      setLoading(true);
      const params = new URLSearchParams({
        status: activeTab,
        page: String(targetPage),
        limit: '15',
      });
      if (categoryFilter && categoryFilter !== 'ALL') {
        params.set('preferenceCategory', categoryFilter);
      }
      if (searchQuery.trim()) {
        params.set('search', searchQuery.trim());
      }

      const res = await api.get(`/notifications?${params.toString()}`);
      const nextUnread = res.data?.unreadCount || 0;
      setNotifications(res.data?.notifications || []);
      setUnreadCount(nextUnread);
      setTotal(res.data?.total || 0);
      setTotalPages(res.data?.totalPages || 1);
      emitUnreadSync(nextUnread);
    } catch (error) {
      console.error('Error loading notifications:', error);
      toast.error('Failed to load notifications');
    } finally {
      setLoading(false);
    }
  }, [activeTab, categoryFilter, page, searchQuery]);

  useEffect(() => {
    fetchNotifications(page);
  }, [fetchNotifications, page]);

  useEffect(() => {
    const urlParams = new URLSearchParams(window.location.search);
    const queryThreadId = urlParams.get('threadId');
    if (queryThreadId) {
      openChatModal(queryThreadId);
    }
  }, []);

  useEffect(() => {
    if (threadDetails && chatBottomRef.current) {
      chatBottomRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [threadDetails]);

  const openChatModal = async (threadId) => {
    try {
      setSelectedThreadId(threadId);
      setLoadingThread(true);
      const res = await api.get(`/support/threads/${threadId}`);
      setThreadDetails(res.data);
    } catch (err) {
      console.error(err);
      toast.error('Failed to load conversation thread');
      setSelectedThreadId(null);
    } finally {
      setLoadingThread(false);
    }
  };

  const handleSendUserReply = async (e) => {
    e.preventDefault();
    if (!userReplyText.trim() || !selectedThreadId) return;

    try {
      setSendingUserReply(true);
      await api.post(`/support/threads/${selectedThreadId}/reply`, {
        message: userReplyText.trim(),
      });

      toast.success('Reply sent to support team');
      setUserReplyText('');
      openChatModal(selectedThreadId);
    } catch (err) {
      console.error(err);
      toast.error(err.response?.data?.message || 'Failed to post reply');
    } finally {
      setSendingUserReply(false);
    }
  };

  const applyServerUnread = (resData, fallbackUpdater) => {
    if (typeof resData?.unreadCount === 'number') {
      setUnreadCount(resData.unreadCount);
      emitUnreadSync(resData.unreadCount);
    } else if (fallbackUpdater) {
      setUnreadCount((prev) => {
        const next = fallbackUpdater(prev);
        emitUnreadSync(next);
        return next;
      });
    }
  };

  const handleMarkAsRead = async (recipientId) => {
    try {
      const res = await api.put(`/notifications/${recipientId}/read`);
      setNotifications((prev) =>
        prev
          .map((item) =>
            item.id === recipientId
              ? { ...item, status: 'READ', readAt: new Date().toISOString() }
              : item
          )
          .filter((item) => (activeTab === 'UNREAD' ? item.status === 'UNREAD' : true))
      );
      applyServerUnread(res.data, (prev) => Math.max(0, prev - 1));
    } catch {
      toast.error('Could not mark notification as read');
    }
  };

  const handleMarkAsUnread = async (recipientId) => {
    try {
      const res = await api.put(`/notifications/${recipientId}/unread`);
      setNotifications((prev) =>
        prev.map((item) =>
          item.id === recipientId ? { ...item, status: 'UNREAD', readAt: null } : item
        )
      );
      applyServerUnread(res.data, (prev) => prev + 1);
      toast.success('Marked as unread');
    } catch {
      toast.error('Could not mark notification as unread');
    }
  };

  const handleArchive = async (item) => {
    try {
      const res = await api.put(`/notifications/${item.id}/archive`);
      setNotifications((prev) => prev.filter((row) => row.id !== item.id));
      applyServerUnread(res.data, (prev) =>
        item.status === 'UNREAD' ? Math.max(0, prev - 1) : prev
      );
      toast.success('Notification archived');
    } catch {
      toast.error('Could not archive notification');
    }
  };

  const handleUnarchive = async (recipientId) => {
    try {
      const res = await api.put(`/notifications/${recipientId}/unarchive`);
      setNotifications((prev) => prev.filter((row) => row.id !== recipientId));
      applyServerUnread(res.data);
      toast.success('Moved back to Inbox');
    } catch {
      toast.error('Could not restore notification');
    }
  };

  const handleMarkAllAsRead = async () => {
    try {
      const res = await api.put('/notifications/read-all');
      setNotifications((prev) =>
        activeTab === 'UNREAD'
          ? []
          : prev.map((item) => ({ ...item, status: 'READ', readAt: new Date().toISOString() }))
      );
      applyServerUnread(res.data, () => 0);
      toast.success('All notifications marked as read');
    } catch {
      toast.error('Could not mark all as read');
    }
  };

  const handleDismiss = async (item) => {
    const confirmed = await dialog.confirm({
      title: 'Dismiss Notification',
      message: 'Dismiss this notification from your feed? It will remain hidden across refreshes.',
      confirmText: 'Dismiss',
      cancelText: 'Cancel',
      variant: 'warning',
    });
    if (!confirmed) return;

    try {
      const res = await api.delete(`/notifications/${item.id}`);
      setNotifications((prev) => prev.filter((row) => row.id !== item.id));
      applyServerUnread(res.data, (prev) =>
        item.status === 'UNREAD' ? Math.max(0, prev - 1) : prev
      );
      toast.success('Notification dismissed');
    } catch {
      toast.error('Failed to dismiss notification');
    }
  };

  const handleViewDetails = async (item, e) => {
    if (e) e.preventDefault();

    if (item.status === 'UNREAD') {
      handleMarkAsRead(item.id);
    }

    const notif = item.notification || {};
    const url = String(notif.actionUrl || '');
    const match = url.match(/threadId=([^&]+)/);

    if (match && match[1]) {
      navigate(`/support?threadId=${encodeURIComponent(match[1])}`);
      return;
    }

    if (
      notif.type === 'SUPPORT_REPLY' ||
      notif.type === 'SUPPORT_NEW' ||
      (notif.title && notif.title.toLowerCase().includes('support reply'))
    ) {
      navigate('/support');
      return;
    }

    const rawResolved = resolveNotificationTargetUrl(notif, user);
    const safeTarget = resolveSafeRedirectPath(rawResolved, '/notifications');
    navigate(safeTarget);
  };

  const getCategoryIcon = (type, category) => {
    if (type === 'BLOG_POST' || category === 'BLOG' || category === 'BLOG_REMINDER') {
      return <BookOpen className="w-5 h-5 text-emerald-700 dark:text-emerald-400" />;
    }
    if (type === 'SUPPORT_REPLY' || type === 'SUPPORT_NEW') {
      return <MessageSquare className="w-5 h-5 text-indigo-700 dark:text-indigo-400" />;
    }
    if (
      category === 'SYSTEM_ALERT' ||
      category === 'SERVICE_STATUS' ||
      category === 'WARNING' ||
      category === 'ALERT'
    ) {
      return <AlertTriangle className="w-5 h-5 text-amber-700 dark:text-amber-400" />;
    }
    if (category === 'AI_COACH' || String(type || '').startsWith('AI_')) {
      return <Sparkles className="w-5 h-5 text-cyan-700 dark:text-cyan-400" />;
    }
    return <Info className="w-5 h-5 text-emerald-700 dark:text-emerald-400" />;
  };

  const formatRelativeTime = (dateStr) => {
    if (!dateStr) return '';
    const date = new Date(dateStr);
    const now = new Date();
    const diffInSeconds = Math.floor((now - date) / 1000);

    if (diffInSeconds < 60) return 'Just now';
    if (diffInSeconds < 3600) return `${Math.floor(diffInSeconds / 60)}m ago`;
    if (diffInSeconds < 86400) return `${Math.floor(diffInSeconds / 3600)}h ago`;
    if (diffInSeconds < 604800) return `${Math.floor(diffInSeconds / 86400)}d ago`;
    return date.toLocaleDateString();
  };

  return (
    <div className="max-w-5xl mx-auto space-y-6 pb-12 px-2 sm:px-0">
      {/* Header Banner */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-surface p-5 sm:p-6 rounded-2xl border border-border shadow-sm">
        <div className="flex items-center gap-4">
          <div className="h-12 w-12 rounded-xl bg-emerald-500/10 border border-emerald-500/25 flex items-center justify-center text-emerald-700 dark:text-emerald-400 shrink-0">
            <Bell className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-foreground flex items-center gap-3 flex-wrap">
              Notifications
              {unreadCount > 0 && (
                <span className="px-2.5 py-0.5 text-xs font-semibold rounded-full bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border border-emerald-500/30">
                  {unreadCount} Unread
                </span>
              )}
            </h1>
            <p className="text-xs sm:text-sm text-muted mt-0.5">
              Review AI completions, prop-firm risk tracking notices, calendar updates, and security events.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start md:self-auto">
          <button
            type="button"
            onClick={() => navigate('/settings?tab=notifications')}
            className="px-3.5 py-2 rounded-xl bg-surface-muted border border-border text-xs font-semibold text-foreground hover:bg-surface transition-colors flex items-center gap-1.5"
          >
            <SettingsIcon className="w-3.5 h-3.5" />
            Preferences
          </button>

          {unreadCount > 0 && (
            <button
              type="button"
              onClick={handleMarkAllAsRead}
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white transition-colors flex items-center gap-1.5"
            >
              <CheckCheck className="w-4 h-4" />
              Mark All Read
            </button>
          )}
        </div>
      </div>

      {/* Filter & Search Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-border pb-4">
        <div className="flex items-center gap-2 overflow-x-auto scrollbar-hide">
          {[
            { id: 'ACTIVE', label: 'Inbox' },
            { id: 'UNREAD', label: `Unread (${unreadCount})` },
            { id: 'ARCHIVED', label: 'Archived' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setActiveTab(tab.id);
                setPage(1);
              }}
              className={`px-4 py-2 rounded-xl text-xs font-semibold transition-all whitespace-nowrap ${
                activeTab === tab.id
                  ? 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border border-emerald-500/30'
                  : 'text-muted hover:text-foreground hover:bg-surface'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
          <div className="relative min-w-[200px]">
            <Search className="w-3.5 h-3.5 text-muted absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setPage(1);
              }}
              placeholder="Search alerts..."
              className="w-full rounded-xl border border-border bg-surface pl-8 pr-3 py-2 text-xs text-foreground placeholder:text-muted outline-none focus:border-emerald-500"
            />
          </div>

          <div className="w-full sm:w-56">
            <CustomSelect
              value={categoryFilter}
              onChange={(val) => {
                setCategoryFilter(val);
                setPage(1);
              }}
              options={
                ['SUPER_ADMIN', 'ADMIN', 'SUPPORT'].includes(user?.role)
                  ? [...PREF_CATEGORY_FILTER_OPTIONS, { value: 'admin_operations', label: 'Admin Operations' }]
                  : PREF_CATEGORY_FILTER_OPTIONS
              }
              aria-label="Filter by notification category"
            />
          </div>
        </div>
      </div>

      {/* Notifications List */}
      {loading ? (
        <div className="p-12 text-center text-sm text-muted animate-pulse">
          Loading notifications...
        </div>
      ) : notifications.length === 0 ? (
        <div className="flex flex-col items-center justify-center p-12 text-center bg-surface rounded-2xl border border-dashed border-border">
          <Bell className="w-10 h-10 text-muted/50 mb-3" />
          <h3 className="text-sm font-semibold text-foreground">No notifications here</h3>
          <p className="text-xs text-muted mt-1">
            {activeTab === 'ARCHIVED'
              ? 'Notifications you archive will stay stored here.'
              : 'You are all caught up on your alerts.'}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {notifications.map((item) => {
            const notif = item.notification || {};
            const isUnread = item.status === 'UNREAD';
            const isArchived = item.status === 'ARCHIVED';

            return (
              <div
                key={item.id}
                className={`relative flex flex-col sm:flex-row sm:items-start gap-4 p-4 sm:p-5 rounded-2xl border transition-all ${
                  isUnread
                    ? 'bg-surface border-emerald-500/40 shadow-sm'
                    : 'bg-surface/80 border-border hover:bg-surface'
                }`}
              >
                {isUnread && (
                  <span
                    className="absolute top-4 right-4 h-2.5 w-2.5 rounded-full bg-emerald-500 ring-4 ring-emerald-500/20"
                    aria-label="Unread indicator"
                  />
                )}

                <div className="h-10 w-10 rounded-xl bg-surface-muted flex items-center justify-center shrink-0 border border-border">
                  {getCategoryIcon(notif.type, notif.category)}
                </div>

                <div className="flex-1 min-w-0 pr-4">
                  <div className="flex flex-wrap items-center gap-2 mb-1">
                    <h4
                      className={`text-sm sm:text-base ${
                        isUnread ? 'text-foreground font-bold' : 'text-foreground font-semibold'
                      }`}
                    >
                      {notif.title || 'Notification'}
                    </h4>
                    <span className="text-xs text-muted shrink-0">
                      • {formatRelativeTime(item.createdAt)}
                    </span>
                  </div>

                  <p className="text-xs sm:text-sm text-foreground/85 leading-relaxed whitespace-pre-wrap break-words">
                    {notif.message}
                  </p>

                  {Array.isArray(notif.metadata?.submissions) && notif.metadata.submissions.length > 1 && (
                    <div className="mt-2.5 flex flex-wrap gap-2">
                      {notif.metadata.submissions.map((sub, idx) => (
                        <button
                          key={`${sub.submissionId || idx}`}
                          type="button"
                          onClick={() => {
                            if (item.status === 'UNREAD') {
                              handleMarkAsRead(item.id);
                            }
                            navigate(resolveSafeRedirectPath(sub.actionUrl, '/mentor-workspace'));
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-emerald-500/10 text-emerald-800 dark:text-emerald-300 border border-emerald-500/25 hover:bg-emerald-500/20 transition"
                        >
                          <span>Review {sub.firstName || 'Student'}</span>
                          <ExternalLink className="w-3 h-3" />
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Responsive Always-Visible Actions Bar (Desktop + Mobile friendly) */}
                  <div className="flex flex-wrap items-center gap-3 mt-3 pt-3 border-t border-border/60">
                    {isUnread ? (
                      <button
                        type="button"
                        onClick={() => handleMarkAsRead(item.id)}
                        className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline flex items-center gap-1"
                      >
                        <CheckCheck className="w-3.5 h-3.5" />
                        Mark Read
                      </button>
                    ) : !isArchived ? (
                      <button
                        type="button"
                        onClick={() => handleMarkAsUnread(item.id)}
                        className="text-xs font-medium text-muted hover:text-foreground flex items-center gap-1"
                      >
                        <MailOpen className="w-3.5 h-3.5" />
                        Mark Unread
                      </button>
                    ) : null}

                    <button
                      type="button"
                      onClick={(e) => handleViewDetails(item, e)}
                      className="text-xs font-semibold text-indigo-700 dark:text-indigo-400 hover:underline flex items-center gap-1"
                    >
                      Open
                      <ExternalLink className="w-3 h-3" />
                    </button>

                    <div className="flex items-center gap-3 sm:ml-auto">
                      {isArchived ? (
                        <button
                          type="button"
                          onClick={() => handleUnarchive(item.id)}
                          className="text-xs font-medium text-muted hover:text-foreground flex items-center gap-1"
                        >
                          <ArchiveRestore className="w-3.5 h-3.5" />
                          Restore
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleArchive(item)}
                          className="text-xs font-medium text-muted hover:text-foreground flex items-center gap-1"
                        >
                          <Archive className="w-3.5 h-3.5" />
                          Archive
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => handleDismiss(item)}
                        className="text-xs font-medium text-rose-700 dark:text-rose-400 hover:underline flex items-center gap-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Dismiss
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Server-side Pagination Controls */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between rounded-2xl border border-border bg-surface px-4 py-3 text-xs text-muted">
          <span>
            Page <strong className="text-foreground">{page}</strong> of{' '}
            <strong className="text-foreground">{totalPages}</strong> ({total} total)
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="inline-flex items-center gap-1 rounded-lg border border-border px-3 py-1.5 font-semibold text-foreground hover:bg-surface-muted disabled:opacity-40"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              Prev
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="inline-flex items-center gap-1 rounded-lg border border-border px-3 py-1.5 font-semibold text-foreground hover:bg-surface-muted disabled:opacity-40"
            >
              Next
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Full Interactive Chat Thread Modal */}
      {selectedThreadId && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
          <div className="bg-surface border border-border text-foreground rounded-2xl max-w-2xl w-full max-h-[90vh] flex flex-col shadow-2xl overflow-hidden">
            {/* Modal Header */}
            <div className="p-5 bg-surface-muted/60 border-b border-border flex items-center justify-between">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <span className="bg-indigo-500/15 text-indigo-700 dark:text-indigo-400 border border-indigo-500/30 text-[10px] font-bold px-2 py-0.5 rounded-full uppercase">
                    Support Conversation
                  </span>
                  {threadDetails && (
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                      threadDetails.status === 'RESOLVED' ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border border-emerald-500/30' : 'bg-amber-500/15 text-amber-700 dark:text-amber-400 border border-amber-500/30'
                    }`}>
                      {threadDetails.status}
                    </span>
                  )}
                </div>
                <h3 className="text-base font-bold text-foreground">
                  {threadDetails?.subject || 'Support Conversation'}
                </h3>
              </div>

              <button
                onClick={() => { setSelectedThreadId(null); setThreadDetails(null); }}
                className="p-2 text-muted hover:text-foreground rounded-xl hover:bg-surface-muted transition"
              >
                <X size={20} />
              </button>
            </div>

            {/* Chat Stream Body */}
            <div className="flex-1 overflow-y-auto p-5 space-y-4 bg-background/70">
              {loadingThread ? (
                <div className="p-12 text-center text-xs text-muted animate-pulse">
                  Loading chat history...
                </div>
              ) : !threadDetails ? (
                <div className="p-8 text-center text-xs text-rose-600 dark:text-rose-400">
                  Unable to load thread details.
                </div>
              ) : (
                (() => {
                  const messages = [];

                  // Initial user query message
                  if (threadDetails.message) {
                    messages.push({
                      id: 'initial',
                      senderType: 'USER',
                      senderName: threadDetails.name || 'You',
                      message: threadDetails.message,
                      createdAt: threadDetails.createdAt
                    });
                  }

                  // Additional thread replies
                  if (threadDetails.threads && threadDetails.threads.length > 0) {
                    threadDetails.threads.forEach(t => {
                      if (!t.isInternal) {
                        messages.push({
                          id: t.id,
                          senderType: t.senderType,
                          senderName: t.senderType === 'USER' ? (t.senderName || threadDetails.name || 'You') : (t.senderName || 'JAHZJOURNALS Support'),
                          message: t.message,
                          attachments: t.attachments || [],
                          createdAt: t.createdAt
                        });
                      }
                    });
                  }

                  // Sort chronologically
                  messages.sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));

                  return messages.map(msg => {
                    const isUser = msg.senderType === 'USER';
                    return (
                      <div
                        key={msg.id}
                        className={`flex flex-col ${isUser ? 'items-end' : 'items-start'} space-y-1`}
                      >
                        <div className="flex items-center gap-1.5 text-[10px] text-muted px-1 font-medium">
                          {isUser ? <User size={12} className="text-emerald-600 dark:text-emerald-400" /> : <ShieldCheck size={12} className="text-indigo-600 dark:text-indigo-400" />}
                          <span>{msg.senderName}</span>
                          <span>•</span>
                          <span>{new Date(msg.createdAt).toLocaleString()}</span>
                        </div>

                        <div
                          className={`max-w-md p-4 rounded-2xl text-xs leading-relaxed whitespace-pre-wrap ${
                            isUser
                              ? 'bg-emerald-600 text-white rounded-tr-none shadow-md shadow-emerald-600/10'
                              : 'bg-surface border border-border text-foreground rounded-tl-none shadow-sm dark:shadow-md'
                          }`}
                        >
                          {msg.message}

                          {msg.attachments && msg.attachments.length > 0 && (
                            <div className="mt-3 pt-2 border-t border-border/60 dark:border-white/20 flex flex-wrap gap-2">
                              {msg.attachments.map((url, i) => (
                                <a
                                  key={i}
                                  href={url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="flex items-center gap-1 px-2 py-1 rounded bg-black/10 dark:bg-black/20 text-[10px] hover:underline"
                                >
                                  <Paperclip size={11} /> Attachment #{i + 1}
                                </a>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  });
                })()
              )}
              <div ref={chatBottomRef} />
            </div>

            {/* Reply Input Bar */}
            {threadDetails && (
              <form onSubmit={handleSendUserReply} className="p-4 bg-surface border-t border-border space-y-3">
                <textarea
                  rows={2}
                  value={userReplyText}
                  onChange={(e) => setUserReplyText(e.target.value)}
                  placeholder="Type your reply to the support team..."
                  className="w-full bg-surface-muted border border-border rounded-xl p-3 text-xs text-foreground placeholder:text-muted focus:border-indigo-500 focus:outline-none resize-none"
                  required
                />
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-muted">
                    Staff will be notified instantly when you reply.
                  </span>
                  <button
                    type="submit"
                    disabled={sendingUserReply || !userReplyText.trim()}
                    className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white font-bold rounded-xl text-xs flex items-center gap-1.5 shadow-md shadow-indigo-600/20 transition disabled:opacity-50"
                  >
                    <Send size={13} />
                    {sendingUserReply ? 'Sending...' : 'Send Reply'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default Notifications;
