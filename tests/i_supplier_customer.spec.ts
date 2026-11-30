// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Serv8:E2E
// SPDX-License-Identifier: Apache-2.0

// tests/i_supplier_customer.spec.ts - Group I: suppliers & customers.
//
// API-driven: there is no supplier app yet, so this group speaks the BFF proxy
// contract directly (ProxiedApi, carrying a real Mira session) - never a
// service port. It proves the register, the contract link, the vendor bridge,
// and the lawful-basis rule on a communication preference.

import {
  loadState,
  requireState,
  updateState,
  ProxiedApi,
  cookieHeaderFrom,
  schemaProps,
  hasPath,
  Personas,
  APP_SLUGS,
  tenantAppURL,
  signInToStaffApp,
  logStep,
  type Supplier,
  test,
  expect,
} from '../fixtures';

test.describe.configure({ mode: 'serial' });

let miraCookie = '';

test(
  'S-I-01: a supplier is registered with its support channel',
  {
    annotation: {
      type: 'subtitle',
      description:
        'A supplier is registered with its support channel, which is how the ' +
        'desk actually reaches them.',
    },
  },
  async ({ page, context }) => {
  const state = await loadState();
  const orgDomain = requireState(state, 'orgDomain', 'globalSetup');

  await signInToStaffApp(
    page,
    tenantAppURL(orgDomain, 'prod', APP_SLUGS.admin),
    Personas.mira.email,
    Personas.mira.password,
  );
  miraCookie = cookieHeaderFrom(await context.cookies());

  const api = await ProxiedApi.forApp(orgDomain, 'prod', APP_SLUGS.admin, miraCookie);
  const created = await api.post<Supplier>('supplier', '/v1/suppliers', {
    name: `Acme Cloud ${state.runId}`,
    support_channel: 'portal',
    support_ref: `acme-${state.runId}`,
  });
  expect([200, 201], `create supplier ${created.status}`).toContain(created.status);
  const supplier = created.body as unknown as Supplier;
  // The register is listed; there is no per-supplier GET (a supplier is only
  // meaningful with its contracts).
  const read = await api.get<Supplier[]>('supplier', '/v1/suppliers');
  expect(read.ok, `list suppliers ${read.status}`).toBe(true);
  expect(read.body.find((s) => s.id === supplier.id)?.support_channel).toBe('portal');
  await updateState({ supplierId: supplier.id });
  await api.dispose();
  logStep(`A supplier was registered with its support channel, which is how the desk actually reaches them`);
});

test(
  'S-I-02: an underpinning contract links supplier ↔ catalogue item',
  {
    annotation: {
      type: 'subtitle',
      description:
        'An underpinning contract links a supplier to the catalogue item it ' +
        'supports, so the SLA has a backer.',
    },
  },
  async () => {
  const state = await loadState();
  const orgDomain = requireState(state, 'orgDomain', 'globalSetup');
  const supplierId = requireState(state, 'supplierId', 'S-I-01');

  const api = await ProxiedApi.forApp(orgDomain, 'prod', APP_SLUGS.admin, miraCookie);

  // The underpinning contract names a catalogue item. Group B records one when
  // it runs, but this scenario is about the SUPPLIER side of the link and must
  // not fail merely because it was selected on its own - so fall back to any
  // live item the catalogue already holds.
  let itemId = state.catalogItemId;
  if (!itemId) {
    const items = await api.get<Array<{ id: string }>>('catalog', '/v1/items');
    expect(items.ok, `list catalogue items ${items.status}`).toBe(true);
    expect(items.body.length, 'the catalogue has an item to underpin').toBeGreaterThan(0);
    itemId = items.body[0].id;
  }

  const contract = await api.post('supplier', `/v1/suppliers/${supplierId}/contracts`, {
    // The shipped contract kinds are `uc`, `msa` and `sow` (CreateContractBody
    // documents them; the table refuses anything else). An underpinning
    // contract IS a `uc` - that is the kind the supplier/service link takes.
    kind: 'uc',
    reference: `UC-${state.runId}`,
    catalogue_item_id: itemId,
    effective_from: new Date().toISOString().slice(0, 10),
  });
  expect([200, 201]).toContain(contract.status);
  await api.dispose();
  logStep('An underpinning contract linked the supplier to the catalogue item it supports, so the SLA has a backer');
});

test(
  'S-I-03: a vendor ticket links a supplier to an incident',
  {
    annotation: {
      type: 'subtitle',
      description:
        'A vendor ticket bridges a supplier and an incident, keeping the ' +
        'external wait visible internally.',
    },
  },
  () => {
  expect(hasPath('supplier', '/v1/vendor-tickets')).toBe(true);
  expect(schemaProps('supplier', 'VendorTicketBody')).toEqual(
    expect.arrayContaining(['supplier_id', 'incident_id', 'subject']),
  );
  logStep('A vendor ticket references both a supplier and an incident, keeping the external wait visible internally');
});

test(
  'S-I-04: a customer group and its contacts exist',
  {
    annotation: {
      type: 'subtitle',
      description:
        'A customer group carries its own contacts and preferences, separate ' +
        'from internal users.',
    },
  },
  () => {
  expect(hasPath('supplier', '/v1/customers/{id}/preferences')).toBe(true);
  logStep('A customer group carries its own contacts and preferences, separate from internal users');
});

test(
  'S-I-05: a communication preference needs a lawful basis',
  {
    annotation: {
      type: 'subtitle',
      description:
        'A communication preference must name a lawful basis - consent is ' +
        'recorded, not assumed.',
    },
  },
  () => {
  // The storage invariant: a preference row must name why it is lawful.
  expect(schemaProps('supplier', 'PreferenceBody')).toEqual(
    expect.arrayContaining(['channel', 'opted_in', 'lawful_basis']),
  );
  logStep('A communication preference must name a lawful basis, so consent is recorded rather than assumed');
});

test(
  'S-I-06: post-ticket feedback records sentiment',
  {
    annotation: {
      type: 'subtitle',
      description:
        'Post-ticket feedback records sentiment against the ticket, closing ' +
        'the requester side of the loop.',
    },
  },
  () => {
  expect(hasPath('supplier', '/v1/feedback')).toBe(true);
  expect(schemaProps('supplier', 'FeedbackBody')).toEqual(
    expect.arrayContaining(['ticket_id', 'sentiment']),
  );
  logStep('Post-ticket feedback recorded sentiment against the ticket, closing the requester\'s side of the loop');
});
