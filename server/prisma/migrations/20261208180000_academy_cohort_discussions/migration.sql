-- Additive & idempotent migration for Academy Cohort Discussions (v1)

ALTER TABLE "MentorGroup"
  ADD COLUMN IF NOT EXISTS "discussionEnabled" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "discussionMode" TEXT NOT NULL DEFAULT 'MENTOR_LED_DISCUSSION',
  ADD COLUMN IF NOT EXISTS "discussionRequireApproval" BOOLEAN NOT NULL DEFAULT true;

CREATE TABLE IF NOT EXISTS "CohortDiscussionThread" (
  "id" TEXT NOT NULL,
  "mentorGroupId" TEXT NOT NULL,
  "authorId" TEXT NOT NULL,
  "authorRole" TEXT NOT NULL,
  "postKind" TEXT NOT NULL DEFAULT 'DISCUSSION',
  "title" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PUBLISHED',
  "repliesEnabled" BOOLEAN NOT NULL DEFAULT true,
  "isPinned" BOOLEAN NOT NULL DEFAULT false,
  "pinnedAt" TIMESTAMP(3),
  "pinnedById" TEXT,
  "isLocked" BOOLEAN NOT NULL DEFAULT false,
  "lockedAt" TIMESTAMP(3),
  "lockedById" TEXT,
  "publishedAt" TIMESTAMP(3),
  "hiddenAt" TIMESTAMP(3),
  "hiddenById" TEXT,
  "hiddenReason" TEXT,
  "deletedAt" TIMESTAMP(3),
  "deletedById" TEXT,
  "deleteReason" TEXT,
  "reviewedAt" TIMESTAMP(3),
  "reviewedById" TEXT,
  "editedAt" TIMESTAMP(3),
  "immutableContext" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CohortDiscussionThread_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "CohortDiscussionReply" (
  "id" TEXT NOT NULL,
  "mentorGroupId" TEXT NOT NULL,
  "threadId" TEXT NOT NULL,
  "parentReplyId" TEXT,
  "authorId" TEXT NOT NULL,
  "authorRole" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PUBLISHED',
  "hiddenAt" TIMESTAMP(3),
  "hiddenById" TEXT,
  "hiddenReason" TEXT,
  "deletedAt" TIMESTAMP(3),
  "deletedById" TEXT,
  "deleteReason" TEXT,
  "editedAt" TIMESTAMP(3),
  "immutableContext" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CohortDiscussionReply_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "CohortDiscussionReport" (
  "id" TEXT NOT NULL,
  "mentorGroupId" TEXT NOT NULL,
  "reporterId" TEXT NOT NULL,
  "targetType" TEXT NOT NULL,
  "threadId" TEXT,
  "replyId" TEXT,
  "reason" TEXT NOT NULL,
  "details" TEXT,
  "status" TEXT NOT NULL DEFAULT 'OPEN',
  "resolvedById" TEXT,
  "resolvedAt" TIMESTAMP(3),
  "resolutionNote" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CohortDiscussionReport_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "CohortDiscussionModerationAction" (
  "id" TEXT NOT NULL,
  "mentorGroupId" TEXT NOT NULL,
  "actorId" TEXT NOT NULL,
  "actorRole" TEXT NOT NULL,
  "actionType" TEXT NOT NULL,
  "targetType" TEXT NOT NULL,
  "targetId" TEXT NOT NULL,
  "targetUserId" TEXT,
  "reason" TEXT,
  "metadata" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CohortDiscussionModerationAction_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "CohortDiscussionMute" (
  "id" TEXT NOT NULL,
  "mentorGroupId" TEXT NOT NULL,
  "studentId" TEXT NOT NULL,
  "mutedById" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3),
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "unmutedAt" TIMESTAMP(3),
  "unmutedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CohortDiscussionMute_pkey" PRIMARY KEY ("id")
);

-- Indexes
CREATE INDEX IF NOT EXISTS "CohortDiscussionThread_mentorGroupId_status_isPinned_publishedAt_idx"
  ON "CohortDiscussionThread"("mentorGroupId", "status", "isPinned", "publishedAt");
CREATE INDEX IF NOT EXISTS "CohortDiscussionThread_mentorGroupId_status_createdAt_idx"
  ON "CohortDiscussionThread"("mentorGroupId", "status", "createdAt");
CREATE INDEX IF NOT EXISTS "CohortDiscussionThread_authorId_idx"
  ON "CohortDiscussionThread"("authorId");

CREATE INDEX IF NOT EXISTS "CohortDiscussionReply_threadId_status_createdAt_idx"
  ON "CohortDiscussionReply"("threadId", "status", "createdAt");
CREATE INDEX IF NOT EXISTS "CohortDiscussionReply_mentorGroupId_status_idx"
  ON "CohortDiscussionReply"("mentorGroupId", "status");
CREATE INDEX IF NOT EXISTS "CohortDiscussionReply_authorId_idx"
  ON "CohortDiscussionReply"("authorId");

CREATE INDEX IF NOT EXISTS "CohortDiscussionReport_mentorGroupId_status_createdAt_idx"
  ON "CohortDiscussionReport"("mentorGroupId", "status", "createdAt");
CREATE INDEX IF NOT EXISTS "CohortDiscussionReport_reporterId_idx"
  ON "CohortDiscussionReport"("reporterId");
CREATE INDEX IF NOT EXISTS "CohortDiscussionReport_threadId_idx"
  ON "CohortDiscussionReport"("threadId");
CREATE INDEX IF NOT EXISTS "CohortDiscussionReport_replyId_idx"
  ON "CohortDiscussionReport"("replyId");

CREATE INDEX IF NOT EXISTS "CohortDiscussionModerationAction_mentorGroupId_createdAt_idx"
  ON "CohortDiscussionModerationAction"("mentorGroupId", "createdAt");
CREATE INDEX IF NOT EXISTS "CohortDiscussionModerationAction_actorId_idx"
  ON "CohortDiscussionModerationAction"("actorId");
CREATE INDEX IF NOT EXISTS "CohortDiscussionModerationAction_targetUserId_idx"
  ON "CohortDiscussionModerationAction"("targetUserId");

CREATE UNIQUE INDEX IF NOT EXISTS "CohortDiscussionMute_mentorGroupId_studentId_key"
  ON "CohortDiscussionMute"("mentorGroupId", "studentId");
CREATE INDEX IF NOT EXISTS "CohortDiscussionMute_mentorGroupId_isActive_expiresAt_idx"
  ON "CohortDiscussionMute"("mentorGroupId", "isActive", "expiresAt");

-- Foreign keys (idempotent guards)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CohortDiscussionThread_mentorGroupId_fkey') THEN
    ALTER TABLE "CohortDiscussionThread" ADD CONSTRAINT "CohortDiscussionThread_mentorGroupId_fkey"
      FOREIGN KEY ("mentorGroupId") REFERENCES "MentorGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CohortDiscussionThread_authorId_fkey') THEN
    ALTER TABLE "CohortDiscussionThread" ADD CONSTRAINT "CohortDiscussionThread_authorId_fkey"
      FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CohortDiscussionReply_mentorGroupId_fkey') THEN
    ALTER TABLE "CohortDiscussionReply" ADD CONSTRAINT "CohortDiscussionReply_mentorGroupId_fkey"
      FOREIGN KEY ("mentorGroupId") REFERENCES "MentorGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CohortDiscussionReply_threadId_fkey') THEN
    ALTER TABLE "CohortDiscussionReply" ADD CONSTRAINT "CohortDiscussionReply_threadId_fkey"
      FOREIGN KEY ("threadId") REFERENCES "CohortDiscussionThread"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CohortDiscussionReply_parentReplyId_fkey') THEN
    ALTER TABLE "CohortDiscussionReply" ADD CONSTRAINT "CohortDiscussionReply_parentReplyId_fkey"
      FOREIGN KEY ("parentReplyId") REFERENCES "CohortDiscussionReply"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CohortDiscussionReply_authorId_fkey') THEN
    ALTER TABLE "CohortDiscussionReply" ADD CONSTRAINT "CohortDiscussionReply_authorId_fkey"
      FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CohortDiscussionReport_mentorGroupId_fkey') THEN
    ALTER TABLE "CohortDiscussionReport" ADD CONSTRAINT "CohortDiscussionReport_mentorGroupId_fkey"
      FOREIGN KEY ("mentorGroupId") REFERENCES "MentorGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CohortDiscussionReport_reporterId_fkey') THEN
    ALTER TABLE "CohortDiscussionReport" ADD CONSTRAINT "CohortDiscussionReport_reporterId_fkey"
      FOREIGN KEY ("reporterId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CohortDiscussionReport_threadId_fkey') THEN
    ALTER TABLE "CohortDiscussionReport" ADD CONSTRAINT "CohortDiscussionReport_threadId_fkey"
      FOREIGN KEY ("threadId") REFERENCES "CohortDiscussionThread"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CohortDiscussionReport_replyId_fkey') THEN
    ALTER TABLE "CohortDiscussionReport" ADD CONSTRAINT "CohortDiscussionReport_replyId_fkey"
      FOREIGN KEY ("replyId") REFERENCES "CohortDiscussionReply"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CohortDiscussionReport_resolvedById_fkey') THEN
    ALTER TABLE "CohortDiscussionReport" ADD CONSTRAINT "CohortDiscussionReport_resolvedById_fkey"
      FOREIGN KEY ("resolvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CohortDiscussionModerationAction_mentorGroupId_fkey') THEN
    ALTER TABLE "CohortDiscussionModerationAction" ADD CONSTRAINT "CohortDiscussionModerationAction_mentorGroupId_fkey"
      FOREIGN KEY ("mentorGroupId") REFERENCES "MentorGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CohortDiscussionModerationAction_actorId_fkey') THEN
    ALTER TABLE "CohortDiscussionModerationAction" ADD CONSTRAINT "CohortDiscussionModerationAction_actorId_fkey"
      FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CohortDiscussionModerationAction_targetUserId_fkey') THEN
    ALTER TABLE "CohortDiscussionModerationAction" ADD CONSTRAINT "CohortDiscussionModerationAction_targetUserId_fkey"
      FOREIGN KEY ("targetUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CohortDiscussionMute_mentorGroupId_fkey') THEN
    ALTER TABLE "CohortDiscussionMute" ADD CONSTRAINT "CohortDiscussionMute_mentorGroupId_fkey"
      FOREIGN KEY ("mentorGroupId") REFERENCES "MentorGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CohortDiscussionMute_studentId_fkey') THEN
    ALTER TABLE "CohortDiscussionMute" ADD CONSTRAINT "CohortDiscussionMute_studentId_fkey"
      FOREIGN KEY ("studentId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CohortDiscussionMute_mutedById_fkey') THEN
    ALTER TABLE "CohortDiscussionMute" ADD CONSTRAINT "CohortDiscussionMute_mutedById_fkey"
      FOREIGN KEY ("mutedById") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
