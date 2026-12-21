import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Calendar, MessageSquare, Ban, ShieldCheck, Settings, Loader2, UserX } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../utils/api';
import dialog from '../../components/common/dialog/dialogService';
import CommunityAvatar from '../../components/community/CommunityAvatar';
import CommunityBadge from '../../components/community/CommunityBadge';
import SEO from '../../components/SEO';

/**
 * Privacy-safe public Community profile (/u/:username).
 * Displays ONLY avatar, chosen display name, @username, optional bio, approved badge, join date, and public post count.
 * Never exposes email, phone, balance, subscription, private trades, cohorts, or internal role permissions.
 */
const CommunityProfilePage = () => {
  const { username } = useParams();
  const navigate = useNavigate();
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionLoading, setActionLoading] = useState(false);

  const fetchProfile = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const { data } = await api.get(`/community/users/${encodeURIComponent(username)}`);
      setProfile(data.profile);
    } catch (err) {
      if (err.response?.status === 503) {
        setError('JAHZJOURNALS Community is currently disabled.');
      } else {
        setError(err.response?.data?.message || 'Community member not found.');
      }
      setProfile(null);
    } finally {
      setLoading(false);
    }
  }, [username]);

  useEffect(() => {
    fetchProfile();
  }, [fetchProfile]);

  const handleToggleBlock = async () => {
    if (!profile || profile.isSelf) return;
    if (profile.isBlockedByMe) {
      setActionLoading(true);
      try {
        await api.delete(`/community/blocks/${encodeURIComponent(profile.username)}`);
        toast.success(`Unblocked @${profile.username}.`);
        setProfile((p) => (p ? { ...p, isBlockedByMe: false } : p));
      } catch (err) {
        toast.error(err.response?.data?.message || 'Unable to unblock member.');
      } finally {
        setActionLoading(false);
      }
      return;
    }

    const confirmed = await dialog.danger({
      title: `Block @${profile.username}?`,
      message:
        'You will no longer see their posts, replies, or receive Community notifications from them.',
      confirmText: 'Block Member',
    });
    if (!confirmed) return;

    setActionLoading(true);
    try {
      await api.post('/community/blocks', { username: profile.username });
      toast.success(`Blocked @${profile.username}.`);
      setProfile((p) => (p ? { ...p, isBlockedByMe: true } : p));
    } catch (err) {
      toast.error(err.response?.data?.message || 'Unable to block member.');
    } finally {
      setActionLoading(false);
    }
  };

  return (
    <div className="max-w-2xl mx-auto px-3 sm:px-6 py-6 sm:py-8">
      <SEO title={profile ? `${profile.displayName} (@${profile.username}) | Community` : 'Community Profile'} noindex />

      <button
        type="button"
        onClick={() => navigate('/community')}
        className="mb-5 min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-border bg-surface px-3.5 py-1.5 text-sm font-semibold text-foreground hover:bg-surface-muted transition"
      >
        <ArrowLeft size={16} />
        Back to Community
      </button>

      {loading ? (
        <div className="rounded-2xl border border-border bg-surface p-10 text-center text-sm text-muted">
          <Loader2 size={22} className="animate-spin mx-auto mb-2 text-emerald-500" />
          Loading profile...
        </div>
      ) : error || !profile ? (
        <div className="rounded-2xl border border-border bg-surface p-10 text-center space-y-3">
          <UserX size={34} className="mx-auto text-muted" />
          <h1 className="text-lg font-bold text-foreground">Profile unavailable</h1>
          <p className="text-sm text-muted">{error || 'This Community member could not be found.'}</p>
        </div>
      ) : (
        <div className="rounded-2xl border border-border bg-surface p-6 sm:p-8 shadow-sm">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            <div className="flex items-center gap-4 min-w-0">
              <CommunityAvatar src={profile.avatarUrl} name={profile.displayName} size="xl" />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="text-xl sm:text-2xl font-black text-foreground break-words">
                    {profile.displayName}
                  </h1>
                  <CommunityBadge badge={profile.badge} badges={profile.badges} />
                </div>
                <p className="text-sm font-semibold text-muted mt-0.5 truncate">@{profile.username}</p>
              </div>
            </div>

            {profile.isSelf ? (
              <Link
                to="/settings?section=profile"
                className="min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-border bg-surface-muted px-4 py-2 text-xs font-bold text-foreground hover:bg-surface-elevated transition shrink-0"
              >
                <Settings size={14} />
                Edit Identity
              </Link>
            ) : (
              <button
                type="button"
                disabled={actionLoading}
                onClick={handleToggleBlock}
                className={`min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-xl border px-4 py-2 text-xs font-bold transition shrink-0 disabled:opacity-60 ${
                  profile.isBlockedByMe
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20'
                    : 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300 hover:bg-rose-500/20'
                }`}
              >
                <Ban size={14} />
                {profile.isBlockedByMe ? 'Unblock' : 'Block'}
              </button>
            )}
          </div>

          {profile.bio && (
            <p className="mt-5 text-sm leading-relaxed text-foreground/90 whitespace-pre-wrap break-words rounded-xl bg-surface-muted/60 border border-border/60 p-4">
              {profile.bio}
            </p>
          )}

          <div className="mt-6 pt-5 border-t border-border grid grid-cols-2 gap-4 text-sm">
            <div className="flex items-center gap-2.5 text-muted">
              <Calendar size={16} className="text-emerald-500 shrink-0" />
              <div>
                <div className="text-[11px] uppercase tracking-wider font-bold text-muted">Joined</div>
                <div className="text-sm font-semibold text-foreground">
                  {profile.joinedAt
                    ? new Date(profile.joinedAt).toLocaleDateString(undefined, {
                        month: 'short',
                        year: 'numeric',
                      })
                    : 'Member'}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2.5 text-muted">
              <MessageSquare size={16} className="text-emerald-500 shrink-0" />
              <div>
                <div className="text-[11px] uppercase tracking-wider font-bold text-muted">Posts</div>
                <div className="text-sm font-semibold text-foreground">{profile.postCount ?? 0}</div>
              </div>
            </div>
          </div>

          <p className="mt-5 flex items-center gap-2 text-[11px] text-muted">
            <ShieldCheck size={13} className="text-emerald-500 shrink-0" />
            <span>Community profiles only display approved public information. Private account details are never shared.</span>
          </p>
        </div>
      )}
    </div>
  );
};

export default CommunityProfilePage;
