import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  tokenizeCommunityText,
  REPORT_CATEGORY_OPTIONS,
  REACTION_LIST,
  COMMUNITY_GUIDELINES_RULES,
} from '../src/components/community/communityConstants.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const clientRoot = path.resolve(__dirname, '..');

const collectFiles = (dir) => {
  if (!fs.existsSync(dir)) return [];
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) results.push(...collectFiles(full));
    else if (/\.(jsx?|mjs)$/.test(entry.name)) results.push(full);
  }
  return results;
};

test('Community text tokenizer extracts @mentions safely without parsing HTML', () => {
  const input = 'Hey @Alpha_FX check <script>alert(1)</script> and email test@example.com or @bob_2.';
  const tokens = tokenizeCommunityText(input);
  const mentions = tokens.filter((t) => t.type === 'mention').map((t) => t.username);
  assert.deepEqual(mentions, ['Alpha_FX', 'bob_2']);
  assert.ok(tokens.some((t) => t.type === 'text' && t.value.includes('<script>alert(1)</script>')));
  assert.ok(!mentions.includes('example'));
});

test('Community UI files contain zero unsafe HTML sinks or native browser dialogs', () => {
  const communityFiles = [
    ...collectFiles(path.join(clientRoot, 'src/components/community')),
    ...collectFiles(path.join(clientRoot, 'src/pages/community')),
    path.join(clientRoot, 'src/components/settings/CommunityIdentitySettingsCard.jsx'),
  ];
  assert.ok(communityFiles.length >= 8, 'Expected at least 8 Community UI files');

  const forbidden = [
    { name: 'dangerouslySetInnerHTML', pattern: /dangerouslySetInnerHTML/ },
    { name: 'innerHTML', pattern: /\.innerHTML\b/ },
    { name: 'window.alert', pattern: /(?<!\.)\balert\s*\(|\bwindow\.alert\s*\(/ },
    { name: 'window.confirm', pattern: /(?<!\.)\bconfirm\s*\(|\bwindow\.confirm\s*\(/ },
    { name: 'window.prompt', pattern: /(?<!\.)\bprompt\s*\(|\bwindow\.prompt\s*\(/ },
  ];

  for (const file of communityFiles) {
    const src = fs.readFileSync(file, 'utf8');
    const rel = path.relative(clientRoot, file);
    for (const rule of forbidden) {
      assert.equal(rule.pattern.test(src), false, `Forbidden ${rule.name} found in ${rel}`);
    }
  }
});

test('Community routes are wired cleanly in App.jsx', () => {
  const appSrc = fs.readFileSync(path.join(clientRoot, 'src/App.jsx'), 'utf8');
  assert.ok(appSrc.includes('path="/community"'));
  assert.ok(appSrc.includes('path="/community/:channelSlug"'));
  assert.ok(appSrc.includes('path="/community/moderation"'));
  assert.ok(appSrc.includes('path="/u/:username"'));
  assert.ok(appSrc.includes('path="community"'));
});

test('Community constants cover all required report categories, reactions, and safety rules', () => {
  assert.equal(REPORT_CATEGORY_OPTIONS.length, 7);
  assert.ok(REACTION_LIST.length >= 4);
  assert.ok(COMMUNITY_GUIDELINES_RULES.length >= 6);
});
