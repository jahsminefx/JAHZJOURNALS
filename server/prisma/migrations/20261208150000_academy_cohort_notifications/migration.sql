-- Migration: Academy Cohort Notifications & Student Trade Sharing

ALTER TABLE "Notification" ADD COLUMN IF NOT EXISTS "cohortId" TEXT;
ALTER TABLE "Notification" ADD COLUMN IF NOT EXISTS "actorId" TEXT;
ALTER TABLE "Notification" ADD COLUMN IF NOT EXISTS "eventType" TEXT;
ALTER TABLE "Notification" ADD COLUMN IF NOT EXISTS "targetRecordId" TEXT;

CREATE INDEX IF NOT EXISTS "Notification_cohortId_eventType_createdAt_idx"
  ON "Notification"("cohortId", "eventType", "createdAt");

ALTER TABLE "MentorGroup" ADD COLUMN IF NOT EXISTS "sessionSchedule" TEXT;

ALTER TABLE "MentorAssignment" ADD COLUMN IF NOT EXISTS "attachments" JSONB;
ALTER TABLE "MentorAssignment" ADD COLUMN IF NOT EXISTS "publishedAt" TIMESTAMP(3);
ALTER TABLE "MentorAssignment" ADD COLUMN IF NOT EXISTS "notifyPushOnUpdate" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "MentorAssignmentSubmission" ADD COLUMN IF NOT EXISTS "withdrawnAt" TIMESTAMP(3);

CREATE TABLE IF NOT EXISTS "StudentTradeShare" (
  "id" TEXT NOT NULL,
  "mentorGroupId" TEXT NOT NULL,
  "mentorId" TEXT NOT NULL,
  "studentId" TEXT NOT NULL,
  "tradeId" TEXT NOT NULL,
  "note" TEXT,
  "status" TEXT NOT NULL DEFAULT 'SHARED',
  "sharedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "withdrawnAt" TIMESTAMP(3),
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "StudentTradeShare_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "StudentTradeShare_mentorGroupId_tradeId_key"
  ON "StudentTradeShare"("mentorGroupId", "tradeId");
CREATE INDEX IF NOT EXISTS "StudentTradeShare_mentorGroupId_status_idx"
  ON "StudentTradeShare"("mentorGroupId", "status");
CREATE INDEX IF NOT EXISTS "StudentTradeShare_mentorId_status_idx"
  ON "StudentTradeShare"("mentorId", "status");
CREATE INDEX IF NOT EXISTS "StudentTradeShare_studentId_idx"
  ON "StudentTradeShare"("studentId");

DO $$ BEGIN
  ALTER TABLE "StudentTradeShare"
    ADD CONSTRAINT "StudentTradeShare_mentorGroupId_fkey"
    FOREIGN KEY ("mentorGroupId") REFERENCES "MentorGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "StudentTradeShare"
    ADD CONSTRAINT "StudentTradeShare_mentorId_fkey"
    FOREIGN KEY ("mentorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "StudentTradeShare"
    ADD CONSTRAINT "StudentTradeShare_studentId_fkey"
    FOREIGN KEY ("studentId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "StudentTradeShare"
    ADD CONSTRAINT "StudentTradeShare_tradeId_fkey"
    FOREIGN KEY ("tradeId") REFERENCES "Trade"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
