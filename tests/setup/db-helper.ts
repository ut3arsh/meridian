import { prisma } from '../../src/db/prisma.js';

export async function truncateTables(): Promise<void> {
  await prisma.$executeRawUnsafe(
    'TRUNCATE TABLE audit_ledger_entries, action_tokens, clearinghouse_cases, counterparties, agent_policies, webhook_events CASCADE;'
  );
}
