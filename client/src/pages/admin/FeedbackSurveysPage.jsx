import React, { useState, useEffect, useCallback, useRef } from 'react';
import { format } from 'date-fns';
import toast from 'react-hot-toast';
import {
  ClipboardList,
  Download,
  Search,
  Tag,
  Sparkles,
  Users,
  UserCheck,
  UserX,
  Inbox,
  Clock,
  X,
  CheckCircle2,
  Copy,
  Mail,
  Bell,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
} from 'lucide-react';
import api from '../../utils/api';
import { FormSelect } from '../../components/common/CustomSelect';

const THEME_STYLES = {
  ONBOARDING_FRICTION: 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30',
  PRICING_CONCERN: 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/30',
  MISSING_FEATURE: 'bg-purple-500/15 text-purple-600 dark:text-purple-400 border-purple-500/30',
  UNCLEAR_VALUE: 'bg-sky-500/15 text-sky-600 dark:text-sky-400 border-sky-500/30',
  TECHNICAL_ISSUE: 'bg-red-500/15 text-red-600 dark:text-red-400 border-red-500/30',
  NOT_TRADING_YET: 'bg-slate-500/15 text-slate-600 dark:text-slate-300 border-slate-500/30',
  PROP_FIRM_NEEDS: 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 border-indigo-500/30',
  POSITIVE_SMOOTH: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30',
  OTHER: 'bg-surface-muted text-muted-foreground border-border',
};

const REVIEW_STATUS_STYLES = {
  NEW: 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30',
  REVIEWED: 'bg-sky-500/15 text-sky-600 dark:text-sky-400 border-sky-500/30',
  ACTIONED: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30',
  ARCHIVED: 'bg-surface-muted text-muted-foreground border-border',
};

const SURVEY_BADGE_STYLES = {
  NEW_USER: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30',
  INACTIVE_USER: 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30',
};

const formatAnswerPairs = (response) => {
  const a = response?.answers && typeof response.answers === 'object' ? response.answers : {};
  if (response?.surveyType === 'NEW_USER') {
    const goalText =
      a.mainGoal === 'Other' && a.mainGoalOther
        ? `Other — ${a.mainGoalOther}`
        : a.mainGoal || '—';
    return [
      { label: '1. What brought you to JAHZJOURNALS?', value: a.broughtYou || '—' },
      { label: '2. What are you mainly trying to improve?', value: goalText },
      {
        label: '3. What nearly stopped you from signing up?',
        value: a.signupHesitation || 'No response',
      },
      {
        label: '4. What would make your first week with JAHZJOURNALS more useful?',
        value: a.firstWeekImprovement || 'No response',
      },
    ];
  }

  return [
    {
      label: '1. What stopped you from getting started?',
      value: a.stoppedGettingStarted || '—',
    },
    {
      label: '2. What were you expecting to do first after signing up?',
      value: a.expectedFirstAction || 'No response',
    },
    {
      label: '3. Was anything unclear or difficult to use?',
      value: a.unclearOrDifficult || 'No response',
    },
    {
      label: '4. What would make JAHZJOURNALS useful enough for you to return?',
      value: a.returnValue || 'No response',
    },
  ];
};

const FeedbackSurveysPage = () => {
  const [activeTab, setActiveTab] = useState('responses'); // 'responses' | 'copy'
  const [responses, setResponses] = useState([]);
  const [summary, setSummary] = useState(null);
  const [definitions, setDefinitions] = useState({});
  const [themesMap, setThemesMap] = useState({});
  const [timing, setTiming] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);

  // Filters
  const [surveyTypeFilter, setSurveyTypeFilter] = useState('ALL');
  const [themeFilter, setThemeFilter] = useState('ALL');
  const [reviewStatusFilter, setReviewStatusFilter] = useState('ALL');
  const [searchInput, setSearchInput] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');

  // Modal Edit State
  const [selectedResponse, setSelectedResponse] = useState(null);
  const [editPrimaryTheme, setEditPrimaryTheme] = useState('OTHER');
  const [editThemes, setEditThemes] = useState(['OTHER']);
  const [editReviewStatus, setEditReviewStatus] = useState('NEW');
  const [editStaffNote, setEditStaffNote] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [exporting, setExporting] = useState(false);

  const saveInFlightRef = useRef(false);

  const fetchSurveys = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const params = { page, limit: 15 };
      if (surveyTypeFilter !== 'ALL') params.surveyType = surveyTypeFilter;
      if (themeFilter !== 'ALL') params.theme = themeFilter;
      if (reviewStatusFilter !== 'ALL') params.reviewStatus = reviewStatusFilter;
      if (appliedSearch) params.search = appliedSearch;

      const { data } = await api.get('/admin/support/surveys', { params });
      setResponses(data.responses || []);
      setTotal(data.total || 0);
      setTotalPages(data.totalPages || 1);
      setSummary(data.summary || null);
      setDefinitions(data.definitions || {});
      setThemesMap(data.themes || {});
      setTiming(data.timing || null);
    } catch (error) {
      const msg = error?.response?.data?.message || 'Failed to load user feedback surveys.';
      setLoadError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, [page, surveyTypeFilter, themeFilter, reviewStatusFilter, appliedSearch]);

  useEffect(() => {
    fetchSurveys();
  }, [fetchSurveys]);

  useEffect(() => {
    const t = setTimeout(() => {
      setPage(1);
      setAppliedSearch(searchInput.trim());
    }, 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  const openDetailModal = (item) => {
    setSelectedResponse(item);
    const currentThemes =
      Array.isArray(item.themes) && item.themes.length > 0
        ? item.themes
        : [item.primaryTheme || 'OTHER'];
    setEditPrimaryTheme(item.primaryTheme || currentThemes[0] || 'OTHER');
    setEditThemes(currentThemes);
    setEditReviewStatus(item.reviewStatus || 'NEW');
    setEditStaffNote(item.staffNote || '');
  };

  useEffect(() => {
    window.dispatchEvent(
      new CustomEvent('jahz-modal-visibility', {
        detail: { open: Boolean(selectedResponse), modal: 'admin-survey-detail' },
      })
    );
    if (!selectedResponse) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape' && !saveInFlightRef.current) {
        setSelectedResponse(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedResponse]);

  const toggleEditTheme = (themeKey) => {
    setEditThemes((prev) => {
      if (prev.includes(themeKey)) {
        if (prev.length === 1) return prev; // keep at least one theme
        const next = prev.filter((k) => k !== themeKey);
        if (editPrimaryTheme === themeKey) {
          setEditPrimaryTheme(next[0]);
        }
        return next;
      }
      if (prev.length >= 4) {
        toast('Up to 4 themes per response.', { icon: '🏷️' });
        return prev;
      }
      return [...prev, themeKey];
    });
  };

  const handlePrimaryThemeChange = (nextPrimary) => {
    setEditPrimaryTheme(nextPrimary);
    setEditThemes((prev) => {
      if (prev.includes(nextPrimary)) return prev;
      return [nextPrimary, ...prev].slice(0, 4);
    });
  };

  const handleSaveReview = async (e) => {
    e.preventDefault();
    if (!selectedResponse || saveInFlightRef.current) return;

    saveInFlightRef.current = true;
    setSavingEdit(true);
    try {
      const payload = {
        primaryTheme: editPrimaryTheme,
        themes: editThemes,
        reviewStatus: editReviewStatus,
        staffNote: editStaffNote.trim() ? editStaffNote.trim() : null,
      };
      const { data } = await api.put(`/admin/support/surveys/${selectedResponse.id}`, payload);
      setResponses((prev) => prev.map((r) => (r.id === data.id ? data : r)));
      setSelectedResponse(null);
      toast.success('Survey theme and status saved.');
      fetchSurveys();
    } catch (error) {
      toast.error(error?.response?.data?.message || 'Failed saving survey updates.');
    } finally {
      saveInFlightRef.current = false;
      setSavingEdit(false);
    }
  };

  const handleExportCsv = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      const params = {};
      if (surveyTypeFilter !== 'ALL') params.surveyType = surveyTypeFilter;
      if (themeFilter !== 'ALL') params.theme = themeFilter;
      if (reviewStatusFilter !== 'ALL') params.reviewStatus = reviewStatusFilter;
      if (appliedSearch) params.search = appliedSearch;

      const res = await api.get('/admin/support/surveys/export', {
        params,
        responseType: 'blob',
      });
      const blob = new Blob([res.data], { type: 'text/csv;charset=utf-8;' });
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', 'jahzjournals-feedback-surveys.csv');
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(url);
      toast.success('Feedback surveys CSV exported.');
    } catch {
      toast.error('Could not export surveys CSV.');
    } finally {
      setExporting(false);
    }
  };

  const handleCopyText = async (text, label) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`${label} copied.`);
    } catch {
      toast.error('Clipboard copy unavailable.');
    }
  };

  const resetFilters = () => {
    setSurveyTypeFilter('ALL');
    setThemeFilter('ALL');
    setReviewStatusFilter('ALL');
    setSearchInput('');
    setAppliedSearch('');
    setPage(1);
  };

  const hasActiveFilters =
    surveyTypeFilter !== 'ALL' ||
    themeFilter !== 'ALL' ||
    reviewStatusFilter !== 'ALL' ||
    Boolean(appliedSearch);

  const totalCount = summary?.totalResponses || 0;
  const themeKeys = Object.keys(themesMap);

  return (
    <div className="space-y-6 animate-in fade-in min-w-0">
      {/* Header Banner */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 p-4 sm:p-6 rounded-2xl border border-emerald-500/20 bg-emerald-500/5">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-black text-foreground flex items-center gap-3">
            <ClipboardList className="text-emerald-500 shrink-0" size={24} />
            <span>User Feedback Surveys</span>
          </h1>
          <p className="text-xs sm:text-sm text-muted-foreground mt-1.5 max-w-2xl">
            Short 4-question check-ins triggered automatically 24–36 hours after signup and at
            5–7 days for inactive traders, with a 12-hour snooze option and automatic theme grouping.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="inline-flex rounded-xl border border-border bg-surface p-1">
            <button
              type="button"
              onClick={() => setActiveTab('responses')}
              className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-bold transition ${
                activeTab === 'responses'
                  ? 'bg-emerald-500 text-slate-950'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              Responses &amp; Themes
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('copy')}
              className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-bold transition ${
                activeTab === 'copy'
                  ? 'bg-emerald-500 text-slate-950'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              Survey Copy &amp; Triggers
            </button>
          </div>

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={exporting}
            className="min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-border bg-surface hover:bg-surface-muted px-4 py-2 text-xs font-bold text-foreground transition disabled:opacity-50"
          >
            <Download size={15} className="text-emerald-500" />
            <span>{exporting ? 'Exporting...' : 'Export CSV'}</span>
          </button>
        </div>
      </div>

      {activeTab === 'responses' ? (
        <>
          {/* KPI Summary Row */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <div className="p-4 sm:p-5 rounded-xl border border-border bg-surface">
              <div className="flex items-center gap-2.5 text-xs font-bold uppercase tracking-wider text-muted-foreground">
                <Users size={16} className="text-emerald-500 shrink-0" />
                <span>Total Responses</span>
              </div>
              <div className="mt-2 text-2xl sm:text-3xl font-black text-foreground">
                {summary?.totalResponses ?? 0}
              </div>
            </div>

            <div className="p-4 sm:p-5 rounded-xl border border-border bg-surface">
              <div className="flex items-center gap-2.5 text-xs font-bold uppercase tracking-wider text-muted-foreground">
                <UserCheck size={16} className="text-emerald-500 shrink-0" />
                <span>New-User (24–36h)</span>
              </div>
              <div className="mt-2 text-2xl sm:text-3xl font-black text-foreground">
                {summary?.newUserCount ?? 0}
              </div>
            </div>

            <div className="p-4 sm:p-5 rounded-xl border border-border bg-surface">
              <div className="flex items-center gap-2.5 text-xs font-bold uppercase tracking-wider text-muted-foreground">
                <UserX size={16} className="text-amber-500 shrink-0" />
                <span>Inactive (5–7d, 0 trades)</span>
              </div>
              <div className="mt-2 text-2xl sm:text-3xl font-black text-foreground">
                {summary?.inactiveUserCount ?? 0}
              </div>
            </div>

            <div className="p-4 sm:p-5 rounded-xl border border-border bg-surface">
              <div className="flex items-center gap-2.5 text-xs font-bold uppercase tracking-wider text-muted-foreground">
                <Inbox size={16} className="text-sky-500 shrink-0" />
                <span>Needs Review</span>
              </div>
              <div className="mt-2 text-2xl sm:text-3xl font-black text-foreground">
                {summary?.unreviewedCount ?? 0}
              </div>
            </div>
          </div>

          {/* Theme Grouping Breakdown */}
          <div className="rounded-2xl border border-border bg-surface p-4 sm:p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-foreground flex items-center gap-2">
                  <Tag size={17} className="text-emerald-500" />
                  <span>Response Themes</span>
                </h2>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Auto-grouped on submission and adjustable by staff. Click any theme to filter responses.
                </p>
              </div>
              {themeFilter !== 'ALL' && (
                <button
                  type="button"
                  onClick={() => {
                    setThemeFilter('ALL');
                    setPage(1);
                  }}
                  className="self-start sm:self-auto text-xs font-semibold text-emerald-600 dark:text-emerald-400 hover:underline"
                >
                  Show all themes
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {(summary?.themeBreakdown || []).map((t) => {
                const active = themeFilter === t.key;
                const pct = totalCount > 0 ? Math.round((t.count / totalCount) * 100) : 0;
                const badgeStyle = THEME_STYLES[t.key] || THEME_STYLES.OTHER;

                return (
                  <button
                    key={t.key}
                    type="button"
                    onClick={() => {
                      setThemeFilter((prev) => (prev === t.key ? 'ALL' : t.key));
                      setPage(1);
                    }}
                    className={`min-h-[44px] text-left p-3 rounded-xl border transition ${
                      active
                        ? 'border-emerald-500 bg-emerald-500/10 ring-1 ring-emerald-500/40'
                        : 'border-border bg-surface-muted/40 hover:bg-surface-muted'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-bold ${badgeStyle}`}
                      >
                        {t.label}
                      </span>
                      <span className="text-xs font-black text-foreground tabular-nums">
                        {t.count}{' '}
                        <span className="text-muted-foreground font-medium">({pct}%)</span>
                      </span>
                    </div>
                    <div className="mt-2 h-1.5 w-full rounded-full bg-border overflow-hidden">
                      <div
                        className="h-full rounded-full bg-emerald-500 transition-all"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Acquisition Sources & Primary Goals */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-2xl border border-border bg-surface p-4 sm:p-5 space-y-3">
              <h3 className="text-sm font-bold text-foreground flex items-center gap-2">
                <Sparkles size={16} className="text-emerald-500" />
                <span>What Brought Users Here (Q1)</span>
              </h3>
              {(summary?.sourceBreakdown || []).length === 0 ? (
                <p className="text-xs text-muted-foreground py-3">
                  No acquisition answers recorded yet.
                </p>
              ) : (
                <div className="space-y-2">
                  {summary.sourceBreakdown.map((item) => (
                    <div
                      key={item.source}
                      className="flex items-center justify-between text-xs py-1.5 border-b border-border/60 last:border-b-0"
                    >
                      <span className="font-semibold text-foreground">{item.source}</span>
                      <span className="px-2.5 py-0.5 rounded-full bg-surface-muted border border-border font-bold text-foreground tabular-nums">
                        {item.count}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-2xl border border-border bg-surface p-4 sm:p-5 space-y-3">
              <h3 className="text-sm font-bold text-foreground flex items-center gap-2">
                <CheckCircle2 size={16} className="text-emerald-500" />
                <span>Main Improvement Goals (Survey 1 Q2)</span>
              </h3>
              {(summary?.goalBreakdown || []).length === 0 ? (
                <p className="text-xs text-muted-foreground py-3">
                  No improvement goal selections yet.
                </p>
              ) : (
                <div className="space-y-2">
                  {summary.goalBreakdown.map((item) => (
                    <div
                      key={item.goal}
                      className="flex items-center justify-between text-xs py-1.5 border-b border-border/60 last:border-b-0"
                    >
                      <span className="font-semibold text-foreground">{item.goal}</span>
                      <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/20 font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
                        {item.count}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Filters Bar */}
          <div className="rounded-xl border border-border bg-surface p-3 sm:p-4 flex flex-col lg:flex-row gap-3">
            <div className="relative flex-1 min-w-0">
              <Search
                size={16}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none"
              />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search by trader name, email, source, or staff note..."
                className="w-full min-h-[44px] pl-9 pr-3 py-2 rounded-xl border border-border bg-surface-muted/40 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 lg:flex gap-2.5 shrink-0">
              <FormSelect
                value={surveyTypeFilter}
                onChange={(e) => {
                  setSurveyTypeFilter(e.target.value);
                  setPage(1);
                }}
                aria-label="Filter by survey type"
                className="w-full lg:w-44"
              >
                <option value="ALL">All Surveys</option>
                <option value="NEW_USER">New-User Survey</option>
                <option value="INACTIVE_USER">Inactive-User Survey</option>
              </FormSelect>

              <FormSelect
                value={themeFilter}
                onChange={(e) => {
                  setThemeFilter(e.target.value);
                  setPage(1);
                }}
                aria-label="Filter by theme"
                className="w-full lg:w-48"
              >
                <option value="ALL">All Themes</option>
                {themeKeys.map((key) => (
                  <option key={key} value={key}>
                    {themesMap[key]?.label || key}
                  </option>
                ))}
              </FormSelect>

              <FormSelect
                value={reviewStatusFilter}
                onChange={(e) => {
                  setReviewStatusFilter(e.target.value);
                  setPage(1);
                }}
                aria-label="Filter by review status"
                className="w-full lg:w-40"
              >
                <option value="ALL">All Statuses</option>
                <option value="NEW">New</option>
                <option value="REVIEWED">Reviewed</option>
                <option value="ACTIONED">Actioned</option>
                <option value="ARCHIVED">Archived</option>
              </FormSelect>

              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-border text-xs font-semibold text-muted-foreground hover:text-foreground hover:bg-surface-muted transition"
                >
                  <RotateCcw size={14} />
                  <span>Reset</span>
                </button>
              )}
            </div>
          </div>

          {/* Responses Table & Mobile Cards */}
          <div className="rounded-xl border border-border bg-surface overflow-hidden">
            {loadError ? (
              <div className="p-8 text-center text-sm text-red-500">{loadError}</div>
            ) : loading ? (
              <div className="p-10 text-center text-sm text-muted-foreground">
                Loading feedback responses...
              </div>
            ) : responses.length === 0 ? (
              <div className="p-10 text-center space-y-2">
                <p className="text-sm font-semibold text-foreground">
                  No survey responses match these filters yet.
                </p>
                <p className="text-xs text-muted-foreground">
                  New-user prompts appear 24–36h after registration, and inactive prompts appear 5–7
                  days after registration for traders with zero trades logged.
                </p>
              </div>
            ) : (
              <>
                {/* Mobile Stacked Cards */}
                <div className="md:hidden divide-y divide-border">
                  {responses.map((r) => {
                    const pairs = formatAnswerPairs(r);
                    return (
                      <div key={r.id} className="p-4 space-y-3">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-sm font-bold text-foreground truncate">
                              {r.user?.name || 'Trader'}
                            </p>
                            <p className="text-xs text-muted-foreground truncate">
                              {r.user?.email} &bull; {r.user?.subscriptionPlan || 'FREE'}
                            </p>
                          </div>
                          <span
                            className={`px-2 py-0.5 rounded-md border text-[11px] font-bold shrink-0 ${
                              REVIEW_STATUS_STYLES[r.reviewStatus] || REVIEW_STATUS_STYLES.NEW
                            }`}
                          >
                            {r.reviewStatus}
                          </span>
                        </div>

                        <div className="flex flex-wrap gap-1.5">
                          <span
                            className={`px-2 py-0.5 rounded-md border text-[11px] font-bold ${
                              SURVEY_BADGE_STYLES[r.surveyType] || ''
                            }`}
                          >
                            {r.surveyType === 'NEW_USER' ? 'New-User' : 'Inactive-User'}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-md border text-[11px] font-bold ${
                              THEME_STYLES[r.primaryTheme] || THEME_STYLES.OTHER
                            }`}
                          >
                            {themesMap[r.primaryTheme]?.label || r.primaryTheme}
                          </span>
                        </div>

                        <div className="text-xs text-foreground/90 bg-surface-muted/50 rounded-lg p-2.5 space-y-1">
                          <p className="font-semibold text-muted-foreground">{pairs[0].label}</p>
                          <p className="break-words">{pairs[0].value}</p>
                        </div>

                        <div className="flex items-center justify-between gap-2 pt-1">
                          <span className="text-[11px] text-muted-foreground">
                            {format(new Date(r.createdAt), 'MMM d, yyyy HH:mm')}
                          </span>
                          <button
                            type="button"
                            onClick={() => openDetailModal(r)}
                            className="min-h-[40px] px-3.5 py-1.5 rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 text-xs font-bold hover:bg-emerald-500/25 transition"
                          >
                            Inspect &amp; Tag
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Desktop Table */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-surface-muted text-muted-foreground text-xs uppercase tracking-wider">
                      <tr>
                        <th className="px-5 py-3 font-semibold">Trader</th>
                        <th className="px-5 py-3 font-semibold">Survey</th>
                        <th className="px-5 py-3 font-semibold">Key Highlight</th>
                        <th className="px-5 py-3 font-semibold">Themes</th>
                        <th className="px-5 py-3 font-semibold">Status</th>
                        <th className="px-5 py-3 font-semibold">Submitted</th>
                        <th className="px-5 py-3 font-semibold text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {responses.map((r) => {
                        const pairs = formatAnswerPairs(r);
                        const listThemes =
                          Array.isArray(r.themes) && r.themes.length > 0
                            ? r.themes
                            : [r.primaryTheme];
                        return (
                          <tr key={r.id} className="hover:bg-surface-muted/40 transition">
                            <td className="px-5 py-3.5 max-w-[200px]">
                              <div className="font-bold text-foreground truncate">
                                {r.user?.name || 'Trader'}
                              </div>
                              <div className="text-xs text-muted-foreground truncate">
                                {r.user?.email}
                              </div>
                              <div className="text-[11px] text-muted-foreground mt-0.5">
                                {r.user?.subscriptionPlan || 'FREE'} &bull; {r.hoursSinceSignup}h post-signup
                              </div>
                            </td>
                            <td className="px-5 py-3.5 whitespace-nowrap">
                              <span
                                className={`inline-flex px-2.5 py-1 rounded-md border text-xs font-bold ${
                                  SURVEY_BADGE_STYLES[r.surveyType] || ''
                                }`}
                              >
                                {r.surveyType === 'NEW_USER' ? 'New-User' : 'Inactive-User'}
                              </span>
                            </td>
                            <td className="px-5 py-3.5 max-w-xs">
                              <p className="text-xs font-semibold text-muted-foreground truncate">
                                {pairs[0].label}
                              </p>
                              <p className="text-xs text-foreground line-clamp-2 mt-0.5">
                                {pairs[0].value}
                              </p>
                            </td>
                            <td className="px-5 py-3.5">
                              <div className="flex flex-wrap gap-1 max-w-[220px]">
                                {listThemes.map((tk) => (
                                  <span
                                    key={tk}
                                    className={`inline-flex px-2 py-0.5 rounded-md border text-[11px] font-bold ${
                                      THEME_STYLES[tk] || THEME_STYLES.OTHER
                                    }`}
                                  >
                                    {themesMap[tk]?.label || tk}
                                  </span>
                                ))}
                              </div>
                              <span className="text-[10px] text-muted-foreground uppercase tracking-wider mt-1 block">
                                {r.themeSource === 'MANUAL' ? 'Staff tagged' : 'Auto grouped'}
                              </span>
                            </td>
                            <td className="px-5 py-3.5 whitespace-nowrap">
                              <span
                                className={`inline-flex px-2.5 py-1 rounded-md border text-xs font-bold ${
                                  REVIEW_STATUS_STYLES[r.reviewStatus] || REVIEW_STATUS_STYLES.NEW
                                }`}
                              >
                                {r.reviewStatus}
                              </span>
                            </td>
                            <td className="px-5 py-3.5 whitespace-nowrap text-xs text-muted-foreground">
                              {format(new Date(r.createdAt), 'MMM d, yyyy')}
                              <div className="text-[11px]">
                                {format(new Date(r.createdAt), 'HH:mm')}
                              </div>
                            </td>
                            <td className="px-5 py-3.5 text-right whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => openDetailModal(r)}
                                className="min-h-[38px] px-3 py-1.5 rounded-lg border border-border bg-surface-muted/60 hover:bg-emerald-500/15 hover:border-emerald-500/30 hover:text-emerald-600 dark:hover:text-emerald-400 text-xs font-bold transition"
                              >
                                Inspect &amp; Tag
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Pagination */}
                <div className="px-4 py-3 border-t border-border bg-surface-muted/30 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span>
                    Showing <strong className="text-foreground">{responses.length}</strong> of{' '}
                    <strong className="text-foreground">{total}</strong> responses
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={page <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      className="min-h-[38px] px-3 py-1.5 rounded-lg border border-border bg-surface disabled:opacity-40 inline-flex items-center gap-1 font-semibold text-foreground"
                    >
                      <ChevronLeft size={14} /> Prev
                    </button>
                    <span className="px-2 font-semibold text-foreground">
                      Page {page} / {totalPages}
                    </span>
                    <button
                      type="button"
                      disabled={page >= totalPages}
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                      className="min-h-[38px] px-3 py-1.5 rounded-lg border border-border bg-surface disabled:opacity-40 inline-flex items-center gap-1 font-semibold text-foreground"
                    >
                      Next <ChevronRight size={14} />
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        </>
      ) : (
        /* Survey Copy & Triggers Reference Tab */
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
          {['NEW_USER', 'INACTIVE_USER'].map((key) => {
            const def = definitions[key];
            if (!def) return null;
            const timingInfo = timing?.[key];
            const inviteText = `Title: ${def.inAppInviteTitle}\nMessage: ${def.inAppInviteMessage}\nEmail Subject: ${def.emailSubject}`;

            return (
              <div
                key={key}
                className="rounded-2xl border border-border bg-surface p-5 sm:p-6 space-y-5"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <span
                      className={`inline-flex px-2.5 py-0.5 rounded-md border text-[11px] font-bold uppercase tracking-wider ${
                        SURVEY_BADGE_STYLES[key]
                      }`}
                    >
                      {key === 'NEW_USER' ? 'Survey 1 — New Users' : 'Survey 2 — Inactive Users'}
                    </span>
                    <h2 className="mt-2 text-lg font-black text-foreground">{def.title}</h2>
                    <p className="mt-1 text-xs sm:text-sm text-muted-foreground leading-relaxed">
                      {def.intro}
                    </p>
                  </div>
                </div>

                <div className="rounded-xl border border-border bg-surface-muted/40 p-4 space-y-2 text-xs">
                  <div className="flex items-center gap-2 font-bold text-foreground">
                    <Clock size={14} className="text-emerald-500 shrink-0" />
                    <span>Trigger &amp; Snooze Rules</span>
                  </div>
                  <p className="text-muted-foreground">{def.triggerSummary}</p>
                  {timingInfo?.recommendedBenchmark && (
                    <p className="text-muted-foreground">
                      <strong className="text-foreground">Recommended benchmark:</strong>{' '}
                      {timingInfo.recommendedBenchmark}
                    </p>
                  )}
                </div>

                <div className="space-y-2.5">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                    4 Questions
                  </h3>
                  <ol className="space-y-2">
                    {def.questions.map((q, idx) => (
                      <li
                        key={q.key}
                        className="p-3 rounded-xl border border-border bg-surface-muted/30 text-xs space-y-1"
                      >
                        <div className="font-bold text-foreground">
                          {idx + 1}. {q.label}
                        </div>
                        {Array.isArray(q.options) && (
                          <div className="text-muted-foreground">
                            Options: {q.options.join(' • ')}
                          </div>
                        )}
                      </li>
                    ))}
                  </ol>
                </div>

                <div className="rounded-xl border border-border bg-surface-muted/40 p-4 space-y-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-foreground flex items-center gap-2">
                      <Bell size={14} className="text-emerald-500" />
                      <span>In-App &amp; Email Invitation Copy</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => handleCopyText(inviteText, 'Invitation copy')}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-border bg-surface text-foreground hover:bg-surface-muted font-semibold transition"
                    >
                      <Copy size={12} /> Copy
                    </button>
                  </div>
                  <p className="text-muted-foreground">
                    <strong className="text-foreground">In-app title:</strong> {def.inAppInviteTitle}
                  </p>
                  <p className="text-muted-foreground">
                    <strong className="text-foreground">In-app message:</strong>{' '}
                    {def.inAppInviteMessage}
                  </p>
                  <p className="text-muted-foreground flex items-start gap-1.5">
                    <Mail size={13} className="mt-0.5 shrink-0 text-emerald-500" />
                    <span>
                      <strong className="text-foreground">Email subject:</strong> {def.emailSubject}
                    </span>
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Inspect & Tag Response Modal */}
      {selectedResponse && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/75 p-3 sm:p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="admin-survey-detail-title"
        >
          <div className="relative w-full max-w-2xl max-h-[90dvh] flex flex-col overflow-hidden rounded-2xl border border-border bg-surface text-foreground shadow-2xl">
            <div className="px-5 py-4 border-b border-border flex items-start justify-between gap-3 shrink-0 bg-surface-muted/40">
              <div className="min-w-0">
                <h2
                  id="admin-survey-detail-title"
                  className="text-base sm:text-lg font-black text-foreground truncate"
                >
                  {selectedResponse.user?.name || 'Trader'} &mdash;{' '}
                  {selectedResponse.surveyType === 'NEW_USER'
                    ? 'New-User Survey'
                    : 'Inactive-User Survey'}
                </h2>
                <p className="text-xs text-muted-foreground truncate mt-0.5">
                  {selectedResponse.user?.email} &bull;{' '}
                  {selectedResponse.user?.subscriptionPlan || 'FREE'} &bull;{' '}
                  {selectedResponse.hoursSinceSignup}h after signup &bull;{' '}
                  {selectedResponse.tradesAtSubmission} trades logged &bull; via{' '}
                  {selectedResponse.submittedVia}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedResponse(null)}
                aria-label="Close detail dialog"
                className="min-h-[44px] min-w-[44px] -mr-2 -mt-1 flex items-center justify-center rounded-xl text-muted-foreground hover:text-foreground hover:bg-surface-muted transition"
              >
                <X size={20} />
              </button>
            </div>

            <form onSubmit={handleSaveReview} className="flex-1 min-h-0 flex flex-col">
              <div className="flex-1 overflow-y-auto p-5 space-y-5">
                {/* Submitted Answers */}
                <div className="space-y-3">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                    Trader Answers
                  </h3>
                  <div className="space-y-2.5">
                    {formatAnswerPairs(selectedResponse).map((pair) => (
                      <div
                        key={pair.label}
                        className="rounded-xl border border-border bg-surface-muted/40 p-3.5 text-xs space-y-1"
                      >
                        <p className="font-bold text-muted-foreground">{pair.label}</p>
                        <p className="text-sm text-foreground break-words whitespace-pre-wrap">
                          {pair.value}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Theme & Review Controls */}
                <div className="pt-3 border-t border-border space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-bold uppercase tracking-wider text-muted-foreground mb-1.5">
                        Primary Theme
                      </label>
                      <FormSelect
                        value={editPrimaryTheme}
                        onChange={(e) => handlePrimaryThemeChange(e.target.value)}
                      >
                        {themeKeys.map((key) => (
                          <option key={key} value={key}>
                            {themesMap[key]?.label || key}
                          </option>
                        ))}
                      </FormSelect>
                    </div>

                    <div>
                      <label className="block text-xs font-bold uppercase tracking-wider text-muted-foreground mb-1.5">
                        Review Status
                      </label>
                      <FormSelect
                        value={editReviewStatus}
                        onChange={(e) => setEditReviewStatus(e.target.value)}
                      >
                        <option value="NEW">New</option>
                        <option value="REVIEWED">Reviewed</option>
                        <option value="ACTIONED">Actioned</option>
                        <option value="ARCHIVED">Archived</option>
                      </FormSelect>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wider text-muted-foreground mb-1.5">
                      Theme Tags (up to 4)
                    </label>
                    <div className="flex flex-wrap gap-1.5">
                      {themeKeys.map((key) => {
                        const active = editThemes.includes(key);
                        return (
                          <button
                            key={key}
                            type="button"
                            onClick={() => toggleEditTheme(key)}
                            className={`min-h-[36px] px-3 py-1 rounded-full border text-xs font-semibold transition ${
                              active
                                ? `${THEME_STYLES[key] || ''} ring-1 ring-emerald-500/40`
                                : 'border-border bg-surface-muted/40 text-muted-foreground hover:text-foreground'
                            }`}
                          >
                            {themesMap[key]?.label || key}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="survey-staff-note"
                      className="block text-xs font-bold uppercase tracking-wider text-muted-foreground mb-1.5"
                    >
                      Internal Staff Note
                    </label>
                    <textarea
                      id="survey-staff-note"
                      rows={3}
                      maxLength={1000}
                      value={editStaffNote}
                      onChange={(e) => setEditStaffNote(e.target.value)}
                      placeholder="Add context, follow-up plan, or onboarding improvement takeaway..."
                      className="w-full rounded-xl border border-border bg-surface-muted/40 px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground/70 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                    />
                  </div>
                </div>
              </div>

              <div className="px-5 py-4 border-t border-border bg-surface-muted/40 flex flex-col-reverse sm:flex-row sm:items-center justify-end gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setSelectedResponse(null)}
                  disabled={savingEdit}
                  className="min-h-[44px] px-4 py-2 rounded-xl border border-border bg-surface text-xs font-bold text-foreground hover:bg-surface-muted transition"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="min-h-[44px] px-5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-xs sm:text-sm font-bold text-slate-950 transition disabled:opacity-60"
                >
                  {savingEdit ? 'Saving...' : 'Save Review & Tags'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default FeedbackSurveysPage;
