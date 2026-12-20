import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sanitizeArticleHtml } from '../src/utils/sanitizeHtml.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const clientRoot = path.resolve(__dirname, '..');

test('Security UI Guards - sanitizeArticleHtml strips dangerous scripts, event handlers, and javascript URIs', () => {
  const dirty =
    '<p>Safe intro</p><img src="https://jahzjournal.com/x.png" onerror="alert(1)"><script>fetch("https://evil.test")</script><a href="javascript:alert(2)">Click</a>';
  const cleaned = sanitizeArticleHtml(dirty);

  assert.equal(cleaned.includes('<script'), false);
  assert.equal(/onerror\s*=/i.test(cleaned), false);
  assert.equal(/javascript:/i.test(cleaned), false);
  assert.equal(cleaned.includes('Safe intro'), true);
});

test('Security UI Guards - BlogEditorPage visual editor hydration sanitizes HTML before writing innerHTML', () => {
  const src = fs.readFileSync(path.join(clientRoot, 'src/pages/admin/BlogEditorPage.jsx'), 'utf8');
  assert.match(src, /sanitizeArticleHtml\(content \|\| ''\)/);
  assert.equal(
    /visualEditorRef\.current\.innerHTML\s*=\s*content\s*;/.test(src),
    false,
    'BlogEditorPage must not assign raw unsanitized content directly to visualEditorRef.current.innerHTML'
  );
});

test('Security UI Guards - ImpersonationBanner clears cached settings on revert', () => {
  const src = fs.readFileSync(path.join(clientRoot, 'src/components/ImpersonationBanner.jsx'), 'utf8');
  assert.match(src, /import\s+\{\s*clearCachedSettings\s*\}\s+from\s+['"]\.\.\/utils\/settings['"]/);
  assert.match(src, /clearCachedSettings\(\)/);
});

test('Security UI Guards - ADMIN UI hides SUPER_ADMIN-only controls', () => {
  const gatedFiles = [
    'src/pages/admin/communications/SettingsTab.jsx',
    'src/pages/admin/communications/AnnouncementsTab.jsx',
    'src/pages/admin/communications/EmailCampaignsTab.jsx',
    'src/pages/admin/AdminDashboard.jsx',
    'src/pages/admin/BlogManagement.jsx',
    'src/pages/admin/AiConsole.jsx',
    'src/pages/admin/PromotionManagement.jsx',
    'src/components/admin/PromotionModal.jsx',
  ];

  for (const relPath of gatedFiles) {
    const src = fs.readFileSync(path.join(clientRoot, relPath), 'utf8');
    assert.match(src, /isSuperAdmin/, `${relPath} must check isSuperAdmin role before rendering SA-only actions`);
  }
});
