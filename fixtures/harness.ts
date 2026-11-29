// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Serv8:E2E
// SPDX-License-Identifier: Apache-2.0

// fixtures/harness.ts - Flutter web + Auth page helpers.
//
// The serv8 apps are Flutter web builds: the DOM has one canvas, and every
// control lives in the Flutter semantics tree, not in plain HTML elements. So
// every interaction goes through the semantics layer:
//
//   * waitForFlutterSemantics - the tree is populated before any click
//   * clickFlutterButton      - click a button by its semantics label
//   * typeFlutterField        - type into a field by its semantics label
//   * waitForFlutterText      - wait for text to appear in the semantics tree
//
// Certified TLS: the browser is launched with `--ignore-certificate-errors`
// (playwright.config.ts) so in-page fetch() to the app's BFF proxy trusts the
// local root CA. There is NO NODE_TLS_REJECT_UNAUTHORIZED flip in this suite
// (that violated the platform rule; a cert rejection is a provisioning defect).

import type { Page, BrowserContext } from '@playwright/test';
import { logStep } from './log.js';

/** How long to wait for the Flutter engine to populate its semantics tree. */
const SEMANTICS_TIMEOUT = 20_000;

/**
 * Wait for the Flutter semantics tree to be present and populated. Flutter
 * web builds render into a canvas; without the semantics layer nothing is
 * reachable by role or label.
 */
export async function waitForFlutterSemantics(
  page: Page,
  timeout = SEMANTICS_TIMEOUT,
): Promise<void> {
  await page.waitForFunction(
    () => {
      const root = document.querySelector('flt-semantics, [role="application"]');
      return !!root;
    },
    undefined,
    { timeout },
  );
}

/** Navigate to a host, tolerating the on-demand TLS mint on the first hit. */
export async function gotoCertWarm(page: Page, url: string): Promise<void> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await page.goto(url, { waitUntil: 'domcontentloaded' });
      return;
    } catch (e) {
      lastErr = e;
      logStep(`[harness] goto ${url} retry ${attempt + 1}/3`);
      await page.waitForTimeout(600);
    }
  }
  throw lastErr;
}

/** Wait for a piece of text to appear in the Flutter semantics tree. */
export async function waitForFlutterText(
  page: Page,
  text: string,
  timeout = SEMANTICS_TIMEOUT,
): Promise<void> {
  await waitForFlutterSemantics(page, timeout);
  // Flutter publishes label/aria text on the semantics nodes.
  await page
    .getByText(text, { exact: false })
    .first()
    .waitFor({ state: 'visible', timeout });
  logStep(`[harness] text visible: ${text}`);
}

/** Collect every visible string from the Flutter semantics tree (diagnostics). */
export async function getFlutterTexts(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const nodes = Array.from(
      document.querySelectorAll<HTMLElement>(
        'flt-semantics[aria-label], flt-semantics span, [role="button"][aria-label]',
      ),
    );
    const out = new Set<string>();
    for (const n of nodes) {
      const label = n.getAttribute('aria-label');
      if (label) out.add(label);
      if (n.textContent) out.add(n.textContent.trim());
    }
    return Array.from(out).filter((s) => s.length > 0);
  });
}

/**
 * Click a Flutter button by its semantics label. Scrolls it into view first,
 * because a Flutter viewport does not auto-scroll to an offscreen widget.
 */
export async function clickFlutterButton(
  page: Page,
  text: string,
  exact = false,
  timeout = SEMANTICS_TIMEOUT,
): Promise<void> {
  await waitForFlutterSemantics(page, timeout);
  const button = page
    .getByRole('button', { name: text, exact })
    .or(page.getByText(text, { exact }))
    .first();
  await button.scrollIntoViewIfNeeded().catch(() => undefined);
  await button.click({ timeout });
  logStep(`[harness] clicked: ${text}`);
}

/** Type into a Flutter text field identified by its semantics label. */
export async function typeFlutterField(
  page: Page,
  label: string,
  value: string,
): Promise<void> {
  await waitForFlutterSemantics(page);
  const field = page
    .getByRole('textbox', { name: label, exact: false })
    .or(page.getByLabel(label, { exact: false }))
    .first();
  await field.scrollIntoViewIfNeeded().catch(() => undefined);
  await field.fill(value);
  logStep(`[harness] typed into "${label}"`);
}

/** Assert the signed-in surface rendered (the user menu shows the email). */
export async function assertSignedIn(page: Page, email: string): Promise<void> {
  await waitForFlutterText(page, email, 30_000);
}

/**
 * Sign in to a staff app: the app's landing page sends the user to the BFF,
 * which redirects to the tenant Auth host. We fill the Auth form, then wait for
 * the app to render its signed-in shell.
 */
export async function signInToStaffApp(
  page: Page,
  appURL: string,
  email: string,
  password: string,
): Promise<void> {
  await gotoCertWarm(page, appURL);
  await waitForFlutterSemantics(page);
  // Landing page → sign in.
  await clickFlutterButton(page, 'Sign in', true, 30_000).catch(async () => {
    await clickFlutterButton(page, 'Sign In', true, 30_000);
  });
  // Auth host: fill the form. It may be a Flutter or an HTML form; try both.
  await waitForFlutterSemantics(page).catch(() => undefined);
  const emailField = page.getByLabel(/email/i).first();
  if (await emailField.count()) {
    await emailField.fill(email);
    await page.getByLabel(/password/i).first().fill(password);
    await page.getByRole('button', { name: /sign in/i }).first().click();
  } else {
    await typeFlutterField(page, 'Email', email);
    await typeFlutterField(page, 'Password', password);
    await clickFlutterButton(page, 'Sign in', true);
  }
  await assertSignedIn(page, email);
  logStep(`[harness] signed in ${email} at ${appURL}`);
}

/**
 * Sign up a customer through the Portal app (the customer-side flow). Used by
 * the ticket group to create Eli and Nia through a real flow, never SQL.
 */
export async function signUpViaPortal(
  page: Page,
  context: BrowserContext,
  appURL: string,
  email: string,
  firstName: string,
  lastName: string,
  password: string,
): Promise<void> {
  await context.clearCookies();
  await gotoCertWarm(page, appURL);
  await waitForFlutterSemantics(page);
  await clickFlutterButton(page, 'Sign Up', false, 30_000);
  // Auth sign-up form.
  const emailField = page.getByLabel(/email/i).first();
  if (await emailField.count()) {
    await emailField.fill(email);
    await page.getByLabel(/first name/i).first().fill(firstName).catch(() => undefined);
    await page.getByLabel(/last name/i).first().fill(lastName).catch(() => undefined);
    await page.getByLabel(/password/i).first().fill(password);
    await page.getByRole('button', { name: /sign up|create/i }).first().click();
  } else {
    await typeFlutterField(page, 'Email', email);
    await typeFlutterField(page, 'Password', password);
    await clickFlutterButton(page, 'Sign Up', false);
  }
  logStep(`[harness] signed up ${email} via ${appURL}`);
}

/** Sign out through the app's user menu (never by clearing cookies). */
export async function signOutViaUI(page: Page): Promise<void> {
  await waitForFlutterSemantics(page);
  await clickFlutterButton(page, 'Sign out', false, 15_000).catch(async () => {
    await page.getByRole('button', { name: /sign out|log out/i }).first().click();
  });
  logStep('[harness] signed out via UI');
}

/** Assert a session cookie is present after sign-in (the BFF session). */
export async function assertSessionCookieSet(
  context: BrowserContext,
): Promise<void> {
  const cookies = await context.cookies();
  const hasSession = cookies.some((c) => /session/i.test(c.name));
  if (!hasSession) {
    throw new Error('no BFF session cookie after sign-in');
  }
  logStep('[harness] BFF session cookie present');
}
