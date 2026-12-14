import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { X, Cloud, ShieldCheck, Lock, Eye, EyeOff, Server, User, Cpu, Sparkles, Building2, ShieldCheck as ShieldIcon, Clock, Download, Zap } from 'lucide-react';
import api from '../../utils/api';
import Button from '../Button';
import { popularBrokers } from '../../data/popularBrokers';
import { useAuth } from '../../context/useAuth';

// Cloud Sync Availability Flag (Set to false once API credits / VPS bridge is deployed)
export const CLOUD_SYNC_COMING_SOON = true;

const MTCloudSyncModal = ({
  isOpen,
  onClose,
  account = null,
  accountId = null,
  defaultPlatform = 'MT5',
  onConnected,
}) => {
  const { user } = useAuth();
  const navigate = useNavigate();

  const planKey = (user?.subscriptionPlan || 'FREE').toUpperCase();
  const isAllowedSync =
    planKey === 'STARTER_SYNC' || planKey === 'SYNC_PLUS' || planKey === 'PRO_SYNC' || (planKey === 'MENTOR' && (user?.mentorTier === 'MEGA' || user?.mentorTier === 'MEGA_PRO_SYNC' || user?.mentorTier === 'MEGA_ACADEMY')) ||
    user?.role === 'ADMIN' ||
    user?.role === 'SUPER_ADMIN';

  const targetAccountId = account?.id || accountId;
  const isCreateMode = !targetAccountId;

  const [platform, setPlatform] = useState(defaultPlatform || 'MT5');
  const [server, setServer] = useState('');
  const [login, setLogin] = useState('');
  const [investorPassword, setInvestorPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [accountCategory, setAccountCategory] = useState('REGULAR');
  const [accountName, setAccountName] = useState('');
  const [isConnecting, setIsConnecting] = useState(false);
  const [serverSearch, setServerSearch] = useState('');

  if (!isOpen) return null;

  const handleConnect = async (e) => {
    e.preventDefault();
    if (!isAllowedSync) {
      toast.error('MetaTrader Cloud Sync requires a Starter Sync or Pro Sync subscription.');
      navigate('/pricing');
      onClose();
      return;
    }

    if (!server.trim() || !login.trim() || !investorPassword.trim()) {
      toast.error('Please fill in all fields (Broker Server, Account Number, and Investor Password).');
      return;
    }

    setIsConnecting(true);
    try {
      let response;
      if (isCreateMode) {
        response = await api.post('/accounts/cloud-sync/auto-connect', {
          platform,
          server: server.trim(),
          login: login.trim(),
          investorPassword: investorPassword.trim(),
          accountCategory,
          accountName: accountName.trim() || undefined,
        });
      } else {
        response = await api.post(`/accounts/${targetAccountId}/cloud-sync/connect`, {
          platform,
          server: server.trim(),
          login: login.trim(),
          investorPassword: investorPassword.trim(),
        });
      }

      toast.success(
        response.data.message ||
          (isCreateMode
            ? 'MetaTrader account created & synced successfully!'
            : 'MetaTrader Cloud Sync connected successfully!')
      );

      // Notify entire app of new data
      window.dispatchEvent(new Event('jahzjournal:data-changed'));

      if (onConnected) {
        onConnected(response.data.account || response.data);
      }
      onClose();
    } catch (error) {
      toast.error(
        error.response?.data?.message ||
          'Failed to connect MetaTrader. Please check your investor password and broker server name.'
      );
    } finally {
      setIsConnecting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md px-4 animate-fade-in">
      <div className="w-full max-w-lg rounded-3xl border border-border bg-surface shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-border px-6 py-4 bg-surface-muted/50">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
              <Cloud size={24} />
            </div>
            <div>
              <h2 className="text-lg font-bold text-foreground flex items-center gap-2">
                {isCreateMode ? '1-Click MT5 Auto-Import' : 'MetaTrader 4 / 5 Cloud Sync'}
                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-700 dark:text-amber-300 bg-amber-500/10 border border-amber-500/30 px-2 py-0.5 rounded-full">
                  <Clock size={11} /> Early Access • Jan 2027 (Starter & Pro Sync)
                </span>
              </h2>
              <p className="text-xs text-muted">
                {isCreateMode
                  ? 'Automated 1-click cloud sync launches in Early Access in January 2027 for Starter Sync & Pro Sync members.'
                  : `Connecting to ${account?.name || 'your trading account'}`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-muted hover:bg-surface-muted hover:text-foreground transition-colors"
          >
            <X size={20} />
          </button>
        </div>

        {/* If Not on Starter Sync / Pro Sync: Upgrade Prompt */}
        {!isAllowedSync ? (
          <div className="p-6 space-y-5 text-center">
            <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-3xl bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/30 shadow-inner">
              <Clock size={32} />
            </div>
            <div>
              <span className="inline-flex items-center gap-1 text-[11px] font-black uppercase tracking-wider text-amber-400 bg-amber-500/10 border border-amber-500/20 px-3 py-1 rounded-full mb-2">
                <Clock size={12} /> Early Access • January 2027 • Starter Sync & Pro Sync
              </span>
              <h3 className="text-xl font-black text-foreground">
                Automated MetaTrader (MT4/MT5) Cloud Sync
              </h3>
              <p className="mt-2 text-xs leading-relaxed text-muted max-w-md mx-auto">
                Automatic 1-click cloud sync is launching in Early Access in <strong>January 2027</strong> for <strong>Starter Sync (₦38,000/mo)</strong> and <strong>Pro Sync (₦72,000/mo)</strong> plans. Connect once with your read-only investor password and your live trades, balance, and executions sync automatically without manual typing.
              </p>
            </div>

            <div className="rounded-2xl border border-border bg-surface-muted/60 p-4 text-left space-y-2.5 text-xs text-muted">
              <div className="flex items-center gap-2 text-foreground font-medium">
                <ShieldCheck size={16} className="text-emerald-400 shrink-0" />
                <span>Zero manual typing — instant balance, currency & trade history</span>
              </div>
              <div className="flex items-center gap-2 text-foreground font-medium">
                <ShieldCheck size={16} className="text-emerald-400 shrink-0" />
                <span>100% read-only investor password security</span>
              </div>
              <div className="flex items-center gap-2 text-foreground font-medium">
                <Clock size={16} className="text-amber-400 shrink-0" />
                <span>Available on Starter Sync (up to 2 accounts) & Pro Sync (up to 5 accounts) — Early Access • January 2027</span>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-3 pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={onClose}
                className="w-full sm:w-1/2"
              >
                Close
              </Button>
              <Button
                type="button"
                onClick={() => {
                  onClose();
                  navigate('/pricing');
                }}
                className="w-full sm:w-1/2 flex items-center justify-center gap-2 bg-gradient-to-r from-emerald-500 to-teal-500 text-slate-950 font-black hover:brightness-110"
              >
                <Sparkles size={16} />
                View Plans & Upgrade
              </Button>
            </div>
          </div>
        ) : CLOUD_SYNC_COMING_SOON ? (
          /* Coming Soon View for Cloud Sync accounts */
          <div className="p-6 space-y-5 text-center">
            <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-3xl bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/30 shadow-inner">
              <Clock size={32} />
            </div>
            <div>
              <span className="inline-flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wider text-amber-700 dark:text-amber-300 bg-amber-500/10 border border-amber-500/30 px-3 py-1 rounded-full mb-2">
                <Clock size={12} /> Early Access • January 2027 (Starter & Pro Sync)
              </span>
              <h3 className="text-xl font-black text-foreground">
                1-Click MetaTrader Cloud Sync
              </h3>
              <p className="mt-2 text-xs leading-relaxed text-muted max-w-md mx-auto">
                We are currently upgrading our dedicated server infrastructure to deliver ultra-reliable, high-speed 24/7 background syncing without needing MetaTrader open on your machine.
              </p>
              <p className="mt-1.5 text-xs text-emerald-700 dark:text-emerald-400 font-semibold">
                As a valued Cloud Sync member, your account will automatically unlock full access when Early Access opens in January 2027!
              </p>
            </div>

            {/* Instant Free Alternative: Desktop EA */}
            <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/5 p-4 text-left space-y-2.5 text-xs">
              <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-400 font-bold">
                <Zap size={16} className="shrink-0" />
                <span>Want to sync trades right now?</span>
              </div>
              <p className="text-muted leading-relaxed">
                Our <strong>Desktop EA Webhook Sync (Method 2)</strong> is 100% active and free! You can attach our lightweight script to your MT4 or MT5 terminal on your computer or VPS to log trades automatically today.
              </p>
              <div className="pt-1 flex flex-wrap gap-2">
                <a
                  href="/downloads/JahzJournals_Sync_MT5.mq5"
                  download
                  className="inline-flex items-center gap-1.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-400 bg-emerald-500/10 border border-emerald-500/30 px-2.5 py-1 rounded-lg hover:bg-emerald-500/20 transition-colors"
                >
                  <Download size={13} />
                  Download MT5 EA (.mq5)
                </a>
                <a
                  href="/downloads/JahzJournals_Sync_MT4.mq4"
                  download
                  className="inline-flex items-center gap-1.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-400 bg-emerald-500/10 border border-emerald-500/30 px-2.5 py-1 rounded-lg hover:bg-emerald-500/20 transition-colors"
                >
                  <Download size={13} />
                  Download MT4 EA (.mq4)
                </a>
              </div>
            </div>

            <div className="flex gap-3 pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={onClose}
                className="w-full"
              >
                Got It
              </Button>
            </div>
          </div>
        ) : (
          /* Modal Form - 100% Preserved */
          <form onSubmit={handleConnect} className="p-6 space-y-4 overflow-y-auto">
            {/* Security Banner */}
            <div className="flex items-start gap-3 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-3.5 text-xs text-emerald-800 dark:text-emerald-300">
              <ShieldCheck size={18} className="shrink-0 text-emerald-600 dark:text-emerald-400 mt-0.5" />
              <div>
                <strong className="font-bold text-foreground">Read-Only Investor Password Safety:</strong>
                <p className="mt-0.5 text-emerald-800/90 dark:text-emerald-300/90 leading-relaxed">
                  Your broker's Investor Password provides <strong>read-only access</strong>. JAHZJOURNALS cannot place, modify, or close trades, nor touch any account funds.
                </p>
              </div>
            </div>

          {/* Account Category Selector (Only in Create Mode) */}
          {isCreateMode && (
            <div>
              <label className="block text-xs font-bold text-muted mb-1.5 uppercase tracking-wider">
                Account Type
              </label>
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setAccountCategory('REGULAR')}
                  className={`flex items-center justify-center gap-2 rounded-xl border py-2.5 text-xs font-bold transition-all ${
                    accountCategory === 'REGULAR'
                      ? 'border-emerald-500 bg-emerald-500/10 text-emerald-400'
                      : 'border-border bg-surface-muted/40 text-muted hover:text-foreground'
                  }`}
                >
                  <Building2 size={16} />
                  Regular Account
                </button>
                <button
                  type="button"
                  onClick={() => setAccountCategory('PROP_FIRM')}
                  className={`flex items-center justify-center gap-2 rounded-xl border py-2.5 text-xs font-bold transition-all ${
                    accountCategory === 'PROP_FIRM'
                      ? 'border-emerald-500 bg-emerald-500/10 text-emerald-400'
                      : 'border-border bg-surface-muted/40 text-muted hover:text-foreground'
                  }`}
                >
                  <ShieldIcon size={16} />
                  Prop Firm Account
                </button>
              </div>
            </div>
          )}

          {/* Platform Toggle */}
          <div>
            <label className="block text-xs font-bold text-muted mb-1.5 uppercase tracking-wider">
              Terminal Platform
            </label>
            <div className="grid grid-cols-2 gap-3">
              {['MT5', 'MT4'].map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setPlatform(p)}
                  className={`flex items-center justify-center gap-2 rounded-xl border py-2.5 text-xs font-bold transition-all ${
                    platform === p
                      ? 'border-emerald-500 bg-emerald-500/10 text-emerald-400'
                      : 'border-border bg-surface-muted/40 text-muted hover:text-foreground'
                  }`}
                >
                  <Cpu size={16} />
                  {p === 'MT5' ? 'MetaTrader 5 (MT5)' : 'MetaTrader 4 (MT4)'}
                </button>
              ))}
            </div>
          </div>

          {/* Broker Server Select / Autocomplete */}
          <div>
            <label className="block text-xs font-bold text-muted mb-1.5 uppercase tracking-wider flex justify-between">
              <span>Broker Server Name</span>
              <span className="text-[10px] text-emerald-400 font-normal">e.g. ICMarketsSC-Live01, FTMO-Server</span>
            </label>
            <div className="relative">
              <Server size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
              <input
                type="text"
                placeholder="Search or enter broker server (e.g. FTMO-Server)"
                value={server}
                onChange={(e) => {
                  setServer(e.target.value);
                  setServerSearch(e.target.value);
                }}
                className="w-full rounded-xl border border-border bg-surface-muted/60 pl-10 pr-4 py-2.5 text-sm text-foreground focus:border-emerald-500 focus:outline-none transition-colors"
                required
              />
            </div>

            {/* Quick Popular Broker Pills */}
            <div className="mt-2.5">
              <p className="text-[11px] text-muted mb-1.5 font-medium">Popular Prop Firms & Brokers:</p>
              <div className="flex flex-wrap gap-1.5">
                {popularBrokers.slice(0, 8).map((b) => (
                  <button
                    key={b.name}
                    type="button"
                    onClick={() => {
                      setServer(b.serverPrefixes[0]);
                      setServerSearch(b.name);
                    }}
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold border transition-all ${
                      server.startsWith(b.name) || b.serverPrefixes.includes(server)
                        ? 'border-emerald-500 bg-emerald-500/15 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300'
                        : 'border-border bg-surface-muted text-muted hover:border-emerald-500/50 hover:text-foreground'
                    }`}
                  >
                    {b.name}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Account Login Number */}
          <div>
            <label className="block text-xs font-bold text-muted mb-1.5 uppercase tracking-wider">
              MT Account Number (Login ID)
            </label>
            <div className="relative">
              <User size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
              <input
                type="text"
                placeholder="e.g. 1234567"
                value={login}
                onChange={(e) => setLogin(e.target.value)}
                className="w-full rounded-xl border border-border bg-surface-muted/60 pl-10 pr-4 py-2.5 text-sm text-foreground focus:border-emerald-500 focus:outline-none transition-colors"
                required
              />
            </div>
          </div>

          {/* Investor Password */}
          <div>
            <label className="block text-xs font-bold text-muted mb-1.5 uppercase tracking-wider flex justify-between">
              <span>Read-Only Investor Password</span>
              <span className="text-[10px] text-muted font-normal">Viewer password from broker</span>
            </label>
            <div className="relative">
              <Lock size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
              <input
                type={showPassword ? 'text' : 'password'}
                placeholder="Investor Password"
                value={investorPassword}
                onChange={(e) => setInvestorPassword(e.target.value)}
                className="w-full rounded-xl border border-border bg-surface-muted/60 pl-10 pr-10 py-2.5 text-sm text-foreground focus:border-emerald-500 focus:outline-none transition-colors"
                required
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-3.5 top-1/2 -translate-y-1/2 text-muted hover:text-foreground transition-colors"
              >
                {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>

          {/* Optional Account Nickname (Only in Create Mode) */}
          {isCreateMode && (
            <div>
              <label className="block text-xs font-bold text-muted mb-1.5 uppercase tracking-wider flex justify-between">
                <span>Account Nickname</span>
                <span className="text-[10px] text-muted font-normal">Optional</span>
              </label>
              <input
                type="text"
                placeholder="Leave blank to auto-name from broker & login"
                value={accountName}
                onChange={(e) => setAccountName(e.target.value)}
                className="w-full rounded-xl border border-border bg-surface-muted/60 px-4 py-2 text-xs text-foreground focus:border-emerald-500 focus:outline-none transition-colors"
              />
            </div>
          )}

          {/* Buttons */}
          <div className="flex justify-end gap-3 pt-3">
            <Button
              type="button"
              variant="outline"
              onClick={onClose}
              disabled={isConnecting}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={isConnecting}
            >
              {isConnecting ? (
                <span className="flex items-center gap-2">
                  <Cloud className="animate-pulse" size={16} />
                  Connecting & Syncing MT...
                </span>
              ) : isCreateMode ? (
                'Connect & Auto-Import'
              ) : (
                'Connect 24/7 Cloud Sync'
              )}
            </Button>
          </div>
        </form>
        )}
      </div>
    </div>
  );
};

export default MTCloudSyncModal;
