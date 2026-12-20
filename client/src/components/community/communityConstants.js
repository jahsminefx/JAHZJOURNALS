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
  LIKE: { key: 'LIKE', label: 'Like', symbol: '👍' },
  HELPFUL: { key: 'HELPFUL', label: 'Helpful', symbol: '🙌' },
  INSIGHTFUL: { key: 'INSIGHTFUL', label: 'Insightful', symbol: '💡' },
  DISCIPLINED: { key: 'DISCIPLINED', label: 'Disciplined', symbol: '🎯' },
  SUPPORT: { key: 'SUPPORT', label: 'Support', symbol: '💚' },
};

export const REACTION_LIST = Object.values(REACTION_META);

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
