import { Counterparty, CounterpartyStatus, Prisma } from '@prisma/client';
import { prisma } from '../db/prisma.js';
import { appendEntry } from './ledger.service.js';
import { ConflictError, NotFoundError } from '../lib/errors.js';

export interface CreateCounterpartyInput {
  email: string;
  name: string;
  status?: CounterpartyStatus;
  hasActiveDispute?: boolean;
}

export interface UpdateCounterpartyInput {
  name?: string;
  status?: CounterpartyStatus;
  hasActiveDispute?: boolean;
}

export interface CounterpartyDto {
  id: string;
  email: string;
  name: string;
  status: CounterpartyStatus;
  hasActiveDispute: boolean;
  createdAt: string;
  updatedAt: string;
}

export function formatCounterpartyDto(c: Counterparty): CounterpartyDto {
  return {
    id: c.id,
    email: c.email,
    name: c.name,
    status: c.status,
    hasActiveDispute: c.hasActiveDispute,
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
  };
}

export async function createCounterparty(
  input: CreateCounterpartyInput
): Promise<CounterpartyDto> {
  const normalizedEmail = input.email.toLowerCase().trim();

  return await prisma.$transaction(async (tx) => {
    const existing = await tx.counterparty.findUnique({
      where: { email: normalizedEmail },
    });
    if (existing) {
      throw new ConflictError(
        'COUNTERPARTY_ALREADY_EXISTS',
        `Counterparty with email '${normalizedEmail}' already exists`
      );
    }

    const row = await tx.counterparty.create({
      data: {
        email: normalizedEmail,
        name: input.name.trim(),
        status: input.status ?? 'ACTIVE',
        hasActiveDispute: input.hasActiveDispute ?? false,
      },
    });

    await appendEntry(
      {
        actionType: 'COUNTERPARTY_CREATED',
        payload: {
          counterpartyId: row.id,
          email: row.email,
          name: row.name,
          status: row.status,
          hasActiveDispute: row.hasActiveDispute,
        },
      },
      tx
    );

    return formatCounterpartyDto(row);
  });
}

export async function updateCounterparty(
  id: string,
  patch: UpdateCounterpartyInput
): Promise<CounterpartyDto> {
  return await prisma.$transaction(async (tx) => {
    const existing = await tx.counterparty.findUnique({
      where: { id },
    });
    if (!existing) {
      throw new NotFoundError(
        'COUNTERPARTY_NOT_FOUND',
        `Counterparty with id '${id}' not found`
      );
    }

    const before = {
      name: existing.name,
      status: existing.status,
      hasActiveDispute: existing.hasActiveDispute,
    };

    const updated = await tx.counterparty.update({
      where: { id },
      data: {
        ...(patch.name !== undefined ? { name: patch.name.trim() } : {}),
        ...(patch.status !== undefined ? { status: patch.status } : {}),
        ...(patch.hasActiveDispute !== undefined
          ? { hasActiveDispute: patch.hasActiveDispute }
          : {}),
      },
    });

    const after = {
      name: updated.name,
      status: updated.status,
      hasActiveDispute: updated.hasActiveDispute,
    };

    await appendEntry(
      {
        actionType: 'COUNTERPARTY_UPDATED',
        payload: {
          counterpartyId: updated.id,
          email: updated.email,
          before,
          after,
        },
      },
      tx
    );

    return formatCounterpartyDto(updated);
  });
}

export async function listCounterparties(): Promise<CounterpartyDto[]> {
  const rows = await prisma.counterparty.findMany({
    orderBy: { createdAt: 'desc' },
  });
  return rows.map(formatCounterpartyDto);
}

export async function getCounterpartyByEmail(
  email: string
): Promise<CounterpartyDto | null> {
  const row = await prisma.counterparty.findUnique({
    where: { email: email.toLowerCase().trim() },
  });
  return row ? formatCounterpartyDto(row) : null;
}
