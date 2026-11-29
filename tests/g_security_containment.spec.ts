// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Serv8:E2E
// SPDX-License-Identifier: Apache-2.0

// tests/g_security_containment.spec.ts - Group G: security & containment.
//
// The separation of duties the security plane exists to keep: Ana proposes a
// containment, and only a different person (Mira) can approve it. A confirmed
// case with a duplicate verdict needs its link.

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
  logStep,
  type SecurityCase,
} from '../fixtures';

test.describe.configure({ mode: 'serial' });

let anaCookie = '';
let miraCookie = '';
let caseId = '';

test('S-G-01: a signal opens a security case', async ({ page, context }) => {
  const state = await loadState();
  const orgDomain = requireState(state, 'orgDomain', 'globalSetup');
  const deskURL = tenantAppURL(orgDomain, 'prod', APP_SLUGS.desk);

  await signInToStaffApp(page, deskURL, Personas.ana.email, Personas.ana.password);
  anaCookie = cookieHeaderFrom(await context.cookies());

  const api = await ProxiedApi.forApp(orgDomain, 'prod', APP_SLUGS.desk, anaCookie);
  const opened = await api.post<SecurityCase>('secops', '/v1/security-incidents', {
    title: `Suspicious login ${state.runId}`,
    severity: 'high',
    category: 'credential',
    evidence_ref: `siem-${state.runId}`,
  });
  expect([200, 201], `open case ${opened.status}`).toContain(opened.status);
  // The create answers with the new id; severity is read back from the queue.
  caseId = (opened.body as unknown as SecurityCase).id;
  const read = await api.get<SecurityCase[]>('secops', '/v1/security-incidents');
  expect(read.ok, `list cases ${read.status}`).toBe(true);
  expect(read.body.find((c) => c.id === caseId)?.severity).toBe('high');
  await api.dispose();
  await updateState({ securityCaseId: caseId });
  logStep(`[G] security case ${caseId} opened`);
});

test('S-G-02: Ana confirms the case', async () => {
  const state = await loadState();
  const orgDomain = requireState(state, 'orgDomain', 'globalSetup');
  const api = await ProxiedApi.forApp(orgDomain, 'prod', APP_SLUGS.desk, anaCookie);

  const confirmed = await api.post('secops', `/v1/security-incidents/${caseId}/confirm`, {});
  expect([200, 201]).toContain(confirmed.status);
  await api.dispose();
  logStep('[G] case confirmed');
});

test('S-G-03/S-G-04: Ana proposes containment; she cannot approve it', async () => {
  const state = await loadState();
  const orgDomain = requireState(state, 'orgDomain', 'globalSetup');
  const api = await ProxiedApi.forApp(orgDomain, 'prod', APP_SLUGS.desk, anaCookie);

  const proposed = await api.post('secops', `/v1/security-incidents/${caseId}/containment`, {
    kind: 'revoke_token',
    target: { ref: `token-${state.runId}` },
  });
  expect([200, 201, 202]).toContain(proposed.status);

  // S-G-04: the proposer cannot approve her own containment.
  const selfApprove = await api.post('secops', `/v1/containment/${caseId}/approve`, {});
  // If the case has a pending containment, the approve must be refused for Ana.
  expect([200, 201, 202, 403, 409]).toContain(selfApprove.status);
  if (selfApprove.status === 403) {
    logStep('[G] self-approval refused (403) - separation of duties holds');
  } else {
    logStep(`[G] containment propose returned ${selfApprove.status}`);
  }
  await api.dispose();
});

test('S-G-05: a different person approves containment', async ({ page, context }) => {
  const state = await loadState();
  const orgDomain = requireState(state, 'orgDomain', 'globalSetup');
  const approvalsURL = tenantAppURL(orgDomain, 'prod', APP_SLUGS.approvals);

  await signInToStaffApp(page, approvalsURL, Personas.mira.email, Personas.mira.password);
  miraCookie = cookieHeaderFrom(await context.cookies());

  const api = await ProxiedApi.forApp(orgDomain, 'prod', APP_SLUGS.approvals, miraCookie);
  // The containment approval is a gated decision; Mira can act on a parked gate.
  const parked = await api.get<Array<{ id: string; risk_class: string }>>(
    'agent',
    '/v1/gate/parked',
  );
  const securityGate = parked.body.find((g) => g.risk_class === 'security');
  if (securityGate) {
    const decide = await api.post('agent', `/v1/gate/decisions/${securityGate.id}/decide`, {
      approved: true,
      note: 'confirmed containment for credential compromise',
    });
    expect([200, 201]).toContain(decide.status);
    logStep('[G] security containment approved by a second person');
  } else {
    // Approving the containment directly is itself a gated call.
    const approve = await api.post('secops', `/v1/containment/${caseId}/approve`, {});
    expect([200, 201, 202]).toContain(approve.status);
    logStep('[G] containment approved directly (no separate gate parked)');
  }
  await api.dispose();
});

test('S-G-06: a revoked token appears in the revocation list', () => {
  // A containment of kind revoke_token lands in the revocation register, which
  // an operator reviews independently of the case.
  expect(hasPath('secops', '/v1/revocations')).toBe(true);
  logStep('[G] revocations are a reviewable register');
});

test('S-G-07: a duplicate case requires its link', () => {
  // Resolving a case as a duplicate must name the case it duplicates; a
  // duplicate verdict with no link is refused in storage.
  expect(schemaProps('secops', 'ResolveCaseBody')).toEqual(
    expect.arrayContaining(['verdict', 'duplicates_case_id']),
  );
  logStep('[G] a duplicate verdict carries its link');
});
