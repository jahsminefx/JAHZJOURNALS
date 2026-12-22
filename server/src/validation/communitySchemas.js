const crypto = require('crypto');
const { z } = require('zod');

const COMMUNITY_DISPLAY_PREFERENCES = ['USERNAME', 'REAL_NAME'];
const COMMUNITY_ROLES = ['MEMBER', 'MODERATOR'];
const COMMUNITY_ACCESS_STATUSES = ['ACTIVE', 'SUSPENDED', 'BANNED'];
const COMMUNITY_CONTENT_STATUSES = [
  'PENDING_REVIEW',
  'PUBLISHED',
  'REJECTED',
  'HIDDEN',
  'REMOVED',
  'DELETED',
];
const COMMUNITY_DISCUSSION_TYPES = [
  'QUESTION',
  'JOURNAL_REFLECTION',
  'MARKET_CONTEXT',
  'RULE_DISCIPLINE_LESSON',
  'PROP_FIRM_DISCUSSION',
  'PLATFORM_HELP',
];
const COMMUNITY_ROLLOUT_MODES = [
  'OFF',
  'ADMIN_ONLY',
  'ALLOWLIST_BETA',
  'ALL_VERIFIED_USERS',
];
const COMMUNITY_REACTION_EMOJIS = ['HELPFUL', 'INSIGHTFUL', 'DISCIPLINED', 'SUPPORT', 'LIKE'];
const COMMUNITY_REPORT_CATEGORIES = [
  'SPAM_SCAM',
  'SIGNALS_FINANCIAL_ADVICE',
  'HARASSMENT',
  'IMPERSONATION',
  'INAPPROPRIATE_CONTENT',
  'PRIVACY_CONCERN',
  'OTHER',
];
const COMMUNITY_REPORT_STATUSES = ['OPEN', 'DISMISSED', 'ACTIONED'];
const COMMUNITY_CHANNEL_ICONS = [
  'MessageSquare',
  'BookOpen',
  'ShieldCheck',
  'Brain',
  'Award',
  'HelpCircle',
  'TrendingUp',
  'Compass',
  'Users',
  'Lightbulb',
];

const GUIDELINES_VERSION = '1.0';
const USERNAME_CHANGE_COOLDOWN_DAYS = 30;
const POST_EDIT_WINDOW_MINUTES = 15;
const REPLY_EDIT_WINDOW_MINUTES = 15;
const MAX_MENTIONS_PER_CONTENT = 5;

/**
 * Reserved usernames that cannot be claimed to prevent impersonation or confusion.
 */
const RESERVED_USERNAMES = new Set([
  'jahz',
  'jahzjournal',
  'jahzjournals',
  'jahz_journal',
  'jahz_journals',
  'jahzai',
  'jahz_ai',
  'jahzadmin',
  'jahz_admin',
  'jahzsupport',
  'jahz_support',
  'jahzmod',
  'jahz_mod',
  'jahzstaff',
  'jahz_staff',
  'jahzteam',
  'jahz_team',
  'jahzofficial',
  'jahz_official',
  'admin',
  'administrator',
  'superadmin',
  'super_admin',
  'support',
  'help',
  'helpdesk',
  'moderator',
  'mod',
  'mods',
  'staff',
  'system',
  'security',
  'official',
  'founder',
  'owner',
  'team',
  'bot',
  'root',
  'api',
  'community',
  'settings',
  'profile',
  'login',
  'register',
  'signup',
  'logout',
  'billing',
  'payments',
  'paystack',
  'stripe',
  'notifications',
  'announcements',
  'everyone',
  'all',
  'here',
  'channel',
  'deleted',
  'deleted_member',
  'deleteduser',
  'anonymous',
  'guest',
  'unknown',
  'null',
  'undefined',
  'terms',
  'privacy',
  'legal',
  'compliance',
  'abuse',
  'trust',
  'safety',
  'reports',
  'verified',
  'mentor_official',
]);

/**
 * Substrings that are strongly impersonation-prone or abusive/profane.
 * Kept focused and lowercase; matched against normalized username.
 */
const BLOCKED_USERNAME_PATTERNS = [
  /^jahz/,
  /admin/,
  /superadmin/,
  /moderator/,
  /official/,
  /helpdesk/,
  /support_?team/,
  /staff_?member/,
  /security_?team/,
  /\bfuck\b|fuck/,
  /\bshit\b|sh1t/,
  /\bbitch\b|b1tch/,
  /nigger|n1gger|faggot|retard|cunt|whore|slut|rapist/,
  /scam_?free|free_?signals|guaranteed_?profit|copy_?trade/,
];

const ASCII_USERNAME_REGEX = /^[a-zA-Z0-9_]{3,20}$/;

/**
 * Reserved usernames that ONLY a verified SUPER_ADMIN account may claim.
 * Remains strictly blocked for every other user role.
 */
const SUPER_ADMIN_ALLOWED_USERNAMES = new Set([
  'jahzjournals',
]);

/**
 * Validates and normalizes a community username.
 * Enforces ASCII letters, digits, underscores only (rejecting spaces, dots, emojis, Unicode lookalikes).
 */
const validateUsername = (raw, { allowSuperAdminReserved = false } = {}) => {
  if (typeof raw !== 'string') {
    return { valid: false, error: 'Username must be a text string.' };
  }

  const trimmed = raw.trim();
  if (trimmed.length < 3) {
    return { valid: false, error: 'Username must be at least 3 characters.' };
  }
  if (trimmed.length > 20) {
    return { valid: false, error: 'Username cannot exceed 20 characters.' };
  }
  // Reject any non-ASCII characters (emojis, Unicode homoglyphs/lookalikes), spaces, dots, hyphens, symbols
  if (!ASCII_USERNAME_REGEX.test(trimmed)) {
    return {
      valid: false,
      error: 'Username may only contain letters (A-Z), numbers (0-9), and underscores (_).',
    };
  }

  const normalized = trimmed.toLowerCase();

  // Reject all-underscore names
  if (/^_+$/.test(normalized)) {
    return { valid: false, error: 'Username must contain at least one letter or number.' };
  }
  // Reject leading/trailing double underscores or pure digits
  if (/^\d+$/.test(normalized)) {
    return { valid: false, error: 'Username cannot contain only numbers.' };
  }

  const isSuperAdminException =
    allowSuperAdminReserved && SUPER_ADMIN_ALLOWED_USERNAMES.has(normalized);

  if (!isSuperAdminException) {
    if (RESERVED_USERNAMES.has(normalized)) {
      return { valid: false, error: 'This username is reserved and cannot be claimed.' };
    }

    for (const pattern of BLOCKED_USERNAME_PATTERNS) {
      if (pattern.test(normalized)) {
        return {
          valid: false,
          error: 'This username is not permitted. Please choose a different username.',
        };
      }
    }
  }

  return {
    valid: true,
    username: trimmed,
    usernameNormalized: normalized,
  };
};

/**
 * Strips all HTML tags, scripts, control characters, and inline event handlers.
 * Community v1 stores and renders plain text only (never raw HTML).
 */
const sanitizeCommunityText = (raw) => {
  if (raw === null || raw === undefined) return '';
  let text = String(raw);
  // Strip null bytes & invisible bidirectional / zero-width control chars
  text = text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '');
  // Remove full script/style/iframe/object/embed/svg/math blocks
  text = text.replace(/<\s*(script|style|iframe|object|embed|svg|math)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, ' ');
  // Remove remaining HTML tags
  text = text.replace(/<[^>]*>/g, ' ');
  // Neutralize dangerous URI schemes if passed bare
  text = text.replace(/(?:javascript|vbscript|data)\s*:/gi, '');
  text = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  text = text
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return text;
};

/**
 * Rejects disallowed external URLs, dangerous URI schemes, and invite links in Community v1.
 */
const containsDisallowedUrl = (raw) => {
  if (!raw) return false;
  const text = String(raw);
  return /(?:https?:\/\/|ftp:\/\/|\bwww\.|\bt\.me\/|\bdiscord\.gg\/|\bdiscord\.com\/invite\/|\bchat\.whatsapp\.com\/|javascript\s*:|vbscript\s*:|data\s*:)/i.test(
    text
  );
};

/**
 * Rejects direct buy/sell trade signals, guaranteed profit promises, copy-trading offers,
 * paid signal groups, affiliate/referral promotions, and sales pitches in standard channels.
 */
const SIGNAL_OR_PROMO_PATTERNS = [
  /\bbuy\s+now\b/i,
  /\bsell\s+now\b/i,
  /\bstrong\s+(?:buy|sell)\s+signal\b/i,
  /\b(?:free|paid|vip|premium)\s+signals?\b/i,
  /\bsignal\s+(?:group|channel|service|room)\b/i,
  /\bcopy[\s-]?trad(?:e|ing)\s+(?:offer|service|group|link|with\s+me|my\s+account|available)\b/i,
  /\bjoin\s+(?:my|our)\s+(?:telegram|discord|whatsapp|signal|vip)\b/i,
  /\bdm\s+(?:me\s+)?for\s+(?:signals?|entries?|copy|vip|paid|account\s+management)\b/i,
  /\bguaranteed?\s+(?:profits?|returns?|targets?|wins?|roi|payouts?)\b/i,
  /\b(?:100|99)%\s+(?:win\s*rate|accurate|guaranteed)\b/i,
  /\baffiliate\s+link\b/i,
  /\bbroker\s+referral\b/i,
  /\buse\s+(?:my|our)\s+(?:referral|promo|affiliate)\s+code\b/i,
  /\baccount\s+management\s+(?:service|offer|available)\b/i,
];

const containsSignalOrPromoLanguage = (text) => {
  if (!text || typeof text !== 'string') return false;
  return SIGNAL_OR_PROMO_PATTERNS.some((pattern) => pattern.test(text));
};

/**
 * Computes deterministic SHA-256 hash of normalized content for duplicate/spam detection.
 */
const computeContentHash = (raw) => {
  const normalized = sanitizeCommunityText(raw).toLowerCase().replace(/\s+/g, ' ').trim();
  return crypto.createHash('sha256').update(normalized).digest('hex');
};

/**
 * Parses exact normalized @username mentions from sanitized text.
 * Rejects broadcast mentions (@everyone, @all, @channel, @here) and caps mention count.
 */
const extractMentions = (raw) => {
  const text = String(raw || '');
  const hasBroadcast = /(?:^|[\s(])@(?:everyone|all|channel|here|admin|mods|staff)\b/i.test(text);
  const regex = /(?:^|[\s(])@([a-zA-Z0-9_]{3,20})(?=$|[\s.,!?;:)\]])/g;
  const found = [];
  const seen = new Set();
  let match;
  while ((match = regex.exec(text)) !== null) {
    const normalized = match[1].toLowerCase();
    if (!seen.has(normalized)) {
      seen.add(normalized);
      found.push(normalized);
    }
  }
  return {
    hasBroadcast,
    usernames: found.slice(0, MAX_MENTIONS_PER_CONTENT + 1),
    count: found.length,
    exceeded: found.length > MAX_MENTIONS_PER_CONTENT,
  };
};

// Reusable field builders
const usernameSchema = z
  .string({ required_error: 'Username is required.' })
  .superRefine((val, ctx) => {
    // Authorization for SUPER_ADMIN_ALLOWED_USERNAMES is strictly enforced against the DB
    // inside checkUsernameAvailability() and upsertCommunityProfile().
    const res = validateUsername(val, { allowSuperAdminReserved: true });
    if (!res.valid) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: res.error });
    }
  })
  .transform((val) => {
    const res = validateUsername(val, { allowSuperAdminReserved: true });
    return res.username;
  });

const safeCommunityText = ({
  label,
  min = 1,
  max = 3000,
  rejectUrls = true,
  checkMentions = false,
  rejectSignals = false,
}) =>
  z
    .string({ required_error: `${label} is required.` })
    .transform((val) => sanitizeCommunityText(val))
    .refine((val) => val.length >= min, {
      message: `${label} must be at least ${min} character${min === 1 ? '' : 's'}.`,
    })
    .refine((val) => val.length <= max, {
      message: `${label} cannot exceed ${max} characters.`,
    })
    .refine((val) => !rejectUrls || !containsDisallowedUrl(val), {
      message: `${label} cannot contain external links or unsafe URLs in Community.`,
    })
    .refine((val) => !rejectSignals || !containsSignalOrPromoLanguage(val), {
      message:
        `${label} cannot include trading signals ("buy now"/"sell now"), guaranteed targets, copy-trading offers, or promotional/referral pitches.`,
    })
    .refine((val) => !checkMentions || !extractMentions(val).hasBroadcast, {
      message: 'Mass mentions such as @everyone, @all, @channel, or @here are not permitted.',
    })
    .refine((val) => !checkMentions || !extractMentions(val).exceeded, {
      message: `A post or reply cannot mention more than ${MAX_MENTIONS_PER_CONTENT} members.`,
    });

const optionalSafeText = ({ label, max = 500, rejectUrls = true }) =>
  z
    .string()
    .transform((val) => sanitizeCommunityText(val))
    .refine((val) => val.length <= max, {
      message: `${label} cannot exceed ${max} characters.`,
    })
    .refine((val) => !rejectUrls || !containsDisallowedUrl(val), {
      message: `${label} cannot contain external links or unsafe URLs.`,
    })
    .optional()
    .nullable();

const uuidParamSchema = z.object({
  id: z.string().uuid('Invalid identifier.'),
});

const channelSlugParamSchema = z.object({
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9-]{2,64}$/, 'Invalid channel identifier.'),
});

const usernameParamSchema = z.object({
  username: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9_]{3,20}$/, 'Invalid username format.'),
});

const updateProfileSchema = z
  .object({
    username: usernameSchema.optional(),
    displayPreference: z.enum(COMMUNITY_DISPLAY_PREFERENCES).optional(),
    bio: optionalSafeText({ label: 'Bio', max: 240, rejectUrls: true }),
    acceptGuidelines: z.boolean().optional(),
  })
  .strict();

const acceptGuidelinesSchema = z
  .object({
    version: z.string().trim().max(20).optional(),
  })
  .strict();

const marketContextStructuredSchema = z
  .object({
    instrument: safeCommunityText({ label: 'Instrument', min: 2, max: 30, rejectUrls: true, rejectSignals: true }),
    timeframe: safeCommunityText({ label: 'Timeframe', min: 1, max: 24, rejectUrls: true, rejectSignals: true }),
    thesis: safeCommunityText({ label: 'Thesis or observation', min: 5, max: 600, rejectUrls: true, rejectSignals: true }),
    invalidation: safeCommunityText({ label: 'Invalidation', min: 3, max: 400, rejectUrls: true, rejectSignals: true }),
    reviewing: safeCommunityText({ label: 'What you are reviewing or learning', min: 3, max: 400, rejectUrls: true, rejectSignals: true }),
  })
  .strict();

const journalReflectionStructuredSchema = z
  .object({
    instrument: safeCommunityText({ label: 'Instrument and timeframe', min: 2, max: 50, rejectUrls: true, rejectSignals: true }),
    setupContext: optionalSafeText({ label: 'Setup or context', max: 320, rejectUrls: true }),
    whatDidWell: safeCommunityText({ label: 'What I did well', min: 3, max: 400, rejectUrls: true, rejectSignals: true }),
    whatToImprove: safeCommunityText({ label: 'What I would improve', min: 3, max: 400, rejectUrls: true, rejectSignals: true }),
    ruleFollowedOrBroken: safeCommunityText({ label: 'Rule followed or broken', min: 2, max: 280, rejectUrls: true, rejectSignals: true }),
    lessonForNextTime: safeCommunityText({ label: 'Lesson for next time', min: 3, max: 400, rejectUrls: true, rejectSignals: true }),
  })
  .strict();

const reflectionInputSchema = z
  .object({
    tradeId: z.string().uuid('Invalid trade ID.'),
    setupContext: optionalSafeText({ label: 'Setup or context', max: 280, rejectUrls: true }),
    whatDidWell: optionalSafeText({ label: 'What I did well', max: 360, rejectUrls: true }),
    whatToImprove: optionalSafeText({ label: 'What I would improve', max: 360, rejectUrls: true }),
    ruleFollowedOrBroken: optionalSafeText({ label: 'Rule followed or broken', max: 280, rejectUrls: true }),
    lessonForNextTime: optionalSafeText({ label: 'Lesson for next time', max: 360, rejectUrls: true }),
  })
  .strict();

const createPostSchema = z
  .object({
    discussionType: z.enum(COMMUNITY_DISCUSSION_TYPES).optional().default('QUESTION'),
    title: safeCommunityText({ label: 'Title', min: 3, max: 140, rejectUrls: true, checkMentions: false, rejectSignals: true }),
    body: safeCommunityText({ label: 'Message', min: 5, max: 4000, rejectUrls: true, checkMentions: true, rejectSignals: true }),
    structuredData: z.union([marketContextStructuredSchema, journalReflectionStructuredSchema]).optional().nullable(),
    reflectionInput: reflectionInputSchema.optional().nullable(),
  })
  .strict();

const updatePostSchema = z
  .object({
    title: safeCommunityText({ label: 'Title', min: 3, max: 140, rejectUrls: true, checkMentions: false, rejectSignals: true }).optional(),
    body: safeCommunityText({ label: 'Message', min: 5, max: 4000, rejectUrls: true, checkMentions: true, rejectSignals: true }).optional(),
    discussionType: z.enum(COMMUNITY_DISCUSSION_TYPES).optional(),
    structuredData: z.union([marketContextStructuredSchema, journalReflectionStructuredSchema]).optional().nullable(),
  })
  .strict()
  .refine(
    (data) =>
      data.title !== undefined ||
      data.body !== undefined ||
      data.discussionType !== undefined ||
      data.structuredData !== undefined,
    { message: 'Provide a field to update.' }
  );

const lockPostSchema = z
  .object({
    locked: z.boolean(),
  })
  .strict();

const toggleFollowSchema = z
  .object({
    following: z.boolean().optional(),
  })
  .strict();

const toggleSaveSchema = z
  .object({
    saved: z.boolean().optional(),
  })
  .strict();

const createReplySchema = z
  .object({
    body: safeCommunityText({ label: 'Reply', min: 2, max: 2500, rejectUrls: true, checkMentions: true, rejectSignals: true }),
    parentReplyId: z.string().uuid('Invalid parent reply ID.').optional().nullable(),
  })
  .strict();

const updateReplySchema = z
  .object({
    body: safeCommunityText({ label: 'Reply', min: 2, max: 2500, rejectUrls: true, checkMentions: true, rejectSignals: true }),
  })
  .strict();

const reactionSchema = z
  .object({
    emoji: z.enum(COMMUNITY_REACTION_EMOJIS),
    targetType: z.enum(['POST', 'REPLY']).optional().default('POST'),
    replyId: z.string().uuid('Invalid reply ID.').optional().nullable(),
  })
  .strict();

const createReportSchema = z
  .object({
    targetType: z.enum(['POST', 'REPLY']),
    targetId: z.string().uuid('Invalid content ID.'),
    category: z.enum(COMMUNITY_REPORT_CATEGORIES),
    details: optionalSafeText({ label: 'Report details', max: 500, rejectUrls: true }),
  })
  .strict();

const muteChannelSchema = z
  .object({
    muted: z.boolean(),
    durationHours: z.number().int().min(1).max(24 * 365).optional().nullable(),
  })
  .strict();

const blockUserSchema = z
  .object({
    username: z
      .string()
      .trim()
      .regex(/^[a-zA-Z0-9_]{3,20}$/, 'Invalid username format.'),
  })
  .strict();

const postsQuerySchema = z
  .object({
    cursor: z.string().max(120).optional(),
    limit: z.coerce.number().int().min(1).max(50).optional().default(20),
    sort: z.enum(['latest', 'recent', 'active', 'unanswered', 'most_helpful']).optional().default('recent'),
    type: z.enum([...COMMUNITY_DISCUSSION_TYPES, 'ALL']).optional().default('ALL'),
  })
  .strict();

const feedQuerySchema = z
  .object({
    tab: z.enum(['recent', 'following', 'unanswered', 'most_helpful', 'saved']).optional().default('recent'),
    channel: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9-]{2,64}$/)
      .optional(),
    type: z.enum([...COMMUNITY_DISCUSSION_TYPES, 'ALL']).optional().default('ALL'),
    cursor: z.string().max(120).optional(),
    limit: z.coerce.number().int().min(1).max(50).optional().default(20),
  })
  .strict();

const repliesQuerySchema = z
  .object({
    cursor: z.string().max(120).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional().default(30),
  })
  .strict();

const searchQuerySchema = z
  .object({
    q: z
      .string()
      .transform((val) => sanitizeCommunityText(val))
      .refine((val) => val.length >= 2 && val.length <= 100, {
        message: 'Search query must be between 2 and 100 characters.',
      }),
    channel: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9-]{2,64}$/)
      .optional(),
    cursor: z.string().max(120).optional(),
    limit: z.coerce.number().int().min(1).max(30).optional().default(15),
  })
  .strict();

const mentionSuggestQuerySchema = z
  .object({
    q: z
      .string()
      .trim()
      .max(20)
      .regex(/^[a-zA-Z0-9_]*$/, 'Invalid mention prefix.')
      .optional()
      .default(''),
  })
  .strict();

const communityNotificationPrefsSchema = z
  .object({
    replies: z.boolean().optional(),
    mentions: z.boolean().optional(),
    moderation: z.boolean().optional(),
    pushEnabled: z.boolean().optional(),
    emailDigest: z.enum(['OFF', 'DAILY', 'WEEKLY']).optional(),
  })
  .strict();

// Admin / Moderator schemas
const moderationActionSchema = z
  .object({
    action: z.enum(['HIDE', 'REMOVE', 'RESTORE', 'LOCK', 'UNLOCK', 'PIN', 'UNPIN']),
    reason: optionalSafeText({ label: 'Reason', max: 300, rejectUrls: false }),
    internalNote: optionalSafeText({ label: 'Internal note', max: 1000, rejectUrls: false }),
  })
  .strict();

const resolveReportSchema = z
  .object({
    decision: z.enum(['DISMISS', 'HIDE_CONTENT', 'REMOVE_CONTENT', 'MUTE_MEMBER', 'SUSPEND_MEMBER', 'BAN_MEMBER']),
    reason: optionalSafeText({ label: 'Reason', max: 300, rejectUrls: false }),
    internalNote: optionalSafeText({ label: 'Internal note', max: 1000, rejectUrls: false }),
    muteDurationHours: z.coerce.number().int().min(1).max(24 * 365).optional().nullable(),
    suspendDays: z.coerce.number().int().min(1).max(365).optional().nullable(),
    notifyReporter: z.boolean().optional().default(true),
  })
  .strict();

const memberModerationSchema = z
  .object({
    action: z.enum(['MUTE', 'UNMUTE', 'SUSPEND', 'BAN', 'RESTORE']),
    reason: safeCommunityText({ label: 'Reason', min: 3, max: 300, rejectUrls: false }),
    internalNote: optionalSafeText({ label: 'Internal note', max: 1000, rejectUrls: false }),
    durationHours: z.coerce.number().int().min(1).max(24 * 365).optional().nullable(),
    suspendDays: z.coerce.number().int().min(1).max(365).optional().nullable(),
  })
  .strict();

const moderatorAssignmentSchema = z
  .object({
    userId: z.string().uuid('Invalid user ID.'),
    communityRole: z.enum(COMMUNITY_ROLES),
    reason: optionalSafeText({ label: 'Reason', max: 300, rejectUrls: false }),
  })
  .strict();

const createChannelSchema = z
  .object({
    slug: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9-]{2,64}$/, 'Slug may only contain lowercase letters, numbers, and hyphens.'),
    name: safeCommunityText({ label: 'Channel name', min: 2, max: 60, rejectUrls: true }),
    description: safeCommunityText({ label: 'Description', min: 5, max: 240, rejectUrls: true }),
    icon: z.enum(COMMUNITY_CHANNEL_ICONS).optional().default('MessageSquare'),
    sortOrder: z.coerce.number().int().min(0).max(999).optional().default(10),
    isActive: z.boolean().optional().default(true),
    isLocked: z.boolean().optional().default(false),
  })
  .strict();

const updateChannelSchema = z
  .object({
    name: safeCommunityText({ label: 'Channel name', min: 2, max: 60, rejectUrls: true }).optional(),
    description: safeCommunityText({ label: 'Description', min: 5, max: 240, rejectUrls: true }).optional(),
    icon: z.enum(COMMUNITY_CHANNEL_ICONS).optional(),
    sortOrder: z.coerce.number().int().min(0).max(999).optional(),
    isActive: z.boolean().optional(),
    isLocked: z.boolean().optional(),
  })
  .strict();

const updateCommunitySettingsSchema = z
  .object({
    enabled: z.boolean().optional(),
    rolloutMode: z.enum(COMMUNITY_ROLLOUT_MODES).optional(),
    moderationVisibility: z.enum(['MOD_AND_ADMIN', 'SUPER_ADMIN_ONLY']).optional(),
    newAccountCooldownHours: z.coerce.number().int().min(0).max(720).optional(),
    newMemberReviewThreshold: z.coerce.number().int().min(0).max(5).optional(),
    editWindowMinutes: z.coerce.number().int().min(5).max(120).optional(),
    maxPostsPerHour: z.coerce.number().int().min(1).max(60).optional(),
    maxRepliesPerHour: z.coerce.number().int().min(1).max(200).optional(),
  })
  .strict();

const reviewQueueDecisionSchema = z
  .object({
    action: z.enum(['APPROVE', 'REJECT', 'HIDE']),
    reason: optionalSafeText({ label: 'Reason', max: 300, rejectUrls: false }),
    internalNote: optionalSafeText({ label: 'Internal note', max: 1000, rejectUrls: false }),
  })
  .strict();

const reorderChannelsSchema = z
  .object({
    order: z
      .array(
        z.object({
          id: z.string().uuid('Invalid channel ID.'),
          sortOrder: z.coerce.number().int().min(0).max(999),
        }).strict()
      )
      .min(1)
      .max(50),
  })
  .strict();

const betaAllowlistAddSchema = z
  .object({
    userId: z.string().uuid('Invalid user ID.').optional(),
    email: z.string().trim().email('Enter a valid email address.').max(200).optional(),
    reason: optionalSafeText({ label: 'Reason', max: 200, rejectUrls: false }),
  })
  .strict()
  .refine((d) => Boolean(d.userId || d.email), {
    message: 'Provide either a user ID or email address.',
  });

const adminReportsQuerySchema = z
  .object({
    status: z.enum(['OPEN', 'DISMISSED', 'ACTIONED', 'ALL']).optional().default('OPEN'),
    category: z.enum([...COMMUNITY_REPORT_CATEGORIES, 'ALL']).optional().default('ALL'),
    cursor: z.string().max(120).optional(),
    limit: z.coerce.number().int().min(1).max(50).optional().default(20),
  })
  .strict();

const adminAuditQuerySchema = z
  .object({
    actionType: z.string().trim().max(60).optional(),
    cursor: z.string().max(120).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional().default(30),
  })
  .strict();

const adminMembersQuerySchema = z
  .object({
    q: z.string().trim().max(80).optional(),
    role: z.enum(['ALL', 'MEMBER', 'MODERATOR']).optional().default('ALL'),
    status: z.enum(['ALL', 'ACTIVE', 'SUSPENDED', 'BANNED', 'MUTED']).optional().default('ALL'),
    limit: z.coerce.number().int().min(1).max(100).optional().default(25),
  })
  .strict();

module.exports = {
  COMMUNITY_DISPLAY_PREFERENCES,
  COMMUNITY_ROLES,
  COMMUNITY_ACCESS_STATUSES,
  COMMUNITY_CONTENT_STATUSES,
  COMMUNITY_DISCUSSION_TYPES,
  COMMUNITY_ROLLOUT_MODES,
  COMMUNITY_REACTION_EMOJIS,
  COMMUNITY_REPORT_CATEGORIES,
  COMMUNITY_REPORT_STATUSES,
  COMMUNITY_CHANNEL_ICONS,
  GUIDELINES_VERSION,
  USERNAME_CHANGE_COOLDOWN_DAYS,
  POST_EDIT_WINDOW_MINUTES,
  REPLY_EDIT_WINDOW_MINUTES,
  MAX_MENTIONS_PER_CONTENT,
  RESERVED_USERNAMES,
  SUPER_ADMIN_ALLOWED_USERNAMES,
  validateUsername,
  sanitizeCommunityText,
  containsDisallowedUrl,
  containsSignalOrPromoLanguage,
  computeContentHash,
  extractMentions,
  uuidParamSchema,
  channelSlugParamSchema,
  usernameParamSchema,
  updateProfileSchema,
  acceptGuidelinesSchema,
  marketContextStructuredSchema,
  journalReflectionStructuredSchema,
  reflectionInputSchema,
  createPostSchema,
  updatePostSchema,
  lockPostSchema,
  toggleFollowSchema,
  toggleSaveSchema,
  createReplySchema,
  updateReplySchema,
  reactionSchema,
  createReportSchema,
  muteChannelSchema,
  blockUserSchema,
  postsQuerySchema,
  feedQuerySchema,
  repliesQuerySchema,
  searchQuerySchema,
  mentionSuggestQuerySchema,
  communityNotificationPrefsSchema,
  moderationActionSchema,
  resolveReportSchema,
  memberModerationSchema,
  moderatorAssignmentSchema,
  createChannelSchema,
  updateChannelSchema,
  reorderChannelsSchema,
  reviewQueueDecisionSchema,
  betaAllowlistAddSchema,
  updateCommunitySettingsSchema,
  adminReportsQuerySchema,
  adminAuditQuerySchema,
  adminMembersQuerySchema,
};
