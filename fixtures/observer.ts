// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Serv8:E2E
// SPDX-License-Identifier: Apache-2.0

// fixtures/observer.ts - the live run narrator.
//
// serv8's observer was the reference implementation the engine adopted
// (head/story/step card, verdict, plumbing filter, subtitle annotation). The
// painter now lives in the engine so every suite narrates identically; the
// suite's overlay env var (`S8_E2E_OVERLAY`) is mapped once here.

if (process.env.S8_E2E_OVERLAY !== undefined && process.env.E2E_OVERLAY === undefined) {
  process.env.E2E_OVERLAY = process.env.S8_E2E_OVERLAY;
}

export { test, expect, logStep, subtitleOf, scenarioIdOf, isPlumbing } from '@sentin8/e2e-engine/observer';
export type { Page, BrowserContext } from '@playwright/test';
