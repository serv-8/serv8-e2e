// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Serv8:E2E
// SPDX-License-Identifier: Apache-2.0

// fixtures/observer.ts - the LIVE story of a run, on screen.
//
// A headed run is otherwise opaque: the browser shows a Flutter canvas that
// says nothing about WHICH scenario is executing or what the suite is proving.
// This paints that over whatever page is open, in three sections:
//
//   ┌──────────────────────────────────────────────────────────────────────┐
//   │ 12 · S-C-03   S-C-03/S-C-05: Sam triages in Desk; the clocks render  │
//   │ Triage stamps which selection rule chose the commitment, so the      │
//   │ choice is auditable later.                                           │
//   │ ▸ the desk triaged the ticket and all three clocks render            │
//   └──────────────────────────────────────────────────────────────────────┘
//     head                                  story                      step
//
// The head names the scenario and carries the verdict (amber running, green
// passed, red failed). The story is the test's OWN
// `annotation: { type: 'subtitle', description: … }` - the same sentence a
// reader sees scanning the spec - and it STAYS for the whole scenario. The
// step line narrates `logStep` messages as they happen.
//
// Two failure modes an earlier version had, and this one avoids:
//   * the card was painted only on Playwright's default `page` fixture, so a
//     spec that opened its own pages showed nothing - now every context and
//     page the browser creates is observed;
//   * the step only repainted on navigation, so a scenario narrated in bursts -
//     now each `logStep` repaints the live pages immediately.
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

/**
 * Paint (or repaint) the card into the page's current document.
 *
 * Three sections, top to bottom - the same shape bank8 uses:
 *
 *   ┌───────────────────────────────────────────────────────────────────┐
 *   │ 12 · S-C-03   S-C-03/S-C-05: Sam triages in Desk; the clocks...   │  head
 *   │ Triage stamps which selection rule chose the commitment, so the   │  story
 *   │ choice is auditable later.                                        │
 *   │ ▸ the desk triaged the ticket and all three clocks render          │  step
 *   └───────────────────────────────────────────────────────────────────┘
 *
 *   head  - scenario number + id (colour carries the verdict) and the title
 *   story - the test's `subtitle` annotation: WHY the scenario exists
 *   step  - the newest `logStep`: what is happening right now
 *
 * The story is pinned for the whole scenario; only the step line changes.
 */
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
              position: fixed; left: 50%; bottom: 28px;
              transform: translateX(-50%);
              z-index: 2147483647;
              width: max-content;
              max-width: min(88vw, 1100px);
              padding: 12px 18px 11px;
              border-radius: 10px;
              border: 1px solid rgba(122, 180, 255, 0.28);
              background: rgba(9, 13, 21, 0.93);
              box-shadow: 0 12px 42px rgba(0, 0, 0, 0.6);
              color: #ffffff;
              text-shadow: 0 1px 2px rgba(0, 0, 0, 0.9);
              pointer-events: none; user-select: none;
            }
            #${id} [data-role="head"] {
              display: flex; align-items: baseline; gap: 10px;
              margin-bottom: 6px;
            }
            #${id} [data-role="id"] {
              flex: none;
              font: 700 12px/1 ui-monospace, SFMono-Regular, Menlo, monospace;
              letter-spacing: 0.05em;
              color: #ffd479;
              text-transform: uppercase;
            }
            #${id}[data-verdict="passed"] [data-role="id"] { color: #6ee7a0; }
            #${id}[data-verdict="failed"] [data-role="id"] { color: #ff8080; }
            #${id} [data-role="title"] {
              font: 500 13px/1.3 ui-sans-serif, system-ui, sans-serif;
              color: #c9dcf7;
            }
            #${id} [data-role="story"] {
              font: 600 20px/1.42 ui-sans-serif, system-ui, "Segoe UI", Roboto, sans-serif;
              letter-spacing: 0.005em;
              color: #ffffff;
              white-space: pre-wrap;
            }
            #${id} [data-role="step"] {
              margin-top: 8px;
              font: 400 13px/1.3 ui-monospace, SFMono-Regular, Menlo, monospace;
              color: #93adcf;
              white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
            }
            #${id} [data-role="step"]::before {
              content: "\u25b8 ";
              color: #5f7ea8;
            }
          `;
          document.documentElement.appendChild(style);
        }
        document.getElementById(id)?.remove();
        const bar = document.createElement('div');
        bar.id = id;
        bar.setAttribute('data-verdict', state.verdict);
        bar.innerHTML =
          `<div data-role="head"><span data-role="id"></span>` +
          `<span data-role="title"></span></div>` +
          `<div data-role="story"></div><div data-role="step"></div>`;
        // textContent for every text slot: a title can contain markup characters.
        const set = (role: string, text: string): void => {
          const el = bar.querySelector(`[data-role="${role}"]`);
          if (el) el.textContent = text;
        };
        set('id', `${state.seq} · ${state.id}`);
        set('title', state.title);
        set('story', state.story);
        set('step', state.step);
        document.documentElement.appendChild(bar);
      },
      { id: CARD_ID, state },
    )
    .catch(() => undefined);
}

/**
 * Update only the step line - the hot path, called on every `logStep`.
 *
 * One `querySelector` plus one `textContent` write, so live narration costs
 * nothing measurable even on a fast step. The story above it never changes.
 */
async function paintStep(page: Page, step: string): Promise<void> {
  await page
    .evaluate(
      ({ id, step }) => {
        const el = document.querySelector(`#${id} [data-role="step"]`);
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
