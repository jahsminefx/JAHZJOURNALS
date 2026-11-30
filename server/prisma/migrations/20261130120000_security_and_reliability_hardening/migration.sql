-- Add PSYCHOLOGY_INSIGHTS to AiFeatureType enum (idempotent)
ALTER TYPE "AiFeatureType" ADD VALUE IF NOT EXISTS 'PSYCHOLOGY_INSIGHTS';

-- Add brokerProfiles JSONB column to UserSettings (idempotent)
ALTER TABLE "UserSettings" ADD COLUMN IF NOT EXISTS "brokerProfiles" JSONB;

-- CreateTable RevokedToken (idempotent)
CREATE TABLE IF NOT EXISTS "RevokedToken" (
    "jti" TEXT NOT NULL,
    "userId" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RevokedToken_pkey" PRIMARY KEY ("jti")
);

-- CreateIndex (idempotent)
CREATE INDEX IF NOT EXISTS "RevokedToken_expiresAt_idx" ON "RevokedToken"("expiresAt");
CREATE INDEX IF NOT EXISTS "RevokedToken_userId_idx" ON "RevokedToken"("userId");
