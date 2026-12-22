import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  Send,
  Loader2,
  Flag,
  Pencil,
  Trash2,
  Lock,
  Reply,
  X,
  EyeOff,
  CornerDownRight,
  Ban,
} from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../utils/api';
import dialog from '../common/dialog/dialogService';
import CommunityPostCard from './CommunityPostCard';
import CommunityAvatar from './CommunityAvatar';
import CommunityBadge from './CommunityBadge';
import CommunityText from './CommunityText';
import { REACTION_LIST, formatRelativeTime } from './communityConstants';

/**
 * Full threaded discussion view for a single Community post with replies,
 * nested reply quotes, live updates, edit/delete/report/block, and mobile-safe sticky composer.
 */
const CommunityThreadPanel = ({
  postId,
  meState,
  onBack,
  onRequireIdentity,
  onReport,
  onBlock,
  onFollowPost,
  onSavePost,
  onToggleLockPost,
  onModeratePost,
  onModerateReply,
  onPostUpdated,
  onEditPost,
  onDeletePost,
  latestStreamEvent,
}) => {
  const [post, setPost] = useState(null);
  const [replies, setReplies] = useState([]);
  const [hasMoreReplies, setHasMoreReplies] = useState(false);
  const [nextReplyCursor, setNextReplyCursor] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');

  const [replyText, setReplyText] = useState('');
  const [parentReply, setParentReply] = useState(null);
  const [editingReply, setEditingReply] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [mentionSuggestions, setMentionSuggestions] = useState([]);
  const inputRef = useRef(null);

  const loadThread = useCallback(
    async ({ cursor = null, append = false } = {}) => {
      if (!postId) return;
      if (append) setLoadingMore(true);
      else setLoading(true);
      setError('');

      try {
        const { data } = await api.get(`/community/posts/${postId}`, {
          params: cursor ? { cursor, limit: 30 } : { limit: 30 },
        });
        setPost(data.post);
        setReplies((prev) => (append ? [...prev, ...(data.replies || [])] : data.replies || []));
        setHasMoreReplies(Boolean(data.hasMoreReplies));
        setNextReplyCursor(data.nextReplyCursor || null);
      } catch (err) {
        setError(err.response?.data?.message || 'Unable to load this discussion.');
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [postId]
  );

  useEffect(() => {
    loadThread();
  }, [loadThread]);

  // Apply real-time SSE events targeting this thread
  useEffect(() => {
    if (!latestStreamEvent || !postId) return;
    const { type, data } = latestStreamEvent;
    if (!data) return;

    if (type === 'post_updated' && data.post?.id === postId) {
      setPost((prev) => (prev ? { ...prev, ...data.post } : data.post));
    } else if (type === 'post_deleted' && data.postId === postId) {
      toast('This post was deleted.');
      onBack?.();
    } else if (type === 'reply_created' && data.postId === postId && data.reply) {
      setReplies((prev) => {
        if (prev.some((r) => r.id === data.reply.id)) return prev;
        return [...prev, data.reply];
      });
      setPost((prev) => (prev ? { ...prev, replyCount: (prev.replyCount || 0) + 1 } : prev));
    } else if (type === 'reply_updated' && data.postId === postId && data.reply) {
      setReplies((prev) => prev.map((r) => (r.id === data.reply.id ? { ...r, ...data.reply } : r)));
    } else if (type === 'reply_deleted' && data.postId === postId) {
      setReplies((prev) => prev.filter((r) => r.id !== data.replyId));
      setPost((prev) =>
        prev ? { ...prev, replyCount: Math.max(0, (prev.replyCount || 1) - 1) } : prev
      );
    } else if (type === 'reaction_updated' && data.postId === postId) {
      if (data.targetType === 'POST') {
        setPost((prev) => (prev ? { ...prev, reactions: data.reactions || {} } : prev));
      } else if (data.targetType === 'REPLY' && data.replyId) {
        setReplies((prev) =>
          prev.map((r) =>
            r.id === data.replyId ? { ...r, reactions: data.reactions || {} } : r
          )
        );
      }
    } else if (type === 'moderation_action' && data.postId === postId) {
      loadThread();
    }
  }, [latestStreamEvent, postId, onBack, loadThread]);

  // Inline @username mention autocomplete
  useEffect(() => {
    const match = replyText.match(/(?:^|\s)@([a-zA-Z0-9_]{1,20})$/);
    if (!match) {
      setMentionSuggestions([]);
      return undefined;
    }
    let cancelled = false;
    const q = match[1];
    const timer = setTimeout(async () => {
      try {
        const { data } = await api.get('/community/mentions/suggest', { params: { q } });
        if (!cancelled) setMentionSuggestions(data.suggestions || []);
      } catch {
        if (!cancelled) setMentionSuggestions([]);
      }
    }, 180);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [replyText]);

  const insertMention = (username) => {
    setReplyText((prev) => prev.replace(/(^|\s)@([a-zA-Z0-9_]{1,20})$/, `$1@${username} `));
    setMentionSuggestions([]);
    inputRef.current?.focus();
  };

  const handleReactPost = async (targetPost, emoji) => {
    if (!meState?.canInteract) {
      onRequireIdentity?.();
      return;
    }
    try {
      const { data } = await api.post(`/community/posts/${targetPost.id}/reactions`, {
        emoji,
        targetType: 'POST',
      });
      setPost((prev) =>
        prev ? { ...prev, reactions: data.reactions, myReactions: data.myReactions } : prev
      );
      onPostUpdated?.({ ...targetPost, reactions: data.reactions, myReactions: data.myReactions });
    } catch (err) {
      toast.error(err.response?.data?.message || 'Unable to react right now.');
    }
  };

  const handleReactReply = async (reply, emoji) => {
    if (!meState?.canInteract) {
      onRequireIdentity?.();
      return;
    }
    try {
      const { data } = await api.post(`/community/posts/${postId}/reactions`, {
        emoji,
        targetType: 'REPLY',
        replyId: reply.id,
      });
      setReplies((prev) =>
        prev.map((r) =>
          r.id === reply.id ? { ...r, reactions: data.reactions, myReactions: data.myReactions } : r
        )
      );
    } catch (err) {
      toast.error(err.response?.data?.message || 'Unable to react right now.');
    }
  };

  const handleSubmitReply = async (e) => {
    e.preventDefault();
    if (!meState?.canInteract) {
      onRequireIdentity?.();
      return;
    }
    const clean = replyText.trim();
    if (!clean) return;
    setSubmitting(true);
    try {
      if (editingReply) {
        const { data } = await api.patch(`/community/replies/${editingReply.id}`, { body: clean });
        setReplies((prev) => prev.map((r) => (r.id === editingReply.id ? data.reply : r)));
        setEditingReply(null);
        setReplyText('');
        toast.success('Reply updated.');
      } else {
        const { data } = await api.post(`/community/posts/${postId}/replies`, {
          body: clean,
          parentReplyId: parentReply?.id || null,
        });
        setReplies((prev) =>
          prev.some((r) => r.id === data.reply.id) ? prev : [...prev, data.reply]
        );
        if (!data.pendingReview) {
          setPost((prev) => (prev ? { ...prev, replyCount: (prev.replyCount || 0) + 1 } : prev));
        }
        setParentReply(null);
        setReplyText('');
        toast.success(data.pendingReview ? 'Reply submitted for review.' : 'Reply posted.');
      }
    } catch (err) {
      const code = err.response?.data?.error;
      if (code === 'COMMUNITY_PROFILE_REQUIRED' || code === 'GUIDELINES_REQUIRED') {
        onRequireIdentity?.();
      } else {
        toast.error(err.response?.data?.message || 'Failed to post reply.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteReply = async (reply) => {
    const confirmed = await dialog.danger({
      title: 'Delete reply?',
      message: 'This will remove your reply from the discussion.',
      confirmText: 'Delete Reply',
    });
    if (!confirmed) return;
    try {
      await api.delete(`/community/replies/${reply.id}`);
      setReplies((prev) => prev.filter((r) => r.id !== reply.id));
      setPost((prev) =>
        prev ? { ...prev, replyCount: Math.max(0, (prev.replyCount || 1) - 1) } : prev
      );
      toast.success('Reply deleted.');
    } catch (err) {
      toast.error(err.response?.data?.message || 'Unable to delete reply.');
    }
  };

  const replyMap = new Map(replies.map((r) => [r.id, r]));

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onBack}
          className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-border bg-surface px-3 py-1.5 text-sm font-semibold text-foreground hover:bg-surface-muted transition"
        >
          <ArrowLeft size={16} />
          Back to channel
        </button>
      </div>

      {loading ? (
        <div className="rounded-2xl border border-border bg-surface p-8 text-center text-sm text-muted">
          <Loader2 size={20} className="animate-spin mx-auto mb-2 text-emerald-500" />
          Loading discussion...
        </div>
      ) : error || !post ? (
        <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-6 text-center text-sm text-rose-700 dark:text-rose-300">
          {error || 'Discussion not found.'}
        </div>
      ) : (
        <>
          <CommunityPostCard
            post={post}
            isModerator={Boolean(meState?.isModerator)}
            onReact={handleReactPost}
            onFollow={onFollowPost ? (p) => onFollowPost(p).then((res) => res && setPost((prev) => (prev ? { ...prev, isFollowing: res.isFollowing, followCount: res.followCount } : prev))) : undefined}
            onSave={onSavePost ? (p) => onSavePost(p).then((res) => res && setPost((prev) => (prev ? { ...prev, isSaved: res.isSaved } : prev))) : undefined}
            onToggleLock={onToggleLockPost ? (p) => onToggleLockPost(p).then((res) => res && setPost((prev) => (prev ? { ...prev, isLocked: res.isLocked, lockedByAuthor: res.lockedByAuthor } : prev))) : undefined}
            onEdit={onEditPost}
            onDelete={onDeletePost}
            onReport={onReport}
            onBlock={onBlock}
            onModerate={onModeratePost}
            showChannelBadge
          />

          {/* Replies section */}
          <div className="space-y-3">
            <h2 className="text-sm font-bold text-foreground px-1">
              Replies ({replies.length}
              {hasMoreReplies ? '+' : ''})
            </h2>

            {replies.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-border bg-surface p-6 text-center text-sm text-muted">
                No replies yet. Share a thoughtful perspective below.
              </div>
            ) : (
              replies.map((reply) => {
                const parent = reply.parentReplyId ? replyMap.get(reply.parentReplyId) : null;
                const isModHidden = reply.status === 'REMOVED' || reply.status === 'HIDDEN';
                const author = reply.author || { displayName: 'Member', username: null };
                return (
                  <div
                    key={reply.id}
                    className={`rounded-2xl border border-border bg-surface p-3.5 sm:p-4 ${
                      reply.parentReplyId ? 'ml-4 sm:ml-8 border-l-2 border-l-emerald-500/40' : ''
                    }`}
                  >
                    {parent && (
                      <div className="mb-2 flex items-center gap-1.5 rounded-lg bg-surface-muted/80 px-2.5 py-1 text-[11px] text-muted truncate">
                        <CornerDownRight size={12} className="shrink-0" />
                        <span className="font-semibold text-foreground shrink-0">
                          {parent.author?.displayName || 'Member'}:
                        </span>
                        <span className="truncate">{parent.body}</span>
                      </div>
                    )}

                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        {author.username && !author.isDeleted ? (
                          <Link
                            to={`/u/${encodeURIComponent(author.username)}`}
                            className="shrink-0"
                          >
                            <CommunityAvatar src={author.avatarUrl} name={author.displayName} size="sm" />
                          </Link>
                        ) : (
                          <CommunityAvatar src={author.avatarUrl} name={author.displayName} size="sm" />
                        )}
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {author.username && !author.isDeleted ? (
                              <Link
                                to={`/u/${encodeURIComponent(author.username)}`}
                                className="text-xs sm:text-sm font-bold text-foreground hover:text-emerald-600 dark:hover:text-emerald-400 truncate max-w-[160px]"
                              >
                                {author.displayName}
                              </Link>
                            ) : (
                              <span className="text-xs sm:text-sm font-bold text-muted">{author.displayName}</span>
                            )}
                            <CommunityBadge badge={author.badge} badges={author.badges} />
                            <span className="text-[11px] text-muted">{formatRelativeTime(reply.createdAt)}</span>
                            {reply.editedAt && <span className="text-[11px] italic text-muted">(edited)</span>}
                          </div>
                        </div>
                      </div>
                      {isModHidden && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2 py-0.5 text-[10px] font-bold text-rose-600 dark:text-rose-300 shrink-0">
                          <EyeOff size={10} />
                          {reply.moderationLabel || 'Removed'}
                        </span>
                      )}
                      {reply.status === 'PENDING_REVIEW' && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 border border-amber-500/30 px-2 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300 shrink-0">
                          Pending review
                        </span>
                      )}
                      {reply.status === 'REJECTED' && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 border border-rose-500/30 px-2 py-0.5 text-[10px] font-bold text-rose-700 dark:text-rose-300 shrink-0">
                          Not approved
                        </span>
                      )}
                    </div>

                    <CommunityText
                      text={reply.body}
                      className={`mt-2 text-sm ${
                        isModHidden || reply.status === 'DELETED' ? 'italic text-muted' : 'text-foreground/90'
                      }`}
                    />

                    {reply.status === 'PUBLISHED' && (
                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1">
                          {REACTION_LIST.slice(0, 3).map((r) => {
                            const count = reply.reactions?.[r.key] || 0;
                            const active =
                              Array.isArray(reply.myReactions) && reply.myReactions.includes(r.key);
                            return (
                              <button
                                key={r.key}
                                type="button"
                                onClick={() => handleReactReply(reply, r.key)}
                                aria-pressed={active}
                                title={r.label}
                                className={`min-h-[30px] inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold transition ${
                                  active
                                    ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                    : 'border-border bg-surface-muted/60 text-muted hover:text-foreground'
                                }`}
                              >
                                <span aria-hidden="true">{r.symbol}</span>
                                {count > 0 && <span>{count}</span>}
                              </button>
                            );
                          })}
                        </div>

                        <div className="flex items-center gap-1">
                          {!post.isLocked && meState?.canInteract && (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingReply(null);
                                setParentReply(reply);
                                inputRef.current?.focus();
                              }}
                              className="min-h-[30px] inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold text-muted hover:text-foreground hover:bg-surface-muted transition"
                            >
                              <Reply size={12} />
                              Reply
                            </button>
                          )}
                          {reply.canEdit && (
                            <button
                              type="button"
                              onClick={() => {
                                setParentReply(null);
                                setEditingReply(reply);
                                setReplyText(reply.body);
                                inputRef.current?.focus();
                              }}
                              aria-label="Edit reply"
                              className="min-h-[30px] min-w-[30px] flex items-center justify-center rounded-lg text-muted hover:text-foreground hover:bg-surface-muted"
                            >
                              <Pencil size={13} />
                            </button>
                          )}
                          {reply.canDelete && (
                            <button
                              type="button"
                              onClick={() => handleDeleteReply(reply)}
                              aria-label="Delete reply"
                              className="min-h-[30px] min-w-[30px] flex items-center justify-center rounded-lg text-muted hover:text-rose-500 hover:bg-rose-500/10"
                            >
                              <Trash2 size={13} />
                            </button>
                          )}
                          {!reply.isOwn && (
                            <button
                              type="button"
                              onClick={() => onReport?.({ targetType: 'REPLY', targetId: reply.id })}
                              aria-label="Report reply"
                              className="min-h-[30px] min-w-[30px] flex items-center justify-center rounded-lg text-muted hover:text-amber-500 hover:bg-amber-500/10"
                            >
                              <Flag size={13} />
                            </button>
                          )}
                          {!reply.isOwn && author.username && !author.isDeleted && (
                            <button
                              type="button"
                              onClick={() => onBlock?.(author.username)}
                              aria-label={`Block @${author.username}`}
                              className="min-h-[30px] min-w-[30px] flex items-center justify-center rounded-lg text-muted hover:text-rose-500 hover:bg-rose-500/10"
                            >
                              <Ban size={13} />
                            </button>
                          )}
                          {meState?.isModerator && onModerateReply && (
                            <button
                              type="button"
                              onClick={() => onModerateReply(reply)}
                              className="min-h-[30px] rounded-lg border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-[10px] font-bold text-sky-700 dark:text-sky-300"
                            >
                              Mod
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}

            {hasMoreReplies && (
              <button
                type="button"
                onClick={() => loadThread({ cursor: nextReplyCursor, append: true })}
                disabled={loadingMore}
                className="w-full min-h-[42px] rounded-xl border border-border bg-surface text-sm font-semibold text-foreground hover:bg-surface-muted transition disabled:opacity-60"
              >
                {loadingMore ? 'Loading more replies...' : 'Load more replies'}
              </button>
            )}
          </div>

          {/* Sticky Mobile-Safe Reply Composer */}
          {post.isLocked && !meState?.isModerator ? (
            <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-3.5 text-center text-xs font-semibold text-amber-800 dark:text-amber-200 flex items-center justify-center gap-2">
              <Lock size={14} />
              This discussion is locked. New replies are disabled.
            </div>
          ) : (
            <form
              onSubmit={handleSubmitReply}
              className="sticky bottom-2 z-20 rounded-2xl border border-border bg-surface/95 backdrop-blur-md p-3 shadow-lg"
            >
              {(parentReply || editingReply) && (
                <div className="mb-2 flex items-center justify-between gap-2 rounded-lg bg-surface-muted px-3 py-1.5 text-xs">
                  <span className="truncate text-muted">
                    {editingReply ? 'Editing your reply' : `Replying to ${parentReply?.author?.displayName || 'member'}`}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setParentReply(null);
                      setEditingReply(null);
                      setReplyText('');
                    }}
                    className="text-muted hover:text-foreground"
                    aria-label="Cancel reply context"
                  >
                    <X size={14} />
                  </button>
                </div>
              )}

              {mentionSuggestions.length > 0 && (
                <div className="mb-2 rounded-xl border border-border bg-surface p-1.5 shadow-xl max-h-40 overflow-y-auto">
                  {mentionSuggestions.map((s) => (
                    <button
                      key={s.username}
                      type="button"
                      onClick={() => insertMention(s.username)}
                      className="w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs hover:bg-surface-muted transition"
                    >
                      <CommunityAvatar src={s.avatarUrl} name={s.displayName} size="sm" />
                      <div className="min-w-0 flex-1">
                        <div className="font-bold text-foreground truncate">{s.displayName}</div>
                        <div className="text-[11px] text-muted truncate">@{s.username}</div>
                      </div>
                      <CommunityBadge badge={s.badge} badges={s.badges} />
                    </button>
                  ))}
                </div>
              )}

              <div className="flex items-end gap-2">
                <textarea
                  ref={inputRef}
                  value={replyText}
                  onChange={(e) => setReplyText(e.target.value)}
                  onFocus={() => {
                    if (!meState?.canInteract && meState?.isEmailVerified && !meState?.isMuted) {
                      onRequireIdentity?.();
                    }
                  }}
                  placeholder={
                    meState?.isMuted
                      ? 'You are muted while browsing.'
                      : !meState?.isEmailVerified
                        ? 'Verify your email to reply.'
                        : 'Write a constructive reply (use @username to mention)...'
                  }
                  disabled={meState?.isMuted || !meState?.isEmailVerified || submitting}
                  rows={2}
                  maxLength={2500}
                  className="flex-1 min-w-0 rounded-xl border border-border bg-surface-muted px-3 py-2 text-sm text-foreground placeholder:text-muted focus:border-emerald-500 focus:bg-surface focus:outline-none resize-none disabled:opacity-60"
                />
                <button
                  type="submit"
                  disabled={submitting || !replyText.trim() || meState?.isMuted || !meState?.isEmailVerified}
                  aria-label={editingReply ? 'Save reply' : 'Send reply'}
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white px-3 transition disabled:opacity-50 shrink-0"
                >
                  {submitting ? <Loader2 size={17} className="animate-spin" /> : <Send size={17} />}
                </button>
              </div>
            </form>
          )}
        </>
      )}
    </div>
  );
};

export default CommunityThreadPanel;
