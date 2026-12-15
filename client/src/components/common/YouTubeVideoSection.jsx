import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Play, ArrowRight, Video } from 'lucide-react';
import { YouTubeLogo } from './SocialBrandIcons';
import { useBrandMedia } from '../../context/BrandMediaContext';
import {
  YOUTUBE_VIDEO_ID_REGEX,
  buildYouTubeEmbedUrl,
  buildYouTubeThumbnailUrl,
} from '../../utils/brandMediaValidation.js';

/**
 * Privacy-enhanced, click-to-play YouTube embed card for Feature Pages & Blog Posts.
 * Only renders when a valid 11-character YouTube videoId exists and is enabled.
 * Always derives iframe src strictly from youtube-nocookie.com + validated videoId.
 */
const YouTubeVideoSection = ({
  video,
  eyebrow = 'Watch Walkthrough',
  defaultTitle = 'Video Guide',
  ctaTo = '/register',
  ctaLabel = 'Open Workspace Free',
  className = '',
  forcePreview = false,
}) => {
  const [isPlaying, setIsPlaying] = useState(false);
  const [thumbFailed, setThumbFailed] = useState(false);
  const { socialByPlatform } = useBrandMedia();

  const videoId = video?.videoId;
  if (!video || video.enabled === false || !YOUTUBE_VIDEO_ID_REGEX.test(videoId || '')) {
    return null;
  }

  const embedUrl = buildYouTubeEmbedUrl(videoId, { autoplay: !forcePreview });
  const thumbnailUrl = buildYouTubeThumbnailUrl(videoId);
  const title = video.title?.trim() || defaultTitle;
  const caption = video.caption?.trim() || '';
  const youtubeChannelUrl = socialByPlatform?.youtube?.url || null;

  return (
    <section
      className={`rounded-2xl border border-border/80 bg-surface/90 dark:bg-slate-950/70 p-4 sm:p-6 shadow-sm space-y-4 ${className}`}
      aria-label={title}
    >
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <div className="inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-emerald-500 dark:text-emerald-400">
            <YouTubeLogo size={16} />
            <span>{eyebrow}</span>
          </div>
          <h2 className="text-base sm:text-lg font-bold text-foreground leading-snug">
            {title}
          </h2>
          {caption && (
            <p className="text-xs sm:text-sm text-muted leading-relaxed">
              {caption}
            </p>
          )}
        </div>

        {youtubeChannelUrl && (
          <a
            href={youtubeChannelUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 self-start sm:self-center shrink-0 rounded-xl border border-border/80 bg-surface-muted/80 hover:bg-surface-muted px-3.5 py-2 text-xs font-semibold text-foreground hover:text-emerald-500 dark:hover:text-emerald-400 transition"
          >
            <YouTubeLogo size={16} />
            <span>Subscribe on YouTube</span>
          </a>
        )}
      </div>

      <div className="relative aspect-video w-full overflow-hidden rounded-xl border border-border/80 bg-slate-950 shadow-inner">
        {isPlaying ? (
          <iframe
            src={embedUrl}
            title={title}
            className="h-full w-full border-0"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
            referrerPolicy="strict-origin-when-cross-origin"
            allowFullScreen
          />
        ) : (
          <button
            type="button"
            onClick={() => setIsPlaying(true)}
            className="group relative flex h-full w-full items-center justify-center text-left cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
            aria-label={`Play YouTube video: ${title}`}
          >
            {!thumbFailed && thumbnailUrl ? (
              <img
                src={thumbnailUrl}
                alt={title}
                loading="lazy"
                onError={() => setThumbFailed(true)}
                className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
              />
            ) : (
              <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-gradient-to-br from-slate-900 to-slate-950 text-slate-300">
                <Video size={32} className="text-emerald-400" />
                <span className="text-xs font-semibold">{title}</span>
              </div>
            )}

            <div className="absolute inset-0 bg-black/35 group-hover:bg-black/25 transition-colors flex items-center justify-center">
              <span className="flex h-16 w-16 sm:h-20 sm:w-20 items-center justify-center rounded-full bg-red-600/95 text-white shadow-2xl ring-4 ring-white/20 transition-transform duration-200 group-hover:scale-110">
                <Play size={28} fill="currentColor" className="ml-1" />
              </span>
            </div>

            <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between gap-2 pointer-events-none">
              <span className="inline-flex items-center gap-1.5 rounded-lg bg-black/75 px-2.5 py-1 text-[11px] font-semibold text-white backdrop-blur-sm">
                <YouTubeLogo size={14} />
                Click to load video
              </span>
            </div>
          </button>
        )}
      </div>

      {ctaTo && ctaLabel && (
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pt-1 text-xs text-muted">
          <span>Put what you watch into practice inside your own journal workflow.</span>
          <Link
            to={ctaTo}
            className="inline-flex items-center gap-1.5 font-semibold text-emerald-500 dark:text-emerald-400 hover:underline self-start sm:self-auto"
          >
            <span>{ctaLabel}</span>
            <ArrowRight size={13} />
          </Link>
        </div>
      )}
    </section>
  );
};

export default YouTubeVideoSection;
