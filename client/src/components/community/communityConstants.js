import {
  MessageSquare,
  BookOpen,
  ShieldCheck,
  Brain,
  Award,
  HelpCircle,
  TrendingUp,
  Compass,
  Users,
  Lightbulb,
} from 'lucide-react';

export const CHANNEL_ICONS = {
  MessageSquare,
  BookOpen,
  ShieldCheck,
  Brain,
  Award,
  HelpCircle,
  TrendingUp,
  Compass,
  Users,
  Lightbulb,
};

export const getChannelIcon = (iconName) => CHANNEL_ICONS[iconName] || MessageSquare;

export const REACTION_META = {
  HELPFUL: { key: 'HELPFUL', label: 'Helpful', symbol: '🙌' },
  INSIGHTFUL: { key: 'INSIGHTFUL', label: 'Insightful', symbol: '💡' },
  DISCIPLINED: { key: 'DISCIPLINED', label: 'Disciplined', symbol: '🎯' },
  SUPPORT: { key: 'SUPPORT', label: 'Support', symbol: '💚' },
  LIKE: { key: 'LIKE', label: 'Like', symbol: '👍' },
};

export const REACTION_LIST = Object.values(REACTION_META);

export const DISCUSSION_TYPES = [
  {
    value: 'QUESTION',
    label: 'Question',
    shortLabel: 'Question',
    description: 'Ask a clear, specific question about execution, process, or concepts.',
    tone: 'bg-sky-500/12 border-sky-500/30 text-sky-700 dark:text-sky-300',
  },
  {
    value: 'JOURNAL_REFLECTION',
    label: 'Journal Reflection',
    shortLabel: 'Reflection',
    description: 'Share what you did well, what to improve, and your rule lesson — no P&L or balances needed.',
    tone: 'bg-emerald-500/12 border-emerald-500/30 text-emerald-700 dark:text-emerald-300',
  },
  {
    value: 'MARKET_CONTEXT',
    label: 'Market Context',
    shortLabel: 'Market Context',
    description: 'Share a thesis with clear invalidation for discussion — never a signal or financial advice.',
    tone: 'bg-amber-500/12 border-amber-500/30 text-amber-700 dark:text-amber-300',
  },
  {
    value: 'RULE_DISCIPLINE_LESSON',
    label: 'Rule or Discipline Lesson',
    shortLabel: 'Discipline',
    description: 'Break down a risk rule, mistake, or habit lesson that keeps you consistent.',
    tone: 'bg-violet-500/12 border-violet-500/30 text-violet-700 dark:text-violet-300',
  },
  {
    value: 'PROP_FIRM_DISCUSSION',
    label: 'Prop Firm Discussion',
    shortLabel: 'Prop Firm',
    description: 'Discuss challenge pacing, drawdown rules, and funded account discipline.',
    tone: 'bg-rose-500/12 border-rose-500/30 text-rose-700 dark:text-rose-300',
  },
  {
    value: 'PLATFORM_HELP',
    label: 'Platform Help',
    shortLabel: 'Platform Help',
    description: 'Get help with JAHZJOURNALS workflows, calculators, and settings.',
    tone: 'bg-slate-500/12 border-slate-500/30 text-slate-700 dark:text-slate-300',
  },
];

export const DISCUSSION_TYPE_MAP = Object.fromEntries(DISCUSSION_TYPES.map((t) => [t.value, t]));
export const getDiscussionTypeMeta = (value) => DISCUSSION_TYPE_MAP[value] || DISCUSSION_TYPE_MAP.QUESTION;

export const DISCOVERY_TABS = [
  { id: 'recent', label: 'Recent' },
  { id: 'following', label: 'Following' },
  { id: 'unanswered', label: 'Unanswered' },
  { id: 'most_helpful', label: 'Most Helpful' },
  { id: 'saved', label: 'Saved' },
];

export const COMMUNITY_ROLLOUT_MODE_OPTIONS = [
  { value: 'OFF', label: 'OFF — Disabled for everyone' },
  { value: 'ADMIN_ONLY', label: 'ADMIN_ONLY — Super Admin only' },
  { value: 'ALLOWLIST_BETA', label: 'ALLOWLIST_BETA — Super Admin, Moderators & Beta Allowlist' },
  { value: 'ALL_VERIFIED_USERS', label: 'ALL_VERIFIED_USERS — All logged-in verified users' },
];

export const NEW_MEMBER_REVIEW_EXPLANATION =
  'Your first contributions are reviewed to protect the Community from scams, signals, and spam.';

export const REPORT_CATEGORY_OPTIONS = [
  { value: 'SPAM_SCAM', label: 'Spam or scam' },
  { value: 'SIGNALS_FINANCIAL_ADVICE', label: 'Signals or financial advice' },
  { value: 'HARASSMENT', label: 'Harassment or abuse' },
  { value: 'IMPERSONATION', label: 'Impersonation' },
  { value: 'INAPPROPRIATE_CONTENT', label: 'Inappropriate content' },
  { value: 'PRIVACY_CONCERN', label: 'Privacy concern (private info shared)' },
  { value: 'OTHER', label: 'Other guideline issue' },
];

export const COMMUNITY_GUIDELINES_RULES = [
  {
    title: 'No trading signals or copy-trading offers',
    detail: 'Do not post buy/sell calls, entry/exit signals, or solicitations to copy trades.',
  },
  {
    title: 'No guaranteed profits or financial advice',
    detail: 'Share educational concepts and process reflections — never promise outcomes or act as a financial adviser.',
  },
  {
    title: 'No scam links, paid groups, or impersonation',
    detail: 'External links, Telegram/Discord invites, promotional dumps, and impersonating staff or mentors are strictly prohibited.',
  },
  {
    title: 'Respect every member',
    detail: 'Harassment, hate speech, threats, shaming, or abusive language will result in mute or removal.',
  },
  {
    title: 'Protect privacy',
    detail: 'Never share private account details, passwords, credentials, or another member’s personal information.',
  },
  {
    title: 'No commercial promotion, affiliate links, or paid groups',
    detail: 'Affiliate links, paid signal groups, broker referrals, copy-trading offers, and hidden sales pitches are not permitted in standard Community channels.',
  },
  {
    title: 'Verified Mentor badge disclaimer',
    detail: 'A Verified Mentor badge only confirms an active approved mentor account — it does not imply guaranteed results, profitability, or financial advice. Mentors follow the same rules as every member.',
  },
  {
    title: 'Keep discussions constructive',
    detail: 'Avoid spam, repeated identical posts, and off-topic promotion.',
  },
];

export const COMMUNITY_DISCLAIMER =
  'Community discussion is for education and peer discussion, not financial advice or trade signals.';

export const formatRelativeTime = (isoDate) => {
  if (!isoDate) return '';
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return '';
  const diffSec = Math.floor((Date.now() - date.getTime()) / 1000);
  if (diffSec < 45) return 'just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays < 7) return `${diffDays}d ago`;
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: diffDays > 300 ? 'numeric' : undefined });
};

/**
 * Splits plain text into safe string and @mention tokens without ever parsing or injecting HTML.
 */
export const tokenizeCommunityText = (rawText) => {
  const text = typeof rawText === 'string' ? rawText : '';
  if (!text) return [];
  const regex = /(@[a-zA-Z0-9_]{3,20})(?=$|[\s.,!?;:)\]])/g;
  const tokens = [];
  let lastIndex = 0;
  let match;

  while ((match = regex.exec(text)) !== null) {
    const start = match.index;
    const prevChar = start > 0 ? text[start - 1] : '';
    const isValidStart = start === 0 || /[\s(]/.test(prevChar);
    if (!isValidStart) continue;

    if (start > lastIndex) {
      tokens.push({ type: 'text', value: text.slice(lastIndex, start) });
    }
    tokens.push({
      type: 'mention',
      value: match[1],
      username: match[1].slice(1),
    });
    lastIndex = start + match[1].length;
  }

  if (lastIndex < text.length) {
    tokens.push({ type: 'text', value: text.slice(lastIndex) });
  }

  return tokens;
};
