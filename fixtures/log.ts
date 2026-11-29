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

/** Emit one e2e step log line with a leading ISO-8601 timestamp. */
export function logStep(message: string, ...rest: unknown[]): void {
  console.log(`[${fmtTimestamp()}] ${message}`, ...rest);
}
