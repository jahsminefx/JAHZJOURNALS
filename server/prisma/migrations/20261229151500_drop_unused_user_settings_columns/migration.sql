-- Drop unused UserSettings columns removed during the Settings page audit cleanup.
-- Uses IF EXISTS so the migration is safe and idempotent across environments.
ALTER TABLE "UserSettings"
  DROP COLUMN IF EXISTS "dashboardDensity",
  DROP COLUMN IF EXISTS "tradeTableDensity",
  DROP COLUMN IF EXISTS "chartAnimations",
  DROP COLUMN IF EXISTS "preferredDateFormat",
  DROP COLUMN IF EXISTS "preferredNumberFormat",
  DROP COLUMN IF EXISTS "defaultScreenshotQuality",
  DROP COLUMN IF EXISTS "maximumScreenshotsPerTrade",
  DROP COLUMN IF EXISTS "automaticallyCompressImages",
  DROP COLUMN IF EXISTS "keepOriginalImage",
  DROP COLUMN IF EXISTS "deleteCloudinaryImagesWithTrade",
  DROP COLUMN IF EXISTS "enableAiTradeReviews",
  DROP COLUMN IF EXISTS "includeEmotions",
  DROP COLUMN IF EXISTS "includeRuleViolations",
  DROP COLUMN IF EXISTS "assignedMentor",
  DROP COLUMN IF EXISTS "allowMentorComments",
  DROP COLUMN IF EXISTS "billingEmail";
