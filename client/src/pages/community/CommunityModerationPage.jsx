import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ShieldAlert,
  Flag,
  Users,
  ClipboardList,
  Settings,
  Plus,
  Loader2,
  CheckCircle2,
  Ban,
  Lock,
  Unlock,
  RefreshCw,
  UserPlus,
  UserMinus,
  AlertTriangle,
  ArrowLeft,
  ArrowUp,
  ArrowDown,
  Clock,
  Sparkles,
} from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../utils/api';
import dialog from '../../components/common/dialog/dialogService';
import { CustomSelect } from '../../components/common/CustomSelect';
import SEO from '../../components/SEO';
import {
  formatRelativeTime,
  COMMUNITY_ROLLOUT_MODE_OPTIONS,
} from '../../components/community/communityConstants';
import CommunityStructuredCard from '../../components/community/CommunityStructuredCard';

const DECISION_OPTIONS = [
  { value: 'DISMISS', label: 'Dismiss report (no violation)' },
  { value: 'HIDE_CONTENT', label: 'Hide content (pending review)' },
  { value: 'REMOVE_CONTENT', label: 'Remove content (policy violation)' },
  { value: 'MUTE_MEMBER', label: 'Mute author temporarily' },
  { value: 'SUSPEND_MEMBER', label: 'Suspend author access' },
  { value: 'BAN_MEMBER', label: 'Permanently ban author from Community' },
];

const REPORT_STATUS_OPTIONS = [
  { value: 'OPEN', label: 'Open' },
  { value: 'ACTIONED', label: 'Actioned' },
  { value: 'DISMISSED', label: 'Dismissed' },
  { value: 'ALL', label: 'All' },
];

const VISIBILITY_OPTIONS = [
  { value: 'MOD_AND_ADMIN', label: 'Assigned Moderators & Super Admin' },
  { value: 'SUPER_ADMIN_ONLY', label: 'Super Admin Only' },
];

const CommunityModerationPage = ({ isAdminShell = false }) => {
  const apiBase = isAdminShell ? '/admin/community' : '/community/mod';

  const [tab, setTab] = useState('reports');
  const [loading, setLoading] = useState(true);
  const [accessDenied, setAccessDenied] = useState('');
  const [overview, setOverview] = useState(null);
  const [viewerMeta, setViewerMeta] = useState({ isSuperAdmin: false });

  // Reports
  const [reportFilter, setReportFilter] = useState('OPEN');
  const [reports, setReports] = useState([]);
  const [resolvingId, setResolvingId] = useState(null);
  const [reportDecisions, setReportDecisions] = useState({});
  const [reportNotes, setReportNotes] = useState({});
  const [reportReasons, setReportReasons] = useState({});

  // Members
  const [memberSearch, setMemberSearch] = useState('');
  const [members, setMembers] = useState([]);

  // Audit
  const [auditActions, setAuditActions] = useState([]);

  // Review Queue (first-2-contributions beta trust flow)
  const [reviewItems, setReviewItems] = useState([]);
  const [reviewBusyId, setReviewBusyId] = useState(null);

  // Beta Allowlist (Super Admin only)
  const [betaMembers, setBetaMembers] = useState([]);
  const [betaEmail, setBetaEmail] = useState('');
  const [addingBeta, setAddingBeta] = useState(false);

  // Super Admin Settings & Channels & Moderators
  const [settingsState, setSettingsState] = useState(null);
  const [channels, setChannels] = useState([]);
  const [moderators, setModerators] = useState([]);
  const [newChannel, setNewChannel] = useState({ slug: '', name: '', description: '', icon: 'MessageSquare', sortOrder: 10 });
  const [savingSettings, setSavingSettings] = useState(false);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setAccessDenied('');
    try {
      const { data } = await api.get(`${apiBase}/overview`);
      setOverview(data.stats);
      setViewerMeta(data.viewer || { isSuperAdmin: false });
    } catch (err) {
      if (err.response?.status === 403 || err.response?.status === 401) {
        setAccessDenied(err.response?.data?.message || 'You do not have Community moderation access.');
      } else if (err.response?.status === 503) {
        setAccessDenied('Community is currently disabled.');
      } else {
        toast.error(err.response?.data?.message || 'Failed to load moderation dashboard.');
      }
    } finally {
      setLoading(false);
    }
  }, [apiBase]);

  const loadReports = useCallback(async () => {
    try {
      const { data } = await api.get(`${apiBase}/reports`, { params: { status: reportFilter, limit: 30 } });
      setReports(data.reports || []);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to load reports.');
    }
  }, [apiBase, reportFilter]);

  const loadMembers = useCallback(async () => {
    try {
      const { data } = await api.get(`${apiBase}/members`, {
        params: { ...(memberSearch.trim() ? { q: memberSearch.trim() } : {}), limit: 40 },
      });
      setMembers(data.members || []);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to load members.');
    }
  }, [apiBase, memberSearch]);

  const loadAudit = useCallback(async () => {
    try {
      const { data } = await api.get(`${apiBase}/audit`, { params: { limit: 40 } });
      setAuditActions(data.actions || []);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to load audit log.');
    }
  }, [apiBase]);

  const loadReviewQueue = useCallback(async () => {
    try {
      const { data } = await api.get(`${apiBase}/review-queue`);
      setReviewItems(data.items || []);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to load review queue.');
    }
  }, [apiBase]);

  const loadBetaAllowlist = useCallback(async () => {
    if (!viewerMeta.isSuperAdmin) return;
    try {
      const { data } = await api.get('/admin/community/beta-allowlist');
      setBetaMembers(data.members || []);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to load beta allowlist.');
    }
  }, [viewerMeta.isSuperAdmin]);

  const loadSuperAdminData = useCallback(async () => {
    if (!viewerMeta.isSuperAdmin) return;
    try {
      const [settingsRes, chRes, modRes] = await Promise.all([
        api.get('/admin/community/settings'),
        api.get('/admin/community/channels'),
        api.get('/admin/community/moderators'),
      ]);
      setSettingsState(settingsRes.data);
      setChannels(chRes.data.channels || []);
      setModerators(modRes.data.moderators || []);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to load Super Admin Community settings.');
    }
  }, [viewerMeta.isSuperAdmin]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    if (accessDenied || loading) return;
    if (tab === 'reports') loadReports();
    else if (tab === 'review') loadReviewQueue();
    else if (tab === 'members') loadMembers();
    else if (tab === 'audit') loadAudit();
    else if (tab === 'beta' && viewerMeta.isSuperAdmin) loadBetaAllowlist();
    else if ((tab === 'settings' || tab === 'moderators') && viewerMeta.isSuperAdmin) loadSuperAdminData();
  }, [tab, accessDenied, loading, loadReports, loadReviewQueue, loadMembers, loadAudit, loadBetaAllowlist, loadSuperAdminData, viewerMeta.isSuperAdmin]);

  // Allow Super Admin to access settings even if moderation overview returned restricted
  useEffect(() => {
    if (isAdminShell && accessDenied) {
      api
        .get('/admin/community/settings')
        .then(({ data }) => {
          setSettingsState(data);
          setViewerMeta({ isSuperAdmin: true });
          setAccessDenied('');
          setTab('settings');
        })
        .catch(() => {});
    }
  }, [isAdminShell, accessDenied]);

  const handleResolveReport = async (report) => {
    const decision = reportDecisions[report.id] || 'DISMISS';
    const reason = reportReasons[report.id] || '';
    const internalNote = reportNotes[report.id] || '';
    setResolvingId(report.id);
    try {
      await api.post(`${apiBase}/reports/${report.id}/resolve`, {
        decision,
        reason: reason.trim() || undefined,
        internalNote: internalNote.trim() || undefined,
        muteDurationHours: 24,
        suspendDays: 7,
        notifyReporter: true,
      });
      toast.success('Report resolved and recorded in audit log.');
      await Promise.all([loadReports(), loadOverview()]);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to resolve report.');
    } finally {
      setResolvingId(null);
    }
  };

  const handleMemberAction = async (member, action) => {
    const isDestructive = ['SUSPEND', 'BAN'].includes(action);
    if (isDestructive) {
      const ok = await dialog.danger({
        title: `${action === 'BAN' ? 'Ban' : 'Suspend'} ${member.displayName}?`,
        message:
          action === 'BAN'
            ? 'This permanently revokes Community access and disconnects active live sessions.'
            : 'This suspends Community access for 7 days and disconnects active live sessions.',
        confirmText: action === 'BAN' ? 'Ban Member' : 'Suspend 7 Days',
      });
      if (!ok) return;
    }

    const reason = await dialog.prompt({
      title: `Reason for ${action.toLowerCase()}`,
      message: 'This summary may be shown to the member. Do not include private staff notes.',
      defaultValue: action === 'RESTORE' ? 'Access restored by moderation.' : '',
      confirmText: 'Apply',
      required: true,
    });
    if (!reason) return;

    try {
      await api.post(`${apiBase}/members/${member.userId}/moderate`, {
        action,
        reason,
        durationHours: action === 'MUTE' ? 24 : undefined,
        suspendDays: action === 'SUSPEND' ? 7 : undefined,
      });
      toast.success(`Member ${action.toLowerCase()} applied.`);
      await Promise.all([loadMembers(), loadOverview()]);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to moderate member.');
    }
  };

  const handleAssignMod = async (member, nextRole) => {
    const ok = await dialog.confirm({
      title: nextRole === 'MODERATOR' ? 'Assign Community Moderator?' : 'Revoke Moderator Role?',
      message:
        nextRole === 'MODERATOR'
          ? `Grant Community moderation privileges to ${member.displayName}. Their platform account role will NOT be changed.`
          : `Revoke Community moderation privileges from ${member.displayName}.`,
      confirmText: nextRole === 'MODERATOR' ? 'Assign Moderator' : 'Revoke',
    });
    if (!ok) return;
    try {
      await api.post('/admin/community/moderators', {
        userId: member.userId,
        communityRole: nextRole,
      });
      toast.success('Moderator role updated.');
      loadMembers();
      loadSuperAdminData();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to update moderator role.');
    }
  };

  const handleSaveSettings = async () => {
    if (!settingsState?.settings) return;
    setSavingSettings(true);
    try {
      const { data } = await api.put('/admin/community/settings', settingsState.settings);
      setSettingsState(data);
      toast.success('Community settings updated.');
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to save settings.');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleCreateChannel = async (e) => {
    e.preventDefault();
    try {
      await api.post('/admin/community/channels', {
        ...newChannel,
        sortOrder: Number(newChannel.sortOrder) || 10,
      });
      toast.success('Channel created.');
      setNewChannel({ slug: '', name: '', description: '', icon: 'MessageSquare', sortOrder: 10 });
      loadSuperAdminData();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to create channel.');
    }
  };

  const handleToggleChannel = async (ch, field) => {
    try {
      await api.patch(`/admin/community/channels/${ch.id}`, { [field]: !ch[field] });
      toast.success('Channel updated.');
      loadSuperAdminData();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to update channel.');
    }
  };

  if (loading) {
    return (
      <div className="min-h-[50vh] flex items-center justify-center text-sm text-muted">
        <Loader2 size={22} className="animate-spin mr-2 text-emerald-500" />
        Loading Community Moderation...
      </div>
    );
  }

  if (accessDenied) {
    return (
      <div className="max-w-lg mx-auto px-4 py-16 text-center">
        <SEO title="Community Moderation | JAHZJOURNALS" noindex />
        <div className="rounded-2xl border border-rose-500/30 bg-surface p-8 space-y-3">
          <AlertTriangle size={28} className="mx-auto text-rose-500" />
          <h1 className="text-lg font-black text-foreground">Access Restricted</h1>
          <p className="text-sm text-muted">{accessDenied}</p>
          <Link
            to="/community"
            className="inline-flex min-h-[40px] items-center justify-center rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white"
          >
            Back to Community
          </Link>
        </div>
      </div>
    );
  }

  const handleReviewDecision = async (item, action) => {
    let reason = '';
    if (action !== 'APPROVE') {
      reason = await dialog.prompt({
        title: `${action === 'REJECT' ? 'Reject' : 'Hide'} pending ${item.targetType.toLowerCase()}`,
        message: 'Provide a calm, clear reason shown to the member (optional).',
        confirmText: action === 'REJECT' ? 'Reject' : 'Hide',
      });
      if (reason === null) return;
    }
    setReviewBusyId(item.id);
    try {
      await api.post(`${apiBase}/review-queue/${item.targetType}/${item.id}`, {
        action,
        reason: reason || undefined,
      });
      toast.success(`${item.targetType} ${action.toLowerCase()}d.`);
      loadReviewQueue();
      loadOverview();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to process review.');
    } finally {
      setReviewBusyId(null);
    }
  };

  const handleAddBetaMember = async (e) => {
    e.preventDefault();
    if (!betaEmail.trim()) return;
    setAddingBeta(true);
    try {
      await api.post('/admin/community/beta-allowlist', { email: betaEmail.trim() });
      toast.success('Member added to beta allowlist.');
      setBetaEmail('');
      loadBetaAllowlist();
      loadOverview();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to add beta member.');
    } finally {
      setAddingBeta(false);
    }
  };

  const handleRemoveBetaMember = async (userId) => {
    const confirmed = await dialog.confirm({
      title: 'Remove from beta allowlist?',
      message: 'This member will no longer have beta access while ALLOWLIST_BETA is active.',
      confirmText: 'Remove',
    });
    if (!confirmed) return;
    try {
      await api.delete(`/admin/community/beta-allowlist/${userId}`);
      toast.success('Removed from beta allowlist.');
      loadBetaAllowlist();
      loadOverview();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to remove beta member.');
    }
  };

  const handleArchiveChannel = async (ch) => {
    const confirmed = await dialog.confirm({
      title: `Archive #${ch.name}?`,
      message: 'Channels with discussions are never deleted. Existing threads stay readable in read-only mode.',
      confirmText: 'Archive Channel',
    });
    if (!confirmed) return;
    try {
      const { data } = await api.delete(`/admin/community/channels/${ch.id}`);
      toast.success(data.message || 'Channel archived.');
      loadSuperAdminData();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to archive channel.');
    }
  };

  const handleMoveChannel = async (index, delta) => {
    const target = index + delta;
    if (target < 0 || target >= channels.length) return;
    const copy = [...channels];
    const temp = copy[index];
    copy[index] = copy[target];
    copy[target] = temp;
    const order = copy.map((c, idx) => ({ id: c.id, sortOrder: idx + 1 }));
    try {
      const { data } = await api.post('/admin/community/channels/reorder', { order });
      setChannels(data.channels || copy);
      toast.success('Channel order saved.');
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to reorder channels.');
    }
  };

  const tabs = [
    { id: 'reports', label: 'Report Queue', icon: Flag },
    { id: 'review', label: `Review Queue${overview?.pendingReviewCount ? ` (${overview.pendingReviewCount})` : ''}`, icon: Clock },
    { id: 'members', label: 'Members', icon: Users },
    { id: 'audit', label: 'Audit Log', icon: ClipboardList },
    ...(viewerMeta.isSuperAdmin
      ? [
          { id: 'beta', label: 'Beta Allowlist', icon: UserPlus },
          { id: 'settings', label: 'Settings & Channels', icon: Settings },
          { id: 'moderators', label: 'Moderators', icon: ShieldAlert },
        ]
      : []),
  ];

  return (
    <div className="w-full max-w-6xl mx-auto px-3 sm:px-6 py-5 sm:py-7 space-y-5">
      <SEO title="Community Moderation | JAHZJOURNALS" noindex />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <ShieldAlert size={20} className="text-emerald-500" />
            <h1 className="text-xl sm:text-2xl font-black text-foreground">
              Community Moderation
            </h1>
          </div>
          <p className="text-xs sm:text-sm text-muted mt-0.5">
            Review reports, protect member safety, and keep audit logs immutable.
          </p>
        </div>

        <Link
          to="/community"
          className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-border bg-surface px-3.5 py-2 text-xs font-bold text-foreground hover:bg-surface-muted transition"
        >
          <ArrowLeft size={14} />
          Open Community
        </Link>
      </div>

      {/* Expanded Safe Aggregate Metrics */}
      {overview && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          {[
            { label: 'Beta Members', value: overview.activeBetaMembers ?? 0, tone: 'text-emerald-500' },
            { label: 'Awaiting Review', value: overview.pendingReviewCount ?? 0, tone: (overview.pendingReviewCount || 0) > 0 ? 'text-amber-500' : 'text-foreground' },
            { label: 'Open Reports (7d)', value: `${overview.openReports ?? 0} / ${overview.totalReports7d ?? 0}`, tone: (overview.openReports || 0) > 0 ? 'text-rose-500' : 'text-foreground' },
            { label: 'Avg Turnaround', value: overview.avgModerationTurnaroundMinutes !== null && overview.avgModerationTurnaroundMinutes !== undefined ? `${overview.avgModerationTurnaroundMinutes}m` : '—', tone: 'text-sky-500' },
            { label: 'Muted / Banned', value: `${overview.activeMutes ?? 0} / ${(overview.suspendedUsers || 0) + (overview.bannedUsers || 0)}`, tone: 'text-amber-500' },
            { label: 'Notif Failures', value: overview.notificationDeliveryFailures ?? 0, tone: (overview.notificationDeliveryFailures || 0) > 0 ? 'text-rose-500' : 'text-foreground' },
          ].map((stat) => (
            <div key={stat.label} className="rounded-2xl border border-border bg-surface p-3.5">
              <div className="text-[10px] font-bold uppercase tracking-wider text-muted">{stat.label}</div>
              <div className={`text-xl font-black mt-1 ${stat.tone}`}>{stat.value}</div>
            </div>
          ))}
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-1.5 border-b border-border pb-3">
        {tabs.map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`min-h-[40px] inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs sm:text-sm font-bold transition ${
                active
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30'
                  : 'bg-surface border border-border text-muted hover:text-foreground'
              }`}
            >
              <Icon size={15} />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* REPORTS TAB */}
      {tab === 'reports' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="w-44">
              <CustomSelect value={reportFilter} onChange={setReportFilter} options={REPORT_STATUS_OPTIONS} />
            </div>
            <button
              type="button"
              onClick={loadReports}
              className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-border bg-surface px-3 py-2 text-xs font-bold text-foreground hover:bg-surface-muted"
            >
              <RefreshCw size={14} />
              Refresh
            </button>
          </div>

          {reports.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-border bg-surface p-10 text-center text-sm text-muted">
              <CheckCircle2 size={26} className="mx-auto mb-2 text-emerald-500" />
              No reports in this queue.
            </div>
          ) : (
            <div className="space-y-3">
              {reports.map((r) => (
                <div key={r.id} className="rounded-2xl border border-border bg-surface p-4 sm:p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="rounded-full bg-rose-500/15 border border-rose-500/30 px-2.5 py-0.5 font-bold text-rose-700 dark:text-rose-300">
                        {r.category.replace(/_/g, ' ')}
                      </span>
                      <span className="rounded-full bg-surface-muted border border-border px-2.5 py-0.5 font-bold text-foreground">
                        {r.targetType}
                      </span>
                      <span className="text-muted">Reported {formatRelativeTime(r.createdAt)}</span>
                    </div>
                    <span className="text-xs font-bold uppercase text-muted">{r.status}</span>
                  </div>

                  {r.target && (
                    <div className="rounded-xl border border-border bg-surface-muted/70 p-3 text-sm space-y-1">
                      <div className="text-xs font-bold text-muted">
                        By {r.target.author?.displayName || 'Member'}
                        {r.target.channelName ? ` in #${r.target.channelName}` : ''}
                      </div>
                      <div className="font-bold text-foreground">{r.target.title}</div>
                      <p className="text-xs text-foreground/90 whitespace-pre-wrap break-words">{r.target.body}</p>
                    </div>
                  )}

                  {r.details && (
                    <p className="text-xs text-muted">
                      <span className="font-bold text-foreground">Reporter note:</span> {r.details}
                    </p>
                  )}

                  {r.status === 'OPEN' ? (
                    <div className="pt-2 border-t border-border/70 grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div className="space-y-2">
                        <CustomSelect
                          value={reportDecisions[r.id] || 'DISMISS'}
                          onChange={(val) => setReportDecisions((prev) => ({ ...prev, [r.id]: val }))}
                          options={DECISION_OPTIONS}
                        />
                        <input
                          type="text"
                          value={reportReasons[r.id] || ''}
                          onChange={(e) => setReportReasons((prev) => ({ ...prev, [r.id]: e.target.value }))}
                          placeholder="Public reason (shown to member)"
                          className="w-full min-h-[40px] rounded-xl border border-border bg-surface-muted px-3 text-xs text-foreground"
                        />
                      </div>
                      <div className="space-y-2">
                        <input
                          type="text"
                          value={reportNotes[r.id] || ''}
                          onChange={(e) => setReportNotes((prev) => ({ ...prev, [r.id]: e.target.value }))}
                          placeholder="Internal staff note (never shown to members)"
                          className="w-full min-h-[40px] rounded-xl border border-border bg-surface-muted px-3 text-xs text-foreground"
                        />
                        <button
                          type="button"
                          disabled={resolvingId === r.id}
                          onClick={() => handleResolveReport(r)}
                          className="w-full min-h-[40px] rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white transition disabled:opacity-50"
                        >
                          {resolvingId === r.id ? 'Resolving...' : 'Resolve Report'}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="text-xs text-muted border-t border-border/70 pt-2">
                      Resolved as <span className="font-bold text-foreground">{r.resolutionAction}</span>
                      {r.resolutionNote ? ` · Internal note: ${r.resolutionNote}` : ''}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* MEMBERS TAB */}
      {tab === 'members' && (
        <div className="space-y-4">
          <div className="flex gap-2">
            <input
              type="search"
              value={memberSearch}
              onChange={(e) => setMemberSearch(e.target.value)}
              placeholder="Search username..."
              className="flex-1 min-h-[42px] rounded-xl border border-border bg-surface px-3.5 text-sm text-foreground"
            />
            <button
              type="button"
              onClick={loadMembers}
              className="min-h-[42px] rounded-xl bg-emerald-600 px-4 text-xs font-bold text-white"
            >
              Search
            </button>
          </div>

          <div className="rounded-2xl border border-border bg-surface overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm min-w-[680px]">
              <thead className="border-b border-border bg-surface-muted/70 text-[11px] uppercase tracking-wider text-muted">
                <tr>
                  <th className="px-4 py-3">Member</th>
                  <th className="px-4 py-3">Community Role</th>
                  <th className="px-4 py-3">Access</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                {members.map((m) => (
                  <tr key={m.userId}>
                    <td className="px-4 py-3">
                      <div className="font-bold text-foreground">{m.displayName}</div>
                      <div className="text-[11px] text-muted">
                        {m.username ? `@${m.username}` : 'No username yet'}
                        {viewerMeta.isSuperAdmin && m.email ? ` · ${m.email}` : ''}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <span className="rounded-full border border-border bg-surface-muted px-2.5 py-0.5 text-[11px] font-bold">
                        {m.communityRole}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <span className="font-semibold text-foreground">{m.accessStatus}</span>
                      {m.isMuted && <span className="ml-2 text-[11px] font-bold text-amber-500">MUTED</span>}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-1.5 flex-wrap">
                        {m.isMuted ? (
                          <button type="button" onClick={() => handleMemberAction(m, 'UNMUTE')} className="rounded-lg border border-border px-2.5 py-1 text-[11px] font-bold">
                            Unmute
                          </button>
                        ) : (
                          <button type="button" onClick={() => handleMemberAction(m, 'MUTE')} className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-[11px] font-bold text-amber-700 dark:text-amber-300">
                            Mute
                          </button>
                        )}
                        {m.accessStatus === 'ACTIVE' ? (
                          <>
                            <button type="button" onClick={() => handleMemberAction(m, 'SUSPEND')} className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-[11px] font-bold text-rose-700 dark:text-rose-300">
                              Suspend
                            </button>
                            <button type="button" onClick={() => handleMemberAction(m, 'BAN')} className="rounded-lg border border-rose-500/40 bg-rose-600/15 px-2.5 py-1 text-[11px] font-bold text-rose-700 dark:text-rose-300 inline-flex items-center gap-1">
                              <Ban size={11} /> Ban
                            </button>
                          </>
                        ) : (
                          <button type="button" onClick={() => handleMemberAction(m, 'RESTORE')} className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                            Restore
                          </button>
                        )}
                        {viewerMeta.isSuperAdmin && (
                          m.communityRole === 'MODERATOR' ? (
                            <button type="button" onClick={() => handleAssignMod(m, 'MEMBER')} className="rounded-lg border border-border px-2.5 py-1 text-[11px] font-bold inline-flex items-center gap-1">
                              <UserMinus size={11} /> Revoke Mod
                            </button>
                          ) : (
                            <button type="button" onClick={() => handleAssignMod(m, 'MODERATOR')} className="rounded-lg border border-sky-500/30 bg-sky-500/10 px-2.5 py-1 text-[11px] font-bold text-sky-700 dark:text-sky-300 inline-flex items-center gap-1">
                              <UserPlus size={11} /> Make Mod
                            </button>
                          )
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* AUDIT TAB */}
      {tab === 'audit' && (
        <div className="rounded-2xl border border-border bg-surface overflow-x-auto">
          <table className="w-full text-left text-xs sm:text-sm min-w-[680px]">
            <thead className="border-b border-border bg-surface-muted/70 text-[11px] uppercase tracking-wider text-muted">
              <tr>
                <th className="px-4 py-3">Time</th>
                <th className="px-4 py-3">Actor</th>
                <th className="px-4 py-3">Action</th>
                <th className="px-4 py-3">Target</th>
                <th className="px-4 py-3">Reason / Staff Note</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/70">
              {auditActions.map((a) => (
                <tr key={a.id}>
                  <td className="px-4 py-3 text-xs text-muted whitespace-nowrap">
                    {new Date(a.createdAt).toLocaleString()}
                  </td>
                  <td className="px-4 py-3 font-semibold text-foreground">{a.actor?.displayName || 'Staff'}</td>
                  <td className="px-4 py-3">
                    <span className="rounded-full bg-surface-muted border border-border px-2 py-0.5 text-[11px] font-bold">
                      {a.actionType}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-xs text-muted">
                    {a.targetType} {a.targetUser?.displayName ? `· ${a.targetUser.displayName}` : ''}
                  </td>
                  <td className="px-4 py-3 text-xs">
                    {a.reason && <div className="text-foreground">{a.reason}</div>}
                    {a.internalNote && <div className="text-amber-600 dark:text-amber-300 mt-0.5">Note: {a.internalNote}</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* REVIEW QUEUE (First 2 Contributions Beta Protection) */}
      {tab === 'review' && (
        <div className="space-y-3">
          {reviewItems.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-border bg-surface p-10 text-center text-sm text-muted">
              No pending new-member contributions waiting for review.
            </div>
          ) : (
            reviewItems.map((item) => (
              <div key={`${item.targetType}-${item.id}`} className="rounded-2xl border border-amber-500/35 bg-surface p-4 sm:p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="rounded-full bg-amber-500/15 border border-amber-500/30 px-2 py-0.5 font-bold text-amber-700 dark:text-amber-300">
                      Pending {item.targetType}
                    </span>
                    <span className="font-bold text-foreground">
                      {item.author?.displayName || 'Member'}
                      {item.author?.username ? ` (@${item.author.username})` : ''}
                    </span>
                    {item.channelName && <span className="text-muted">in #{item.channelName}</span>}
                  </div>
                  <span className="text-[11px] text-muted">{formatRelativeTime(item.submittedAt)}</span>
                </div>

                {item.title && <h3 className="text-sm font-bold text-foreground">{item.title}</h3>}
                {item.postTitle && !item.title && (
                  <p className="text-[11px] text-muted">Replying to: <strong>{item.postTitle}</strong></p>
                )}
                <p className="text-sm text-foreground/90 whitespace-pre-wrap break-words">{item.body}</p>
                <CommunityStructuredCard
                  discussionType={item.discussionType}
                  structuredData={item.structuredData}
                  reflectionCard={item.reflectionCard}
                />

                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-border">
                  <button
                    type="button"
                    disabled={reviewBusyId === item.id}
                    onClick={() => handleReviewDecision(item, 'APPROVE')}
                    className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 px-3.5 text-xs font-bold text-white disabled:opacity-50"
                  >
                    <CheckCircle2 size={14} /> Approve
                  </button>
                  <button
                    type="button"
                    disabled={reviewBusyId === item.id}
                    onClick={() => handleReviewDecision(item, 'REJECT')}
                    className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 px-3.5 text-xs font-bold text-white disabled:opacity-50"
                  >
                    <Ban size={14} /> Reject
                  </button>
                  <button
                    type="button"
                    disabled={reviewBusyId === item.id}
                    onClick={() => handleReviewDecision(item, 'HIDE')}
                    className="min-h-[38px] rounded-xl border border-border bg-surface-muted px-3.5 text-xs font-bold text-foreground"
                  >
                    Hide
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* BETA ALLOWLIST (Super Admin only) */}
      {tab === 'beta' && viewerMeta.isSuperAdmin && (
        <div className="space-y-4">
          <form onSubmit={handleAddBetaMember} className="rounded-2xl border border-border bg-surface p-5 flex flex-col sm:flex-row gap-3">
            <input
              type="email"
              required
              value={betaEmail}
              onChange={(e) => setBetaEmail(e.target.value)}
              placeholder="Enter verified member email to invite to beta allowlist..."
              className="flex-1 min-h-[42px] rounded-xl border border-border bg-surface-muted px-3.5 text-sm text-foreground"
            />
            <button
              type="submit"
              disabled={addingBeta}
              className="min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 px-5 text-xs font-bold text-white disabled:opacity-50"
            >
              {addingBeta ? <Loader2 size={14} className="animate-spin" /> : <UserPlus size={14} />}
              Add to Beta
            </button>
          </form>

          <div className="rounded-2xl border border-border bg-surface overflow-hidden">
            {betaMembers.length === 0 ? (
              <div className="p-8 text-center text-sm text-muted">
                No DB-managed beta allowlist members yet. Env COMMUNITY_ALLOWLIST members and Super Admin/Moderators can also access ALLOWLIST_BETA.
              </div>
            ) : (
              <div className="divide-y divide-border">
                {betaMembers.map((m) => (
                  <div key={m.userId} className="p-4 flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-sm font-bold text-foreground truncate">
                        {m.name} {m.username ? <span className="text-muted font-medium">(@{m.username})</span> : null}
                      </div>
                      <div className="text-xs text-muted">
                        {m.email} · {m.emailVerified ? 'Email verified' : 'Unverified (read-only)'} · {m.approvedContributionsCount || 0} approved contributions
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemoveBetaMember(m.userId)}
                      className="min-h-[36px] inline-flex items-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 text-xs font-bold text-rose-700 dark:text-rose-300"
                    >
                      <UserMinus size={13} /> Remove
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUPER ADMIN SETTINGS & CHANNELS */}
      {tab === 'settings' && viewerMeta.isSuperAdmin && settingsState && (
        <div className="space-y-5">
          <div className="rounded-2xl border border-border bg-surface p-5 space-y-4">
            <h2 className="text-base font-bold text-foreground">Rollout Mode &amp; Quality Guardrails</h2>
            <p className="text-xs text-muted">
              Env mode: <span className="font-mono font-bold text-foreground">{settingsState.envMode}</span>
              {' · '}Active rollout:{' '}
              <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400">
                {settingsState.rolloutMode || (settingsState.enabled ? 'ALL_VERIFIED_USERS' : 'OFF')}
              </span>
            </p>

            <div>
              <label className="block text-xs font-bold uppercase text-muted mb-1.5">Community Rollout Mode</label>
              <CustomSelect
                value={settingsState.settings.rolloutMode || (settingsState.settings.enabled ? 'ALL_VERIFIED_USERS' : 'OFF')}
                onChange={(val) =>
                  setSettingsState((prev) => ({
                    ...prev,
                    settings: { ...prev.settings, rolloutMode: val, enabled: val === 'ALL_VERIFIED_USERS' },
                  }))
                }
                options={COMMUNITY_ROLLOUT_MODE_OPTIONS}
              />
            </div>

            <div>
              <label className="block text-xs font-bold uppercase text-muted mb-1.5">New Member Review Threshold (first N contributions)</label>
              <input
                type="number"
                min={0}
                max={5}
                value={settingsState.settings.newMemberReviewThreshold ?? 2}
                onChange={(e) =>
                  setSettingsState((prev) => ({
                    ...prev,
                    settings: { ...prev.settings, newMemberReviewThreshold: Number(e.target.value) },
                  }))
                }
                className="w-full sm:w-40 min-h-[42px] rounded-xl border border-border bg-surface-muted px-3 text-sm text-foreground"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold uppercase text-muted mb-1.5">Moderation Visibility</label>
                <CustomSelect
                  value={settingsState.settings.moderationVisibility}
                  onChange={(val) =>
                    setSettingsState((prev) => ({
                      ...prev,
                      settings: { ...prev.settings, moderationVisibility: val },
                    }))
                  }
                  options={VISIBILITY_OPTIONS}
                />
              </div>
              <div>
                <label className="block text-xs font-bold uppercase text-muted mb-1.5">Edit Window (minutes)</label>
                <input
                  type="number"
                  min={5}
                  max={120}
                  value={settingsState.settings.editWindowMinutes}
                  onChange={(e) =>
                    setSettingsState((prev) => ({
                      ...prev,
                      settings: { ...prev.settings, editWindowMinutes: Number(e.target.value) },
                    }))
                  }
                  className="w-full min-h-[42px] rounded-xl border border-border bg-surface-muted px-3 text-sm text-foreground"
                />
              </div>
              <div>
                <label className="block text-xs font-bold uppercase text-muted mb-1.5">New Account Cooldown (hours)</label>
                <input
                  type="number"
                  min={0}
                  max={720}
                  value={settingsState.settings.newAccountCooldownHours}
                  onChange={(e) =>
                    setSettingsState((prev) => ({
                      ...prev,
                      settings: { ...prev.settings, newAccountCooldownHours: Number(e.target.value) },
                    }))
                  }
                  className="w-full min-h-[42px] rounded-xl border border-border bg-surface-muted px-3 text-sm text-foreground"
                />
              </div>
              <div>
                <label className="block text-xs font-bold uppercase text-muted mb-1.5">Max Posts / Hour</label>
                <input
                  type="number"
                  min={1}
                  max={60}
                  value={settingsState.settings.maxPostsPerHour}
                  onChange={(e) =>
                    setSettingsState((prev) => ({
                      ...prev,
                      settings: { ...prev.settings, maxPostsPerHour: Number(e.target.value) },
                    }))
                  }
                  className="w-full min-h-[42px] rounded-xl border border-border bg-surface-muted px-3 text-sm text-foreground"
                />
              </div>
            </div>

            <button
              type="button"
              disabled={savingSettings}
              onClick={handleSaveSettings}
              className="min-h-[42px] rounded-xl bg-emerald-600 hover:bg-emerald-500 px-5 text-sm font-bold text-white disabled:opacity-50"
            >
              {savingSettings ? 'Saving...' : 'Save Settings'}
            </button>
          </div>

          <div className="rounded-2xl border border-border bg-surface p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-bold text-foreground">Channels ({channels.length})</h2>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => api.post('/admin/community/seed-welcome').then(({ data }) => toast.success(data.message || 'Welcome post verified.')).catch((err) => toast.error(err.response?.data?.message || 'Failed to seed welcome post.'))}
                  className="min-h-[36px] inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 text-xs font-bold text-emerald-700 dark:text-emerald-300"
                >
                  <Sparkles size={13} /> Seed Official Welcome
                </button>
                <button
                  type="button"
                  onClick={() => api.post('/admin/community/channels/seed-defaults').then(() => { toast.success('Default channels verified.'); loadSuperAdminData(); })}
                  className="min-h-[36px] rounded-xl border border-border bg-surface-muted px-3 text-xs font-bold"
                >
                  Ensure Default Channels
                </button>
              </div>
            </div>

            <div className="space-y-2">
              {channels.map((ch, idx) => (
                <div key={ch.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface-muted/50 p-3">
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-foreground">
                      #{ch.name} {!ch.isActive && <span className="ml-1 text-[10px] font-bold uppercase text-rose-500">(Archived)</span>}
                    </div>
                    <div className="text-xs text-muted truncate">{ch.description}</div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => handleMoveChannel(idx, -1)}
                      aria-label={`Move ${ch.name} up`}
                      className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg border border-border bg-surface disabled:opacity-40"
                    >
                      <ArrowUp size={13} />
                    </button>
                    <button
                      type="button"
                      disabled={idx === channels.length - 1}
                      onClick={() => handleMoveChannel(idx, 1)}
                      aria-label={`Move ${ch.name} down`}
                      className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg border border-border bg-surface disabled:opacity-40"
                    >
                      <ArrowDown size={13} />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleToggleChannel(ch, 'isLocked')}
                      className="min-h-[34px] inline-flex items-center gap-1 rounded-lg border border-border bg-surface px-2.5 text-xs font-bold"
                    >
                      {ch.isLocked ? <Lock size={12} className="text-amber-500" /> : <Unlock size={12} />}
                      {ch.isLocked ? 'Locked' : 'Open'}
                    </button>
                    {ch.isActive ? (
                      <button
                        type="button"
                        onClick={() => handleArchiveChannel(ch)}
                        className="min-h-[34px] rounded-lg px-2.5 text-xs font-bold border border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300"
                      >
                        Archive
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleToggleChannel(ch, 'isActive')}
                        className="min-h-[34px] rounded-lg px-2.5 text-xs font-bold border border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                      >
                        Restore
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <form onSubmit={handleCreateChannel} className="pt-3 border-t border-border grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input
                type="text"
                placeholder="Slug (e.g. weekly-lessons)"
                value={newChannel.slug}
                onChange={(e) => setNewChannel((p) => ({ ...p, slug: e.target.value }))}
                required
                className="min-h-[40px] rounded-xl border border-border bg-surface-muted px-3 text-xs text-foreground"
              />
              <input
                type="text"
                placeholder="Channel Name"
                value={newChannel.name}
                onChange={(e) => setNewChannel((p) => ({ ...p, name: e.target.value }))}
                required
                className="min-h-[40px] rounded-xl border border-border bg-surface-muted px-3 text-xs text-foreground"
              />
              <input
                type="text"
                placeholder="Short description"
                value={newChannel.description}
                onChange={(e) => setNewChannel((p) => ({ ...p, description: e.target.value }))}
                required
                className="sm:col-span-2 min-h-[40px] rounded-xl border border-border bg-surface-muted px-3 text-xs text-foreground"
              />
              <button
                type="submit"
                className="sm:col-span-2 min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white"
              >
                <Plus size={14} /> Add Channel
              </button>
            </form>
          </div>
        </div>
      )}

      {/* SUPER ADMIN MODERATORS TAB */}
      {tab === 'moderators' && viewerMeta.isSuperAdmin && (
        <div className="rounded-2xl border border-border bg-surface p-5 space-y-4">
          <h2 className="text-base font-bold text-foreground">Assigned Community Moderators ({moderators.length})</h2>
          <p className="text-xs text-muted">
            Community moderation permissions are stored separately from main platform roles. Use the Members tab to assign or revoke moderators.
          </p>
          {moderators.length === 0 ? (
            <p className="text-sm text-muted py-4">No dedicated Community Moderators assigned yet. Super Admins always retain moderation access.</p>
          ) : (
            <div className="space-y-2">
              {moderators.map((mod) => (
                <div key={mod.userId} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface-muted/50 p-3">
                  <div>
                    <div className="text-sm font-bold text-foreground">{mod.name}</div>
                    <div className="text-xs text-muted">
                      {mod.username ? `@${mod.username}` : 'No username'} · {mod.email} · Platform role: {mod.platformRole}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleAssignMod({ userId: mod.userId, displayName: mod.name }, 'MEMBER')}
                    className="min-h-[36px] rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 text-xs font-bold text-rose-700 dark:text-rose-300"
                  >
                    Revoke Mod
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default CommunityModerationPage;
