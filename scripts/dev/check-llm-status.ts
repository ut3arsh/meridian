import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

const groqKey = process.env.LLM_API_KEY || process.env.GROQ_API_KEY;

async function checkProvider() {
  if (!groqKey) {
    console.log('Groq: API key not set');
    return;
  }

  try {
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${groqKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: 'openai/gpt-oss-120b',
        messages: [{ role: 'user', content: 'ping' }],
        max_tokens: 5,
      }),
    });
    console.log(`Groq HTTP status: ${res.status}`);
  } catch (err) {
    console.log('Groq HTTP error: fetch failed');
  }
}

checkProvider();
