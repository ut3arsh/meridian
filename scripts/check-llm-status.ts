import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

const geminiKey = process.env.LLM_API_KEY || process.env.GEMINI_API_KEY;
const groqKey = process.env.LLM_FALLBACK_API_KEY || process.env.GROQ_API_KEY;

async function checkProviders() {
  if (!geminiKey) {
    console.log('Gemini: API key not set');
  } else {
    try {
      const res = await fetch('https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${geminiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'gemini-flash-latest',
          messages: [{ role: 'user', content: 'ping' }],
          max_tokens: 5,
        }),
      });
      console.log(`Gemini HTTP status: ${res.status}`);
    } catch (err) {
      console.log('Gemini HTTP error: fetch failed');
    }
  }

  if (!groqKey) {
    console.log('Groq: API key not set');
  } else {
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
}

checkProviders();
