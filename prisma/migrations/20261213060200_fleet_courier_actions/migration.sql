-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Actions on one courier (handoff 66): why and when an operator forced the shift offline (cleared
-- when the courier next goes online), and the messages operators send couriers (kept 30 days by
-- the daily fleet.purge-activity job, which deletes them; DELETE is granted to drive_app, the one application role).

-- AlterTable
ALTER TABLE "fleet"."couriers" ADD COLUMN     "forced_offline_at" TIMESTAMPTZ(6),
ADD COLUMN     "forced_offline_reason" VARCHAR(24);

-- CreateTable
CREATE TABLE "fleet"."courier_messages" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "courier_id" UUID NOT NULL,
    "text" VARCHAR(500) NOT NULL,
    "sent_by" VARCHAR(64) NOT NULL,
    "sent_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "courier_messages_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "courier_messages_market_id_courier_id_sent_at_idx" ON "fleet"."courier_messages"("market_id", "courier_id", "sent_at");

-- CreateIndex
CREATE INDEX "courier_messages_market_id_sent_at_idx" ON "fleet"."courier_messages"("market_id", "sent_at");

-- AddForeignKey
ALTER TABLE "fleet"."courier_messages" ADD CONSTRAINT "courier_messages_market_id_courier_id_fkey" FOREIGN KEY ("market_id", "courier_id") REFERENCES "fleet"."couriers"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "fleet"."couriers"
  ADD CONSTRAINT "couriers_forced_offline_check" CHECK (("forced_offline_reason" IS NULL) = ("forced_offline_at" IS NULL));

ALTER TABLE "fleet"."courier_messages"
  ADD CONSTRAINT "courier_messages_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "courier_messages_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "courier_messages_text_check" CHECK (char_length("text") BETWEEN 1 AND 500);

-- Grants (database-designer): a courier row also changes its forced-offline marks; a message is
-- never changed, only deleted by the retention purge.
GRANT UPDATE ("forced_offline_reason", "forced_offline_at") ON TABLE "fleet"."couriers" TO "drive_app";
GRANT SELECT, INSERT, DELETE ON TABLE "fleet"."courier_messages" TO "drive_app";
