import { expect, test, type APIRequestContext, type Browser, type Page } from '@playwright/test';

const API = 'http://127.0.0.1:3101';
const WEB = 'http://127.0.0.1:3100';

/**
 * The team critical path, end to end: first account, workspace, bin, share link and invite.
 * Serial because registration is a one-time thing and the steps build on each other.
 */
test.describe.configure({ mode: 'serial' });

test.use({ storageState: { cookies: [], origins: [] } });

const stamp = Date.now().toString(36);
const owner = {
  name: 'Olive Owner',
  email: `owner-${stamp}@example.com`,
  password: 'correct horse battery',
};
const member = {
  name: 'Mike Member',
  email: `member-${stamp}@example.com`,
  password: 'correct horse battery',
};

let workspacePath = '';
let captureUrl = '';
let shareUrl = '';

async function signIn(page: Page, email: string, password: string) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL(/\/workspaces/);
}

async function freshPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
  return context.newPage();
}

test('the first account registers and creates a workspace with a live bin', async ({
  page,
  request,
}) => {
  // register
  await page.goto('/register');
  await page.getByLabel('Name').fill(owner.name);
  await page.getByLabel('Email').fill(owner.email);
  await page.getByLabel('Password').fill(owner.password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.waitForURL(/\/workspaces/);

  // create the workspace
  await page.getByLabel('New workspace name').fill('Payments team');
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await page.waitForURL(/\/workspaces\/wsp_/);
  workspacePath = new URL(page.url()).pathname;

  // the admin tabs exist for the owner
  for (const tab of ['Bins', 'Members', 'API keys', 'Audit log', 'Settings']) {
    await expect(page.getByRole('tab', { name: tab })).toBeVisible();
  }

  // create a bin in the workspace; the dashboard opens with no token in the URL
  await page.getByLabel('New bin in this workspace').fill('Stripe staging');
  await page.getByRole('button', { name: 'Create bin' }).click();
  await page.waitForURL(/\/dashboard\/bin_/);
  expect(page.url()).not.toContain('token');
  const binId = new URL(page.url()).pathname.split('/').pop()!;
  captureUrl = `${API}/b/${binId}`;

  await expect(page.getByRole('status').filter({ hasText: 'Live' })).toBeVisible();
  await expect(page.getByLabel('Capture URL')).toHaveValue(captureUrl);
  // a workspace bin offers no access link: that would be the account session in the fragment
  await expect(page.getByRole('button', { name: 'Access link' })).toHaveCount(0);

  // capture a request and see it live
  const res = await request.fetch(captureUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer whsec_secret' },
    data: { event: 'charge.succeeded' },
  });
  expect(res.status()).toBe(200);
  await expect(page.getByRole('button', { name: /POST/ })).toBeVisible();
});

test('the audit log records what happened', async ({ page }) => {
  await signIn(page, owner.email, owner.password);
  await page.goto(workspacePath);
  await page.getByRole('tab', { name: 'Audit log' }).click();
  await expect(page.getByText('signed in').first()).toBeVisible();
  await expect(page.getByText(/created the bin/)).toBeVisible();
});

test('a share link opens a read-only masked view without an account', async ({ page, browser }) => {
  await signIn(page, owner.email, owner.password);
  await page.goto(workspacePath);
  await page.getByRole('link', { name: /Stripe staging/ }).click();
  await page.waitForURL(/\/dashboard\/bin_/);

  await page.getByRole('button', { name: /Share/ }).click();
  await page.getByRole('button', { name: 'Create link' }).click();
  await expect(page.getByText('Link ready')).toBeVisible();

  // the share url never touches the server logs — it lives in the fragment; read it from the page
  shareUrl = await page.locator('text=/share#token=rbsh_/').first().innerText();
  expect(shareUrl).toContain('/share#token=rbsh_');

  // someone without an account opens it
  const guest = await freshPage(browser);
  await guest.goto(shareUrl.replace(WEB, ''));
  await expect(guest.getByRole('heading', { name: 'Stripe staging' })).toBeVisible();
  await guest.getByRole('button', { name: /POST/ }).click();
  await expect(guest.getByText('charge.succeeded')).toBeVisible();
  // read-only: nothing to click that changes the bin
  await expect(guest.getByRole('button', { name: /Clear/ })).toHaveCount(0);
  await expect(guest.getByRole('button', { name: /Delete/ })).toHaveCount(0);
  // credentials are masked, always
  await expect(guest.locator('body')).not.toContainText('whsec_secret');
  await guest.close();
});

test('a revoked share link dies immediately', async ({ page, browser }) => {
  await signIn(page, owner.email, owner.password);
  await page.goto(workspacePath);
  await page.getByRole('link', { name: /Stripe staging/ }).click();
  await page.waitForURL(/\/dashboard\/bin_/);
  await page.getByRole('button', { name: /Share/ }).click();
  await page.getByRole('button', { name: 'Revoke' }).first().click();
  await expect(page.getByText('No active links.')).toBeVisible();

  const guest = await freshPage(browser);
  await guest.goto(shareUrl.replace(WEB, ''));
  await expect(guest.getByText('This link does not work')).toBeVisible();
  await guest.close();
});

test('an invitation joins a member who sees the bin but not the admin tabs', async ({
  page,
  browser,
}) => {
  await signIn(page, owner.email, owner.password);
  await page.goto(workspacePath);
  await page.getByRole('tab', { name: 'Members' }).click();
  await page.getByRole('button', { name: 'Invite', exact: true }).click();
  await expect(page.getByText('it works once, for one week')).toBeVisible();
  const inviteUrl = await page.locator('text=/invite#token=rbi_/').first().innerText();

  // the invitee creates their account through the link
  const guest = await freshPage(browser);
  await guest.goto(inviteUrl.replace(WEB, ''));
  await expect(guest.getByText(/You were invited as a/)).toBeVisible();
  await guest.getByRole('button', { name: 'Create your account' }).click();
  await guest.getByLabel('Name').fill(member.name);
  await guest.getByLabel('Email').fill(member.email);
  await guest.getByLabel('Password').fill(member.password);
  await guest.getByRole('button', { name: 'Create account and join' }).click();
  await guest.waitForURL(/\/workspaces/);

  // lands on the workspace list, sees the workspace, opens it
  await guest.getByRole('link', { name: 'Payments team' }).click();
  await guest.waitForURL(/\/workspaces\/wsp_/);
  await expect(guest.getByRole('link', { name: /Stripe staging/ })).toBeVisible();
  await expect(guest.getByRole('tab', { name: 'API keys' })).toHaveCount(0);
  await expect(guest.getByRole('tab', { name: 'Audit log' })).toHaveCount(0);

  // and the bin opens with the session — no token anywhere
  await guest.getByRole('link', { name: /Stripe staging/ }).click();
  await guest.waitForURL(/\/dashboard\/bin_/);
  expect(guest.url()).not.toContain('token');
  await expect(guest.getByRole('button', { name: /POST/ })).toBeVisible();
  await guest.close();
});

test('signing out ends the access; signing back in restores it', async ({ page }) => {
  await signIn(page, member.email, member.password);
  await page.getByRole('button', { name: member.name }).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await page.waitForURL(WEB + '/');

  // the workspace is unreachable signed out
  await page.goto(workspacePath);
  await page.waitForURL(/\/login/);

  await signIn(page, member.email, member.password);
  await page.goto(workspacePath);
  await expect(page.getByRole('link', { name: /Stripe staging/ })).toBeVisible();
});

test('the owner manages keys end to end', async ({ page, request }) => {
  await signIn(page, owner.email, owner.password);
  await page.goto(workspacePath);
  await page.getByRole('tab', { name: 'API keys' }).click();
  await page.getByLabel('New API key').fill('ci forwarder');
  await page.getByRole('button', { name: 'Create key' }).click();
  await expect(page.getByText('the only time it is shown')).toBeVisible();

  const keyText = await page.locator('text=/rbk_/').first().innerText();
  const key = keyText.trim();

  // the key reads the bin through the API
  const binId = captureUrl.split('/').pop()!;
  const res = await request.fetch(`${API}/api/v1/bins/${binId}/requests`, {
    headers: { authorization: `Bearer ${key}` },
  });
  expect(res.status()).toBe(200);

  // revoke it, and the very next call fails
  await page.getByRole('button', { name: 'Revoke' }).first().click();
  const denied = await request.fetch(`${API}/api/v1/bins/${binId}/requests`, {
    headers: { authorization: `Bearer ${key}` },
  });
  expect(denied.status()).toBe(401);
});

test('anonymous bins still work next to accounts', async ({ page, request }) => {
  // no sign-in at all: the anonymous flow is untouched in optional mode
  await page.goto('/');
  await page.getByRole('button', { name: /create a bin/i }).click();
  await page.waitForURL(/\/dashboard\/bin_/);
  const binId = new URL(page.url()).pathname.split('/').pop()!;
  const res = await request.fetch(`${API}/b/${binId}`, {
    method: 'POST',
    data: 'hello',
    headers: { 'content-type': 'text/plain' },
  });
  expect(res.status()).toBe(200);
  await expect(page.getByRole('button', { name: /POST/ })).toBeVisible();
  // anonymous bins keep their access link
  await expect(page.getByRole('button', { name: 'Access link' })).toBeVisible();
});
