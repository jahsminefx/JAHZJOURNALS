-- Optional embedded YouTube video metadata on BlogPost (additive, idempotent)
ALTER TABLE "BlogPost"
  ADD COLUMN IF NOT EXISTS "youtubeVideo" JSONB;
