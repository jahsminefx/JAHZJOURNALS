import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Camera,
  Image as ImageIcon,
  Brain,
  Search,
  ExternalLink,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Layers,
} from 'lucide-react';
import toast from 'react-hot-toast';
import api, { resolveImageUrl } from '../../utils/api';
import ImageModal from '../../components/common/ImageModal';

const FILTER_TABS = [
  { id: 'ALL', label: 'All Charts' },
  { id: 'COMPLETED', label: 'Analyzed' },
  { id: 'UNANALYZED', label: 'Not Analyzed' },
  { id: 'FAILED', label: 'Failed' },
];

const AiScreenshotsPage = () => {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const [analyzingId, setAnalyzingId] = useState(null);
  const [activeModalImage, setActiveModalImage] = useState(null);

  const fetchScreenshots = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    try {
      const { data } = await api.get('/ai/vision-insights');
      setItems(Array.isArray(data?.items) ? data.items : []);
    } catch (error) {
      if (!silent) {
        toast.error(error.response?.data?.message || 'Could not load your chart screenshots.');
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchScreenshots();
  }, [fetchScreenshots]);

  const hasProcessing = useMemo(
    () =>
      items.some(
        (item) =>
          item.visionInsight?.status === 'QUEUED' ||
          item.visionInsight?.status === 'PROCESSING'
      ),
    [items]
  );

  useEffect(() => {
    if (!hasProcessing) return undefined;
    const interval = setInterval(() => {
      fetchScreenshots({ silent: true });
    }, 3500);
    return () => clearInterval(interval);
  }, [hasProcessing, fetchScreenshots]);

  const handleAnalyze = async (screenshotId) => {
    if (!screenshotId || analyzingId) return;
    setAnalyzingId(screenshotId);
    toast.loading('Queueing chart for Vision AI...', { id: 'visionHubToast' });
    try {
      await api.post('/ai/vision-analysis', { screenshotId });
      toast.success('Chart queued for Vision analysis.', { id: 'visionHubToast' });
      await fetchScreenshots({ silent: true });
    } catch (error) {
      toast.error(
        error.response?.data?.message || 'Could not start Vision analysis.',
        { id: 'visionHubToast' }
      );
    } finally {
      setAnalyzingId(null);
    }
  };

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      const status = item.visionInsight?.status || 'UNANALYZED';
      if (filter === 'COMPLETED' && status !== 'COMPLETED') return false;
      if (filter === 'UNANALYZED' && item.visionInsight) return false;
      if (filter === 'FAILED' && status !== 'FAILED') return false;

      if (!q) return true;
      const pair = String(item.trade?.pair || '').toLowerCase();
      const note = String(item.note || '').toLowerCase();
      const setup = String(item.trade?.setup?.name || '').toLowerCase();
      const detected = String(item.visionInsight?.structuredOutput?.setupType || '').toLowerCase();
      return pair.includes(q) || note.includes(q) || setup.includes(q) || detected.includes(q);
    });
  }, [items, filter, search]);

  const counts = useMemo(() => {
    const total = items.length;
    const completed = items.filter((i) => i.visionInsight?.status === 'COMPLETED').length;
    const unanalyzed = items.filter((i) => !i.visionInsight).length;
    const failed = items.filter((i) => i.visionInsight?.status === 'FAILED').length;
    return { total, completed, unanalyzed, failed };
  }, [items]);

  return (
    <div className="min-h-screen pb-16 bg-background">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <div className="flex items-center gap-3 mb-1.5">
              <div className="p-2 bg-cyan-500/20 text-cyan-600 dark:text-cyan-400 rounded-lg">
                <Camera size={22} />
              </div>
              <h1 className="text-2xl font-bold text-foreground">Vision Analysis Hub</h1>
            </div>
            <p className="text-muted text-sm">
              Analyze uploaded trade charts for structure, S/R zones, patterns, and setup context.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => fetchScreenshots()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-border bg-surface text-xs font-medium text-foreground hover:bg-surface-muted transition disabled:opacity-50"
            >
              <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
              Refresh
            </button>
            <Link
              to="/trades"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold transition"
            >
              Go to Trade Log
            </Link>
          </div>
        </div>

        {/* Filter & Search Bar */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 bg-surface border border-border rounded-xl p-3">
          <div className="flex flex-wrap gap-1.5">
            {FILTER_TABS.map((tab) => {
              const count =
                tab.id === 'ALL'
                  ? counts.total
                  : tab.id === 'COMPLETED'
                  ? counts.completed
                  : tab.id === 'UNANALYZED'
                  ? counts.unanalyzed
                  : counts.failed;
              const active = filter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                    active
                      ? 'bg-cyan-600 text-white'
                      : 'text-muted hover:text-foreground hover:bg-surface-muted'
                  }`}
                >
                  {tab.label} ({count})
                </button>
              );
            })}
          </div>
          <div className="relative w-full md:w-64">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter by pair, setup, note..."
              className="w-full pl-8 pr-3 py-1.5 bg-background border border-border rounded-lg text-xs text-foreground focus:outline-none focus:border-cyan-500"
            />
          </div>
        </div>

        {/* Grid / Empty States */}
        {loading ? (
          <div className="bg-surface border border-border rounded-xl p-12 text-center text-muted text-sm flex items-center justify-center gap-2">
            <Loader2 size={16} className="animate-spin" />
            Loading chart screenshots...
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="bg-surface border border-border rounded-xl p-10 text-center shadow-sm">
            <ImageIcon size={44} className="text-muted mx-auto mb-4" />
            <h3 className="text-base font-bold text-foreground mb-1.5">
              {items.length === 0 ? 'No chart screenshots uploaded yet' : 'No screenshots match your filter'}
            </h3>
            <p className="text-sm text-muted max-w-md mx-auto mb-5">
              {items.length === 0
                ? 'Attach chart markups during a trade review or upload screenshots when logging a trade to analyze them here.'
                : 'Try switching filters or clearing your search query.'}
            </p>
            {items.length === 0 && (
              <Link
                to="/trades"
                className="inline-flex px-5 py-2.5 bg-cyan-600 hover:bg-cyan-500 text-white text-sm rounded-lg font-medium transition"
              >
                Open Trade Log
              </Link>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {filteredItems.map((item) => {
              const insight = item.visionInsight;
              const output = insight?.structuredOutput;
              const isProcessing =
                insight?.status === 'QUEUED' ||
                insight?.status === 'PROCESSING' ||
                analyzingId === item.id;
              const status = insight?.status || 'NONE';

              return (
                <div
                  key={item.id}
                  className="bg-surface border border-border rounded-xl overflow-hidden flex flex-col shadow-sm"
                >
                  <button
                    type="button"
                    onClick={() => setActiveModalImage(item)}
                    className="relative block w-full aspect-video bg-surface-muted overflow-hidden group text-left"
                  >
                    <img
                      src={resolveImageUrl(item.imageUrl)}
                      alt={`${item.trade?.pair || 'Chart'} ${item.screenshotType}`}
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                    />
                    <span className="absolute top-2 left-2 px-2 py-0.5 rounded bg-black/70 text-white text-[10px] font-semibold">
                      {item.screenshotType}
                    </span>
                    <span
                      className={`absolute top-2 right-2 px-2 py-0.5 rounded text-[10px] font-semibold inline-flex items-center gap-1 ${
                        status === 'COMPLETED'
                          ? 'bg-emerald-600/90 text-white'
                          : isProcessing
                          ? 'bg-amber-500/90 text-slate-950'
                          : status === 'FAILED'
                          ? 'bg-rose-600/90 text-white'
                          : 'bg-black/70 text-white/90'
                      }`}
                    >
                      {status === 'COMPLETED' && <CheckCircle2 size={10} />}
                      {isProcessing && <Loader2 size={10} className="animate-spin" />}
                      {status === 'FAILED' && <AlertCircle size={10} />}
                      {isProcessing
                        ? 'Analyzing'
                        : status === 'COMPLETED'
                        ? 'Analyzed'
                        : status === 'FAILED'
                        ? 'Failed'
                        : 'Pending'}
                    </span>
                  </button>

                  <div className="p-4 flex-1 flex flex-col space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-foreground truncate">
                          {item.trade?.pair || 'Unknown Pair'}{' '}
                          {item.trade?.direction && (
                            <span
                              className={`text-xs font-semibold ${
                                item.trade.direction === 'BUY'
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-rose-600 dark:text-rose-400'
                              }`}
                            >
                              {item.trade.direction}
                            </span>
                          )}
                        </p>
                        <p className="text-[11px] text-muted truncate">
                          {item.trade?.tradingAccount?.name || 'Account'}
                          {item.trade?.entryTimeframe ? ` · ${item.trade.entryTimeframe}` : ''}
                        </p>
                      </div>
                      <Link
                        to={`/trades/${item.tradeId}`}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-cyan-600 dark:text-cyan-400 hover:underline shrink-0"
                      >
                        Trade <ExternalLink size={11} />
                      </Link>
                    </div>

                    {status === 'COMPLETED' && output ? (
                      <div className="space-y-2 text-xs bg-purple-500/10 border border-purple-500/20 rounded-lg p-2.5 flex-1">
                        {(output.detectedPair || output.detectedTimeframe || output.setupType || output.marketStructure) && (
                          <div className="flex flex-wrap gap-1">
                            {output.detectedPair && (
                              <span className="px-1.5 py-0.5 rounded bg-surface border border-border text-[10px] font-medium">
                                {output.detectedPair}
                              </span>
                            )}
                            {output.detectedTimeframe && (
                              <span className="px-1.5 py-0.5 rounded bg-surface border border-border text-[10px] font-medium">
                                {output.detectedTimeframe}
                              </span>
                            )}
                            {output.setupType && (
                              <span className="px-1.5 py-0.5 rounded bg-purple-500/20 text-purple-700 dark:text-purple-300 text-[10px] font-medium">
                                {output.setupType}
                              </span>
                            )}
                            {output.marketStructure && (
                              <span className="px-1.5 py-0.5 rounded bg-surface border border-border text-[10px] font-medium">
                                {output.marketStructure}
                              </span>
                            )}
                          </div>
                        )}
                        {output.supportResistanceLevels?.length > 0 && (
                          <p className="text-[11px] text-foreground flex items-start gap-1">
                            <Layers size={11} className="mt-0.5 text-purple-500 shrink-0" />
                            <span className="line-clamp-2">
                              <strong>S/R:</strong> {output.supportResistanceLevels.join(', ')}
                            </span>
                          </p>
                        )}
                        {output.patterns?.length > 0 && (
                          <p className="text-[11px] text-muted line-clamp-2">
                            <strong>Patterns:</strong> {output.patterns.join(', ')}
                          </p>
                        )}
                        {output.observations?.[0] && (
                          <p className="text-[11px] text-foreground/85 line-clamp-2">
                            {output.observations[0]}
                          </p>
                        )}
                      </div>
                    ) : status === 'FAILED' ? (
                      <p className="text-xs text-rose-600 dark:text-rose-400 bg-rose-500/10 border border-rose-500/20 rounded-lg p-2.5 flex-1">
                        {insight?.errorMessage || 'Analysis failed. Please try again.'}
                      </p>
                    ) : (
                      <p className="text-xs text-muted flex-1">
                        {item.note || 'No Vision insight generated yet for this chart.'}
                      </p>
                    )}

                    <div className="pt-2 border-t border-border flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => handleAnalyze(item.id)}
                        disabled={isProcessing}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 text-white text-xs font-semibold transition disabled:opacity-50"
                      >
                        {isProcessing ? <Loader2 size={12} className="animate-spin" /> : <Brain size={12} />}
                        {isProcessing ? 'Analyzing...' : status === 'COMPLETED' ? 'Re-analyze' : 'Analyze Chart'}
                      </button>
                      <span className="text-[10px] text-muted">
                        {new Date(item.createdAt).toLocaleDateString()}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <ImageModal
        isOpen={Boolean(activeModalImage)}
        onClose={() => setActiveModalImage(null)}
        imageUrl={activeModalImage?.imageUrl}
        title={activeModalImage?.trade?.pair || activeModalImage?.screenshotType}
        note={activeModalImage?.note}
      />
    </div>
  );
};

export default AiScreenshotsPage;
