const prisma = require('../../config/prisma');
const { dispatchToUser } = require('../notificationOrchestratorService');
const { NOTIFICATION_CATEGORIES } = require('../notificationPreferenceService');
const { getMutualBlockSets } = require('./communityAccessService');

const isChannelMutedForUser = async (userId, channelId, db = prisma) => {
  if (!userId || !channelId) return false;
  const mute = await db.communityChannelMute.findUnique({
    where: { userId_channelId: { userId, channelId } },
    select: { mutedUntil: true },
  });
  if (!mute) return false;
  if (!mute.mutedUntil) return true;
  return new Date(mute.mutedUntil).getTime() > Date.now();
};

const isCommunitySubPrefEnabled = async (userId, subKey, db = prisma) => {
  const pref = await db.notificationPreference.findUnique({
    where: { userId },
    select: { categoryPreferences: true },
  });
  const map = pref?.categoryPreferences && typeof pref.categoryPreferences === 'object' ? pref.categoryPreferences : {};
  const entry = map[NOTIFICATION_CATEGORIES.COMMUNITY];
  if (entry && entry.subPrefs && typeof entry.subPrefs[subKey] === 'boolean') {
    return entry.subPrefs[subKey];
  }
  return true;
};

const canNotifyRecipient = async ({ recipientId, senderId, channelId, subKey, db = prisma }) => {
  if (!recipientId || recipientId === senderId) return false;

  const recipient = await db.user.findUnique({
    where: { id: recipientId },
    select: { id: true, isDisabled: true, emailVerified: true },
  });
  if (!recipient || recipient.isDisabled) return false;

  if (senderId) {
    const blocks = await getMutualBlockSets(recipientId, db);
    if (blocks.allExcluded.has(senderId)) return false;
  }

  if (channelId && (await isChannelMutedForUser(recipientId, channelId, db))) {
    return false;
  }

  if (subKey && !(await isCommunitySubPrefEnabled(recipientId, subKey, db))) {
    return false;
  }

  return true;
};

/**
 * Notifies post author when someone replies to their post.
 */
const notifyPostReply = async ({
  post,
  reply,
  actorId,
  actorDisplayName,
  channelSlug,
}) => {
  try {
    if (!post?.authorId || post.authorId === actorId) return null;
    const allowed = await canNotifyRecipient({
      recipientId: post.authorId,
      senderId: actorId,
      channelId: post.channelId,
      subKey: 'replies',
    });
    if (!allowed) return null;

    const preview = String(reply.body || '').slice(0, 110);
    return dispatchToUser({
      userId: post.authorId,
      type: 'COMMUNITY_REPLY',
      preferenceCategory: NOTIFICATION_CATEGORIES.COMMUNITY,
      category: 'INFO',
      title: `New reply from ${actorDisplayName}`,
      message: `${actorDisplayName} replied to "${String(post.title || '').slice(0, 70)}": ${preview}`,
      pushTitle: `Community reply`,
      pushPreview: `${actorDisplayName} replied to your discussion.`,
      actionUrl: `/community/${channelSlug}?post=${post.id}`,
      actorId,
      eventType: 'COMMUNITY_POST_REPLY',
      targetRecordId: reply.id,
      channels: ['IN_APP', 'PUSH'],
      idempotencyKey: `community_reply_${reply.id}_${post.authorId}`,
      cooldownMinutes: 0,
      maxDailyForType: 40,
      metadata: {
        channelSlug,
        postId: post.id,
        replyId: reply.id,
      },
    });
  } catch (err) {
    console.warn('[Community Notification] reply notify error:', err?.message);
    return null;
  }
};

/**
 * Notifies users directly mentioned with @username in a post or reply.
 * Excludes any user already notified as post author or blocked with sender.
 */
const notifyMentions = async ({
  mentionedUserIds = [],
  excludeUserIds = [],
  actorId,
  actorDisplayName,
  channelId,
  channelSlug,
  postId,
  replyId = null,
  postTitle = '',
  snippet = '',
}) => {
  if (!Array.isArray(mentionedUserIds) || mentionedUserIds.length === 0) return [];
  const excluded = new Set([actorId, ...excludeUserIds].filter(Boolean));
  const uniqueTargets = Array.from(new Set(mentionedUserIds)).filter((id) => !excluded.has(id));
  const results = [];

  for (const recipientId of uniqueTargets) {
    try {
      const allowed = await canNotifyRecipient({
        recipientId,
        senderId: actorId,
        channelId,
        subKey: 'mentions',
      });
      if (!allowed) continue;

      const sourceId = replyId || postId;
      const contextLabel = replyId ? 'a reply' : `"${String(postTitle).slice(0, 60)}"`;
      const res = await dispatchToUser({
        userId: recipientId,
        type: 'COMMUNITY_MENTION',
        preferenceCategory: NOTIFICATION_CATEGORIES.COMMUNITY,
        category: 'INFO',
        title: `${actorDisplayName} mentioned you`,
        message: `${actorDisplayName} mentioned you in ${contextLabel}: ${String(snippet || '').slice(0, 110)}`,
        pushTitle: 'Community mention',
        pushPreview: `${actorDisplayName} mentioned you in Community.`,
        actionUrl: `/community/${channelSlug}?post=${postId}`,
        actorId,
        eventType: replyId ? 'COMMUNITY_REPLY_MENTION' : 'COMMUNITY_POST_MENTION',
        targetRecordId: sourceId,
        channels: ['IN_APP', 'PUSH'],
        idempotencyKey: `community_mention_${sourceId}_${recipientId}`,
        cooldownMinutes: 0,
        maxDailyForType: 30,
        metadata: {
          channelSlug,
          postId,
          replyId,
        },
      });
      results.push(res);
    } catch (err) {
      console.warn('[Community Notification] mention notify error:', err?.message);
    }
  }

  return results;
};

/**
 * Notifies a member about a moderation action affecting their content or Community access.
 * Never leaks internal staff notes.
 */
const notifyModerationAction = async ({
  targetUserId,
  actionType,
  reason = null,
  channelSlug = null,
  postId = null,
  actionId,
}) => {
  try {
    if (!targetUserId) return null;

    const labels = {
      HIDE_POST: { title: 'Post hidden by moderation', msg: 'One of your Community posts was temporarily hidden while under review.' },
      REMOVE_POST: { title: 'Post removed by moderation', msg: 'One of your Community posts was removed for violating Community Guidelines.' },
      RESTORE_POST: { title: 'Post restored', msg: 'A Community post that was previously hidden has been restored.' },
      LOCK_POST: { title: 'Discussion locked', msg: 'Moderators locked replies on one of your Community discussions.' },
      HIDE_REPLY: { title: 'Reply hidden by moderation', msg: 'One of your Community replies was hidden by moderation.' },
      REMOVE_REPLY: { title: 'Reply removed by moderation', msg: 'One of your Community replies was removed for violating Community Guidelines.' },
      RESTORE_REPLY: { title: 'Reply restored', msg: 'One of your Community replies has been restored.' },
      APPROVE_POST: { title: 'Discussion approved', msg: 'Your discussion passed review and is now live in the Community.' },
      REJECT_POST: { title: 'Discussion not approved', msg: 'Your discussion was not approved during review.' },
      APPROVE_REPLY: { title: 'Reply approved', msg: 'Your reply passed review and is now visible in the discussion.' },
      REJECT_REPLY: { title: 'Reply not approved', msg: 'Your reply was not approved during review.' },
      UNLOCK_POST: { title: 'Discussion unlocked', msg: 'Moderators unlocked replies on one of your Community discussions.' },
      MUTE_MEMBER: { title: 'Community mute applied', msg: 'Your ability to post in Community is temporarily muted. You can still browse discussions.' },
      UNMUTE_MEMBER: { title: 'Community mute lifted', msg: 'Your Community mute has been lifted. You can participate again.' },
      SUSPEND_MEMBER: { title: 'Community access suspended', msg: 'Your Community access has been temporarily suspended. Contact Support if you wish to appeal.' },
      BAN_MEMBER: { title: 'Community access removed', msg: 'Your Community access has been revoked. Contact Support if you wish to appeal.' },
      UNBAN_MEMBER: { title: 'Community access restored', msg: 'Your Community access has been restored.' },
    };

    const copy = labels[actionType];
    if (!copy) return null;

    const safeReason = reason ? ` Note: ${String(reason).slice(0, 180)}` : '';
    const actionUrl = channelSlug && postId ? `/community/${channelSlug}?post=${postId}` : '/community';

    return dispatchToUser({
      userId: targetUserId,
      type: 'COMMUNITY_MODERATION',
      preferenceCategory: NOTIFICATION_CATEGORIES.COMMUNITY_MODERATION,
      category: actionType.includes('RESTORE') || actionType.includes('UN') ? 'INFO' : 'WARNING',
      title: copy.title,
      message: `${copy.msg}${safeReason}`,
      pushTitle: copy.title,
      pushPreview: copy.msg,
      actionUrl,
      eventType: `COMMUNITY_${actionType}`,
      targetRecordId: actionId || postId || null,
      channels: ['IN_APP', 'PUSH'],
      idempotencyKey: `community_mod_${actionId || `${actionType}_${Date.now()}`}_${targetUserId}`,
      isMandatoryServiceAlert: ['SUSPEND_MEMBER', 'BAN_MEMBER', 'MUTE_MEMBER'].includes(actionType),
    });
  } catch (err) {
    console.warn('[Community Notification] moderation notify error:', err?.message);
    return null;
  }
};

/**
 * Sends a calm report-resolution update to the reporter without leaking staff notes or private member info.
 */
const notifyReporterResolution = async ({ reportId, reporterId, decision }) => {
  try {
    if (!reporterId) return null;
    const allowed = await canNotifyRecipient({
      recipientId: reporterId,
      senderId: null,
      channelId: null,
      subKey: 'moderation',
    });
    if (!allowed) return null;

    const message =
      decision === 'DISMISS'
        ? 'Thank you for helping keep Community safe. We reviewed your report and found no violation at this time.'
        : 'Thank you for your report. Our moderation team has reviewed it and taken appropriate action.';

    return dispatchToUser({
      userId: reporterId,
      type: 'COMMUNITY_REPORT_UPDATE',
      preferenceCategory: NOTIFICATION_CATEGORIES.COMMUNITY_MODERATION,
      category: 'INFO',
      title: 'Community report reviewed',
      message,
      pushTitle: 'Community report reviewed',
      pushPreview: 'Our moderation team has reviewed your report.',
      actionUrl: '/community',
      eventType: 'COMMUNITY_REPORT_RESOLVED',
      targetRecordId: reportId,
      channels: ['IN_APP'],
      idempotencyKey: `community_report_resolved_${reportId}_${reporterId}`,
    });
  } catch (err) {
    console.warn('[Community Notification] reporter notify error:', err?.message);
    return null;
  }
};

/**
 * Notifies users following a discussion when a new reply is published.
 * Never notifies author of reply, post author (already gets reply notification),
 * explicitly @mentioned users, muted channels, or blocked users.
 */
const notifyFollowedDiscussionReply = async ({
  post,
  reply,
  actorId,
  actorDisplayName,
  channelSlug,
  excludeUserIds = [],
}) => {
  try {
    if (!post?.id || !reply?.id) return [];
    const followers = await prisma.communityPostFollow.findMany({
      where: { postId: post.id },
      select: { userId: true },
    });
    const excluded = new Set([actorId, post.authorId, ...excludeUserIds].filter(Boolean));
    const uniqueTargets = Array.from(new Set(followers.map((f) => f.userId))).filter((id) => !excluded.has(id));
    const results = [];

    for (const recipientId of uniqueTargets) {
      try {
        const allowed = await canNotifyRecipient({
          recipientId,
          senderId: actorId,
          channelId: post.channelId,
          subKey: 'replies',
        });
        if (!allowed) continue;

        const preview = String(reply.body || '').slice(0, 100);
        const res = await dispatchToUser({
          userId: recipientId,
          type: 'COMMUNITY_FOLLOW_REPLY',
          preferenceCategory: NOTIFICATION_CATEGORIES.COMMUNITY,
          category: 'INFO',
          title: `New reply in a followed discussion`,
          message: `${actorDisplayName} replied in "${String(post.title || '').slice(0, 65)}": ${preview}`,
          pushTitle: 'Followed discussion update',
          pushPreview: `${actorDisplayName} replied in a discussion you follow.`,
          actionUrl: `/community/${channelSlug}?post=${post.id}`,
          actorId,
          eventType: 'COMMUNITY_FOLLOWED_POST_REPLY',
          targetRecordId: reply.id,
          channels: ['IN_APP', 'PUSH'],
          idempotencyKey: `community_follow_reply_${reply.id}_${recipientId}`,
          cooldownMinutes: 0,
          maxDailyForType: 30,
          metadata: {
            channelSlug,
            postId: post.id,
            replyId: reply.id,
          },
        });
        results.push(res);
      } catch (err) {
        console.warn('[Community Notification] follower notify error:', err?.message);
      }
    }
    return results;
  } catch (err) {
    console.warn('[Community Notification] follow lookup error:', err?.message);
    return [];
  }
};

/**
 * Notifies a member about the review outcome of a pending beta contribution.
 */
const notifyReviewOutcome = async ({
  targetUserId,
  targetType,
  decision,
  reason = null,
  channelSlug = null,
  postId = null,
  actionId,
}) => {
  const actionType = `${decision}_${targetType}`;
  return notifyModerationAction({
    targetUserId,
    actionType,
    reason,
    channelSlug,
    postId,
    actionId,
  });
};

module.exports = {
  isChannelMutedForUser,
  canNotifyRecipient,
  notifyPostReply,
  notifyMentions,
  notifyFollowedDiscussionReply,
  notifyModerationAction,
  notifyReviewOutcome,
  notifyReporterResolution,
};
