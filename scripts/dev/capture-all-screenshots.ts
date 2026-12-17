import { spawn, ChildProcess } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

class SimpleCDP {
  private ws!: WebSocket;
  private id = 0;
  private pending = new Map<number, (res: any) => void>();

  async connect(wsUrl: string) {
    this.ws = new WebSocket(wsUrl);
    await new Promise((resolve) => {
      this.ws.onopen = resolve;
    });

    this.ws.onmessage = (event) => {
      const msg = JSON.parse(event.data.toString());
      if (msg.id && this.pending.has(msg.id)) {
        this.pending.get(msg.id)!(msg);
        this.pending.delete(msg.id);
      }
    };
  }

  send(method: string, params: any = {}): Promise<any> {
    return new Promise((resolve) => {
      const id = ++this.id;
      this.pending.set(id, resolve);
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression: string): Promise<any> {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    return res.result?.result?.value;
  }

  async wait(ms: number) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async screenshot(filePath: string) {
    const shot = await this.send('Page.captureScreenshot', { format: 'png' });
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(filePath, Buffer.from(shot.result.data, 'base64'));
    console.log(`Saved screenshot: ${filePath} (${shot.result.data.length} bytes)`);
  }

  close() {
    this.ws.close();
  }
}

async function ensureServerRunning(): Promise<ChildProcess | null> {
  try {
    const res = await fetch('http://localhost:3000/api/live');
    if (res.ok) {
      console.log('Server is already running on port 3000.');
      return null;
    }
  } catch {
    // server not running, start it
  }

  console.log('Starting Meridian server on port 3000...');
  const serverProc = spawn('node', ['dist/src/server.js'], {
    stdio: 'pipe',
    env: { ...process.env, PORT: '3000', PUBLIC_JUDGE_LOGIN: 'true' },
  });

  // Wait for /api/live
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    try {
      const res = await fetch('http://localhost:3000/api/live');
      if (res.ok) {
        console.log('Meridian server is live and ready.');
        return serverProc;
      }
    } catch {
      // keep waiting
    }
  }

  throw new Error('Server failed to start on port 3000 within 30s');
}

async function runCapture() {
  console.log('======================================================');
  console.log(' Starting Task 5D Evidence Screenshot Suite');
  console.log(' Both States: (A) Database UP & (B) Database UNREACHABLE');
  console.log('======================================================\n');

  const serverProc = await ensureServerRunning();

  const chromePath = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
  const profileDir = path.join(os.tmpdir(), 'chrome_cdp_screens_5d');

  // Ensure screenshot directories exist
  fs.mkdirSync('docs/screenshots/1920x1080/db-up', { recursive: true });
  fs.mkdirSync('docs/screenshots/1920x1080/db-unreachable', { recursive: true });
  fs.mkdirSync('docs/screenshots/1440x900/db-up', { recursive: true });
  fs.mkdirSync('docs/screenshots/1440x900/db-unreachable', { recursive: true });

  const resolutions = [
    { label: '1920x1080', width: 1920, height: 1080 },
    { label: '1440x900', width: 1440, height: 900 },
  ];

  const themes: Array<'dark' | 'light'> = ['dark', 'light'];

  try {
    for (const res of resolutions) {
      for (const theme of themes) {
        console.log(`\n------------------------------------------------------`);
        console.log(` Capturing [${res.label}] [${theme}] Evidence`);
        console.log(`------------------------------------------------------`);

        const chromeProc = spawn(chromePath, [
          '--headless=new',
          '--remote-debugging-port=9222',
          `--user-data-dir=${profileDir}_${res.label}_${theme}`,
          'http://localhost:3000/console',
        ]);

        await new Promise((resolve) => setTimeout(resolve, 3000));

        try {
          const listRes = await fetch('http://127.0.0.1:9222/json/list');
          const tabs = (await listRes.json()) as any;
          const pageTab = tabs.find((t: any) => t.type === 'page' && t.url.includes('3000'));
          if (!pageTab) {
            throw new Error('Page tab not found in Chrome targets list');
          }

          const cdp = new SimpleCDP();
          await cdp.connect(pageTab.webSocketDebuggerUrl);

          await cdp.send('Page.enable');
          await cdp.send('Runtime.enable');
          await cdp.send('Emulation.setDeviceMetricsOverride', {
            width: res.width,
            height: res.height,
            deviceScaleFactor: 1,
            mobile: false,
          });

          await cdp.wait(2000);

          // Apply theme mode
          await cdp.eval(`document.body.setAttribute('data-ag-theme-mode', '${theme}');`);

          // ==========================================
          // STATE A: DATABASE UP WITH SEEDED DATA
          // ==========================================
          const upDir = `docs/screenshots/${res.label}/db-up`;

          // 0. Login Screen with Judge Login Button
          console.log('Capturing Login Screen with Judge Login...');
          await cdp.screenshot(`${upDir}/00-login-judge-${theme}.png`);

          // Perform Judge Login
          console.log('Logging in as read-only judge...');
          await cdp.eval(`
            const judgeBtn = Array.from(document.querySelectorAll('button')).find(b => b.textContent.includes('Enter as read-only judge'));
            if (judgeBtn) judgeBtn.click();
          `);
          await cdp.wait(2500);
          await cdp.eval(`document.body.setAttribute('data-ag-theme-mode', '${theme}');`);

          // 1. Agent Lab Landing with Compact "Start here" strip
          console.log('Capturing Agent Lab with Compact Start Here Strip...');
          await cdp.wait(1000);
          await cdp.screenshot(`${upDir}/01-agent-lab-hero-${theme}.png`);
          if (res.label === '1440x900' && theme === 'dark') {
            fs.copyFileSync(`${upDir}/01-agent-lab-hero-${theme}.png`, `docs/screenshots/agent-lab-dark.png`);
          } else if (res.label === '1440x900' && theme === 'light') {
            fs.copyFileSync(`${upDir}/01-agent-lab-hero-${theme}.png`, `docs/screenshots/agent-lab-light.png`);
          }

          // 2. Run $4,800 BEC Fraud scenario
          console.log('Replaying BEC Invoice Fraud scenario ($4,800 cap veto)...');
          await cdp.eval(`
            const replayButtons = Array.from(document.querySelectorAll('button'));
            const becBtn = replayButtons.find(b => b.textContent.includes('Replay') || b.textContent.includes('invoice-fraud-bec'));
            if (becBtn) becBtn.click();
          `);
          await cdp.wait(4000);
          await cdp.screenshot(`${upDir}/02-agent-lab-fraud-verdict-${theme}.png`);

          // 3. Case Queue View
          console.log('Navigating to Case Queue...');
          await cdp.eval(`
            const navItems = Array.from(document.querySelectorAll('.nav-item'));
            const caseNav = navItems.find(b => b.textContent.includes('Case Queue'));
            if (caseNav) caseNav.click();
          `);
          await cdp.wait(2500);
          await cdp.screenshot(`${upDir}/03-case-queue-${theme}.png`);
          if (res.label === '1440x900' && theme === 'dark') {
            fs.copyFileSync(`${upDir}/03-case-queue-${theme}.png`, `docs/screenshots/case-queue-dark.png`);
          } else if (res.label === '1440x900' && theme === 'light') {
            fs.copyFileSync(`${upDir}/03-case-queue-${theme}.png`, `docs/screenshots/case-queue-light.png`);
          }

          // 4. Ledger & Tamper Lab (Step 3: Verification Failed)
          console.log('Navigating to Ledger & Tamper Lab...');
          await cdp.eval(`
            const navItems = Array.from(document.querySelectorAll('.nav-item'));
            const ledgerNav = navItems.find(b => b.textContent.includes('Ledger & Tamper Lab') || b.textContent.includes('Ledger'));
            if (ledgerNav) ledgerNav.click();
          `);
          await cdp.wait(2000);

          await cdp.eval(`
            const tabBtns = Array.from(document.querySelectorAll('button'));
            const tamperTab = tabBtns.find(b => b.textContent.includes('Tamper Lab'));
            if (tamperTab) tamperTab.click();
          `);
          await cdp.wait(1500);

          // Step 1: Verify chain
          await cdp.eval(`
            const b = Array.from(document.querySelectorAll('button')).find(btn => btn.textContent.includes('Verify ledger chain'));
            if (b) b.click();
          `);
          await cdp.wait(1000);

          // Step 2: Quick tamper
          await cdp.eval(`
            const b = Array.from(document.querySelectorAll('button')).find(btn => btn.textContent.includes('Quick Tamper Seq #1'));
            if (b) b.click();
          `);
          await cdp.wait(1000);

          // Step 3: Verify again
          await cdp.eval(`
            const b = Array.from(document.querySelectorAll('button')).find(btn => btn.textContent.includes('Verify again'));
            if (b) b.click();
          `);
          await cdp.wait(1500);

          await cdp.screenshot(`${upDir}/04-tamper-lab-step3-${theme}.png`);
          if (res.label === '1440x900' && theme === 'dark') {
            fs.copyFileSync(`${upDir}/04-tamper-lab-step3-${theme}.png`, `docs/screenshots/tamper-lab-tamper-detected-dark.png`);
          } else if (res.label === '1440x900' && theme === 'light') {
            fs.copyFileSync(`${upDir}/04-tamper-lab-step3-${theme}.png`, `docs/screenshots/tamper-lab-light.png`);
          }

          // 5. Trust Report - Page 1 Overview (Veto Funnel horizontal bars)
          console.log('Navigating to Trust Report Overview...');
          await cdp.eval(`
            const navItems = Array.from(document.querySelectorAll('.nav-item'));
            const trustNav = navItems.find(b => b.textContent.includes('Trust Report'));
            if (trustNav) trustNav.click();
          `);
          await cdp.wait(4000);
          await cdp.screenshot(`${upDir}/05-trust-report-overview-${theme}.png`);
          if (res.label === '1440x900' && theme === 'dark') {
            fs.copyFileSync(`${upDir}/05-trust-report-overview-${theme}.png`, `docs/screenshots/trust-report-overview-dark.png`);
          } else if (res.label === '1440x900' && theme === 'light') {
            fs.copyFileSync(`${upDir}/05-trust-report-overview-${theme}.png`, `docs/screenshots/trust-report-overview-light.png`);
          }

          // 6. Trust Report - Page 2 Policy in Action (Rule Failure Heatmap)
          console.log('Switching to Trust Report Policy in Action...');
          await cdp.eval(`
            const pageButtons = Array.from(document.querySelectorAll('button, [role=\"tab\"], [role=\"button\"]'));
            const policyPage = pageButtons.find(b => b.textContent.includes('Policy in Action') || b.textContent.includes('Policy'));
            if (policyPage) policyPage.click();
          `);
          await cdp.wait(2000);
          await cdp.screenshot(`${upDir}/06-trust-report-policy-${theme}.png`);
          if (res.label === '1440x900' && theme === 'dark') {
            fs.copyFileSync(`${upDir}/06-trust-report-policy-${theme}.png`, `docs/screenshots/trust-report-policy-dark.png`);
          }

          // 7. Trust Report - Page 3 Receivables (Who Owes What)
          console.log('Switching to Trust Report Receivables...');
          await cdp.eval(`
            const pageButtons = Array.from(document.querySelectorAll('button, [role=\"tab\"], [role=\"button\"]'));
            const recvPage = pageButtons.find(b => b.textContent.includes('Receivables') || b.textContent.includes('Who Owes What'));
            if (recvPage) recvPage.click();
          `);
          await cdp.wait(2000);
          await cdp.screenshot(`${upDir}/07-trust-report-receivables-${theme}.png`);
          if (res.label === '1440x900' && theme === 'dark') {
            fs.copyFileSync(`${upDir}/07-trust-report-receivables-${theme}.png`, `docs/screenshots/trust-report-receivables-dark.png`);
          }

          // 8. Trust Auditor Tool
          console.log('Capturing Trust Auditor Tool bar...');
          await cdp.eval(`
            const starterBtns = Array.from(document.querySelectorAll('button'));
            const starter = starterBtns.find(b => b.textContent.includes('Who owes us money'));
            if (starter) starter.click();
          `);
          await cdp.wait(2000);
          await cdp.screenshot(`${upDir}/08-trust-auditor-${theme}.png`);
          if (res.label === '1440x900' && theme === 'dark') {
            fs.copyFileSync(`${upDir}/08-trust-auditor-${theme}.png`, `docs/screenshots/trust-report-auditor-dark.png`);
          } else if (res.label === '1440x900' && theme === 'light') {
            fs.copyFileSync(`${upDir}/08-trust-auditor-${theme}.png`, `docs/screenshots/trust-report-auditor-light.png`);
          }

          // 9. Policy View (7-day hit counts, snapshot recorded label)
          console.log('Navigating to Policy view...');
          await cdp.eval(`
            const navItems = Array.from(document.querySelectorAll('.nav-item'));
            const polNav = navItems.find(b => b.textContent.includes('Policy') && !b.textContent.includes('Report'));
            if (polNav) polNav.click();
          `);
          await cdp.wait(2000);
          await cdp.screenshot(`${upDir}/09-policy-view-${theme}.png`);

          // 10. Counterparties & Agents View
          console.log('Navigating to Counterparties view...');
          await cdp.eval(`
            const navItems = Array.from(document.querySelectorAll('.nav-item'));
            const cpNav = navItems.find(b => b.textContent.includes('Counterparties'));
            if (cpNav) cpNav.click();
          `);
          await cdp.wait(2000);
          await cdp.screenshot(`${upDir}/10-counterparties-view-${theme}.png`);

          // 11. Ledger Pill Popover
          console.log('Opening Ledger Pill Popover...');
          await cdp.eval(`
            const pillBtn = document.querySelector('.integrity-pill-btn');
            if (pillBtn) pillBtn.click();
          `);
          await cdp.wait(1000);
          await cdp.screenshot(`${upDir}/11-ledger-pill-popover-${theme}.png`);

          // Close modal
          await cdp.eval(`
            const closeBtn = Array.from(document.querySelectorAll('button')).find(b => b.title?.includes('Close') || b.textContent.includes('Close'));
            if (closeBtn) closeBtn.click();
          `);
          await cdp.wait(1000);

          // ==========================================
          // STATE B: DATABASE UNREACHABLE (ERROR UI)
          // ==========================================
          const unreachDir = `docs/screenshots/${res.label}/db-unreachable`;
          console.log('\n--- Injecting Database Unreachable State (503 DB_UNAVAILABLE) ---');

          await cdp.eval(`
            window.__originalFetch = window.fetch;
            window.fetch = async function(...args) {
              const url = String(args[0]);
              // Mock 503 DB_UNAVAILABLE on database-dependent API routes
              if (
                url.includes('/api/cases') ||
                url.includes('/api/ledger') ||
                url.includes('/api/policy') ||
                url.includes('/api/trust') ||
                url.includes('/api/counterparties') ||
                url.includes('/api/agents')
              ) {
                return new Response(JSON.stringify({
                  error: 'DB_UNAVAILABLE',
                  message: 'Database connection refused: could not connect to server at localhost:5432'
                }), {
                  status: 503,
                  headers: { 'Content-Type': 'application/json' }
                });
              }
              return window.__originalFetch.apply(this, args);
            };
          `);

          // Trigger re-poll on ledger pill to show amber CANNOT VERIFY state
          await cdp.eval(`
            if (window.__pollLedgerIntegrity) {
              window.__pollLedgerIntegrity();
            }
          `);
          await cdp.wait(2000);

          // 1. Case Queue Error UI (Shared ErrorAlert, collapsed detail, NO empty state)
          console.log('Capturing Case Queue Error UI (DB Unreachable)...');
          await cdp.eval(`
            const navItems = Array.from(document.querySelectorAll('.nav-item'));
            const caseNav = navItems.find(b => b.textContent.includes('Case Queue'));
            if (caseNav) caseNav.click();
          `);
          await cdp.wait(2000);
          await cdp.screenshot(`${unreachDir}/unreachable-01-case-queue-error-${theme}.png`);

          // 2. Trust Report Error UI
          console.log('Capturing Trust Report Error UI (DB Unreachable)...');
          await cdp.eval(`
            const navItems = Array.from(document.querySelectorAll('.nav-item'));
            const trustNav = navItems.find(b => b.textContent.includes('Trust Report'));
            if (trustNav) trustNav.click();
          `);
          await cdp.wait(2000);
          await cdp.screenshot(`${unreachDir}/unreachable-02-trust-report-error-${theme}.png`);

          // 3. Policy Error UI
          console.log('Capturing Policy Error UI (DB Unreachable)...');
          await cdp.eval(`
            const navItems = Array.from(document.querySelectorAll('.nav-item'));
            const polNav = navItems.find(b => b.textContent.includes('Policy') && !b.textContent.includes('Report'));
            if (polNav) polNav.click();
          `);
          await cdp.wait(2000);
          await cdp.screenshot(`${unreachDir}/unreachable-03-policy-error-${theme}.png`);

          // 4. Counterparties Error UI
          console.log('Capturing Counterparties Error UI (DB Unreachable)...');
          await cdp.eval(`
            const navItems = Array.from(document.querySelectorAll('.nav-item'));
            const cpNav = navItems.find(b => b.textContent.includes('Counterparties'));
            if (cpNav) cpNav.click();
          `);
          await cdp.wait(2000);
          await cdp.screenshot(`${unreachDir}/unreachable-04-counterparties-error-${theme}.png`);

          // 5. Ledger Audit Error UI & Amber CANNOT VERIFY Pill
          console.log('Capturing Ledger Audit Error UI & Amber Pill (DB Unreachable)...');
          await cdp.eval(`
            const navItems = Array.from(document.querySelectorAll('.nav-item'));
            const ledgerNav = navItems.find(b => b.textContent.includes('Ledger'));
            if (ledgerNav) ledgerNav.click();
          `);
          await cdp.wait(2000);
          await cdp.screenshot(`${unreachDir}/unreachable-05-ledger-audit-error-${theme}.png`);

          // 6. Amber CANNOT VERIFY Pill Detail in Topbar
          console.log('Capturing Amber Ledger Pill Detail...');
          await cdp.screenshot(`${unreachDir}/unreachable-06-ledger-pill-amber-${theme}.png`);

          cdp.close();
        } finally {
          chromeProc.kill();
        }
      }
    }
  } finally {
    if (serverProc) {
      serverProc.kill();
    }
  }

  console.log('\n======================================================');
  console.log(' ALL EVIDENCE SCREENSHOTS CAPTURED SUCCESSFULLY!');
  console.log('======================================================\n');
}

runCapture().catch(console.error);
