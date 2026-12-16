-- Hand-written: Prisma's version would drop "id" and lose the UUIDs clients already hold.
-- The current UUID becomes the external id, so every link already handed out keeps working;
-- a new BIGSERIAL takes over as the internal primary key.

-- Indexes that end in "id" must keep pointing at the internal key, not at the renamed column.
DROP INDEX "ads_listing_idx";
DROP INDEX "ads_status_created_idx";

ALTER TABLE "ads" DROP CONSTRAINT "ads_pkey";
ALTER TABLE "ads" RENAME COLUMN "id" TO "external_id";

-- Existing rows get ids in creation order, so "id DESC" still breaks ties like before.
ALTER TABLE "ads" ADD COLUMN "id" BIGSERIAL NOT NULL;
WITH ordered AS (SELECT "external_id", row_number() OVER (ORDER BY "created_at", "external_id") AS n FROM "ads")
UPDATE "ads" SET "id" = ordered.n FROM ordered WHERE "ads"."external_id" = ordered."external_id";
SELECT setval(pg_get_serial_sequence('"ads"', 'id'), COALESCE((SELECT max("id") FROM "ads"), 0) + 1, false);

ALTER TABLE "ads" ADD CONSTRAINT "ads_pkey" PRIMARY KEY ("id");

-- CreateIndex
CREATE UNIQUE INDEX "ads_external_id_key" ON "ads"("external_id");

-- CreateIndex
CREATE INDEX "ads_listing_idx" ON "ads"("status", "category", "created_at" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "ads_status_created_idx" ON "ads"("status", "created_at" DESC, "id" DESC);
