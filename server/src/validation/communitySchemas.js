const crypto = require('crypto');
const { z } = require('zod');

const COMMUNITY_DISPLAY_PREFERENCES = ['USERNAME', 'REAL_NAME'];
const COMMUNITY_ROLES = ['MEMBER', 'MODERATOR'];
const COMMUNITY_ACCESS_STATUSES = ['ACTIVE', 'SUSPENDED', 'BANNED'];
const COMMUNITY_CONTENT_STATUSES = ['PUBLISHED', 'HIDDEN', 'REMOVED', 'DELETED'];
const COMMUNITY_REACTION_EMOJIS = ['LIKE', 'HELPFUL', 'INSIGHTFUL', 'DISCIPLINED', 'SUPPORT'];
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

const safeCommunityText = ({ label, min = 1, max = 3000, rejectUrls = true, checkMentions = false }) =>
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

const createPostSchema = z
  .object({
    title: safeCommunityText({ label: 'Title', min: 3, max: 140, rejectUrls: true, checkMentions: false }),
    body: safeCommunityText({ label: 'Message', min: 5, max: 4000, rejectUrls: true, checkMentions: true }),
  })
  .strict();

const updatePostSchema = z
  .object({
    title: safeCommunityText({ label: 'Title', min: 3, max: 140, rejectUrls: true, checkMentions: false }).optional(),
    body: safeCommunityText({ label: 'Message', min: 5, max: 4000, rejectUrls: true, checkMentions: true }).optional(),
  })
  .strict()
  .refine((data) => data.title !== undefined || data.body !== undefined, {
    message: 'Provide a title or message to update.',
  });

const createReplySchema = z
  .object({
    body: safeCommunityText({ label: 'Reply', min: 2, max: 2500, rejectUrls: true, checkMentions: true }),
    parentReplyId: z.string().uuid('Invalid parent reply ID.').optional().nullable(),
  })
  .strict();

const updateReplySchema = z
  .object({
    body: safeCommunityText({ label: 'Reply', min: 2, max: 2500, rejectUrls: true, checkMentions: true }),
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
    sort: z.enum(['latest', 'active']).optional().default('latest'),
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
    moderationVisibility: z.enum(['MOD_AND_ADMIN', 'SUPER_ADMIN_ONLY']).optional(),
    newAccountCooldownHours: z.coerce.number().int().min(0).max(720).optional(),
    editWindowMinutes: z.coerce.number().int().min(5).max(120).optional(),
    maxPostsPerHour: z.coerce.number().int().min(1).max(60).optional(),
    maxRepliesPerHour: z.coerce.number().int().min(1).max(200).optional(),
  })
  .strict();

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
  computeContentHash,
  extractMentions,
  uuidParamSchema,
  channelSlugParamSchema,
  usernameParamSchema,
  updateProfileSchema,
  acceptGuidelinesSchema,
  createPostSchema,
  updatePostSchema,
  createReplySchema,
  updateReplySchema,
  reactionSchema,
  createReportSchema,
  muteChannelSchema,
  blockUserSchema,
  postsQuerySchema,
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
  updateCommunitySettingsSchema,
  adminReportsQuerySchema,
  adminAuditQuerySchema,
  adminMembersQuerySchema,
};
