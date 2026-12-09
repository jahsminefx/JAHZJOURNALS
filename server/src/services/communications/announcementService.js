const prisma = require('../../config/prisma');

const ALLOWED_UPDATE_FIELDS = new Set([
  'title',
  'content',
  'targetAudiences',
  'displayLocations',
  'priority',
  'status',
  'startsAt',
  'endsAt',
]);

const matchesAudience = (targetAudiences = [], user = null) => {
  const audiences = Array.isArray(targetAudiences) && targetAudiences.length > 0
    ? targetAudiences.map((a) => String(a).toUpperCase())
    : ['ALL'];

  if (audiences.includes('ALL') || audiences.includes('PUBLIC')) return true;
  if (!user) return false;

  const plan = String(user.subscriptionPlan || 'FREE').toUpperCase();
  const role = String(user.role || 'TRADER').toUpperCase();

  if (audiences.includes('PRO') && ['PRO', 'ELITE', 'TEAM'].includes(plan)) return true;
  if (audiences.includes('FREE') && plan === 'FREE') return true;
  if (audiences.includes('MENTOR') && (role === 'MENTOR' || Boolean(user.isMentor))) return true;
  if (audiences.includes('MENTORS') && (role === 'MENTOR' || Boolean(user.isMentor))) return true;
  if (audiences.includes(role)) return true;

  return false;
};

const announcementService = {
  async getAllAnnouncements() {
    return prisma.announcement.findMany({
      include: {
        _count: {
          select: { dismissals: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  },

  async getAnnouncementById(id) {
    return prisma.announcement.findUnique({ where: { id } });
  },

  async createAnnouncement(data, adminId) {
    return prisma.announcement.create({
      data: {
        title: String(data.title).trim(),
        content: String(data.content),
        targetAudiences: Array.isArray(data.targetAudiences) && data.targetAudiences.length > 0
          ? data.targetAudiences
          : ['ALL'],
        displayLocations: Array.isArray(data.displayLocations) && data.displayLocations.length > 0
          ? data.displayLocations
          : ['DASHBOARD'],
        priority: data.priority || 'NORMAL',
        status: data.status || 'DRAFT',
        startsAt: data.startsAt ? new Date(data.startsAt) : null,
        endsAt: data.endsAt ? new Date(data.endsAt) : null,
        createdBy: adminId,
      },
    });
  },

  async updateAnnouncement(id, data = {}) {
    const updatePayload = {};
    for (const key of ALLOWED_UPDATE_FIELDS) {
      if (data[key] !== undefined) {
        updatePayload[key] = data[key];
      }
    }
    if (updatePayload.startsAt !== undefined) {
      updatePayload.startsAt = updatePayload.startsAt ? new Date(updatePayload.startsAt) : null;
    }
    if (updatePayload.endsAt !== undefined) {
      updatePayload.endsAt = updatePayload.endsAt ? new Date(updatePayload.endsAt) : null;
    }

    return prisma.announcement.update({
      where: { id },
      data: updatePayload,
    });
  },

  async deleteAnnouncement(id) {
    return prisma.announcement.delete({
      where: { id },
    });
  },

  async dismissAnnouncementForUser(announcementId, userId) {
    if (!announcementId || !userId) return null;
    const exists = await prisma.announcement.findUnique({
      where: { id: announcementId },
      select: { id: true },
    });
    if (!exists) return null;

    return prisma.announcementDismissal.upsert({
      where: {
        announcementId_userId: { announcementId, userId },
      },
      create: {
        announcementId,
        userId,
        dismissedAt: new Date(),
      },
      update: {
        dismissedAt: new Date(),
      },
    });
  },

  async getActiveAnnouncementsForUser(userOrId = null, options = {}) {
    const now = new Date();
    const location = options?.location ? String(options.location).toUpperCase() : null;

    let user = null;
    if (userOrId && typeof userOrId === 'object' && userOrId.id) {
      user = await prisma.user.findUnique({
        where: { id: userOrId.id },
        select: { id: true, role: true, subscriptionPlan: true },
      });
    } else if (typeof userOrId === 'string' && userOrId) {
      user = await prisma.user.findUnique({
        where: { id: userOrId },
        select: { id: true, role: true, subscriptionPlan: true },
      });
    }

    const dismissedIds = user
      ? (
          await prisma.announcementDismissal.findMany({
            where: { userId: user.id },
            select: { announcementId: true },
          })
        ).map((d) => d.announcementId)
      : [];

    const announcements = await prisma.announcement.findMany({
      where: {
        status: 'PUBLISHED',
        ...(dismissedIds.length > 0 ? { id: { notIn: dismissedIds } } : {}),
        OR: [{ startsAt: null }, { startsAt: { lte: now } }],
        AND: [
          {
            OR: [{ endsAt: null }, { endsAt: { gte: now } }],
          },
        ],
      },
      orderBy: [{ createdAt: 'desc' }],
    });

    return announcements.filter((a) => {
      if (!matchesAudience(a.targetAudiences, user)) return false;
      if (location) {
        const locs = Array.isArray(a.displayLocations)
          ? a.displayLocations.map((l) => String(l).toUpperCase())
          : ['DASHBOARD'];
        if (!locs.includes('ALL') && !locs.includes(location)) {
          return false;
        }
      }
      return true;
    });
  },
};

module.exports = announcementService;
