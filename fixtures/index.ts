// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Serv8:E2E
// SPDX-License-Identifier: Apache-2.0

// fixtures/index.ts - barrel export for the e2e fixtures.
//
// Test files import everything from here so a helper's home never leaks into a
// spec:
//
//   import { Personas, signInToStaffApp, logStep, cliCall } from '../fixtures';
//
// UI specs MUST drive the apps through the browser. Protocol-level specs (I, L,
// M, N) may use ProxiedApi, which speaks the SAME `/proxy/{service}/...` path
// the apps use, carrying a session a real sign-in produced - never a service
// port and never `psql`.

export * from './env.js';
export * from './testdata.js';
export * from './log.js';
export * from './cli.js';
export * from './state.js';
export * from './harness.js';
export * from './contracts.js';
export * from './types.js';
// `test` + `expect` with the live on-page observer (fixtures/observer.ts).
// Specs import these instead of Playwright's, so a headed run narrates itself.
export { test, expect } from './observer.js';
export { SUBTITLES, subtitleFor, scenarioIdOf } from './subtitles.js';
export { ProxiedApi, cookieHeaderFrom, type ApiResult } from './apiclient.js';
