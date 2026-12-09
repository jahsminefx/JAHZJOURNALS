const prisma = require('../config/prisma');
const { dispatchBroadcast } = require('./notificationOrchestratorService');
const {
  NOTIFICATION_CATEGORIES,
  resolveEffectiveChannelPolicy,
} = require('./notificationPreferenceService');
const { deliverPushToUserSubscriptions } = require('./pushNotificationService');

/**
 * Dispatches notification when a blog post is published (strictly opt-in marketing category).
 */
async function sendNewBlogPostNotification(article) {
  if (!article || !article.id || !article.slug) return null;

  try {
    const title = `New Trading Guide: ${article.title}`;
    const message =
      article.summary ||
      article.excerpt ||
      `A new guide "${article.title}" is now available in JAHZJOURNALS.`;
    const actionUrl = `/blog/${article.slug}`;

    const broadcast = await dispatchBroadcast({
      senderId: article.createdBy || null,
      type: 'BLOG_POST',
      preferenceCategory: NOTIFICATION_CATEGORIES.MARKETING_UPDATES,
      category: 'BLOG',
      title,
      message,
      pushTitle: 'New Trading Guide Published',
      pushPreview: 'A new guide is available to read in JAHZJOURNALS.',
      actionUrl,
      isGlobal: true,
      idempotencyKey: `blog_post_${article.id}`,
      sendPush: true,
      metadata: {
        blogPostId: article.id,
        slug: article.slug,
      },
    });

    await prisma.blogPost
      .updateMany({
        where: { id: article.id },
        data: { notificationSent: true },
      })
      .catch(() => {});

    return broadcast.notification;
  } catch (err) {
    console.error('[Blog Notification] Error creating new blog notification:', err);
    return null;
  }
}

/**
 * Marks a blog post as read for a specific user and updates matching unread NotificationRecipient rows.
 */
async function markBlogPostRead(userId, slug) {
  if (!userId || !slug) return { success: false, message: 'Missing userId or slug' };

  try {
    const post = await prisma.blogPost.findUnique({
      where: { slug },
      select: { id: true, slug: true },
    });

    if (!post) {
      return { success: false, message: 'Post not found' };
    }

    const readRecord = await prisma.blogPostRead.upsert({
      where: {
        userId_blogPostId: {
          userId,
          blogPostId: post.id,
        },
      },
      create: {
        userId,
        blogPostId: post.id,
        readAt: new Date(),
      },
      update: {
        readAt: new Date(),
      },
    });

    await prisma.notificationRecipient.updateMany({
      where: {
        userId,
        status: 'UNREAD',
        notification: {
          actionUrl: {
            contains: `/blog/${slug}`,
          },
        },
      },
      data: {
        status: 'READ',
        readAt: new Date(),
      },
    });

    return { success: true, readRecord };
  } catch (err) {
    console.error('[Blog Notification] Error marking post as read:', err);
    return { success: false, error: err.message };
  }
}

/**
 * Dispatches unread blog reminders ONLY to users who explicitly opted into marketing updates
 * and still permit marketing push alerts, honoring quiet hours and reminder spacing.
 */
async function dispatchUnreadBlogPostReminders(options = {}) {
  const { force = false, minHoursBetweenReminders = 18 } = options;

  try {
    const publishedPosts = await prisma.blogPost.findMany({
      where: { status: 'PUBLISHED' },
      orderBy: { publishedAt: 'desc' },
      select: {
        id: true,
        slug: true,
        title: true,
        publishedAt: true,
      },
      take: 20,
    });

    if (publishedPosts.length === 0) {
      return {
        success: true,
        usersReminded: 0,
        notificationsSent: 0,
        message: 'No published posts to remind.',
      };
    }

    const optedInSubscriptions = await prisma.pushSubscription.findMany({
      where: {
        user: {
          isDisabled: false,
          notificationPreference: {
            is: { marketingUpdatesEnabled: true },
          },
        },
      },
      select: { userId: true },
      distinct: ['userId'],
    });

    if (optedInSubscriptions.length === 0) {
      return {
        success: true,
        usersReminded: 0,
        notificationsSent: 0,
        message: 'No opted-in push subscriptions found.',
      };
    }

    const userIds = optedInSubscriptions.map((s) => s.userId);
    const now = new Date();
    const cutoffTime = new Date(now.getTime() - minHoursBetweenReminders * 60 * 60 * 1000);

    let usersReminded = 0;
    let notificationsSent = 0;

    for (const uid of userIds) {
      const reads = await prisma.blogPostRead.findMany({
        where: { userId: uid },
        select: { blogPostId: true },
      });
      const readPostIds = new Set(reads.map((r) => r.blogPostId));
      const unreadPosts = publishedPosts.filter((p) => !readPostIds.has(p.id));
      if (unreadPosts.length === 0) continue;

      const targetPost = unreadPosts[0];

      if (!force) {
        const recentReminder = await prisma.blogPostReminderLog.findFirst({
          where: {
            userId: uid,
            blogPostId: targetPost.id,
            sentAt: { gte: cutoffTime },
          },
        });
        if (recentReminder) continue;
      }

      const policy = await resolveEffectiveChannelPolicy({
        userId: uid,
        category: NOTIFICATION_CATEGORIES.MARKETING_UPDATES,
        requestedChannels: ['PUSH'],
        now,
      });

      if (!policy.allowPush) continue;

      const unreadCount = unreadPosts.length;
      const pushTitle =
        unreadCount > 1
          ? `${unreadCount} Unread Guides on JAHZJOURNALS`
          : `Unread Guide: ${targetPost.title}`;
      const pushPreview =
        unreadCount > 1
          ? `Continue reading "${targetPost.title}" and ${unreadCount - 1} more guide(s).`
          : `Tap to read "${targetPost.title}" when you are ready.`;

      const pushResult = await deliverPushToUserSubscriptions(uid, {
        title: pushTitle,
        pushPreview,
        url: `/blog/${targetPost.slug}`,
        category: 'BLOG_REMINDER',
      });

      if (pushResult && pushResult.sent > 0) {
        usersReminded++;
        notificationsSent += pushResult.sent;

        await prisma.blogPostReminderLog
          .create({
            data: {
              userId: uid,
              blogPostId: targetPost.id,
              sentAt: now,
            },
          })
          .catch((e) => console.warn('[Blog Reminder] Log insert warning:', e.message));
      }
    }

    return {
      success: true,
      usersReminded,
      notificationsSent,
      message: `Dispatched unread reminders to ${usersReminded} opted-in trader(s).`,
    };
  } catch (err) {
    console.error('[Blog Reminder] Error dispatching unread blog reminders:', err);
    return { success: false, error: err.message };
  }
}

module.exports = {
  sendNewBlogPostNotification,
  markBlogPostRead,
  dispatchUnreadBlogPostReminders,
};
