import dotenv from 'dotenv';
dotenv.config();
import { getReceivables } from '../../src/services/trust.service.js';
import { prisma } from '../../src/db/prisma.js';

async function main() {
  const result = await getReceivables();
  console.log('Receivables count:', result.receivables.length);
  console.log('Receivables:', JSON.stringify(result, null, 2));
}

main()
  .catch(console.error)
  .finally(() => prisma.$disconnect());
