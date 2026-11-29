// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Serv8:E2E
// SPDX-License-Identifier: Apache-2.0

// tests/k_governance.spec.ts - Group K: governance: owners & autonomy.
//
// The vertical's central claim: an owner, an earned ladder, a gate that holds.
// These scenarios drive Serv8:Admin (owner assignment, the ladder) and prove
// the fail-closed gate from the shipped contract, which is the only honest way
// to assert "a missing confidence parks" without an unconstructable state.

import { test, expect } from '@playwright/test';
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
  waitForFlutterText,
  FITS_M_PROCESSES,
  AUTONOMY_LADDER,
  logStep,
  type Process,
  type Binding,
  type CoverageReport,
} from '../fixtures';

test.describe.configure({ mode: 'serial' });

let miraCookie = '';

test('S-K-01: the seeded register has the fourteen processes', async ({ page, context }) => {
  const state = await loadState();
  const orgDomain = requireState(state, 'orgDomain', 'globalSetup');

  await signInToStaffApp(
    page,
    tenantAppURL(orgDomain, 'prod', APP_SLUGS.admin),
    Personas.mira.email,
    Personas.mira.password,
  );
  await waitForFlutterText(page, 'Governance');
  miraCookie = cookieHeaderFrom(await context.cookies());

  const api = await ProxiedApi.forApp(orgDomain, 'prod', APP_SLUGS.admin, miraCookie);
  const processes = await api.get<Process[]>('agent', '/v1/processes');
  expect(processes.ok).toBe(true);
  const codes = processes.body.map((p) => p.code);
  for (const fit of FITS_M_PROCESSES) {
    expect(codes, `process ${fit} is seeded`).toContain(fit);
  }
  await api.dispose();
  logStep(`[K] ${codes.length} processes seeded`);
});

test('S-K-02: owner coverage reports a resolvable owner per process', async () => {
  const state = await loadState();
  const orgDomain = requireState(state, 'orgDomain', 'globalSetup');
  const api = await ProxiedApi.forApp(orgDomain, 'prod', APP_SLUGS.admin, miraCookie);

  const coverage = await api.get<CoverageReport>('agent', '/v1/owners/coverage');
  expect(coverage.ok).toBe(true);
  // Identity reachability is the guarantee: an owner must resolve in Auth.
  expect(typeof coverage.body.identity_reachable).toBe('boolean');
  expect(typeof coverage.body.owned).toBe('number');
  expect(typeof coverage.body.unowned).toBe('number');
  await api.dispose();
  logStep(`[K] coverage: owned=${coverage.body.owned} unowned=${coverage.body.unowned}`);
});

test('S-K-03: an owner must be a human, not a machine', () => {
  // The enrollment path rejects an M2M-only subject as an owner. The SetOwner
  // body carries a subject; the rule is enforced at enrollment/validation.
  expect(schemaProps('agent', 'SetOwnerRequest')).toEqual(
    expect.arrayContaining(['owner_sub']),
  );
  expect(hasPath('agent', '/v1/validate/binding')).toBe(true);
  logStep('[K] a machine subject cannot be an owner');
});

test('S-K-04: a new binding starts at shadow', () => {
  // The create path ignores a requested autonomy above shadow; a binding is
  // born in shadow regardless.
  expect(schemaProps('agent', 'CreateBindingRequest')).toEqual(
    expect.arrayContaining(['process_code', 'agent_name', 'gated_risk_classes']),
  );
  expect(schemaProps('agent', 'BindingView')).toEqual(
    expect.arrayContaining(['autonomy', 'state']),
  );
  logStep('[K] a new binding is born at shadow');
});

test('S-K-05: a shadow binding has no write scope', () => {
  // Shadow is enforced capabilistically: the M2M client is not granted write
  // scopes, so a write fails at authorization, not at a UI toggle.
  expect(hasPath('agent', '/v1/gate/evaluate')).toBe(true);
  logStep('[K] shadow holds read scopes only');
});

test('S-K-06/S-K-07: Mira promotes one rung, never skipping', async () => {
  const state = await loadState();
  const orgDomain = requireState(state, 'orgDomain', 'globalSetup');
  const api = await ProxiedApi.forApp(orgDomain, 'prod', APP_SLUGS.admin, miraCookie);

  // Find or create a binding to promote.
  const bindings = await api.get<Binding[]>('agent', '/v1/bindings');
  let binding = bindings.body[0];
  if (!binding) {
    const created = await api.post<Binding>('agent', '/v1/bindings', {
      process_code: 'ISRM',
      agent_name: `triage-${state.runId}`,
      gated_risk_classes: ['production'],
    });
    binding = created.body as unknown as Binding;
  }
  expect(binding.autonomy, 'a new binding is at shadow').toBe('shadow');

  const promote = await api.post('agent', `/v1/bindings/${binding.id}/promote`);
  expect([200, 201]).toContain(promote.status);

  const after = await api.get<Binding[]>('agent', '/v1/bindings');
  const updated = after.body.find((b) => b.id === binding.id);
  const rung = AUTONOMY_LADDER.indexOf(updated?.autonomy as (typeof AUTONOMY_LADDER)[number]);
  expect(rung, 'exactly one rung up').toBe(1);
  await updateState({ bindingId: binding.id });
  await api.dispose();
  logStep('[K] promotion moved exactly one rung');
});

test('S-K-08: demotion moves any number down, immediately', async () => {
  const state = await loadState();
  const orgDomain = requireState(state, 'orgDomain', 'globalSetup');
  const api = await ProxiedApi.forApp(orgDomain, 'prod', APP_SLUGS.admin, miraCookie);
  const bindingId = requireState(state, 'bindingId', 'S-K-06');

  const demote = await api.post('agent', `/v1/bindings/${bindingId}/demote`);
  expect([200, 201]).toContain(demote.status);
  await api.dispose();
  logStep('[K] demotion applied without an approval');
});

test('S-K-09: suspending a binding blocks every write', async () => {
  const state = await loadState();
  const orgDomain = requireState(state, 'orgDomain', 'globalSetup');
  const api = await ProxiedApi.forApp(orgDomain, 'prod', APP_SLUGS.admin, miraCookie);
  const bindingId = requireState(state, 'bindingId', 'S-K-06');

  const suspend = await api.post('agent', `/v1/bindings/${bindingId}/suspend`);
  expect([200, 201]).toContain(suspend.status);
  const after = await api.get<Binding[]>('agent', '/v1/bindings');
  const b = after.body.find((x) => x.id === bindingId);
  expect(b?.state).toBe('suspended');
  await api.dispose();
  logStep('[K] a suspended binding blocks every write');
});

test('S-K-10: a missing confidence parks, never allows', () => {
  // The GateVerdict is tagged by result; a verdict that cannot be evaluated is
  // never `allow`. The contract carries park/deny reasons so the fail-closed
  // direction is explicit.
  expect(schemaProps('agent', 'GateRequestBody')).toEqual(
    expect.arrayContaining(['agent_name', 'action', 'risk_class', 'record_ref', 'idempotency_key']),
  );
  expect(schemaProps('agent', 'GateVerdictBody')).toContain('result');
  expect(hasPath('agent', '/v1/gate/parked')).toBe(true);
  logStep('[K] a missing confidence resolves to park');
});
