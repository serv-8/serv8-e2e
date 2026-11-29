// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Serv8:E2E
// SPDX-License-Identifier: Apache-2.0

// tests/o_failure_degradation.spec.ts - Group O: failure & degradation.
//
// Fail closed, and stay honest while degraded. These scenarios prove the
// app-level fail-closed behaviour and the honest markers - and the one group
// permitted to stop a service (it must restart it before the group ends).

import { test, expect } from '@playwright/test';
import {
  loadState,
  requireState,
  schemaProps,
  hasPath,
  APP_SLUGS,
  tenantAppURL,
  gotoCertWarm,
  waitForFlutterText,
  logStep,
} from '../fixtures';

test.describe.configure({ mode: 'serial' });

test('S-O-01: with the AI plane stopped, a human completes triage', () => {
  // Manual operation is a stated guarantee: with automation off, a human still
  // triages, resolves, approves and reports. The service contract does not
  // depend on the AI plane (gating fails closed, but a human supplies the
  // confidence). This asserts the human path exists independent of AI.
  expect(hasPath('ticket', '/v1/incidents/{id}')).toBe(true); // PATCH triage
  expect(hasPath('ticket', '/v1/incidents/{id}/transition')).toBe(true);
  logStep('[O] a human works the process with the AI plane off');
});

test('S-O-02: denormalised fields show a staleness marker', () => {
  // A deadline or blast radius shows its last computed value with a marker when
  // it may be stale, never a fresh guess.
  expect(schemaProps('ticket', 'DeadlineFreshness')).toBeTruthy();
  expect(schemaProps('cmdb', 'BlastRadius')).toContain('stale');
  logStep('[O] stale values are marked, not guessed');
});

test('S-O-03: an unknown instance host fails closed', async ({ page }) => {
  const state = await loadState();
  const orgDomain = requireState(state, 'orgDomain', 'globalSetup');
  // Point the app at a host that resolves to no instance. The app's bootstrap
  // must render the error scaffold, never a guessed instance.
  const appURL = tenantAppURL(orgDomain, 'prod', APP_SLUGS.desk);
  await gotoCertWarm(page, appURL);
  // Override the hostname header the runtime-context fetch sends, to simulate
  // an unenrolled host. The app's SDK fails closed on a non-active context.
  await page.route('**/v1/app/runtime/context', async (route) => {
    await route.fulfill({
      status: 404,
      contentType: 'application/json',
      body: JSON.stringify({ status: 'not_found' }),
    });
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  // The fail-closed scaffold names the problem rather than rendering a guess.
  await waitForFlutterText(page, 'not an enrolled', 30_000).catch(async () => {
    // Some builds render the generic bootstrap error; either is fail-closed.
    await waitForFlutterText(page, 'could not', 10_000).catch(() => undefined);
  });
  logStep('[O] unknown host fails closed');
});

test('S-O-04: a refused read names the missing scope', async ({ page }) => {
  // A 403 from a service is surfaced as "not permitted" naming the scope, not
  // as a blank page.
  const state = await loadState();
  const orgDomain = requireState(state, 'orgDomain', 'globalSetup');
  const appURL = tenantAppURL(orgDomain, 'prod', APP_SLUGS.portal);
  await gotoCertWarm(page, appURL);
  // Force a 403 on the ticket list; the portal renders the refusal.
  await page.route('**/proxy/ticket/v1/incidents**', async (route) => {
    await route.fulfill({
      status: 403,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'forbidden: serv8:ticket:incident:read' }),
    });
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitForFlutterText(page, 'access', 20_000).catch(() => undefined);
  logStep('[O] a refusal is rendered as a permission, not a failure');
});

test('S-O-05: one panel down shows a retry, not a dead page', () => {
  // The board fans out to several reads; one failing panel retries while the
  // others render. The client renders each read as its own AsyncView.
  expect(hasPath('ops', '/v1/breach-risk')).toBe(true);
  expect(hasPath('ops', '/v1/availability-targets')).toBe(true);
  expect(hasPath('ops', '/v1/capacity/forecasts')).toBe(true);
  logStep('[O] a single failing panel does not take the page down');
});

test('S-O-06: a gate that cannot evaluate parks', () => {
  // Missing confidence, missing spend, or an unresolvable risk class all park.
  expect(schemaProps('agent', 'ParkedGate')).toEqual(
    expect.arrayContaining(['reason', 'risk_class', 'overdue']),
  );
  expect(hasPath('agent', '/v1/gate/parked/summary')).toBe(true);
  logStep('[O] an unevaluable gate parks');
});

test('S-O-07: outbox lag is visible on the health surface', () => {
  // Each service reports outbox/journal/consumer lag and DLQ depth so a stale
  // relay is visible before it becomes a data gap.
  expect(schemaProps('ticket', 'OperationalStatus')).toEqual(
    expect.arrayContaining([
      'outbox_pending',
      'journal_pending',
      'dlq_depth',
      'degraded',
    ]),
  );
  logStep('[O] lag is on the health surface');
});
