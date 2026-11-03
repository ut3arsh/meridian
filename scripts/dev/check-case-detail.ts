import dotenv from 'dotenv';
dotenv.config();
import { prisma } from '../../src/db/prisma.js';

async function main() {
  const c = await prisma.clearinghouseCase.findFirst({
    where: { idempotencyKey: 'console-demo-executed-2' },
    include: { ledgerEntries: true, actionTokens: true },
  });
  console.log('Case:', c);
}

main()
  .catch(console.error)
  .finally(() => prisma.$disconnect());
