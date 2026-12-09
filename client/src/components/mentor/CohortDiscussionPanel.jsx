import React, { useState, useEffect, useCallback } from 'react';
import {
  MessageSquare,
  Pin,
  Lock,
  Unlock,
  Flag,
  ShieldCheck,
  ShieldAlert,
  Eye,
  EyeOff,
  Trash2,
  Edit3,
  Send,
  Plus,
  Search,
  RefreshCw,
  CheckCircle2,
  X,
  ChevronLeft,
  ChevronRight,
  Clock,
  Archive,
  Settings2,
  AlertCircle,
} from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../utils/api';
import { dialog } from '../common/dialog';
import { CustomSelect } from '../common/CustomSelect';

const MODE_LABELS = {
  ANNOUNCEMENTS_ONLY: {
    label: 'Announcements Only',
    badgeClass: 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/25',
    summary: 'Only the cohort mentor publishes posts here. Students have read-only access.',
  },
  MENTOR_LED_DISCUSSION: {
    label: 'Mentor-Led Discussion',
    badgeClass: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/25',
    summary: 'Mentor publishes learning prompts and posts. Active students can reply when replies are enabled on a thread.',
  },
  OPEN_MODERATED_DISCUSSION: {
    label: 'Open Moderated Discussion',
    badgeClass: 'bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border-indigo-500/25',
    summary: 'Active students may start top-level discussion threads and reply, subject to cohort moderation rules.',
  },
};

const POST_KIND_OPTIONS = [
  { value: 'DISCUSSION', label: 'Discussion Prompt' },
  { value: 'ANNOUNCEMENT', label: 'Announcement' },
  { value: 'PROMPT', label: 'Learning Prompt' },
  { value: 'QUESTION', label: 'Q&A Topic' },
];

const POST_KIND_FILTER_OPTIONS = [
  { value: 'ALL', label: 'All Topics' },
  ...POST_KIND_OPTIONS,
];

const MODE_SELECT_OPTIONS = [
  { value: 'MENTOR_LED_DISCUSSION', label: 'Mentor-Led Discussion (Default)' },
  { value: 'ANNOUNCEMENTS_ONLY', label: 'Announcements Only (Read-Only)' },
  { value: 'OPEN_MODERATED_DISCUSSION', label: 'Open Moderated Discussion' },
];

const REPORT_REASON_OPTIONS = [
  { value: 'SIGNAL_OR_FINANCIAL_ADVICE', label: 'Trading signal / financial advice violation' },
  { value: 'SPAM', label: 'Spam or promotional links' },
  { value: 'HARASSMENT', label: 'Harassment or disrespectful conduct' },
  { value: 'OFF_TOPIC', label: 'Off-topic content' },
  { value: 'MISINFORMATION', label: 'Inaccurate or misleading claim' },
  { value: 'OTHER', label: 'Other policy concern' },
];

const STATUS_FILTER_OPTIONS = [
  { value: 'PUBLISHED', label: 'Published' },
  { value: 'PENDING_REVIEW', label: 'Pending Approval' },
  { value: 'DRAFT', label: 'Drafts' },
  { value: 'HIDDEN', label: 'Hidden' },
  { value: 'ARCHIVED', label: 'Archived' },
  { value: 'ALL', label: 'All Active States' },
];

const formatShortDate = (iso) => {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
};

export default function CohortDiscussionPanel({
  cohortId,
  cohortName = 'Academy Cohort',
  isMentorView = false,
  initialThreadId = null,
  initialSubTab = 'feed',
}) {
  const [subTab, setSubTab] = useState(initialSubTab || 'feed'); // 'feed' | 'reports' | 'moderation' | 'settings'
  const [loading, setLoading] = useState(true);
  const [featureDisabled, setFeatureDisabled] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [workspace, setWorkspace] = useState(null);

  // Filters & Pagination
  const [searchQuery, setSearchQuery] = useState('');
  const [postKindFilter, setPostKindFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('PUBLISHED');
  const [page, setPage] = useState(1);

  // Selected Thread Detail & Replies
  const [selectedThreadId, setSelectedThreadId] = useState(initialThreadId || null);
  const [threadDetail, setThreadDetail] = useState(null);
  const [threadReplies, setThreadReplies] = useState([]);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [showHiddenReplies, setShowHiddenReplies] = useState(false);

  // Thread Composer & Edit
  const [showComposer, setShowComposer] = useState(false);
  const [editingThread, setEditingThread] = useState(null);
  const [composerTitle, setComposerTitle] = useState('');
  const [composerBody, setComposerBody] = useState('');
  const [composerKind, setComposerKind] = useState('DISCUSSION');
  const [composerRepliesEnabled, setComposerRepliesEnabled] = useState(true);
  const [composerPinned, setComposerPinned] = useState(false);
  const [savingThread, setSavingThread] = useState(false);

  // Reply Composer & Edit
  const [replyBody, setReplyBody] = useState('');
  const [submittingReply, setSubmittingReply] = useState(false);
  const [editingReplyId, setEditingReplyId] = useState(null);
  const [editingReplyBody, setEditingReplyBody] = useState('');

  // Report Modal
  const [reportTarget, setReportTarget] = useState(null); // { targetType, targetId, preview }
  const [reportReason, setReportReason] = useState('SIGNAL_OR_FINANCIAL_ADVICE');
  const [reportDetails, setReportDetails] = useState('');
  const [submittingReport, setSubmittingReport] = useState(false);

  // Moderation & Reports & Mutes State
  const [reports, setReports] = useState([]);
  const [mutes, setMutes] = useState([]);
  const [modLogs, setModLogs] = useState([]);
  const [loadingModData, setLoadingModData] = useState(false);

  // Mute Modal
  const [muteModalTarget, setMuteModalTarget] = useState(null); // { studentId, studentName }
  const [muteReason, setMuteReason] = useState('');
  const [muteHours, setMuteHours] = useState('24');
  const [submittingMute, setSubmittingMute] = useState(false);

  // Discussion Settings Form
  const [settingsMode, setSettingsMode] = useState('MENTOR_LED_DISCUSSION');
  const [settingsRequireApproval, setSettingsRequireApproval] = useState(true);
  const [savingSettings, setSavingSettings] = useState(false);

  const isModerator = Boolean(workspace?.permissions?.isModerator || isMentorView);

  const loadWorkspace = useCallback(async () => {
    if (!cohortId || cohortId === 'ALL') {
      setLoading(false);
      return;
    }
    try {
      setLoading(true);
      setFeatureDisabled(false);
      setErrorMessage('');
      const params = new URLSearchParams({
        page: String(page),
        limit: '15',
      });
      if (searchQuery.trim()) params.set('search', searchQuery.trim());
      if (postKindFilter !== 'ALL') params.set('postKind', postKindFilter);
      if (isModerator && statusFilter) params.set('status', statusFilter);

      const { data } = await api.get(`/mentors/cohorts/${cohortId}/discussions?${params.toString()}`);
      setWorkspace(data);
      if (data?.cohort) {
        setSettingsMode(data.cohort.discussionMode || 'MENTOR_LED_DISCUSSION');
        setSettingsRequireApproval(Boolean(data.cohort.discussionRequireApproval));
      }
    } catch (err) {
      if (err?.response?.status === 503 && err?.response?.data?.error === 'FEATURE_DISABLED') {
        setFeatureDisabled(true);
      } else {
        setErrorMessage(err?.response?.data?.message || 'Unable to load Cohort Discussion.');
      }
    } finally {
      setLoading(false);
    }
  }, [cohortId, page, searchQuery, postKindFilter, statusFilter, isModerator]);

  const loadThreadDetail = useCallback(
    async (threadIdToLoad) => {
      if (!cohortId || !threadIdToLoad) return;
      try {
        setLoadingDetail(true);
        const query = isModerator && showHiddenReplies ? '?includeModerated=true' : '';
        const { data } = await api.get(
          `/mentors/cohorts/${cohortId}/discussions/threads/${threadIdToLoad}${query}`
        );
        setThreadDetail(data.thread);
        setThreadReplies(Array.isArray(data.replies) ? data.replies : []);
      } catch (err) {
        toast.error(err?.response?.data?.message || 'Could not load discussion thread.');
        setSelectedThreadId(null);
        setThreadDetail(null);
      } finally {
        setLoadingDetail(false);
      }
    },
    [cohortId, isModerator, showHiddenReplies]
  );

  const loadModerationQueues = useCallback(async () => {
    if (!cohortId || !isModerator) return;
    try {
      setLoadingModData(true);
      const [repRes, muteRes, logRes] = await Promise.all([
        api.get(`/mentors/cohorts/${cohortId}/discussions/reports?status=ALL`),
        api.get(`/mentors/cohorts/${cohortId}/discussions/mutes`),
        api.get(`/mentors/cohorts/${cohortId}/discussions/moderation-logs`),
      ]);
      setReports(repRes.data?.reports || []);
      setMutes(muteRes.data?.mutes || []);
      setModLogs(logRes.data?.logs || []);
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Failed to load moderation logs.');
    } finally {
      setLoadingModData(false);
    }
  }, [cohortId, isModerator]);

  useEffect(() => {
    loadWorkspace();
  }, [loadWorkspace]);

  useEffect(() => {
    if (initialThreadId) {
      setSelectedThreadId(initialThreadId);
    }
  }, [initialThreadId]);

  useEffect(() => {
    if (initialSubTab) {
      setSubTab(initialSubTab);
    }
  }, [initialSubTab]);

  useEffect(() => {
    if (selectedThreadId) {
      loadThreadDetail(selectedThreadId);
    }
  }, [selectedThreadId, loadThreadDetail]);

  useEffect(() => {
    if (isModerator && (subTab === 'reports' || subTab === 'moderation')) {
      loadModerationQueues();
    }
  }, [isModerator, subTab, loadModerationQueues]);

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        if (reportTarget) setReportTarget(null);
        else if (muteModalTarget) setMuteModalTarget(null);
        else if (showComposer) {
          setShowComposer(false);
          setEditingThread(null);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [reportTarget, muteModalTarget, showComposer]);

  const openCreateModal = () => {
    setEditingThread(null);
    setComposerTitle('');
    setComposerBody('');
    setComposerKind('DISCUSSION');
    setComposerRepliesEnabled(workspace?.cohort?.discussionMode !== 'ANNOUNCEMENTS_ONLY');
    setComposerPinned(false);
    setShowComposer(true);
  };

  const openEditThread = (thread) => {
    setEditingThread(thread);
    setComposerTitle(thread.title || '');
    setComposerBody(thread.body || '');
    setComposerKind(thread.postKind || 'DISCUSSION');
    setComposerRepliesEnabled(Boolean(thread.repliesEnabled));
    setComposerPinned(Boolean(thread.isPinned));
    setShowComposer(true);
  };

  const handleSaveThread = async (publishStatus = 'PUBLISHED') => {
    if (!composerTitle.trim() || !composerBody.trim()) {
      toast.error('Please enter both a title and message.');
      return;
    }
    try {
      setSavingThread(true);
      if (editingThread) {
        const payload = {
          title: composerTitle.trim(),
          body: composerBody.trim(),
          ...(isModerator
            ? {
                postKind: composerKind,
                repliesEnabled: composerRepliesEnabled,
                status: publishStatus,
              }
            : {}),
        };
        await api.put(`/mentors/cohorts/${cohortId}/discussions/threads/${editingThread.id}`, payload);
        toast.success('Discussion post updated.');
        if (selectedThreadId === editingThread.id) {
          await loadThreadDetail(editingThread.id);
        }
      } else {
        const payload = isModerator
          ? {
              postKind: composerKind,
              title: composerTitle.trim(),
              body: composerBody.trim(),
              repliesEnabled: composerRepliesEnabled,
              isPinned: composerPinned,
              status: publishStatus,
            }
          : {
              postKind: 'DISCUSSION',
              title: composerTitle.trim(),
              body: composerBody.trim(),
            };
        const { data } = await api.post(`/mentors/cohorts/${cohortId}/discussions/threads`, payload);
        toast.success(data.message || 'Discussion post created.');
      }
      setShowComposer(false);
      setEditingThread(null);
      await loadWorkspace();
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Could not save discussion post.');
    } finally {
      setSavingThread(false);
    }
  };

  const handleModerateThread = async (thread, action) => {
    const needsConfirm = ['HIDE', 'DELETE', 'REJECT'].includes(action);
    if (needsConfirm) {
      const confirmed = await dialog.confirm({
        title:
          action === 'DELETE'
            ? 'Delete Discussion Post'
            : action === 'HIDE'
              ? 'Hide Discussion Post'
              : 'Reject Pending Post',
        message: `Are you sure you want to ${action.toLowerCase()} "${thread.title}"?`,
        confirmText: action === 'DELETE' ? 'Delete' : 'Confirm',
        cancelText: 'Cancel',
        variant: 'danger',
      });
      if (!confirmed) return;
    }

    try {
      await api.post(`/mentors/cohorts/${cohortId}/discussions/threads/${thread.id}/moderate`, {
        action,
      });
      toast.success(`Post ${action.toLowerCase().replace('_', ' ')}.`);
      await loadWorkspace();
      if (selectedThreadId === thread.id) {
        if (action === 'DELETE') {
          setSelectedThreadId(null);
          setThreadDetail(null);
        } else {
          await loadThreadDetail(thread.id);
        }
      }
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Moderation action failed.');
    }
  };

  const handleDeleteOwnThread = async (thread) => {
    const confirmed = await dialog.confirm({
      title: 'Delete Discussion Post',
      message: `Remove "${thread.title}" from this cohort discussion?`,
      confirmText: 'Delete Post',
      cancelText: 'Keep',
      variant: 'danger',
    });
    if (!confirmed) return;

    try {
      await api.delete(`/mentors/cohorts/${cohortId}/discussions/threads/${thread.id}`);
      toast.success('Post deleted.');
      if (selectedThreadId === thread.id) {
        setSelectedThreadId(null);
        setThreadDetail(null);
      }
      await loadWorkspace();
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Failed to delete post.');
    }
  };

  const handleSubmitReply = async (e) => {
    e.preventDefault();
    if (!replyBody.trim() || !threadDetail) return;
    try {
      setSubmittingReply(true);
      await api.post(
        `/mentors/cohorts/${cohortId}/discussions/threads/${threadDetail.id}/replies`,
        { body: replyBody.trim() }
      );
      setReplyBody('');
      toast.success('Reply added.');
      await Promise.all([loadThreadDetail(threadDetail.id), loadWorkspace()]);
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Failed to send reply.');
    } finally {
      setSubmittingReply(false);
    }
  };

  const handleSaveReplyEdit = async (replyId) => {
    if (!editingReplyBody.trim()) return;
    try {
      await api.put(`/mentors/cohorts/${cohortId}/discussions/replies/${replyId}`, {
        body: editingReplyBody.trim(),
      });
      setEditingReplyId(null);
      setEditingReplyBody('');
      toast.success('Reply updated.');
      if (threadDetail) await loadThreadDetail(threadDetail.id);
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Could not update reply.');
    }
  };

  const handleDeleteOrHideReply = async (reply, mode = 'DELETE_OWN') => {
    const confirmed = await dialog.confirm({
      title: mode === 'HIDE' ? 'Hide Reply' : 'Delete Reply',
      message: `Are you sure you want to ${mode === 'HIDE' ? 'hide' : 'delete'} this reply?`,
      confirmText: mode === 'HIDE' ? 'Hide Reply' : 'Delete',
      cancelText: 'Cancel',
      variant: 'danger',
    });
    if (!confirmed) return;

    try {
      if (mode === 'DELETE_OWN') {
        await api.delete(`/mentors/cohorts/${cohortId}/discussions/replies/${reply.id}`);
      } else {
        await api.post(`/mentors/cohorts/${cohortId}/discussions/replies/${reply.id}/moderate`, {
          action: mode,
        });
      }
      toast.success('Reply updated.');
      if (threadDetail) await Promise.all([loadThreadDetail(threadDetail.id), loadWorkspace()]);
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Could not update reply.');
    }
  };

  const handleSubmitReport = async (e) => {
    e.preventDefault();
    if (!reportTarget) return;
    try {
      setSubmittingReport(true);
      await api.post(`/mentors/cohorts/${cohortId}/discussions/reports`, {
        targetType: reportTarget.targetType,
        targetId: reportTarget.targetId,
        reason: reportReason,
        details: reportDetails.trim() || null,
      });
      toast.success('Report sent to the cohort mentor.');
      setReportTarget(null);
      setReportDetails('');
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Could not submit report.');
    } finally {
      setSubmittingReport(false);
    }
  };

  const handleResolveReport = async (reportId, status) => {
    if (status !== 'RESOLVED_DISMISSED') {
      const ok = await dialog.confirm({
        title: status === 'RESOLVED_MUTED' ? 'Hide Content & Mute Student' : 'Hide Reported Content',
        message:
          status === 'RESOLVED_MUTED'
            ? 'This will hide the reported item and mute the student for 24 hours.'
            : 'This will hide the reported post/reply from students.',
        confirmText: 'Proceed',
        cancelText: 'Cancel',
        variant: 'danger',
      });
      if (!ok) return;
    }

    try {
      await api.put(`/mentors/cohorts/${cohortId}/discussions/reports/${reportId}`, {
        status,
        muteDurationHours: status === 'RESOLVED_MUTED' ? 24 : undefined,
      });
      toast.success('Report resolved.');
      await Promise.all([loadModerationQueues(), loadWorkspace()]);
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Failed to resolve report.');
    }
  };

  const handleMuteStudentSubmit = async (e) => {
    e.preventDefault();
    if (!muteModalTarget || !muteReason.trim()) return;
    try {
      setSubmittingMute(true);
      await api.post(`/mentors/cohorts/${cohortId}/discussions/mutes`, {
        studentId: muteModalTarget.studentId,
        reason: muteReason.trim(),
        durationHours: Number(muteHours) || 24,
      });
      toast.success(`${muteModalTarget.studentName} has been muted in Cohort Discussion.`);
      setMuteModalTarget(null);
      setMuteReason('');
      await loadModerationQueues();
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Could not mute student.');
    } finally {
      setSubmittingMute(false);
    }
  };

  const handleUnmute = async (studentId) => {
    try {
      await api.delete(`/mentors/cohorts/${cohortId}/discussions/mutes/${studentId}`);
      toast.success('Student unmuted.');
      await loadModerationQueues();
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Could not unmute student.');
    }
  };

  const handleSaveSettings = async (e) => {
    e.preventDefault();
    try {
      setSavingSettings(true);
      await api.put(`/mentors/cohorts/${cohortId}/discussions/settings`, {
        discussionMode: settingsMode,
        discussionRequireApproval: settingsRequireApproval,
      });
      toast.success('Cohort Discussion settings updated.');
      await loadWorkspace();
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Failed to update discussion settings.');
    } finally {
      setSavingSettings(false);
    }
  };

  if (!cohortId || cohortId === 'ALL') {
    return (
      <div className="rounded-2xl border border-dashed border-border bg-surface p-8 text-center">
        <MessageSquare className="w-8 h-8 text-muted mx-auto mb-2 opacity-60" />
        <p className="text-sm font-bold text-foreground">Select a Cohort to Open Discussion</p>
        <p className="text-xs text-muted mt-1">
          Choose a specific cohort above to read mentor posts and join cohort discussions.
        </p>
      </div>
    );
  }

  if (featureDisabled) {
    return (
      <div className="rounded-2xl border border-border bg-surface p-8 text-center space-y-2">
        <ShieldAlert className="w-8 h-8 text-amber-600 dark:text-amber-400 mx-auto" />
        <h3 className="text-sm font-bold text-foreground">Cohort Discussion Not Enabled</h3>
        <p className="text-xs text-muted max-w-md mx-auto leading-relaxed">
          Discussion is currently disabled for {cohortName}. Existing announcements and direct mentor messages remain active.
        </p>
      </div>
    );
  }

  if (loading && !workspace) {
    return (
      <div className="rounded-2xl border border-border bg-surface p-10 text-center text-xs text-muted">
        <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-2 text-emerald-600 dark:text-emerald-400" />
        Loading Cohort Discussion...
      </div>
    );
  }

  if (errorMessage && !workspace) {
    return (
      <div className="rounded-2xl border border-rose-500/30 bg-rose-500/5 p-6 text-center space-y-2">
        <AlertCircle className="w-6 h-6 text-rose-600 dark:text-rose-400 mx-auto" />
        <p className="text-sm font-semibold text-foreground">{errorMessage}</p>
      </div>
    );
  }

  const cohortMeta = workspace?.cohort || {};
  const perms = workspace?.permissions || {};
  const modeInfo = MODE_LABELS[cohortMeta.discussionMode] || MODE_LABELS.MENTOR_LED_DISCUSSION;
  const threads = workspace?.threads || [];
  const myPendingThreads = workspace?.myPendingThreads || [];
  const pagination = workspace?.pagination || { page: 1, totalPages: 1, total: 0 };

  return (
    <div className="space-y-4">
      {/* Header & Mode Indicator */}
      <div className="rounded-2xl border border-border bg-surface p-4 sm:p-5 space-y-3 shadow-2xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-base font-bold text-foreground">
                {cohortMeta.name || cohortName} Discussion
              </h3>
              <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${modeInfo.badgeClass}`}>
                {modeInfo.label}
              </span>
            </div>
            <p className="text-xs text-muted leading-relaxed">{modeInfo.summary}</p>
          </div>

          <div className="flex items-center gap-2 self-start sm:self-center shrink-0">
            {perms.canCreateThread && (
              <button
                type="button"
                onClick={openCreateModal}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
              >
                <Plus size={14} />
                <span>{isModerator ? 'New Discussion Post' : 'Start Topic'}</span>
              </button>
            )}
          </div>
        </div>

        {/* Active Mute Notice for Student */}
        {perms.isMuted && perms.activeMute && (
          <div
            role="status"
            className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 flex items-start gap-2.5 text-xs text-amber-800 dark:text-amber-200"
          >
            <ShieldAlert size={16} className="shrink-0 mt-0.5" />
            <div>
              <p className="font-bold">Posting paused by moderator</p>
              <p className="mt-0.5">
                Reason: {perms.activeMute.reason}
                {perms.activeMute.expiresAt
                  ? ` (Until ${formatShortDate(perms.activeMute.expiresAt)})`
                  : ''}
              </p>
            </div>
          </div>
        )}

        {/* Moderator Sub-Tabs */}
        {isModerator && (
          <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-border/70">
            {[
              { id: 'feed', label: 'Discussion Feed' },
              {
                id: 'reports',
                label: `Reports${workspace?.meta?.openReportsCount ? ` (${workspace.meta.openReportsCount})` : ''}`,
              },
              { id: 'moderation', label: 'Moderation & Mutes' },
              { id: 'settings', label: 'Discussion Mode' },
            ].map((tabItem) => (
              <button
                key={tabItem.id}
                type="button"
                onClick={() => {
                  setSubTab(tabItem.id);
                  setSelectedThreadId(null);
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition ${
                  subTab === tabItem.id
                    ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                    : 'border-transparent text-muted hover:text-foreground hover:bg-surface-muted'
                }`}
              >
                {tabItem.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* MODERATOR SETTINGS VIEW */}
      {isModerator && subTab === 'settings' && (
        <form
          onSubmit={handleSaveSettings}
          className="rounded-2xl border border-border bg-surface p-5 space-y-4 shadow-2xs"
        >
          <div className="flex items-center gap-2">
            <Settings2 size={16} className="text-emerald-600 dark:text-emerald-400" />
            <h4 className="text-sm font-bold text-foreground">Cohort Discussion Mode & Safeguards</h4>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <label className="block text-xs font-bold text-foreground mb-1.5">
                Discussion Mode
              </label>
              <CustomSelect
                value={settingsMode}
                onChange={setSettingsMode}
                options={MODE_SELECT_OPTIONS}
                aria-label="Discussion Mode"
              />
            </div>

            {settingsMode === 'OPEN_MODERATED_DISCUSSION' && (
              <div className="rounded-xl border border-border bg-surface-muted/40 p-3.5 flex items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-bold text-foreground">Require Mentor Approval</p>
                  <p className="text-[11px] text-muted mt-0.5">
                    When enabled, new student-created threads wait in moderation before appearing to the cohort.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={settingsRequireApproval}
                  onChange={(e) => setSettingsRequireApproval(e.target.checked)}
                  aria-label="Require Mentor Approval"
                  className="h-4 w-4 accent-emerald-600 cursor-pointer"
                />
              </div>
            )}
          </div>

          <div className="rounded-xl border border-border bg-surface-muted/30 p-3 text-[11px] text-muted">
            Policy reminder: External links, file uploads, and trading signals/calls are blocked in Cohort Discussion v1.
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={savingSettings}
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition disabled:opacity-60"
            >
              {savingSettings ? 'Saving...' : 'Save Discussion Settings'}
            </button>
          </div>
        </form>
      )}

      {/* MODERATOR REPORTS VIEW */}
      {isModerator && subTab === 'reports' && (
        <div className="rounded-2xl border border-border bg-surface p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-bold text-foreground flex items-center gap-2">
              <Flag size={15} className="text-amber-600 dark:text-amber-400" />
              Content Reports Queue
            </h4>
            <button
              type="button"
              onClick={loadModerationQueues}
              className="text-xs font-semibold text-muted hover:text-foreground inline-flex items-center gap-1"
            >
              <RefreshCw size={12} /> Refresh
            </button>
          </div>

          {loadingModData ? (
            <p className="text-xs text-muted py-6 text-center">Loading reports...</p>
          ) : reports.length === 0 ? (
            <p className="text-xs text-muted py-6 text-center">No content reports in this cohort.</p>
          ) : (
            <div className="space-y-3">
              {reports.map((rep) => (
                <div key={rep.id} className="rounded-xl border border-border bg-surface-muted/30 p-4 space-y-2.5">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-500/15 text-amber-700 dark:text-amber-300">
                        {rep.status}
                      </span>
                      <span className="text-xs font-bold text-foreground">
                        {rep.targetType} · {rep.reason.replace(/_/g, ' ')}
                      </span>
                    </div>
                    <span className="text-[11px] text-muted">{formatShortDate(rep.createdAt)}</span>
                  </div>
                  <p className="text-xs text-foreground/90 whitespace-pre-wrap">
                    {rep.thread?.title ? `Post "${rep.thread.title}": ` : ''}
                    {rep.reply?.body || rep.thread?.body || ''}
                  </p>
                  {rep.details && <p className="text-[11px] text-muted">Reporter note: {rep.details}</p>}
                  {rep.status === 'OPEN' && (
                    <div className="flex flex-wrap gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => handleResolveReport(rep.id, 'RESOLVED_DISMISSED')}
                        className="px-3 py-1.5 rounded-lg border border-border bg-surface hover:bg-surface-muted text-xs font-semibold text-foreground"
                      >
                        Dismiss Report
                      </button>
                      <button
                        type="button"
                        onClick={() => handleResolveReport(rep.id, 'RESOLVED_HIDDEN')}
                        className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold"
                      >
                        Hide Content
                      </button>
                      <button
                        type="button"
                        onClick={() => handleResolveReport(rep.id, 'RESOLVED_MUTED')}
                        className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold"
                      >
                        Hide & Mute (24h)
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* MODERATOR MUTES & HISTORY VIEW */}
      {isModerator && subTab === 'moderation' && (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="rounded-2xl border border-border bg-surface p-5 space-y-3">
            <h4 className="text-sm font-bold text-foreground flex items-center gap-2">
              <ShieldCheck size={15} className="text-emerald-600 dark:text-emerald-400" />
              Active Discussion Mutes ({mutes.length})
            </h4>
            {mutes.length === 0 ? (
              <p className="text-xs text-muted py-4">No students are currently muted.</p>
            ) : (
              <div className="space-y-2.5">
                {mutes.map((m) => (
                  <div
                    key={m.id}
                    className="rounded-xl border border-border bg-surface-muted/30 p-3 flex items-center justify-between gap-3"
                  >
                    <div>
                      <p className="text-xs font-bold text-foreground">{m.student?.name || 'Student'}</p>
                      <p className="text-[11px] text-muted">{m.reason}</p>
                      {m.expiresAt && (
                        <p className="text-[10px] text-muted mt-0.5">Expires: {formatShortDate(m.expiresAt)}</p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => handleUnmute(m.studentId)}
                      className="px-3 py-1.5 rounded-lg border border-border bg-surface hover:bg-surface-muted text-xs font-semibold text-foreground shrink-0"
                    >
                      Unmute
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-border bg-surface p-5 space-y-3">
            <h4 className="text-sm font-bold text-foreground flex items-center gap-2">
              <Clock size={15} className="text-indigo-600 dark:text-indigo-400" />
              Moderation History
            </h4>
            {modLogs.length === 0 ? (
              <p className="text-xs text-muted py-4">No moderation actions recorded yet.</p>
            ) : (
              <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                {modLogs.map((log) => (
                  <div key={log.id} className="rounded-lg border border-border/70 bg-surface-muted/20 p-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-foreground">{log.actionType}</span>
                      <span className="text-[10px] text-muted">{formatShortDate(log.createdAt)}</span>
                    </div>
                    <p className="text-[11px] text-muted mt-0.5">
                      By {log.actor?.name || 'Moderator'}
                      {log.reason ? ` — ${log.reason}` : ''}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* MAIN DISCUSSION FEED & THREAD DETAIL */}
      {subTab === 'feed' && (
        <div className="space-y-4">
          {/* Student's Pending Approval Queue Notice */}
          {!isModerator && myPendingThreads.length > 0 && (
            <div className="rounded-2xl border border-amber-500/30 bg-amber-500/5 p-4 space-y-2">
              <p className="text-xs font-bold text-amber-800 dark:text-amber-300">
                Your Posts Awaiting Mentor Review ({myPendingThreads.length})
              </p>
              {myPendingThreads.map((pt) => (
                <div key={pt.id} className="flex items-center justify-between gap-3 text-xs text-foreground">
                  <span className="font-semibold truncate">{pt.title}</span>
                  <button
                    type="button"
                    onClick={() => handleDeleteOwnThread(pt)}
                    className="text-rose-600 dark:text-rose-400 hover:underline shrink-0 text-[11px] font-semibold"
                  >
                    Withdraw
                  </button>
                </div>
              ))}
            </div>
          )}

          {selectedThreadId && threadDetail ? (
            /* THREAD DETAIL VIEW */
            <div className="rounded-2xl border border-border bg-surface p-4 sm:p-6 space-y-4 shadow-2xs">
              <div className="flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedThreadId(null);
                    setThreadDetail(null);
                  }}
                  className="inline-flex items-center gap-1.5 text-xs font-bold text-muted hover:text-foreground transition"
                >
                  <ChevronLeft size={15} /> Back to Discussion Feed
                </button>

                {isModerator && (
                  <label className="inline-flex items-center gap-1.5 text-xs text-muted cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showHiddenReplies}
                      onChange={(e) => setShowHiddenReplies(e.target.checked)}
                      className="h-3.5 w-3.5 accent-emerald-600"
                    />
                    Show hidden replies
                  </label>
                )}
              </div>

              {loadingDetail ? (
                <div className="py-8 text-center text-xs text-muted">Loading thread...</div>
              ) : (
                <>
                  <div className="space-y-2 border-b border-border pb-4">
                    <div className="flex flex-wrap items-center gap-2">
                      {threadDetail.isPinned && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                          <Pin size={10} /> Pinned
                        </span>
                      )}
                      {threadDetail.isLocked && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-slate-500/15 text-slate-700 dark:text-slate-300">
                          <Lock size={10} /> Locked
                        </span>
                      )}
                      <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-surface-muted text-muted border border-border">
                        {threadDetail.postKind}
                      </span>
                      <span className="text-xs font-bold text-foreground">
                        {threadDetail.author?.name}
                      </span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-500/10 text-indigo-700 dark:text-indigo-300">
                        {threadDetail.author?.roleLabel}
                      </span>
                      <span className="text-[11px] text-muted ml-auto">
                        {formatShortDate(threadDetail.publishedAt || threadDetail.createdAt)}
                      </span>
                    </div>

                    <h4 className="text-base sm:text-lg font-bold text-foreground">
                      {threadDetail.title}
                    </h4>
                    <p className="text-sm text-foreground/90 whitespace-pre-wrap leading-relaxed">
                      {threadDetail.body}
                    </p>

                    <div className="flex flex-wrap items-center gap-2 pt-2">
                      {threadDetail.canEdit && (
                        <button
                          type="button"
                          onClick={() => openEditThread(threadDetail)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-border text-xs font-semibold text-foreground hover:bg-surface-muted"
                        >
                          <Edit3 size={12} /> Edit
                        </button>
                      )}
                      {!isModerator && !threadDetail.isOwn && (
                        <button
                          type="button"
                          onClick={() =>
                            setReportTarget({
                              targetType: 'THREAD',
                              targetId: threadDetail.id,
                              preview: threadDetail.title,
                            })
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-border text-xs font-semibold text-muted hover:text-amber-600 dark:hover:text-amber-400"
                        >
                          <Flag size={12} /> Report
                        </button>
                      )}
                      {isModerator && (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              handleModerateThread(
                                threadDetail,
                                threadDetail.isPinned ? 'UNPIN' : 'PIN'
                              )
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-border text-xs font-semibold hover:bg-surface-muted"
                          >
                            <Pin size={12} /> {threadDetail.isPinned ? 'Unpin' : 'Pin'}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              handleModerateThread(
                                threadDetail,
                                threadDetail.isLocked ? 'UNLOCK' : 'LOCK'
                              )
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-border text-xs font-semibold hover:bg-surface-muted"
                          >
                            {threadDetail.isLocked ? <Unlock size={12} /> : <Lock size={12} />}
                            {threadDetail.isLocked ? 'Unlock' : 'Lock'}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              handleModerateThread(
                                threadDetail,
                                threadDetail.repliesEnabled ? 'DISABLE_REPLIES' : 'ENABLE_REPLIES'
                              )
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-border text-xs font-semibold hover:bg-surface-muted"
                          >
                            {threadDetail.repliesEnabled ? 'Disable Replies' : 'Enable Replies'}
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Replies List */}
                  <div className="space-y-3">
                    <h5 className="text-xs font-bold uppercase tracking-wider text-muted">
                      Replies ({threadReplies.length})
                    </h5>

                    {threadReplies.length === 0 ? (
                      <p className="text-xs text-muted py-4">No replies yet.</p>
                    ) : (
                      <div className="space-y-2.5">
                        {threadReplies.map((rep) => (
                          <div
                            key={rep.id}
                            className={`rounded-xl border p-3.5 space-y-2 ${
                              rep.status === 'HIDDEN'
                                ? 'border-amber-500/30 bg-amber-500/5'
                                : 'border-border bg-surface-muted/30'
                            }`}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <span className="text-xs font-bold text-foreground">
                                  {rep.author?.name}
                                </span>
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-surface text-muted border border-border">
                                  {rep.author?.roleLabel}
                                </span>
                                {rep.status === 'HIDDEN' && (
                                  <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-500/20 text-amber-700 dark:text-amber-300">
                                    Hidden
                                  </span>
                                )}
                              </div>
                              <span className="text-[11px] text-muted">
                                {formatShortDate(rep.createdAt)}
                              </span>
                            </div>

                            {editingReplyId === rep.id ? (
                              <div className="space-y-2">
                                <textarea
                                  rows={2}
                                  value={editingReplyBody}
                                  onChange={(e) => setEditingReplyBody(e.target.value)}
                                  className="w-full rounded-xl border border-border bg-surface p-2.5 text-xs text-foreground outline-none focus:border-emerald-500"
                                />
                                <div className="flex gap-2">
                                  <button
                                    type="button"
                                    onClick={() => handleSaveReplyEdit(rep.id)}
                                    className="px-3 py-1 rounded-lg bg-emerald-600 text-white text-xs font-bold"
                                  >
                                    Save
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEditingReplyId(null)}
                                    className="px-3 py-1 rounded-lg border border-border text-xs font-semibold text-muted"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <p className="text-xs sm:text-sm text-foreground/90 whitespace-pre-wrap leading-relaxed">
                                {rep.body}
                              </p>
                            )}

                            <div className="flex flex-wrap items-center gap-2">
                              {rep.canEdit && editingReplyId !== rep.id && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingReplyId(rep.id);
                                    setEditingReplyBody(rep.body);
                                  }}
                                  className="text-[11px] font-semibold text-muted hover:text-foreground"
                                >
                                  Edit
                                </button>
                              )}
                              {rep.canDelete && (
                                <button
                                  type="button"
                                  onClick={() => handleDeleteOrHideReply(rep, 'DELETE_OWN')}
                                  className="text-[11px] font-semibold text-rose-600 dark:text-rose-400 hover:underline"
                                >
                                  Delete
                                </button>
                              )}
                              {!isModerator && !rep.isOwn && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setReportTarget({
                                      targetType: 'REPLY',
                                      targetId: rep.id,
                                      preview: rep.body.slice(0, 80),
                                    })
                                  }
                                  className="text-[11px] font-semibold text-muted hover:text-amber-600 dark:hover:text-amber-400"
                                >
                                  Report
                                </button>
                              )}
                              {isModerator && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleDeleteOrHideReply(
                                        rep,
                                        rep.status === 'HIDDEN' ? 'RESTORE' : 'HIDE'
                                      )
                                    }
                                    className="text-[11px] font-semibold text-amber-700 dark:text-amber-300 hover:underline"
                                  >
                                    {rep.status === 'HIDDEN' ? 'Restore' : 'Hide'}
                                  </button>
                                  {!rep.author?.isMentor && rep.author?.id && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setMuteModalTarget({
                                          studentId: rep.author.id,
                                          studentName: rep.author.name,
                                        })
                                      }
                                      className="text-[11px] font-semibold text-rose-600 dark:text-rose-400 hover:underline"
                                    >
                                      Mute Student
                                    </button>
                                  )}
                                </>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Reply Form */}
                    {threadDetail.status === 'PUBLISHED' && (
                      isModerator ||
                      (!perms.isMuted &&
                        !threadDetail.isLocked &&
                        threadDetail.repliesEnabled &&
                        cohortMeta.discussionMode !== 'ANNOUNCEMENTS_ONLY') ? (
                        <form onSubmit={handleSubmitReply} className="pt-2 space-y-2">
                          <textarea
                            rows={2}
                            value={replyBody}
                            onChange={(e) => setReplyBody(e.target.value)}
                            placeholder="Write a constructive learning reply (plain text only, no external links or trade signals)..."
                            className="w-full rounded-xl border border-border bg-surface p-3 text-xs sm:text-sm text-foreground placeholder:text-muted outline-none focus:border-emerald-500"
                          />
                          <div className="flex justify-end">
                            <button
                              type="submit"
                              disabled={submittingReply || !replyBody.trim()}
                              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition disabled:opacity-50"
                            >
                              <Send size={13} />
                              <span>{submittingReply ? 'Sending...' : 'Post Reply'}</span>
                            </button>
                          </div>
                        </form>
                      ) : (
                        <div className="rounded-xl border border-border bg-surface-muted/40 p-3 text-xs text-muted flex items-center gap-2">
                          <Lock size={13} />
                          <span>
                            {perms.isMuted
                              ? 'Replies paused while your discussion mute is active.'
                              : threadDetail.isLocked
                                ? 'This discussion thread is locked by the mentor.'
                                : !threadDetail.repliesEnabled
                                  ? 'Replies are disabled on this post.'
                                  : 'Replies are disabled in Announcements Only mode.'}
                          </span>
                        </div>
                      )
                    )}
                  </div>
                </>
              )}
            </div>
          ) : (
            /* THREAD LIST VIEW */
            <>
              {/* Filter & Search Bar */}
              <div className="flex flex-col sm:flex-row gap-2.5">
                <div className="relative flex-1">
                  <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => {
                      setSearchQuery(e.target.value);
                      setPage(1);
                    }}
                    placeholder="Search cohort discussion posts..."
                    className="w-full rounded-xl border border-border bg-surface pl-9 pr-3 py-2 text-xs text-foreground placeholder:text-muted outline-none focus:border-emerald-500"
                  />
                </div>
                <div className="w-full sm:w-44">
                  <CustomSelect
                    value={postKindFilter}
                    onChange={(v) => {
                      setPostKindFilter(v);
                      setPage(1);
                    }}
                    options={POST_KIND_FILTER_OPTIONS}
                    aria-label="Filter by topic kind"
                  />
                </div>
                {isModerator && (
                  <div className="w-full sm:w-44">
                    <CustomSelect
                      value={statusFilter}
                      onChange={(v) => {
                        setStatusFilter(v);
                        setPage(1);
                      }}
                      options={STATUS_FILTER_OPTIONS}
                      aria-label="Filter by moderation status"
                    />
                  </div>
                )}
              </div>

              {threads.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-border bg-surface p-10 text-center space-y-2">
                  <MessageSquare className="w-8 h-8 text-muted mx-auto opacity-50" />
                  <h4 className="text-sm font-bold text-foreground">No Discussion Posts Yet</h4>
                  <p className="text-xs text-muted max-w-md mx-auto leading-relaxed">
                    {modeInfo.summary}
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {threads.map((th) => (
                    <div
                      key={th.id}
                      className={`rounded-2xl border bg-surface p-4 sm:p-5 space-y-3 transition ${
                        th.isPinned
                          ? 'border-emerald-500/40 shadow-sm'
                          : 'border-border hover:border-emerald-500/30'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          {th.isPinned && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                              <Pin size={10} /> Pinned
                            </span>
                          )}
                          {th.isLocked && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-slate-500/15 text-slate-700 dark:text-slate-300">
                              <Lock size={10} /> Locked
                            </span>
                          )}
                          {th.status !== 'PUBLISHED' && (
                            <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-500/15 text-amber-700 dark:text-amber-300">
                              {th.status}
                            </span>
                          )}
                          <span className="text-xs font-bold text-foreground">{th.author?.name}</span>
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-surface-muted text-muted border border-border">
                            {th.author?.roleLabel}
                          </span>
                        </div>
                        <span className="text-[11px] text-muted">
                          {formatShortDate(th.publishedAt || th.createdAt)}
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={() => setSelectedThreadId(th.id)}
                        className="block w-full text-left space-y-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded-lg"
                      >
                        <h4 className="text-sm sm:text-base font-bold text-foreground hover:text-emerald-600 dark:hover:text-emerald-400 transition">
                          {th.title}
                        </h4>
                        <p className="text-xs text-foreground/85 line-clamp-3 whitespace-pre-wrap leading-relaxed">
                          {th.body}
                        </p>
                      </button>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border/60">
                        <div className="flex items-center gap-3 text-xs text-muted">
                          <button
                            type="button"
                            onClick={() => setSelectedThreadId(th.id)}
                            className="inline-flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-400 hover:underline"
                          >
                            <MessageSquare size={13} />
                            <span>
                              {th.replyCount} {th.replyCount === 1 ? 'Reply' : 'Replies'}
                            </span>
                          </button>
                          <span>
                            {th.isLocked
                              ? 'Locked'
                              : th.repliesEnabled
                                ? 'Replies open'
                                : 'Read-only'}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          {th.status === 'PENDING_REVIEW' && isModerator && (
                            <>
                              <button
                                type="button"
                                onClick={() => handleModerateThread(th, 'APPROVE')}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-[11px] font-bold"
                              >
                                <CheckCircle2 size={12} /> Approve
                              </button>
                              <button
                                type="button"
                                onClick={() => handleModerateThread(th, 'REJECT')}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600 text-white text-[11px] font-bold"
                              >
                                Reject
                              </button>
                            </>
                          )}
                          {isModerator && (
                            <>
                              <button
                                type="button"
                                onClick={() =>
                                  handleModerateThread(th, th.isPinned ? 'UNPIN' : 'PIN')
                                }
                                title={th.isPinned ? 'Unpin' : 'Pin'}
                                className="p-1.5 rounded-lg border border-border text-muted hover:text-foreground hover:bg-surface-muted"
                              >
                                <Pin size={13} />
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  handleModerateThread(th, th.isLocked ? 'UNLOCK' : 'LOCK')
                                }
                                title={th.isLocked ? 'Unlock' : 'Lock'}
                                className="p-1.5 rounded-lg border border-border text-muted hover:text-foreground hover:bg-surface-muted"
                              >
                                {th.isLocked ? <Unlock size={13} /> : <Lock size={13} />}
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  handleModerateThread(
                                    th,
                                    th.status === 'HIDDEN' ? 'RESTORE' : 'HIDE'
                                  )
                                }
                                title={th.status === 'HIDDEN' ? 'Restore post' : 'Hide post'}
                                className="p-1.5 rounded-lg border border-border text-muted hover:text-amber-600 dark:hover:text-amber-400"
                              >
                                {th.status === 'HIDDEN' ? <Eye size={13} /> : <EyeOff size={13} />}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleModerateThread(th, 'ARCHIVE')}
                                title="Archive post"
                                className="p-1.5 rounded-lg border border-border text-muted hover:text-foreground"
                              >
                                <Archive size={13} />
                              </button>
                            </>
                          )}
                          {th.canDelete && (
                            <button
                              type="button"
                              onClick={() => handleDeleteOwnThread(th)}
                              title="Delete post"
                              className="p-1.5 rounded-lg border border-border text-muted hover:text-rose-600 dark:hover:text-rose-400"
                            >
                              <Trash2 size={13} />
                            </button>
                          )}
                          {!isModerator && !th.isOwn && (
                            <button
                              type="button"
                              onClick={() =>
                                setReportTarget({
                                  targetType: 'THREAD',
                                  targetId: th.id,
                                  preview: th.title,
                                })
                              }
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-border text-[11px] font-semibold text-muted hover:text-amber-600 dark:hover:text-amber-400"
                            >
                              <Flag size={11} /> Report
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Pagination */}
              {pagination.totalPages > 1 && (
                <div className="flex items-center justify-between pt-2 text-xs text-muted">
                  <span>
                    Page {pagination.page} of {pagination.totalPages} ({pagination.total} posts)
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={page <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      className="p-1.5 rounded-lg border border-border bg-surface disabled:opacity-40"
                    >
                      <ChevronLeft size={14} />
                    </button>
                    <button
                      type="button"
                      disabled={page >= pagination.totalPages}
                      onClick={() => setPage((p) => Math.min(pagination.totalPages, p + 1))}
                      className="p-1.5 rounded-lg border border-border bg-surface disabled:opacity-40"
                    >
                      <ChevronRight size={14} />
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* COMPOSE / EDIT THREAD MODAL */}
      {showComposer && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={editingThread ? 'Edit Discussion Post' : 'New Cohort Discussion Post'}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-3 sm:p-4"
        >
          <div className="w-full max-w-lg rounded-2xl border border-border bg-surface p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <h4 className="text-sm font-bold text-foreground">
                {editingThread ? 'Edit Discussion Post' : 'New Cohort Discussion Post'}
              </h4>
              <button
                type="button"
                onClick={() => setShowComposer(false)}
                aria-label="Close composer"
                className="p-1 rounded-lg text-muted hover:text-foreground"
              >
                <X size={16} />
              </button>
            </div>

            {isModerator && (
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-bold text-foreground mb-1">Topic Type</label>
                  <CustomSelect
                    value={composerKind}
                    onChange={setComposerKind}
                    options={POST_KIND_OPTIONS}
                    aria-label="Topic Type"
                  />
                </div>
                <div className="flex flex-col justify-end gap-2 text-xs text-foreground">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={composerRepliesEnabled}
                      onChange={(e) => setComposerRepliesEnabled(e.target.checked)}
                      className="h-4 w-4 accent-emerald-600"
                    />
                    Allow student replies
                  </label>
                  {!editingThread && (
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={composerPinned}
                        onChange={(e) => setComposerPinned(e.target.checked)}
                        className="h-4 w-4 accent-emerald-600"
                      />
                      Pin to top
                    </label>
                  )}
                </div>
              </div>
            )}

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-bold text-foreground mb-1">Title</label>
                <input
                  type="text"
                  maxLength={160}
                  value={composerTitle}
                  onChange={(e) => setComposerTitle(e.target.value)}
                  placeholder="Session breakdown, discipline focus, or study question..."
                  className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-xs sm:text-sm text-foreground outline-none focus:border-emerald-500"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-foreground mb-1">Message</label>
                <textarea
                  rows={5}
                  maxLength={5000}
                  value={composerBody}
                  onChange={(e) => setComposerBody(e.target.value)}
                  placeholder="Share structured educational notes or prompts (no external links or trading signals)..."
                  className="w-full rounded-xl border border-border bg-surface p-3 text-xs sm:text-sm text-foreground outline-none focus:border-emerald-500"
                />
              </div>
            </div>

            <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-border">
              {isModerator && (
                <button
                  type="button"
                  disabled={savingThread}
                  onClick={() => handleSaveThread('DRAFT')}
                  className="px-3.5 py-2 rounded-xl border border-border bg-surface hover:bg-surface-muted text-xs font-bold text-foreground"
                >
                  Save Draft
                </button>
              )}
              <button
                type="button"
                disabled={savingThread}
                onClick={() => handleSaveThread('PUBLISHED')}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold disabled:opacity-60"
              >
                {savingThread ? 'Saving...' : editingThread ? 'Save Changes' : 'Publish'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* REPORT CONTENT MODAL */}
      {reportTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Report Discussion Content"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-3"
        >
          <form
            onSubmit={handleSubmitReport}
            className="w-full max-w-md rounded-2xl border border-border bg-surface p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-border pb-3">
              <h4 className="text-sm font-bold text-foreground">Report Content</h4>
              <button
                type="button"
                onClick={() => setReportTarget(null)}
                className="p-1 text-muted hover:text-foreground"
              >
                <X size={16} />
              </button>
            </div>
            <p className="text-xs text-muted line-clamp-2">{reportTarget.preview}</p>
            <div>
              <label className="block text-xs font-bold text-foreground mb-1">Reason</label>
              <CustomSelect
                value={reportReason}
                onChange={setReportReason}
                options={REPORT_REASON_OPTIONS}
                aria-label="Report Reason"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-foreground mb-1">
                Optional Context
              </label>
              <textarea
                rows={3}
                value={reportDetails}
                onChange={(e) => setReportDetails(e.target.value)}
                placeholder="Briefly describe what violated cohort guidelines..."
                className="w-full rounded-xl border border-border bg-surface p-2.5 text-xs text-foreground outline-none focus:border-emerald-500"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReportTarget(null)}
                className="px-3 py-1.5 rounded-xl border border-border text-xs font-semibold text-muted"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submittingReport}
                className="px-4 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold"
              >
                {submittingReport ? 'Submitting...' : 'Submit Report'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MUTE STUDENT MODAL */}
      {muteModalTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Mute Student in Cohort Discussion"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-3"
        >
          <form
            onSubmit={handleMuteStudentSubmit}
            className="w-full max-w-md rounded-2xl border border-border bg-surface p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-border pb-3">
              <h4 className="text-sm font-bold text-foreground">
                Mute {muteModalTarget.studentName}
              </h4>
              <button
                type="button"
                onClick={() => setMuteModalTarget(null)}
                className="p-1 text-muted hover:text-foreground"
              >
                <X size={16} />
              </button>
            </div>
            <div>
              <label className="block text-xs font-bold text-foreground mb-1">
                Duration
              </label>
              <CustomSelect
                value={muteHours}
                onChange={setMuteHours}
                options={[
                  { value: '12', label: '12 hours' },
                  { value: '24', label: '24 hours' },
                  { value: '72', label: '3 days' },
                  { value: '168', label: '7 days' },
                ]}
                aria-label="Mute Duration"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-foreground mb-1">Reason</label>
              <textarea
                rows={3}
                required
                value={muteReason}
                onChange={(e) => setMuteReason(e.target.value)}
                placeholder="Reason visible to student and stored in moderation history..."
                className="w-full rounded-xl border border-border bg-surface p-2.5 text-xs text-foreground outline-none focus:border-emerald-500"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setMuteModalTarget(null)}
                className="px-3 py-1.5 rounded-xl border border-border text-xs font-semibold text-muted"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submittingMute || muteReason.trim().length < 3}
                className="px-4 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold disabled:opacity-50"
              >
                {submittingMute ? 'Applying...' : 'Confirm Mute'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
