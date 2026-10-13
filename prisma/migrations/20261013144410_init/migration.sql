-- CreateEnum
CREATE TYPE "AutonomyLevel" AS ENUM ('L0_OBSERVE', 'L1_ASSIST', 'L2_BOUNDED');

-- CreateEnum
CREATE TYPE "CaseStatus" AS ENUM ('PENDING', 'ESCALATED', 'TOKEN_ISSUED', 'EXECUTED', 'SETTLED', 'VETOED', 'FAILED');

-- CreateTable
CREATE TABLE "clearinghouse_cases" (
    "id" UUID NOT NULL,
    "agent_id" TEXT NOT NULL,
    "recipient_email" TEXT NOT NULL,
    "requested_amount" DECIMAL(10,2) NOT NULL,
    "currency" VARCHAR(3) NOT NULL DEFAULT 'USD',
    "intent_summary" TEXT NOT NULL,
    "confidence" DECIMAL(4,3),
    "draft_invoice_id" TEXT,
    "autonomy_level" "AutonomyLevel" NOT NULL DEFAULT 'L1_ASSIST',
    "status" "CaseStatus" NOT NULL DEFAULT 'PENDING',
    "rejection_reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "clearinghouse_cases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "action_tokens" (
    "id" UUID NOT NULL,
    "case_id" UUID NOT NULL,
    "token_hash" VARCHAR(64) NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "consumed" BOOLEAN NOT NULL DEFAULT false,
    "consumed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "action_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_ledger_entries" (
    "sequence_num" BIGINT NOT NULL,
    "entry_uuid" UUID NOT NULL,
    "case_id" UUID,
    "action_type" VARCHAR(64) NOT NULL,
    "amount" DECIMAL(10,2),
    "currency" VARCHAR(3),
    "status" VARCHAR(32),
    "payload_canonical" TEXT NOT NULL,
    "payload_json" JSONB NOT NULL,
    "payload_hash" VARCHAR(64) NOT NULL,
    "previous_hash" VARCHAR(64) NOT NULL,
    "current_hash" VARCHAR(64) NOT NULL,
    "recorded_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "audit_ledger_entries_pkey" PRIMARY KEY ("sequence_num")
);

-- CreateIndex
CREATE INDEX "clearinghouse_cases_recipient_email_created_at_idx" ON "clearinghouse_cases"("recipient_email", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "action_tokens_token_hash_key" ON "action_tokens"("token_hash");

-- CreateIndex
CREATE INDEX "action_tokens_case_id_idx" ON "action_tokens"("case_id");

-- CreateIndex
CREATE UNIQUE INDEX "audit_ledger_entries_entry_uuid_key" ON "audit_ledger_entries"("entry_uuid");

-- CreateIndex
CREATE INDEX "audit_ledger_entries_case_id_idx" ON "audit_ledger_entries"("case_id");

-- AddForeignKey
ALTER TABLE "action_tokens" ADD CONSTRAINT "action_tokens_case_id_fkey" FOREIGN KEY ("case_id") REFERENCES "clearinghouse_cases"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_ledger_entries" ADD CONSTRAINT "audit_ledger_entries_case_id_fkey" FOREIGN KEY ("case_id") REFERENCES "clearinghouse_cases"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
