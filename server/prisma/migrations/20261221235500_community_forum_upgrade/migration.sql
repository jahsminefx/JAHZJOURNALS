-- Additive migration for JAHZJOURNALS Community Forum Upgrade
-- Safe for existing production data: only adds enum values, nullable/defaulted columns, new tables, and indexes.

-- 1. Extend CommunityContentStatus enum
ALTER TYPE "CommunityContentStatus" ADD VALUE IF NOT EXISTS 'PENDING_REVIEW';
ALTER TYPE "CommunityContentStatus" ADD VALUE IF NOT EXISTS 'REJECTED';

-- 2. Create CommunityDiscussionType enum
DO $$ BEGIN
    CREATE TYPE "CommunityDiscussionType" AS ENUM (
        'QUESTION',
        'JOURNAL_REFLECTION',
        'MARKET_CONTEXT',
        'RULE_DISCIPLINE_LESSON',
        'PROP_FIRM_DISCUSSION',
        'PLATFORM_HELP'
    );
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

-- 3. Extend CommunityMembership
ALTER TABLE "CommunityMembership"
    ADD COLUMN IF NOT EXISTS "approvedContributionsCount" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "isBetaAllowlisted" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS "betaInvitedAt" TIMESTAMP(3),
    ADD COLUMN IF NOT EXISTS "betaInvitedById" TEXT;

CREATE INDEX IF NOT EXISTS "CommunityMembership_isBetaAllowlisted_idx"
    ON "CommunityMembership"("isBetaAllowlisted");

-- 4. Extend CommunityChannel
ALTER TABLE "CommunityChannel"
    ADD COLUMN IF NOT EXISTS "archivedAt" TIMESTAMP(3),
    ADD COLUMN IF NOT EXISTS "archivedById" TEXT;

-- 5. Extend CommunityPost
ALTER TABLE "CommunityPost"
    ADD COLUMN IF NOT EXISTS "discussionType" "CommunityDiscussionType" NOT NULL DEFAULT 'QUESTION',
    ADD COLUMN IF NOT EXISTS "structuredData" JSONB,
    ADD COLUMN IF NOT EXISTS "reflectionCard" JSONB,
    ADD COLUMN IF NOT EXISTS "isOfficial" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS "lockedByAuthor" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS "lockedByModerator" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS "helpfulCount" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "followCount" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "reviewSubmittedAt" TIMESTAMP(3),
    ADD COLUMN IF NOT EXISTS "reviewedAt" TIMESTAMP(3),
    ADD COLUMN IF NOT EXISTS "reviewedById" TEXT,
    ADD COLUMN IF NOT EXISTS "reviewReason" TEXT;

CREATE INDEX IF NOT EXISTS "CommunityPost_status_reviewSubmittedAt_idx"
    ON "CommunityPost"("status", "reviewSubmittedAt");
CREATE INDEX IF NOT EXISTS "CommunityPost_discussionType_status_createdAt_idx"
    ON "CommunityPost"("discussionType", "status", "createdAt");
CREATE INDEX IF NOT EXISTS "CommunityPost_status_helpfulCount_createdAt_idx"
    ON "CommunityPost"("status", "helpfulCount", "createdAt");
CREATE INDEX IF NOT EXISTS "CommunityPost_status_replyCount_createdAt_idx"
    ON "CommunityPost"("status", "replyCount", "createdAt");

-- 6. Extend CommunityReply
ALTER TABLE "CommunityReply"
    ADD COLUMN IF NOT EXISTS "reviewSubmittedAt" TIMESTAMP(3),
    ADD COLUMN IF NOT EXISTS "reviewedAt" TIMESTAMP(3),
    ADD COLUMN IF NOT EXISTS "reviewedById" TEXT,
    ADD COLUMN IF NOT EXISTS "reviewReason" TEXT;

CREATE INDEX IF NOT EXISTS "CommunityReply_status_reviewSubmittedAt_idx"
    ON "CommunityReply"("status", "reviewSubmittedAt");

-- 7. Create CommunityChannelFollow
CREATE TABLE IF NOT EXISTS "CommunityChannelFollow" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CommunityChannelFollow_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CommunityChannelFollow_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "CommunityChannelFollow_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "CommunityChannel"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "CommunityChannelFollow_userId_channelId_key"
    ON "CommunityChannelFollow"("userId", "channelId");
CREATE INDEX IF NOT EXISTS "CommunityChannelFollow_userId_idx"
    ON "CommunityChannelFollow"("userId");
CREATE INDEX IF NOT EXISTS "CommunityChannelFollow_channelId_idx"
    ON "CommunityChannelFollow"("channelId");

-- 8. Create CommunityPostFollow
CREATE TABLE IF NOT EXISTS "CommunityPostFollow" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "postId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CommunityPostFollow_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CommunityPostFollow_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "CommunityPostFollow_postId_fkey" FOREIGN KEY ("postId") REFERENCES "CommunityPost"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "CommunityPostFollow_userId_postId_key"
    ON "CommunityPostFollow"("userId", "postId");
CREATE INDEX IF NOT EXISTS "CommunityPostFollow_userId_idx"
    ON "CommunityPostFollow"("userId");
CREATE INDEX IF NOT EXISTS "CommunityPostFollow_postId_idx"
    ON "CommunityPostFollow"("postId");

-- 9. Create CommunitySavedPost
CREATE TABLE IF NOT EXISTS "CommunitySavedPost" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "postId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CommunitySavedPost_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CommunitySavedPost_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "CommunitySavedPost_postId_fkey" FOREIGN KEY ("postId") REFERENCES "CommunityPost"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "CommunitySavedPost_userId_postId_key"
    ON "CommunitySavedPost"("userId", "postId");
CREATE INDEX IF NOT EXISTS "CommunitySavedPost_userId_createdAt_idx"
    ON "CommunitySavedPost"("userId", "createdAt");
CREATE INDEX IF NOT EXISTS "CommunitySavedPost_postId_idx"
    ON "CommunitySavedPost"("postId");

-- 10. Backfill helpfulCount on any existing posts that already have HELPFUL reactions
UPDATE "CommunityPost" p
SET "helpfulCount" = COALESCE((
    SELECT COUNT(*)::int
    FROM "CommunityReaction" r
    WHERE r."postId" = p."id" AND r."targetType" = 'POST' AND r."emoji" = 'HELPFUL'
), 0);
