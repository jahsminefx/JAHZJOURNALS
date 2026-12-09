import React, { useState, useEffect } from 'react';
import {
  Bell,
  Send,
  Users,
  AlertTriangle,
  Info,
  CheckCircle,
  ShieldAlert,
  X,
  RotateCw,
  Ban,
  Trash2,
  Edit3,
} from 'lucide-react';
import api from '../../../utils/api';
import toast from 'react-hot-toast';
import { useAuth } from '../../../context/useAuth';
import { CustomSelect } from '../../../components/common/CustomSelect';
import dialog from '../../../components/common/dialog/dialogService';

const ROLE_OPTIONS = [
  { value: 'TRADER', label: 'Traders (TRADER)' },
  { value: 'MENTOR', label: 'Mentors (MENTOR)' },
  { value: 'SUPPORT', label: 'Support Staff (SUPPORT)' },
  { value: 'ADMIN', label: 'Admins (ADMIN)' },
];

const NotificationCenterTab = () => {
  const { user } = useAuth();
  const isSuperAdmin = user?.role === 'SUPER_ADMIN';

  const [notifications, setNotifications] = useState([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingNotif, setEditingNotif] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [busyId, setBusyId] = useState(null);

  const [formData, setFormData] = useState({
    title: '',
    message: '',
    category: 'INFO',
    targetMode: isSuperAdmin ? 'ALL' : 'USERS',
    targetRole: 'TRADER',
    userIdsRaw: '',
    actionUrl: '/notifications',
  });

  useEffect(() => {
    fetchNotifications();
  }, []);

  const fetchNotifications = async () => {
    try {
      setLoading(true);
      const res = await api.get('/admin/communications/notifications');
      setNotifications(Array.isArray(res.data) ? res.data : []);
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to load notifications');
    } finally {
      setLoading(false);
    }
  };

  const openCreateModal = () => {
    setEditingNotif(null);
    setFormData({
      title: '',
      message: '',
      category: 'INFO',
      targetMode: isSuperAdmin ? 'ALL' : 'USERS',
      targetRole: 'TRADER',
      userIdsRaw: '',
      actionUrl: '/notifications',
    });
    setModalOpen(true);
  };

  const openEditModal = (n) => {
    setEditingNotif(n);
    setFormData({
      title: n.title || '',
      message: n.message || '',
      category: n.category || 'INFO',
      targetMode: 'ALL',
      targetRole: 'TRADER',
      userIdsRaw: '',
      actionUrl: n.actionUrl || '/notifications',
    });
    setModalOpen(true);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!formData.title.trim() || !formData.message.trim()) {
      return toast.error('Title and message are required');
    }

    if (editingNotif) {
      try {
        setSubmitting(true);
        await api.put(`/admin/communications/notifications/${editingNotif.id}`, {
          title: formData.title.trim(),
          message: formData.message.trim(),
          category: formData.category,
          actionUrl: formData.actionUrl.trim() || '/notifications',
        });
        toast.success('Notification updated');
        setModalOpen(false);
        fetchNotifications();
      } catch (err) {
        toast.error(err.response?.data?.error || 'Failed to update notification');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    const parsedUserIds = formData.userIdsRaw
      .split(/[\s,]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    if (formData.targetMode === 'USERS' && parsedUserIds.length === 0) {
      return toast.error('Provide at least one target user ID.');
    }

    const isGlobal = formData.targetMode === 'ALL';
    if (isGlobal || formData.category === 'SYSTEM_ALERT') {
      const ok = await dialog.confirm({
        title: 'Confirm Privileged Broadcast',
        message: isGlobal
          ? 'This will dispatch an In-App and eligible Web Push notification across platform accounts. Continue?'
          : 'Confirm sending a System Alert notification?',
        confirmText: 'Confirm & Dispatch',
        cancelText: 'Cancel',
        variant: 'warning',
      });
      if (!ok) return;
    }

    try {
      setSubmitting(true);
      await api.post('/admin/communications/notifications', {
        title: formData.title.trim(),
        message: formData.message.trim(),
        category: formData.category,
        actionUrl: formData.actionUrl.trim() || '/notifications',
        isGlobal,
        userIds: formData.targetMode === 'USERS' ? parsedUserIds : [],
        targetRoles: formData.targetMode === 'ROLE' ? [formData.targetRole] : [],
      });

      toast.success('Notification dispatched cleanly');
      setModalOpen(false);
      fetchNotifications();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to push notification');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRetry = async (id) => {
    try {
      setBusyId(id);
      const res = await api.post(`/admin/communications/notifications/${id}/retry`);
      toast.success(`Retry complete (${res.data?.result?.succeeded || 0} succeeded)`);
      fetchNotifications();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Retry failed');
    } finally {
      setBusyId(null);
    }
  };

  const handleCancel = async (id) => {
    const ok = await dialog.confirm({
      title: 'Cancel Notification',
      message: 'Mark this notification cancelled so users can no longer see it in active feeds?',
      confirmText: 'Cancel Notification',
      cancelText: 'Keep Active',
      variant: 'warning',
    });
    if (!ok) return;

    try {
      setBusyId(id);
      await api.post(`/admin/communications/notifications/${id}/cancel`);
      toast.success('Notification cancelled');
      fetchNotifications();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to cancel notification');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (id) => {
    const ok = await dialog.confirm({
      title: 'Delete Notification Definition',
      message: 'Permanently delete this notification definition and its recipient logs?',
      confirmText: 'Delete Permanently',
      cancelText: 'Keep',
      variant: 'danger',
    });
    if (!ok) return;

    try {
      setBusyId(id);
      await api.delete(`/admin/communications/notifications/${id}`);
      toast.success('Notification deleted');
      fetchNotifications();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to delete notification');
    } finally {
      setBusyId(null);
    }
  };

  const getIcon = (category) => {
    switch (category) {
      case 'WARNING':
        return <AlertTriangle className="text-amber-600 dark:text-amber-400" size={18} />;
      case 'ERROR':
      case 'SYSTEM_ALERT':
      case 'SERVICE_STATUS':
        return <ShieldAlert className="text-rose-600 dark:text-rose-400" size={18} />;
      case 'SUCCESS':
        return <CheckCircle className="text-emerald-600 dark:text-emerald-400" size={18} />;
      default:
        return <Info className="text-indigo-600 dark:text-indigo-400" size={18} />;
    }
  };

  const targetScopeOptions = isSuperAdmin
    ? [
        { value: 'ALL', label: 'All Eligible Users (Global Broadcast)' },
        { value: 'ROLE', label: 'Specific User Role (e.g. TRADER / MENTOR)' },
        { value: 'USERS', label: 'Specific User ID(s)' },
      ]
    : [{ value: 'USERS', label: 'Targeted User ID(s) (max 50 users)' }];

  const categoryOptions = [
    { value: 'INFO', label: 'INFO (General Update)' },
    { value: 'WARNING', label: 'WARNING (Notice / Alert)' },
    { value: 'SUCCESS', label: 'SUCCESS (Milestone / Update)' },
    { value: 'PROMOTION', label: 'PROMOTION (Opt-In Marketing Users)' },
    ...(isSuperAdmin
      ? [{ value: 'SYSTEM_ALERT', label: 'SYSTEM ALERT (Super Admin Mandatory)' }]
      : []),
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h3 className="text-base font-bold text-foreground flex items-center gap-2">
            <Bell className="text-indigo-500" size={18} /> Platform Notifications & Alerts
          </h3>
          <p className="text-xs text-muted-foreground mt-0.5">
            {isSuperAdmin
              ? 'Audit notification dispatches, send role-scoped broadcasts, retry failed deliveries, or cancel/delete items.'
              : 'View recent alerts and send scoped notifications to explicit target user IDs.'}
          </p>
        </div>

        <button
          type="button"
          onClick={openCreateModal}
          className="flex items-center justify-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 rounded-xl text-xs font-bold shadow-md shadow-indigo-500/20 transition whitespace-nowrap self-start sm:self-auto"
        >
          <Send size={14} /> Send Manual Push
        </button>
      </div>

      <div className="bg-surface border border-border rounded-2xl overflow-hidden shadow-sm">
        {loading ? (
          <div className="p-8 text-center text-muted-foreground text-xs font-medium">
            Loading alert feed...
          </div>
        ) : notifications.length === 0 ? (
          <div className="p-8 text-center text-muted-foreground text-xs">
            No manual notifications or system alerts logged yet.
          </div>
        ) : (
          <div className="divide-y divide-border">
            {notifications.map((n) => (
              <div key={n.id} className="p-4 hover:bg-surface-muted/50 transition flex gap-3 items-start text-xs">
                <div className="mt-0.5 p-2 bg-surface rounded-xl border border-border shrink-0">
                  {getIcon(n.category)}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap justify-between items-center gap-2 mb-1">
                    <div className="flex items-center gap-2 min-w-0">
                      <h4 className="font-bold text-foreground break-words">{n.title}</h4>
                      {n.status === 'CANCELLED' && (
                        <span className="px-2 py-0.5 rounded bg-rose-500/15 text-rose-700 dark:text-rose-400 text-[10px] font-bold">
                          CANCELLED
                        </span>
                      )}
                    </div>
                    <span className="text-[11px] text-muted-foreground">
                      {new Date(n.createdAt).toLocaleString()}
                    </span>
                  </div>
                  <p className="text-foreground/85 leading-relaxed break-words">{n.message}</p>
                  <div className="flex flex-wrap justify-between items-center gap-2 mt-2.5 pt-2 border-t border-border">
                    <div className="flex flex-wrap items-center gap-2 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      <span className="flex items-center gap-1">
                        <Users size={13} /> {n._count?.recipients || 0} Recipients
                      </span>
                      <span>• {n._count?.deliveries || 0} Delivery Logs</span>
                      <span>• {n.type}</span>
                      {n.isGlobal && (
                        <span className="px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-700 dark:text-indigo-400">
                          Global
                        </span>
                      )}
                    </div>

                    {isSuperAdmin && (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEditModal(n)}
                          disabled={busyId === n.id}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-border text-[11px] hover:bg-surface transition"
                          title="Edit"
                        >
                          <Edit3 size={12} /> Edit
                        </button>
                        {n.status !== 'CANCELLED' && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleRetry(n.id)}
                              disabled={busyId === n.id}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-border text-[11px] hover:bg-surface transition"
                              title="Retry failed push deliveries"
                            >
                              <RotateCw size={12} /> Retry
                            </button>
                            <button
                              type="button"
                              onClick={() => handleCancel(n.id)}
                              disabled={busyId === n.id}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-amber-500/30 text-amber-700 dark:text-amber-400 text-[11px] hover:bg-amber-500/10 transition"
                              title="Cancel notification"
                            >
                              <Ban size={12} /> Cancel
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => handleDelete(n.id)}
                          disabled={busyId === n.id}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-rose-500/30 text-rose-700 dark:text-rose-400 text-[11px] hover:bg-rose-500/10 transition"
                          title="Delete permanently"
                        >
                          <Trash2 size={12} /> Delete
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-fade-in">
          <div className="bg-surface border border-border rounded-2xl w-full max-w-md shadow-2xl overflow-hidden text-xs">
            <div className="p-4 border-b border-border flex justify-between items-center">
              <h3 className="text-sm font-bold text-foreground flex items-center gap-2">
                <Send size={16} className="text-indigo-500" />{' '}
                {editingNotif ? 'Edit Notification' : 'Send Push Notification'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="text-muted-foreground hover:text-foreground transition p-1"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-5 space-y-4">
              {!editingNotif && (
                <div>
                  <label className="block text-foreground font-semibold mb-1">Target Audience</label>
                  <CustomSelect
                    value={formData.targetMode}
                    onChange={(val) => setFormData({ ...formData, targetMode: val })}
                    options={targetScopeOptions}
                    aria-label="Target Audience"
                  />
                </div>
              )}

              {!editingNotif && formData.targetMode === 'ROLE' && isSuperAdmin && (
                <div>
                  <label className="block text-foreground font-semibold mb-1">Role</label>
                  <CustomSelect
                    value={formData.targetRole}
                    onChange={(val) => setFormData({ ...formData, targetRole: val })}
                    options={ROLE_OPTIONS}
                    aria-label="Target Role"
                  />
                </div>
              )}

              {!editingNotif && formData.targetMode === 'USERS' && (
                <div>
                  <label className="block text-foreground font-semibold mb-1">
                    Target User ID(s) (comma-separated)
                  </label>
                  <input
                    type="text"
                    value={formData.userIdsRaw}
                    onChange={(e) => setFormData({ ...formData, userIdsRaw: e.target.value })}
                    placeholder="uuid-1, uuid-2"
                    className="w-full bg-background border border-border rounded-xl px-3 py-2 text-xs text-foreground outline-none focus:border-indigo-500"
                    required
                  />
                </div>
              )}

              <div>
                <label className="block text-foreground font-semibold mb-1">Notification Title</label>
                <input
                  type="text"
                  value={formData.title}
                  onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                  placeholder="e.g. Scheduled Maintenance Notice"
                  className="w-full bg-background border border-border rounded-xl px-3 py-2 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-indigo-500"
                  required
                />
              </div>

              <div>
                <label className="block text-foreground font-semibold mb-1">Message Body</label>
                <textarea
                  rows={3}
                  value={formData.message}
                  onChange={(e) => setFormData({ ...formData, message: e.target.value })}
                  placeholder="Type concise, specific message..."
                  className="w-full bg-background border border-border rounded-xl p-3 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-indigo-500 resize-none"
                  required
                />
              </div>

              <div>
                <label className="block text-foreground font-semibold mb-1">Category / Severity</label>
                <CustomSelect
                  value={formData.category}
                  onChange={(val) => setFormData({ ...formData, category: val })}
                  options={categoryOptions}
                  aria-label="Notification Category"
                />
              </div>

              <div>
                <label className="block text-foreground font-semibold mb-1">Deep Link Path</label>
                <input
                  type="text"
                  value={formData.actionUrl}
                  onChange={(e) => setFormData({ ...formData, actionUrl: e.target.value })}
                  placeholder="/notifications"
                  className="w-full bg-background border border-border rounded-xl px-3 py-2 text-xs text-foreground outline-none focus:border-indigo-500"
                />
              </div>

              <div className="flex flex-col-reverse sm:flex-row justify-end gap-2.5 pt-3 border-t border-border">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 rounded-xl text-xs text-muted-foreground hover:text-foreground hover:bg-surface-muted transition"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-bold px-5 py-2 rounded-xl shadow-md transition flex items-center justify-center gap-2"
                >
                  <Send size={13} />
                  {submitting ? 'Saving...' : editingNotif ? 'Save Changes' : 'Dispatch Notification'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default NotificationCenterTab;
