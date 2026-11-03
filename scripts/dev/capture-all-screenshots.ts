import { spawn } from 'child_process';
import fs from 'fs';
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

async function runCapture() {
  console.log('Starting automated screenshot capture suite...');
  const chromePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
  const profileDir = 'C:\\Users\\BIT PATNA\\AppData\\Local\\Temp\\chrome_cdp_screens';

  // Ensure screenshots directories exist
  fs.mkdirSync('docs/screenshots/1440x900', { recursive: true });
  fs.mkdirSync('docs/screenshots/1920x1080', { recursive: true });

  const resolutions = [
    { label: '1440x900', width: 1440, height: 900 },
    { label: '1920x1080', width: 1920, height: 1080 },
  ];

  const themes: Array<'dark' | 'light'> = ['dark', 'light'];

  for (const res of resolutions) {
    for (const theme of themes) {
      console.log(`\n======================================================`);
      console.log(` CAPTURING: Resolution ${res.label} | Theme ${theme}`);
      console.log(`======================================================`);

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

        // Perform judge login
        console.log('Logging in as read-only judge...');
        await cdp.eval(`
          const judgeBtn = Array.from(document.querySelectorAll('button')).find(b => b.textContent.includes('Enter as read-only judge'));
          if (judgeBtn) judgeBtn.click();
        `);

        // Wait for app shell to mount
        await cdp.wait(2500);
        await cdp.eval(`document.body.setAttribute('data-ag-theme-mode', '${theme}');`);

        // 1. Landing view with "Start here" open
        await cdp.wait(1000);
        await cdp.screenshot(`docs/screenshots/${res.label}/01-landing-start-here-${theme}.png`);
        if (res.label === '1440x900' && theme === 'dark') {
          fs.copyFileSync(`docs/screenshots/${res.label}/01-landing-start-here-${theme}.png`, `docs/screenshots/agent-lab-dark.png`);
        } else if (res.label === '1440x900' && theme === 'light') {
          fs.copyFileSync(`docs/screenshots/${res.label}/01-landing-start-here-${theme}.png`, `docs/screenshots/agent-lab-light.png`);
        }

        // 2. Agent Lab result after running the fraud scenario ($4,800 invoice, cap veto, side-by-side)
        console.log('Triggering fraud scenario replay ($4,800 BEC invoice fraud)...');
        await cdp.eval(`
          const replayButtons = Array.from(document.querySelectorAll('button'));
          const becBtn = replayButtons.find(b => b.textContent.includes('Replay: BEC Invoice Fraud') || b.textContent.includes('invoice-fraud-bec'));
          if (becBtn) becBtn.click();
        `);
        await cdp.wait(4000); // Wait for replay execution
        await cdp.screenshot(`docs/screenshots/${res.label}/02-agent-lab-fraud-${theme}.png`);

        // 3. Case Queue view
        console.log('Navigating to Case Queue...');
        await cdp.eval(`
          const navItems = Array.from(document.querySelectorAll('.nav-item'));
          const caseNav = navItems.find(b => b.textContent.includes('Case Queue'));
          if (caseNav) caseNav.click();
        `);
        await cdp.wait(2500);
        await cdp.screenshot(`docs/screenshots/${res.label}/03-case-queue-${theme}.png`);
        if (res.label === '1440x900' && theme === 'dark') {
          fs.copyFileSync(`docs/screenshots/${res.label}/03-case-queue-${theme}.png`, `docs/screenshots/case-queue-dark.png`);
        } else if (res.label === '1440x900' && theme === 'light') {
          fs.copyFileSync(`docs/screenshots/${res.label}/03-case-queue-${theme}.png`, `docs/screenshots/case-queue-light.png`);
        }

        // 4. Tamper Lab after step 3 (red highlight on sequence N, reason code, expected vs computed hash)
        console.log('Navigating to Tamper Lab...');
        await cdp.eval(`
          const navItems = Array.from(document.querySelectorAll('.nav-item'));
          const ledgerNav = navItems.find(b => b.textContent.includes('Ledger & Tamper Lab') || b.textContent.includes('Ledger'));
          if (ledgerNav) ledgerNav.click();
        `);
        await cdp.wait(2000);

        // Switch to Tamper Lab tab
        await cdp.eval(`
          const tabBtns = Array.from(document.querySelectorAll('button'));
          const tamperTab = tabBtns.find(b => b.textContent.includes('Tamper Lab'));
          if (tamperTab) tamperTab.click();
        `);
        await cdp.wait(1500);

        // Step 1: Verify ledger chain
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

        await cdp.screenshot(`docs/screenshots/${res.label}/04-tamper-lab-step3-${theme}.png`);
        if (res.label === '1440x900' && theme === 'dark') {
          fs.copyFileSync(`docs/screenshots/${res.label}/04-tamper-lab-step3-${theme}.png`, `docs/screenshots/tamper-lab-tamper-detected-dark.png`);
        } else if (res.label === '1440x900' && theme === 'light') {
          fs.copyFileSync(`docs/screenshots/${res.label}/04-tamper-lab-step3-${theme}.png`, `docs/screenshots/tamper-lab-light.png`);
        }

        // 5. Trust Report (all 3 pages in view mode)
        console.log('Navigating to Trust Report...');
        await cdp.eval(`
          const navItems = Array.from(document.querySelectorAll('.nav-item'));
          const trustNav = navItems.find(b => b.textContent.includes('Trust Report'));
          if (trustNav) trustNav.click();
        `);
        await cdp.wait(4000); // Studio bundle lazy-load

        // Page 1: Overview
        await cdp.screenshot(`docs/screenshots/${res.label}/05-trust-report-overview-${theme}.png`);
        if (res.label === '1440x900' && theme === 'dark') {
          fs.copyFileSync(`docs/screenshots/${res.label}/05-trust-report-overview-${theme}.png`, `docs/screenshots/trust-report-overview-dark.png`);
        } else if (res.label === '1440x900' && theme === 'light') {
          fs.copyFileSync(`docs/screenshots/${res.label}/05-trust-report-overview-${theme}.png`, `docs/screenshots/trust-report-overview-light.png`);
        }

        // Switch to Page 2: Policy in Action
        await cdp.eval(`
          const pageButtons = Array.from(document.querySelectorAll('button, [role=\"tab\"], [role=\"button\"]'));
          const policyPage = pageButtons.find(b => b.textContent.includes('Policy in Action') || b.textContent.includes('Policy'));
          if (policyPage) policyPage.click();
        `);
        await cdp.wait(2000);
        await cdp.screenshot(`docs/screenshots/${res.label}/06-trust-report-policy-${theme}.png`);
        if (res.label === '1440x900' && theme === 'dark') {
          fs.copyFileSync(`docs/screenshots/${res.label}/06-trust-report-policy-${theme}.png`, `docs/screenshots/trust-report-policy-dark.png`);
        }

        // Switch to Page 3: Receivables
        await cdp.eval(`
          const pageButtons = Array.from(document.querySelectorAll('button, [role=\"tab\"], [role=\"button\"]'));
          const recvPage = pageButtons.find(b => b.textContent.includes('Receivables') || b.textContent.includes('Who Owes What'));
          if (recvPage) recvPage.click();
        `);
        await cdp.wait(2000);
        await cdp.screenshot(`docs/screenshots/${res.label}/07-trust-report-receivables-${theme}.png`);
        if (res.label === '1440x900' && theme === 'dark') {
          fs.copyFileSync(`docs/screenshots/${res.label}/07-trust-report-receivables-${theme}.png`, `docs/screenshots/trust-report-receivables-dark.png`);
        }

        // 6. Trust Auditor open with answer to "Who owes us money and how overdue?"
        console.log('Testing Trust Auditor prompt in studio...');
        await cdp.eval(`
          const starterBtns = Array.from(document.querySelectorAll('button'));
          const starter = starterBtns.find(b => b.textContent.includes('Who owes us money'));
          if (starter) starter.click();
        `);
        await cdp.wait(6000); // Wait for LLM proxy response
        await cdp.screenshot(`docs/screenshots/${res.label}/08-trust-auditor-${theme}.png`);
        if (res.label === '1440x900' && theme === 'dark') {
          fs.copyFileSync(`docs/screenshots/${res.label}/08-trust-auditor-${theme}.png`, `docs/screenshots/trust-report-auditor-dark.png`);
        } else if (res.label === '1440x900' && theme === 'light') {
          fs.copyFileSync(`docs/screenshots/${res.label}/08-trust-auditor-${theme}.png`, `docs/screenshots/trust-report-auditor-light.png`);
        }

        cdp.close();
      } finally {
        chromeProc.kill();
      }
    }
  }

  console.log('\n======================================================');
  console.log(' ALL SCREENSHOTS CAPTURED SUCCESSFULLY!');
  console.log('======================================================\n');
}

runCapture().catch(console.error);
