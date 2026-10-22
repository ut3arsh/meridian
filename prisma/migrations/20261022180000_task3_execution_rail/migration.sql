-- CreateEnum
CREATE TYPE "WebhookProcessingStatus" AS ENUM ('RECEIVED', 'PROCESSED', 'IGNORED', 'FAILED');

-- AlterTable
ALTER TABLE "action_tokens" ADD COLUMN     "payload_hash" VARCHAR(64) NOT NULL;

-- AlterTable
ALTER TABLE "clearinghouse_cases" ADD COLUMN     "failure_reason" TEXT,
ADD COLUMN     "paypal_invoice_number" TEXT,
ADD COLUMN     "settled_amount" DECIMAL(10,2),
ADD COLUMN     "settled_at" TIMESTAMPTZ(3),
ADD COLUMN     "settlement_txn_id" TEXT;

-- CreateTable
CREATE TABLE "webhook_events" (
    "id" UUID NOT NULL,
    "paypal_event_id" TEXT NOT NULL,
    "event_type" TEXT NOT NULL,
    "resource_id" TEXT,
    "payload" JSONB NOT NULL,
    "processing_status" "WebhookProcessingStatus" NOT NULL DEFAULT 'RECEIVED',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "received_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processed_at" TIMESTAMPTZ(3),

    CONSTRAINT "webhook_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "webhook_events_paypal_event_id_key" ON "webhook_events"("paypal_event_id");

-- CreateIndex
CREATE INDEX "webhook_events_processing_status_received_at_idx" ON "webhook_events"("processing_status", "received_at");

-- CreateIndex
CREATE UNIQUE INDEX "clearinghouse_cases_paypal_invoice_number_key" ON "clearinghouse_cases"("paypal_invoice_number");
