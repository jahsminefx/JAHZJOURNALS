-- Notification System V2 Schema Additions (Idempotent for clean & existing DBs)

-- AlterTable Notification
ALTER TABLE "Notification" ADD COLUMN IF NOT EXISTS "idempotencyKey" TEXT;
ALTER TABLE "Notification" ADD COLUMN IF NOT EXISTS "pushTitle" TEXT;
ALTER TABLE "Notification" ADD COLUMN IF NOT EXISTS "pushPreview" TEXT;
ALTER TABLE "Notification" ADD COLUMN IF NOT EXISTS "metadata" JSONB;
ALTER TABLE "Notification" ADD COLUMN IF NOT EXISTS "status" TEXT NOT NULL DEFAULT 'SENT';
ALTER TABLE "Notification" ADD COLUMN IF NOT EXISTS "cancelledAt" TIMESTAMP(3);
ALTER TABLE "Notification" ADD COLUMN IF NOT EXISTS "cancelledBy" TEXT;
ALTER TABLE "Notification" ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

CREATE UNIQUE INDEX IF NOT EXISTS "Notification_idempotencyKey_key" ON "Notification"("idempotencyKey");
CREATE INDEX IF NOT EXISTS "Notification_type_createdAt_idx" ON "Notification"("type", "createdAt");
CREATE INDEX IF NOT EXISTS "Notification_isGlobal_createdAt_idx" ON "Notification"("isGlobal", "createdAt");
CREATE INDEX IF NOT EXISTS "Notification_status_idx" ON "Notification"("status");

-- AlterTable NotificationRecipient
ALTER TABLE "NotificationRecipient" ADD COLUMN IF NOT EXISTS "dismissedAt" TIMESTAMP(3);
ALTER TABLE "NotificationRecipient" ADD COLUMN IF NOT EXISTS "archivedAt" TIMESTAMP(3);
ALTER TABLE "NotificationRecipient" ADD COLUMN IF NOT EXISTS "deliveryState" TEXT NOT NULL DEFAULT 'DELIVERED';
ALTER TABLE "NotificationRecipient" ADD COLUMN IF NOT EXISTS "deliveredChannels" TEXT[] NOT NULL DEFAULT ARRAY['IN_APP']::TEXT[];

CREATE INDEX IF NOT EXISTS "NotificationRecipient_userId_createdAt_idx" ON "NotificationRecipient"("userId", "createdAt");
CREATE INDEX IF NOT EXISTS "NotificationRecipient_userId_status_createdAt_idx" ON "NotificationRecipient"("userId", "status", "createdAt");

-- CreateTable NotificationDeliveryAttempt
CREATE TABLE IF NOT EXISTS "NotificationDeliveryAttempt" (
    "id" TEXT NOT NULL,
    "notificationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "subscriptionId" TEXT,
    "idempotencyKey" TEXT,
    "attemptNumber" INTEGER NOT NULL DEFAULT 1,
    "status" TEXT NOT NULL,
    "providerStatus" INTEGER,
    "errorCode" TEXT,
    "errorMessage" TEXT,
    "metadata" JSONB,
    "deliveredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "NotificationDeliveryAttempt_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "NotificationDeliveryAttempt_notificationId_userId_channel_idx" ON "NotificationDeliveryAttempt"("notificationId", "userId", "channel");
CREATE INDEX IF NOT EXISTS "NotificationDeliveryAttempt_userId_channel_createdAt_idx" ON "NotificationDeliveryAttempt"("userId", "channel", "createdAt");
CREATE INDEX IF NOT EXISTS "NotificationDeliveryAttempt_status_createdAt_idx" ON "NotificationDeliveryAttempt"("status", "createdAt");
CREATE INDEX IF NOT EXISTS "NotificationDeliveryAttempt_idempotencyKey_idx" ON "NotificationDeliveryAttempt"("idempotencyKey");

DO $$ BEGIN
    ALTER TABLE "NotificationDeliveryAttempt" ADD CONSTRAINT "NotificationDeliveryAttempt_notificationId_fkey"
        FOREIGN KEY ("notificationId") REFERENCES "Notification"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

-- CreateTable NotificationPreference
CREATE TABLE IF NOT EXISTS "NotificationPreference" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "schemaVersion" INTEGER NOT NULL DEFAULT 2,
    "timezone" TEXT,
    "quietHoursEnabled" BOOLEAN NOT NULL DEFAULT false,
    "quietHoursStart" TEXT NOT NULL DEFAULT '22:00',
    "quietHoursEnd" TEXT NOT NULL DEFAULT '07:00',
    "digestFrequency" TEXT NOT NULL DEFAULT 'IMMEDIATE',
    "dailyReminderTime" TEXT NOT NULL DEFAULT '08:00',
    "weeklyReviewDay" INTEGER NOT NULL DEFAULT 0,
    "weeklyReviewTime" TEXT NOT NULL DEFAULT '18:00',
    "maxDailyPushCount" INTEGER NOT NULL DEFAULT 12,
    "categoryPreferences" JSONB NOT NULL DEFAULT '{}',
    "calendarAlertsEnabled" BOOLEAN NOT NULL DEFAULT true,
    "calendarLeadTimeMinutes" INTEGER NOT NULL DEFAULT 15,
    "marketingUpdatesEnabled" BOOLEAN NOT NULL DEFAULT false,
    "marketingOptedInAt" TIMESTAMP(3),
    "pushPromptDismissedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "NotificationPreference_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "NotificationPreference_userId_key" ON "NotificationPreference"("userId");
CREATE INDEX IF NOT EXISTS "NotificationPreference_userId_idx" ON "NotificationPreference"("userId");

DO $$ BEGIN
    ALTER TABLE "NotificationPreference" ADD CONSTRAINT "NotificationPreference_userId_fkey"
        FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

-- CreateTable AnnouncementDismissal
CREATE TABLE IF NOT EXISTS "AnnouncementDismissal" (
    "id" TEXT NOT NULL,
    "announcementId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "dismissedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AnnouncementDismissal_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "AnnouncementDismissal_announcementId_userId_key" ON "AnnouncementDismissal"("announcementId", "userId");
CREATE INDEX IF NOT EXISTS "AnnouncementDismissal_userId_dismissedAt_idx" ON "AnnouncementDismissal"("userId", "dismissedAt");

DO $$ BEGIN
    ALTER TABLE "AnnouncementDismissal" ADD CONSTRAINT "AnnouncementDismissal_announcementId_fkey"
        FOREIGN KEY ("announcementId") REFERENCES "Announcement"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
    ALTER TABLE "AnnouncementDismissal" ADD CONSTRAINT "AnnouncementDismissal_userId_fkey"
        FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

-- AlterTable PushSubscription
ALTER TABLE "PushSubscription" ADD COLUMN IF NOT EXISTS "deviceLabel" TEXT;
ALTER TABLE "PushSubscription" ADD COLUMN IF NOT EXISTS "lastSuccessAt" TIMESTAMP(3);
ALTER TABLE "PushSubscription" ADD COLUMN IF NOT EXISTS "lastFailureAt" TIMESTAMP(3);
ALTER TABLE "PushSubscription" ADD COLUMN IF NOT EXISTS "failureCount" INTEGER NOT NULL DEFAULT 0;

-- AlterTable EconomicNewsAlertPreference
ALTER TABLE "EconomicNewsAlertPreference" ADD COLUMN IF NOT EXISTS "notifyOnRelease" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "EconomicNewsAlertPreference" ADD COLUMN IF NOT EXISTS "notifyOnRevision" BOOLEAN NOT NULL DEFAULT true;
