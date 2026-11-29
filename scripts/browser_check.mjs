import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const PORT = 18085;
const BASE = `http://127.0.0.1:${PORT}`;
const dataDir = mkdtempSync(join(tmpdir(), 'tareekh-e2e-'));

async function waitForHealth(timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error('Server did not become healthy in time');
}

async function launchBrowser() {
  for (const channel of ['msedge', 'chrome', undefined]) {
    try {
      return await chromium.launch({ headless: true, ...(channel ? { channel } : {}) });
    } catch {
      // try next
    }
  }
  throw new Error('Could not launch Chromium/Edge/Chrome with playwright-core');
}

const server = spawn(process.execPath, ['server/dist/index.js'], {
  env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, CLOCK: 'demo', ADMIN_PASSWORD: 'tareekh-demo' },
  stdio: 'ignore',
});

let browser;
try {
  await waitForHealth();
  browser = await launchBrowser();
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));

  // 1. Simulator flow: start call -> PIN 1234 -> pick case 1 -> ask next date
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.getByTestId('start-call').click();
  await page.getByTestId('question-input').waitFor({ state: 'visible' });
  await page.getByTestId('question-input').fill('1234');
  await page.getByTestId('send-question').click();
  await page.getByTestId('case-1').click();
  await page.getByTestId('question-input').fill('अगली तारीख़ कब है?');
  await page.getByTestId('send-question').click();
  await page.getByText(/4 दिसंबर|December 4|4 December/i).first().waitFor({ timeout: 5000 });

  // 2. Volunteer desk login
  await page.goto(`${BASE}/admin`, { waitUntil: 'networkidle' });
  await page.locator('input[type="password"]').fill('tareekh-demo');
  await page.locator('button[type="submit"]').click();
  await page.getByText(/OS 214\/2019/i).first().waitFor({ timeout: 5000 });

  if (errors.length) throw new Error(`Browser page errors: ${errors.join('; ')}`);
  console.log('E2E browser smoke check PASSED (simulator + /admin, 0 page errors)');
} finally {
  await browser?.close();
  server.kill();
  rmSync(dataDir, { recursive: true, force: true });
}
