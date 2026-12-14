import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveSafeRedirectPath, isSafeSameOriginUrl } from '../src/utils/safeRedirect.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const clientRoot = path.resolve(__dirname, '..');

const readSrc = (relPath) => fs.readFileSync(path.join(clientRoot, relPath), 'utf8');

test('Test 13 (Frontend Deep Links): resolveSafeRedirectPath and isSafeSameOriginUrl block open redirects', () => {
  assert.equal(resolveSafeRedirectPath('/prop-firm?accountId=abc'), '/prop-firm?accountId=abc');
  assert.equal(resolveSafeRedirectPath('/settings?tab=notifications'), '/settings?tab=notifications');
  assert.equal(resolveSafeRedirectPath('https://evil.example.com/phish', '/notifications'), '/notifications');
  assert.equal(resolveSafeRedirectPath('//evil.example.com/phish', '/notifications'), '/notifications');
  assert.equal(resolveSafeRedirectPath('/\\evil.example.com', '/notifications'), '/notifications');
  assert.equal(resolveSafeRedirectPath('/login?redirect=/dashboard', '/dashboard'), '/dashboard');

  assert.equal(isSafeSameOriginUrl('/calendar', 'https://jahzjournal.com'), true);
  assert.equal(isSafeSameOriginUrl('https://jahzjournal.com/trades', 'https://jahzjournal.com'), true);
  assert.equal(isSafeSameOriginUrl('https://evil.example.com/trades', 'https://jahzjournal.com'), false);
});

test('Test 13 (Service Workers & Auth Redirect): sw-push.js, sw.js, ProtectedRoute & Login enforce same-origin', () => {
  const swPush = readSrc('public/sw-push.js');
  const sw = readSrc('public/sw.js');
  const protectedRoute = readSrc('src/components/ProtectedRoute.jsx');
  const login = readSrc('src/pages/Login.jsx');

  assert.match(swPush, /candidate\.origin === self\.location\.origin/);
  assert.match(sw, /candidate\.origin === self\.location\.origin/);
  assert.match(swPush, /requireInteraction:\s*Boolean\(data\.requireInteraction\)/);
  assert.match(swPush, /renotify:\s*Boolean\(data\.renotify\)/);
  assert.match(swPush, /tag:\s*data\.tag \|\| data\.category/);
  assert.doesNotMatch(swPush, /requireInteraction:\s*true/);
  assert.doesNotMatch(swPush, /renotify:\s*true/);
  assert.match(sw, /requireInteraction:\s*Boolean\(data\.requireInteraction\)/);
  assert.match(sw, /renotify:\s*Boolean\(data\.renotify\)/);
  assert.match(sw, /tag:\s*data\.tag \|\| data\.category/);
  assert.doesNotMatch(sw, /requireInteraction:\s*true/);
  assert.doesNotMatch(sw, /renotify:\s*true/);
  assert.match(protectedRoute, /resolveSafeRedirectPath/);
  assert.match(protectedRoute, /\/login\?redirect=/);
  assert.match(login, /resolveSafeRedirectPath/);
});

test('Test 14 (Notification UI & Admin Panel): custom dialogs/selects, Light & Dark contrast, pagination & mobile actions', () => {
  const notificationsPage = readSrc('src/pages/Notifications.jsx');
  const prefsPanel = readSrc('src/components/settings/NotificationPreferencesPanel.jsx');
  const notificationCenterTab = readSrc('src/pages/admin/communications/NotificationCenterTab.jsx');
  const commsHub = readSrc('src/pages/admin/communications/CommunicationsHub.jsx');
  const adminLayout = readSrc('src/pages/admin/AdminLayout.jsx');
  const discussionPanel = readSrc('src/components/mentor/CohortDiscussionPanel.jsx');
  const mentorDashboard = readSrc('src/pages/MentorDashboard.jsx');
  const studentCohortsPage = readSrc('src/pages/StudentCohortsPage.jsx');
  const settingsPage = readSrc('src/pages/Settings.jsx');
  const topBar = readSrc('src/components/DashboardTopBar.jsx');
  const sidebar = readSrc('src/components/Sidebar.jsx');
  const supportPanel = readSrc('src/components/support/SupportChatPanel.jsx');
  const pushBanner = readSrc('src/components/PushNotificationBanner.jsx');
  const announcementBanner = readSrc('src/components/AnnouncementBanner.jsx');

  // Zero browser-native alert / confirm / prompt calls and zero native <select> elements in upgraded views
  for (const [name, src] of [
    ['Notifications.jsx', notificationsPage],
    ['NotificationPreferencesPanel.jsx', prefsPanel],
    ['NotificationCenterTab.jsx', notificationCenterTab],
  ]) {
    assert.doesNotMatch(src, /\bwindow\.(alert|confirm|prompt)\b/, `${name} must not use native browser dialogs`);
    assert.doesNotMatch(src, /<select\b/, `${name} must use CustomSelect instead of native <select>`);
    assert.match(src, /CustomSelect/, `${name} must import/render CustomSelect`);
    assert.match(src, /dialog\.confirm/, `${name} must use custom JAHZJOURNALS dialog`);
  }

  // Mobile visibility: Notifications.jsx no longer hides Delete on hover-only opacity-0
  assert.doesNotMatch(notificationsPage, /opacity-0 group-hover:opacity-100/);
  assert.match(notificationsPage, /totalPages/);
  assert.match(notificationsPage, /handleArchive/);
  assert.match(notificationsPage, /handleMarkAsUnread/);
  assert.match(notificationsPage, /dark:/);

  // Preference panel enforces explicit opt-in marketing & quiet hours & permission-denied explanation
  assert.match(prefsPanel, /marketingUpdatesEnabled/);
  assert.match(prefsPanel, /quietHoursStart/);
  assert.match(prefsPanel, /pushPermission === 'denied'/);
  assert.match(prefsPanel, /removePushDevice/);

  // Deep link ?tab=notifications support in Settings
  assert.match(settingsPage, /searchParams\.get\('section'\) \|\| searchParams\.get\('tab'\)/);
  assert.match(settingsPage, /NotificationPreferencesPanel/);

  // Unread sync & role scoping & persistent dismissals
  assert.match(topBar, /\/notifications\/unread-count/);
  assert.match(topBar, /jahzjournal:notifications-updated/);
  assert.match(sidebar, /\/notifications\/unread-count/);
  assert.match(supportPanel, /await getPushPermissionState\(\)/);
  assert.match(pushBanner, /pushPromptDismissedAt/);
  assert.match(announcementBanner, /\/announcements\/\$\{id\}\/dismiss/);
  assert.match(commsHub, /roles\.includes\(role\)/);
  assert.match(notificationCenterTab, /isSuperAdmin/);

  // Test 12 (Academy Cohort UI): cohort preference categories, grouped submission review links, Light/Dark & mobile classes
  for (const catKey of [
    'cohort_announcements',
    'cohort_assignments',
    'cohort_feedback',
    'cohort_messages',
    'cohort_discussions',
    'cohort_mentor_activity',
  ]) {
    assert.match(prefsPanel, new RegExp(catKey), `NotificationPreferencesPanel must expose ${catKey}`);
    assert.match(notificationsPage, new RegExp(catKey), `Notifications.jsx must filter ${catKey}`);
  }
  assert.match(prefsPanel, /Academy & Cohort Notification Controls/);
  assert.match(prefsPanel, /grid-cols-1 md:grid-cols-\[1fr_90px_90px_90px\]/);
  assert.match(prefsPanel, /dark:/);
  assert.match(notificationsPage, /metadata\?\.submissions/);
  assert.match(notificationsPage, /Review \{sub\.firstName/);
  assert.match(notificationsPage, /flex-col sm:flex-row/);

  // Super Admin push banner & isolated staff-only admin_operations preference controls
  assert.match(adminLayout, /PushNotificationBanner/);
  assert.match(adminLayout, /syncPushSubscription/);
  assert.match(prefsPanel, /admin_operations/);
  assert.match(prefsPanel, /Super Admin & Staff Operations/);
  assert.match(prefsPanel, /isStaff/);
  assert.match(notificationsPage, /admin_operations/);

  // Trading-day reminder schedule & opt-in Sunday weekly-planning UI contracts
  assert.match(prefsPanel, /dailyReminderEnabled/);
  assert.match(prefsPanel, /dailyReminderDays/);
  assert.match(prefsPanel, /sundayPlanningReminderEnabled/);
  assert.match(prefsPanel, /sundayPlanningReminderTime/);
  assert.match(prefsPanel, /Mon–Fri Default/);
  assert.match(prefsPanel, /Plan your trading week/);

  // Academy Cohort Discussion (v1) UI contracts: custom dialog/select, safe text rendering, mobile + light/dark, and naming rules
  assert.doesNotMatch(discussionPanel, /\bwindow\.(alert|confirm|prompt)\b/);
  assert.doesNotMatch(discussionPanel, /<select\b/);
  assert.doesNotMatch(discussionPanel, /dangerouslySetInnerHTML/);
  assert.doesNotMatch(discussionPanel, /\b(Trading Room|Community Calls)\b/i);
  assert.match(discussionPanel, /dialog\.confirm/);
  assert.match(discussionPanel, /CustomSelect/);
  assert.match(discussionPanel, /dark:/);
  assert.match(discussionPanel, /flex-col sm:flex-row/);
  assert.match(discussionPanel, /Discussion/);
  assert.match(mentorDashboard, /CohortDiscussionPanel/);
  assert.match(studentCohortsPage, /CohortDiscussionPanel/);
});
