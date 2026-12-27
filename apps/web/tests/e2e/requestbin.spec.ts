import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

const API = 'http://127.0.0.1:3101';

async function createBinViaUi(page: Page, name?: string) {
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  if (name) await page.getByLabel('Name (optional)').fill(name);
  await page.getByRole('button', { name: /create a bin/i }).click();
  await page.waitForURL(/\/dashboard\/bin_/);
  const id = new URL(page.url()).pathname.split('/').pop()!;
  await expect(page.getByRole('status').filter({ hasText: 'Live' })).toBeVisible();
  return { id, captureUrl: `${API}/b/${id}` };
}

async function send(
  request: APIRequestContext,
  url: string,
  init: Parameters<APIRequestContext['fetch']>[1],
) {
  const res = await request.fetch(url, init);
  expect(res.status()).toBe(200);
}

test('journey A/B: create a bin, send a webhook, inspect it live', async ({ page, request }) => {
  const { id, captureUrl } = await createBinViaUi(page, 'Payment webhook test');

  await expect(page.getByRole('heading', { name: 'Payment webhook test' })).toBeVisible();
  await expect(page.getByText('Waiting for the first request')).toBeVisible();
  await expect(page.getByLabel('Capture URL')).toHaveValue(captureUrl);
  await expect(page).not.toHaveURL(/token/);

  await send(request, `${captureUrl}?source=local&tag=a&tag=b`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-debug-token': 'demo-token',
      authorization: 'Bearer sk_live_super_secret',
      cookie: 'sid=abc123',
    },
    data: { event: 'payment.succeeded', id: 'evt_123', amount: 4990, currency: 'BRL' },
  });

  const row = page.getByRole('button', { name: /POST/ });
  await expect(row).toBeVisible();
  await expect(row).toContainText('application/json');
  await row.click();

  await expect(page.getByText('source', { exact: true })).toBeVisible();
  await expect(page.getByText('local', { exact: true })).toBeVisible();
  await expect(page.getByText('demo-token')).toBeVisible();

  const json = page.getByLabel('Formatted JSON body');
  await expect(json).toContainText('"event": "payment.succeeded"');
  await expect(json).toContainText('"amount": 4990');
  await page.getByRole('tab', { name: 'Raw' }).click();
  await expect(page.getByLabel('Raw body')).toHaveText(
    '{"event":"payment.succeeded","id":"evt_123","amount":4990,"currency":"BRL"}',
  );

  // sensitive headers are masked until explicitly revealed
  await expect(page.locator('body')).not.toContainText('sk_live_super_secret');
  await expect(page.getByText('hidden')).toHaveCount(2);
  await page.getByRole('button', { name: 'Reveal sensitive' }).click();
  await expect(page.getByText('Bearer sk_live_super_secret')).toBeVisible();
  await expect(page.getByText('sid=abc123')).toBeVisible();
  await page.getByRole('button', { name: 'Hide sensitive' }).click();
  await expect(page.locator('body')).not.toContainText('sk_live_super_secret');

  // a second request arrives without reloading and does not steal the selection
  await send(request, captureUrl, { method: 'GET' });
  await expect(page.getByRole('button', { name: /GET/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /POST/ })).toHaveAttribute('aria-current', 'true');

  expect(id).toMatch(/^bin_/);
});

test('journey C: non-JSON body, form data and empty body', async ({ page, request }) => {
  const { captureUrl } = await createBinViaUi(page);

  await send(request, captureUrl, {
    method: 'PUT',
    headers: { 'content-type': 'text/plain' },
    data: 'hello from a plain text webhook',
  });
  await page.getByRole('button', { name: /PUT/ }).click();
  await expect(page.getByLabel('Raw body')).toHaveText('hello from a plain text webhook');
  await expect(page.getByRole('tab', { name: 'Pretty' })).toHaveCount(0);

  await send(request, captureUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    data: 'a=1&b=two%20words',
  });
  await page.getByRole('button', { name: /x-www-form-urlencoded/ }).click();
  await expect(page.getByText('two words')).toBeVisible();

  await send(request, captureUrl, { method: 'DELETE' });
  await page.getByRole('button', { name: /DELETE/ }).click();
  await expect(page.getByText('This request has no body.')).toBeVisible();
});

test('captured HTML is rendered inertly', async ({ page, request }) => {
  const { captureUrl } = await createBinViaUi(page);
  const title = await page.title();
  const payload =
    '<img src=x onerror="document.title=\'pwned\'"><script>document.title="pwned"</script>';

  await send(request, `${captureUrl}/<b>bold</b>?q=${encodeURIComponent(payload)}`, {
    method: 'POST',
    headers: { 'content-type': 'text/html', 'x-evil': payload },
    data: payload,
  });
  await page.getByRole('button', { name: /POST/ }).click();
  await expect(page.getByLabel('Raw body')).toHaveText(payload);

  await expect(page.locator('main img, main script, main b')).toHaveCount(0);
  expect(await page.title()).toBe(title);
});

test('search finds text inside headers and bodies and a request that arrives later', async ({
  page,
  request,
}) => {
  const { captureUrl } = await createBinViaUi(page);
  await send(request, `${captureUrl}/one`, {
    method: 'POST',
    headers: { 'content-type': 'text/plain' },
    data: 'order ORD-7781 shipped',
  });
  await send(request, `${captureUrl}/two`, {
    method: 'PUT',
    headers: { 'x-trace-id': 'trace-9f3a' },
  });
  await expect(page.getByRole('button', { name: /PUT/ })).toBeVisible();

  await page.getByLabel('Filter requests').fill('ord-7781');
  await expect(page.getByText(/found in body/)).toBeVisible();
  await expect(page.getByRole('button', { name: /PUT/ })).toHaveCount(0);

  await page.getByLabel('Filter requests').fill('trace-9f3a');
  await expect(page.getByText(/found in headers/)).toBeVisible();
  await expect(page.getByRole('button', { name: /POST/ })).toHaveCount(0);

  await send(request, `${captureUrl}/three`, {
    method: 'PATCH',
    headers: { 'x-trace-id': 'trace-9f3a-again' },
  });
  await expect(page.getByRole('button', { name: /PATCH/ })).toBeVisible();
});

test('search filters the list and pause buffers new requests', async ({ page, request }) => {
  const { captureUrl } = await createBinViaUi(page);
  await send(request, `${captureUrl}/alpha`, { method: 'POST' });
  await send(request, `${captureUrl}/beta`, { method: 'PUT' });
  await expect(page.getByRole('button', { name: /PUT/ })).toBeVisible();

  await page.getByLabel('Filter requests').fill('alpha');
  await expect(page.getByRole('button', { name: /POST/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /PUT/ })).toHaveCount(0);
  await page.getByLabel('Filter requests').fill('zzz');
  await expect(page.getByText(/No requests match/)).toBeVisible();
  await page.getByRole('button', { name: 'Clear filter' }).click();

  await page.getByRole('button', { name: 'Pause' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Paused' })).toBeVisible();
  await send(request, `${captureUrl}/gamma`, { method: 'PATCH' });
  await expect(page.getByText('1 new request while paused')).toBeVisible();
  await expect(page.getByRole('button', { name: /PATCH/ })).toHaveCount(0);
  await page.getByText('1 new request while paused').click();
  await expect(page.getByRole('button', { name: /PATCH/ })).toBeVisible();
});

test('multipart uploads show their parts and keep the raw body', async ({ page, request }) => {
  const { captureUrl } = await createBinViaUi(page);
  await send(request, captureUrl, {
    method: 'POST',
    multipart: {
      title: 'Quarterly report',
      file: {
        name: 'chart.png',
        mimeType: 'image/png',
        buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0xfe]),
      },
    },
  });
  await page.getByRole('button', { name: /POST/ }).click();

  await expect(page.getByRole('tab', { name: 'Parts (2)', selected: true })).toBeVisible();
  await expect(page.getByLabel('Value of title')).toHaveText('Quarterly report');
  await expect(page.getByText('chart.png')).toBeVisible();
  await expect(page.getByText('image/png')).toBeVisible();
  await expect(page.getByText(/Binary content, 7 B/)).toBeVisible();

  await page.getByRole('tab', { name: 'Raw' }).click();
  await expect(page.getByLabel('Raw body')).toBeVisible();
  await expect(page.getByText(/shown as base64/)).toBeVisible();
});

test('copy buttons put the URL and curl command on the clipboard', async ({ page }) => {
  const { captureUrl } = await createBinViaUi(page);
  await page.getByRole('button', { name: 'Copy URL' }).click();
  await expect(page.getByRole('button', { name: /Copy URL|Copied/ })).toBeVisible();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(captureUrl);

  await page.getByRole('button', { name: 'curl', exact: true }).click();
  await page.locator('.rb-pop').getByRole('button', { name: 'Copy', exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toContain(`curl -X POST '${captureUrl}?source=local'`);
});

test('copy as cURL rebuilds the captured request without secrets', async ({ page, request }) => {
  const { captureUrl } = await createBinViaUi(page);
  await send(request, `${captureUrl}/hooks/stripe?source=e2e`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer sk_live_super_secret' },
    data: { event: 'payment.succeeded' },
  });
  await page.getByRole('button', { name: /POST/ }).click();
  await page.getByRole('button', { name: 'Copy as cURL' }).click();

  const command = () => page.evaluate(() => navigator.clipboard.readText());
  await expect.poll(command).toContain(`curl -X POST '${captureUrl}/hooks/stripe?source=e2e'`);
  await expect.poll(command).toContain(`-H 'content-type: application/json'`);
  await expect.poll(command).toContain(`--data-raw '{"event":"payment.succeeded"}'`);
  expect(await command()).not.toContain('sk_live_super_secret');
});

test('edit a captured request and copy it as cURL, with credentials left out', async ({
  page,
  request,
}) => {
  const { captureUrl } = await createBinViaUi(page);
  await send(request, `${captureUrl}/hooks/stripe?source=e2e`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer sk_live_super_secret' },
    data: { event: 'payment.succeeded' },
  });
  await page.getByRole('button', { name: /POST/ }).click();
  await page.getByRole('button', { name: 'Replay' }).click();

  const dialog = page.getByRole('dialog', { name: 'Edit and replay' });
  await expect(dialog.getByRole('alert')).toHaveText('Enter the URL to send to.');
  await expect(dialog.getByText(/credentials: authorization/)).toBeVisible();

  await dialog.getByLabel('Send to').fill('http://localhost:3000/webhooks');
  await dialog.getByLabel('Method').selectOption('PUT');
  await dialog.getByLabel('Body').fill('{"event":"edited"}');
  const preview = dialog.getByLabel('cURL command');
  await expect(preview).toContainText(`curl -X PUT 'http://localhost:3000/webhooks'`);
  await expect(preview).toContainText(`--data-raw '{"event":"edited"}'`);
  await expect(preview).not.toContainText('sk_live_super_secret');

  await dialog.getByRole('button', { name: 'Copy as cURL' }).click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toContain(`-H 'x-requestbin-replay: `);
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toHaveCount(0);

  await page.getByRole('button', { name: 'Replay' }).click();
  await expect(page.getByLabel('Send to')).toHaveValue(
    'http://localhost:3000/webhooks/hooks/stripe?source=e2e',
  );
});

test('export the whole bin as HAR and as JSON, credentials only on request', async ({
  page,
  request,
}) => {
  const { captureUrl } = await createBinViaUi(page);
  await send(request, `${captureUrl}/first`, {
    method: 'POST',
    headers: { authorization: 'Bearer sk_live_export_secret' },
    data: 'one',
  });
  await send(request, `${captureUrl}/second`, { method: 'PUT', data: 'two' });
  await expect(page.getByRole('button', { name: /PUT/ })).toBeVisible();

  const save = async (format: RegExp, credentials = false) => {
    await page.getByRole('button', { name: 'Export', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Export requests' });
    await dialog.getByLabel(format).check();
    if (credentials) await dialog.getByLabel(/Include credentials/).check();
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      dialog.getByRole('button', { name: 'Export', exact: true }).click(),
    ]);
    const { readFile } = await import('node:fs/promises');
    return {
      name: download.suggestedFilename(),
      text: await readFile((await download.path())!, 'utf8'),
    };
  };

  const har = await save(/HAR/);
  expect(har.name).toMatch(/^bin_.*\.har$/);
  const entries = JSON.parse(har.text).log.entries;
  expect(entries.map((e: { request: { method: string } }) => e.request.method)).toEqual([
    'POST',
    'PUT',
  ]);
  expect(har.text).not.toContain('sk_live_export_secret');

  const json = await save(/JSON/, true);
  expect(json.name).toMatch(/\.json$/);
  expect(JSON.parse(json.text)).toMatchObject({ redacted: false });
  expect(json.text).toContain('Bearer sk_live_export_secret');
});

test('custom response: configure, receive it, then reset to the default', async ({
  page,
  request,
}) => {
  const { captureUrl } = await createBinViaUi(page);
  await page.getByRole('button', { name: 'Custom response' }).click();
  const dialog = page.getByRole('dialog', { name: 'Custom response' });
  await dialog.getByLabel('Status').fill('202');
  await dialog.getByRole('button', { name: /Add header/ }).click();
  await dialog.getByLabel('Header 1 name').fill('X-Demo');
  await dialog.getByLabel('Header 1 value').fill('hello');
  await dialog.getByLabel('Body').fill('{"queued":true}');
  await dialog.getByRole('button', { name: 'Save response' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('button', { name: 'Custom response: 202' })).toBeVisible();

  const custom = await request.post(captureUrl, { data: 'ping' });
  expect(custom.status()).toBe(202);
  expect(custom.headers()['x-demo']).toBe('hello');
  expect(custom.headers()['content-security-policy']).toBe('sandbox');
  expect(await custom.text()).toBe('{"queued":true}');
  await expect(page.getByRole('button', { name: /POST/ })).toBeVisible();

  await page.getByRole('button', { name: 'Custom response: 202' }).click();
  await expect(dialog.getByLabel('Body')).toHaveValue('{"queued":true}');
  await dialog.getByRole('button', { name: 'Reset to default' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('button', { name: 'Custom response', exact: true })).toBeVisible();
  const reset = await request.post(captureUrl, { data: 'ping' });
  expect(reset.status()).toBe(200);
  expect(await reset.json()).toMatchObject({ status: 'captured' });
});

test('clear and delete, with confirmation', async ({ page, request }) => {
  const { captureUrl } = await createBinViaUi(page);
  await send(request, captureUrl, { method: 'POST', data: 'x' });
  await expect(page.getByRole('button', { name: /POST/ })).toBeVisible();

  await page.getByRole('button', { name: 'Clear', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('button', { name: /POST/ })).toBeVisible();

  await page.getByRole('button', { name: 'Clear', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Clear requests' }).click();
  await expect(page.getByText('Waiting for the first request')).toBeVisible();

  // the bin keeps working after clearing
  await send(request, captureUrl, { method: 'GET' });
  await expect(page.getByRole('button', { name: /GET/ })).toBeVisible();

  await page.getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete bin' }).click();
  await page.waitForURL('/');
  const res = await request.post(captureUrl);
  expect(res.status()).toBe(404);
});

test('journey D: deleting from elsewhere shows the deleted state live and after reload', async ({
  page,
  request,
}) => {
  const { id } = await createBinViaUi(page);
  const token = await page.evaluate((binId) => {
    const bins = JSON.parse(localStorage.getItem('requestbin:bins') ?? '[]') as {
      id: string;
      token: string;
    }[];
    return bins.find((b) => b.id === binId)!.token;
  }, id);

  const del = await request.delete(`${API}/api/v1/bins/${id}`, {
    headers: { authorization: `Bearer ${token}` },
  });
  expect(del.status()).toBe(204);
  await expect(page.getByRole('heading', { name: 'This bin was deleted' })).toBeVisible();

  await page.reload();
  await expect(page.getByRole('heading', { name: 'This bin was deleted' })).toBeVisible();
});

test('opening a dashboard without access shows a clear message', async ({ page }) => {
  await page.goto('/dashboard/bin_doesnotexist');
  await expect(page.getByRole('heading', { name: 'Access link required' })).toBeVisible();

  await page.goto('/dashboard/bin_doesnotexist#token=mgt_wrongtoken');
  await expect(page.getByRole('heading', { name: 'Access link required' })).toBeVisible();
  await expect(page.getByText(/missing or no longer valid/)).toBeVisible();
});

test('the access link works in a fresh browser context and hides the token afterwards', async ({
  page,
  browser,
}) => {
  const { id } = await createBinViaUi(page, 'Shared bin');
  await page.getByRole('button', { name: 'Access link' }).click();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(link).toContain(`/dashboard/${id}#token=mgt_`);

  const other = await browser.newContext();
  const page2 = await other.newPage();
  await page2.goto(link);
  await expect(page2.getByRole('heading', { name: 'Shared bin' })).toBeVisible();
  expect(page2.url()).not.toContain('token');
  await other.close();
});

test('recent bins are listed on the home page', async ({ page }) => {
  const { id } = await createBinViaUi(page, 'Listed bin');
  await page.goto('/');
  await expect(page.getByRole('link', { name: /Listed bin/ })).toBeVisible();
  await page.getByRole('link', { name: /Listed bin/ }).click();
  await page.waitForURL(`**/dashboard/${id}`);
  await expect(page.getByRole('heading', { name: 'Listed bin' })).toBeVisible();
});

test('mobile layout: list first, detail on selection, back to list', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 800 } });
  const page = await context.newPage();
  const { captureUrl } = await createBinViaUi(page);
  const res = await context.request.post(captureUrl, { data: 'hi' });
  expect(res.status()).toBe(200);

  await expect(page.getByRole('button', { name: /POST/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: /^Headers/ })).toBeHidden();
  await page.getByRole('button', { name: /POST/ }).click();
  await expect(page.getByRole('heading', { name: /^Headers/ })).toBeVisible();
  await page.getByRole('button', { name: 'All requests' }).click();
  await expect(page.getByRole('button', { name: /POST/ })).toBeVisible();
  await context.close();
});

test('theme toggle persists across reloads', async ({ page }) => {
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const before = await page.locator('html').getAttribute('data-theme');
  await page.getByRole('button', { name: /Switch to (dark|light) theme/ }).click();
  const after = await page.locator('html').getAttribute('data-theme');
  expect(after).not.toBe(before);
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', after!);
});

test('responses carry security headers and the page runs under the CSP', async ({ page }) => {
  const violations: string[] = [];
  page.on('console', (m) => {
    if (m.text().includes('Content Security Policy')) violations.push(m.text());
  });
  const res = await page.goto('/');
  const headers = res!.headers();
  expect(headers['content-security-policy']).toContain("frame-ancestors 'none'");
  expect(headers['content-security-policy']).toContain("object-src 'none'");
  expect(headers['x-frame-options']).toBe('DENY');
  expect(headers['x-content-type-options']).toBe('nosniff');
  expect(headers['referrer-policy']).toBe('no-referrer');

  await page.waitForLoadState('networkidle');
  await createBinViaUi(page);
  expect(violations).toEqual([]);
});

test('compare two deliveries of the same webhook and see exactly what changed', async ({
  page,
  request,
}) => {
  const { captureUrl } = await createBinViaUi(page, 'Retry investigation');

  await send(request, `${captureUrl}/hooks/stripe?attempt=1`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-env': 'staging',
      authorization: 'Bearer one',
    },
    data: { id: 'evt_1', amount: 4990, user: { name: 'ana' } },
  });
  await send(request, `${captureUrl}/hooks/stripe?attempt=2`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-env': 'prod', authorization: 'Bearer two' },
    data: { id: 'evt_1', amount: 5990, user: { name: 'ana' } },
  });

  const rows = page.getByRole('region', { name: 'Captured requests' }).getByRole('button');
  await expect(rows).toHaveCount(2);

  // The first request to arrive is the one selected on desktop: it becomes A, the newer one B.
  await page.getByRole('button', { name: /Compare/ }).click();
  await expect(page.getByText('Choose the request to compare with')).toBeVisible();
  await rows.nth(0).click();

  await expect(page.getByText('Comparing two requests')).toBeVisible();
  await expect(page.getByText(/B arrived .* after A/)).toBeVisible();

  const headers = page.getByRole('heading', { name: /Headers/ }).locator('xpath=ancestor::section');
  await expect(headers.getByText('x-env')).toBeVisible();
  await expect(headers.getByText('staging')).toBeVisible();
  await expect(headers.getByText('prod', { exact: true })).toBeVisible();
  await expect(headers.getByText('not comparable')).toBeVisible();

  const query = page
    .getByRole('heading', { name: /Query parameters/ })
    .locator('xpath=ancestor::section');
  await expect(query.getByText('attempt')).toBeVisible();

  const body = page.getByRole('heading', { name: 'Body' }).locator('xpath=ancestor::section');
  await expect(body.getByText('amount')).toBeVisible();
  await expect(body.getByText('5990')).toBeVisible();
  await expect(body.getByText('4990')).toBeVisible();
  await expect(body.getByText('user.name')).toHaveCount(0);

  await headers.getByRole('button', { name: 'Reveal sensitive' }).click();
  await expect(headers.getByText('Bearer one')).toBeVisible();
  await expect(headers.getByText('Bearer two')).toBeVisible();

  await page.getByRole('button', { name: /Swap/ }).click();
  await expect(page.getByText(/B arrived .* before A/)).toBeVisible();

  await page.getByRole('button', { name: /Close/ }).click();
  await expect(page.getByText('Comparing two requests')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Copy as cURL/ })).toBeVisible();
});

test('Escape leaves comparison picking without changing the selection', async ({
  page,
  request,
}) => {
  const { captureUrl } = await createBinViaUi(page);
  await send(request, captureUrl, { method: 'POST', data: 'a' });
  await expect(page.getByRole('button', { name: /POST/ })).toBeVisible();
  await page.getByRole('button', { name: /Compare/ }).click();
  await expect(page.getByText('Choose the request to compare with')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByText('Choose the request to compare with')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Copy as cURL/ })).toBeVisible();
});
