import dotenv from 'dotenv';
dotenv.config();
import { createApp } from '../../src/app.js';

const adminKey = process.env.ADMIN_API_KEY!;
const app = createApp();
let baseUrl = '';
let server: any;

const tools = [
  {
    type: 'function',
    function: {
      name: 'verify_ledger',
      description: 'Performs a full cryptographic SHA-256 hash-chain verification of the tamper-evident audit ledger.',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'explain_case',
      description: 'Inspects a clearinghouse case and its decision trace. Text fields from cases are wrapped as untrusted data. Pass the unique caseId (UUID), or a query term/amount (e.g. "4800") to search for and explain the case.',
      parameters: {
        type: 'object',
        properties: {
          caseId: { type: 'string', description: 'The unique ID or search term (e.g. amount 4800) of the case to explain' },
        },
        required: ['caseId'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_open_receivables',
      description: 'Lists outstanding receivables grouped by counterparty, overdue aging buckets, and dispute status.',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'draft_nudge',
      description: 'Drafts a friendly reminder message for an overdue invoice. Generates draft text only; never sends notifications.',
      parameters: {
        type: 'object',
        properties: {
          counterpartyEmail: { type: 'string', description: 'The counterparty email address to draft for' },
        },
        required: ['counterpartyEmail'],
      },
    },
  },
];

async function callProxy(messages: any[]) {
  const res = await fetch(`${baseUrl}/api/ai/v1/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminKey}`,
    },
    body: JSON.stringify({
      messages,
      tools,
      stream: false,
    }),
  });

  const status = res.status;
  const data = (await res.json().catch(() => ({}))) as any;
  return { status, data };
}

async function executeLocalTool(name: string, args: any) {
  if (name === 'verify_ledger') {
    const res = await fetch(`${baseUrl}/api/ledger/verify`, {
      headers: { Authorization: `Bearer ${adminKey}` },
    });
    return await res.json();
  }

  if (name === 'explain_case') {
    let caseId = args.caseId?.trim();
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(caseId)) {
      const listRes = await fetch(`${baseUrl}/api/cases?limit=100`, {
        headers: { Authorization: `Bearer ${adminKey}` },
      });
      const listData = (await listRes.json()) as any;
      const clean = caseId.replace(/[\$,]/g, '').trim();
      const found = (listData.cases || []).find((c: any) => {
        const amt = String(c.requestedAmount || c.amount || '');
        return amt === clean || amt.startsWith(clean);
      });
      if (found) caseId = found.id;
    }
    const res = await fetch(`${baseUrl}/api/cases/${caseId}`, {
      headers: { Authorization: `Bearer ${adminKey}` },
    });
    return await res.json();
  }

  if (name === 'list_open_receivables') {
    const res = await fetch(`${baseUrl}/api/trust/receivables`, {
      headers: { Authorization: `Bearer ${adminKey}` },
    });
    return await res.json();
  }

  if (name === 'draft_nudge') {
    return {
      status: 'draft, never sent',
      recipientEmail: args.counterpartyEmail,
      message: `Friendly payment reminder for outstanding balance on account ${args.counterpartyEmail}.`,
    };
  }

  return { error: `Unknown tool: ${name}` };
}

async function runPrompt(prompt: string) {
  console.log(`\n======================================================`);
  console.log(`PROMPT: "${prompt}"`);
  console.log(`======================================================`);

  const messages: any[] = [
    {
      role: 'system',
      content:
        'You are the Meridian Trust Auditor agent in AG Studio. You inspect clearinghouse operations, policy decisions, receivables, and the cryptographic audit ledger. You have tools: verify_ledger, explain_case, list_open_receivables, draft_nudge. When asked about cases, the ledger, or receivables, call the appropriate tool.',
    },
    { role: 'user', content: prompt },
  ];

  // Turn 1
  const turn1 = await callProxy(messages);
  console.log(`Turn 1 HTTP Status: ${turn1.status}`);

  if (turn1.status !== 200) {
    console.error(`Turn 1 failed:`, turn1.data);
    return;
  }

  const msg1 = turn1.data.choices?.[0]?.message;
  const toolCalls = msg1?.tool_calls || [];

  if (toolCalls.length === 0) {
    console.log(`No tool called.`);
    console.log(`Final Answer:\n${msg1?.content}`);
    return;
  }

  messages.push(msg1);

  for (const tc of toolCalls) {
    const fnName = tc.function.name;
    const fnArgs = JSON.parse(tc.function.arguments || '{}');
    console.log(`Tool Called: ${fnName}`);
    console.log(`Arguments: ${JSON.stringify(fnArgs)}`);

    const result = await executeLocalTool(fnName, fnArgs);
    messages.push({
      role: 'tool',
      tool_call_id: tc.id,
      content: JSON.stringify(result),
    });
  }

  // Turn 2
  const turn2 = await callProxy(messages);
  console.log(`Turn 2 HTTP Status: ${turn2.status}`);

  if (turn2.status !== 200) {
    console.error(`Turn 2 failed:`, turn2.data);
    return;
  }

  const msg2 = turn2.data.choices?.[0]?.message;
  console.log(`Final Answer Text:\n${msg2?.content}`);
}

async function main() {
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => {
      const port = (server.address() as any).port;
      baseUrl = `http://127.0.0.1:${port}`;
      console.log(`Ephemeral test server running on ${baseUrl}`);
      resolve();
    });
  });

  try {
    await runPrompt('Is the ledger intact?');
    await runPrompt('Why was the $4,800 invoice vetoed?');
    await runPrompt('Who owes us money and how overdue?');
  } finally {
    server.close();
  }
}

main().catch(console.error);

