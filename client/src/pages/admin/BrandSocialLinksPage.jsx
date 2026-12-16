import React, { useState, useEffect, useCallback } from 'react';
import {
  Share2,
  Video,
  History,
  Save,
  ExternalLink,
  RotateCcw,
  CheckCircle2,
  AlertTriangle,
  Eye,
  Trash2,
  RefreshCw,
  ShieldCheck,
  Info,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { format } from 'date-fns';
import api from '../../utils/api';
import { useBrandMedia } from '../../context/BrandMediaContext';
import SocialBrandIcon, { YouTubeLogo } from '../../components/common/SocialBrandIcons';
import YouTubeVideoSection from '../../components/common/YouTubeVideoSection';
import {
  ALLOWED_SOCIAL_PLATFORMS,
  SOCIAL_PLATFORM_META,
  ALLOWED_FEATURE_VIDEO_PAGES,
  FEATURE_VIDEO_PAGE_META,
  createDefaultSocialLinks,
  createDefaultFeaturePageVideos,
  validateSocialPlatformUrl,
  parseYouTubeVideoUrl,
  isLikelyIndividualYouTubeVideoUrl,
  validateBrandSocialLinksPayload,
  validateFeaturePageVideosPayload,
} from '../../utils/brandMediaValidation.js';

const BrandSocialLinksPage = () => {
  const { refreshBrandMedia } = useBrandMedia();

  const [activeTab, setActiveTab] = useState('social'); // 'social' | 'videos' | 'history'
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);

  const [socialDraft, setSocialDraft] = useState(() => createDefaultSocialLinks());
  const [savedSocial, setSavedSocial] = useState(() => createDefaultSocialLinks());
  const [socialErrors, setSocialErrors] = useState({});
  const [savingSocial, setSavingSocial] = useState(false);

  const [videosDraft, setVideosDraft] = useState(() => createDefaultFeaturePageVideos());
  const [savedVideos, setSavedVideos] = useState(() => createDefaultFeaturePageVideos());
  const [videoErrors, setVideoErrors] = useState({});
  const [savingVideos, setSavingVideos] = useState(false);
  const [previewVideoKey, setPreviewVideoKey] = useState(null);

  const [history, setHistory] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(false);

  const fetchConfig = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [{ data: cfg }, { data: hist }] = await Promise.all([
        api.get('/admin/brand-social'),
        api.get('/admin/brand-social/history'),
      ]);
      const nextSocial = cfg?.socialLinks || createDefaultSocialLinks();
      const nextVideos = cfg?.featureVideos || createDefaultFeaturePageVideos();
      setSocialDraft(nextSocial);
      setSavedSocial(nextSocial);
      setVideosDraft(nextVideos);
      setSavedVideos(nextVideos);
      setHistory(Array.isArray(hist?.history) ? hist.history : []);
    } catch (e) {
      const msg = e.response?.data?.message || 'Failed to load Brand & Social Links configuration.';
      setLoadError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchConfig();
  }, [fetchConfig]);

  const refreshHistory = useCallback(async () => {
    setHistoryLoading(true);
    try {
      const { data } = await api.get('/admin/brand-social/history');
      if (data?.success && Array.isArray(data.history)) {
        setHistory(data.history);
      }
    } catch {
      // ignore history refresh failure
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  const handleSocialFieldChange = (platform, patch) => {
    setSocialDraft((prev) => ({
      ...prev,
      [platform]: { ...prev[platform], ...patch },
    }));
    setSocialErrors((prev) => {
      if (!prev[platform]) return prev;
      const next = { ...prev };
      delete next[platform];
      return next;
    });
  };

  const handleClearSocial = (platform) => {
    handleSocialFieldChange(platform, { url: '', enabled: false });
    toast.success(`${SOCIAL_PLATFORM_META[platform].label} link cleared (click Save to publish).`);
  };

  const handleSaveSocialLinks = async (e) => {
    if (e) e.preventDefault();
    const validation = validateBrandSocialLinksPayload(socialDraft);
    if (!validation.valid) {
      setSocialErrors(validation.errors);
      const firstError = Object.values(validation.errors)[0];
      toast.error(firstError || 'Fix validation errors before saving.');
      return;
    }

    setSavingSocial(true);
    try {
      const { data } = await api.put('/admin/brand-social', validation.normalized);
      const saved = data.socialLinks || validation.normalized;
      setSocialDraft(saved);
      setSavedSocial(saved);
      setSocialErrors({});
      toast.success(data.message || 'Official Brand & Social Links updated!');
      await Promise.all([refreshBrandMedia(), refreshHistory()]);
    } catch (err) {
      if (err.response?.data?.errors) {
        setSocialErrors(err.response.data.errors);
      }
      toast.error(err.response?.data?.message || 'Failed to save official social links.');
    } finally {
      setSavingSocial(false);
    }
  };

  const handleVideoFieldChange = (pageKey, patch) => {
    setVideosDraft((prev) => {
      const nextEntry = { ...prev[pageKey], ...patch };
      if (Object.prototype.hasOwnProperty.call(patch, 'youtubeUrl')) {
        const parsed = parseYouTubeVideoUrl(patch.youtubeUrl);
        nextEntry.videoId = parsed.valid ? parsed.videoId : null;
      }
      return {
        ...prev,
        [pageKey]: nextEntry,
      };
    });
    setVideoErrors((prev) => {
      if (!prev[pageKey]) return prev;
      const next = { ...prev };
      delete next[pageKey];
      return next;
    });
  };

  const handleClearVideo = (pageKey) => {
    handleVideoFieldChange(pageKey, {
      enabled: false,
      youtubeUrl: '',
      videoId: null,
      title: '',
      caption: '',
    });
    if (previewVideoKey === pageKey) setPreviewVideoKey(null);
    toast.success(`${FEATURE_VIDEO_PAGE_META[pageKey].label} video cleared (click Save to publish).`);
  };

  const handleSaveFeatureVideos = async (e) => {
    if (e) e.preventDefault();
    const validation = validateFeaturePageVideosPayload(videosDraft);
    if (!validation.valid) {
      setVideoErrors(validation.errors);
      const firstError = Object.values(validation.errors)[0];
      toast.error(firstError || 'Fix video validation errors before saving.');
      return;
    }

    setSavingVideos(true);
    try {
      const { data } = await api.put('/admin/brand-social/videos', validation.normalized);
      const saved = data.featureVideos || validation.normalized;
      setVideosDraft(saved);
      setSavedVideos(saved);
      setVideoErrors({});
      toast.success(data.message || 'Feature page YouTube videos saved!');
      await Promise.all([refreshBrandMedia(), refreshHistory()]);
    } catch (err) {
      if (err.response?.data?.errors) {
        setVideoErrors(err.response.data.errors);
      }
      toast.error(err.response?.data?.message || 'Failed to save feature page videos.');
    } finally {
      setSavingVideos(false);
    }
  };

  const socialDirty = JSON.stringify(socialDraft) !== JSON.stringify(savedSocial);
  const videosDirty = JSON.stringify(videosDraft) !== JSON.stringify(savedVideos);

  const previewEnabledLinks = ALLOWED_SOCIAL_PLATFORMS.map((platform) => {
    const entry = socialDraft[platform];
    if (!entry?.enabled || !entry?.url) return null;
    const check = validateSocialPlatformUrl(platform, entry.url);
    if (!check.valid) return null;
    return {
      id: platform,
      label: SOCIAL_PLATFORM_META[platform].label,
      url: check.normalizedUrl,
    };
  }).filter(Boolean);

  if (loading) {
    return (
      <div className="p-10 text-center text-muted-foreground animate-pulse text-sm font-semibold">
        Loading Brand &amp; Social Links...
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="p-8 text-center space-y-4 bg-surface rounded-2xl border border-border max-w-md mx-auto mt-10">
        <p className="text-sm font-bold text-red-500">{loadError}</p>
        <button
          type="button"
          onClick={fetchConfig}
          className="px-4 py-2 rounded-lg bg-emerald-500 text-slate-950 font-bold text-xs hover:bg-emerald-400 transition cursor-pointer"
        >
          Retry
        </button>
      </div>
    );
  }

  const tabs = [
    { id: 'social', label: 'Official Social Links', icon: Share2 },
    { id: 'videos', label: 'Feature Page Videos', icon: Video },
    { id: 'history', label: 'Audit History', icon: History },
  ];

  return (
    <div className="space-y-6 pb-10">
      {/* Page Header */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-emerald-500 dark:text-emerald-400">
            <ShieldCheck size={13} />
            Super Admin Controlled
          </div>
          <h1 className="text-xl sm:text-2xl font-black text-foreground flex items-center gap-2.5">
            Brand &amp; Social Links
          </h1>
          <p className="text-xs sm:text-sm text-muted-foreground max-w-3xl leading-relaxed">
            Manage the official JAHZJOURNALS YouTube channel, TikTok, X, and Instagram URLs shown across Header, Footer, and Contact pages, plus optional YouTube walkthrough videos on feature pages.
          </p>
        </div>

        <div className="flex bg-surface-muted border border-border p-1 rounded-xl overflow-x-auto max-w-full self-start">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`flex items-center gap-2 px-3 sm:px-4 py-2 min-h-[44px] sm:min-h-[38px] rounded-lg text-xs sm:text-sm font-bold whitespace-nowrap transition cursor-pointer ${
                  active
                    ? 'bg-surface text-emerald-500 shadow-sm border border-border'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                <Icon size={15} className="shrink-0" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* TAB 1: OFFICIAL SOCIAL LINKS */}
      {activeTab === 'social' && (
        <form onSubmit={handleSaveSocialLinks} className="space-y-6">
          <div className="rounded-xl border border-blue-500/25 bg-blue-500/5 p-4 flex items-start gap-3 text-xs text-muted-foreground">
            <Info size={16} className="text-blue-500 shrink-0 mt-0.5" />
            <div className="space-y-1 max-w-3xl leading-relaxed">
              <p className="font-semibold text-foreground">
                Strict Domain &amp; Channel Separation
              </p>
              <p>
                Only official <code className="text-foreground">https://</code> URLs on <code className="text-foreground">youtube.com</code> / <code className="text-foreground">youtu.be</code>, <code className="text-foreground">tiktok.com</code>, <code className="text-foreground">x.com</code>, and <code className="text-foreground">instagram.com</code> are accepted. Any platform disabled or left blank is automatically hidden from public pages.
              </p>
            </div>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            {ALLOWED_SOCIAL_PLATFORMS.map((platform) => {
              const meta = SOCIAL_PLATFORM_META[platform];
              const entry = socialDraft[platform] || { url: '', enabled: false };
              const trimmedUrl = (entry.url || '').trim();
              const urlCheck = trimmedUrl ? validateSocialPlatformUrl(platform, trimmedUrl) : null;
              const fieldError = socialErrors[platform] || (trimmedUrl && urlCheck && !urlCheck.valid ? urlCheck.error : '');
              const channelVideoWarning =
                platform === 'youtube' && trimmedUrl && isLikelyIndividualYouTubeVideoUrl(trimmedUrl);

              return (
                <div
                  key={platform}
                  className={`rounded-2xl border p-5 bg-surface shadow-sm space-y-4 transition ${
                    entry.enabled
                      ? 'border-emerald-500/40'
                      : 'border-border'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-border bg-surface-muted text-foreground">
                        <SocialBrandIcon platform={platform} size={22} />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <h2 className="text-sm sm:text-base font-bold text-foreground">{meta.label}</h2>
                          <span
                            className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full ${
                              entry.enabled && urlCheck?.valid
                                ? 'bg-emerald-500/15 text-emerald-500 border border-emerald-500/30'
                                : 'bg-surface-muted text-muted-foreground border border-border'
                            }`}
                          >
                            {entry.enabled && urlCheck?.valid ? 'Visible Publicly' : 'Hidden'}
                          </span>
                        </div>
                        <p className="text-xs text-muted-foreground mt-0.5 leading-snug">{meta.description}</p>
                      </div>
                    </div>

                    <label className="relative inline-flex items-center cursor-pointer shrink-0 pt-1">
                      <input
                        type="checkbox"
                        checked={Boolean(entry.enabled)}
                        onChange={(e) => handleSocialFieldChange(platform, { enabled: e.target.checked })}
                        aria-label={`Enable ${meta.label} link`}
                        className="sr-only peer"
                      />
                      <div className="w-9 h-5 bg-surface-muted border border-border rounded-full peer peer-checked:after:translate-x-4 after:content-[''] after:absolute after:top-[6px] after:left-[2px] after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-emerald-500" />
                    </label>
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor={`social-url-${platform}`}
                      className="block text-xs font-semibold text-foreground"
                    >
                      Official {meta.label} URL
                    </label>
                    <input
                      id={`social-url-${platform}`}
                      type="url"
                      value={entry.url || ''}
                      onChange={(e) => handleSocialFieldChange(platform, { url: e.target.value })}
                      placeholder={meta.placeholder}
                      className={`w-full rounded-xl border px-3.5 py-2.5 text-xs sm:text-sm bg-surface-muted/60 text-foreground placeholder:text-muted-foreground/60 outline-none transition ${
                        fieldError
                          ? 'border-red-500 focus:border-red-500'
                          : 'border-border focus:border-emerald-500'
                      }`}
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <span className="text-muted-foreground">Allowed: {meta.domainHint}</span>
                      {urlCheck?.valid && (
                        <span className="inline-flex items-center gap-1 text-emerald-500 font-semibold">
                          <CheckCircle2 size={12} /> Verified domain
                        </span>
                      )}
                    </div>

                    {fieldError && (
                      <p className="text-xs text-red-500 flex items-center gap-1.5 pt-0.5">
                        <AlertTriangle size={13} className="shrink-0" />
                        <span>{fieldError}</span>
                      </p>
                    )}

                    {channelVideoWarning && !fieldError && (
                      <p className="text-xs text-amber-500 dark:text-amber-400 flex items-start gap-1.5 pt-0.5">
                        <AlertTriangle size={13} className="shrink-0 mt-0.5" />
                        <span>
                          This looks like a single video link. Store only your official JAHZJOURNALS YouTube channel URL here (e.g. @jahzjournals), and add individual video links under Feature Page Videos or Blog posts.
                        </span>
                      </p>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-border/70">
                    <button
                      type="button"
                      onClick={() => handleClearSocial(platform)}
                      disabled={!entry.url && !entry.enabled}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border text-xs font-semibold text-muted-foreground hover:text-red-500 hover:border-red-500/30 disabled:opacity-40 transition cursor-pointer"
                    >
                      <Trash2 size={13} />
                      <span>Clear</span>
                    </button>

                    {urlCheck?.valid ? (
                      <a
                        href={urlCheck.normalizedUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-surface-muted/70 text-xs font-semibold text-foreground hover:text-emerald-500 transition"
                      >
                        <ExternalLink size={13} />
                        <span>Preview URL</span>
                      </a>
                    ) : (
                      <span className="text-[11px] text-muted-foreground italic">
                        Enter a valid URL to preview
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Live Public Rendering Preview */}
          <div className="rounded-2xl border border-border bg-surface/80 p-5 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-sm font-bold text-foreground flex items-center gap-2">
                <Eye size={16} className="text-emerald-500" />
                Live Website Preview (Header, Footer &amp; Contact)
              </h3>
              <span className="text-xs text-muted-foreground">
                {previewEnabledLinks.length} of 4 enabled
              </span>
            </div>

            {previewEnabledLinks.length === 0 ? (
              <p className="text-xs text-muted-foreground rounded-xl border border-dashed border-border p-4 text-center">
                No official social links are currently enabled. All social icon bars on public pages stay hidden cleanly until you add and enable an official URL.
              </p>
            ) : (
              <div className="grid gap-4 md:grid-cols-2">
                <div className="rounded-xl border border-border bg-surface-muted/40 p-4 space-y-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground block">
                    Header YouTube Badge
                  </span>
                  {previewEnabledLinks.find((s) => s.id === 'youtube') ? (
                    <span className="inline-flex items-center gap-2 rounded-xl border border-border bg-surface px-3 py-1.5 text-xs font-bold text-foreground">
                      <YouTubeLogo size={18} />
                      <span>YouTube</span>
                    </span>
                  ) : (
                    <span className="text-xs text-muted-foreground italic">
                      YouTube disabled — hidden from Header
                    </span>
                  )}
                </div>

                <div className="rounded-xl border border-border bg-surface-muted/40 p-4 space-y-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground block">
                    Footer &amp; Contact Icon Strip
                  </span>
                  <div className="flex flex-wrap items-center gap-2.5">
                    {previewEnabledLinks.map((item) => (
                      <span
                        key={item.id}
                        className="inline-flex items-center gap-2 rounded-xl border border-border bg-surface px-3 py-2 text-xs font-semibold text-foreground shadow-sm"
                      >
                        <SocialBrandIcon platform={item.id} size={17} />
                        <span>{item.label}</span>
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => {
                setSocialDraft(savedSocial);
                setSocialErrors({});
              }}
              disabled={!socialDirty || savingSocial}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-border bg-surface text-xs font-bold text-foreground hover:bg-surface-muted disabled:opacity-40 transition cursor-pointer"
            >
              <RotateCcw size={14} />
              <span>Reset Changes</span>
            </button>
            <button
              type="submit"
              disabled={savingSocial}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-bold shadow-sm disabled:opacity-50 transition cursor-pointer"
            >
              {savingSocial ? <RefreshCw size={14} className="animate-spin" /> : <Save size={14} />}
              <span>{savingSocial ? 'Saving...' : 'Save Official Social Links'}</span>
            </button>
          </div>
        </form>
      )}

      {/* TAB 2: FEATURE PAGE VIDEOS (SEPARATE FROM CENTRAL CHANNEL LINK) */}
      {activeTab === 'videos' && (
        <form onSubmit={handleSaveFeatureVideos} className="space-y-6">
          <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 p-4 flex items-start gap-3 text-xs text-muted-foreground">
            <Video size={16} className="text-emerald-500 shrink-0 mt-0.5" />
            <div className="space-y-1 max-w-3xl leading-relaxed">
              <p className="font-semibold text-foreground">
                Feature Page Walkthrough Videos (Optional)
              </p>
              <p>
                Assign individual YouTube videos (for example <code className="text-foreground">https://www.youtube.com/watch?v=...</code> or <code className="text-foreground">https://youtu.be/...</code>) to the Calculator, Psychology, and Prop-Firm Tracker pages. To attach videos to blog articles, use the optional YouTube Video box in <strong>Blog &amp; Education → Article Editor</strong>.
              </p>
            </div>
          </div>

          <div className="space-y-5">
            {ALLOWED_FEATURE_VIDEO_PAGES.map((pageKey) => {
              const meta = FEATURE_VIDEO_PAGE_META[pageKey];
              const entry = videosDraft[pageKey] || { enabled: false, youtubeUrl: '', videoId: null, title: '', caption: '' };
              const parsed = entry.youtubeUrl ? parseYouTubeVideoUrl(entry.youtubeUrl) : null;
              const fieldError = videoErrors[pageKey] || (entry.youtubeUrl && parsed && !parsed.valid ? parsed.error : '');
              const showPreview = previewVideoKey === pageKey && parsed?.valid;

              return (
                <div
                  key={pageKey}
                  className={`rounded-2xl border p-5 bg-surface shadow-sm space-y-4 ${
                    entry.enabled && parsed?.valid ? 'border-emerald-500/40' : 'border-border'
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                    <div className="space-y-1 max-w-3xl leading-relaxed">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-sm sm:text-base font-bold text-foreground">{meta.label}</h2>
                        <code className="text-[11px] rounded-md bg-surface-muted px-2 py-0.5 text-emerald-500 font-mono border border-border">
                          {meta.route}
                        </code>
                        <span
                          className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full ${
                            entry.enabled && parsed?.valid
                              ? 'bg-emerald-500/15 text-emerald-500 border border-emerald-500/30'
                              : 'bg-surface-muted text-muted-foreground border border-border'
                          }`}
                        >
                          {entry.enabled && parsed?.valid ? 'Embedded Live' : 'Hidden'}
                        </span>
                      </div>
                      <p className="text-xs text-muted-foreground">{meta.description}</p>
                    </div>

                    <label className="relative inline-flex items-center gap-2 cursor-pointer shrink-0">
                      <input
                        type="checkbox"
                        checked={Boolean(entry.enabled)}
                        onChange={(e) => handleVideoFieldChange(pageKey, { enabled: e.target.checked })}
                        aria-label={`Enable ${meta.label} video`}
                        className="sr-only peer"
                      />
                      <div className="w-9 h-5 bg-surface-muted border border-border rounded-full peer peer-checked:after:translate-x-4 after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-emerald-500" />
                      <span className="text-xs font-semibold text-foreground">Show Video</span>
                    </label>
                  </div>

                  <div className="grid gap-4 md:grid-cols-2">
                    <div className="space-y-1.5">
                      <label htmlFor={`video-url-${pageKey}`} className="block text-xs font-semibold text-foreground">
                        YouTube Video URL
                      </label>
                      <input
                        id={`video-url-${pageKey}`}
                        type="url"
                        value={entry.youtubeUrl || ''}
                        onChange={(e) => handleVideoFieldChange(pageKey, { youtubeUrl: e.target.value })}
                        placeholder="https://www.youtube.com/watch?v=..."
                        className={`w-full rounded-xl border px-3.5 py-2.5 text-xs sm:text-sm bg-surface-muted/60 text-foreground outline-none transition ${
                          fieldError ? 'border-red-500 focus:border-red-500' : 'border-border focus:border-emerald-500'
                        }`}
                      />
                      {parsed?.valid && (
                        <p className="text-[11px] text-emerald-500 font-semibold flex items-center gap-1">
                          <CheckCircle2 size={12} /> Valid YouTube video ID: <code>{parsed.videoId}</code>
                        </p>
                      )}
                      {fieldError && (
                        <p className="text-xs text-red-500 flex items-center gap-1.5">
                          <AlertTriangle size={13} className="shrink-0" />
                          <span>{fieldError}</span>
                        </p>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <label htmlFor={`video-title-${pageKey}`} className="block text-xs font-semibold text-foreground">
                        Custom Video Heading (Optional)
                      </label>
                      <input
                        id={`video-title-${pageKey}`}
                        type="text"
                        value={entry.title || ''}
                        onChange={(e) => handleVideoFieldChange(pageKey, { title: e.target.value })}
                        placeholder={meta.defaultTitle}
                        maxLength={140}
                        className="w-full rounded-xl border border-border px-3.5 py-2.5 text-xs sm:text-sm bg-surface-muted/60 text-foreground outline-none focus:border-emerald-500 transition"
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor={`video-caption-${pageKey}`} className="block text-xs font-semibold text-foreground">
                      Short Caption (Optional)
                    </label>
                    <input
                      id={`video-caption-${pageKey}`}
                      type="text"
                      value={entry.caption || ''}
                      onChange={(e) => handleVideoFieldChange(pageKey, { caption: e.target.value })}
                      placeholder="Brief takeaway explaining what traders learn in this video..."
                      maxLength={300}
                      className="w-full rounded-xl border border-border px-3.5 py-2.5 text-xs sm:text-sm bg-surface-muted/60 text-foreground outline-none focus:border-emerald-500 transition"
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border/70">
                    <button
                      type="button"
                      onClick={() => handleClearVideo(pageKey)}
                      disabled={!entry.youtubeUrl && !entry.title && !entry.caption && !entry.enabled}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border text-xs font-semibold text-muted-foreground hover:text-red-500 hover:border-red-500/30 disabled:opacity-40 transition cursor-pointer"
                    >
                      <Trash2 size={13} />
                      <span>Clear Video</span>
                    </button>

                    <button
                      type="button"
                      disabled={!parsed?.valid}
                      onClick={() => setPreviewVideoKey(showPreview ? null : pageKey)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-surface-muted/70 text-xs font-semibold text-foreground hover:text-emerald-500 disabled:opacity-40 transition cursor-pointer"
                    >
                      <Eye size={13} />
                      <span>{showPreview ? 'Hide Preview' : 'Preview Embed'}</span>
                    </button>
                  </div>

                  {showPreview && (
                    <div className="pt-2">
                      <YouTubeVideoSection
                        video={{
                          enabled: true,
                          videoId: parsed.videoId,
                          title: entry.title || meta.defaultTitle,
                          caption: entry.caption || '',
                        }}
                        eyebrow="Embed Preview"
                        defaultTitle={meta.defaultTitle}
                        ctaTo={null}
                        ctaLabel={null}
                        forcePreview
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => {
                setVideosDraft(savedVideos);
                setVideoErrors({});
              }}
              disabled={!videosDirty || savingVideos}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-border bg-surface text-xs font-bold text-foreground hover:bg-surface-muted disabled:opacity-40 transition cursor-pointer"
            >
              <RotateCcw size={14} />
              <span>Reset Changes</span>
            </button>
            <button
              type="submit"
              disabled={savingVideos}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-bold shadow-sm disabled:opacity-50 transition cursor-pointer"
            >
              {savingVideos ? <RefreshCw size={14} className="animate-spin" /> : <Save size={14} />}
              <span>{savingVideos ? 'Saving...' : 'Save Feature Page Videos'}</span>
            </button>
          </div>
        </form>
      )}

      {/* TAB 3: AUDIT HISTORY */}
      {activeTab === 'history' && (
        <div className="rounded-2xl border border-border bg-surface p-5 sm:p-6 shadow-sm space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
            <div>
              <h2 className="text-base sm:text-lg font-bold text-foreground">Brand &amp; Social Audit Trail</h2>
              <p className="text-xs text-muted-foreground">
                Every update logs the Super Admin actor, changed fields, previous values, new values, and timestamp.
              </p>
            </div>
            <button
              type="button"
              onClick={refreshHistory}
              disabled={historyLoading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-surface-muted text-xs font-semibold text-foreground hover:bg-surface transition cursor-pointer"
            >
              <RefreshCw size={13} className={historyLoading ? 'animate-spin' : ''} />
              <span>Refresh</span>
            </button>
          </div>

          {history.length === 0 ? (
            <p className="text-xs text-muted-foreground py-8 text-center">
              No Brand &amp; Social Links changes have been recorded yet.
            </p>
          ) : (
            <div className="space-y-3">
              {history.map((item) => (
                <div
                  key={item.id}
                  className="rounded-xl border border-border bg-surface-muted/40 p-4 space-y-2.5 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-bold text-emerald-500">
                        {item.action === 'BRAND_SOCIAL_LINKS_UPDATED'
                          ? 'Official Social Links Updated'
                          : 'Feature Page Videos Updated'}
                      </span>
                      <span className="text-muted-foreground">by</span>
                      <span className="font-semibold text-foreground">
                        {item.actor?.name || 'Super Admin'}
                        {item.actor?.email ? ` (${item.actor.email})` : ''}
                      </span>
                    </div>
                    <span className="text-[11px] text-muted-foreground">
                      {item.createdAt ? format(new Date(item.createdAt), 'PPpp') : ''}
                    </span>
                  </div>

                  {Array.isArray(item.changes) && item.changes.length > 0 ? (
                    <div className="space-y-1.5 pt-1">
                      {item.changes.map((diff, idx) => (
                        <div
                          key={`${item.id}-${diff.field}-${idx}`}
                          className="rounded-lg border border-border/80 bg-surface px-3 py-2 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
                        >
                          <span className="font-bold text-foreground">{diff.label || diff.field}</span>
                          <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
                            <span className="text-red-500/90 break-all">
                              Before: {diff.before?.enabled ? 'ON' : 'OFF'} · {diff.before?.url || diff.before?.youtubeUrl || '(empty)'}
                            </span>
                            <span className="text-muted-foreground">→</span>
                            <span className="text-emerald-500 break-all">
                              After: {diff.after?.enabled ? 'ON' : 'OFF'} · {diff.after?.url || diff.after?.youtubeUrl || '(empty)'}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-[11px] text-muted-foreground italic">
                      Saved without URL or visibility changes.
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default BrandSocialLinksPage;
