const prisma = require('../config/prisma');
const { dispatchToUser } = require('./notificationOrchestratorService');
const { NOTIFICATION_CATEGORIES } = require('./notificationPreferenceService');

const COHORT_NOTIFICATION_EVENTS = {
  // Student notifications
  COHORT_ANNOUNCEMENT_PUBLISHED: 'COHORT_ANNOUNCEMENT_PUBLISHED',
  COHORT_ASSIGNMENT_PUBLISHED: 'COHORT_ASSIGNMENT_PUBLISHED',
  COHORT_ASSIGNMENT_UPDATED: 'COHORT_ASSIGNMENT_UPDATED',
  COHORT_TRADE_FEEDBACK_GIVEN: 'COHORT_TRADE_FEEDBACK_GIVEN',
  COHORT_ASSIGNMENT_FEEDBACK_GIVEN: 'COHORT_ASSIGNMENT_FEEDBACK_GIVEN',
  COHORT_DIRECT_MESSAGE_TO_STUDENT: 'COHORT_DIRECT_MESSAGE_TO_STUDENT',
  COHORT_RESOURCE_SHARED: 'COHORT_RESOURCE_SHARED',
  COHORT_SCHEDULE_UPDATED: 'COHORT_SCHEDULE_UPDATED',
  COHORT_STUDENT_REMOVED: 'COHORT_STUDENT_REMOVED',

  // Mentor notifications
  COHORT_STUDENT_TRADE_SHARED: 'COHORT_STUDENT_TRADE_SHARED',
  COHORT_STUDENT_TRADE_SHARE_UPDATED: 'COHORT_STUDENT_TRADE_SHARE_UPDATED',
  COHORT_STUDENT_TRADE_SHARE_WITHDRAWN: 'COHORT_STUDENT_TRADE_SHARE_WITHDRAWN',
  COHORT_ASSIGNMENT_SUBMITTED: 'COHORT_ASSIGNMENT_SUBMITTED',
  COHORT_ASSIGNMENT_SUBMISSION_UPDATED: 'COHORT_ASSIGNMENT_SUBMISSION_UPDATED',
  COHORT_ASSIGNMENT_SUBMISSION_WITHDRAWN: 'COHORT_ASSIGNMENT_SUBMISSION_WITHDRAWN',
  COHORT_FEEDBACK_REPLY_RECEIVED: 'COHORT_FEEDBACK_REPLY_RECEIVED',
  COHORT_DIRECT_MESSAGE_TO_MENTOR: 'COHORT_DIRECT_MESSAGE_TO_MENTOR',
  COHORT_STUDENT_JOINED: 'COHORT_STUDENT_JOINED',
  COHORT_STUDENT_LEFT: 'COHORT_STUDENT_LEFT',
  COHORT_STUDENT_REMOVED_BY_ADMIN: 'COHORT_STUDENT_REMOVED_BY_ADMIN',

  // Academy Cohort Discussion (v1) events
  COHORT_DISCUSSION_THREAD_PUBLISHED: 'COHORT_DISCUSSION_THREAD_PUBLISHED',
  COHORT_DISCUSSION_ANNOUNCEMENT_PUBLISHED: 'COHORT_DISCUSSION_ANNOUNCEMENT_PUBLISHED',
  COHORT_DISCUSSION_REPLIES_ENABLED: 'COHORT_DISCUSSION_REPLIES_ENABLED',
  COHORT_DISCUSSION_MENTOR_REPLIED: 'COHORT_DISCUSSION_MENTOR_REPLIED',
  COHORT_DISCUSSION_THREAD_PINNED: 'COHORT_DISCUSSION_THREAD_PINNED',
  COHORT_DISCUSSION_THREAD_UPDATED: 'COHORT_DISCUSSION_THREAD_UPDATED',
  COHORT_DISCUSSION_POST_MODERATED: 'COHORT_DISCUSSION_POST_MODERATED',
  COHORT_DISCUSSION_STUDENT_REPLIED: 'COHORT_DISCUSSION_STUDENT_REPLIED',
  COHORT_DISCUSSION_STUDENT_THREAD_CREATED: 'COHORT_DISCUSSION_STUDENT_THREAD_CREATED',
  COHORT_DISCUSSION_STUDENT_THREAD_PENDING: 'COHORT_DISCUSSION_STUDENT_THREAD_PENDING',
  COHORT_DISCUSSION_CONTENT_REPORTED: 'COHORT_DISCUSSION_CONTENT_REPORTED',
};

const isStaffRole = (role) => role === 'ADMIN' || role === 'SUPER_ADMIN';

const getFirstName = (name, fallback = 'Student') => {
  const cleaned = String(name || '').trim();
  if (!cleaned) return fallback;
  return cleaned.split(/\s+/)[0] || fallback;
};

/**
 * Verifies the actor owns the cohort (or is an authorized platform admin).
 */
const assertAuthorizedCohortMentor = async (cohortId, actorId, actorRole = 'MENTOR') => {
  if (!cohortId || !actorId) {
    const err = new Error('Cohort ID and actor ID are required.');
    err.statusCode = 400;
    throw err;
  }

  const group = await prisma.mentorGroup.findUnique({
    where: { id: cohortId },
    select: {
      id: true,
      name: true,
      academyName: true,
      mentorId: true,
    },
  });

  if (!group) {
    const err = new Error('Cohort not found.');
    err.statusCode = 404;
    throw err;
  }

  if (group.mentorId !== actorId && !isStaffRole(actorRole)) {
    const err = new Error('You are not authorized to manage or notify this cohort.');
    err.statusCode = 403;
    throw err;
  }

  return group;
};

/**
 * Fetches strictly ACTIVE enrolled, non-disabled student IDs in a cohort.
 * Never returns pending, declined, removed, inactive, or unenrolled users.
 */
const getActiveEnrolledStudentIds = async (cohortId, targetStudentId = null) => {
  if (!cohortId) return [];
  const enrollments = await prisma.mentorStudent.findMany({
    where: {
      mentorGroupId: cohortId,
      status: 'ACTIVE',
      ...(targetStudentId ? { studentId: targetStudentId } : {}),
      student: {
        isDisabled: false,
      },
    },
    select: { studentId: true },
  });

  return [...new Set(enrollments.map((e) => e.studentId).filter(Boolean))];
};

/**
 * Verifies an active student enrollment in the given cohort before accepting or delivering activity.
 */
const assertActiveStudentInCohort = async (cohortId, studentId) => {
  if (!cohortId || !studentId) {
    const err = new Error('Cohort ID and student ID are required.');
    err.statusCode = 400;
    throw err;
  }

  const membership = await prisma.mentorStudent.findFirst({
    where: {
      mentorGroupId: cohortId,
      studentId,
      status: 'ACTIVE',
      student: { isDisabled: false },
    },
    include: {
      mentorGroup: {
        select: {
          id: true,
          name: true,
          academyName: true,
          mentorId: true,
        },
      },
      student: {
        select: {
          id: true,
          name: true,
        },
      },
    },
  });

  if (!membership) {
    const err = new Error('Active cohort membership is required for this action.');
    err.statusCode = 403;
    throw err;
  }

  return membership;
};

// ==========================================================
// STUDENT COHORT NOTIFICATIONS
// ==========================================================

/**
 * Notifies each active enrolled student once (isolated Notification record per student)
 * when a mentor publishes a cohort announcement. Drafts never notify students.
 */
const notifyCohortAnnouncementPublished = async ({
  cohortId,
  actorId,
  actorRole,
  announcement,
  actorName = null,
}) => {
  if (!announcement || announcement.status !== 'PUBLISHED') {
    return { skipped: true, reason: 'ANNOUNCEMENT_NOT_PUBLISHED', notified: 0 };
  }

  const group = await assertAuthorizedCohortMentor(cohortId, actorId, actorRole);
  const studentIds = (await getActiveEnrolledStudentIds(cohortId)).filter(
    (id) => id !== actorId
  );

  let notified = 0;
  let deduplicated = 0;
  const senderLabel = getFirstName(actorName, 'Your mentor');
  const annCategory = String(announcement.category || 'GENERAL').toUpperCase();

  for (const studentId of studentIds) {
    const res = await dispatchToUser({
      userId: studentId,
      senderId: actorId,
      type: COHORT_NOTIFICATION_EVENTS.COHORT_ANNOUNCEMENT_PUBLISHED,
      eventType: COHORT_NOTIFICATION_EVENTS.COHORT_ANNOUNCEMENT_PUBLISHED,
      preferenceCategory: NOTIFICATION_CATEGORIES.COHORT_ANNOUNCEMENTS,
      category: 'MENTOR_UPDATE',
      cohortId: group.id,
      actorId,
      targetRecordId: announcement.id,
      title: `${group.name}: ${announcement.title}`,
      message: `${senderLabel} published a new cohort announcement (${annCategory.toLowerCase().replace('_', ' ')}).`,
      pushTitle: `${group.name} Announcement`,
      pushPreview: 'Your mentor published a new announcement in your Academy cohort.',
      actionUrl: `/student-cohorts?tab=announcements&cohortId=${group.id}&announcementId=${announcement.id}`,
      channels: ['IN_APP', 'PUSH'],
      idempotencyKey: `cohort_ann_${announcement.id}_${studentId}`,
      metadata: {
        cohortId: group.id,
        announcementId: announcement.id,
        announcementCategory: annCategory,
      },
    });
    if (res?.deduplicated) deduplicated++;
    else if (!res?.skipped) notified++;
  }

  return { skipped: false, notified, deduplicated, targetCount: studentIds.length };
};

/**
 * Notifies active student(s) when a mentor publishes a new assignment.
 * Draft assignments send zero notifications.
 */
const notifyCohortAssignmentPublished = async ({
  cohortId,
  actorId,
  actorRole,
  assignment,
}) => {
  if (!assignment || String(assignment.status || '').toUpperCase() === 'DRAFT') {
    return { skipped: true, reason: 'ASSIGNMENT_IS_DRAFT', notified: 0 };
  }

  const group = await assertAuthorizedCohortMentor(cohortId, actorId, actorRole);
  const studentIds = (
    await getActiveEnrolledStudentIds(cohortId, assignment.targetStudentId || null)
  ).filter((id) => id !== actorId);

  let notified = 0;
  let deduplicated = 0;

  for (const studentId of studentIds) {
    const res = await dispatchToUser({
      userId: studentId,
      senderId: actorId,
      type: COHORT_NOTIFICATION_EVENTS.COHORT_ASSIGNMENT_PUBLISHED,
      eventType: COHORT_NOTIFICATION_EVENTS.COHORT_ASSIGNMENT_PUBLISHED,
      preferenceCategory: NOTIFICATION_CATEGORIES.COHORT_ASSIGNMENTS,
      category: 'ASSIGNMENT',
      cohortId: group.id,
      actorId,
      targetRecordId: assignment.id,
      title: `New Assignment: ${assignment.title}`,
      message: `A new task was published in ${group.name}: "${assignment.title}". Review instructions and submit when ready.`,
      pushTitle: 'New Cohort Assignment',
      pushPreview: `A new assignment was published in ${group.name}.`,
      actionUrl: `/student-cohorts?tab=assignments&cohortId=${group.id}&assignmentId=${assignment.id}`,
      channels: ['IN_APP', 'PUSH'],
      idempotencyKey: `cohort_assign_pub_${assignment.id}_${studentId}`,
      metadata: {
        cohortId: group.id,
        assignmentId: assignment.id,
      },
    });
    if (res?.deduplicated) deduplicated++;
    else if (!res?.skipped) notified++;
  }

  return { skipped: false, notified, deduplicated, targetCount: studentIds.length };
};

/**
 * Sends ONE concise update notification per active student when material fields on a published
 * assignment change. Mentor may opt to request push delivery; student push preferences & quiet hours still govern.
 */
const notifyCohortAssignmentUpdated = async ({
  cohortId,
  actorId,
  actorRole,
  assignment,
  changedFields = [],
  revisionKey,
  notifyStudentsPush = false,
}) => {
  if (!assignment || String(assignment.status || '').toUpperCase() === 'DRAFT') {
    return { skipped: true, reason: 'ASSIGNMENT_IS_DRAFT', notified: 0 };
  }
  if (!Array.isArray(changedFields) || changedFields.length === 0) {
    return { skipped: true, reason: 'NO_MATERIAL_CHANGES', notified: 0 };
  }

  const group = await assertAuthorizedCohortMentor(cohortId, actorId, actorRole);
  const studentIds = (
    await getActiveEnrolledStudentIds(cohortId, assignment.targetStudentId || null)
  ).filter((id) => id !== actorId);

  const labelMap = {
    title: 'title',
    instructions: 'instructions',
    dueDate: 'due date',
    attachments: 'attached resource',
  };
  const readableChanges = changedFields.map((f) => labelMap[f] || f).join(', ');
  const usePush = Boolean(notifyStudentsPush || assignment.notifyPushOnUpdate);
  const channels = usePush ? ['IN_APP', 'PUSH'] : ['IN_APP'];
  const effectiveRevisionKey =
    revisionKey || `${assignment.id}_${changedFields.join('_')}_${new Date(assignment.updatedAt || Date.now()).getTime()}`;

  let notified = 0;
  let deduplicated = 0;

  for (const studentId of studentIds) {
    const res = await dispatchToUser({
      userId: studentId,
      senderId: actorId,
      type: COHORT_NOTIFICATION_EVENTS.COHORT_ASSIGNMENT_UPDATED,
      eventType: COHORT_NOTIFICATION_EVENTS.COHORT_ASSIGNMENT_UPDATED,
      preferenceCategory: NOTIFICATION_CATEGORIES.COHORT_ASSIGNMENTS,
      category: 'ASSIGNMENT',
      cohortId: group.id,
      actorId,
      targetRecordId: assignment.id,
      title: `Assignment Updated: ${assignment.title}`,
      message: `Your mentor updated the ${readableChanges} for "${assignment.title}" in ${group.name}.`,
      pushTitle: 'Assignment Updated',
      pushPreview: `An assignment in ${group.name} has material updates.`,
      actionUrl: `/student-cohorts?tab=assignments&cohortId=${group.id}&assignmentId=${assignment.id}`,
      channels,
      idempotencyKey: `cohort_assign_upd_${assignment.id}_${effectiveRevisionKey}_${studentId}`,
      metadata: {
        cohortId: group.id,
        assignmentId: assignment.id,
        changedFields,
        revisionKey: effectiveRevisionKey,
      },
    });
    if (res?.deduplicated) deduplicated++;
    else if (!res?.skipped) notified++;
  }

  return { skipped: false, notified, deduplicated, targetCount: studentIds.length };
};

/**
 * Notifies only the owner student when their mentor reviews a shared trade.
 */
const notifyStudentTradeFeedback = async ({
  cohortId,
  actorId,
  actorRole,
  studentId,
  trade,
  feedback,
}) => {
  if (!studentId || !feedback) return null;
  if (cohortId) {
    await assertAuthorizedCohortMentor(cohortId, actorId, actorRole);
    await assertActiveStudentInCohort(cohortId, studentId);
  }

  const isWarning = Boolean(feedback.isViolationWarning);
  return dispatchToUser({
    userId: studentId,
    senderId: actorId,
    type: COHORT_NOTIFICATION_EVENTS.COHORT_TRADE_FEEDBACK_GIVEN,
    eventType: COHORT_NOTIFICATION_EVENTS.COHORT_TRADE_FEEDBACK_GIVEN,
    preferenceCategory: NOTIFICATION_CATEGORIES.COHORT_FEEDBACK,
    category: isWarning ? 'RISK_WARNING' : 'MENTOR_FEEDBACK',
    cohortId: cohortId || null,
    actorId,
    targetRecordId: feedback.id,
    title: isWarning ? 'Mentor Risk Note on Your Trade' : 'New Feedback on Your Trade',
    message: `Your mentor posted ${isWarning ? 'a risk notice' : 'feedback'} on your ${trade?.pair || 'shared'} trade.`,
    pushTitle: isWarning ? 'Mentor Risk Note' : 'New Trade Feedback',
    pushPreview: 'Your mentor left new coaching feedback on your trade.',
    actionUrl: `/student-cohorts?tab=my_reviews${cohortId ? `&cohortId=${cohortId}` : ''}&feedbackId=${feedback.id}`,
    channels: ['IN_APP', 'PUSH'],
    idempotencyKey: `cohort_tfb_${feedback.id}`,
    metadata: {
      cohortId: cohortId || null,
      feedbackId: feedback.id,
      tradeId: trade?.id || feedback.tradeId,
    },
  });
};

/**
 * Notifies only the submitting active student when their mentor reviews an assignment submission.
 */
const notifyStudentAssignmentFeedback = async ({
  cohortId,
  actorId,
  actorRole,
  studentId,
  assignment,
  submission,
}) => {
  if (!cohortId || !studentId || !assignment || !submission) return null;
  await assertAuthorizedCohortMentor(cohortId, actorId, actorRole);
  await assertActiveStudentInCohort(cohortId, studentId);

  const reviewStamp = submission.reviewedAt
    ? new Date(submission.reviewedAt).getTime()
    : Date.now();
  const gradeText = submission.grade ? ` Status: ${submission.status} (${submission.grade}).` : '';

  return dispatchToUser({
    userId: studentId,
    senderId: actorId,
    type: COHORT_NOTIFICATION_EVENTS.COHORT_ASSIGNMENT_FEEDBACK_GIVEN,
    eventType: COHORT_NOTIFICATION_EVENTS.COHORT_ASSIGNMENT_FEEDBACK_GIVEN,
    preferenceCategory: NOTIFICATION_CATEGORIES.COHORT_FEEDBACK,
    category: 'ASSIGNMENT_REVIEW',
    cohortId,
    actorId,
    targetRecordId: submission.id,
    title: `Assignment Feedback: ${assignment.title}`,
    message: `Your mentor reviewed your submission for "${assignment.title}".${gradeText}`,
    pushTitle: 'Assignment Feedback Ready',
    pushPreview: 'Your mentor reviewed your cohort assignment submission.',
    actionUrl: `/student-cohorts?tab=assignments&cohortId=${cohortId}&assignmentId=${assignment.id}`,
    channels: ['IN_APP', 'PUSH'],
    idempotencyKey: `cohort_afb_${submission.id}_${reviewStamp}`,
    metadata: {
      cohortId,
      assignmentId: assignment.id,
      submissionId: submission.id,
    },
  });
};

/**
 * Routes a 1-on-1 direct message notification exclusively to the opposite party inside an active cohort.
 * Never leaks raw private message quotes onto lock screens.
 */
const notifyCohortDirectMessage = async ({
  cohortId,
  actorId,
  actorRole,
  studentId,
  messageRecord,
  senderName = null,
}) => {
  if (!cohortId || !actorId || !studentId || !messageRecord) return null;

  const membership = await assertActiveStudentInCohort(cohortId, studentId);
  const group = membership.mentorGroup;

  const isMentorActor = actorId === group.mentorId;
  if (!isMentorActor && actorId !== studentId && !isStaffRole(actorRole)) {
    const err = new Error('Unauthorized to notify direct message in this cohort.');
    err.statusCode = 403;
    throw err;
  }

  const sendingToStudent = actorId === group.mentorId || (isStaffRole(actorRole) && actorId !== studentId);
  const recipientId = sendingToStudent ? studentId : group.mentorId;
  const eventType = sendingToStudent
    ? COHORT_NOTIFICATION_EVENTS.COHORT_DIRECT_MESSAGE_TO_STUDENT
    : COHORT_NOTIFICATION_EVENTS.COHORT_DIRECT_MESSAGE_TO_MENTOR;

  const firstName = getFirstName(senderName, sendingToStudent ? 'Your mentor' : getFirstName(membership.student?.name));
  const actionUrl = sendingToStudent
    ? `/student-cohorts?tab=chat&cohortId=${cohortId}`
    : `/mentor-workspace?tab=messages&cohortId=${cohortId}&studentId=${studentId}`;

  return dispatchToUser({
    userId: recipientId,
    senderId: actorId,
    type: eventType,
    eventType,
    preferenceCategory: NOTIFICATION_CATEGORIES.COHORT_MESSAGES,
    category: 'MENTOR_UPDATE',
    cohortId,
    actorId,
    targetRecordId: messageRecord.id,
    title: `New Message in ${group.name}`,
    message: `${firstName} sent you a direct message in ${group.name}.`,
    pushTitle: 'Cohort Direct Message',
    pushPreview: `You have a new direct message in ${group.name}.`,
    actionUrl,
    channels: ['IN_APP', 'PUSH'],
    idempotencyKey: `cohort_dm_${messageRecord.id}`,
    metadata: {
      cohortId,
      directMessageId: messageRecord.id,
      studentId: sendingToStudent ? undefined : studentId,
    },
  });
};

/**
 * Notifies active student(s) when a mentor publishes a cohort trade breakdown, lesson resource, or coaching summary.
 * Drafts are strictly suppressed.
 */
const notifyCohortResourceShared = async ({
  cohortId,
  actorId,
  actorRole,
  resourceType = 'TRADE_SHARE',
  resourceId,
  title,
  pair = null,
  status = 'PUBLISHED',
  targetStudentId = null,
  actionUrl = null,
}) => {
  if (!resourceId || String(status || '').toUpperCase() === 'DRAFT') {
    return { skipped: true, reason: 'RESOURCE_IS_DRAFT', notified: 0 };
  }

  const group = await assertAuthorizedCohortMentor(cohortId, actorId, actorRole);
  const isSummary = String(resourceType).toUpperCase() === 'COACHING_SUMMARY';
  const prefCat = isSummary
    ? NOTIFICATION_CATEGORIES.COHORT_FEEDBACK
    : NOTIFICATION_CATEGORIES.COHORT_ANNOUNCEMENTS;

  const studentIds = (
    await getActiveEnrolledStudentIds(cohortId, isSummary ? targetStudentId : null)
  ).filter((id) => id !== actorId);

  let notified = 0;
  let deduplicated = 0;

  for (const studentId of studentIds) {
    const defaultUrl = isSummary
      ? `/student-cohorts?tab=my_reviews&cohortId=${group.id}`
      : `/student-cohorts?tab=trade_shares&shareId=${resourceId}&cohortId=${group.id}`;

    const res = await dispatchToUser({
      userId: studentId,
      senderId: actorId,
      type: COHORT_NOTIFICATION_EVENTS.COHORT_RESOURCE_SHARED,
      eventType: COHORT_NOTIFICATION_EVENTS.COHORT_RESOURCE_SHARED,
      preferenceCategory: prefCat,
      category: isSummary ? 'COACHING_SUMMARY' : 'MENTOR_UPDATE',
      cohortId: group.id,
      actorId,
      targetRecordId: resourceId,
      title:
        title ||
        (isSummary
          ? `New Coaching Summary in ${group.name}`
          : `New Cohort Breakdown: ${pair || 'Setup'}`),
      message: isSummary
        ? `Your mentor delivered a new coaching evaluation summary in ${group.name}.`
        : `Your mentor shared a new ${pair || 'trade'} breakdown with ${group.name}.`,
      pushTitle: isSummary ? 'New Coaching Summary' : 'New Cohort Resource',
      pushPreview: isSummary
        ? `A new coaching summary is ready in ${group.name}.`
        : `A new review breakdown was shared in ${group.name}.`,
      actionUrl: actionUrl || defaultUrl,
      channels: ['IN_APP', 'PUSH'],
      idempotencyKey: `cohort_res_${resourceType}_${resourceId}_${studentId}`,
      metadata: {
        cohortId: group.id,
        resourceType,
        resourceId,
      },
    });
    if (res?.deduplicated) deduplicated++;
    else if (!res?.skipped) notified++;
  }

  return { skipped: false, notified, deduplicated, targetCount: studentIds.length };
};

/**
 * Notifies active enrolled students when the cohort live schedule / session time changes.
 */
const notifyCohortScheduleUpdated = async ({
  cohortId,
  actorId,
  actorRole,
  newSchedule,
  revisionKey = null,
}) => {
  if (!newSchedule || !String(newSchedule).trim()) {
    return { skipped: true, reason: 'NO_SCHEDULE_PROVIDED', notified: 0 };
  }

  const group = await assertAuthorizedCohortMentor(cohortId, actorId, actorRole);
  const studentIds = (await getActiveEnrolledStudentIds(cohortId)).filter(
    (id) => id !== actorId
  );
  const rev = revisionKey || Date.now();

  let notified = 0;
  let deduplicated = 0;

  for (const studentId of studentIds) {
    const res = await dispatchToUser({
      userId: studentId,
      senderId: actorId,
      type: COHORT_NOTIFICATION_EVENTS.COHORT_SCHEDULE_UPDATED,
      eventType: COHORT_NOTIFICATION_EVENTS.COHORT_SCHEDULE_UPDATED,
      preferenceCategory: NOTIFICATION_CATEGORIES.COHORT_ANNOUNCEMENTS,
      category: 'MENTOR_UPDATE',
      cohortId: group.id,
      actorId,
      targetRecordId: group.id,
      title: `Cohort Schedule Updated: ${group.name}`,
      message: `Your mentor updated the session schedule for ${group.name}: ${String(newSchedule).trim()}.`,
      pushTitle: 'Cohort Schedule Updated',
      pushPreview: `Session schedule updated in ${group.name}. Open to view.`,
      actionUrl: `/student-cohorts?tab=overview&cohortId=${group.id}`,
      channels: ['IN_APP', 'PUSH'],
      idempotencyKey: `cohort_sched_${group.id}_${rev}_${studentId}`,
      metadata: {
        cohortId: group.id,
        sessionSchedule: String(newSchedule).trim(),
      },
    });
    if (res?.deduplicated) deduplicated++;
    else if (!res?.skipped) notified++;
  }

  return { skipped: false, notified, deduplicated, targetCount: studentIds.length };
};

/**
 * Informational notice delivered to a student who was removed from a cohort.
 * Does NOT link to restricted cohort feeds/items.
 */
const notifyStudentRemovedFromCohort = async ({
  cohortId,
  actorId,
  actorRole,
  studentId,
  cohortName = 'Academy Cohort',
}) => {
  if (!cohortId || !studentId) return null;
  await assertAuthorizedCohortMentor(cohortId, actorId, actorRole);
  const bucket = Math.floor(Date.now() / 60000);

  return dispatchToUser({
    userId: studentId,
    senderId: actorId,
    type: COHORT_NOTIFICATION_EVENTS.COHORT_STUDENT_REMOVED,
    eventType: COHORT_NOTIFICATION_EVENTS.COHORT_STUDENT_REMOVED,
    preferenceCategory: NOTIFICATION_CATEGORIES.COHORT_ANNOUNCEMENTS,
    category: 'MENTOR_UPDATE',
    cohortId,
    actorId,
    targetRecordId: cohortId,
    title: 'Academy Membership Update',
    message: `Your enrollment in "${cohortName}" has ended. Your personal trading journal and records remain intact.`,
    pushTitle: 'Academy Membership Update',
    pushPreview: 'Your Academy cohort enrollment status changed.',
    actionUrl: '/student-cohorts',
    channels: ['IN_APP'],
    idempotencyKey: `cohort_removed_stu_${cohortId}_${studentId}_${bucket}`,
    metadata: {
      cohortId,
      removedStudentId: studentId,
    },
  });
};

// ==========================================================
// MENTOR COHORT NOTIFICATIONS
// ==========================================================

/**
 * Notifies ONLY the authorized cohort mentor when an active student shares, updates,
 * or withdraws a trade share in the cohort. Never leaks private trade details or balances
 * in browser push previews, and never notifies other students.
 */
const notifyMentorStudentTradeShared = async ({
  cohortId,
  studentId,
  trade,
  shareRecord,
  action = 'SHARED',
  revisionKey = null,
}) => {
  const membership = await assertActiveStudentInCohort(cohortId, studentId);
  const group = membership.mentorGroup;
  const firstName = getFirstName(membership.student?.name);
  const pair = String(trade?.pair || 'trade').toUpperCase();
  const normalizedAction = String(action || 'SHARED').toUpperCase();

  let eventType = COHORT_NOTIFICATION_EVENTS.COHORT_STUDENT_TRADE_SHARED;
  let title = 'New trade shared for review';
  let message = `${firstName} shared a ${pair} trade in ${group.name}.`;
  let pushTitle = 'New trade shared for review';
  let pushPreview = `${firstName} shared a ${pair} trade in ${group.name}.`;

  if (normalizedAction === 'UPDATED') {
    eventType = COHORT_NOTIFICATION_EVENTS.COHORT_STUDENT_TRADE_SHARE_UPDATED;
    title = 'Shared student trade updated';
    message = `${firstName} updated their shared ${pair} trade in ${group.name}.`;
    pushTitle = 'Shared Trade Updated';
    pushPreview = `${firstName} updated a shared ${pair} trade in ${group.name}.`;
  } else if (normalizedAction === 'WITHDRAWN') {
    eventType = COHORT_NOTIFICATION_EVENTS.COHORT_STUDENT_TRADE_SHARE_WITHDRAWN;
    title = 'Shared student trade withdrawn';
    message = `${firstName} withdrew their shared ${pair} trade from ${group.name}.`;
    pushTitle = 'Shared Trade Withdrawn';
    pushPreview = `${firstName} withdrew a shared trade in ${group.name}.`;
  }

  const keySuffix = revisionKey || (normalizedAction === 'SHARED' ? 'shared' : Date.now());
  return dispatchToUser({
    userId: group.mentorId,
    senderId: studentId,
    type: eventType,
    eventType,
    preferenceCategory: NOTIFICATION_CATEGORIES.COHORT_MENTOR_ACTIVITY,
    category: 'MENTOR_UPDATE',
    cohortId: group.id,
    actorId: studentId,
    targetRecordId: shareRecord.id,
    title,
    message,
    pushTitle,
    pushPreview,
    actionUrl: `/mentor-workspace?tab=roster&cohortId=${group.id}&studentId=${studentId}&tradeId=${trade.id}`,
    channels: ['IN_APP', 'PUSH'],
    idempotencyKey: `cohort_stshare_${shareRecord.id}_${normalizedAction}_${keySuffix}`,
    metadata: {
      cohortId: group.id,
      shareId: shareRecord.id,
      studentId,
      tradeId: trade.id,
      pair,
      action: normalizedAction,
    },
  });
};

/**
 * Notifies ONLY the cohort mentor when an active student submits, updates, or withdraws an assignment.
 * Multiple distinct student submissions for the same assignment within 15 minutes are grouped into
 * a single UNREAD in-app summary while preserving each student's individual review deep link.
 */
const notifyMentorAssignmentSubmitted = async ({
  cohortId,
  studentId,
  assignment,
  submission,
  action = 'SUBMITTED',
  revisionKey = null,
}) => {
  const membership = await assertActiveStudentInCohort(cohortId, studentId);
  const group = membership.mentorGroup;
  const firstName = getFirstName(membership.student?.name);
  const normalizedAction = String(action || 'SUBMITTED').toUpperCase();
  const individualUrl = `/mentor-workspace?tab=roster&cohortId=${group.id}&studentId=${studentId}&assignmentId=${assignment.id}&submissionId=${submission.id}`;

  if (normalizedAction === 'WITHDRAWN') {
    const key = revisionKey || `${submission.withdrawnAt ? new Date(submission.withdrawnAt).getTime() : Date.now()}`;
    return dispatchToUser({
      userId: group.mentorId,
      senderId: studentId,
      type: COHORT_NOTIFICATION_EVENTS.COHORT_ASSIGNMENT_SUBMISSION_WITHDRAWN,
      eventType: COHORT_NOTIFICATION_EVENTS.COHORT_ASSIGNMENT_SUBMISSION_WITHDRAWN,
      preferenceCategory: NOTIFICATION_CATEGORIES.COHORT_MENTOR_ACTIVITY,
      category: 'SUBMISSION',
      cohortId: group.id,
      actorId: studentId,
      targetRecordId: submission.id,
      title: 'Assignment Submission Withdrawn',
      message: `${firstName} withdrew their submission for "${assignment.title}" in ${group.name}.`,
      pushTitle: 'Assignment Withdrawn',
      pushPreview: `${firstName} withdrew an assignment submission in ${group.name}.`,
      actionUrl: `/mentor-workspace?tab=roster&cohortId=${group.id}&assignmentId=${assignment.id}`,
      channels: ['IN_APP', 'PUSH'],
      idempotencyKey: `cohort_sub_wd_${submission.id}_${key}`,
      metadata: {
        cohortId: group.id,
        assignmentId: assignment.id,
        submissionId: submission.id,
        studentId,
      },
    });
  }

  if (normalizedAction === 'UPDATED') {
    const key = revisionKey || `${submission.submittedAt ? new Date(submission.submittedAt).getTime() : Date.now()}`;
    return dispatchToUser({
      userId: group.mentorId,
      senderId: studentId,
      type: COHORT_NOTIFICATION_EVENTS.COHORT_ASSIGNMENT_SUBMISSION_UPDATED,
      eventType: COHORT_NOTIFICATION_EVENTS.COHORT_ASSIGNMENT_SUBMISSION_UPDATED,
      preferenceCategory: NOTIFICATION_CATEGORIES.COHORT_MENTOR_ACTIVITY,
      category: 'SUBMISSION',
      cohortId: group.id,
      actorId: studentId,
      targetRecordId: submission.id,
      title: 'Assignment Submission Updated',
      message: `${firstName} updated their submission for "${assignment.title}" in ${group.name}.`,
      pushTitle: 'Assignment Updated by Student',
      pushPreview: `${firstName} updated an assignment submission in ${group.name}.`,
      actionUrl: individualUrl,
      channels: ['IN_APP', 'PUSH'],
      idempotencyKey: `cohort_sub_upd_${submission.id}_${key}`,
      metadata: {
        cohortId: group.id,
        assignmentId: assignment.id,
        submissionId: submission.id,
        studentId,
        submissions: [
          {
            studentId,
            firstName,
            submissionId: submission.id,
            actionUrl: individualUrl,
          },
        ],
      },
    });
  }

  // Group rapid submissions across distinct active students inside 15-minute window
  const effectiveRevKey =
    revisionKey ||
    (submission.submittedAt ? new Date(submission.submittedAt).getTime() : Date.now());
  const windowCutoff = new Date(Date.now() - 15 * 60 * 1000);

  const existingUnreadGroup = await prisma.notification.findFirst({
    where: {
      cohortId: group.id,
      eventType: COHORT_NOTIFICATION_EVENTS.COHORT_ASSIGNMENT_SUBMITTED,
      targetRecordId: assignment.id,
      status: 'SENT',
      createdAt: { gte: windowCutoff },
      recipients: {
        some: {
          userId: group.mentorId,
          status: 'UNREAD',
        },
      },
    },
    orderBy: { createdAt: 'desc' },
    include: {
      recipients: { where: { userId: group.mentorId } },
    },
  });

  const newEntry = {
    studentId,
    firstName,
    submissionId: submission.id,
    actionUrl: individualUrl,
    revisionKey: String(effectiveRevKey),
  };

  if (existingUnreadGroup) {
    const existingMeta =
      existingUnreadGroup.metadata && typeof existingUnreadGroup.metadata === 'object'
        ? existingUnreadGroup.metadata
        : {};
    const prevSubs = Array.isArray(existingMeta.submissions) ? existingMeta.submissions : [];
    const sameExactSubmission = prevSubs.find(
      (s) => s.studentId === studentId && String(s.revisionKey) === String(effectiveRevKey)
    );
    if (sameExactSubmission) {
      return {
        deduplicated: true,
        notification: existingUnreadGroup,
        recipient: existingUnreadGroup.recipients?.[0] || null,
      };
    }

    const filteredPrev = prevSubs.filter((s) => s.studentId !== studentId);
    const mergedSubs = [...filteredPrev, newEntry];
    const namesSummary =
      mergedSubs.length <= 3
        ? mergedSubs.map((s) => s.firstName).join(', ')
        : `${mergedSubs[0].firstName}, ${mergedSubs[1].firstName} and ${mergedSubs.length - 2} other(s)`;

    const updatedNotif = await prisma.notification.update({
      where: { id: existingUnreadGroup.id },
      data: {
        title:
          mergedSubs.length > 1
            ? `${mergedSubs.length} Assignment Submissions in ${group.name}`
            : `Assignment Submitted: ${assignment.title}`,
        message: `${namesSummary} submitted work for "${assignment.title}" in ${group.name}.`,
        actionUrl: `/mentor-workspace?tab=roster&cohortId=${group.id}&assignmentId=${assignment.id}`,
        metadata: {
          ...existingMeta,
          submissions: mergedSubs,
        },
      },
    });

    return {
      deduplicated: false,
      grouped: mergedSubs.length > 1,
      notification: updatedNotif,
      recipient: existingUnreadGroup.recipients?.[0] || null,
    };
  }

  return dispatchToUser({
    userId: group.mentorId,
    senderId: studentId,
    type: COHORT_NOTIFICATION_EVENTS.COHORT_ASSIGNMENT_SUBMITTED,
    eventType: COHORT_NOTIFICATION_EVENTS.COHORT_ASSIGNMENT_SUBMITTED,
    preferenceCategory: NOTIFICATION_CATEGORIES.COHORT_MENTOR_ACTIVITY,
    category: 'SUBMISSION',
    cohortId: group.id,
    actorId: studentId,
    targetRecordId: assignment.id,
    title: `Assignment Submitted: ${assignment.title}`,
    message: `${firstName} submitted work for "${assignment.title}" in ${group.name}.`,
    pushTitle: 'Assignment Submitted',
    pushPreview: `${firstName} submitted an assignment in ${group.name}.`,
    actionUrl: individualUrl,
    channels: ['IN_APP', 'PUSH'],
    idempotencyKey: `cohort_sub_${assignment.id}_${studentId}_${effectiveRevKey}`,
    metadata: {
      cohortId: group.id,
      assignmentId: assignment.id,
      submissionId: submission.id,
      studentId,
      submissions: [newEntry],
    },
  });
};

/**
 * Notifies only the mentor when an active student replies to trade feedback.
 */
const notifyMentorFeedbackReply = async ({
  cohortId,
  studentId,
  trade,
  feedback,
}) => {
  if (!cohortId || !studentId || !feedback) return null;
  const membership = await assertActiveStudentInCohort(cohortId, studentId);
  const group = membership.mentorGroup;
  const firstName = getFirstName(membership.student?.name);
  const replyStamp = feedback.studentRepliedAt
    ? new Date(feedback.studentRepliedAt).getTime()
    : Date.now();

  return dispatchToUser({
    userId: feedback.mentorId || group.mentorId,
    senderId: studentId,
    type: COHORT_NOTIFICATION_EVENTS.COHORT_FEEDBACK_REPLY_RECEIVED,
    eventType: COHORT_NOTIFICATION_EVENTS.COHORT_FEEDBACK_REPLY_RECEIVED,
    preferenceCategory: NOTIFICATION_CATEGORIES.COHORT_FEEDBACK,
    category: 'STUDENT_REPLY',
    cohortId: group.id,
    actorId: studentId,
    targetRecordId: feedback.id,
    title: `${firstName} replied to trade feedback`,
    message: `${firstName} replied to your feedback on ${trade?.pair || 'a trade'} in ${group.name}.`,
    pushTitle: 'Student Feedback Reply',
    pushPreview: `${firstName} replied to your trade feedback in ${group.name}.`,
    actionUrl: `/mentor-workspace?tab=roster&cohortId=${group.id}&studentId=${studentId}&tradeId=${trade?.id || feedback.tradeId}`,
    channels: ['IN_APP', 'PUSH'],
    idempotencyKey: `cohort_fbreply_${feedback.id}_${replyStamp}`,
    metadata: {
      cohortId: group.id,
      feedbackId: feedback.id,
      studentId,
      tradeId: trade?.id || feedback.tradeId,
    },
  });
};

/**
 * Notifies the cohort mentor on student join / invitation accept / leave / removal events.
 */
const notifyMentorRosterEvent = async ({
  cohortId,
  actorId,
  studentId,
  studentName = null,
  eventType = COHORT_NOTIFICATION_EVENTS.COHORT_STUDENT_JOINED,
  eventKey = null,
  cohortGroup = null,
}) => {
  if (!cohortId || !studentId) return null;
  const group =
    cohortGroup ||
    (await prisma.mentorGroup.findUnique({
      where: { id: cohortId },
      select: { id: true, name: true, mentorId: true },
    }));
  if (!group) return null;

  let resolvedStudentName = studentName;
  if (!resolvedStudentName) {
    const stu = await prisma.user.findUnique({
      where: { id: studentId },
      select: { name: true },
    });
    resolvedStudentName = stu?.name || null;
  }
  const firstName = getFirstName(resolvedStudentName, 'A student');
  const normalizedEvent = Object.values(COHORT_NOTIFICATION_EVENTS).includes(eventType)
    ? eventType
    : COHORT_NOTIFICATION_EVENTS.COHORT_STUDENT_JOINED;

  let title = 'New Student Joined Cohort';
  let message = `${firstName} joined "${group.name}".`;
  let pushTitle = 'New Cohort Student';
  let pushPreview = `${firstName} joined ${group.name}.`;

  if (normalizedEvent === COHORT_NOTIFICATION_EVENTS.COHORT_STUDENT_LEFT) {
    title = 'Student Left Cohort';
    message = `${firstName} left the cohort "${group.name}".`;
    pushTitle = 'Cohort Roster Update';
    pushPreview = `${firstName} left ${group.name}.`;
  } else if (normalizedEvent === COHORT_NOTIFICATION_EVENTS.COHORT_STUDENT_REMOVED_BY_ADMIN) {
    title = 'Student Removed From Cohort';
    message = `${firstName} was removed from "${group.name}".`;
    pushTitle = 'Cohort Roster Update';
    pushPreview = `A student was removed from ${group.name}.`;
  }

  const key = eventKey || `${group.id}_${studentId}_${normalizedEvent}_${Math.floor(Date.now() / 60000)}`;
  return dispatchToUser({
    userId: group.mentorId,
    senderId: actorId || studentId,
    type: normalizedEvent,
    eventType: normalizedEvent,
    preferenceCategory: NOTIFICATION_CATEGORIES.COHORT_MENTOR_ACTIVITY,
    category: 'MENTOR_UPDATE',
    cohortId: group.id,
    actorId: actorId || studentId,
    targetRecordId: studentId,
    title,
    message,
    pushTitle,
    pushPreview,
    actionUrl: `/mentor-workspace?tab=roster&cohortId=${group.id}`,
    channels: ['IN_APP', 'PUSH'],
    idempotencyKey: `cohort_roster_${key}`,
    metadata: {
      cohortId: group.id,
      studentId,
      rosterEvent: normalizedEvent,
    },
  });
};

// ==========================================================
// ACADEMY COHORT DISCUSSION NOTIFICATIONS (v1)
// ==========================================================

const notifyCohortDiscussionThreadPublished = async ({
  cohortId,
  actorId,
  actorRole,
  thread,
  actorName = null,
}) => {
  if (!thread || thread.status !== 'PUBLISHED') {
    return { skipped: true, reason: 'THREAD_NOT_PUBLISHED', notified: 0 };
  }

  const group = await assertAuthorizedCohortMentor(cohortId, actorId, actorRole);
  const studentIds = (await getActiveEnrolledStudentIds(cohortId)).filter(
    (id) => id !== actorId
  );

  const isAnnouncement = String(thread.postKind || '').toUpperCase() === 'ANNOUNCEMENT';
  const eventType = isAnnouncement
    ? COHORT_NOTIFICATION_EVENTS.COHORT_DISCUSSION_ANNOUNCEMENT_PUBLISHED
    : COHORT_NOTIFICATION_EVENTS.COHORT_DISCUSSION_THREAD_PUBLISHED;
  const senderLabel = getFirstName(actorName, 'Your mentor');

  let notified = 0;
  let deduplicated = 0;

  for (const studentId of studentIds) {
    const res = await dispatchToUser({
      userId: studentId,
      senderId: actorId,
      type: eventType,
      eventType,
      preferenceCategory: NOTIFICATION_CATEGORIES.COHORT_DISCUSSIONS,
      category: 'COHORT_DISCUSSION',
      cohortId: group.id,
      actorId,
      targetRecordId: thread.id,
      title: isAnnouncement
        ? `${group.name} Discussion Announcement: ${thread.title}`
        : `New Cohort Discussion: ${thread.title}`,
      message: isAnnouncement
        ? `${senderLabel} posted a new announcement in ${group.name} Discussion.`
        : `${senderLabel} started a new discussion thread in ${group.name}: "${thread.title}".`,
      pushTitle: isAnnouncement ? `${group.name} Announcement` : 'New Cohort Discussion',
      pushPreview: isAnnouncement
        ? `Your mentor posted an announcement in ${group.name} Discussion.`
        : `Your mentor published a new discussion post in ${group.name}.`,
      actionUrl: `/student-cohorts?tab=discussion&cohortId=${group.id}&threadId=${thread.id}`,
      channels: ['IN_APP', 'PUSH'],
      idempotencyKey: `cohort_disc_pub_${thread.id}_${studentId}`,
      metadata: {
        cohortId: group.id,
        threadId: thread.id,
        postKind: thread.postKind,
      },
    });
    if (res?.deduplicated) deduplicated++;
    else if (!res?.skipped) notified++;
  }

  return { skipped: false, notified, deduplicated, targetCount: studentIds.length };
};

const notifyCohortDiscussionThreadPinned = async ({
  cohortId,
  actorId,
  actorRole,
  thread,
}) => {
  if (!thread || !thread.isPinned || thread.status !== 'PUBLISHED') {
    return { skipped: true, reason: 'THREAD_NOT_PINNED', notified: 0 };
  }

  const group = await assertAuthorizedCohortMentor(cohortId, actorId, actorRole);
  const studentIds = (await getActiveEnrolledStudentIds(cohortId)).filter(
    (id) => id !== actorId
  );
  const pinStamp = thread.pinnedAt ? new Date(thread.pinnedAt).getTime() : Math.floor(Date.now() / 60000);

  let notified = 0;
  let deduplicated = 0;

  for (const studentId of studentIds) {
    const res = await dispatchToUser({
      userId: studentId,
      senderId: actorId,
      type: COHORT_NOTIFICATION_EVENTS.COHORT_DISCUSSION_THREAD_PINNED,
      eventType: COHORT_NOTIFICATION_EVENTS.COHORT_DISCUSSION_THREAD_PINNED,
      preferenceCategory: NOTIFICATION_CATEGORIES.COHORT_DISCUSSIONS,
      category: 'COHORT_DISCUSSION',
      cohortId: group.id,
      actorId,
      targetRecordId: thread.id,
      title: `Pinned in ${group.name}: ${thread.title}`,
      message: `Your mentor pinned a discussion post in ${group.name}.`,
      pushTitle: 'Pinned Cohort Post',
      pushPreview: `A post was pinned in ${group.name} Discussion.`,
      actionUrl: `/student-cohorts?tab=discussion&cohortId=${group.id}&threadId=${thread.id}`,
      channels: ['IN_APP', 'PUSH'],
      idempotencyKey: `cohort_disc_pin_${thread.id}_${pinStamp}_${studentId}`,
      metadata: {
        cohortId: group.id,
        threadId: thread.id,
      },
    });
    if (res?.deduplicated) deduplicated++;
    else if (!res?.skipped) notified++;
  }

  return { skipped: false, notified, deduplicated };
};

const notifyCohortDiscussionRepliesEnabled = async ({
  cohortId,
  actorId,
  actorRole,
  thread,
  revisionKey = null,
}) => {
  if (!thread || !thread.repliesEnabled || thread.status !== 'PUBLISHED') {
    return { skipped: true, reason: 'REPLIES_NOT_ENABLED', notified: 0 };
  }

  const group = await assertAuthorizedCohortMentor(cohortId, actorId, actorRole);
  const studentIds = (await getActiveEnrolledStudentIds(cohortId)).filter(
    (id) => id !== actorId
  );
  const rev = revisionKey || (thread.updatedAt ? new Date(thread.updatedAt).getTime() : Math.floor(Date.now() / 60000));

  let notified = 0;
  let deduplicated = 0;

  for (const studentId of studentIds) {
    const res = await dispatchToUser({
      userId: studentId,
      senderId: actorId,
      type: COHORT_NOTIFICATION_EVENTS.COHORT_DISCUSSION_REPLIES_ENABLED,
      eventType: COHORT_NOTIFICATION_EVENTS.COHORT_DISCUSSION_REPLIES_ENABLED,
      preferenceCategory: NOTIFICATION_CATEGORIES.COHORT_DISCUSSIONS,
      category: 'COHORT_DISCUSSION',
      cohortId: group.id,
      actorId,
      targetRecordId: thread.id,
      title: `Replies Enabled: ${thread.title}`,
      message: `Your mentor opened replies on "${thread.title}" in ${group.name}.`,
      pushTitle: 'Discussion Replies Open',
      pushPreview: `Replies are now open on a post in ${group.name}.`,
      actionUrl: `/student-cohorts?tab=discussion&cohortId=${group.id}&threadId=${thread.id}`,
      channels: ['IN_APP', 'PUSH'],
      idempotencyKey: `cohort_disc_rep_on_${thread.id}_${rev}_${studentId}`,
      metadata: {
        cohortId: group.id,
        threadId: thread.id,
      },
    });
    if (res?.deduplicated) deduplicated++;
    else if (!res?.skipped) notified++;
  }

  return { skipped: false, notified, deduplicated };
};

const notifyCohortDiscussionThreadUpdated = async ({
  cohortId,
  actorId,
  actorRole,
  thread,
  revisionKey,
}) => {
  if (!thread || thread.status !== 'PUBLISHED') {
    return { skipped: true, reason: 'THREAD_NOT_PUBLISHED', notified: 0 };
  }

  const group = await assertAuthorizedCohortMentor(cohortId, actorId, actorRole);
  const studentIds = (await getActiveEnrolledStudentIds(cohortId)).filter(
    (id) => id !== actorId
  );
  const effectiveRev = revisionKey || `${thread.id}_${Date.now()}`;

  let notified = 0;
  let deduplicated = 0;

  for (const studentId of studentIds) {
    const res = await dispatchToUser({
      userId: studentId,
      senderId: actorId,
      type: COHORT_NOTIFICATION_EVENTS.COHORT_DISCUSSION_THREAD_UPDATED,
      eventType: COHORT_NOTIFICATION_EVENTS.COHORT_DISCUSSION_THREAD_UPDATED,
      preferenceCategory: NOTIFICATION_CATEGORIES.COHORT_DISCUSSIONS,
      category: 'COHORT_DISCUSSION',
      cohortId: group.id,
      actorId,
      targetRecordId: thread.id,
      title: `Discussion Updated: ${thread.title}`,
      message: `Your mentor updated the post "${thread.title}" in ${group.name}.`,
      pushTitle: 'Cohort Discussion Updated',
      pushPreview: `A published discussion post in ${group.name} was updated.`,
      actionUrl: `/student-cohorts?tab=discussion&cohortId=${group.id}&threadId=${thread.id}`,
      channels: ['IN_APP', 'PUSH'],
      idempotencyKey: `cohort_disc_upd_${thread.id}_${effectiveRev}_${studentId}`,
      metadata: {
        cohortId: group.id,
        threadId: thread.id,
        revisionKey: effectiveRev,
      },
    });
    if (res?.deduplicated) deduplicated++;
    else if (!res?.skipped) notified++;
  }

  return { skipped: false, notified, deduplicated };
};

/**
 * Targeted reply notifications — NEVER notifies the entire cohort for a student reply.
 * - Mentor reply targets the replied student's comment (or student thread author).
 * - Student reply targets the cohort mentor (and original student thread author if distinct).
 */
const notifyCohortDiscussionReply = async ({
  cohortId,
  replyActorId,
  actorName = null,
  thread,
  reply,
  parentReply = null,
}) => {
  if (!thread || thread.status !== 'PUBLISHED' || !reply || reply.status !== 'PUBLISHED') {
    return { skipped: true, reason: 'CONTENT_NOT_PUBLISHED', notified: 0 };
  }

  const group = await prisma.mentorGroup.findUnique({
    where: { id: cohortId },
    select: { id: true, name: true, mentorId: true },
  });
  if (!group) return { skipped: true, reason: 'COHORT_NOT_FOUND', notified: 0 };

  let notified = 0;
  let deduplicated = 0;
  const senderLabel = getFirstName(actorName, 'Cohort participant');

  if (replyActorId === group.mentorId || isStaffRole(reply.authorRole)) {
    const candidateStudentIds = new Set();
    if (parentReply?.authorId && parentReply.authorId !== group.mentorId && parentReply.authorId !== replyActorId) {
      candidateStudentIds.add(parentReply.authorId);
    } else if (thread.authorId && thread.authorId !== group.mentorId && thread.authorId !== replyActorId) {
      candidateStudentIds.add(thread.authorId);
    }

    for (const studentId of candidateStudentIds) {
      const activeIds = await getActiveEnrolledStudentIds(cohortId, studentId);
      if (!activeIds.includes(studentId)) continue;

      const res = await dispatchToUser({
        userId: studentId,
        senderId: replyActorId,
        type: COHORT_NOTIFICATION_EVENTS.COHORT_DISCUSSION_MENTOR_REPLIED,
        eventType: COHORT_NOTIFICATION_EVENTS.COHORT_DISCUSSION_MENTOR_REPLIED,
        preferenceCategory: NOTIFICATION_CATEGORIES.COHORT_DISCUSSIONS,
        category: 'COHORT_DISCUSSION',
        cohortId: group.id,
        actorId: replyActorId,
        targetRecordId: reply.id,
        title: `Mentor Replied in ${group.name}`,
        message: `${getFirstName(actorName, 'Your mentor')} replied to your comment on "${thread.title}".`,
        pushTitle: 'Mentor Reply in Discussion',
        pushPreview: `Your mentor replied to your comment in ${group.name}.`,
        actionUrl: `/student-cohorts?tab=discussion&cohortId=${group.id}&threadId=${thread.id}&replyId=${reply.id}`,
        channels: ['IN_APP', 'PUSH'],
        idempotencyKey: `cohort_disc_mreply_${reply.id}_${studentId}`,
        metadata: {
          cohortId: group.id,
          threadId: thread.id,
          replyId: reply.id,
        },
      });
      if (res?.deduplicated) deduplicated++;
      else if (!res?.skipped) notified++;
    }

    return { skipped: false, notified, deduplicated };
  }

  // Student reply: validate active membership strictly
  await assertActiveStudentInCohort(cohortId, replyActorId);

  // 1. Notify cohort mentor
  const mentorRes = await dispatchToUser({
    userId: group.mentorId,
    senderId: replyActorId,
    type: COHORT_NOTIFICATION_EVENTS.COHORT_DISCUSSION_STUDENT_REPLIED,
    eventType: COHORT_NOTIFICATION_EVENTS.COHORT_DISCUSSION_STUDENT_REPLIED,
    preferenceCategory: NOTIFICATION_CATEGORIES.COHORT_DISCUSSIONS,
    category: 'COHORT_DISCUSSION',
    cohortId: group.id,
    actorId: replyActorId,
    targetRecordId: reply.id,
    title: `New Reply in ${group.name}`,
    message: `${senderLabel} replied to "${thread.title}".`,
    pushTitle: 'Cohort Discussion Reply',
    pushPreview: `${senderLabel} replied in ${group.name} discussion.`,
    actionUrl: `/mentor-workspace?tab=discussion&cohortId=${group.id}&threadId=${thread.id}&replyId=${reply.id}`,
    channels: ['IN_APP', 'PUSH'],
    idempotencyKey: `cohort_disc_sreply_${reply.id}_${group.mentorId}`,
    metadata: {
      cohortId: group.id,
      threadId: thread.id,
      replyId: reply.id,
      studentId: replyActorId,
    },
  });
  if (mentorRes?.deduplicated) deduplicated++;
  else if (!mentorRes?.skipped) notified++;

  // 2. If original thread was started by another active student, notify ONLY that author
  if (
    thread.authorId &&
    thread.authorId !== group.mentorId &&
    thread.authorId !== replyActorId
  ) {
    const activeAuthor = await getActiveEnrolledStudentIds(cohortId, thread.authorId);
    if (activeAuthor.includes(thread.authorId)) {
      const authorRes = await dispatchToUser({
        userId: thread.authorId,
        senderId: replyActorId,
        type: COHORT_NOTIFICATION_EVENTS.COHORT_DISCUSSION_STUDENT_REPLIED,
        eventType: COHORT_NOTIFICATION_EVENTS.COHORT_DISCUSSION_STUDENT_REPLIED,
        preferenceCategory: NOTIFICATION_CATEGORIES.COHORT_DISCUSSIONS,
        category: 'COHORT_DISCUSSION',
        cohortId: group.id,
        actorId: replyActorId,
        targetRecordId: reply.id,
        title: `New Reply on Your Post in ${group.name}`,
        message: `${senderLabel} replied on your discussion post "${thread.title}".`,
        pushTitle: 'Reply on Your Post',
        pushPreview: `A cohort member replied to your discussion post in ${group.name}.`,
        actionUrl: `/student-cohorts?tab=discussion&cohortId=${group.id}&threadId=${thread.id}&replyId=${reply.id}`,
        channels: ['IN_APP', 'PUSH'],
        idempotencyKey: `cohort_disc_sreply_${reply.id}_${thread.authorId}`,
        metadata: {
          cohortId: group.id,
          threadId: thread.id,
          replyId: reply.id,
        },
      });
      if (authorRes?.deduplicated) deduplicated++;
      else if (!authorRes?.skipped) notified++;
    }
  }

  return { skipped: false, notified, deduplicated };
};

const notifyMentorStudentDiscussionThread = async ({
  cohortId,
  studentId,
  thread,
}) => {
  if (!thread || !['PUBLISHED', 'PENDING_REVIEW'].includes(thread.status)) {
    return { skipped: true, reason: 'THREAD_NOT_ACTIONABLE', notified: 0 };
  }

  const membership = await assertActiveStudentInCohort(cohortId, studentId);
  const group = membership.mentorGroup;
  const firstName = getFirstName(membership.student?.name);
  const isPending = thread.status === 'PENDING_REVIEW';
  const eventType = isPending
    ? COHORT_NOTIFICATION_EVENTS.COHORT_DISCUSSION_STUDENT_THREAD_PENDING
    : COHORT_NOTIFICATION_EVENTS.COHORT_DISCUSSION_STUDENT_THREAD_CREATED;

  return dispatchToUser({
    userId: group.mentorId,
    senderId: studentId,
    type: eventType,
    eventType,
    preferenceCategory: NOTIFICATION_CATEGORIES.COHORT_DISCUSSIONS,
    category: 'COHORT_DISCUSSION',
    cohortId: group.id,
    actorId: studentId,
    targetRecordId: thread.id,
    title: isPending
      ? `Post Pending Review in ${group.name}`
      : `New Student Discussion Post in ${group.name}`,
    message: isPending
      ? `${firstName} submitted a discussion post ("${thread.title}") awaiting your approval.`
      : `${firstName} created a discussion post in ${group.name}: "${thread.title}".`,
    pushTitle: isPending ? 'Discussion Post Needs Review' : 'New Student Discussion Post',
    pushPreview: isPending
      ? `${firstName} submitted a post awaiting moderation in ${group.name}.`
      : `${firstName} started a discussion topic in ${group.name}.`,
    actionUrl: `/mentor-workspace?tab=discussion&cohortId=${group.id}&threadId=${thread.id}`,
    channels: ['IN_APP', 'PUSH'],
    idempotencyKey: `cohort_disc_st_thread_${thread.id}_${thread.status}`,
    metadata: {
      cohortId: group.id,
      threadId: thread.id,
      studentId,
      status: thread.status,
    },
  });
};

const notifyStudentDiscussionPostModerated = async ({
  cohortId,
  actorId,
  targetStudentId,
  threadId = null,
  cohortName,
  actionLabel,
  message,
  eventKey,
}) => {
  if (!targetStudentId) return null;
  const activeIds = await getActiveEnrolledStudentIds(cohortId, targetStudentId);
  if (!activeIds.includes(targetStudentId)) {
    return { skipped: true, reason: 'STUDENT_NOT_ACTIVE', notified: 0 };
  }

  return dispatchToUser({
    userId: targetStudentId,
    senderId: actorId,
    type: COHORT_NOTIFICATION_EVENTS.COHORT_DISCUSSION_POST_MODERATED,
    eventType: COHORT_NOTIFICATION_EVENTS.COHORT_DISCUSSION_POST_MODERATED,
    preferenceCategory: NOTIFICATION_CATEGORIES.COHORT_DISCUSSIONS,
    category: 'COHORT_DISCUSSION',
    cohortId,
    actorId,
    targetRecordId: threadId || cohortId,
    title: `${cohortName || 'Cohort'} Moderation Notice: ${actionLabel}`,
    message,
    pushTitle: 'Cohort Discussion Update',
    pushPreview: 'A moderation update occurred on your discussion activity.',
    actionUrl: threadId
      ? `/student-cohorts?tab=discussion&cohortId=${cohortId}&threadId=${threadId}`
      : `/student-cohorts?tab=discussion&cohortId=${cohortId}`,
    channels: ['IN_APP'],
    idempotencyKey: `cohort_disc_mod_${eventKey}_${targetStudentId}`,
    metadata: {
      cohortId,
      threadId,
      affectedStudentId: targetStudentId,
    },
  });
};

const notifyMentorDiscussionReport = async ({
  cohortId,
  reporterId,
  report,
}) => {
  if (!report?.id) return null;
  const membership = await assertActiveStudentInCohort(cohortId, reporterId);
  const group = membership.mentorGroup;

  return dispatchToUser({
    userId: group.mentorId,
    senderId: reporterId,
    type: COHORT_NOTIFICATION_EVENTS.COHORT_DISCUSSION_CONTENT_REPORTED,
    eventType: COHORT_NOTIFICATION_EVENTS.COHORT_DISCUSSION_CONTENT_REPORTED,
    preferenceCategory: NOTIFICATION_CATEGORIES.COHORT_DISCUSSIONS,
    category: 'COHORT_DISCUSSION',
    cohortId: group.id,
    actorId: reporterId,
    targetRecordId: report.id,
    title: `Discussion Content Reported (${group.name})`,
    message: `A member reported a ${String(report.targetType || 'post').toLowerCase()} for ${String(report.reason || 'review').toLowerCase().replace(/_/g, ' ')}.`,
    pushTitle: 'Content Report in Cohort',
    pushPreview: `A discussion item was reported in ${group.name}.`,
    actionUrl: `/mentor-workspace?tab=discussion&cohortId=${group.id}&subTab=reports&reportId=${report.id}`,
    channels: ['IN_APP', 'PUSH'],
    idempotencyKey: `cohort_disc_report_${report.id}`,
    metadata: {
      cohortId: group.id,
      reportId: report.id,
      threadId: report.threadId || null,
      replyId: report.replyId || null,
    },
  });
};

module.exports = {
  COHORT_NOTIFICATION_EVENTS,
  getFirstName,
  assertAuthorizedCohortMentor,
  getActiveEnrolledStudentIds,
  assertActiveStudentInCohort,
  notifyCohortAnnouncementPublished,
  notifyCohortAssignmentPublished,
  notifyCohortAssignmentUpdated,
  notifyStudentTradeFeedback,
  notifyStudentAssignmentFeedback,
  notifyCohortDirectMessage,
  notifyCohortResourceShared,
  notifyCohortScheduleUpdated,
  notifyStudentRemovedFromCohort,
  notifyMentorStudentTradeShared,
  notifyMentorAssignmentSubmitted,
  notifyMentorFeedbackReply,
  notifyMentorRosterEvent,
  notifyCohortDiscussionThreadPublished,
  notifyCohortDiscussionThreadPinned,
  notifyCohortDiscussionRepliesEnabled,
  notifyCohortDiscussionThreadUpdated,
  notifyCohortDiscussionReply,
  notifyMentorStudentDiscussionThread,
  notifyStudentDiscussionPostModerated,
  notifyMentorDiscussionReport,
};
