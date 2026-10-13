import { env } from '../src/config/env.js';
import { appendEntry } from '../src/services/ledger.service.js';
import { prisma } from '../src/db/prisma.js';

async function main() {
  if (env.NODE_ENV === 'production') {
    console.error('Refusing to seed ledger in production!');
    process.exit(1);
  }

  console.log('Seeding ledger with sample entries...');

  const sampleEntries = [
    {
      actionType: 'CASE_CREATED',
      amount: '1250.00',
      currency: 'USD',
      status: 'PENDING',
      payload: {
        agentId: 'agent-ops-01',
        recipientEmail: 'client-acme@example.com',
        description: 'Monthly cloud consulting fee',
      },
    },
    {
      actionType: 'POLICY_EVALUATED',
      amount: '1250.00',
      currency: 'USD',
      status: 'PENDING',
      payload: {
        policyId: 'policy-max-limit-check',
        allowed: true,
        confidence: '0.985',
      },
    },
    {
      actionType: 'INVOICE_DRAFTED',
      amount: '1250.00',
      currency: 'USD',
      status: 'TOKEN_ISSUED',
      payload: {
        draftInvoiceId: 'INV2-SAMPLE-DRAFT-01',
        issuedAt: new Date().toISOString(),
      },
    },
    {
      actionType: 'TOKEN_MINTED',
      amount: '1250.00',
      currency: 'USD',
      status: 'EXECUTED',
      payload: {
        tokenId: 'token-uuid-sample',
        expiresInSeconds: 3600,
      },
    },
    {
      actionType: 'INVOICE_SENT',
      amount: '1250.00',
      currency: 'USD',
      status: 'SETTLED',
      payload: {
        paypalInvoiceId: 'INV2-REAL-PAYPAL-ID',
        sentAt: new Date().toISOString(),
      },
    },
  ];

  for (const entry of sampleEntries) {
    const created = await appendEntry(entry);
    console.log(
      `Appended sequence #${created.sequenceNum}: ${created.actionType} (hash: ${created.currentHash.substring(0, 16)}...)`
    );
  }

  console.log('✅ Seeding complete.');
}

main()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
