import dotenv from 'dotenv';
dotenv.config();

async function checkAuth() {
  const adminKey = process.env.ADMIN_API_KEY;
  const viewerKey = process.env.VIEWER_API_KEY;

  console.log('--- Checking /console ---');
  try {
    const resConsole = await fetch('http://localhost:3000/console');
    console.log(`/console status: ${resConsole.status}`);
  } catch {
    console.log('Server not reachable at http://localhost:3000');
    return;
  }

  console.log('\n--- Checking /api/me with ADMIN_API_KEY ---');
  if (adminKey) {
    const resAdmin = await fetch('http://localhost:3000/api/me', {
      headers: { Authorization: `Bearer ${adminKey}` },
    });
    const body = (await resAdmin.json().catch(() => ({}))) as { role?: string };
    console.log(`Status: ${resAdmin.status}, Role: ${body.role ?? 'none'}`);
  } else {
    console.log('ADMIN_API_KEY not found in environment');
  }

  console.log('\n--- Checking /api/me with VIEWER_API_KEY ---');
  if (viewerKey) {
    const resViewer = await fetch('http://localhost:3000/api/me', {
      headers: { Authorization: `Bearer ${viewerKey}` },
    });
    const body = (await resViewer.json().catch(() => ({}))) as { role?: string };
    console.log(`Status: ${resViewer.status}, Role: ${body.role ?? 'none'}`);
  } else {
    console.log('VIEWER_API_KEY not found in environment');
  }

  console.log('\n--- Checking /api/me with INVALID KEY ---');
  const resInvalid = await fetch('http://localhost:3000/api/me', {
    headers: { Authorization: `Bearer invalid-wrong-key-0000000000000000000` },
  });
  console.log(`Status: ${resInvalid.status}`);
}

checkAuth().catch(console.error);
