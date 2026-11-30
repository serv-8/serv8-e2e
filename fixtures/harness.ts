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

/**
 * How long to hold the last frame before the page changes.
 *
 * A headed run is watched, and a screen that is replaced the instant an
 * assertion passes cannot be read. Every navigation - and every click that
 * replaces the view - waits this long first, so each screen is on display for
 * at least a second. Overridable (`S8_E2E_PAUSE_MS=0` disables it); HEADLESS
 * runs skip it entirely, because nobody is looking and the suite is serial.
 */
function pauseMs(): number {
  const explicit = process.env.S8_E2E_PAUSE_MS;
  if (explicit !== undefined) {
    const n = Number.parseInt(explicit, 10);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  }
  const headed =
    process.env.PLAYWRIGHT_HEADED === 'true' ||
    process.env.S8_E2E_OVERLAY === 'true';
  if (!headed) return 0;
  if (process.env.PLAYWRIGHT_HEADLESS === 'true') return 0;
  return 1_000;
}

/**
 * Hold the current screen for the readability pause.
 *
 * Call this immediately BEFORE an action that will replace the view. It never
 * throws and never delays a headless run.
 */
export async function holdForViewer(page: Page): Promise<void> {
  const ms = pauseMs();
  if (ms <= 0) return;
  if (page.isClosed()) return;
  await page.waitForTimeout(ms).catch(() => undefined);
}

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
  // The first attempt leaves whatever the previous page was showing.
  await holdForViewer(page);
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
 * Locate a Flutter control's hit point in the semantics tree.
 *
 * The semantics tree is the only reliable surface: a Flutter web build paints
 * one canvas, and the DOM nodes over it are absolutely positioned and mostly
 * `pointer-events: none` (the engine hit-tests the canvas itself, not the DOM),
 * so `document.elementFromPoint` and Playwright's actionability checks both
 * describe the WRONG node. What reliably identifies a control is the semantics
 * node carrying `flt-tappable` and/or `role="button"`/`"checkbox"`.
 *
 * Returns `null` when no INTERACTIVE node carries the label. That distinction
 * matters: a plain text node with the same words is not clickable, and clicking
 * its centre is a silent no-op - the failure this helper exists to prevent.
 */
async function findFlutterControl(
  page: Page,
  text: string | readonly string[],
  exact: boolean,
): Promise<{ x: number; y: number; label: string } | null> {
  // A SET of accepted spellings, resolved in ONE pass. Trying them one after
  // another with a full timeout each meant the first miss cost the caller the
  // whole wait: the apps render "Sign In" while the harness asked for "Sign
  // in", so every sign-in burned 30s before the fallback found the button on
  // its first poll.
  const wanted = typeof text === 'string' ? [text] : text;
  return page.evaluate(
    ({ wanted, exact }) => {
      const nodes = Array.from(document.querySelectorAll<HTMLElement>('flt-semantics'));

      const interactive = (n: HTMLElement): boolean => {
        const role = n.getAttribute('role') ?? '';
        return (
          n.hasAttribute('flt-tappable') ||
          role === 'button' ||
          role === 'checkbox' ||
          role === 'link' ||
          role === 'menuitem' ||
          role === 'tab' ||
          n.hasAttribute('aria-checked')
        );
      };

      // An `aria-label` names THIS node. `textContent` is an AGGREGATE of every
      // descendant, so a container's text contains the labels of all its
      // children - matching on it finds the panel, not the button, and clicking
      // the panel's centre hits nothing. Text is therefore only a fallback for
      // an interactive node that carries no label of its own (an icon+label
      // button, whose child text is the only name it has).
      const labelOf = (n: HTMLElement): string => {
        const own = (n.getAttribute('aria-label') ?? '').trim();
        if (own) return own;
        return interactive(n) ? (n.textContent ?? '').trim() : '';
      };
      const isExact = (l: string): boolean =>
        wanted.some((w) => l === w) ||
        // Case is not a meaningful distinction in a UI label: "Sign In" and
        // "Sign in" are the same control and must never cost a timeout.
        wanted.some((w) => l.toLowerCase() === w.toLowerCase());
      const isFuzzy = (l: string): boolean =>
        wanted.some((w) => l.toLowerCase().includes(w.toLowerCase()));

      const boxes = nodes
        .filter((n) => interactive(n))
        .map((n) => {
          const label = labelOf(n);
          return { n, label, r: n.getBoundingClientRect() };
        })
        .filter(({ r }) => r.width > 0 && r.height > 0)
        // An EXACT label always outranks a substring hit: "Triage" is a control
        // on the row while "Triage decides the routing" is page copy, and
        // preferring the copy leaves the app untouched. Smallest area then wins
        // among equals, because the outermost node is a container.
        // An exact hit is always tried, even in fuzzy mode: it is free to
        // check and it is the correct control by construction.
        .filter(({ label }) => isExact(label) || (!exact && isFuzzy(label)))
        .sort((a, b) => {
          const ae = isExact(a.label) ? 0 : 1;
          const be = isExact(b.label) ? 0 : 1;
          if (ae !== be) return ae - be;
          return a.r.width * a.r.height - b.r.width * b.r.height;
        });
      if (!boxes.length) return null;

      // Bring the control into view BEFORE reading its coordinates. A row below
      // the fold reports a `y` outside the viewport, and a raw mouse click at
      // that point lands on whatever is actually under those pixels - which is
      // how a click could be reported as landing while the app never moved.
      const { n } = boxes[0];
      n.scrollIntoView({ block: 'center', inline: 'center' });
      const r = n.getBoundingClientRect();
      const x = r.x + r.width / 2;
      const y = r.y + r.height / 2;
      // A point outside the viewport cannot be clicked, so report the control
      // as unreachable rather than pretending the click landed.
      if (x < 0 || y < 0 || x > window.innerWidth || y > window.innerHeight) {
        return null;
      }
      return { x, y, label: labelOf(n) };
    },
    { wanted, exact },
  );
}

/**
 * Click a Flutter control by its semantics label.
 *
 * Flutter CanvasKit positions semantics nodes absolutely, so Playwright's
 * actionability checks intermittently reject a real control ("not stable" /
 * "not visible"). This resolves the control in the semantics tree and clicks
 * its centre with a raw mouse event - what a user does, and what the engine
 * hit-tests.
 *
 * It THROWS when no interactive control carries the label. A click that lands
 * on static text, an overlay, or nothing at all is a no-op, and reporting it as
 * "clicked: Triage" would make the run narrate an action it never performed -
 * the app then simply does not move, and the failure surfaces far away as a
 * confusing timeout. Failing HERE names the control that was missing.
 */
export async function clickFlutterButton(
  page: Page,
  text: string | readonly string[],
  exact = false,
  timeout = SEMANTICS_TIMEOUT,
): Promise<void> {
  const found = await probeFlutterControl(page, text, timeout, exact);
  if (!found) {
    // Diagnose with what IS on screen: the usual cause is a label that only
    // exists as static text, or a screen that never finished rendering.
    const wanted = typeof text === 'string' ? [text] : text;
    const visible = await getFlutterTexts(page);
    const stem = wanted[0]!.toLowerCase().slice(0, 6);
    const near = visible
      .filter((t) => t.toLowerCase().includes(stem))
      .slice(0, 6);
    const hint = near.length ? `; similar text present: ${JSON.stringify(near)}` : '';
    throw new Error(
      `clickFlutterButton: no interactive control labelled ` +
        `${JSON.stringify(wanted)} after ${timeout}ms${hint}`,
    );
  }

  // Hold the screen the viewer is currently reading before it is replaced.
  await holdForViewer(page);
  await page.mouse.click(found.x, found.y);
  // Report the label that actually matched, never the set of candidates: the
  // narration should say what was clicked, not what might have been.
  logStep(`[harness] clicked: ${found.label}`);
}

/**
 * Report whether an interactive control with this label is on screen, without
 * clicking it.
 *
 * For an OPTIONAL step: "click it if it is there" is legitimate, but the caller
 * must then narrate whichever branch it took. Probing first keeps the caption
 * truthful, where swallowing a failed click made it claim an action that never
 * happened.
 */
export async function probeFlutterControl(
  page: Page,
  text: string | readonly string[],
  timeout = SEMANTICS_TIMEOUT,
  exact = false,
): Promise<{ x: number; y: number; label: string } | null> {
  // A probe is often issued ACROSS a navigation - right after a click that
  // submits a form, say. While the document is being replaced the execution
  // context is destroyed and the lookup throws; that is "not yet", not a
  // missing control, so it must not abort the wait.
  const attempt = async (): Promise<
    { x: number; y: number; label: string } | null
  > => {
    try {
      await waitForFlutterSemantics(page, Math.min(timeout, 5_000));
      return await findFlutterControl(page, text, exact);
    } catch {
      return null;
    }
  };

  // The tree populates asynchronously and re-renders on navigation, so poll
  // rather than sampling once: an immediate miss is not an absent control.
  const deadline = Date.now() + timeout;
  let found = await attempt();
  while (!found && Date.now() < deadline) {
    await page.waitForTimeout(150);
    found = await attempt();
  }
  return found;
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
  // Landing page → sign in. The apps render "Sign In"; older harness text said
  // "Sign in". Both are accepted in a single lookup, so a spelling difference
  // costs nothing instead of a full timeout before the fallback.
  await clickFlutterButton(page, ['Sign In', 'Sign in'], true, 30_000);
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
    await probeFlutterControl(page, ['Sign in', 'Sign In'], 2_000).then(
      async (found) => {
        if (found) await page.mouse.click(found.x, found.y);
      },
    );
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

/*
 * There is deliberately NO self-registration helper.
 *
 * Employee apps (Desk, Admin, Board, Approvals) refuse public sign-up: their
 * listing declares `allow_signup: false`, so the instance's runtime context
 * reports staff mode and the shell renders no Sign Up control at all. A person
 * reaches those apps because the organisation registered them and granted the
 * instance's role - which is what globalSetup does through the CLI.
 *
 * The Portal is requester-facing and does admit registration, but a requester
 * account is still an organisational act (a new starter's account is opened for
 * them before day one). The suite therefore SIGNS IN as the requesters it
 * provisioned and never drives a sign-up flow: asserting a self-service path
 * the product does not offer for staff - or that the customer side treats as an
 * exception, not the norm - would prove nothing about the shipped product.
 */

/** Sign out through the app's user menu (never by clearing cookies). */
export async function signOutViaUI(page: Page): Promise<void> {
  await waitForFlutterSemantics(page);
  await clickFlutterButton(page, ['Sign out', 'Log out'], false, 15_000);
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
