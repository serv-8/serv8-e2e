// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Serv8:E2E
// SPDX-License-Identifier: Apache-2.0

// ── serv8 e2e - Playwright TypeScript configuration ──────────────────────
//
// The vertical's top test layer. Every spec drives the five serv8 apps and the
// Sentin8:BFF proxy only - never a service port, never `psql` (DESIGN.md §9).
//
// Suites (one file per scenario group; see docs/SCENARIOS.md):
//   a_provisioning      org/env/vertical/apps through the CLI + app boot
//   b_catalogue         definition plane (items, targets, calendars)
//   c_ticket_lifecycle  Portal + Desk, the three clocks, the gate
//   d_problem_kedb      recurrence clustering, known errors, both lookups
//   e_cmdb_blast        CIs, typed edges, blast radius, drift
//   f_change_release    change classification, CAB gate, deployment
//   g_security_contain       cases, containment propose/approve
//   h_operations        breach watch, availability, capacity, DR
//   i_supplier_customer suppliers, contracts, vendor bridge, feedback
//   j_improvement       the improvement register and the scan
//   k_governance        owners, the autonomy ladder, the fail-closed gate
//   l_mcp               the governed tool surface (HTTP)
//   m_multitenancy      env isolation and RLS
//   n_events_audit      events, audit journal, correlation
//   o_failure_degradation  manual operation and honest degradation
//   p_app_contracts     each app's own UX promises
//   q_promotion         export/import between environments
//   r_validation        the form-time validation plane
//   s_manual_mode       humans work the process with automation off
//
// Serial by default: later groups read records earlier groups produced
// (docs/SCENARIOS.md §7). Only the provisioning group must complete before
// the rest may start.

import { defineConfig, devices } from '@playwright/test';
import { platformDomain } from './fixtures/env.js';

const DOMAIN = platformDomain();

// Failfast: stop the whole run on the first failure. Override with
// PLAYWRIGHT_MAX_FAILURES=0 for a full sweep.
const MAX_FAILURES = Number.parseInt(process.env.PLAYWRIGHT_MAX_FAILURES ?? '1', 10);

// Headless by default - a headed Chromium steals the developer's focus while a
// long serial suite runs. Set PLAYWRIGHT_HEADED=true to watch it.
const HEADLESS =
  process.env.PLAYWRIGHT_HEADLESS !== undefined
    ? process.env.PLAYWRIGHT_HEADLESS === 'true'
    : process.env.PLAYWRIGHT_HEADED !== 'true';

// Serial suite: state flows between groups, so one worker.
const WORKERS = Number.parseInt(process.env.PLAYWRIGHT_WORKERS ?? '1', 10);

export default defineConfig({
  testDir: './tests',
  // Platform setup (org/env/vertical/apps/users) via sentin8-cli - runs once.
  globalSetup: './tests/global-setup.ts',
  maxFailures: MAX_FAILURES,
  fullyParallel: false,
  workers: WORKERS,
  retries: 0,
  // The lifecycle group drives several Flutter apps cold; give each test room.
  timeout: 300_000,
  expect: { timeout: 10_000 },
  reporter: [
    ['list'],
    ['html', { open: 'never', outputFolder: 'playwright-report' }],
    ['json', { outputFile: 'playwright-report/results.json' }],
  ],
  use: {
    // Each spec navigates explicitly; this is only the default origin.
    baseURL: `https://serv8-portal.prod.serv8.${DOMAIN}`,
    headless: HEADLESS,
    viewport: { width: 1440, height: 900 },
    colorScheme: 'light',
    ignoreHTTPSErrors: true, // self-signed local CA
    bypassCSP: true,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        // The platform root CA is in the OS trust store; Chromium needs it for
        // in-page fetch() to the app's bff8.{app}.{env}.{org} proxy (page
        // navigation trust does not extend to fetch()). Secure DNS off so the
        // local test domain resolves through the system resolver.
        launchOptions: {
          args: [
            '--ignore-certificate-errors',
            '--disable-features=DnsOverHttps',
          ],
        },
      },
    },
  ],
  outputDir: 'test-results',
});
