// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Serv8:E2E
// SPDX-License-Identifier: Apache-2.0

// fixtures/log.ts - shared step-log helper with a consistent timestamp prefix.
//
// Every e2e log line is `[YYYY-MM-DDTHH:MM:SS.sssZ] [scope] message...`. The
// UTC ISO-8601 form (millisecond precision, trailing `Z`) sorts and diffs
// cleanly against Playwright's own timestamps across machines and timezones.

function fmtTimestamp(d: Date = new Date()): string {
  return d.toISOString();
}

// A `logStep` call is ALSO the live caption: the headed observer overlay
// (fixtures/observer.ts) shows the newest step on the page, so what the
// terminal records and what the browser displays are the same sentence. No
// test needs a second line to get this - every existing logStep narrates for
// free.

/** The page currently being driven, so `logStep` can caption it. */
type Captioner = (message: string) => void;
let captioner: Captioner | null = null;

/**
 * Register the active page's caption sink (called by the observer fixture).
 *
 * A null sink means "no overlay" - headless runs, or no page yet - and
 * `logStep` degrades to a plain console line.
 */
export function setCaptionSink(sink: Captioner | null): void {
  captioner = sink;
}

/** Emit one e2e step log line with a leading ISO-8601 timestamp. */
export function logStep(message: string, ...rest: unknown[]): void {
  console.log(`[${fmtTimestamp()}] ${message}`, ...rest);
  if (captioner) {
    try {
      captioner(message);
    } catch {
      // A caption must never fail a test.
    }
  }
}
