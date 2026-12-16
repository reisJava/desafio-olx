-- CreateEnum
CREATE TYPE "ad_status" AS ENUM ('pending', 'approved', 'rejected', 'failed');

-- CreateTable
CREATE TABLE "ads" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "price" DECIMAL(12,2) NOT NULL,
    "category" TEXT NOT NULL,
    "images" TEXT[],
    "status" "ad_status" NOT NULL DEFAULT 'pending',
    "rejection_reason" TEXT,
    "moderation_attempts" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_error" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ads_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ads_listing_idx" ON "ads"("status", "category", "created_at" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "ads_status_created_idx" ON "ads"("status", "created_at" DESC, "id" DESC);

-- ---- Hand-written: not expressible in schema.prisma ----

-- Integrity rules also enforced at the database, in case anything bypasses the API.
-- (Prisma maps String[] to a nullable column, hence the explicit IS NOT NULL.)
ALTER TABLE "ads"
  ADD CONSTRAINT "ads_title_length" CHECK (char_length("title") BETWEEN 10 AND 100),
  ADD CONSTRAINT "ads_price_positive" CHECK ("price" > 0),
  ADD CONSTRAINT "ads_images_required" CHECK ("images" IS NOT NULL AND cardinality("images") >= 1);

-- Moderation queue: only pending rows are indexed, so the index stays small.
CREATE INDEX "ads_moderation_queue_idx" ON "ads" ("next_attempt_at") WHERE "status" = 'pending';
