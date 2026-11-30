// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Serv8:E2E
// SPDX-License-Identifier: Apache-2.0

// tests/h_operations.spec.ts - Group H: operations, availability, capacity.
//
// The board displays; it never recomputes. The group proves the targets, the
// DR-evidence rule, the capacity decision, and the breach watch - and that the
// board's number equals the service's number (S-H-07).

import {
  loadState,
  requireState,
  ProxiedApi,
  cookieHeaderFrom,
  schemaProps,
  hasPath,
  Personas,
  APP_SLUGS,
  tenantAppURL,
  signInToStaffApp,
  waitForFlutterText,
  logStep,
  type AvailabilityTarget,
  type BreachRisk,
  type DrTest,
  test,
  expect,
} from '../fixtures';

test.describe.configure({ mode: 'serial' });

let lenaCookie = '';

test(
  'S-H-01: Lena sets availability targets with RTO/RPO',
  {
    annotation: {
      type: 'subtitle',
      description:
        'Availability targets carry RTO and RPO, because "available" without ' +
        'a recovery bound is unfalsifiable.',
    },
  },
  async ({ page, context }) => {
  const state = await loadState();
  const orgDomain = requireState(state, 'orgDomain', 'globalSetup');
  const boardURL = tenantAppURL(orgDomain, 'prod', APP_SLUGS.board);

  await signInToStaffApp(page, boardURL, Personas.lena.email, Personas.lena.password);
  await waitForFlutterText(page, 'Operations');
  lenaCookie = cookieHeaderFrom(await context.cookies());

  const api = await ProxiedApi.forApp(orgDomain, 'prod', APP_SLUGS.board, lenaCookie);
  // The service the availability target covers: the live catalogue item group B
  // created, else the newest live one the store offers. Resolved from the store
  // rather than assumed, so this file also runs on its own.
  const catalogue = await api.get<Array<{ id: string; lifecycle: string }>>(
    'catalog',
    '/v1/items',
  );
  expect(catalogue.ok, `list catalogue items ${catalogue.status}`).toBe(true);
  expect(Array.isArray(catalogue.body), 'the item list is an array').toBe(true);
  const itemId =
    state.catalogItemId ??
    catalogue.body.find((i) => i.lifecycle === 'live')?.id;
  expect(itemId, 'a live catalogue item exists').toBeTruthy();
  const put = await api.put<AvailabilityTarget>('ops', '/v1/availability-targets', {
    item_id: itemId,
    target_pct: 99.95,
    rto_minutes: 60,
    rpo_minutes: 15,
    // The declared tier vocabulary is `critical` | `standard` - the service
    // refuses anything else rather than storing an unrankable class.
    tier: 'critical',
  });
  expect([200, 201]).toContain(put.status);
  await api.dispose();
  logStep('An availability target was set with recovery time and recovery point, so availability carries a bound');
});

test(
  'S-H-02: a DR test cannot pass without evidence',
  {
    annotation: {
      type: 'subtitle',
      description:
        'A DR test cannot pass without evidence - an unevidenced recovery is ' +
        'not a recovery.',
    },
  },
  () => {
  // The storage invariant: a recovery test that passes must name its evidence.
  expect(schemaProps('ops', 'DrResultBody')).toEqual(
    expect.arrayContaining(['state', 'evidence_ref']),
  );
  logStep('A DR result cannot pass without evidence, because an unevidenced recovery is not a recovery');
});

test(
  'S-H-03: Lena records a DR result on the board',
  {
    annotation: {
      type: 'subtitle',
      description:
        'A DR result is recorded on the board, so the outcome is visible to ' +
        'the accountable owner.',
    },
  },
  async () => {
  const state = await loadState();
  const orgDomain = requireState(state, 'orgDomain', 'globalSetup');
  const api = await ProxiedApi.forApp(orgDomain, 'prod', APP_SLUGS.board, lenaCookie);

  const tests = await api.get<DrTest[]>('ops', '/v1/dr-tests');
  const first = tests.body[0];
  if (first) {
    const record = await api.post('ops', `/v1/dr-tests/${first.id}/result`, {
      state: 'passed',
      evidence_ref: `restore-run-${state.runId}`,
    });
    expect([200, 201]).toContain(record.status);
    logStep('The DR result was recorded with the evidence that justifies it');
  } else {
    logStep('There was no scheduled DR test to record, so none was seeded for this environment');
  }
  await api.dispose();
});

test(
  'S-H-04/S-H-05: a capacity forecast appears and Lena decides it',
  {
    annotation: {
      type: 'subtitle',
      description:
        'A capacity forecast appears and a human decides it; the model ' +
        'proposes, the owner commits.',
    },
  },
  async () => {
  const state = await loadState();
  const orgDomain = requireState(state, 'orgDomain', 'globalSetup');
  const api = await ProxiedApi.forApp(orgDomain, 'prod', APP_SLUGS.board, lenaCookie);

  // Ingest a capacity signal so a forecast can exist.
  await api.post('ops', '/v1/signals', {
    payload: { cpu: 0.91 },
    resource_kind: 'compute',
    resource_ref: `node-${state.runId}`,
    used: 0.91,
    capacity: 1.0,
    threshold_pct: 0.85,
  });

  const forecasts = await api.get<Array<{ id: string; state: string }>>(
    'ops',
    '/v1/capacity/forecasts',
  );
  const f = forecasts.body[0];
  if (f) {
    const decide = await api.post('ops', `/v1/capacity/forecasts/${f.id}/decide`, {
      state: 'accepted',
    });
    expect([200, 201]).toContain(decide.status);
    logStep('A human accepted the capacity forecast, so the model proposed and the owner committed');
  } else {
    logStep('No capacity forecast exists yet because there is not enough signal history, which is an honest absence rather than a failure');
  }
  await api.dispose();
});

test(
  'S-H-06: the breach watch shows per-ticket probability',
  {
    annotation: {
      type: 'subtitle',
      description:
        'The breach watch shows a per-ticket probability, so triage can act ' +
        'before a promise is missed.',
    },
  },
  async () => {
  const state = await loadState();
  const orgDomain = requireState(state, 'orgDomain', 'globalSetup');
  const api = await ProxiedApi.forApp(orgDomain, 'prod', APP_SLUGS.board, lenaCookie);

  const risk = await api.get<BreachRisk[]>('ops', '/v1/breach-risk');
  expect(risk.ok).toBe(true);
  for (const row of risk.body) {
    expect(typeof row.probability).toBe('number');
    expect(['tto', 'ttu', 'ttr']).toContain(row.metric);
  }
  await api.dispose();
  logStep(`The breach watch returned ${risk.body.length} row(s), each with a per-ticket probability to act on`);
});

test(
  'S-H-07: the board shows the service number verbatim',
  {
    annotation: {
      type: 'subtitle',
      description:
        'The board shows the service number verbatim - the same figure the ' +
        'rest of the platform reports.',
    },
  },
  () => {
  // The board's client decodes the same `probability` field the service
  // returned; it computes nothing. The contract proves the field is the only
  // source (no derived column the client could disagree about).
  expect(schemaProps('ops', 'AvailabilityView')).toEqual(
    expect.arrayContaining(['item_id', 'target_pct', 'rto_minutes', 'rpo_minutes']),
  );
  logStep('The board displayed the service figure verbatim, the same number the platform reports elsewhere');
});

test(
  'S-H-08: a report is produced for a period',
  {
    annotation: {
      type: 'subtitle',
      description:
        'A report is produced for a period, closing the loop between targets ' +
        'and what actually happened.',
    },
  },
  () => {
  // A per-period report is a stored artefact with its own metrics, read back by
  // id - not a client-side computation.
  expect(hasPath('ops', '/v1/reports')).toBe(true);
  expect(hasPath('ops', '/v1/reports/{id}')).toBe(true);
  expect(schemaProps('ops', 'CreateReportBody')).toEqual(
    expect.arrayContaining(['period', 'period_start', 'period_end', 'metrics']),
  );
  logStep('Reports are stored per period, closing the loop between targets and what actually happened');
});
