-- One-off migration: courses + lectures + video assets  ->  a single "Video" table.
--
-- Run ONCE against a database that still has the old schema, BEFORE deploying
-- the new lms-service build:
--
--   npx prisma db execute --file prisma/migrate-to-videos.sql --schema prisma/schema.prisma
--
-- Everything runs in one transaction, so a failure leaves the database untouched.
-- It is NOT reversible once committed: the Course, Lecture and enrollment tables
-- are dropped. Take a backup (or a Neon branch) first.
--
-- What is kept:
--   * every VideoAsset row (it becomes a Video row, same id, same S3 files)
--   * the title / description / image of the lecture it was attached to
--   * old lectures that carried their own video_url + key without an asset
-- What is lost: courses, sections, lecture order, prices, enrollments.

BEGIN;

CREATE TYPE "VideoStatus" AS ENUM ('PROCESSING', 'READY', 'FAILED');

-- 1. VideoAsset becomes Video
ALTER TABLE "VideoAsset" RENAME TO "Video";
ALTER TABLE "Video" RENAME CONSTRAINT "VideoAsset_pkey" TO "Video_pkey";

ALTER TABLE "Video"
    ADD COLUMN "title"         TEXT,
    ADD COLUMN "description"   TEXT,
    ADD COLUMN "thumbnail_url" TEXT,
    ADD COLUMN "source_key"    TEXT,
    ADD COLUMN "job_id"        TEXT,
    ADD COLUMN "processing_error" TEXT,
    ADD COLUMN "status"        "VideoStatus" NOT NULL DEFAULT 'PROCESSING',
    ADD COLUMN "published"     BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "updatedAt"     TIMESTAMP(3);

-- A video row now exists from the moment the upload starts, before there is a playlist
ALTER TABLE "Video" ALTER COLUMN "video_url" DROP NOT NULL;

-- 2. Copy lecture details onto the video each lecture pointed at.
--    A video is published if its course was active. The course image is the
--    fallback thumbnail when the lecture had none.
UPDATE "Video" v
SET "title"         = l."title",
    "description"   = l."description",
    "thumbnail_url" = COALESCE(NULLIF(l."image_url", ''), NULLIF(c."image_url", '')),
    "published"     = c."active"
FROM "Lecture" l
JOIN "Course" c ON c."id" = l."course_id"
WHERE l."video_asset_id" = v."id";

-- Every asset that already exists has already been transcoded, so it is READY.
-- Assets never attached to a lecture keep their upload name and stay unpublished.
UPDATE "Video"
SET "status"    = 'READY',
    "title"     = COALESCE(NULLIF("title", ''), NULLIF("name", ''), 'Untitled video'),
    "updatedAt" = "createdAt";

-- 3. Old lectures that stored their own video + key instead of using an asset
INSERT INTO "Video" (
    "id", "title", "description", "thumbnail_url",
    "video_url", "encryption_key", "iv",
    "status", "published", "createdAt", "updatedAt"
)
SELECT
    l."id", l."title", l."description",
    COALESCE(NULLIF(l."image_url", ''), NULLIF(c."image_url", '')),
    l."video_url", l."encryption_key", l."iv",
    'READY', c."active", l."createdAt", l."updatedAt"
FROM "Lecture" l
JOIN "Course" c ON c."id" = l."course_id"
WHERE l."video_asset_id" IS NULL
  AND COALESCE(l."video_url", '') <> ''
  AND l."encryption_key" IS NOT NULL
  AND l."iv" IS NOT NULL;

-- 4. Tighten the new columns and drop the old name
ALTER TABLE "Video"
    ALTER COLUMN "title" SET NOT NULL,
    ALTER COLUMN "updatedAt" SET NOT NULL,
    DROP COLUMN "name";

-- 5. Courses, lectures and enrollments are gone
DROP TABLE "_UserCourses";
DROP TABLE "Lecture";
DROP TABLE "Course";

-- 6. Server-side playback log (who was given which video key, and when)
CREATE TYPE "PlaybackEventType" AS ENUM ('PLAY', 'KEY');

CREATE TABLE "PlaybackEvent" (
    "id"        TEXT NOT NULL,
    "userId"    TEXT NOT NULL,
    "videoId"   TEXT NOT NULL,
    "type"      "PlaybackEventType" NOT NULL,
    "ip"        TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlaybackEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "PlaybackEvent_userId_type_createdAt_idx" ON "PlaybackEvent"("userId", "type", "createdAt");

ALTER TABLE "PlaybackEvent"
    ADD CONSTRAINT "PlaybackEvent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

COMMIT;
