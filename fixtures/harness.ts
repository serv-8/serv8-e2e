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
  // EXACT label first, always. A substring match is ambiguous on any screen
  // where the label is also part of a sentence - "Sign In" is a button AND the
  // first words of "Sign in to work the service desk.", and the substring
  // lookup hit the sentence, so the click landed on static text and the flow
  // silently stayed put. The caller's `exact` flag now only widens the search
  // when the precise label is absent.
  const precise = page.getByRole('button', { name: text, exact: true }).first();
  const button =
    exact || (await precise.count())
      ? precise.or(page.getByText(text, { exact: true })).first()
      : page.getByRole('button', { name: text }).or(page.getByText(text)).first();

  // Wait for the control before falling through: the semantics tree is
  // populated asynchronously, so an immediate miss is not an absent control.
  const appeared = await button
    .waitFor({ state: 'visible', timeout: Math.min(timeout, 8_000) })
    .then(() => true)
    .catch(() => false);
  if (appeared) {
    const box = await button.boundingBox();
    if (box) {
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      logStep(`[harness] clicked: ${text}`);
      return;
    }
  }

  // Fallback: an icon+label button (`FilledButton.icon`, `ElevatedButton.icon`)
  // renders its label as a child text node but the semantics NODE carries no
  // accessible name, so neither `getByRole('button', {name})` nor a strict
  // `getByText` locates it. Resolve it from the semantics tree instead: find
  // the smallest node whose text is the label and click its centre.
  const box = await page.evaluate((label) => {
    const all = Array.from(document.querySelectorAll<HTMLElement>('flt-semantics'));
    // Prefer a real BUTTON node: clicking the label's text node lands on static
    // text, and Flutter routes a tap by the hit-test result, so an unnamed
    // icon+label button never receives it. The button is the nearest
    // `role="button"` node whose text is the label.
    // A button's accessible name is `aria-label` when set, else its text. Both
    // shapes occur: `Semantics(button: true, label: ...)` sets the attribute
    // while a plain `FilledButton.icon` only contributes child text.
    const nameOf = (n: HTMLElement) =>
      (n.getAttribute('aria-label') ?? '').trim() ||
      (n.textContent ?? '').trim();
    const buttons = all
      .filter((n) => n.getAttribute('role') === 'button')
      .filter((n) => nameOf(n) === label)
      .map((n) => n.getBoundingClientRect())
      .filter((r) => r.width > 0 && r.height > 0);
    if (buttons.length) {
      buttons.sort((a, b) => a.width * a.height - b.width * b.height);
      const r = buttons[0];
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    }
    const texts = all
      .filter((n) => nameOf(n) === label)
      .map((n) => n.getBoundingClientRect())
      .filter((r) => r.width > 0 && r.height > 0);
    if (!texts.length) return null;
    texts.sort((a, b) => a.width * a.height - b.width * b.height);
    const r = texts[0];
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  }, text);
  if (!box) throw new Error(`clickFlutterButton: no control labelled "${text}"`);
  await page.mouse.click(box.x, box.y);
  logStep(`[harness] clicked (semantics fallback): ${text}`);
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

  // A person's FIRST authorization for an app lands on the hosted consent
  // screen. Granting it is part of the real flow, and asserting the app
  // afterwards would otherwise catch the consent page instead of the app.
  await grantConsentIfAsked(page);

  await assertSignedIn(page, email);
  logStep(`[harness] signed in ${email} at ${appURL}`);
}

/**
 * Grant the hosted authorization prompt when it appears, then return to the app.
 *
 * A first authorization for a client the person has not consented to renders
 * the consent screen; nothing downstream can run until it is granted.
 */
export async function grantConsentIfAsked(page: Page): Promise<void> {
  const onConsent =
    /\/consent/.test(page.url()) ||
    (await page
      .getByText(/authorize application|is requesting access/i)
      .first()
      .isVisible()
      .catch(() => false));
  if (!onConsent) return;
  await page
    .getByRole('button', { name: /authorize|allow|approve|continue|accept/i })
    .first()
    .click();
  await page.waitForTimeout(1_500);
  logStep('[harness] granted consent');
}

/**
 * Wait for the hosted Auth sign-up form to render.
 *
 * The redirect lands on `sign-up?...` with the request object in the query; the
 * form itself is server-rendered markup, so the signal is the Email input.
 */
export async function waitForAuthForm(page: Page, timeout = 30_000): Promise<void> {
  // The hosted UI switches VIEWS with the hash while the pathname keeps naming
  // the entry route. The sign-up entry route counts only when no hash view is
  // set yet (the initial render); once a view hash exists it must be the
  // sign-in view. Accepting `sign-up` unconditionally would match the screen the
  // caller is already on and let it proceed against stale markup.
  await page.waitForURL(
    (url) =>
      url.hash.includes('/sign-in') ||
      (url.pathname.includes('sign-up') && url.hash === ''),
    { timeout },
  );
  await page.getByLabel(/^email/i).first().waitFor({ state: 'visible', timeout });
  logStep('[harness] auth sign-up form ready');
}

/**
 * Tick the hosted sign-up form's terms checkbox.
 *
 * The control is a Flutter `Checkbox`: its semantics node carries
 * `role="checkbox"` but NO accessible label (the sentence beside it is a
 * separate text node), so a label-based lookup finds the text and misses the
 * box. The node exposes `aria-checked`, which is the authoritative state - read
 * it, click the box centre, and verify the tick landed.
 */
export async function acceptTerms(page: Page, timeout = 20_000): Promise<void> {
  const box = page.locator('flt-semantics[role="checkbox"]').first();
  await box.waitFor({ state: 'visible', timeout });
  if ((await box.getAttribute('aria-checked')) === 'true') {
    logStep('[harness] terms already accepted');
    return;
  }
  const bb = await box.boundingBox();
  if (!bb) throw new Error('terms checkbox has no bounding box');
  await page.mouse.click(bb.x + bb.width / 2, bb.y + bb.height / 2);
  await page.waitForFunction(
    () =>
      document
        .querySelector('flt-semantics[role="checkbox"]')
        ?.getAttribute('aria-checked') === 'true',
    undefined,
    { timeout: 5_000 },
  );
  logStep('[harness] accepted the terms');
}

/**
 * Complete the hosted sign-in form (the Auth UI, not a Flutter app).
 *
 * Same controlled-input caveat as the sign-up form: `fill()` sets a value the
 * framework never observes, so the fields are typed. A click on the submit is
 * followed by waiting for the redirect the app's callback issues.
 */
export async function signInOnHostedForm(
  page: Page,
  email: string,
  password: string,
): Promise<void> {
  const typeInto = async (label: RegExp, value: string): Promise<void> => {
    const field = page.getByLabel(label).first();
    await field.click();
    await field.fill('');
    await page.waitForTimeout(250);
    await page.keyboard.type(value, { delay: 20 });
    await page.waitForTimeout(100);
  };
  await typeInto(/^email/i, email);

  // The hosted form is TWO-STEP: it asks for the identifier first and only
  // renders the password field once the email is submitted (the same discovery
  // the staff sign-in made). Filling password up front finds no field at all.
  const passwordField = page.getByLabel(/^password/i).first();
  if (!(await passwordField.count())) {
    await page
      .getByRole('button', { name: /continue|next|sign in|log in/i })
      .first()
      .click();
    await passwordField.waitFor({ state: 'visible', timeout: 20_000 });
    await page.waitForTimeout(250);
  }
  await typeInto(/^password/i, password);
  await page
    .getByRole('button', { name: /sign in|continue|log in/i })
    .first()
    .click();
  await page.waitForTimeout(1_500);

  // A first authorization for a client the person has not consented to lands
  // on the consent screen. Consenting is part of the real flow - the app cannot
  // act for the person without it - so it is granted here, never bypassed.
  if (/\/consent/.test(page.url()) || (await page.getByText(/authorize application/i).first().isVisible().catch(() => false))) {
    await page
      .getByRole('button', { name: /authorize|allow|approve|continue|accept/i })
      .first()
      .click();
    await page.waitForTimeout(1_000);
    logStep(`[harness] granted consent for ${email}`);
  }
  logStep(`[harness] submitted hosted sign-in for ${email}`);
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
  await clickFlutterButton(page, 'Sign Up', true, 30_000);
  await page.waitForURL((url) => url.pathname.includes('sign-up'), { timeout: 30_000 });

  // The hosted Auth sign-up form, reached by the real redirect. It is a plain
  // DOM page (not Flutter), so the fields are labelled inputs and `fill()` is
  // the right tool - the CanvasKit caveat that governs the apps does not apply
  // here. Confirm Password is required: the flow refuses an unconfirmed
  // registration.
  await waitForAuthForm(page);
  // `fill()` sets the DOM value without emitting the keystrokes a controlled
  // form listens for, so the submit sees empty fields ("Email and password are
  // required"). Typing real characters is what a person does and is what the
  // form records.
  const typeInto = async (label: RegExp, value: string): Promise<void> => {
    const field = page.getByLabel(label).first();
    await field.click();
    await field.fill('');
    // The click focuses the field asynchronously (the form re-renders on focus),
    // and the FIRST keystroke races that render and is dropped - every value
    // lost its leading character without this settle.
    await page.waitForTimeout(250);
    await page.keyboard.type(value, { delay: 20 });
    await page.waitForTimeout(100);
  };
  await typeInto(/first name/i, firstName);
  await typeInto(/last name/i, lastName);
  await typeInto(/^email/i, email);
  await typeInto(/^password/i, password);
  await typeInto(/confirm password/i, password);
  // The hosted form refuses a registration that has not accepted the terms:
  // the submit silently does nothing, leaving the caller on `#/sign-up`. The
  // control is part of the Flutter-rendered form (a semantics node, not a DOM
  // input), so it is clicked the same way every other Flutter control is.
  await acceptTerms(page);
  await page.getByRole('button', { name: /create account|sign up|create/i }).first().click();

  // The suite must be re-runnable without a reset: a second run finds the
  // account already registered. That is not a failure - the identity is the
  // same person, so fall through to authenticating as them.
  await page.waitForTimeout(2_000);
  const alreadyRegistered = await page
    .getByText(/already exists|already registered|in use/i)
    .first()
    .isVisible()
    .catch(() => false);
  if (alreadyRegistered) {
    logStep(`[harness] ${email} already registered - signing in instead`);
    await page.getByRole('button', { name: /^sign in$/i }).first().click();
    await page.waitForTimeout(1_000);
  }

  // Registration completes at the hosted SIGN-IN page, not back at the app:
  // creating the account is not a session, so the flow asks the new person to
  // authenticate. Signing in here is part of the same real flow (the account
  // only exists because the registration above created it).
  await waitForAuthForm(page, 60_000);
  await signInOnHostedForm(page, email, password);

  // Back at the app's OWN origin. Every platform host carries the run-scoped
  // `.serv8-{id}` suffix, so a suffix test matches `auth.*` too and returns
  // before the callback has even run - the assertion has to be that the host is
  // the app, i.e. not an auth, bff or api plane host.
  await page.waitForURL(
    (url) =>
      /^serv8-/.test(url.hostname) &&
      !/^(auth|bff|api)\./.test(url.hostname),
    { timeout: 60_000, waitUntil: 'commit' },
  );

  // The callback returns to the app; navigate to its root so the Flutter shell
  // boots with the new session, rather than reusing whatever document the
  // redirect landed on.
  await gotoCertWarm(page, appURL);
  await waitForFlutterSemantics(page);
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
