import dotenv from 'dotenv';
dotenv.config();
import { prisma } from '../../src/db/prisma.js';
import { transitionCase } from '../../src/domain/case-state-machine.js';
import { appendEntry } from '../../src/services/ledger.service.js';

async function main() {
  const caseId = 'acbc75cf-993b-4b42-a928-384844054f62';
  try {
    await prisma.$transaction(async (tx) => {
      console.log('Attempting CLEARED -> TOKEN_ISSUED...');
      await transitionCase(tx, caseId, 'CLEARED', 'TOKEN_ISSUED');
      console.log('Transitioned to TOKEN_ISSUED!');
      await appendEntry(
        {
          caseId,
          actionType: 'TOKEN_ISSUED',
          amount: '85.00',
          currency: 'USD',
          status: 'TOKEN_ISSUED',
          payload: { synthetic: true },
        },
        tx
      );
      console.log('Appended TOKEN_ISSUED ledger entry!');
      await transitionCase(tx, caseId, 'TOKEN_ISSUED', 'EXECUTED', {
        draftInvoiceId: 'SYNTH-INV-1',
        paypalInvoiceNumber: 'SYNTH-INV-1',
      });
      console.log('Transitioned to EXECUTED!');
    });
    console.log('Transaction succeeded!');
  } catch (err) {
    console.error('Transaction error:', err);
  }
}

main()
  .catch(console.error)
  .finally(() => prisma.$disconnect());
