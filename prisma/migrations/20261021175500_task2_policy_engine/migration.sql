-- CreateEnum
CREATE TYPE "CounterpartyStatus" AS ENUM ('ACTIVE', 'BLOCKED');

-- AlterEnum
ALTER TYPE "CaseStatus" ADD VALUE 'OBSERVED';
ALTER TYPE "CaseStatus" ADD VALUE 'CLEARED';

-- AlterTable
ALTER TABLE "clearinghouse_cases" ADD COLUMN     "decided_at" TIMESTAMPTZ(3),
ADD COLUMN     "idempotency_key" TEXT NOT NULL,
ADD COLUMN     "line_items" JSONB NOT NULL,
ADD COLUMN     "policy_decision" JSONB,
ADD COLUMN     "policy_version" TEXT,
ADD COLUMN     "request_hash" VARCHAR(64) NOT NULL,
ADD COLUMN     "review_note" TEXT,
ADD COLUMN     "reviewed_at" TIMESTAMPTZ(3),
ADD COLUMN     "reviewed_by" TEXT;

-- CreateTable
CREATE TABLE "counterparties" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" "CounterpartyStatus" NOT NULL DEFAULT 'ACTIVE',
    "has_active_dispute" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "counterparties_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agent_policies" (
    "id" UUID NOT NULL,
    "agent_id" TEXT NOT NULL,
    "display_name" TEXT NOT NULL,
    "autonomy_level" "AutonomyLevel" NOT NULL DEFAULT 'L0_OBSERVE',
    "api_key_hash" VARCHAR(64) NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "agent_policies_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "counterparties_email_key" ON "counterparties"("email");

-- CreateIndex
CREATE UNIQUE INDEX "agent_policies_agent_id_key" ON "agent_policies"("agent_id");

-- CreateIndex
CREATE UNIQUE INDEX "agent_policies_api_key_hash_key" ON "agent_policies"("api_key_hash");

-- CreateIndex
CREATE INDEX "clearinghouse_cases_agent_id_created_at_idx" ON "clearinghouse_cases"("agent_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "clearinghouse_cases_agent_id_idempotency_key_key" ON "clearinghouse_cases"("agent_id", "idempotency_key");
