const { getMutualBlockSets } = require('./communityAccessService');

const MAX_GLOBAL_CLIENTS = 1000;
const MAX_CLIENTS_PER_USER = 5;
const HEARTBEAT_INTERVAL_MS = 25000;

/**
 * Active SSE connections keyed by connection entry:
 * { res, userId, isModerator, channelSlug, blockedIds: Set<string>, cleanup }
 */
const clients = new Set();
const clientsByUser = new Map();

const getActiveClientCount = () => clients.size;

const addUserClient = (entry) => {
  clients.add(entry);
  let userSet = clientsByUser.get(entry.userId);
  if (!userSet) {
    userSet = new Set();
    clientsByUser.set(entry.userId, userSet);
  }
  userSet.add(entry);
};

const removeUserClient = (entry) => {
  clients.delete(entry);
  const userSet = clientsByUser.get(entry.userId);
  if (userSet) {
    userSet.delete(entry);
    if (userSet.size === 0) {
      clientsByUser.delete(entry.userId);
    }
  }
};

const writeSseEvent = (entry, eventName, data) => {
  if (!entry?.res || entry.res.writableEnded || entry.res.destroyed) {
    entry?.cleanup?.();
    return false;
  }
  try {
    entry.res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
    return true;
  } catch {
    entry?.cleanup?.();
    return false;
  }
};

/**
 * Refreshes block list cache on live SSE connections for a user whenever they block/unblock.
 */
const refreshBlocksForUser = async (userId) => {
  try {
    const blocks = await getMutualBlockSets(userId);
    const affectedIds = new Set([userId, ...blocks.allExcluded]);
    for (const entry of clients) {
      if (affectedIds.has(entry.userId)) {
        entry.blockedIds = (await getMutualBlockSets(entry.userId)).allExcluded;
      }
    }
  } catch (err) {
    console.warn('[Community SSE] Failed to refresh block set:', err?.message);
  }
};

/**
 * Immediately disconnects a user's live SSE connections (e.g. when suspended/banned/deactivated).
 */
const disconnectUserStreams = (userId, reason = 'ACCESS_REVOKED') => {
  const userSet = clientsByUser.get(userId);
  if (!userSet) return 0;
  let closed = 0;
  for (const entry of Array.from(userSet)) {
    writeSseEvent(entry, 'access_revoked', { reason });
    try {
      entry.res.end();
    } catch {
      // ignore
    }
    entry.cleanup();
    closed += 1;
  }
  return closed;
};

/**
 * Broadcasts a Community event over SSE while enforcing:
 * - Channel subscription scoping (if specified)
 * - Mutual block filtering (blocked users NEVER receive each other's events!)
 * - Optional moderator-only scoping (never leaks moderation notes/reports to regular members)
 */
const broadcastCommunityEvent = (
  eventName,
  payload,
  { channelSlug = null, authorId = null, moderatorOnly = false, targetUserId = null } = {}
) => {
  if (clients.size === 0) return 0;

  let delivered = 0;
  for (const entry of Array.from(clients)) {
    if (moderatorOnly && !entry.isModerator) continue;
    if (targetUserId && entry.userId !== targetUserId) continue;

    // Respect channel scoping for content payloads, while always delivering unread bumps
    if (
      channelSlug &&
      entry.channelSlug &&
      entry.channelSlug !== channelSlug &&
      eventName !== 'unread_updated' &&
      eventName !== 'channel_updated' &&
      eventName !== 'moderation_action'
    ) {
      continue;
    }

    // Enforce mutual blocks on real-time stream
    if (authorId && entry.userId !== authorId && entry.blockedIds?.has(authorId)) {
      continue;
    }

    if (writeSseEvent(entry, eventName, payload)) {
      delivered += 1;
    }
  }
  return delivered;
};

/**
 * Opens an authenticated SSE stream for JAHZJOURNALS Community.
 * Uses the same SSE architecture as calendarRealtimeService.js.
 */
const handleCommunityStream = (req, res, viewer, { channelSlug = null } = {}) => {
  if (clients.size >= MAX_GLOBAL_CLIENTS) {
    return res.status(503).json({
      error: 'STREAM_CAPACITY_REACHED',
      message: 'Live updates are temporarily busy. Automatic refresh is active.',
    });
  }

  const existingUserSet = clientsByUser.get(viewer.userId);
  if (existingUserSet && existingUserSet.size >= MAX_CLIENTS_PER_USER) {
    return res.status(429).json({
      error: 'TOO_MANY_CONNECTIONS',
      message: 'Too many live tabs open. Please close unused Community tabs.',
    });
  }

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  let cleaned = false;
  let heartbeatTimer = null;

  const entry = {
    res,
    userId: viewer.userId,
    isModerator: Boolean(viewer.isModerator && viewer.canViewModerationQueue),
    channelSlug: channelSlug || null,
    blockedIds: viewer.blocks?.allExcluded ? new Set(viewer.blocks.allExcluded) : new Set(),
    cleanup: () => {
      if (cleaned) return;
      cleaned = true;
      if (heartbeatTimer) clearInterval(heartbeatTimer);
      removeUserClient(entry);
    },
  };

  addUserClient(entry);

  writeSseEvent(entry, 'connected', {
    connectedAt: new Date().toISOString(),
    channelSlug: entry.channelSlug,
  });

  heartbeatTimer = setInterval(() => {
    if (res.writableEnded || res.destroyed) {
      entry.cleanup();
      return;
    }
    try {
      res.write(': ping\n\n');
    } catch {
      entry.cleanup();
    }
  }, HEARTBEAT_INTERVAL_MS);
  heartbeatTimer.unref?.();

  req.on('close', () => entry.cleanup());
  req.on('aborted', () => entry.cleanup());
  res.on('close', () => entry.cleanup());
  res.on('error', () => entry.cleanup());
  return undefined;
};

module.exports = {
  getActiveClientCount,
  refreshBlocksForUser,
  disconnectUserStreams,
  broadcastCommunityEvent,
  handleCommunityStream,
};
