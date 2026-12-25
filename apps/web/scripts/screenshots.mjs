// Regenerates docs/screenshots. Requires the API (:3001) and dashboard (:3000) to be running.
//   PW_CHANNEL=msedge node apps/web/scripts/screenshots.mjs
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const out = path.join(root, 'docs/screenshots');
const WEB = process.env.WEB_URL ?? 'http://localhost:3000';
const API = process.env.API_URL ?? 'http://127.0.0.1:3001';
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined });
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
  colorScheme: 'light',
  locale: 'en-US',
});
const page = await context.newPage();

await page.goto(WEB);
await page.waitForLoadState('networkidle');
await page.screenshot({ path: path.join(out, 'home.png') });

await page.getByLabel('Name (optional)').fill('Payment webhook test');
await page.getByRole('button', { name: /create a bin/i }).click();
await page.waitForURL(/\/dashboard\/bin_/);
await page.getByText('Waiting for the first request').waitFor();
const id = new URL(page.url()).pathname.split('/').pop();

execFileSync('bash', [path.join(root, 'examples/send.sh'), `${API}/b/${id}`], { stdio: 'ignore' });
await page.getByRole('button', { name: /application\/json/ }).waitFor();
await page.getByRole('button', { name: /application\/json/ }).click();
await page.getByLabel('Formatted JSON body').waitFor();
await page.mouse.move(0, 0);
await page.waitForTimeout(2500);
await page.screenshot({ path: path.join(out, 'dashboard.png') });

await page.getByRole('button', { name: 'Switch to dark theme' }).click();
await page.waitForTimeout(250);
await page.screenshot({ path: path.join(out, 'dashboard-dark.png') });

await browser.close();
