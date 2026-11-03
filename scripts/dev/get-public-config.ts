import dotenv from 'dotenv';
dotenv.config();

async function main() {
  const key = process.env.ADMIN_API_KEY!;
  const res = await fetch('http://localhost:3000/api/config/public', {
    headers: { Authorization: `Bearer ${key}` }
  });
  console.log(`HTTP Status: ${res.status}`);
  const data = (await res.json()) as Record<string, unknown>;
  console.log('Keys:', Object.keys(data));
  console.log('Values:', JSON.stringify(data, null, 2));
}

main().catch(console.error);
