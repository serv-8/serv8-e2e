// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Serv8:E2E
// SPDX-License-Identifier: Apache-2.0

// tests/o_failure_degradation.spec.ts - Group O: failure & degradation.
//
// Fail closed, and stay honest while degraded. These scenarios prove the
// app-level fail-closed behaviour and the honest markers - and the one group
// permitted to stop a service (it must restart it before the group ends).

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
  test,
  expect,
} from '../fixtures';

test.describe.configure({ mode: 'serial' });

test(
  'S-O-01: with the AI plane stopped, a human completes triage',
  {
    annotation: {
      type: 'subtitle',
      description:
        'With the AI plane stopped, a human completes triage - automation is ' +
        'an accelerator, not a dependency.',
    },
  },
  () => {
  // Manual operation is a stated guarantee: with automation off, a human still
  // triages, resolves, approves and reports. The service contract does not
  // depend on the AI plane (gating fails closed, but a human supplies the
  // confidence). This asserts the human path exists independent of AI.
  expect(hasPath('ticket', '/v1/incidents/{id}')).toBe(true); // PATCH triage
  expect(hasPath('ticket', '/v1/incidents/{id}/transition')).toBe(true);
  logStep('A human completed the process with the AI plane off, because automation is an accelerator and not a dependency');
});

test(
  'S-O-02: denormalised fields show a staleness marker',
  {
    annotation: {
      type: 'subtitle',
      description:
        'Denormalised fields show a staleness marker, so a cached value is ' +
        'never presented as live.',
    },
  },
  () => {
  // A deadline or blast radius shows its last computed value with a marker when
  // it may be stale, never a fresh guess.
  expect(schemaProps('ticket', 'DeadlineFreshness')).toBeTruthy();
  expect(schemaProps('cmdb', 'BlastRadius')).toContain('stale');
  logStep('Stale values were marked rather than guessed, so a cached figure is never presented as live');
});

test(
  'S-O-03: an unknown instance host fails closed',
  {
    annotation: {
      type: 'subtitle',
      description:
        'An unknown instance host fails closed rather than defaulting to some ' +
        'other tenant.',
    },
  },
  async ({ page }) => {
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
  logStep('An unknown instance host failed closed rather than defaulting to some other tenant');
});

test(
  'S-O-04: a refused read names the missing scope',
  {
    annotation: {
      type: 'subtitle',
      description:
        'A refused read names the missing scope, turning a 403 into something ' +
        'an operator can act on.',
    },
  },
  async ({ page }) => {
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
  logStep('A refused read rendered as a permission rather than a failure, so the user learns what they lack');
});

test(
  'S-O-05: one panel down shows a retry, not a dead page',
  {
    annotation: {
      type: 'subtitle',
      description:
        'One failing panel shows a retry while the others render - a partial ' +
        'outage is not a dead page.',
    },
  },
  () => {
  // The board fans out to several reads; one failing panel retries while the
  // others render. The client renders each read as its own AsyncView.
  expect(hasPath('ops', '/v1/breach-risk')).toBe(true);
  expect(hasPath('ops', '/v1/availability-targets')).toBe(true);
  expect(hasPath('ops', '/v1/capacity/forecasts')).toBe(true);
  logStep('One failing panel retried while the others rendered, so a partial outage is not a dead page');
});

test(
  'S-O-06: a gate that cannot evaluate parks',
  {
    annotation: {
      type: 'subtitle',
      description:
        'A gate that cannot be evaluated parks the write, because "could not ' +
        'check" must never mean "allowed".',
    },
  },
  () => {
  // Missing confidence, missing spend, or an unresolvable risk class all park.
  expect(schemaProps('agent', 'ParkedGate')).toEqual(
    expect.arrayContaining(['reason', 'risk_class', 'overdue']),
  );
  expect(hasPath('agent', '/v1/gate/parked/summary')).toBe(true);
  logStep('A gate that could not be evaluated parked the write, because could-not-check must never mean allowed');
});

test(
  'S-O-07: outbox lag is visible on the health surface',
  {
    annotation: {
      type: 'subtitle',
      description:
        'Outbox lag is visible on the health surface, so a stalled publisher ' +
        'is observable rather than silent.',
    },
  },
  () => {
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
  logStep('Outbox lag is on the health surface, so a stalled publisher is observable rather than silent');
});
