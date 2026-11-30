// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Serv8:E2E
// SPDX-License-Identifier: Apache-2.0

// fixtures/observer.ts - the LIVE story of a run, on screen.
//
// A headed run is otherwise opaque: the browser shows a Flutter canvas that
// says nothing about WHICH scenario is executing or what the suite is proving.
// This paints that over whatever page is open:
//
//   ┌──────────────────────────────────────────────────────────────────────┐
//   │ 12 · S-C-01   Eli raises an incident in the Portal                   │
//   │ A registered requester raises an incident through the Portal, and   │
//   │ it lands on the desk's queue.                                        │
//   │ ▸ [C] the desk triaged the ticket and all three clocks render        │
//   └──────────────────────────────────────────────────────────────────────┘
//
// The big middle lines are the test's OWN
// `annotation: { type: 'subtitle', description: … }` - the same sentence a
// reader sees scanning the spec - and they STAY for the whole scenario. The
// bottom line is the newest `logStep`, narrating live.
//
// Two failure modes an earlier version had, and this one avoids:
//   * the card was painted only on Playwright's default `page` fixture, so a
//     spec that opened its own pages showed nothing - now every context and
//     page the browser creates is observed;
//   * the step line REPLACED the subtitle, so the reason for the scenario
//     flashed for a second and vanished - now the subtitle is pinned and the
//     step sits beneath it.
//
// The overlay is inert DOM (`pointer-events: none`) appended to
// `documentElement`, re-injected after every navigation because a page load
// replaces the document. Headless runs skip all of it.

import {
  test as base,
  expect,
  type Browser,
  type BrowserContext,
  type Page,
  type TestInfo,
} from '@playwright/test';

import { setCaptionSink, logStep } from './log.js';

/** The overlay element id. */
const CARD_ID = 's8-e2e-observer';
/** Monotonic scenario counter for the card's badge. */
let scenarioSeq = 0;

/** Whether to paint the overlay. Headed runs by default; overridable. */
function overlayEnabled(): boolean {
  const forced = process.env.S8_E2E_OVERLAY;
  if (forced === 'false') return false;
  if (forced === 'true') return true;
  return process.env.PLAYWRIGHT_HEADED === 'true';
}

/** The subtitle annotation declared on a test, if any. */
function subtitleOf(testInfo: TestInfo): string | undefined {
  return (
    testInfo.annotations
      .filter((a) => a.type === 'subtitle')
      .map((a) => a.description ?? '')
      .join(' ')
      .trim() || undefined
  );
}

/** The scenario id of a test title: the text before its leading colon. */
function scenarioIdOf(title: string): string {
  return title.split(':')[0]?.trim() ?? title;
}

/**
 * Whether a log line is harness/plumbing rather than scenario narration.
 *
 * The fixtures log transport detail (`[harness] clicked: Sign In`,
 * `[state] using orgDomain`, `[cli] signed in as …`, `[api] carrying N
 * cookie(s)`). That is useful in the terminal trail and noise on the card:
 * the viewer wants the plot, not the gears. These never displace scenario
 * narration; they only show while no real step has narrated yet.
 */
const PLUMBING = /^\[(harness|state|cli|api)\]/;

function isPlumbing(message: string): boolean {
  return PLUMBING.test(message.trim());
}

/** One scenario's card state - shared by every page that test drives. */
interface CardState {
  seq: number;
  id: string;
  title: string;
  /** The subtitle annotation; the durable middle of the card. */
  story: string;
  step: string;
  hasStory: boolean;
  verdict: 'running' | 'passed' | 'failed';
}

/**
 * The current scenario's card state.
 *
 * The suite runs with `workers: 1`, so a single module-level state is right:
 * only one scenario narrates at a time, and every page opened during it - on
 * ANY context - shows the same story.
 */
let current: CardState | null = null;

/** Pages already wired for narration. */
const narrated = new WeakSet<Page>();

/** Pages currently wired, so a new step can repaint them without a navigation. */
const livePages = new Set<Page>();

/** Paint (or repaint) the card into the page's current document. */
async function paint(page: Page): Promise<void> {
  if (!current) return;
  const state = current;
  await page
    .evaluate(
      ({ id, state }) => {
        if (!document.getElementById(`${id}-style`)) {
          const style = document.createElement('style');
          style.id = `${id}-style`;
          style.textContent = `
            #${id} {
              position: fixed; left: 50%; bottom: 39px;
              transform: translateX(-50%);
              z-index: 2147483647;
              width: max-content;
              max-width: min(76ch, 88vw);
              padding: 6px 14px;
              border-radius: 6px;
              background: rgba(0, 0, 0, 0.62);
              color: #ffffff;
              font: 500 17px/1.35 ui-sans-serif, system-ui, "Segoe UI", Roboto, sans-serif;
              text-shadow: 0 1px 3px rgba(0, 0, 0, 0.95);
              pointer-events: none; user-select: none;
            }
            #${id} [data-role="id"] {
              display: block;
              margin-bottom: 1px;
              font: 700 11px/1.2 ui-monospace, SFMono-Regular, Menlo, monospace;
              letter-spacing: 0.06em;
              text-transform: uppercase;
              color: #ffd479;
            }
            #${id}[data-verdict="passed"] [data-role="id"] { color: #6ee7a0; }
            #${id}[data-verdict="failed"] [data-role="id"] { color: #ff8080; }
            #${id} [data-role="line"] {
              display: block;
              white-space: pre-wrap;
            }
          `;
          document.documentElement.appendChild(style);
        }
        document.getElementById(id)?.remove();
        const bar = document.createElement('div');
        bar.id = id;
        bar.setAttribute('data-verdict', state.verdict);
        bar.innerHTML =
          `<span data-role="id"></span><span data-role="line"></span>`;
        // textContent for every text slot: a title can contain markup characters.
        const set = (role: string, text: string): void => {
          const el = bar.querySelector(`[data-role="${role}"]`);
          if (el) el.textContent = text;
        };
        set('id', `${state.seq} · ${state.id}`);
        set('line', state.hasStory ? state.step : state.story);
        document.documentElement.appendChild(bar);
      },
      { id: CARD_ID, state },
    )
    .catch(() => undefined);
}

/**
 * Update only the step element - the hot path, called on every `logStep`.
 *
 * One `document.querySelector` plus one `textContent` write, so live
 * narration costs nothing measurable even on a fast step.
 */
async function paintStep(page: Page, step: string): Promise<void> {
  await page
    .evaluate(
      ({ id, step }) => {
        const el = document.querySelector(`#${id} [data-role="line"]`);
        if (el) el.textContent = step;
      },
      { id: CARD_ID, step },
    )
    .catch(() => undefined);
}

/**
 * Record a new step for the caption.
 *
 * Only the step element changes on the card: the subtitle lines above it are
 * the reason the scenario exists and must not flicker with machinery text.
 */
function recordStep(message: string): void {
  if (!current) return;
  if (isPlumbing(message) && current.hasStory) return;
  if (!isPlumbing(message)) current.hasStory = true;
  current.step = message;
  // Repaint now rather than waiting for the next navigation: a scenario's
  // whole point is that the viewer sees each step as it happens.
  for (const page of livePages) {
    if (page.isClosed()) {
      livePages.delete(page);
      continue;
    }
    void paintStep(page, message);
  }
}

/**
 * Wire one page for narration: paint now + repaint after every navigation,
 * because a page load replaces the document (and the card with it).
 * Idempotent per page.
 */
function observePage(page: Page): void {
  if (narrated.has(page)) return;
  narrated.add(page);
  livePages.add(page);
  const repaint = (): void => {
    if (!overlayEnabled()) return;
    void paint(page);
  };
  page.on('load', repaint);
  page.on('domcontentloaded', repaint);
  page.on('close', () => livePages.delete(page));
  if (!page.isClosed()) repaint();
}

/** Contexts already wired to narrate their pages. */
const wiredContexts = new WeakSet<BrowserContext>();

function observeContext(context: BrowserContext): void {
  if (wiredContexts.has(context)) return;
  wiredContexts.add(context);
  for (const p of context.pages()) observePage(p);
  // Pages are created DURING the test body (specs sign in and navigate); the
  // `page` event catches those.
  context.on('page', (p) => observePage(p));
}

/**
 * Wire the worker's browser so every context the suite creates is observed -
 * including any context a spec opens directly. Playwright's Browser emits no
 * `context` event, so wrap `newContext` on the instance: contained to the
 * worker process and only done when the overlay is enabled.
 */
function observeBrowser(browser: Browser): void {
  const marked = browser as Browser & { __s8ObserverWired?: boolean };
  if (marked.__s8ObserverWired) return;
  marked.__s8ObserverWired = true;
  for (const context of browser.contexts()) observeContext(context);
  const original = browser.newContext.bind(browser);
  (browser as unknown as { newContext: typeof browser.newContext }).newContext =
    async (...args: Parameters<typeof browser.newContext>) => {
      const context = await original(...args);
      observeContext(context);
      return context;
    };
}

/**
 * The suite's `test` - Playwright's, plus the live on-page narration.
 *
 * Drop-in: importing `test` from `../fixtures` gives every spec the same API
 * it had from `@playwright/test`, with no per-test changes. A spec supplies its
 * subtitle through the standard annotation:
 *
 *   test('S-C-01: …',
 *     { annotation: { type: 'subtitle', description: '…property it defends…' } },
 *     async ({ page }) => { … });
 *
 * The same map also feeds each spec's header comment, so the sentence a reader
 * sees in the file is the sentence the browser shows.
 */
export const test = base.extend<{ observer: void }>({
  observer: [
    async ({ browser }, use, testInfo: TestInfo) => {
      if (!overlayEnabled()) {
        await use();
        return;
      }

      const title = testInfo.title;
      current = {
        seq: ++scenarioSeq,
        id: scenarioIdOf(title),
        title,
        story: subtitleOf(testInfo) ?? title,
        step: 'starting…',
        hasStory: false,
        verdict: 'running',
      };

      // Narrate every page this test opens, however it is born.
      observeBrowser(browser);

      // Route every subsequent `logStep` into the caption's step line.
      // Plumbing never displaces a real step (see PLUMBING).
      setCaptionSink((message) => recordStep(message));

      await use();

      const state = current;
      current = null;
      if (state) {
        const passed = testInfo.status === testInfo.expectedStatus;
        state.verdict = passed ? 'passed' : 'failed';
        state.step = passed ? 'done · next scenario' : 'FAILED · see the terminal';
        setCaptionSink(null);
        // Stamp the verdict on every still-open page this test drove.
        for (const context of browser.contexts()) {
          for (const page of context.pages()) {
            if (!page.isClosed()) void paint(page);
          }
        }
      }
    },
    { auto: true },
  ],
});

export { expect };

// Re-exported so a spec can narrate without importing the log module directly.
export { logStep };
