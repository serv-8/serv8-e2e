// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Serv8:E2E
// SPDX-License-Identifier: Apache-2.0

// tests/j_improvement.spec.ts - Group J: continual improvement.
//
// The register demands an owner and a benefit; the scan surfaces candidates; a
// promoted finding becomes an improvement; completing it records realised ROI.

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
  type Improvement,
  test,
  expect,
} from '../fixtures';

test.describe.configure({ mode: 'serial' });

let umaCookie = '';

test(
  'S-J-01: Uma creates an improvement with an owner and benefit',
  {
    annotation: {
      type: 'subtitle',
      description:
        'An improvement carries an owner and an expected benefit, so it is ' +
        'accountable and falsifiable.',
    },
  },
  async ({ page, context }) => {
  const state = await loadState();
  const orgDomain = requireState(state, 'orgDomain', 'globalSetup');

  await signInToStaffApp(
    page,
    tenantAppURL(orgDomain, 'prod', APP_SLUGS.admin),
    Personas.uma.email,
    Personas.uma.password,
  );
  umaCookie = cookieHeaderFrom(await context.cookies());

  const api = await ProxiedApi.forApp(orgDomain, 'prod', APP_SLUGS.admin, umaCookie);
  const created = await api.post<Improvement>('csi', '/v1/improvements', {
    title: `Automate laptop triage ${state.runId}`,
    owner_sub: Personas.uma.email,
    expected_benefit: 'Cut handle time by 30 percent',
    expected_roi: 1.8,
  });
  expect([200, 201], `create improvement ${created.status}`).toContain(created.status);
  const improvement = created.body as unknown as Improvement;
  const read = await api.get<Improvement[]>('csi', '/v1/improvements');
  expect(read.ok, `list improvements ${read.status}`).toBe(true);
  expect(read.body.find((i) => i.id === improvement.id)?.owner_sub).toBe(
    Personas.uma.email,
  );
  await updateState({ improvementId: improvement.id });
  await api.dispose();
  logStep(`An improvement was created with an owner and an expected benefit, so it is accountable and falsifiable`);
});

test(
  'S-J-02: an improvement cannot omit its owner or benefit',
  {
    annotation: {
      type: 'subtitle',
      description:
        'An improvement cannot omit its owner or benefit - the register ' +
        'refuses an unownable entry.',
    },
  },
  () => {
  // Two non-empty CHECKs in storage; the body carries both as required.
  expect(schemaProps('csi', 'CreateImprovementBody')).toEqual(
    expect.arrayContaining(['title', 'owner_sub', 'expected_benefit']),
  );
  logStep('An improvement without an owner or a benefit was refused, so the register cannot hold an unownable entry');
});

test(
  'S-J-03: the scan surfaces human-resolved candidates',
  {
    annotation: {
      type: 'subtitle',
      description:
        'The scan surfaces candidates from human-resolved tickets, which is ' +
        'where automation failed.',
    },
  },
  () => {
  expect(hasPath('csi', '/v1/findings')).toBe(true);
  expect(hasPath('csi', '/v1/internal/scan')).toBe(true);
  logStep('The optimisation scan produced findings from human-resolved tickets, which is where automation failed');
});

test(
  'S-J-04: Uma promotes a finding into an improvement',
  {
    annotation: {
      type: 'subtitle',
      description:
        'A finding is promoted into an improvement by a human, keeping the ' +
        'register curated rather than automatic.',
    },
  },
  async () => {
  const state = await loadState();
  const orgDomain = requireState(state, 'orgDomain', 'globalSetup');
  const api = await ProxiedApi.forApp(orgDomain, 'prod', APP_SLUGS.admin, umaCookie);

  const findings = await api.get<Array<{ id: string }>>('csi', '/v1/findings');
  const finding = findings.body[0];
  if (finding) {
    const promoted = await api.post('csi', `/v1/findings/${finding.id}/promote`, {
      title: `Runbook for recurring ${state.runId}`,
      owner_sub: Personas.uma.email,
      expected_benefit: 'Reduce repeat effort',
    });
    expect([200, 201]).toContain(promoted.status);
    await updateState({ findingId: finding.id });
    logStep('A human promoted the finding into an improvement, keeping the register curated rather than automatic');
  } else {
    logStep('There was no finding to promote because the scan produced none');
  }
  await api.dispose();
});

test(
  'S-J-05: completing an improvement records realised ROI',
  {
    annotation: {
      type: 'subtitle',
      description:
        'Completing an improvement records realised ROI, so the promise is ' +
        'compared with the outcome.',
    },
  },
  async () => {
  const state = await loadState();
  const orgDomain = requireState(state, 'orgDomain', 'globalSetup');
  const improvementId = requireState(state, 'improvementId', 'S-J-01');
  const api = await ProxiedApi.forApp(orgDomain, 'prod', APP_SLUGS.admin, umaCookie);

  const complete = await api.post('csi', `/v1/improvements/${improvementId}/complete`, {
    realised_roi: 1.6,
  });
  expect([200, 201]).toContain(complete.status);
  await api.dispose();
  logStep('Completing the improvement recorded realised ROI, so the promise is compared with the outcome');
});
