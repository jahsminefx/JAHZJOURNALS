import React from 'react';
import { Link } from 'react-router-dom';
import {
  MessageSquare,
  Pin,
  Lock,
  Unlock,
  Flag,
  Pencil,
  Trash2,
  Ban,
  ShieldAlert,
  EyeOff,
  Bookmark,
  Bell,
  BellOff,
  Clock,
  ShieldCheck,
} from 'lucide-react';
import CommunityAvatar from './CommunityAvatar';
import CommunityBadge from './CommunityBadge';
import CommunityText from './CommunityText';
import CommunityStructuredCard from './CommunityStructuredCard';
import {
  REACTION_LIST,
  formatRelativeTime,
  getDiscussionTypeMeta,
  NEW_MEMBER_REVIEW_EXPLANATION,
} from './communityConstants';

const CommunityPostCard = ({
  post,
  compact = false,
  isModerator = false,
  onOpen,
  onReact,
  onFollow,
  onSave,
  onToggleLock,
  onEdit,
  onDelete,
  onReport,
  onBlock,
  onModerate,
  showChannelBadge = false,
}) => {
  const isRemoved = post.status === 'REMOVED' || post.status === 'HIDDEN';
  const isDeleted = post.status === 'DELETED';
  const isPending = post.status === 'PENDING_REVIEW';
  const isRejected = post.status === 'REJECTED';
  const author = post.author || { displayName: 'Member', username: null, avatarUrl: null, badge: null };
  const typeMeta = getDiscussionTypeMeta(post.discussionType);

  return (
    <article
      className={`rounded-2xl border transition-colors ${
        post.isPinned
          ? 'border-emerald-500/40 bg-emerald-500/[0.03] dark:bg-emerald-500/[0.05]'
          : 'border-border bg-surface'
      } ${onOpen ? 'hover:border-emerald-500/40 cursor-pointer' : ''} p-4 sm:p-5`}
      onClick={onOpen ? () => onOpen(post) : undefined}
    >
      {/* Top Meta */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          {author.username && !author.isDeleted ? (
            <Link
              to={`/u/${encodeURIComponent(author.username)}`}
              onClick={(e) => e.stopPropagation()}
              className="shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded-full"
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
                  onClick={(e) => e.stopPropagation()}
                  className="text-sm font-bold text-foreground hover:text-emerald-600 dark:hover:text-emerald-400 truncate max-w-[180px]"
                >
                  {author.displayName}
                </Link>
              ) : (
                <span className="text-sm font-bold text-muted truncate max-w-[180px]">
                  {author.displayName}
                </span>
              )}
              {author.username && author.displayName !== author.username && (
                <span className="text-xs text-muted truncate max-w-[140px]">@{author.username}</span>
              )}
              <CommunityBadge badge={author.badge} badges={author.badges} />
            </div>
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted mt-0.5">
              <span>{formatRelativeTime(post.createdAt)}</span>
              {post.editedAt && <span className="italic">(edited)</span>}
              {showChannelBadge && post.channelName && (
                <Link
                  to={`/community/${encodeURIComponent(post.channelSlug)}`}
                  onClick={(e) => e.stopPropagation()}
                  className="rounded-md bg-surface-muted border border-border px-1.5 py-0.5 font-semibold text-foreground hover:border-emerald-500/40"
                >
                  #{post.channelName}
                </Link>
              )}
            </div>
          </div>
        </div>

        {/* Status pills */}
        <div className="flex flex-wrap items-center justify-end gap-1.5 shrink-0">
          {post.isOfficial && (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 border border-emerald-500/35 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-emerald-700 dark:text-emerald-300">
              <ShieldCheck size={10} />
              Official
            </span>
          )}
          <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-bold ${typeMeta.tone}`}>
            {typeMeta.shortLabel}
          </span>
          {post.isPinned && (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
              <Pin size={10} />
              Pinned
            </span>
          )}
          {isPending && (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 border border-amber-500/35 px-2 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300">
              <Clock size={10} />
              Pending review
            </span>
          )}
          {isRejected && (
            <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 border border-rose-500/35 px-2 py-0.5 text-[10px] font-bold text-rose-700 dark:text-rose-300">
              <EyeOff size={10} />
              Not approved
            </span>
          )}
          {post.isLocked && (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 border border-amber-500/30 px-2 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300">
              <Lock size={10} />
              {post.lockedByModerator ? 'Locked by mod' : 'Locked'}
            </span>
          )}
          {isRemoved && (
            <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 border border-rose-500/30 px-2 py-0.5 text-[10px] font-bold text-rose-700 dark:text-rose-300">
              <EyeOff size={10} />
              {post.moderationLabel || 'Removed by moderation'}
            </span>
          )}
        </div>
      </div>

      {isPending && post.isOwn && (
        <div className="mt-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-200">
          <strong>Pending review:</strong> {NEW_MEMBER_REVIEW_EXPLANATION} Only you and moderators can see this until approved.
        </div>
      )}
      {isRejected && post.isOwn && (
        <div className="mt-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-800 dark:text-rose-200">
          <strong>Not approved during review.</strong> {post.reviewReason ? `Reason: ${post.reviewReason}` : 'Please review Community Guidelines before reposting.'}
        </div>
      )}

      {/* Title & Body */}
      <div className="mt-3">
        <h3 className="text-base font-bold text-foreground break-words">
          {post.title}
        </h3>
        <CommunityText
          text={post.body}
          className={`mt-1.5 text-sm ${
            isRemoved || isDeleted ? 'italic text-muted' : 'text-foreground/90'
          } ${compact ? 'line-clamp-4' : ''}`}
        />
        <CommunityStructuredCard
          discussionType={post.discussionType}
          structuredData={post.structuredData}
          reflectionCard={post.reflectionCard}
        />
        {isModerator && post.moderationNote && (
          <p className="mt-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-800 dark:text-amber-200">
            <span className="font-bold">Staff note:</span> {post.moderationNote}
          </p>
        )}
      </div>

      {/* Footer Actions & Reactions */}
      {!isDeleted && (
        <div
          className="mt-4 pt-3 border-t border-border/70 flex flex-wrap items-center justify-between gap-2"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex flex-wrap items-center gap-1.5">
            {post.status === 'PUBLISHED' &&
              REACTION_LIST.map((r) => {
                const count = post.reactions?.[r.key] || 0;
                const active = Array.isArray(post.myReactions) && post.myReactions.includes(r.key);
                if (compact && count === 0 && r.key !== 'LIKE' && r.key !== 'HELPFUL') return null;
                return (
                  <button
                    key={r.key}
                    type="button"
                    onClick={() => onReact?.(post, r.key)}
                    aria-label={`${r.label} (${count})`}
                    aria-pressed={active}
                    title={r.label}
                    className={`min-h-[34px] inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-semibold transition ${
                      active
                        ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : 'border-border bg-surface-muted/70 text-muted hover:text-foreground hover:border-border'
                    }`}
                  >
                    <span aria-hidden="true">{r.symbol}</span>
                    {count > 0 && <span>{count}</span>}
                  </button>
                );
              })}

            {onOpen && (
              <button
                type="button"
                onClick={() => onOpen(post)}
                className="min-h-[34px] inline-flex items-center gap-1.5 rounded-full border border-border bg-surface-muted/70 px-3 py-1 text-xs font-semibold text-muted hover:text-foreground hover:border-emerald-500/40 transition"
              >
                <MessageSquare size={13} />
                <span>
                  {post.replyCount || 0} {post.replyCount === 1 ? 'reply' : 'replies'}
                </span>
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1">
            {post.status === 'PUBLISHED' && onFollow && (
              <button
                type="button"
                onClick={() => onFollow(post)}
                aria-label={post.isFollowing ? 'Unfollow discussion' : 'Follow discussion'}
                title={post.isFollowing ? 'Unfollow discussion' : 'Follow discussion'}
                className={`min-h-[34px] inline-flex items-center gap-1 rounded-lg px-2 text-[11px] font-semibold transition ${
                  post.isFollowing
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    : 'text-muted hover:text-foreground hover:bg-surface-muted'
                }`}
              >
                {post.isFollowing ? <BellOff size={13} /> : <Bell size={13} />}
                <span className="hidden sm:inline">{post.isFollowing ? 'Following' : 'Follow'}</span>
              </button>
            )}
            {post.status === 'PUBLISHED' && onSave && (
              <button
                type="button"
                onClick={() => onSave(post)}
                aria-label={post.isSaved ? 'Remove saved discussion' : 'Save discussion'}
                title={post.isSaved ? 'Saved' : 'Save discussion'}
                className={`min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg transition ${
                  post.isSaved
                    ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                    : 'text-muted hover:text-foreground hover:bg-surface-muted'
                }`}
              >
                <Bookmark size={14} fill={post.isSaved ? 'currentColor' : 'none'} />
              </button>
            )}
            {post.canLock && onToggleLock && (
              <button
                type="button"
                onClick={() => onToggleLock(post)}
                aria-label={post.lockedByAuthor ? 'Unlock discussion' : 'Lock discussion'}
                title={post.lockedByAuthor ? 'Unlock replies' : 'Lock replies'}
                className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg text-muted hover:text-amber-600 hover:bg-amber-500/10 transition"
              >
                {post.lockedByAuthor ? <Unlock size={14} /> : <Lock size={14} />}
              </button>
            )}
            {post.canEdit && onEdit && (
              <button
                type="button"
                onClick={() => onEdit(post)}
                aria-label="Edit post"
                title="Edit post"
                className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg text-muted hover:text-foreground hover:bg-surface-muted transition"
              >
                <Pencil size={14} />
              </button>
            )}
            {post.canDelete && onDelete && (
              <button
                type="button"
                onClick={() => onDelete(post)}
                aria-label="Delete post"
                title="Delete post"
                className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg text-muted hover:text-rose-500 hover:bg-rose-500/10 transition"
              >
                <Trash2 size={14} />
              </button>
            )}
            {!post.isOwn && post.status === 'PUBLISHED' && onReport && (
              <button
                type="button"
                onClick={() => onReport({ targetType: 'POST', targetId: post.id })}
                aria-label="Report post"
                title="Report post"
                className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg text-muted hover:text-amber-500 hover:bg-amber-500/10 transition"
              >
                <Flag size={14} />
              </button>
            )}
            {!post.isOwn && author.username && !author.isDeleted && onBlock && (
              <button
                type="button"
                onClick={() => onBlock(author.username)}
                aria-label={`Block @${author.username}`}
                title={`Block @${author.username}`}
                className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg text-muted hover:text-rose-500 hover:bg-rose-500/10 transition"
              >
                <Ban size={14} />
              </button>
            )}
            {isModerator && onModerate && (
              <button
                type="button"
                onClick={() => onModerate(post)}
                aria-label="Moderate post"
                title="Moderate post"
                className="min-h-[34px] inline-flex items-center gap-1 rounded-lg border border-sky-500/30 bg-sky-500/10 px-2 py-1 text-[11px] font-bold text-sky-700 dark:text-sky-300 hover:bg-sky-500/20 transition"
              >
                <ShieldAlert size={13} />
                <span className="hidden sm:inline">Mod</span>
              </button>
            )}
          </div>
        </div>
      )}
    </article>
  );
};

export default CommunityPostCard;
