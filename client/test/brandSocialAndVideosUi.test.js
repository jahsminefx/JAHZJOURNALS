import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ALLOWED_SOCIAL_PLATFORMS,
  ALLOWED_FEATURE_VIDEO_PAGES,
  validateSocialPlatformUrl,
  parseYouTubeVideoUrl,
  buildYouTubeEmbedUrl,
  buildYouTubeThumbnailUrl,
  isLikelyIndividualYouTubeVideoUrl,
  validateBrandSocialLinksPayload,
  validateFeaturePageVideosPayload,
} from '../src/utils/brandMediaValidation.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const clientSrc = path.join(__dirname, '..', 'src');
const serverSrc = path.join(__dirname, '..', '..', 'server', 'src');

test('1. Client validation accepts only official domains for YouTube, TikTok, X, Instagram', () => {
  assert.deepEqual(ALLOWED_SOCIAL_PLATFORMS, ['youtube', 'tiktok', 'x', 'instagram']);
  assert.deepEqual(ALLOWED_FEATURE_VIDEO_PAGES, ['calculator', 'psychology', 'propFirmTracker']);

  assert.equal(validateSocialPlatformUrl('youtube', 'https://www.youtube.com/@jahzjournals/').valid, true);
  assert.equal(validateSocialPlatformUrl('youtube', 'https://www.youtube.com/@jahzjournals/').normalizedUrl, 'https://www.youtube.com/@jahzjournals');
  assert.equal(validateSocialPlatformUrl('tiktok', 'https://www.tiktok.com/@jahzjournals').valid, true);
  assert.equal(validateSocialPlatformUrl('x', 'https://x.com/jahzjournals').valid, true);
  assert.equal(validateSocialPlatformUrl('instagram', 'https://www.instagram.com/jahzjournals').valid, true);

  assert.equal(validateSocialPlatformUrl('youtube', 'http://youtube.com/@jahzjournals').valid, false);
  assert.equal(validateSocialPlatformUrl('youtube', 'https://youtube.com.evil.com/@jahzjournals').valid, false);
  assert.equal(validateSocialPlatformUrl('tiktok', 'https://evil-tiktok.com/@jahz').valid, false);
  assert.equal(validateSocialPlatformUrl('x', 'https://t.co/abc123').valid, false);
  assert.equal(validateSocialPlatformUrl('instagram', 'https://l.instagram.com/?u=https://evil.com').valid, false);
});

test('2. Client YouTube parser extracts 11-char IDs cleanly and builds youtube-nocookie embeds', () => {
  const cases = [
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://youtu.be/dQw4w9WgXcQ?t=42',
    'https://www.youtube.com/shorts/dQw4w9WgXcQ',
    'https://www.youtube.com/embed/dQw4w9WgXcQ',
    'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
  ];

  for (const raw of cases) {
    const res = parseYouTubeVideoUrl(raw);
    assert.equal(res.valid, true, `Should accept ${raw}`);
    assert.equal(res.videoId, 'dQw4w9WgXcQ');
    assert.equal(res.embedUrl, 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0&modestbranding=1');
    assert.equal(res.thumbnailUrl, 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg');
  }

  assert.equal(parseYouTubeVideoUrl('https://www.youtube.com/@jahzjournals').valid, false);
  assert.equal(parseYouTubeVideoUrl('https://evil.example/watch?v=dQw4w9WgXcQ').valid, false);
  assert.equal(buildYouTubeEmbedUrl('invalid'), '');
  assert.equal(buildYouTubeThumbnailUrl('dQw4w9WgXcQ'), 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg');

  // Detects individual video pasted in channel slot vs real channel link
  assert.equal(isLikelyIndividualYouTubeVideoUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), true);
  assert.equal(isLikelyIndividualYouTubeVideoUrl('https://www.youtube.com/@jahzjournals'), false);

  const payloadCheck = validateBrandSocialLinksPayload({
    youtube: { url: 'https://www.youtube.com/@jahzjournals', enabled: true },
    tiktok: { url: '', enabled: false },
    x: { url: 'https://x.com/jahzjournals', enabled: true },
    instagram: { url: '', enabled: false },
  });
  assert.equal(payloadCheck.valid, true);

  const featureCheck = validateFeaturePageVideosPayload({
    calculator: { enabled: true, youtubeUrl: 'https://youtu.be/dQw4w9WgXcQ', title: 'Calc Demo', caption: '' },
    psychology: { enabled: false, youtubeUrl: '', title: '', caption: '' },
    propFirmTracker: { enabled: false, youtubeUrl: '', title: '', caption: '' },
  });
  assert.equal(featureCheck.valid, true);
  assert.equal(featureCheck.normalized.calculator.videoId, 'dQw4w9WgXcQ');
});

test('3. Real SVG social brand logos and privacy-enhanced YouTube embed component exist', () => {
  const iconsContent = fs.readFileSync(path.join(clientSrc, 'components', 'common', 'SocialBrandIcons.jsx'), 'utf8');
  assert.ok(iconsContent.includes('YouTubeLogo'), 'Exports YouTubeLogo SVG');
  assert.ok(iconsContent.includes('TikTokLogo'), 'Exports TikTokLogo SVG');
  assert.ok(iconsContent.includes('XLogo'), 'Exports XLogo SVG');
  assert.ok(iconsContent.includes('InstagramLogo'), 'Exports InstagramLogo SVG');
  assert.ok(iconsContent.includes('#FF0000') && iconsContent.includes('linearGradient'), 'Contains authentic YouTube & Instagram vector artwork');

  const embedContent = fs.readFileSync(path.join(clientSrc, 'components', 'common', 'YouTubeVideoSection.jsx'), 'utf8');
  assert.ok(embedContent.includes('YOUTUBE_VIDEO_ID_REGEX'), 'Validates 11-char videoId client-side');
  assert.ok(embedContent.includes('buildYouTubeEmbedUrl'), 'Uses youtube-nocookie.com builder');
  assert.ok(embedContent.includes('Subscribe on YouTube'), 'Connects viewers back to YouTube channel when configured');
});

test('4. Super Admin RBAC protection & wiring on Brand & Social Links UI', () => {
  const appContent = fs.readFileSync(path.join(clientSrc, 'App.jsx'), 'utf8');
  assert.ok(appContent.includes('<BrandMediaProvider>'), 'Wraps App in BrandMediaProvider');

  // Ensure brand-social route sits strictly inside allowedRoles={['SUPER_ADMIN']} block
  const superAdminMarker = "<AdminRoute allowedRoles={['SUPER_ADMIN']} />";
  const superAdminSectionStart = appContent.indexOf(superAdminMarker);
  assert.ok(superAdminSectionStart > -1, 'SUPER_ADMIN AdminRoute block must exist in App.jsx');
  const superAdminSectionEnd = appContent.indexOf('</Route>', superAdminSectionStart);
  const superAdminBlock = appContent.slice(superAdminSectionStart, superAdminSectionEnd);
  assert.ok(superAdminBlock.includes('path="brand-social"'), 'brand-social route must be SUPER_ADMIN-only');

  const layoutContent = fs.readFileSync(path.join(clientSrc, 'pages', 'admin', 'AdminLayout.jsx'), 'utf8');
  assert.ok(
    layoutContent.includes("path: '/admin/brand-social', icon: Share2, roles: ['SUPER_ADMIN']"),
    'Sidebar link for Brand & Social Links restricted strictly to SUPER_ADMIN'
  );

  const pageContent = fs.readFileSync(path.join(clientSrc, 'pages', 'admin', 'BrandSocialLinksPage.jsx'), 'utf8');
  assert.ok(pageContent.includes("api.put('/admin/brand-social'"), 'Saves official social links');
  assert.ok(pageContent.includes("api.put('/admin/brand-social/videos'"), 'Saves separate feature page videos');
  assert.ok(pageContent.includes("api.get('/admin/brand-social/history'"), 'Loads audit history');
});

test('5. Header, Footer, Contact, Feature Pages, Blog CMS & CSP integration', () => {
  const navbar = fs.readFileSync(path.join(clientSrc, 'components', 'Navbar.jsx'), 'utf8');
  assert.ok(navbar.includes('useBrandMedia') && navbar.includes('YouTubeLogo'), 'Navbar renders YouTube badge from Super Admin settings');

  const contact = fs.readFileSync(path.join(clientSrc, 'pages', 'Contact.jsx'), 'utf8');
  assert.ok(contact.includes('Official Channels') && contact.includes('SocialBrandIcon'), 'Contact page renders real social brand logos when enabled');

  const calc = fs.readFileSync(path.join(clientSrc, 'pages', 'RiskCalculator.jsx'), 'utf8');
  const psych = fs.readFileSync(path.join(clientSrc, 'pages', 'TradingPsychology.jsx'), 'utf8');
  const prop = fs.readFileSync(path.join(clientSrc, 'pages', 'PropFirmTraders.jsx'), 'utf8');
  assert.ok(calc.includes('featureVideos?.calculator'), 'Calculator embeds optional calculator video');
  assert.ok(psych.includes('featureVideos?.psychology'), 'TradingPsychology embeds optional psychology video');
  assert.ok(prop.includes('featureVideos?.propFirmTracker'), 'PropFirmTraders embeds optional tracker video');

  const blogPost = fs.readFileSync(path.join(clientSrc, 'pages', 'BlogPost.jsx'), 'utf8');
  const blogEditor = fs.readFileSync(path.join(clientSrc, 'pages', 'admin', 'BlogEditorPage.jsx'), 'utf8');
  assert.ok(blogPost.includes('video={post.youtubeVideo}'), 'BlogPost renders optional embedded YouTube video');
  assert.ok(blogEditor.includes('Embedded YouTube Video') && blogEditor.includes('youtubeVideo:'), 'BlogEditorPage supports optional YouTube video field');

  const serverFile = fs.readFileSync(path.join(serverSrc, 'server.js'), 'utf8');
  assert.ok(serverFile.includes('https://www.youtube-nocookie.com'), 'Production CSP frameSrc allows youtube-nocookie.com');
  assert.ok(serverFile.includes('https://i.ytimg.com'), 'Production CSP imgSrc allows i.ytimg.com thumbnails');
});
