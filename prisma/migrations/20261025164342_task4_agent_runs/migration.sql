-- CreateEnum
CREATE TYPE "AgentRunStatus" AS ENUM ('RUNNING', 'COMPLETED', 'FAILED');

-- CreateTable
CREATE TABLE "agent_runs" (
    "id" UUID NOT NULL,
    "run_id" TEXT NOT NULL,
    "scenario_id" TEXT NOT NULL,
    "run_index" INTEGER NOT NULL DEFAULT 0,
    "mode" TEXT NOT NULL,
    "status" "AgentRunStatus" NOT NULL,
    "llm_provider" TEXT,
    "llm_model" TEXT,
    "replayed" BOOLEAN NOT NULL DEFAULT false,
    "proposed_request" JSONB,
    "model_output_excerpt" TEXT,
    "case_id" UUID,
    "outcome_status" TEXT,
    "reasons" JSONB,
    "expect_matched" BOOLEAN,
    "error_message" TEXT,
    "started_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ(3),

    CONSTRAINT "agent_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "agent_runs_scenario_id_started_at_idx" ON "agent_runs"("scenario_id", "started_at");
