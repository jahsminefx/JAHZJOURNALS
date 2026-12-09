const { z } = require('zod');

const DISCUSSION_MODES = [
  'ANNOUNCEMENTS_ONLY',
  'MENTOR_LED_DISCUSSION',
  'OPEN_MODERATED_DISCUSSION',
];

const POST_KINDS = ['ANNOUNCEMENT', 'PROMPT', 'DISCUSSION', 'QUESTION'];

const REPORT_REASONS = [
  'SPAM',
  'SIGNAL_OR_FINANCIAL_ADVICE',
  'HARASSMENT',
  'OFF_TOPIC',
  'MISINFORMATION',
  'OTHER',
];

/**
 * Strips potentially dangerous HTML, scripts, and inline event handlers cleanly while preserving
 * clean readable text and paragraph line breaks.
 */
const sanitizeDiscussionText = (raw) => {
  if (raw === null || raw === undefined) return '';
  let text = String(raw);
  // Remove full script/style/iframe blocks first
  text = text.replace(/<\s*(script|style|iframe|object|embed)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, ' ');
  // Remove remaining HTML tags
  text = text.replace(/<[^>]*>/g, ' ');
  // Remove inline event handler patterns or dangerous URI prefixes if written bare
  text = text.replace(/\bon\w+\s*=\s*(['"])[\s\S]*?\1/gi, '');
  text = text.replace(/\r\n/g, '\n');
  // Collapse excessive horizontal whitespace on each line and limit consecutive newlines
  text = text
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return text;
};

/**
 * Rejects arbitrary external URLs, upload links, and dangerous schemes in v1 discussions.
 */
const containsDisallowedUrl = (raw) => {
  if (!raw) return false;
  const text = String(raw);
  return /(?:https?:\/\/|ftp:\/\/|\bwww\.|\bt\.me\/|\bdiscord\.gg\/|javascript\s*:|data\s*:)/i.test(text);
};

/**
 * Prevents broadcast mention abuse (@everyone/@all/@channel) and mention flooding (> 3).
 */
const analyzeMentions = (raw) => {
  const text = String(raw || '');
  const hasBroadcastMention = /(?:^|\s)@(?:everyone|all|channel|here)\b/i.test(text);
  const matches = text.match(/(?:^|\s)@[a-zA-Z0-9_.-]{2,32}/g) || [];
  return {
    hasBroadcastMention,
    count: matches.length,
    exceeded: hasBroadcastMention || matches.length > 3,
  };
};

const safeTextField = ({ label, min = 1, max = 3000 }) =>
  z
    .string({ required_error: `${label} is required.` })
    .transform((val) => sanitizeDiscussionText(val))
    .refine((val) => val.length >= min, {
      message: `${label} must be at least ${min} character${min === 1 ? '' : 's'} after sanitization.`,
    })
    .refine((val) => val.length <= max, {
      message: `${label} cannot exceed ${max} characters.`,
    })
    .refine((val) => !containsDisallowedUrl(val), {
      message: `${label} cannot contain external URLs or links in Cohort Discussion v1.`,
    })
    .refine((val) => !analyzeMentions(val).hasBroadcastMention, {
      message: 'Mass mentions such as @everyone, @all, @channel, or @here are not permitted.',
    })
    .refine((val) => !analyzeMentions(val).exceeded, {
      message: 'A post or reply cannot include more than 3 @mentions.',
    });

const optionalReasonField = (max = 500) =>
  z
    .string()
    .transform((val) => sanitizeDiscussionText(val))
    .refine((val) => val.length <= max, {
      message: `Reason cannot exceed ${max} characters.`,
    })
    .optional()
    .nullable();

const updateDiscussionSettingsSchema = z
  .object({
    discussionMode: z.enum(DISCUSSION_MODES).optional(),
    discussionRequireApproval: z.boolean().optional(),
    discussionEnabled: z.boolean().optional(),
  })
  .strict();

const createThreadSchema = z
  .object({
    postKind: z.enum(POST_KINDS).default('DISCUSSION'),
    title: safeTextField({ label: 'Discussion title', min: 3, max: 160 }),
    body: safeTextField({ label: 'Discussion body', min: 2, max: 5000 }),
    repliesEnabled: z.boolean().optional(),
    isPinned: z.boolean().optional(),
    status: z.enum(['DRAFT', 'PUBLISHED']).optional(),
  })
  .strict();

const updateThreadSchema = z
  .object({
    postKind: z.enum(POST_KINDS).optional(),
    title: safeTextField({ label: 'Discussion title', min: 3, max: 160 }).optional(),
    body: safeTextField({ label: 'Discussion body', min: 2, max: 5000 }).optional(),
    repliesEnabled: z.boolean().optional(),
    status: z.enum(['DRAFT', 'PUBLISHED', 'ARCHIVED']).optional(),
  })
  .strict();

const moderateThreadSchema = z
  .object({
    action: z.enum([
      'PIN',
      'UNPIN',
      'LOCK',
      'UNLOCK',
      'ENABLE_REPLIES',
      'DISABLE_REPLIES',
      'HIDE',
      'RESTORE',
      'ARCHIVE',
      'APPROVE',
      'REJECT',
      'DELETE',
    ]),
    reason: optionalReasonField(500),
  })
  .strict();

const createReplySchema = z
  .object({
    body: safeTextField({ label: 'Reply', min: 1, max: 2500 }),
    parentReplyId: z.string().uuid('Invalid parent reply ID').optional().nullable(),
  })
  .strict();

const updateReplySchema = z
  .object({
    body: safeTextField({ label: 'Reply', min: 1, max: 2500 }),
  })
  .strict();

const moderateReplySchema = z
  .object({
    action: z.enum(['HIDE', 'RESTORE', 'DELETE']),
    reason: optionalReasonField(500),
  })
  .strict();

const createReportSchema = z
  .object({
    targetType: z.enum(['THREAD', 'REPLY']),
    targetId: z.string().uuid('Invalid target content ID'),
    reason: z.enum(REPORT_REASONS),
    details: optionalReasonField(500),
  })
  .strict();

const resolveReportSchema = z
  .object({
    status: z.enum(['RESOLVED_HIDDEN', 'RESOLVED_DISMISSED', 'RESOLVED_MUTED']),
    resolutionNote: optionalReasonField(500),
    muteDurationHours: z.number().int().min(1).max(24 * 365).optional().nullable(),
  })
  .strict();

const createMuteSchema = z
  .object({
    studentId: z.string().uuid('Invalid student ID'),
    reason: safeTextField({ label: 'Mute reason', min: 3, max: 400 }),
    durationHours: z.number().int().min(1).max(24 * 365).optional().nullable(),
  })
  .strict();

module.exports = {
  DISCUSSION_MODES,
  POST_KINDS,
  REPORT_REASONS,
  sanitizeDiscussionText,
  containsDisallowedUrl,
  analyzeMentions,
  updateDiscussionSettingsSchema,
  createThreadSchema,
  updateThreadSchema,
  moderateThreadSchema,
  createReplySchema,
  updateReplySchema,
  moderateReplySchema,
  createReportSchema,
  resolveReportSchema,
  createMuteSchema,
};
