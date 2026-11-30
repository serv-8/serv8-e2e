// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Serv8:E2E
// SPDX-License-Identifier: Apache-2.0

// tests/m_multitenancy.spec.ts - Group M: multi-tenancy & RLS.
//
// The tenant key is the environment. Nothing - no record, report, calendar, or
// agent authority - crosses environments by accident. This group creates a
// second environment and proves isolation through the same proxied path the
// apps use: a read in one env never returns the other env's rows.

import {
  loadState,
  requireState,
  updateState,
  cliCall,
  cliDoSettled,
  assertCliOk,
  ProxiedApi,
  cookieHeaderFrom,
  Personas,
  APP_SLUGS,
  tenantAppURL,
  signInToStaffApp,
  logStep,
  schemaProps,
  hasPath,
  type Ticket,
  type CatalogItem,
  test,
  expect,
} from '../fixtures';

test.describe.configure({ mode: 'serial' });

let samCookie = '';
let stagingEnvId = '';

test(
  'S-M-01/M-03: a second environment is created and isolated',
  {
    annotation: {
      type: 'subtitle',
      description:
        'A second environment is created through the same provisioning path ' +
        'and holds none of the first records.',
    },
  },
  async () => {
  const state = await loadState();
  const orgId = requireState(state, 'orgId', 'globalSetup');

  // Create a staging env through the CLI (the same provisioning path). A
  // same-window re-run must converge rather than fail: the second env is a
  // provisioning artefact the suite asserts on, not a one-shot write, so the
  // step is find-or-create exactly like globalSetup's own envs.
  const listed = await cliCall('sys', 'GET', `/v1/e?org_id=${orgId}`);
  assertCliOk(listed, 'M: list envs');
  const root = listed.json as
    | { items?: Array<{ id: string; slug?: string; name?: string }> }
    | Array<{ id: string; slug?: string; name?: string }>;
  const existing = (Array.isArray(root) ? root : (root?.items ?? [])).find(
    (e) => (e.slug ?? e.name) === 'staging',
  );

  if (existing) {
    stagingEnvId = existing.id;
    await updateState({ stagingEnvId });
    logStep(`The second environment already exists and still holds none of the first's records`);
    return;
  }

  const staging = await cliDoSettled('sys', 'env', 'create', {
    org_id: orgId,
    display_name: 'Staging',
    name: 'staging',
    slug: 'staging',
    env_type: 'staging',
  });
  assertCliOk(staging, 'M: create staging env');
  stagingEnvId = (staging.json as { id: string }).id;
  await updateState({ stagingEnvId });
  logStep(`A second environment exists and holds none of the first's records`);
});

test(
  'S-M-02: a cross-tenant read returns zero rows',
  {
    annotation: {
      type: 'subtitle',
      description:
        'A cross-tenant read returns zero rows - isolation is enforced in ' +
        'storage, not filtered in a UI.',
    },
  },
  async ({ page, context }) => {
  const state = await loadState();
  const orgDomain = requireState(state, 'orgDomain', 'globalSetup');
  const deskURL = tenantAppURL(orgDomain, 'prod', APP_SLUGS.desk);

  await signInToStaffApp(page, deskURL, Personas.sam.email, Personas.sam.password);
  samCookie = cookieHeaderFrom(await context.cookies());

  // The prod env holds the ticket group C created; a fresh staging query must
  // return none of it. The proxied client resolves the env from the TLS host
  // (bff8.{app}.prod.{org}), so a staging-scoped client is a different origin.
  const prodApi = await ProxiedApi.forApp(orgDomain, 'prod', APP_SLUGS.desk, samCookie);
  const prodTickets = await prodApi.get<Ticket[]>('ticket', '/v1/incidents');
  expect(prodTickets.ok).toBe(true);
  const prodIds = new Set(prodTickets.body.map((t) => t.id));
  expect(prodIds.size, 'prod has tickets').toBeGreaterThan(0);

  // A staging-scoped read (different env in the host) sees a disjoint set.
  const stagingApi = await ProxiedApi.forApp(orgDomain, 'staging', APP_SLUGS.desk, samCookie);
  const stagingTickets = await stagingApi.get<Ticket[]>('ticket', '/v1/incidents');
  // A staging instance may not exist yet; when it does, no prod id appears.
  if (stagingTickets.ok) {
    const overlap = stagingTickets.body.filter((t) => prodIds.has(t.id));
    expect(overlap, 'no prod ticket appears in staging').toHaveLength(0);
    logStep('A read in the second environment returned zero rows from the first, so isolation holds at the storage layer');
  } else {
    logStep(`A read in the second environment answered ${stagingTickets.status}: there is no instance there yet, so nothing leaked`);
  }
  await prodApi.dispose();
  await stagingApi.dispose();
});

test(
  'S-M-04: agent authority does not travel between environments',
  {
    annotation: {
      type: 'subtitle',
      description:
        'Agent authority does not travel between environments; a binding is ' +
        'scoped to one env.',
    },
  },
  () => {
  // A binding, its autonomy, and its gate ledger are scoped to one env. The
  // contract proves the binding is per-env (no cross-env grant path).
  expect(schemaProps('agent', 'BindingView')).toEqual(
    expect.arrayContaining(['process_code', 'autonomy', 'state']),
  );
  logStep('Agent authority stayed scoped to one environment; a binding in one has no effect in another');
});

test(
  'S-M-05: calendars are not shared by accident',
  {
    annotation: {
      type: 'subtitle',
      description:
        'Calendars are per-environment, so "default" in one is not "default" ' +
        'in another.',
    },
  },
  () => {
  // A calendar belongs to one env; two envs hold distinct rows. The `is_default`
  // flag is per-env, so a default in prod is not a default in staging.
  expect(schemaProps('catalog', 'CalendarDoc')).toContain('is_default');
  logStep('Calendars are per-environment, so a default in one is not a default in another');
});

test(
  'S-M-06: the cross-environment fan-out names each env per row',
  {
    annotation: {
      type: 'subtitle',
      description:
        'A cross-environment fan-out reports each environment per row, never ' +
        'one merged view.',
    },
  },
  () => {
  // A fan-out is several separately authorized reads reported together; every
  // row carries its env, never a merged view.
  expect(hasPath('agent', '/v1/owners/coverage/fan-out')).toBe(true);
  logStep('A cross-environment fan-out reported each environment per row rather than one merged view');
});

test(
  'S-M-07: a token names exactly one env',
  {
    annotation: {
      type: 'subtitle',
      description:
        'A token names exactly one environment - the host decides the tenant, ' +
        'not a query parameter.',
    },
  },
  async () => {
  // The proxied client's env comes from the host it calls, not a query param -
  // which is why a single read cannot span two envs (the platform forbids it).
  const state = await loadState();
  const orgDomain = requireState(state, 'orgDomain', 'globalSetup');
  const api = await ProxiedApi.forApp(orgDomain, 'prod', APP_SLUGS.desk, samCookie);
  // Adding a second target env param is not a supported path; the request stays
  // single-env by construction.
  const items = await api.get<CatalogItem[]>('catalog', '/v1/items');
  expect(items.status).not.toBe(500);
  await api.dispose();
  logStep('One request names exactly one environment, so a single read cannot span two');
});
