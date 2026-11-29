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
 * Click a Flutter button by its semantics label.
 *
 * Flutter CanvasKit positions the semantics node absolutely and Playwright's
 * actionability checks intermittently reject it ("not stable" / "not visible"),
 * so this clicks the centre of the bounding box with a raw mouse event - what a
 * user does and always lands - falling back to a forced click.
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
  await button.waitFor({ state: 'visible', timeout });
  const box = await button.boundingBox();
  if (box) {
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  } else {
    await button.click({ force: true, timeout });
  }
  logStep(`[harness] clicked: ${text}`);
}

/**
 * Type into a Flutter text field.
 *
 * Flutter CanvasKit renders into a canvas with a hidden editing host; a
 * Playwright `fill()` writes the DOM value without firing the input events
 * Flutter's text controller listens for, so the field looks filled but the
 * widget believes it is empty (the form then reports "Email is required").
 * The reliable path is: click the field, then send the whole value in one
 * `keyboard.insertText` (a single paste-like input event).
 */
export async function typeFlutterField(
  page: Page,
  label: string,
  value: string,
): Promise<void> {
  await waitForFlutterSemantics(page);
  const field = page
    .getByRole('textbox', { name: label, exact: false })
    .or(page.getByLabel(label, { exact: false }))
    .or(page.locator(`input[aria-label*="${label}" i], textarea[aria-label*="${label}" i]`))
    .first();
  await field.waitFor({ state: 'visible', timeout: 15_000 });
  // A raw mouse click at the centre is what a user does and lands on Flutter's
  // editing host; `locator.click()` intermittently trips Playwright's
  // actionability check on the absolutely-positioned host.
  const box = await field.boundingBox();
  if (box) {
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  } else {
    await field.click({ force: true });
  }
  await page.keyboard.press('Control+A');
  await page.keyboard.press('Delete');
  await page.keyboard.insertText(value);
  await page.waitForTimeout(150);
  logStep(`[harness] typed into "${label}"`);
}

/** Assert the signed-in surface rendered (the user menu shows the email). */
export async function assertSignedIn(page: Page, email: string): Promise<void> {
  await waitForFlutterText(page, email, 30_000);
}

/**
 * Sign in to a staff app: the app's landing page sends the user to the BFF,
 * which redirects to the tenant Auth host. The hosted Auth UI is a TWO-STEP
 * form (email → Continue → password), so this drives both steps.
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
  await waitForFlutterSemantics(page);

  // Step 1: email, then Continue.
  await typeFlutterField(page, 'Email', email);
  await clickFlutterButton(page, 'Continue', false, 15_000);

  // Step 2: password, then submit. Pressing Enter in the password field is
  // the most reliable submit path for a Flutter form - a coordinate click on
  // the "Sign in" button can land before the field's focus/blur cycle settles,
  // leaving the form unsubmitted. Retry both ways until the URL leaves the
  // sign-in page.
  await waitForFlutterSemantics(page);
  await typeFlutterField(page, 'Password', password);
  for (let attempt = 0; attempt < 5; attempt++) {
    await page.keyboard.press('Enter');
    await page.waitForTimeout(400);
    if (!page.url().includes('sign-in')) break;
    await clickFlutterButton(page, 'Sign in', false, 5_000).catch(() => undefined);
    await page.waitForTimeout(400);
    if (!page.url().includes('sign-in')) break;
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
