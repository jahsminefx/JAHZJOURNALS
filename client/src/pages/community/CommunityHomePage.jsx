import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  Bell,
  BellOff,
  CheckCheck,
  Lock,
  Loader2,
  Menu,
  Plus,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  UserRound,
  Wifi,
  WifiOff,
  X,
  MessageSquare,
  AlertTriangle,
  Headphones,
} from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../utils/api';
import dialog from '../../components/common/dialog/dialogService';
import SEO from '../../components/SEO';
import CommunityPostCard from '../../components/community/CommunityPostCard';
import CommunityThreadPanel from '../../components/community/CommunityThreadPanel';
import CommunityIdentityModal from '../../components/community/CommunityIdentityModal';
import CommunityReportModal from '../../components/community/CommunityReportModal';
import CommunityComposerModal from '../../components/community/CommunityComposerModal';
import CommunityAvatar from '../../components/community/CommunityAvatar';
import CommunityBadge from '../../components/community/CommunityBadge';
import {
  COMMUNITY_DISCLAIMER,
  DISCOVERY_TABS,
  DISCUSSION_TYPES,
  getChannelIcon,
} from '../../components/community/communityConstants';

const CommunityHomePage = () => {
  const { channelSlug } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();

  const activePostId = searchParams.get('post') || null;

  const [featureStatus, setFeatureStatus] = useState({ loading: true, enabled: false });
  const [meState, setMeState] = useState(null);
  const [channels, setChannels] = useState([]);
  const [totalUnread, setTotalUnread] = useState(0);
  const [activeChannel, setActiveChannel] = useState(null);
  const [posts, setPosts] = useState([]);
  const [hasMorePosts, setHasMorePosts] = useState(false);
  const [nextCursor, setNextCursor] = useState(null);
  const [sortMode, setSortMode] = useState('recent');
  const [feedTab, setFeedTab] = useState('recent');
  const [typeFilter, setTypeFilter] = useState('ALL');

  const [loadingPosts, setLoadingPosts] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [accessError, setAccessError] = useState(null);
  const [mobileChannelsOpen, setMobileChannelsOpen] = useState(false);

  // Search state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState(null);
  const [searching, setSearching] = useState(false);

  // Composer state
  const [composerOpen, setComposerOpen] = useState(false);
  const [editingPost, setEditingPost] = useState(null);
  const [postTitle, setPostTitle] = useState('');
  const [postBody, setPostBody] = useState('');
  const [submittingPost, setSubmittingPost] = useState(false);
  const [mentionSuggestions, setMentionSuggestions] = useState([]);
  const bodyRef = useRef(null);

  // Modals
  const [identityModal, setIdentityModal] = useState({ open: false, mode: 'onboard' });
  const [reportTarget, setReportTarget] = useState(null);

  // Real-time SSE state
  const [streamConnected, setStreamConnected] = useState(false);
  const [latestStreamEvent, setLatestStreamEvent] = useState(null);

  const selectedSlug = channelSlug || channels[0]?.slug || 'general-trading-discussion';

  // Initial status check
  const bootstrapCommunity = useCallback(async () => {
    setAccessError(null);
    try {
      const { data: statusData } = await api.get('/community/status');
      if (!statusData.enabled) {
        setFeatureStatus({ loading: false, enabled: false, isSuperAdmin: statusData.isSuperAdmin });
        return;
      }
      setFeatureStatus({ loading: false, enabled: true, isSuperAdmin: statusData.isSuperAdmin });

      const [meRes, chRes] = await Promise.all([
        api.get('/community/me'),
        api.get('/community/channels'),
      ]);
      setMeState(meRes.data);
      setChannels(chRes.data.channels || []);
      setTotalUnread(chRes.data.totalUnread || 0);
    } catch (err) {
      const code = err.response?.data?.error;
      if (code === 'COMMUNITY_DISABLED') {
        setFeatureStatus({ loading: false, enabled: false });
      } else if (code === 'COMMUNITY_BANNED' || code === 'COMMUNITY_SUSPENDED') {
        setFeatureStatus({ loading: false, enabled: true });
        setAccessError({ code, message: err.response?.data?.message });
      } else {
        setFeatureStatus({ loading: false, enabled: true });
        toast.error(err.response?.data?.message || 'Unable to load Community.');
      }
    }
  }, []);

  useEffect(() => {
    bootstrapCommunity();
  }, [bootstrapCommunity]);

  const refreshChannels = useCallback(async () => {
    if (!featureStatus.enabled || accessError) return;
    try {
      const { data } = await api.get('/community/channels');
      setChannels(data.channels || []);
      setTotalUnread(data.totalUnread || 0);
    } catch {
      // silent refresh error
    }
  }, [featureStatus.enabled, accessError]);

  const refreshMe = useCallback(async () => {
    try {
      const { data } = await api.get('/community/me');
      setMeState(data);
    } catch {
      // silent
    }
  }, []);

  const loadPosts = useCallback(
    async ({ slug, cursor = null, append = false, sort = sortMode, tab = feedTab, type = typeFilter } = {}) => {
      if (!featureStatus.enabled || accessError) return;
      if (append) setLoadingMore(true);
      else setLoadingPosts(true);
      try {
        // Cross-community discovery tabs use /community/feed; channel view uses /channels/:slug/posts
        if (tab === 'following' || tab === 'saved' || tab === 'unanswered' || tab === 'most_helpful') {
          const { data } = await api.get('/community/feed', {
            params: {
              tab,
              type,
              limit: 20,
              ...(cursor ? { cursor } : {}),
            },
          });
          setPosts((prev) => (append ? [...prev, ...(data.posts || [])] : data.posts || []));
          setHasMorePosts(Boolean(data.hasMore));
          setNextCursor(data.nextCursor || null);
          return;
        }
        const targetSlug = slug || selectedSlug;
        if (!targetSlug) return;
        const { data } = await api.get(`/community/channels/${encodeURIComponent(targetSlug)}/posts`, {
          params: { limit: 20, sort, type, ...(cursor ? { cursor } : {}) },
        });
        setActiveChannel(data.channel);
        setPosts((prev) => (append ? [...prev, ...(data.posts || [])] : data.posts || []));
        setHasMorePosts(Boolean(data.hasMore));
        setNextCursor(data.nextCursor || null);
      } catch (err) {
        if (err.response?.status === 404 && slug !== 'general-trading-discussion') {
          navigate('/community', { replace: true });
        } else if (!append) {
          toast.error(err.response?.data?.message || 'Unable to load channel discussions.');
        }
      } finally {
        setLoadingPosts(false);
        setLoadingMore(false);
      }
    },
    [featureStatus.enabled, accessError, sortMode, feedTab, typeFilter, selectedSlug, navigate]
  );

  // Load posts when channel changes
  useEffect(() => {
    if (!featureStatus.enabled || accessError || channels.length === 0) return;
    if (feedTab !== 'recent') {
      loadPosts({ tab: feedTab, type: typeFilter });
      return;
    }
    if (!channelSlug && channels[0]?.slug) {
      loadPosts({ slug: channels[0].slug, tab: 'recent', type: typeFilter });
      return;
    }
    loadPosts({ slug: selectedSlug, tab: 'recent', type: typeFilter });
    // Clear unread badge on visit
    api.post(`/community/channels/${encodeURIComponent(selectedSlug)}/read`).then(() => {
      setChannels((prev) =>
        prev.map((c) => (c.slug === selectedSlug ? { ...c, unreadCount: 0 } : c))
      );
    }).catch(() => {});
  }, [channelSlug, channels.length, featureStatus.enabled, accessError, feedTab, typeFilter, loadPosts, selectedSlug]);

  // Real-time Server-Sent Events (SSE) matching existing calendarRealtimeService architecture
  useEffect(() => {
    if (!featureStatus.enabled || accessError || typeof window === 'undefined' || typeof window.EventSource === 'undefined') {
      setStreamConnected(false);
      return undefined;
    }

    const baseUrl = (api.defaults.baseURL || '/api').replace(/\/$/, '');
    const streamUrl = `${baseUrl}/community/stream?channel=${encodeURIComponent(selectedSlug)}`;
    const es = new window.EventSource(streamUrl, { withCredentials: true });

    const onEvent = (type) => (ev) => {
      try {
        const data = JSON.parse(ev.data || '{}');
        setLatestStreamEvent({ type, data, ts: Date.now() });

        if (type === 'post_created' && data.channelSlug === selectedSlug && data.post) {
          setPosts((prev) => {
            if (prev.some((p) => p.id === data.post.id)) return prev;
            const pinned = prev.filter((p) => p.isPinned);
            const rest = prev.filter((p) => !p.isPinned);
            return [...pinned, data.post, ...rest];
          });
        } else if (type === 'post_updated' && data.post) {
          setPosts((prev) => prev.map((p) => (p.id === data.post.id ? { ...p, ...data.post } : p)));
        } else if (type === 'post_deleted') {
          setPosts((prev) => prev.filter((p) => p.id !== data.postId));
        } else if (type === 'reaction_updated' && data.targetType === 'POST') {
          setPosts((prev) =>
            prev.map((p) => (p.id === data.postId ? { ...p, reactions: data.reactions || {} } : p))
          );
        } else if (type === 'reply_created') {
          setPosts((prev) =>
            prev.map((p) => (p.id === data.postId ? { ...p, replyCount: (p.replyCount || 0) + 1 } : p))
          );
        } else if (type === 'unread_updated' && data.channelSlug !== selectedSlug) {
          refreshChannels();
        } else if (type === 'moderation_action' && data.targetType === 'POST') {
          loadPosts({ slug: selectedSlug });
        } else if (type === 'channel_updated') {
          refreshChannels();
        } else if (type === 'access_revoked') {
          setStreamConnected(false);
          bootstrapCommunity();
        }
      } catch {
        // ignore malformed event frames
      }
    };

    es.onopen = () => setStreamConnected(true);
    es.addEventListener('connected', () => setStreamConnected(true));
    es.addEventListener('post_created', onEvent('post_created'));
    es.addEventListener('post_updated', onEvent('post_updated'));
    es.addEventListener('post_deleted', onEvent('post_deleted'));
    es.addEventListener('reply_created', onEvent('reply_created'));
    es.addEventListener('reply_updated', onEvent('reply_updated'));
    es.addEventListener('reply_deleted', onEvent('reply_deleted'));
    es.addEventListener('reaction_updated', onEvent('reaction_updated'));
    es.addEventListener('unread_updated', onEvent('unread_updated'));
    es.addEventListener('moderation_action', onEvent('moderation_action'));
    es.addEventListener('channel_updated', onEvent('channel_updated'));
    es.addEventListener('access_revoked', onEvent('access_revoked'));
    es.onerror = () => setStreamConnected(false);

    return () => {
      es.close();
      setStreamConnected(false);
    };
  }, [featureStatus.enabled, accessError, selectedSlug, refreshChannels, loadPosts, bootstrapCommunity]);

  // Graceful polling fallback whenever SSE connection is unavailable or dropped
  useEffect(() => {
    if (!featureStatus.enabled || accessError || streamConnected) return undefined;
    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') {
        loadPosts({ slug: selectedSlug });
        refreshChannels();
      }
    }, 25000);
    return () => clearInterval(interval);
  }, [featureStatus.enabled, accessError, streamConnected, selectedSlug, loadPosts, refreshChannels]);

  // Inline @username mention suggestions inside post composer
  useEffect(() => {
    if (!composerOpen) return undefined;
    const match = postBody.match(/(?:^|\s)@([a-zA-Z0-9_]{1,20})$/);
    if (!match) {
      setMentionSuggestions([]);
      return undefined;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const { data } = await api.get('/community/mentions/suggest', { params: { q: match[1] } });
        if (!cancelled) setMentionSuggestions(data.suggestions || []);
      } catch {
        if (!cancelled) setMentionSuggestions([]);
      }
    }, 180);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [postBody, composerOpen]);

  const promptIdentityIfNeeded = () => {
    if (!meState?.isEmailVerified) {
      toast.error('Please verify your email address before interacting in Community.');
      return true;
    }
    if (meState?.isMuted) {
      toast.error('You are currently muted and can only browse discussions.');
      return true;
    }
    if (!meState?.hasProfile) {
      setIdentityModal({ open: true, mode: 'onboard' });
      return true;
    }
    if (!meState?.guidelinesAccepted) {
      setIdentityModal({ open: true, mode: 'guidelines' });
      return true;
    }
    return false;
  };

  const handleOpenComposer = () => {
    if (promptIdentityIfNeeded()) return;
    setEditingPost(null);
    setPostTitle('');
    setPostBody('');
    setComposerOpen(true);
  };

  const handleEditPost = (post) => {
    setEditingPost(post);
    setPostTitle(post.title);
    setPostBody(post.body);
    setComposerOpen(true);
  };

  const handleSubmitPost = async (payload) => {
    if (!editingPost && promptIdentityIfNeeded()) return;
    setSubmittingPost(true);
    try {
      if (editingPost) {
        const { data } = await api.patch(`/community/posts/${editingPost.id}`, {
          title: payload.title,
          body: payload.body,
          discussionType: payload.discussionType,
          ...(payload.structuredData ? { structuredData: payload.structuredData } : {}),
        });
        setPosts((prev) => prev.map((p) => (p.id === editingPost.id ? data.post : p)));
        toast.success('Discussion updated.');
      } else {
        const { data } = await api.post(
          `/community/channels/${encodeURIComponent(selectedSlug)}/posts`,
          payload
        );
        setPosts((prev) => {
          if (prev.some((p) => p.id === data.post.id)) return prev;
          const pinned = prev.filter((p) => p.isPinned);
          const rest = prev.filter((p) => !p.isPinned);
          return [...pinned, data.post, ...rest];
        });
        toast.success(
          data.pendingReview
            ? 'Submitted for review — visible to you and moderators until approved.'
            : 'Discussion posted.'
        );
      }
      setComposerOpen(false);
      setEditingPost(null);
      setPostTitle('');
      setPostBody('');
    } catch (err) {
      const code = err.response?.data?.error;
      if (code === 'COMMUNITY_PROFILE_REQUIRED') setIdentityModal({ open: true, mode: 'onboard' });
      else if (code === 'GUIDELINES_REQUIRED') setIdentityModal({ open: true, mode: 'guidelines' });
      else toast.error(err.response?.data?.message || 'Unable to save discussion.');
    } finally {
      setSubmittingPost(false);
    }
  };

  const handleToggleChannelFollow = async () => {
    if (!currentChannelMeta) return;
    try {
      const { data } = await api.post(
        `/community/channels/${encodeURIComponent(currentChannelMeta.slug)}/follow`,
        { following: !currentChannelMeta.isFollowing }
      );
      setChannels((prev) =>
        prev.map((c) => (c.slug === currentChannelMeta.slug ? { ...c, isFollowing: data.isFollowing } : c))
      );
      setActiveChannel((prev) => (prev ? { ...prev, isFollowing: data.isFollowing } : prev));
      toast.success(data.message);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Unable to follow channel.');
    }
  };

  const handleFollowPost = async (post) => {
    try {
      const { data } = await api.post(`/community/posts/${post.id}/follow`, {
        following: !post.isFollowing,
      });
      setPosts((prev) =>
        prev.map((p) =>
          p.id === post.id ? { ...p, isFollowing: data.isFollowing, followCount: data.followCount } : p
        )
      );
      toast.success(data.message);
      return data;
    } catch (err) {
      toast.error(err.response?.data?.message || 'Unable to update follow status.');
      return null;
    }
  };

  const handleSavePost = async (post) => {
    try {
      const { data } = await api.post(`/community/posts/${post.id}/save`, {
        saved: !post.isSaved,
      });
      setPosts((prev) =>
        prev.map((p) => (p.id === post.id ? { ...p, isSaved: data.isSaved } : p))
      );
      toast.success(data.message);
      return data;
    } catch (err) {
      toast.error(err.response?.data?.message || 'Unable to save discussion.');
      return null;
    }
  };

  const handleToggleLockPost = async (post) => {
    const nextLocked = !post.lockedByAuthor;
    const confirmed = await dialog.confirm({
      title: nextLocked ? 'Lock replies on your discussion?' : 'Unlock replies?',
      message: nextLocked
        ? 'Your discussion stays visible, but members cannot add new replies until unlocked.'
        : 'Members will be able to reply again.',
      confirmText: nextLocked ? 'Lock Discussion' : 'Unlock Discussion',
    });
    if (!confirmed) return null;
    try {
      const { data } = await api.post(`/community/posts/${post.id}/lock`, { locked: nextLocked });
      setPosts((prev) =>
        prev.map((p) =>
          p.id === post.id
            ? { ...p, isLocked: data.isLocked, lockedByAuthor: data.lockedByAuthor, lockedByModerator: data.lockedByModerator }
            : p
        )
      );
      toast.success(data.message);
      return data;
    } catch (err) {
      toast.error(err.response?.data?.message || 'Unable to change lock state.');
      return null;
    }
  };

  const handleDeletePost = async (post) => {
    const confirmed = await dialog.danger({
      title: 'Delete post?',
      message: 'This will soft-delete your post from the channel.',
      confirmText: 'Delete Post',
    });
    if (!confirmed) return;
    try {
      await api.delete(`/community/posts/${post.id}`);
      setPosts((prev) => prev.filter((p) => p.id !== post.id));
      if (activePostId === post.id) {
        setSearchParams({});
      }
      toast.success('Post deleted.');
    } catch (err) {
      toast.error(err.response?.data?.message || 'Unable to delete post.');
    }
  };

  const handleReactPost = async (post, emoji) => {
    if (promptIdentityIfNeeded()) return;
    try {
      const { data } = await api.post(`/community/posts/${post.id}/reactions`, {
        emoji,
        targetType: 'POST',
      });
      setPosts((prev) =>
        prev.map((p) =>
          p.id === post.id ? { ...p, reactions: data.reactions, myReactions: data.myReactions } : p
        )
      );
    } catch (err) {
      toast.error(err.response?.data?.message || 'Unable to react.');
    }
  };

  const handleBlockMember = async (username) => {
    const confirmed = await dialog.danger({
      title: `Block @${username}?`,
      message: 'You will no longer see each other’s posts, replies, or Community notifications.',
      confirmText: 'Block Member',
    });
    if (!confirmed) return;
    try {
      await api.post('/community/blocks', { username });
      toast.success(`Blocked @${username}.`);
      setPosts((prev) => prev.filter((p) => p.author?.username?.toLowerCase() !== username.toLowerCase()));
      refreshMe();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Unable to block member.');
    }
  };

  const handleToggleChannelMute = async () => {
    const ch = channels.find((c) => c.slug === selectedSlug);
    if (!ch) return;
    const nextMuted = !ch.isMuted;
    try {
      await api.post(`/community/channels/${encodeURIComponent(ch.slug)}/mute`, { muted: nextMuted });
      setChannels((prev) =>
        prev.map((c) => (c.slug === ch.slug ? { ...c, isMuted: nextMuted, unreadCount: nextMuted ? 0 : c.unreadCount } : c))
      );
      toast.success(nextMuted ? `Muted #${ch.name}` : `Unmuted #${ch.name}`);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Unable to update mute status.');
    }
  };

  const handleModerateContent = async (targetType, target) => {
    const action = await dialog.prompt({
      title: `Moderate ${targetType}`,
      message: 'Enter action: HIDE, REMOVE, RESTORE' + (targetType === 'POST' ? ', LOCK, UNLOCK, PIN, UNPIN' : ''),
      defaultValue: target.status === 'PUBLISHED' ? 'HIDE' : 'RESTORE',
      confirmText: 'Apply Action',
      required: true,
    });
    if (!action) return;
    const upper = action.trim().toUpperCase();
    const valid =
      targetType === 'POST'
        ? ['HIDE', 'REMOVE', 'RESTORE', 'LOCK', 'UNLOCK', 'PIN', 'UNPIN']
        : ['HIDE', 'REMOVE', 'RESTORE'];
    if (!valid.includes(upper)) {
      toast.error(`Invalid action. Choose one of: ${valid.join(', ')}`);
      return;
    }
    const reason = await dialog.prompt({
      title: 'Moderation reason (shown to member)',
      message: 'Provide a calm, policy-based reason (optional).',
      confirmText: 'Confirm',
    });
    try {
      const endpoint =
        targetType === 'POST'
          ? `/community/mod/posts/${target.id}/moderate`
          : `/community/mod/replies/${target.id}/moderate`;
      await api.post(endpoint, { action: upper, reason: reason || undefined });
      toast.success(`${targetType} updated (${upper}).`);
      loadPosts({ slug: selectedSlug });
    } catch (err) {
      toast.error(err.response?.data?.message || 'Moderation action failed.');
    }
  };

  const handleSearch = async (e) => {
    e?.preventDefault();
    const q = searchQuery.trim();
    if (q.length < 2) {
      setSearchResults(null);
      return;
    }
    setSearching(true);
    try {
      const { data } = await api.get('/community/search', { params: { q } });
      setSearchResults(data.results || []);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Search failed.');
    } finally {
      setSearching(false);
    }
  };

  const currentChannelMeta = channels.find((c) => c.slug === selectedSlug) || activeChannel;

  // Loading state
  if (featureStatus.loading) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center text-sm text-muted">
        <Loader2 size={22} className="animate-spin mr-2 text-emerald-500" />
        Loading Community...
      </div>
    );
  }

  // Feature Flag Disabled state
  if (!featureStatus.enabled) {
    return (
      <div className="max-w-xl mx-auto px-4 py-16 text-center">
        <SEO title="Community | JAHZJOURNALS" noindex />
        <div className="rounded-2xl border border-border bg-surface p-8 space-y-4 shadow-sm">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
            <MessageSquare size={24} />
          </div>
          <h1 className="text-xl font-black text-foreground">JAHZJOURNALS Community is coming soon</h1>
          <p className="text-sm text-muted">
            Our real-time, channel-based trading community is currently disabled while we finish validation.
            Your existing Mentor chats, Academies, and Support remain active.
          </p>
          {featureStatus.isSuperAdmin && (
            <Link
              to="/admin/community"
              className="inline-flex min-h-[42px] items-center justify-center rounded-xl bg-emerald-600 hover:bg-emerald-500 px-5 py-2 text-sm font-bold text-white transition"
            >
              Open Super Admin Community Settings
            </Link>
          )}
        </div>
      </div>
    );
  }

  // Suspended or Banned state
  if (accessError) {
    return (
      <div className="max-w-xl mx-auto px-4 py-16 text-center">
        <SEO title="Community Access Restricted | JAHZJOURNALS" noindex />
        <div className="rounded-2xl border border-rose-500/30 bg-surface p-8 space-y-4 shadow-sm">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-500/15 text-rose-500">
            <AlertTriangle size={24} />
          </div>
          <h1 className="text-xl font-black text-foreground">Community Access Restricted</h1>
          <p className="text-sm text-muted">{accessError.message}</p>
          <Link
            to="/support"
            className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 px-5 py-2 text-sm font-bold text-white transition"
          >
            <Headphones size={16} />
            Contact Support to Appeal
          </Link>
        </div>
      </div>
    );
  }

  const renderChannelRail = (onSelectClose) => (
    <div className="flex flex-col h-full">
      <div className="p-4 border-b border-border flex items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-black text-foreground tracking-tight">Community</h2>
          <div className="flex items-center gap-1.5 text-[11px] text-muted mt-0.5">
            {streamConnected ? (
              <>
                <Wifi size={11} className="text-emerald-500" />
                <span>Live updates on</span>
              </>
            ) : (
              <>
                <WifiOff size={11} className="text-amber-500" />
                <span>Auto-refresh active</span>
              </>
            )}
          </div>
        </div>
        {totalUnread > 0 && (
          <span className="rounded-full bg-emerald-500 px-2 py-0.5 text-[10px] font-black text-gray-950">
            {totalUnread}
          </span>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-2.5 space-y-1">
        <p className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-muted">
          Channels
        </p>
        {channels.map((ch) => {
          const Icon = getChannelIcon(ch.icon);
          const isActive = ch.slug === selectedSlug && !searchResults;
          return (
            <button
              key={ch.id}
              type="button"
              onClick={() => {
                setSearchResults(null);
                setSearchParams({});
                navigate(`/community/${encodeURIComponent(ch.slug)}`);
                onSelectClose?.();
              }}
              className={`w-full min-h-[42px] flex items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm transition ${
                isActive
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-bold border border-emerald-500/30'
                  : 'text-foreground/80 hover:bg-surface-muted font-medium border border-transparent'
              }`}
            >
              <Icon size={16} className="shrink-0" />
              <span className="truncate flex-1">{ch.name}</span>
              {ch.isLocked && <Lock size={12} className="text-amber-500 shrink-0" />}
              {ch.isMuted && <BellOff size={12} className="text-muted shrink-0" />}
              {!ch.isMuted && ch.unreadCount > 0 && (
                <span className="rounded-full bg-emerald-500 text-gray-950 text-[10px] font-black px-1.5 py-0.5 min-w-[18px] text-center">
                  {ch.unreadCount}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <div className="p-3 border-t border-border space-y-1.5">
        {meState?.hasProfile && meState?.profile?.username ? (
          <Link
            to={`/u/${encodeURIComponent(meState.profile.username)}`}
            onClick={onSelectClose}
            className="flex items-center gap-2.5 rounded-xl px-2.5 py-2 hover:bg-surface-muted transition"
          >
            <CommunityAvatar
              src={null}
              name={meState.profile.displayName}
              size="sm"
            />
            <div className="min-w-0 flex-1">
              <div className="text-xs font-bold text-foreground truncate">
                {meState.profile.displayName}
              </div>
              <div className="text-[11px] text-muted truncate">@{meState.profile.username}</div>
            </div>
          </Link>
        ) : (
          <button
            type="button"
            onClick={() => {
              onSelectClose?.();
              setIdentityModal({ open: true, mode: 'onboard' });
            }}
            className="w-full min-h-[40px] flex items-center justify-center gap-1.5 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-xs font-bold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/25 transition"
          >
            <UserRound size={14} />
            Set Up Username
          </button>
        )}

        <button
          type="button"
          onClick={() => {
            onSelectClose?.();
            setIdentityModal({ open: true, mode: 'guidelines' });
          }}
          className="w-full min-h-[36px] flex items-center gap-2 rounded-xl px-2.5 py-1.5 text-xs font-semibold text-muted hover:text-foreground hover:bg-surface-muted transition"
        >
          <ShieldCheck size={14} className="text-emerald-500" />
          Community Guidelines
        </button>

        {meState?.isModerator && meState?.canViewModerationQueue && (
          <Link
            to={meState?.isSuperAdmin ? '/admin/community' : '/community/moderation'}
            onClick={onSelectClose}
            className="w-full min-h-[36px] flex items-center gap-2 rounded-xl px-2.5 py-1.5 text-xs font-semibold text-sky-700 dark:text-sky-300 hover:bg-sky-500/10 transition"
          >
            <ShieldAlert size={14} />
            Moderation Queue
          </Link>
        )}
      </div>
    </div>
  );

  return (
    <div className="w-full max-w-[1440px] mx-auto px-3 sm:px-5 lg:px-6 py-4 sm:py-6">
      <SEO title={`${currentChannelMeta?.name || 'Community'} | JAHZJOURNALS`} noindex />

      <div className="grid grid-cols-1 lg:grid-cols-[270px_minmax(0,1fr)] gap-5 items-start">
        {/* Desktop Channel Rail */}
        <aside className="hidden lg:block sticky top-20 rounded-2xl border border-border bg-surface h-[calc(100vh-7rem)] overflow-hidden">
          {renderChannelRail()}
        </aside>

        {/* Mobile Channel Drawer */}
        {mobileChannelsOpen && (
          <div
            className="fixed inset-0 z-[70] lg:hidden bg-black/60 backdrop-blur-sm flex"
            role="dialog"
            aria-modal="true"
            aria-label="Community channels"
            onClick={() => setMobileChannelsOpen(false)}
          >
            <div
              className="w-[82vw] max-w-[300px] h-full bg-surface border-r border-border shadow-2xl flex flex-col"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex justify-end p-2 border-b border-border">
                <button
                  type="button"
                  onClick={() => setMobileChannelsOpen(false)}
                  aria-label="Close channels"
                  className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-muted hover:text-foreground"
                >
                  <X size={18} />
                </button>
              </div>
              <div className="flex-1 overflow-hidden">
                {renderChannelRail(() => setMobileChannelsOpen(false))}
              </div>
            </div>
          </div>
        )}

        {/* Main Content Column */}
        <main className="min-w-0 space-y-4">
          {/* Top Channel Header + Search + Actions */}
          <header className="rounded-2xl border border-border bg-surface p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0 flex-1">
                <button
                  type="button"
                  onClick={() => setMobileChannelsOpen(true)}
                  aria-label="Open channels list"
                  className="lg:hidden min-h-[42px] min-w-[42px] flex items-center justify-center rounded-xl border border-border bg-surface-muted text-foreground shrink-0"
                >
                  <Menu size={18} />
                </button>
                <div className="min-w-0">
                  <h1 className="text-lg sm:text-xl font-black text-foreground flex items-center gap-2 break-words">
                    <span>{searchResults ? 'Search Results' : currentChannelMeta?.name || 'Community'}</span>
                    {!searchResults && currentChannelMeta?.isLocked && (
                      <Lock size={16} className="text-amber-500 shrink-0" />
                    )}
                  </h1>
                  <p className="text-xs sm:text-sm text-muted mt-0.5">
                    {searchResults
                      ? `Showing ${searchResults.length} visible result(s) for "${searchQuery.trim()}"`
                      : currentChannelMeta?.description || 'Exchange ideas with fellow traders, students, and mentors.'}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {!searchResults && currentChannelMeta && (
                  <>
                    <button
                      type="button"
                      onClick={handleToggleChannelFollow}
                      aria-label={currentChannelMeta.isFollowing ? 'Unfollow channel' : 'Follow channel'}
                      className={`min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition ${
                        currentChannelMeta.isFollowing
                          ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : 'border-border bg-surface-muted text-foreground hover:bg-surface-elevated'
                      }`}
                    >
                      {currentChannelMeta.isFollowing ? 'Following' : 'Follow'}
                    </button>
                    <button
                      type="button"
                      onClick={handleToggleChannelMute}
                      aria-label={currentChannelMeta.isMuted ? 'Unmute channel' : 'Mute channel'}
                      title={currentChannelMeta.isMuted ? 'Unmute channel' : 'Mute channel'}
                      className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl border border-border bg-surface-muted text-muted hover:text-foreground transition"
                    >
                      {currentChannelMeta.isMuted ? <BellOff size={16} /> : <Bell size={16} />}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        api.post(`/community/channels/${encodeURIComponent(selectedSlug)}/read`).then(() => {
                          setChannels((prev) => prev.map((c) => (c.slug === selectedSlug ? { ...c, unreadCount: 0 } : c)));
                          toast.success('Channel marked as read.');
                        });
                      }}
                      title="Mark channel as read"
                      aria-label="Mark channel as read"
                      className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl border border-border bg-surface-muted text-muted hover:text-foreground transition"
                    >
                      <CheckCheck size={16} />
                    </button>
                  </>
                )}

                <button
                  type="button"
                  onClick={handleOpenComposer}
                  disabled={Boolean(currentChannelMeta?.isLocked && !meState?.isModerator)}
                  className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 px-4 py-2 text-xs sm:text-sm font-bold text-white transition disabled:opacity-50"
                >
                  <Plus size={16} />
                  <span>Start discussion</span>
                </button>
              </div>
            </div>

            {/* Discovery Tabs & Type Filter */}
            {!searchResults && !activePostId && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1 overflow-x-auto rounded-xl border border-border bg-surface-muted p-1">
                  {DISCOVERY_TABS.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => {
                        setFeedTab(t.id);
                        setSortMode(t.id === 'most_helpful' ? 'most_helpful' : 'recent');
                      }}
                      className={`min-h-[32px] whitespace-nowrap rounded-lg px-3 py-1 text-xs font-bold transition ${
                        feedTab === t.id
                          ? 'bg-surface text-foreground shadow-xs'
                          : 'text-muted hover:text-foreground'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
                <select
                  value={typeFilter}
                  onChange={(e) => setTypeFilter(e.target.value)}
                  aria-label="Filter by discussion type"
                  className="min-h-[36px] rounded-xl border border-border bg-surface-muted px-3 text-xs font-semibold text-foreground"
                >
                  <option value="ALL">All types</option>
                  {DISCUSSION_TYPES.map((dt) => (
                    <option key={dt.value} value={dt.value}>
                      {dt.label}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Search bar + Disclaimer */}
            <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
              <form onSubmit={handleSearch} className="relative flex-1">
                <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    if (!e.target.value.trim()) setSearchResults(null);
                  }}
                  placeholder="Search visible community discussions..."
                  aria-label="Search community"
                  className="w-full min-h-[40px] rounded-xl border border-border bg-surface-muted pl-9 pr-16 py-2 text-sm text-foreground placeholder:text-muted focus:border-emerald-500 focus:bg-surface focus:outline-none"
                />
                {searchResults !== null && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setSearchResults(null);
                    }}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs font-bold text-muted hover:text-foreground"
                  >
                    Clear
                  </button>
                )}
              </form>

              {!searchResults && !activePostId && (
                <div className="flex items-center gap-1 rounded-xl border border-border bg-surface-muted p-1 shrink-0 self-start">
                  {['latest', 'active'].map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => {
                        setSortMode(mode);
                        loadPosts({ slug: selectedSlug, sort: mode });
                      }}
                      className={`min-h-[30px] rounded-lg px-3 py-1 text-xs font-bold capitalize transition ${
                        sortMode === mode
                          ? 'bg-surface text-foreground shadow-xs'
                          : 'text-muted hover:text-foreground'
                      }`}
                    >
                      {mode}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <p className="text-[11px] text-muted border-t border-border/60 pt-2.5 flex items-center gap-1.5">
              <ShieldCheck size={13} className="text-emerald-500 shrink-0" />
              <span>{COMMUNITY_DISCLAIMER}</span>
            </p>
          </header>

          {/* Status banners: unverified email, muted, or onboarding prompt */}
          {meState && !meState.isEmailVerified && (
            <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-3.5 text-xs sm:text-sm text-amber-800 dark:text-amber-200 flex items-center gap-2.5">
              <AlertTriangle size={16} className="shrink-0" />
              <span>
                You are browsing in read-only mode. Please verify your email address to post, reply, or react.
              </span>
            </div>
          )}

          {meState?.isMuted && (
            <div className="rounded-2xl border border-rose-500/40 bg-rose-500/10 p-3.5 text-xs sm:text-sm text-rose-800 dark:text-rose-200 flex items-center gap-2.5">
              <AlertTriangle size={16} className="shrink-0" />
              <span>
                You are currently muted in Community
                {meState.muteExpiresAt ? ` until ${new Date(meState.muteExpiresAt).toLocaleString()}` : ''}.
                You may still browse discussions. {meState.muteReason ? `Reason: ${meState.muteReason}` : ''}
              </span>
            </div>
          )}

          {meState && meState.isEmailVerified && !meState.isMuted && (!meState.hasProfile || !meState.guidelinesAccepted) && (
            <div className="rounded-2xl border border-emerald-500/35 bg-emerald-500/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-foreground">
                  {!meState.hasProfile ? 'Choose your Community username' : 'Review Community Guidelines'}
                </h2>
                <p className="text-xs text-muted mt-0.5">
                  Your email, account balance, and private journal remain completely hidden.
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  setIdentityModal({
                    open: true,
                    mode: !meState.hasProfile ? 'onboard' : 'guidelines',
                  })
                }
                className="min-h-[40px] rounded-xl bg-emerald-600 hover:bg-emerald-500 px-4 py-2 text-xs font-bold text-white transition shrink-0"
              >
                {!meState.hasProfile ? 'Set Up Identity' : 'Review Guidelines'}
              </button>
            </div>
          )}

          <CommunityComposerModal
            isOpen={composerOpen}
            channelName={currentChannelMeta?.name}
            editingPost={editingPost}
            meState={meState}
            submitting={submittingPost}
            onClose={() => {
              setComposerOpen(false);
              setEditingPost(null);
            }}
            onSubmit={handleSubmitPost}
          />

          {/* Active Thread View OR Feed View */}
          {activePostId ? (
            <CommunityThreadPanel
              postId={activePostId}
              meState={meState}
              onBack={() => setSearchParams({})}
              onRequireIdentity={promptIdentityIfNeeded}
              onReport={(target) => setReportTarget(target)}
              onBlock={handleBlockMember}
              onFollowPost={handleFollowPost}
              onSavePost={handleSavePost}
              onToggleLockPost={handleToggleLockPost}
              onEditPost={handleEditPost}
              onDeletePost={handleDeletePost}
              onModeratePost={(p) => handleModerateContent('POST', p)}
              onModerateReply={(r) => handleModerateContent('REPLY', r)}
              onPostUpdated={(updated) =>
                setPosts((prev) => prev.map((p) => (p.id === updated.id ? { ...p, ...updated } : p)))
              }
              latestStreamEvent={latestStreamEvent}
            />
          ) : searchResults !== null ? (
            <div className="space-y-3">
              {searching ? (
                <div className="rounded-2xl border border-border bg-surface p-8 text-center text-sm text-muted">
                  <Loader2 size={20} className="animate-spin mx-auto mb-2 text-emerald-500" />
                  Searching...
                </div>
              ) : searchResults.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-border bg-surface p-10 text-center text-sm text-muted">
                  No matching discussions found.
                </div>
              ) : (
                searchResults.map((post) => (
                  <CommunityPostCard
                    key={post.id}
                    post={post}
                    compact
                    showChannelBadge
                    isModerator={Boolean(meState?.isModerator)}
                    onOpen={(p) => setSearchParams({ post: p.id })}
                    onReact={handleReactPost}
                    onFollow={handleFollowPost}
                    onSave={handleSavePost}
                    onToggleLock={handleToggleLockPost}
                    onReport={(target) => setReportTarget(target)}
                    onBlock={handleBlockMember}
                    onEdit={handleEditPost}
                    onDelete={handleDeletePost}
                    onModerate={(p) => handleModerateContent('POST', p)}
                  />
                ))
              )}
            </div>
          ) : loadingPosts ? (
            <div className="rounded-2xl border border-border bg-surface p-10 text-center text-sm text-muted">
              <Loader2 size={22} className="animate-spin mx-auto mb-2 text-emerald-500" />
              Loading discussions...
            </div>
          ) : posts.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-border bg-surface p-10 text-center space-y-3">
              <MessageSquare size={30} className="mx-auto text-muted" />
              <h2 className="text-base font-bold text-foreground">No discussions in this channel yet</h2>
              <p className="text-xs sm:text-sm text-muted max-w-md mx-auto">
                Start the conversation by sharing a thoughtful question, risk management takeaway, or journaling lesson.
              </p>
              <button
                type="button"
                onClick={handleOpenComposer}
                className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 px-4 py-2 text-xs font-bold text-white transition"
              >
                <Plus size={15} />
                Start First Discussion
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              {posts.map((post) => (
                <CommunityPostCard
                  key={post.id}
                  post={post}
                  compact
                  showChannelBadge={feedTab !== 'recent'}
                  isModerator={Boolean(meState?.isModerator)}
                  onOpen={(p) => setSearchParams({ post: p.id })}
                  onReact={handleReactPost}
                  onFollow={handleFollowPost}
                  onSave={handleSavePost}
                  onToggleLock={handleToggleLockPost}
                  onReport={(target) => setReportTarget(target)}
                  onBlock={handleBlockMember}
                  onEdit={handleEditPost}
                  onDelete={handleDeletePost}
                  onModerate={(p) => handleModerateContent('POST', p)}
                />
              ))}

              {hasMorePosts && (
                <button
                  type="button"
                  disabled={loadingMore}
                  onClick={() => loadPosts({ slug: selectedSlug, cursor: nextCursor, append: true })}
                  className="w-full min-h-[44px] rounded-xl border border-border bg-surface text-sm font-semibold text-foreground hover:bg-surface-muted transition disabled:opacity-60"
                >
                  {loadingMore ? 'Loading more...' : 'Load more discussions'}
                </button>
              )}
            </div>
          )}
        </main>
      </div>

      <CommunityIdentityModal
        isOpen={identityModal.open}
        mode={identityModal.mode}
        meState={meState}
        onClose={() => setIdentityModal((s) => ({ ...s, open: false }))}
        onSaved={refreshMe}
      />

      <CommunityReportModal
        target={reportTarget}
        onClose={() => setReportTarget(null)}
      />
    </div>
  );
};

export default CommunityHomePage;
