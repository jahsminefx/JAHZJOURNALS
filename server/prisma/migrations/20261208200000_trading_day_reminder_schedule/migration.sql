-- Trading-day reminder schedule preferences (additive, idempotent)
ALTER TABLE "NotificationPreference"
  ADD COLUMN IF NOT EXISTS "dailyReminderEnabled" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "dailyReminderDays" INTEGER[] NOT NULL DEFAULT ARRAY[1, 2, 3, 4, 5]::INTEGER[],
  ADD COLUMN IF NOT EXISTS "sundayPlanningReminderEnabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "sundayPlanningReminderTime" TEXT NOT NULL DEFAULT '18:00';

ALTER TABLE "NotificationPreference"
  ALTER COLUMN "weeklyReviewDay" SET DEFAULT 5;
