import dotenv from 'dotenv';
dotenv.config();

async function main() {
  const adminKey = process.env.ADMIN_API_KEY;
  if (!adminKey) {
    console.error('ADMIN_API_KEY not found in environment');
    process.exit(1);
  }

  const port = process.env.PORT || '3000';
  const url = `http://127.0.0.1:${port}/api/ai/v1/chat/completions`;

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminKey}`,
      },
      body: JSON.stringify({
        messages: [{ role: 'user', content: 'Say hello in 5 words' }],
      }),
    });

    const status = res.status;
    const body = (await res.json().catch(() => ({}))) as {
      model?: string;
      usage?: {
        prompt_tokens?: number;
        completion_tokens?: number;
        total_tokens?: number;
      };
      error?: { code?: string; message?: string };
    };

    console.log(`HTTP Status: ${status}`);
    if (status === 200) {
      console.log(`Model Label: ${body.model ?? 'unknown'}`);
      console.log(
        `Token Counts: prompt=${body.usage?.prompt_tokens ?? 0}, completion=${
          body.usage?.completion_tokens ?? 0
        }, total=${body.usage?.total_tokens ?? 0}`
      );
    } else {
      console.log(`Error Code: ${body.error?.code ?? 'UNKNOWN_ERROR'}`);
    }
  } catch (err) {
    console.error('Smoke test fetch failed:', err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}

main();
