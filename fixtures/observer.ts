// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Serv8:E2E
// SPDX-License-Identifier: Apache-2.0

// fixtures/observer.ts - the LIVE story of a run, on screen.
//
// A headed run is otherwise opaque: the browser shows a Flutter canvas that
// says nothing about WHICH scenario is executing or what the suite is proving
// at that moment. This paints that on top of whatever page is open:
//
//   ┌──────────────────────────────────────────────────────────────┐
//   │ 12   S-C-01   Eli raises an incident in the Portal           │
//   │ A registered requester raises an incident through the        │
//   │ Portal, and it lands on the desk's queue.                    │
//   │ ── [C] triage parks the write, awaiting an approver          │
//   └──────────────────────────────────────────────────────────────┘
//
// The header is the scenario (its subtitle comes from fixtures/subtitles.ts,
// the same map that heads each spec), and the bottom line is the newest
// `logStep` - so the caption narrates in the suite's own words, live.
//
// The overlay is inert DOM (`pointer-events: none`) appended to
// `documentElement`, re-injected after every navigation because a page load
// replaces the document. Headless runs skip all of it.

import { test as base, expect } from '@playwright/test';
import type { Page, TestInfo } from '@playwright/test';
import { subtitleFor, scenarioIdOf } from './subtitles.js';
import { logStep, setCaptionSink } from './log.js';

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

/** Per-page card state, so a step can update the caption without a round-trip. */
interface CardState {
  seq: number;
  id: string;
  title: string;
  story: string;
  step: string;
  /**
   * Whether the current step is SCENARIO narration (true) or plumbing (false).
   * Once a story line is showing, machinery must not overwrite it.
   */
  hasStory: boolean;
  verdict: 'running' | 'passed' | 'failed';
}

/**
 * Whether a log line is harness/plumbing rather than scenario narration.
 *
 * The fixtures log transport detail (`[harness] clicked: Sign In`,
 * `[state] using orgDomain`, `[cli] signed in as …`, `[api] carrying N
 * cookie(s)`). That is useful in the terminal trail and noise in a subtitle:
 * the viewer wants the plot, not the gears.
 */
const PLUMBING = /^\[(harness|state|cli|api)\]/;

function isPlumbing(message: string): boolean {
  return PLUMBING.test(message.trim());
}

const cards = new WeakMap<Page, CardState>();

/** Paint (or repaint) the card into the page's current document. */
async function paint(page: Page): Promise<void> {
  const state = cards.get(page);
  if (!state) return;
  await page
    .evaluate(
      ({ id, state }) => {
        if (!document.getElementById(`${id}-style`)) {
          const style = document.createElement('style');
          style.id = `${id}-style`;
          // A MOVIE subtitle, not a panel: one line, bottom-centre, sized to
          // its text. A fixed-width box left large empty areas and covered the
          // app the run is meant to be showing.
          style.textContent = `
            #${id} {
              position: fixed; left: 50%; bottom: 34px;
              transform: translateX(-50%);
              z-index: 2147483647;
              display: flex; align-items: baseline; gap: 10px;
              width: max-content;
              max-width: min(76ch, 88vw);
              padding: 6px 14px;
              border-radius: 6px;
              font: 500 17px/1.35 ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
              color: #ffffff;
              background: rgba(0, 0, 0, 0.62);
              text-shadow: 0 1px 2px rgba(0, 0, 0, 0.95), 0 0 6px rgba(0, 0, 0, 0.8);
              pointer-events: none; user-select: none;
            }
            #${id} [data-role="id"] {
              flex: none;
              font: 600 11px/1 ui-monospace, SFMono-Regular, Menlo, monospace;
              letter-spacing: 0.04em;
              color: #ffd479;
              text-transform: uppercase;
              opacity: 0.9;
            }
            #${id} [data-role="line"] { font-weight: 500; }
            #${id}[data-verdict="passed"] [data-role="id"] { color: #6ee7a0; }
            #${id}[data-verdict="failed"] [data-role="id"] { color: #ff8080; }
          `;
          document.documentElement.appendChild(style);
        }
        document.getElementById(id)?.remove();
        const bar = document.createElement('div');
        bar.id = id;
        bar.setAttribute('data-verdict', state.verdict);
        bar.innerHTML = `<span data-role="id"></span><span data-role="line"></span>`;
        // textContent, never innerHTML: a title can contain markup characters.
        const set = (role: string, text: string): void => {
          const el = bar.querySelector(`[data-role="${role}"]`);
          if (el) el.textContent = text;
        };
        set('id', state.id);
        // The live step is the subtitle; before the first step, the scenario's
        // own property line introduces it.
        set('line', state.hasStory ? state.step : state.story);
        document.documentElement.appendChild(bar);
      },
      { id: CARD_ID, state },
    )
    .catch(() => undefined);
}

/** Update only the step line - the hot path, called on every `logStep`. */
async function paintStep(page: Page, step: string): Promise<void> {
  const state = cards.get(page);
  if (!state) return;
  state.step = step;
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
 * The suite's `test` - Playwright's, plus the live on-page narration.
 *
 * Drop-in: importing `test` from `../fixtures` gives every spec the same API
 * it had from `@playwright/test`, with no per-test changes.
 */
export const test = base.extend<{ observer: void }>({
  observer: [
    async ({ page }, use, testInfo: TestInfo) => {
      if (!overlayEnabled()) {
        await use();
        return;
      }

      const title = testInfo.title;
      const id = scenarioIdOf(title);
      cards.set(page, {
        seq: ++scenarioSeq,
        id,
        title,
        story: subtitleFor(title),
        step: 'starting…',
        hasStory: false,
        verdict: 'running',
      });

      // Repaint after every navigation: a page load replaces the document and
      // therefore discards the overlay.
      page.on('load', () => void paint(page));
      page.on('domcontentloaded', () => void paint(page));

      // Route every subsequent `logStep` into the caption.
      //
      // The caption narrates the SCENARIO, so a plumbing line must never
      // overwrite a story line: `[harness] clicked: Sign In` or
      // `[state] using orgDomain` is machinery the viewer does not need, and
      // letting it repaint the bar made the subtitle flicker between the plot
      // and the gears. Plumbing shows only while no story line exists yet.
      setCaptionSink((message) => {
        const state = cards.get(page);
        if (!state) return;
        if (isPlumbing(message) && state.hasStory) return;
        state.hasStory = !isPlumbing(message);
        void paintStep(page, message);
      });

      await paint(page);
      await use();

      const state = cards.get(page);
      if (state) {
        const passed = testInfo.status === testInfo.expectedStatus;
        state.verdict = passed ? 'passed' : 'failed';
        state.step = passed ? 'done' : 'see the failure output';
        await paint(page);
      }
      setCaptionSink(null);
    },
    { auto: true },
  ],
});

export { expect };

// Re-exported so a spec can narrate without importing the log module directly.
export { logStep };
