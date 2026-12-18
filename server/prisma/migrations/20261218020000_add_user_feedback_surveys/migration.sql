-- CreateEnum FeedbackSurveyType (idempotent)
DO $$ BEGIN
    CREATE TYPE "FeedbackSurveyType" AS ENUM ('NEW_USER', 'INACTIVE_USER');
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

-- CreateEnum FeedbackSurveyStateStatus (idempotent)
DO $$ BEGIN
    CREATE TYPE "FeedbackSurveyStateStatus" AS ENUM ('PENDING', 'SNOOZED', 'COMPLETED', 'DISMISSED');
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

-- CreateEnum FeedbackSurveyReviewStatus (idempotent)
DO $$ BEGIN
    CREATE TYPE "FeedbackSurveyReviewStatus" AS ENUM ('NEW', 'REVIEWED', 'ACTIONED', 'ARCHIVED');
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

-- CreateTable UserSurveyState (idempotent)
CREATE TABLE IF NOT EXISTS "UserSurveyState" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "surveyType" "FeedbackSurveyType" NOT NULL,
    "status" "FeedbackSurveyStateStatus" NOT NULL DEFAULT 'PENDING',
    "snoozedUntil" TIMESTAMP(3),
    "snoozeCount" INTEGER NOT NULL DEFAULT 0,
    "firstPromptedAt" TIMESTAMP(3),
    "lastPromptedAt" TIMESTAMP(3),
    "inviteNotificationAt" TIMESTAMP(3),
    "inviteEmailSentAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "dismissedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UserSurveyState_pkey" PRIMARY KEY ("id")
);

-- CreateTable FeedbackSurveyResponse (idempotent)
CREATE TABLE IF NOT EXISTS "FeedbackSurveyResponse" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "surveyType" "FeedbackSurveyType" NOT NULL,
    "answers" JSONB NOT NULL,
    "primaryGoal" TEXT,
    "acquisitionSource" TEXT,
    "primaryTheme" TEXT NOT NULL DEFAULT 'OTHER',
    "themes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "themeSource" TEXT NOT NULL DEFAULT 'AUTO',
    "reviewStatus" "FeedbackSurveyReviewStatus" NOT NULL DEFAULT 'NEW',
    "staffNote" TEXT,
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "tradesAtSubmission" INTEGER NOT NULL DEFAULT 0,
    "hoursSinceSignup" INTEGER NOT NULL DEFAULT 0,
    "submittedVia" TEXT NOT NULL DEFAULT 'IN_APP_MODAL',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FeedbackSurveyResponse_pkey" PRIMARY KEY ("id")
);

-- CreateIndex (idempotent)
CREATE UNIQUE INDEX IF NOT EXISTS "UserSurveyState_userId_surveyType_key" ON "UserSurveyState"("userId", "surveyType");
CREATE INDEX IF NOT EXISTS "UserSurveyState_surveyType_status_idx" ON "UserSurveyState"("surveyType", "status");
CREATE INDEX IF NOT EXISTS "UserSurveyState_snoozedUntil_idx" ON "UserSurveyState"("snoozedUntil");

CREATE UNIQUE INDEX IF NOT EXISTS "FeedbackSurveyResponse_userId_surveyType_key" ON "FeedbackSurveyResponse"("userId", "surveyType");
CREATE INDEX IF NOT EXISTS "FeedbackSurveyResponse_surveyType_createdAt_idx" ON "FeedbackSurveyResponse"("surveyType", "createdAt");
CREATE INDEX IF NOT EXISTS "FeedbackSurveyResponse_primaryTheme_idx" ON "FeedbackSurveyResponse"("primaryTheme");
CREATE INDEX IF NOT EXISTS "FeedbackSurveyResponse_reviewStatus_idx" ON "FeedbackSurveyResponse"("reviewStatus");
CREATE INDEX IF NOT EXISTS "FeedbackSurveyResponse_primaryGoal_idx" ON "FeedbackSurveyResponse"("primaryGoal");

-- AddForeignKey (idempotent)
DO $$ BEGIN
    ALTER TABLE "UserSurveyState" ADD CONSTRAINT "UserSurveyState_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
    ALTER TABLE "FeedbackSurveyResponse" ADD CONSTRAINT "FeedbackSurveyResponse_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;
