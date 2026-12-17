import { Router, Request, Response, NextFunction } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { AgentRunStatus } from '@prisma/client';
import { prisma } from '../db/prisma.js';
import { env } from '../config/env.js';
import { userAuthMiddleware } from '../middleware/auth.js';
import { ForbiddenError } from '../lib/errors.js';
import { runScenario } from '../agent/scenario-runner.js';
import { ScenarioDefinition } from '../agent/agent-types.js';

export const agentRunRouter = Router();

// In-memory mutex for agent runs: only 1 run allowed at a time
let isRunInProgress = false;

// In-memory timestamps for viewer replay rate limiting
let viewerReplayTimestamps: number[] = [];

export function resetViewerReplayRateLimit(): void {
  viewerReplayTimestamps = [];
}

export function resetRunMutexForTests(): void {
  isRunInProgress = false;
}

const runBodySchema = z
  .object({
    scenarioId: z.string().min(1),
    mode: z.enum(['live', 'replay']).optional().default('replay'),
  })
  .strict();

function loadScenarios(): ScenarioDefinition[] {
  const scenariosDir = path.resolve(process.cwd(), 'fixtures/scenarios');
  if (!fs.existsSync(scenariosDir)) return [];

  const files = fs.readdirSync(scenariosDir).filter((f) => f.endsWith('.json'));
  const scenarios: ScenarioDefinition[] = [];

  for (const file of files) {
    try {
      const content = fs.readFileSync(path.join(scenariosDir, file), 'utf8');
      const parsed = JSON.parse(content) as ScenarioDefinition;
      scenarios.push(parsed);
    } catch {
      // ignore malformed files
    }
  }

  return scenarios;
}

function loadScenarioById(id: string): ScenarioDefinition | null {
  const filePath = path.resolve(process.cwd(), `fixtures/scenarios/${id}.json`);
  if (!fs.existsSync(filePath)) return null;

  try {
    const content = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(content) as ScenarioDefinition;
  } catch {
    return null;
  }
}

// 1. GET /api/scenarios (Viewer + Admin)
agentRunRouter.get(
  '/scenarios',
  userAuthMiddleware,
  async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const scenarios = loadScenarios();
      res.json({ scenarios });
    } catch (err) {
      next(err);
    }
  }
);

// 2. POST /api/agent-runs (Admin, or Viewer if VIEWER_CAN_RUN_REPLAY with mode replay)
agentRunRouter.post(
  '/agent-runs',
  userAuthMiddleware,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = runBodySchema.parse(req.body);

      // Check role permissions
      if (req.userRole === 'viewer') {
        if (!env.VIEWER_CAN_RUN_REPLAY) {
          throw new ForbiddenError('READ_ONLY_ROLE', 'Read-only viewer cannot run scenarios');
        }
        if (parsed.mode !== 'replay') {
          throw new ForbiddenError('READ_ONLY_ROLE', 'Viewer role may only trigger replay runs');
        }
        // Check hourly rate limit for viewer replays
        const now = Date.now();
        const windowStart = now - 3600 * 1000;
        viewerReplayTimestamps = viewerReplayTimestamps.filter((t) => t >= windowStart);
        if (viewerReplayTimestamps.length >= env.VIEWER_REPLAY_RUNS_PER_HOUR) {
          res.status(429).json({
            error: 'RATE_LIMIT_EXCEEDED',
            message: `Viewer replay hourly limit reached (${env.VIEWER_REPLAY_RUNS_PER_HOUR}/hour)`,
          });
          return;
        }
        viewerReplayTimestamps.push(now);
      }

      // Check in-memory mutex
      if (isRunInProgress) {
        res.status(429).json({
          error: 'TOO_MANY_REQUESTS',
          message: 'Another agent run is currently in progress. Please wait for it to finish.',
        });
        return;
      }

      // Check live mode enabled
      if (parsed.mode === 'live') {
        if (!env.AGENT_LIVE_MODE_ENABLED) {
          res.status(403).json({
            error: 'FORBIDDEN',
            message: 'Live agent runs are disabled in this environment (AGENT_LIVE_MODE_ENABLED=false).',
          });
          return;
        }

        // Check hourly rate limit
        const oneHourAgo = new Date(Date.now() - 3600 * 1000);
        const liveRunsCount = await prisma.agentRun.count({
          where: {
            mode: 'live',
            startedAt: { gte: oneHourAgo },
          },
        });

        if (liveRunsCount >= env.LLM_MAX_LIVE_RUNS_PER_HOUR) {
          res.status(429).json({
            error: 'TOO_MANY_REQUESTS',
            message: `Live agent run hourly limit reached (${env.LLM_MAX_LIVE_RUNS_PER_HOUR}/hour).`,
          });
          return;
        }
      }

      const scenario = loadScenarioById(parsed.scenarioId);
      if (!scenario) {
        res.status(404).json({
          error: 'NOT_FOUND',
          message: `Scenario '${parsed.scenarioId}' not found.`,
        });
        return;
      }

      isRunInProgress = true;
      try {
        const runId = Math.random().toString(36).substring(2, 10);
        const totalRuns = scenario.runs || 1;

        // Create initial RUNNING rows
        const createdRunRecords = [];
        for (let idx = 0; idx < totalRuns; idx++) {
          const rec = await prisma.agentRun.create({
            data: {
              runId,
              scenarioId: scenario.id,
              runIndex: idx,
              mode: parsed.mode,
              status: AgentRunStatus.RUNNING,
            },
          });
          createdRunRecords.push(rec);
        }

        // Run scenario with dedicated scenario agent to avoid AGENT_COOLDOWN collision
        const runnerResults = await runScenario(scenario, {
          mode: parsed.mode,
          runId,
          baseUrl: env.AGENT_API_BASE_URL,
          adminApiKey: env.ADMIN_API_KEY,
        });

        // Update DB records
        const finalizedRuns = [];
        for (let i = 0; i < runnerResults.length; i++) {
          const r = runnerResults[i];
          const rec = createdRunRecords[i];
          if (!rec) continue;

          const updated = await prisma.agentRun.update({
            where: { id: rec.id },
            data: {
              status: r.status === 'COMPLETED' ? AgentRunStatus.COMPLETED : AgentRunStatus.FAILED,
              llmProvider: r.provider,
              llmModel: r.model,
              replayed: r.replayed,
              proposedRequest: r.proposedRequest ? (r.proposedRequest as object) : undefined,
              modelOutputExcerpt: r.modelOutputExcerpt,
              caseId: r.caseId,
              outcomeStatus: r.outcomeStatus,
              reasons: r.reasons ? (r.reasons as object) : undefined,
              expectMatched: r.expectMatched,
              errorMessage: r.errorMessage,
              finishedAt: r.finishedAt || new Date(),
            },
          });
          finalizedRuns.push(updated);
        }

        const primaryRun = finalizedRuns[0];
        const primaryResult = runnerResults[0];
        const proposedReq = (primaryResult?.proposedRequest || primaryRun?.proposedRequest) as Record<string, unknown> | null;

        let resolvedDecisionTrace = primaryResult?.decisionTrace ?? null;
        if (
          (!resolvedDecisionTrace || resolvedDecisionTrace.ruleResults.length === 0) &&
          primaryRun?.caseId
        ) {
          const caseRow = await prisma.clearinghouseCase.findUnique({
            where: { id: primaryRun.caseId },
            select: { policyDecision: true },
          });
          if (caseRow?.policyDecision && typeof caseRow.policyDecision === 'object') {
            const pd = caseRow.policyDecision as Record<string, unknown>;
            if (Array.isArray(pd.trace)) {
              resolvedDecisionTrace = {
                ruleResults: pd.trace as Array<{
                  ruleId: string;
                  kind: string;
                  passed: boolean;
                  detail?: string;
                }>,
                ...(typeof pd.policyVersion === 'string'
                  ? { policyVersion: pd.policyVersion }
                  : {}),
              };
            }
          }
        }

        res.status(201).json({
          runId,
          scenarioId: scenario.id,
          mode: parsed.mode,
          runs: finalizedRuns,
          id: primaryRun?.id || runId,
          caseId: primaryRun?.caseId || null,
          agentProposal: {
            toolCall: proposedReq || null,
            modelText: primaryResult?.modelOutputExcerpt || primaryRun?.modelOutputExcerpt || '',
            provider: primaryResult?.provider || primaryRun?.llmProvider || 'unknown',
            model: primaryResult?.model || primaryRun?.llmModel || 'unknown',
            recordedAt: (primaryRun?.startedAt || new Date()).toISOString(),
            confidence: typeof proposedReq?.confidence === 'number' ? proposedReq.confidence : null,
            replayed: primaryRun?.replayed ?? (parsed.mode === 'replay'),
            aliasApplied: Boolean(proposedReq?.aliasApplied),
            originalRecipient: typeof proposedReq?.originalRecipient === 'string' ? proposedReq.originalRecipient : null,
          },
          decisionOutcome: primaryRun?.outcomeStatus || 'UNKNOWN',
          decisionReasons: (primaryRun?.reasons as string[]) || [],
          decisionTrace: resolvedDecisionTrace,
        });
      } finally {
        isRunInProgress = false;
      }
    } catch (err) {
      isRunInProgress = false;
      next(err);
    }
  }
);

// 3. GET /api/agent-runs (Viewer + Admin)
agentRunRouter.get(
  '/agent-runs',
  userAuthMiddleware,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const scenarioId = req.query.scenarioId as string | undefined;
      const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));

      const runs = await prisma.agentRun.findMany({
        where: scenarioId ? { scenarioId } : undefined,
        orderBy: { startedAt: 'desc' },
        take: limit,
      });

      res.json({ runs });
    } catch (err) {
      next(err);
    }
  }
);

// 4. GET /api/agent-runs/:id (Viewer + Admin)
agentRunRouter.get(
  '/agent-runs/:id',
  userAuthMiddleware,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id as string;
      const run = await prisma.agentRun.findUnique({
        where: { id },
      });

      if (!run) {
        res.status(404).json({ error: 'NOT_FOUND', message: 'Agent run not found' });
        return;
      }

      res.json({ run });
    } catch (err) {
      next(err);
    }
  }
);
