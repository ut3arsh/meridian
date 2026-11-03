import dotenv from 'dotenv';
dotenv.config();
import { prisma } from '../../src/db/prisma.js';

async function main() {
  const executedCases = await prisma.clearinghouseCase.findMany({
    where: { idempotencyKey: { startsWith: 'console-demo-executed' } },
    select: { id: true, idempotencyKey: true, status: true, requestedAmount: true, rejectionReason: true },
  });
  console.log('console-demo-executed cases in DB:', executedCases);
}

main()
  .catch(console.error)
  .finally(() => prisma.$disconnect());
