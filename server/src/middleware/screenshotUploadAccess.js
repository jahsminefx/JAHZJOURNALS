const fs = require('fs');
const path = require('path');
const express = require('express');
const { PrismaClient } = require('@prisma/client');
const { protect } = require('./authMiddleware');

const prisma = new PrismaClient();

const UPLOADS_ROOT = path.resolve(__dirname, '..', '..', 'uploads');
const SCREENSHOTS_ROOT = path.resolve(UPLOADS_ROOT, 'screenshots');

const safePathSegment = (value) => String(value || 'unknown').replace(/[^a-z0-9_-]/gi, '_');

const canMentorViewStudentScreenshots = async (mentorUserId, studentUserId) => {
  if (!mentorUserId || !studentUserId) return false;

  const membership = await prisma.mentorStudent.findFirst({
    where: {
      status: 'ACTIVE',
      studentId: studentUserId,
      mentorGroup: { mentorId: mentorUserId },
    },
    select: {
      id: true,
      student: {
        select: {
          userSettings: {
            select: {
              shareTradesWithMentor: true,
              shareScreenshots: true,
            },
          },
        },
      },
    },
  });

  if (!membership) return false;
  const settings = membership.student?.userSettings;
  return settings?.shareTradesWithMentor === true && settings?.shareScreenshots !== false;
};

const handleProtectedScreenshotRequest = async (req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return res.status(405).json({ message: 'Method not allowed.' });
  }

  let decodedPath;
  try {
    decodedPath = decodeURIComponent(req.path || '');
  } catch (_) {
    return res.status(400).json({ message: 'Invalid file path.' });
  }

  if (
    !decodedPath ||
    decodedPath.includes('\0') ||
    decodedPath.includes('\\') ||
    decodedPath.includes('..') ||
    decodedPath.includes('//')
  ) {
    return res.status(400).json({ message: 'Invalid file path.' });
  }

  const trimmedPath = decodedPath.replace(/^\/+/, '');
  const segments = trimmedPath.split('/').filter(Boolean);
  if (segments.length < 2) {
    return res.status(404).json({ message: 'Screenshot not found.' });
  }

  const ownerSegment = segments[0];
  const resolvedPath = path.resolve(SCREENSHOTS_ROOT, trimmedPath);
  if (!resolvedPath.startsWith(SCREENSHOTS_ROOT + path.sep)) {
    return res.status(403).json({ message: 'Access denied.' });
  }

  const callerIdSegment = safePathSegment(req.user?.id);
  const isOwner = ownerSegment === callerIdSegment;
  const isPrivilegedStaff = req.user?.role === 'ADMIN' || req.user?.role === 'SUPER_ADMIN';

  let authorized = isOwner || isPrivilegedStaff;
  if (!authorized && req.user?.role === 'MENTOR') {
    authorized = await canMentorViewStudentScreenshots(req.user.id, ownerSegment);
  }

  if (!authorized) {
    return res.status(403).json({ message: 'You are not authorized to access this screenshot.' });
  }

  try {
    const stat = await fs.promises.stat(resolvedPath);
    if (!stat.isFile()) {
      return res.status(404).json({ message: 'Screenshot not found.' });
    }
  } catch (_) {
    return res.status(404).json({ message: 'Screenshot not found.' });
  }

  res.setHeader('Cache-Control', 'private, max-age=300');
  return res.sendFile(resolvedPath);
};

const mountUploadRoutes = (app) => {
  // Public static upload directories only (never expose raw /uploads/screenshots publicly)
  app.use('/uploads/blog', express.static(path.join(UPLOADS_ROOT, 'blog')));
  app.use('/uploads/logos', express.static(path.join(UPLOADS_ROOT, 'logos')));
  app.use('/uploads/avatars', express.static(path.join(UPLOADS_ROOT, 'avatars')));

  // Private screenshots require authenticated session + ownership/mentor/admin check
  app.use('/uploads/screenshots', protect, handleProtectedScreenshotRequest);

  // Explicit 404 for any other /uploads/* subpath
  app.use('/uploads', (req, res) => {
    res.status(404).json({ message: 'Upload resource not found.' });
  });
};

module.exports = {
  UPLOADS_ROOT,
  SCREENSHOTS_ROOT,
  safePathSegment,
  handleProtectedScreenshotRequest,
  mountUploadRoutes,
};
