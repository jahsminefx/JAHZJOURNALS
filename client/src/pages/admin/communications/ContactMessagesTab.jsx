import React, { useState, useEffect, useRef } from 'react';
import { 
  ArrowLeft,
  Search, 
  Mail, 
  Send, 
  MessageSquare, 
  Lock, 
  Paperclip,
  Ticket
} from 'lucide-react';
import api from '../../../utils/api';
import toast from 'react-hot-toast';
import { dialog } from '../../../components/common/dialog';
import { useAuth } from '../../../context/useAuth';
import { FormSelect } from '../../../components/common/CustomSelect';

const ContactMessagesTab = () => {
  const { user: currentUser } = useAuth();
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [statusTab, setStatusTab] = useState('ALL'); // 'ALL' | 'ASSIGNED_TO_ME' | 'OPEN' | 'WAITING_FOR_USER' | 'RESOLVED' | 'CLOSED'
  const [priorityFilter, setPriorityFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [search, setSearch] = useState('');
  
  const [selectedThread, setSelectedThread] = useState(null);
  const [mobileShowThread, setMobileShowThread] = useState(false);
  const [threadLoading, setThreadLoading] = useState(false);
  const [replyText, setReplyText] = useState('');
  const [isInternalNote, setIsInternalNote] = useState(false);
  const [sendingReply, setSendingReply] = useState(false);
  const [staffUsers, setStaffUsers] = useState([]);
  const [availableTemplates, setAvailableTemplates] = useState([]);
  const [convertingTicket, setConvertingTicket] = useState(false);
  const chatBottomRef = useRef(null);

  useEffect(() => {
    fetchTemplates();
  }, []);

  useEffect(() => {
    if (currentUser) {
      fetchStaffUsers();
    }
  }, [currentUser?.id, currentUser?.role]);

  const fetchTemplates = async () => {
    try {
      const res = await api.get('/admin/communications/templates');
      setAvailableTemplates(res.data || []);
    } catch (_) {}
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchMessages();
    }, 300);
    return () => clearTimeout(timer);
  }, [statusTab, priorityFilter, categoryFilter, search, currentUser?.id]);

  const fetchStaffUsers = async () => {
    if (!['SUPER_ADMIN', 'ADMIN'].includes(currentUser?.role)) {
      setStaffUsers(currentUser ? [currentUser] : []);
      return;
    }
    try {
      const res = await api.get('/admin/users');
      const usersList = res.data?.users || (Array.isArray(res.data) ? res.data : []);
      const staff = usersList.filter(u => ['SUPER_ADMIN', 'ADMIN', 'SUPPORT', 'MODERATOR'].includes(u.role));
      setStaffUsers(staff);
    } catch (err) {
      console.error('Error loading staff users:', err);
      if (currentUser) setStaffUsers([currentUser]);
    }
  };

  const fetchMessages = async () => {
    try {
      setLoading(true);
      const params = {};
      if (statusTab !== 'ALL' && statusTab !== 'ASSIGNED_TO_ME') params.status = statusTab;
      if (priorityFilter) params.priority = priorityFilter;
      if (categoryFilter) params.category = categoryFilter;
      if (search) params.search = search;

      const res = await api.get('/admin/communications/contact', { params });
      let list = Array.isArray(res.data) ? res.data : (res.data?.messages || []);

      if (statusTab === 'ASSIGNED_TO_ME') {
        list = currentUser?.id ? list.filter(m => m.assignedToId === currentUser.id) : [];
      }

      setMessages(list);

      // Auto select first message on desktop without forcing mobile into thread view
      if (list.length > 0 && !selectedThread) {
        openThread(list[0].id);
      }
    } catch (error) {
      console.error('Error in fetchMessages:', error);
      const errMsg = error.response?.data?.error || error.response?.data?.message || 'Failed to load support threads';
      toast.error(errMsg);
      setMessages([]);
    } finally {
      setLoading(false);
    }
  };

  const openThread = async (threadId) => {
    try {
      setThreadLoading(true);
      const res = await api.get(`/admin/communications/contact/${threadId}`);
      setSelectedThread(res.data);
      
      // Update unread count locally in list
      setMessages(prev => prev.map(m => m.id === threadId ? { ...m, unreadForAdmin: 0 } : m));
      
      setTimeout(() => {
        chatBottomRef.current?.scrollIntoView({ behavior: 'smooth' });
      }, 100);
    } catch (error) {
      console.error(error);
      toast.error('Failed to load conversation thread');
    } finally {
      setThreadLoading(false);
    }
  };

  // Real-time auto-polling every 2.5s so replies appear immediately without refresh
  useEffect(() => {
    let isCancelled = false;

    const syncSilently = async () => {
      if (selectedThread?.id) {
        try {
          const res = await api.get(`/admin/communications/contact/${selectedThread.id}`);
          if (!isCancelled && res.data) {
            setSelectedThread(prev => {
              if (!prev || prev.id !== res.data.id) return prev;
              const prevThreadCount = (prev.threads || []).length;
              const newThreadCount = (res.data.threads || []).length;
              const prevNotesCount = (prev.internalNotes || []).length;
              const newNotesCount = (res.data.internalNotes || []).length;

              if (
                prevThreadCount !== newThreadCount ||
                prevNotesCount !== newNotesCount ||
                prev.status !== res.data.status ||
                prev.priority !== res.data.priority ||
                prev.assignedToId !== res.data.assignedToId
              ) {
                return res.data;
              }
              return prev;
            });
          }
        } catch (_) {}
      }

      try {
        const params = {};
        if (statusTab !== 'ALL' && statusTab !== 'ASSIGNED_TO_ME') params.status = statusTab;
        if (priorityFilter) params.priority = priorityFilter;
        if (categoryFilter) params.category = categoryFilter;
        if (search) params.search = search;

        const res = await api.get('/admin/communications/contact', { params });
        let list = Array.isArray(res.data) ? res.data : (res.data?.messages || []);

        if (statusTab === 'ASSIGNED_TO_ME') {
          list = currentUser?.id ? list.filter(m => m.assignedToId === currentUser.id) : [];
        }

        if (!isCancelled) {
          setMessages(prev => {
            const prevHash = prev.map(m => `${m.id}-${m.status}-${m.unreadForAdmin}-${m.lastMessageAt}`).join('|');
            const newHash = list.map(m => `${m.id}-${m.status}-${m.unreadForAdmin}-${m.lastMessageAt}`).join('|');
            if (prevHash !== newHash) {
              return list;
            }
            return prev;
          });
        }
      } catch (_) {}
    };

    const interval = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        syncSilently();
      }
    }, 2500);

    return () => {
      isCancelled = true;
      clearInterval(interval);
    };
  }, [selectedThread?.id, statusTab, priorityFilter, categoryFilter, search, currentUser?.id]);

  const totalThreadItems = ((selectedThread?.threads || []).length) + ((selectedThread?.internalNotes || []).length);
  useEffect(() => {
    if (totalThreadItems > 0) {
      chatBottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [totalThreadItems]);

  const handleStatusUpdate = async (id, newStatus) => {
    try {
      await api.patch(`/admin/communications/contact/${id}/status`, { status: newStatus });
      toast.success(`Status updated to ${newStatus}`);
      setMessages(prev => prev.map(m => m.id === id ? { ...m, status: newStatus } : m));
      if (selectedThread?.id === id) {
        setSelectedThread(prev => ({ ...prev, status: newStatus }));
      }
    } catch (error) {
      toast.error('Failed to update status');
    }
  };

  const handlePriorityUpdate = async (id, newPriority) => {
    try {
      await api.patch(`/admin/communications/contact/${id}/priority`, { priority: newPriority });
      toast.success(`Priority updated to ${newPriority}`);
      setMessages(prev => prev.map(m => m.id === id ? { ...m, priority: newPriority } : m));
      if (selectedThread?.id === id) {
        setSelectedThread(prev => ({ ...prev, priority: newPriority }));
      }
    } catch (error) {
      toast.error('Failed to update priority');
    }
  };

  const handleAssignStaff = async (id, adminId) => {
    try {
      await api.patch(`/admin/communications/contact/${id}/assign`, { adminId: adminId || null });
      toast.success('Assignee updated');
      const assignedUser = staffUsers.find(u => u.id === adminId);
      setMessages(prev => prev.map(m => m.id === id ? { ...m, assignedToId: adminId, assignedTo: assignedUser } : m));
      if (selectedThread?.id === id) {
        setSelectedThread(prev => ({ ...prev, assignedToId: adminId, assignedTo: assignedUser }));
      }
    } catch (error) {
      toast.error('Failed to update assignment');
    }
  };

  const handleConvertToTicket = async (thread) => {
    if (!thread) return;
    const confirmConvert = await dialog.confirm({
      title: 'Escalate to support ticket?',
      message: `Escalate conversation "${thread.subject || 'Inquiry'}" to an official tracked Support Ticket?\n\nThis will link this conversation to the Engineering/Support queue and post an official status update in the chat.`,
      confirmText: 'Create ticket',
      cancelText: 'Cancel',
      variant: 'primary',
    });
    if (!confirmConvert) return;

    setConvertingTicket(true);
    try {
      const res = await api.post(`/admin/communications/contact/${thread.id}/convert-to-ticket`, {
        category: thread.category,
        priority: thread.priority,
        subject: thread.subject,
        description: thread.message,
      });

      const ticketNum = res.data?.ticketNumber || 'TK-XXXX';
      toast.success(`Escalated to Support Ticket #${ticketNum}!`);

      openThread(thread.id, { silent: true });
      fetchMessages({ silent: true });
    } catch (err) {
      toast.error(err.response?.data?.error || err.message || 'Failed to convert to ticket');
    } finally {
      setConvertingTicket(false);
    }
  };

  const handleSendReply = async (e) => {
    e.preventDefault();
    if (!replyText.trim() || !selectedThread) return;

    try {
      setSendingReply(true);
      await api.post(`/admin/communications/contact/${selectedThread.id}/reply`, {
        message: replyText.trim(),
        isInternal: isInternalNote,
      });

      toast.success(isInternalNote ? 'Internal note added' : 'Reply sent to customer');
      setReplyText('');
      setIsInternalNote(false);
      
      openThread(selectedThread.id);
    } catch (error) {
      toast.error('Failed to send response');
    } finally {
      setSendingReply(false);
    }
  };

  const getPriorityBadge = (priority) => {
    const map = {
      URGENT: 'bg-rose-500/15 text-rose-500 border-rose-500/30 font-bold',
      HIGH: 'bg-amber-500/15 text-amber-500 border-amber-500/30 font-semibold',
      NORMAL: 'bg-indigo-500/15 text-indigo-500 border-indigo-500/30',
      LOW: 'bg-surface-muted text-muted-foreground border-border'
    };
    return map[priority] || 'bg-surface-muted text-muted-foreground border-border';
  };

  const getStatusBadge = (status) => {
    const map = {
      OPEN: 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30 font-bold',
      IN_PROGRESS: 'bg-blue-500/15 text-blue-500 border-blue-500/30 font-semibold',
      WAITING_FOR_USER: 'bg-amber-500/15 text-amber-500 border-amber-500/30',
      RESOLVED: 'bg-teal-500/15 text-teal-500 border-teal-500/30',
      CLOSED: 'bg-surface-muted text-muted-foreground border-border'
    };
    return map[status] || 'bg-surface-muted text-muted-foreground border-border';
  };

  const formatTime = (dateStr) => {
    if (!dateStr) return '';
    const d = new Date(dateStr);
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + ' • ' + d.toLocaleDateString([], { month: 'short', day: 'numeric' });
  };

  return (
    <div className="flex flex-col min-h-[540px] lg:h-[740px] bg-surface rounded-2xl border border-border overflow-hidden shadow-sm">
      {/* Top Filter Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 p-3 sm:p-4 bg-surface-muted/70 border-b border-border">
        {/* Navigation Tabs */}
        <div className="flex items-center gap-1 overflow-x-auto hide-scrollbar bg-background/80 p-1 rounded-xl border border-border max-w-full">
          {[
            { id: 'ALL', label: 'Inbox' },
            { id: 'ASSIGNED_TO_ME', label: 'Assigned to Me' },
            { id: 'OPEN', label: 'Open' },
            { id: 'WAITING_FOR_USER', label: 'Awaiting User' },
            { id: 'RESOLVED', label: 'Resolved' },
            { id: 'CLOSED', label: 'Closed' },
          ].map(t => (
            <button
              key={t.id}
              onClick={() => setStatusTab(t.id)}
              className={`px-3 py-1.5 min-h-[34px] rounded-lg text-xs font-semibold whitespace-nowrap transition-all ${
                statusTab === t.id
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'text-muted-foreground hover:text-foreground hover:bg-surface'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Search & Select Filters */}
        <div className="flex flex-wrap items-center gap-2 flex-1 lg:max-w-xl">
          <div className="relative w-full sm:w-auto sm:flex-1 sm:min-w-[180px]">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" size={15} />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search conversations, customers, subjects..."
              className="w-full bg-background border border-border rounded-xl pl-9 pr-4 py-2 min-h-[44px] sm:min-h-[38px] text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-indigo-500 transition-colors"
            />
          </div>

          <div className="grid grid-cols-2 gap-2 w-full sm:flex sm:w-auto">
            <FormSelect
              value={priorityFilter}
              onChange={(e) => setPriorityFilter(e.target.value)}
              className="w-full sm:w-auto min-w-0 bg-background border border-border rounded-xl px-2.5 py-2 min-h-[44px] sm:min-h-[38px] text-xs text-foreground focus:outline-none focus:border-indigo-500 cursor-pointer"
            >
              <option value="">All Priorities</option>
              <option value="URGENT">Urgent</option>
              <option value="HIGH">High</option>
              <option value="NORMAL">Normal</option>
              <option value="LOW">Low</option>
            </FormSelect>

            <FormSelect
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="w-full sm:w-auto min-w-0 bg-background border border-border rounded-xl px-2.5 py-2 min-h-[44px] sm:min-h-[38px] text-xs text-foreground focus:outline-none focus:border-indigo-500 cursor-pointer"
            >
              <option value="">All Categories</option>
              <option value="GENERAL">General Inquiry</option>
              <option value="TECHNICAL">Technical Support</option>
              <option value="BILLING">Billing &amp; Accounts</option>
              <option value="FEATURE_REQUEST">Feature Request</option>
              <option value="BUG_REPORT">Bug Report</option>
            </FormSelect>
          </div>
        </div>
      </div>

      {/* Main 2-Pane Workspace */}
      <div className="flex flex-1 min-h-0">
        {/* Left Pane: Conversation List */}
        <div className={`${mobileShowThread && selectedThread ? 'hidden md:block' : 'block'} w-full md:w-80 lg:w-96 border-r border-border bg-surface-muted/30 overflow-y-auto divide-y divide-border shrink-0`}>
          {loading ? (
            <div className="flex flex-col items-center justify-center h-64 text-muted-foreground space-y-2">
              <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-indigo-500" />
              <span className="text-xs">Loading conversations...</span>
            </div>
          ) : messages.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-64 text-center p-6 text-muted-foreground">
              <Mail size={36} className="mb-2 opacity-40 text-indigo-500" />
              <p className="text-xs font-semibold text-foreground">No Conversations Found</p>
              <p className="text-xs text-muted-foreground mt-1">Try resetting your filters or search terms.</p>
            </div>
          ) : (
            messages.map((m) => {
              const isSelected = selectedThread?.id === m.id;
              const isUnread = m.unreadForAdmin > 0;
              const customerName = m.name || m.user?.name || 'Guest User';

              return (
                <div
                  key={m.id}
                  onClick={() => { openThread(m.id); setMobileShowThread(true); }}
                  className={`p-3.5 sm:p-4 cursor-pointer transition-all relative group ${
                    isSelected
                      ? 'bg-indigo-500/10 border-l-4 border-indigo-500'
                      : isUnread
                      ? 'bg-surface-muted/80 hover:bg-surface-muted'
                      : 'hover:bg-surface-muted/50'
                  }`}
                >
                  {/* Header Row */}
                  <div className="flex items-center justify-between mb-1.5 gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <div className="w-7 h-7 rounded-full bg-indigo-500/15 border border-indigo-500/30 flex items-center justify-center text-indigo-500 dark:text-indigo-400 font-bold text-xs shrink-0">
                        {customerName[0]?.toUpperCase() || 'U'}
                      </div>
                      <span className={`text-xs truncate ${isUnread ? 'font-bold text-foreground' : 'font-semibold text-foreground/90'}`}>
                        {customerName}
                      </span>
                    </div>

                    <span className="text-[10px] text-muted-foreground shrink-0">
                      {new Date(m.lastMessageAt || m.createdAt).toLocaleDateString([], { month: 'short', day: 'numeric' })}
                    </span>
                  </div>

                  {/* Subject */}
                  <h4 className={`text-xs mb-1 truncate ${isUnread ? 'font-bold text-indigo-500 dark:text-indigo-300' : 'font-medium text-foreground/80'}`}>
                    {m.subject || 'No Subject'}
                  </h4>

                  {/* Preview Text */}
                  <p className="text-[11px] text-muted-foreground line-clamp-1 mb-2.5">
                    {m.message}
                  </p>

                  {/* Badges Row */}
                  <div className="flex items-center justify-between text-[10px]">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className={`px-2 py-0.5 rounded-full border ${getStatusBadge(m.status)}`}>
                        {m.status}
                      </span>
                      {m.priority && m.priority !== 'NORMAL' && (
                        <span className={`px-1.5 py-0.5 rounded border ${getPriorityBadge(m.priority)}`}>
                          {m.priority}
                        </span>
                      )}
                    </div>

                    {isUnread && (
                      <span className="h-2 w-2 rounded-full bg-indigo-500 ring-4 ring-indigo-500/20 animate-pulse shrink-0" />
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Right Pane: Active Thread Workspace */}
        <div className={`${mobileShowThread && selectedThread ? 'flex' : 'hidden md:flex'} flex-1 flex-col min-w-0 bg-surface`}>
          {!selectedThread ? (
            <div className="flex flex-col items-center justify-center flex-1 text-muted-foreground p-8 text-center">
              <MessageSquare size={48} className="mb-3 opacity-30 text-indigo-500" />
              <h3 className="text-sm font-bold text-foreground">Select a Conversation</h3>
              <p className="text-xs text-muted-foreground mt-1 max-w-sm">
                Choose a customer thread from the inbox list to manage responses, staff notes, and ticket status.
              </p>
            </div>
          ) : threadLoading ? (
            <div className="flex flex-col items-center justify-center flex-1 text-muted-foreground space-y-3">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-indigo-500" />
              <span className="text-xs font-semibold">Loading conversation thread...</span>
            </div>
          ) : (
            <>
              {/* Thread Header Toolbar */}
              <div className="p-3 sm:p-4 bg-surface-muted/70 border-b border-border flex flex-col gap-3">
                <div className="flex items-start justify-between gap-2 min-w-0">
                  <div className="min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={() => setMobileShowThread(false)}
                      className="md:hidden inline-flex items-center gap-1.5 text-xs font-bold text-indigo-500 dark:text-indigo-400 mb-2 py-1"
                    >
                      <ArrowLeft size={14} /> Back to Inbox
                    </button>
                    <div className="flex flex-wrap items-center gap-2 mb-1">
                      <span className={`px-2 py-0.5 text-[10px] font-bold border rounded-full ${getStatusBadge(selectedThread.status)}`}>
                        {selectedThread.status}
                      </span>
                      <span className="text-xs text-muted-foreground font-medium">
                        Category: <span className="text-foreground font-semibold">{selectedThread.category}</span>
                      </span>
                    </div>
                    <h3 className="text-sm font-bold text-foreground break-words">{selectedThread.subject}</h3>
                  </div>
                </div>

                {/* Interactive Controls Bar */}
                <div className="flex flex-wrap items-center gap-2">
                  {/* Status Selector */}
                  <FormSelect
                    value={selectedThread.status}
                    onChange={(e) => handleStatusUpdate(selectedThread.id, e.target.value)}
                    className="bg-background border border-border text-foreground text-xs rounded-lg px-2.5 py-1.5 font-semibold focus:border-indigo-500 cursor-pointer"
                  >
                    <option value="OPEN">Status: OPEN</option>
                    <option value="IN_PROGRESS">Status: IN_PROGRESS</option>
                    <option value="WAITING_FOR_USER">Status: WAITING_FOR_USER</option>
                    <option value="RESOLVED">Status: RESOLVED</option>
                    <option value="CLOSED">Status: CLOSED</option>
                  </FormSelect>

                  {/* Priority Selector */}
                  <FormSelect
                    value={selectedThread.priority}
                    onChange={(e) => handlePriorityUpdate(selectedThread.id, e.target.value)}
                    className="bg-background border border-border text-foreground text-xs rounded-lg px-2.5 py-1.5 font-semibold focus:border-indigo-500 cursor-pointer"
                  >
                    <option value="LOW">Priority: LOW</option>
                    <option value="NORMAL">Priority: NORMAL</option>
                    <option value="HIGH">Priority: HIGH</option>
                    <option value="URGENT">Priority: URGENT</option>
                  </FormSelect>

                  {/* Assignee Selector */}
                  <FormSelect
                    value={selectedThread.assignedToId || ''}
                    onChange={(e) => handleAssignStaff(selectedThread.id, e.target.value)}
                    className="bg-background border border-border text-foreground text-xs rounded-lg px-2.5 py-1.5 font-semibold focus:border-indigo-500 cursor-pointer max-w-full"
                  >
                    <option value="">Unassigned</option>
                    {staffUsers.map(s => (
                      <option key={s.id} value={s.id}>Assign: {s.name} ({s.role})</option>
                    ))}
                  </FormSelect>

                  {/* Convert to Formal Ticket */}
                  <button
                    onClick={() => handleConvertToTicket(selectedThread)}
                    disabled={convertingTicket}
                    className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-bold bg-amber-500/10 hover:bg-amber-500/20 text-amber-600 dark:text-amber-400 border border-amber-500/30 transition whitespace-nowrap cursor-pointer disabled:opacity-50"
                    title="Escalate conversation to official Support Ticket (#TK-xxxx)"
                  >
                    <Ticket size={13} />
                    <span>{convertingTicket ? 'Escalating...' : 'Convert to Ticket'}</span>
                  </button>
                </div>
              </div>

              {/* Conversation Messages Stream */}
              <div className="flex-1 overflow-y-auto p-3 sm:p-5 space-y-4 bg-background/50">
                {/* Customer Details Card */}
                <div className="bg-surface-muted/60 p-3 rounded-xl border border-border flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-8 h-8 rounded-full bg-indigo-500/15 border border-indigo-500/30 flex items-center justify-center text-indigo-500 dark:text-indigo-400 font-bold shrink-0">
                      {selectedThread.name?.[0]?.toUpperCase() || 'U'}
                    </div>
                    <div className="min-w-0">
                      <div className="font-bold text-foreground truncate">{selectedThread.name}</div>
                      <div className="text-[11px] text-muted-foreground break-all">{selectedThread.email}</div>
                    </div>
                  </div>

                  <div className="sm:text-right text-[11px] text-muted-foreground">
                    <div>Opened: {new Date(selectedThread.createdAt).toLocaleDateString()}</div>
                    {selectedThread.assignedTo && (
                      <div className="text-indigo-500 dark:text-indigo-400 font-semibold">Assigned: {selectedThread.assignedTo.name}</div>
                    )}
                  </div>
                </div>

                {/* Unified Stream */}
                {(() => {
                  const combinedStream = [];

                  if (selectedThread.threads && selectedThread.threads.length > 0) {
                    selectedThread.threads.forEach(t => {
                      combinedStream.push({ ...t, itemType: 'THREAD' });
                    });
                  } else if (selectedThread.message) {
                    combinedStream.push({
                      id: 'initial',
                      senderType: 'USER',
                      senderName: selectedThread.name,
                      message: selectedThread.message,
                      createdAt: selectedThread.createdAt,
                      itemType: 'THREAD'
                    });
                  }

                  if (selectedThread.internalNotes && selectedThread.internalNotes.length > 0) {
                    selectedThread.internalNotes.forEach(n => {
                      combinedStream.push({ ...n, message: n.content, itemType: 'INTERNAL_NOTE' });
                    });
                  }

                  combinedStream.sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));

                  return combinedStream.map((item) => {
                    if (item.itemType === 'INTERNAL_NOTE') {
                      return (
                        <div key={item.id} className="bg-amber-500/10 border border-amber-500/30 p-3.5 sm:p-4 rounded-2xl text-xs space-y-1.5 shadow-sm">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-amber-600 dark:text-amber-400 font-bold">
                            <span className="flex items-center gap-1.5">
                              <Lock size={13} className="shrink-0" />
                              Internal Staff Note — {item.author?.name || 'Support Staff'} ({item.author?.role || 'Staff'})
                            </span>
                            <span className="text-[10px] font-normal">
                              {formatTime(item.createdAt)}
                            </span>
                          </div>
                          <p className="text-foreground whitespace-pre-wrap break-words leading-relaxed">
                            {item.message}
                          </p>
                        </div>
                      );
                    }

                    const isUser = item.senderType === 'USER';

                    return (
                      <div
                        key={item.id}
                        className={`flex flex-col ${isUser ? 'items-start' : 'items-end'} space-y-1`}
                      >
                        <div className="flex items-center gap-2 px-1 text-[10px] text-muted-foreground font-medium">
                          <span>{isUser ? item.senderName || selectedThread.name : item.senderName || 'Support Team'}</span>
                          <span>•</span>
                          <span>{formatTime(item.createdAt)}</span>
                        </div>

                        <div
                          className={`max-w-[90%] sm:max-w-xl p-3.5 sm:p-4 rounded-2xl text-xs leading-relaxed whitespace-pre-wrap break-words ${
                            isUser
                              ? 'bg-surface-muted border border-border text-foreground rounded-tl-none'
                              : 'bg-indigo-600 text-white rounded-tr-none shadow-sm'
                          }`}
                        >
                          {item.message}

                          {item.attachments && item.attachments.length > 0 && (
                            <div className="mt-3 pt-2 border-t border-border/60 dark:border-white/20 flex flex-wrap gap-2">
                              {item.attachments.map((url, i) => (
                                <a
                                  key={i}
                                  href={url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="flex items-center gap-1 px-2.5 py-1 rounded bg-black/10 hover:bg-black/20 dark:bg-black/20 dark:hover:bg-black/40 text-[11px] transition-colors"
                                >
                                  <Paperclip size={12} />
                                  Attachment #{i + 1}
                                </a>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  });
                })()}

                <div ref={chatBottomRef} />
              </div>

              {/* Dual-Mode Reply Component */}
              <form onSubmit={handleSendReply} className="p-3 sm:p-4 bg-surface-muted/70 border-t border-border space-y-3">
                {/* Reply Mode Toggle Tabs */}
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setIsInternalNote(false)}
                      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                        !isInternalNote
                          ? 'bg-indigo-600 text-white shadow-sm'
                          : 'bg-background text-muted-foreground hover:text-foreground border border-border'
                      }`}
                    >
                      <MessageSquare size={13} />
                      Reply to Customer
                    </button>

                    <button
                      type="button"
                      onClick={() => setIsInternalNote(true)}
                      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                        isInternalNote
                          ? 'bg-amber-600 text-white shadow-sm'
                          : 'bg-background text-muted-foreground hover:text-foreground border border-border'
                      }`}
                    >
                      <Lock size={13} />
                      Internal Staff Note
                    </button>
                  </div>

                  {availableTemplates.length > 0 && (
                    <FormSelect
                      onChange={(e) => {
                        const tmpl = availableTemplates.find(t => t.id === e.target.value);
                        if (tmpl) {
                          const text = tmpl.content.replace(/\{\{user\.name\}\}/g, selectedThread?.name || 'Trader').replace(/\{\{user\.email\}\}/g, selectedThread?.email || '');
                          setReplyText((prev) => prev ? `${prev}\n\n${text}` : text);
                        }
                        e.target.value = '';
                      }}
                      defaultValue=""
                      className="w-full sm:w-auto bg-background border border-border text-foreground text-[11px] font-semibold rounded-lg px-2.5 py-1.5 focus:outline-none focus:border-amber-500"
                    >
                      <option value="" disabled>Insert Quick Template...</option>
                      {availableTemplates.map(t => (
                        <option key={t.id} value={t.id}>{t.name}</option>
                      ))}
                    </FormSelect>
                  )}
                </div>

                <div className="relative">
                  <textarea
                    rows={3}
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    placeholder={
                      isInternalNote
                        ? 'Type an internal note visible ONLY to support staff...'
                        : 'Type your response to the customer...'
                    }
                    className={`w-full border rounded-xl p-3 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none transition-colors resize-none ${
                      isInternalNote
                        ? 'bg-amber-500/10 border-amber-500/40 focus:border-amber-500'
                        : 'bg-background border-border focus:border-indigo-500'
                    }`}
                  />
                </div>

                <div className="flex flex-wrap justify-between items-center gap-2">
                  <span className="text-[10px] text-muted-foreground">
                    {isInternalNote ? 'Note will be saved to staff log' : `Response will notify ${selectedThread.name}`}
                  </span>

                  <button
                    type="submit"
                    disabled={sendingReply || !replyText.trim()}
                    className={`flex items-center gap-2 px-5 py-2 rounded-xl text-xs font-bold transition-colors shadow-sm disabled:opacity-50 ${
                      isInternalNote
                        ? 'bg-amber-600 hover:bg-amber-500 text-white'
                        : 'bg-indigo-600 hover:bg-indigo-500 text-white'
                    }`}
                  >
                    <Send size={13} />
                    {sendingReply ? 'Saving...' : isInternalNote ? 'Save Note' : 'Send Response'}
                  </button>
                </div>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

export default ContactMessagesTab;
