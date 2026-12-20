import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ShieldCheck, Save, ExternalLink, Loader2, Lock, Ban } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../utils/api';
import { CustomSelect } from '../common/CustomSelect';

const DIGEST_OPTIONS = [
  { value: 'OFF', label: 'Off' },
  { value: 'DAILY', label: 'Daily digest' },
  { value: 'WEEKLY', label: 'Weekly digest' },
];

/**
 * Privacy-first Community Identity & Notification Preferences Card embedded in Settings -> Profile.
 */
const CommunityIdentitySettingsCard = () => {
  const [loading, setLoading] = useState(true);
  const [enabled, setEnabled] = useState(false);
  const [me, setMe] = useState(null);
  const [username, setUsername] = useState('');
  const [displayPreference, setDisplayPreference] = useState('USERNAME');
  const [bio, setBio] = useState('');
  const [prefs, setPrefs] = useState({
    replies: true,
    mentions: true,
    moderation: true,
    pushEnabled: true,
    emailDigest: 'OFF',
  });
  const [saving, setSaving] = useState(false);

  const loadState = useCallback(async () => {
    setLoading(true);
    try {
      const { data: status } = await api.get('/community/status');
      if (!status.enabled) {
        setEnabled(false);
        setLoading(false);
        return;
      }
      setEnabled(true);
      const { data } = await api.get('/community/me');
      setMe(data);
      setUsername(data.profile?.username || '');
      setDisplayPreference(data.profile?.displayPreference || 'USERNAME');
      setBio(data.profile?.bio || '');
      if (data.notificationPreferences) setPrefs(data.notificationPreferences);
    } catch {
      setEnabled(false);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadState();
  }, [loadState]);

  if (loading || !enabled) {
    return null;
  }

  const canChangeUsername = !me?.hasProfile || me?.usernameEligibility?.canChange !== false;

  const handleSave = async () => {
    setSaving(true);
    try {
      const payload = {
        displayPreference,
        bio: bio.trim(),
      };
      if (canChangeUsername && username.trim()) {
        payload.username = username.trim();
      }
      await api.patch('/community/me/profile', payload);
      await api.put('/community/me/notification-preferences', prefs);
      toast.success('Community identity and privacy preferences saved.');
      await loadState();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Unable to save Community preferences.');
    } finally {
      setSaving(false);
    }
  };

  const handleUnblock = async (blockedUsername) => {
    try {
      await api.delete(`/community/blocks/${encodeURIComponent(blockedUsername)}`);
      toast.success(`Unblocked @${blockedUsername}.`);
      loadState();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Unable to unblock member.');
    }
  };

  return (
    <section className="rounded-2xl border border-border bg-surface p-5 sm:p-6 shadow-sm space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 shrink-0">
            <ShieldCheck size={20} />
          </div>
          <div>
            <h3 className="text-base font-bold text-foreground">Community Identity & Privacy</h3>
            <p className="text-xs text-muted mt-0.5">
              Choose how you appear in JAHZJOURNALS Community. Your email, balance, trades, and cohorts stay private.
            </p>
          </div>
        </div>
        {me?.profile?.username && (
          <Link
            to={`/u/${encodeURIComponent(me.profile.username)}`}
            className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-surface-muted px-3 py-1.5 text-xs font-bold text-foreground hover:bg-surface-elevated"
          >
            View Profile
            <ExternalLink size={12} />
          </Link>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div>
          <label htmlFor="settings-comm-username" className="block text-xs font-bold uppercase tracking-wider text-foreground">
            Community Username
          </label>
          <div className="relative mt-2">
            <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-sm text-muted font-semibold">@</span>
            <input
              id="settings-comm-username"
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              disabled={!canChangeUsername}
              maxLength={20}
              placeholder="choose_username"
              className="block w-full rounded-xl border border-border bg-surface-muted pl-8 pr-3 py-2.5 text-sm text-foreground disabled:opacity-60"
            />
          </div>
          {!canChangeUsername && me?.usernameEligibility?.daysRemaining > 0 && (
            <p className="mt-1.5 flex items-center gap-1 text-[11px] text-amber-600 dark:text-amber-400">
              <Lock size={11} /> Next change available in {me.usernameEligibility.daysRemaining} day(s).
            </p>
          )}
        </div>

        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-foreground">Show me in Community as</p>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setDisplayPreference('USERNAME')}
              className={`min-h-[44px] rounded-xl border px-3 text-xs font-bold transition ${
                displayPreference === 'USERNAME'
                  ? 'border-emerald-500 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-border bg-surface-muted text-muted'
              }`}
            >
              My username
            </button>
            <button
              type="button"
              disabled={!me?.hasValidRealName}
              onClick={() => setDisplayPreference('REAL_NAME')}
              className={`min-h-[44px] rounded-xl border px-3 text-xs font-bold transition disabled:opacity-50 ${
                displayPreference === 'REAL_NAME'
                  ? 'border-emerald-500 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-border bg-surface-muted text-muted'
              }`}
            >
              My real name
            </button>
          </div>
        </div>
      </div>

      <div>
        <div className="flex items-center justify-between">
          <label htmlFor="settings-comm-bio" className="block text-xs font-bold uppercase tracking-wider text-foreground">
            Community Bio (optional)
          </label>
          <span className="text-[11px] text-muted">{bio.length}/240</span>
        </div>
        <textarea
          id="settings-comm-bio"
          value={bio}
          onChange={(e) => setBio(e.target.value)}
          maxLength={240}
          rows={2}
          placeholder="Short intro (no external links or signals)."
          className="mt-2 block w-full rounded-xl border border-border bg-surface-muted px-3.5 py-2.5 text-sm text-foreground resize-none"
        />
      </div>

      {/* Community Notifications */}
      <div className="rounded-xl border border-border bg-surface-muted/50 p-4 space-y-3">
        <div className="text-xs font-bold uppercase tracking-wider text-foreground">Community Notifications</div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
          {[
            { key: 'replies', label: 'Replies to my posts' },
            { key: 'mentions', label: 'Direct @username mentions' },
            { key: 'moderation', label: 'Moderation & report updates' },
            { key: 'pushEnabled', label: 'Allow push alerts for replies/mentions' },
          ].map((item) => (
            <label key={item.key} className="flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={Boolean(prefs[item.key])}
                onChange={(e) => setPrefs((p) => ({ ...p, [item.key]: e.target.checked }))}
                className="h-4 w-4 accent-emerald-500"
              />
              <span className="text-foreground font-medium">{item.label}</span>
            </label>
          ))}
        </div>
        <div className="max-w-[200px]">
          <span className="block text-[11px] font-bold text-muted mb-1">Optional Digest</span>
          <CustomSelect
            value={prefs.emailDigest}
            onChange={(val) => setPrefs((p) => ({ ...p, emailDigest: val }))}
            options={DIGEST_OPTIONS}
          />
        </div>
      </div>

      {/* Blocked members */}
      {Array.isArray(me?.blockedUsers) && me.blockedUsers.length > 0 && (
        <div className="space-y-2">
          <div className="text-xs font-bold uppercase tracking-wider text-foreground flex items-center gap-1.5">
            <Ban size={13} className="text-rose-500" /> Blocked Members ({me.blockedUsers.length})
          </div>
          <div className="flex flex-wrap gap-2">
            {me.blockedUsers.map((b) =>
              b.username ? (
                <div key={b.username} className="inline-flex items-center gap-2 rounded-full border border-border bg-surface-muted px-3 py-1 text-xs">
                  <span className="font-semibold text-foreground">@{b.username}</span>
                  <button
                    type="button"
                    onClick={() => handleUnblock(b.username)}
                    className="text-emerald-600 dark:text-emerald-400 font-bold hover:underline"
                  >
                    Unblock
                  </button>
                </div>
              ) : null
            )}
          </div>
        </div>
      )}

      <div className="flex justify-end">
        <button
          type="button"
          disabled={saving}
          onClick={handleSave}
          className="min-h-[42px] inline-flex items-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 px-5 py-2 text-xs font-bold text-white transition disabled:opacity-50"
        >
          {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
          Save Community Identity
        </button>
      </div>
    </section>
  );
};

export default CommunityIdentitySettingsCard;
