import crypto from 'node:crypto';
import { AgentPolicy, AutonomyLevel } from '@prisma/client';
import { prisma } from '../db/prisma.js';
import { appendEntry } from './ledger.service.js';
import { ConflictError, NotFoundError } from '../lib/errors.js';

export interface CreateAgentPolicyInput {
  agentId: string;
  displayName: string;
  autonomyLevel?: AutonomyLevel;
  apiKey: string;
  isActive?: boolean;
}

export interface UpdateAgentPolicyInput {
  autonomyLevel?: AutonomyLevel;
  isActive?: boolean;
}

export interface AgentPolicyDto {
  id: string;
  agentId: string;
  displayName: string;
  autonomyLevel: AutonomyLevel;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export function formatAgentPolicyDto(agent: AgentPolicy): AgentPolicyDto {
  return {
    id: agent.id,
    agentId: agent.agentId,
    displayName: agent.displayName,
    autonomyLevel: agent.autonomyLevel,
    isActive: agent.isActive,
    createdAt: agent.createdAt.toISOString(),
    updatedAt: agent.updatedAt.toISOString(),
  };
}

export async function createAgentPolicy(
  input: CreateAgentPolicyInput
): Promise<AgentPolicyDto> {
  const apiKeyHash = crypto
    .createHash('sha256')
    .update(input.apiKey.trim(), 'utf8')
    .digest('hex');

  return await prisma.$transaction(async (tx) => {
    const existing = await tx.agentPolicy.findUnique({
      where: { agentId: input.agentId },
    });
    if (existing) {
      throw new ConflictError(
        'AGENT_ALREADY_EXISTS',
        `Agent with agentId '${input.agentId}' already exists`
      );
    }

    const row = await tx.agentPolicy.create({
      data: {
        agentId: input.agentId,
        displayName: input.displayName,
        autonomyLevel: input.autonomyLevel ?? 'L0_OBSERVE',
        apiKeyHash,
        isActive: input.isActive ?? true,
      },
    });

    await appendEntry(
      {
        actionType: 'AGENT_POLICY_CREATED',
        payload: {
          agentId: row.agentId,
          displayName: row.displayName,
          autonomyLevel: row.autonomyLevel,
          isActive: row.isActive,
        },
      },
      tx
    );

    return formatAgentPolicyDto(row);
  });
}

export async function updateAgentPolicy(
  agentId: string,
  patch: UpdateAgentPolicyInput
): Promise<AgentPolicyDto> {
  return await prisma.$transaction(async (tx) => {
    const existing = await tx.agentPolicy.findUnique({
      where: { agentId },
    });
    if (!existing) {
      throw new NotFoundError(
        'AGENT_NOT_FOUND',
        `Agent with agentId '${agentId}' not found`
      );
    }

    const before = {
      autonomyLevel: existing.autonomyLevel,
      isActive: existing.isActive,
    };

    const updated = await tx.agentPolicy.update({
      where: { agentId },
      data: {
        ...(patch.autonomyLevel !== undefined
          ? { autonomyLevel: patch.autonomyLevel }
          : {}),
        ...(patch.isActive !== undefined ? { isActive: patch.isActive } : {}),
      },
    });

    const after = {
      autonomyLevel: updated.autonomyLevel,
      isActive: updated.isActive,
    };

    await appendEntry(
      {
        actionType: 'AGENT_POLICY_UPDATED',
        payload: {
          agentId: updated.agentId,
          before,
          after,
        },
      },
      tx
    );

    return formatAgentPolicyDto(updated);
  });
}

export async function listAgents(): Promise<AgentPolicyDto[]> {
  const rows = await prisma.agentPolicy.findMany({
    orderBy: { createdAt: 'desc' },
  });
  return rows.map(formatAgentPolicyDto);
}

export async function getAgentById(agentId: string): Promise<AgentPolicyDto | null> {
  const row = await prisma.agentPolicy.findUnique({
    where: { agentId },
  });
  return row ? formatAgentPolicyDto(row) : null;
}
