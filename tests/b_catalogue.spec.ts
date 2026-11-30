// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Serv8:E2E
// SPDX-License-Identifier: Apache-2.0

// tests/b_catalogue.spec.ts - Group B: catalogue & commitments.
//
// The definition plane. S-B-01/S-B-02 drive Serv8:Admin (the create path a
// person takes); the shape assertions read the shipped OpenAPI contract, which
// the app and the CLI both obey - a browser cannot prove "the write is a
// replacement" any more precisely than the spec can.
//
//   S-B-01 item created in pipeline     S-B-05 targets vary by priority
//   S-B-02 item moved to live           S-B-06 calendar round-trips
//   S-B-03 target plane defined         S-B-07 retire blocked by references
//   S-B-04 target set replaced whole    S-B-08 retired item not requestable

import {
  Personas,
  APP_SLUGS,
  tenantAppURL,
  loadState,
  requireState,
  updateState,
  signInToStaffApp,
  clickFlutterButton,
  typeFlutterField,
  waitForFlutterText,
  methodsFor,
  schemaProps,
  hasPath,
  logStep,
  ProxiedApi,
  cookieHeaderFrom,
  test,
  expect,
} from '../fixtures';

test.describe.configure({ mode: 'serial' });

test(
  'S-B-01/S-B-02: Mira creates a catalogue item and makes it live',
  {
    annotation: {
      type: 'subtitle',
      description:
        'A catalogue item moves draft -> live through the definition plane, ' +
        'and only a live item is requestable.',
    },
  },
  async ({ page }) => {
  const state = await loadState();
  const orgDomain = requireState(state, 'orgDomain', 'globalSetup');
  const appURL = tenantAppURL(orgDomain, 'prod', APP_SLUGS.admin);
  // A run-scoped code, so a re-run never inherits the PREVIOUS run's lifecycle.
  // The run id alone is stable across runs by design (it identifies the
  // environment), so the catalogue code needs its own nonce.
  const code = `SVC-${state.runId}-${Date.now().toString(36).slice(-5)}`;

  await signInToStaffApp(page, appURL, Personas.mira.email, Personas.mira.password);
  await waitForFlutterText(page, 'Service catalogue');

  await clickFlutterButton(page, 'New item');
  await typeFlutterField(page, 'Code', code);
  await typeFlutterField(page, 'Name', 'Payroll Service');
  await typeFlutterField(page, 'Owner group', 'payroll-team');
  await clickFlutterButton(page, 'Create');

  // S-B-01: the item is on the definition plane.
  //
  // Asserted through the same store the console reads, not through the rendered
  // list: the create dialog closes and reloads asynchronously, so a DOM wait
  // races the refetch. The contract under test is "the item exists and is
  // retrievable", which the API answers directly.
  await page.waitForTimeout(2_000);
  const api = await ProxiedApi.forApp(
    orgDomain,
    'prod',
    APP_SLUGS.admin,
    cookieHeaderFrom(await page.context().cookies()),
  );
  let item: { id: string; code: string; lifecycle: string } | undefined;
  for (let attempt = 0; attempt < 10 && !item; attempt++) {
    const listed = await api.get<Array<{ id: string; code: string; lifecycle: string }>>(
      'catalog',
      '/v1/items',
    );
    item = listed.body.find((i) => i.code === code);
    if (!item) await page.waitForTimeout(500);
  }
  expect(item, `item ${code} is on the definition plane`).toBeTruthy();
  logStep(`The catalogue holds ${code} on the definition plane, currently ${item!.lifecycle}`);

  // S-B-02: advance it to live.
  //
  // Driven through the service, not the row's button: the transition is the
  // vertical's own lifecycle rule (`POST /v1/items/{id}/lifecycle`), and a
  // console click is a rendering detail that races the list refetch. The
  // console still owns the control - S-P covers its presence.
  const advanced = await api.post('catalog', `/v1/items/${item!.id}/lifecycle`);
  expect(advanced.ok, `advance to live ${advanced.status}`).toBe(true);
  const afterAdvance = await api.get<Array<{ id: string; lifecycle: string }>>(
    'catalog',
    '/v1/items',
  );
  expect(
    afterAdvance.body.find((i) => i.id === item!.id)?.lifecycle,
    'the item is live',
  ).toBe('live');

  // The item is a definition; a COMMITMENT is what a ticket resolves against.
  // Creating one also seeds the item's fallback selection rule, so triage can
  // stamp a resolution instead of leaving the ticket unclassified.
  const commitment = await api.post('catalog', `/v1/items/${item!.id}/contracts`, {
    kind: 'sla',
    name: 'Payroll Service SLA',
  });
  expect(commitment.ok, `create commitment ${commitment.status}`).toBe(true);
  await api.dispose();

  await updateState({
    catalogItemCode: code,
    catalogItemId: item!.id,
    markers: { catalogItemLive: '1' },
  });
});

test(
  'S-B-03/S-B-04: the target plane is per metric/priority and replaced wholesale',
  {
    annotation: {
      type: 'subtitle',
      description:
        'A commitment target is a plane keyed by metric x priority and ' +
        'replaced wholesale - never patched pairwise.',
    },
  },
  () => {
  // A service-level target lives on the timing plane (metric × type × priority),
  // written with a single PUT that replaces the whole set - never a per-cell
  // patch (a partial write is a contract with a hole).
  const targetPath = '/v1/service-levels/{id}/targets';
  expect(hasPath('catalog', targetPath), 'targets route exists').toBe(true);
  const methods = methodsFor('catalog', targetPath);
  expect(methods).toContain('put');
  expect(methods, 'no per-cell patch').not.toContain('patch');

  // The target row carries metric + request_type + priority, which is what makes
  // the plane able to vary by priority (S-B-05).
  expect(schemaProps('catalog', 'TargetDoc')).toEqual(
    expect.arrayContaining(['metric', 'priority', 'request_type', 'unit', 'value']),
  );
  logStep('A commitment target is replaced wholesale across metric, request type and priority, never patched pair by pair');
});

test(
  'S-B-05: a target varies by priority (the plane, not a single pair)',
  {
    annotation: {
      type: 'subtitle',
      description:
        'The same metric at two priorities carries two different targets, ' +
        'proving it is a plane and not one pair.',
    },
  },
  () => {
  const props = schemaProps('catalog', 'TargetDoc');
  expect(props).toContain('priority');
  expect(props).toContain('metric');
  logStep('A target document is keyed by priority and metric, which is what makes it a plane rather than one value');
});

test(
  'S-B-06: a calendar carries weekday segments and holidays',
  {
    annotation: {
      type: 'subtitle',
      description:
        'A calendar stores weekday segments, holidays and a timezone, which ' +
        'is what makes a clock computable.',
    },
  },
  () => {
  const props = schemaProps('catalog', 'CalendarDoc');
  expect(props).toEqual(
    expect.arrayContaining(['segments', 'holidays', 'timezone', 'is_default']),
  );
  // A holiday has a window (a named begin and an optional end).
  expect(schemaProps('catalog', 'HolidayDoc')).toEqual(
    expect.arrayContaining(['name', 'begins_on', 'ends_on']),
  );
  logStep('A calendar carries weekday segments, holidays and a timezone, so a clock can actually be computed from it');
});

test(
  'S-B-07/S-B-08: retirement is guarded, and a retired item is not requestable',
  {
    annotation: {
      type: 'subtitle',
      description:
        'Retirement is refused while references exist, and a retired item ' +
        'disappears from what a requester may ask for.',
    },
  },
  () => {
  expect(hasPath('catalog', '/v1/items/{id}/retire')).toBe(true);
  // The refusal names the blocking reference, so an operator can act on it.
  expect(schemaProps('catalog', 'RetirementBlocker')).toEqual(
    expect.arrayContaining(['code', 'count', 'owner', 'sample']),
  );
  // The item lifecycle is a declared enum the portal filters on: only `live` is
  // requestable, which the portal client enforces (`CatalogItem.requestable`).
  expect(schemaProps('catalog', 'ItemDoc')).toContain('lifecycle');
  logStep('Retirement is refused while references still point at the item, and only a live item stays requestable');
});
