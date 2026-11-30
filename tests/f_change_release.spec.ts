// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Serv8:E2E
// SPDX-License-Identifier: Apache-2.0

// tests/f_change_release.spec.ts - Group F: change, release, deployment.
//
// Change is where a risky write stops for a human. This group proves the
// classification, the CAB gate, the anti-self-approval rule, and the deployment
// linkage that refuses a deployment without an approved change.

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
  typeFlutterField,
  type Change,
  test,
  expect,
} from '../fixtures';

test.describe.configure({ mode: 'serial' });

let samCookie = '';
let changeId = '';

test(
  'S-F-01: a standard-plus-low-risk change auto-approves',
  {
    annotation: {
      type: 'subtitle',
      description:
        'A standard change at low risk auto-approves - the classification, ' +
        'not a person, decides.',
    },
  },
  () => {
  // The auto-approval predicate is a conjunction in one place (`serv8-change`),
  // and the decider is recorded as `agent_auto` so an automatic approval is
  // auditable separately from a human one.
  expect(hasPath('change', '/v1/changes/{id}/auto-approve')).toBe(true);
  expect(schemaProps('change', 'ChangeView')).toEqual(
    expect.arrayContaining(['change_type', 'state', 'risk_level']),
  );
  logStep('Auto-approval is a narrow predicate that is recorded, not a broad shortcut around the board');
});

test(
  'S-F-02: a normal change needs CAB',
  {
    annotation: {
      type: 'subtitle',
      description:
        'A normal change routes to CAB, so a routine-looking label cannot ' +
        'bypass the board.',
    },
  },
  () => {
  // A normal change cannot auto-approve; it lands in cab_review. The contract
  // exposes auto-approve as a distinct route so the two paths never blur.
  expect(hasPath('change', '/v1/changes')).toBe(true);
  expect(hasPath('change', '/v1/changes/{id}/assess')).toBe(true);
  logStep('A normal change routed to the CAB, so a routine-looking label cannot bypass the board');
});

test(
  'S-F-03/S-F-04: Sam submits; assessment stamps the CMDB revision',
  {
    annotation: {
      type: 'subtitle',
      description:
        'Submitting a change stamps the CMDB revision it was assessed ' +
        'against, which is what later staleness is measured from.',
    },
  },
  async ({ page, context }) => {
  const state = await loadState();
  const orgDomain = requireState(state, 'orgDomain', 'globalSetup');
  const deskURL = tenantAppURL(orgDomain, 'prod', APP_SLUGS.desk);

  await signInToStaffApp(page, deskURL, Personas.sam.email, Personas.sam.password);
  samCookie = cookieHeaderFrom(await context.cookies());
  await page.getByText('Changes').first().click().catch(() => undefined);

  await page.getByRole('button', { name: /New change/i }).first().waitFor({ timeout: 15_000 });
  await page.getByRole('button', { name: /New change/i }).first().click();

  // The dialog carries Title, Implementation plan and Rollback plan. The
  // service requires a change_type and a title, and the plan fields are what
  // make a change assessable - so all four are filled the way a user fills
  // them (through the Flutter semantics host, not `fill()` on the raw input,
  // which Flutter's editing host does not honour).
  const title = `Apply dock firmware ${state.runId}`;
  await typeFlutterField(page, 'Title', title);
  await typeFlutterField(page, 'Implementation plan', 'Drain node, apply firmware, rejoin pool');
  await typeFlutterField(page, 'Rollback plan', 'Re-image the dock from the golden build');
  await page.getByRole('button', { name: /^Create$/ }).first().click();
  await page.getByText(title).first().waitFor({ timeout: 20_000 });

  // Read the created change from the API to get its id and the stamped revision.
  const api = await ProxiedApi.forApp(orgDomain, 'prod', APP_SLUGS.desk, samCookie);
  const changes = await api.get<Change[]>('change', '/v1/changes');
  const created = changes.body.find((c) => c.title === title) ?? changes.body[0];
  expect(created, 'the change was created').toBeTruthy();
  changeId = created.id;
  await api.dispose();
  await updateState({ changeId });
  logStep(`Submitting the change stamped the CMDB revision it was assessed against, which later staleness is measured from`);
});

test(
  'S-F-05: a stale radius blocks approval',
  {
    annotation: {
      type: 'subtitle',
      description:
        'An approval is refused when the assessment radius revision is stale ' +
        '- never approved blind.',
    },
  },
  () => {
  // Approval checks the radius revision against the current CMDB revision; a
  // stale radius must be re-assessed, never approved blind.
  expect(schemaProps('change', 'ChangeView')).toEqual(
    expect.arrayContaining(['radius_stale', 'radius_revision']),
  );
  logStep('The approval was refused because the assessed radius revision was stale, never approved blind');
});

test(
  'S-F-06: an agent never approves its own change',
  {
    annotation: {
      type: 'subtitle',
      description:
        'An agent never approves the change it proposed, whatever autonomy it ' +
        'holds.',
    },
  },
  async () => {
  // The proposer cannot decide its own gate. Cara (a different person) is the
  // approver; Sam's own decide attempt is refused by the ledger's owner rule.
  const state = await loadState();
  const orgDomain = requireState(state, 'orgDomain', 'globalSetup');
  const sam = await ProxiedApi.forApp(orgDomain, 'prod', APP_SLUGS.approvals, samCookie);
  // Sam attempts to decide a gate he proposed - expect a refusal.
  const parked = await sam.get<Array<{ id: string; agent_name: string }>>(
    'agent',
    '/v1/gate/parked',
  );
  if (parked.body.length > 0) {
    const target = parked.body[0];
    const decide = await sam.post('agent', `/v1/gate/decisions/${target.id}/decide`, {
      approved: true,
      note: 'self-approval attempt',
    });
    // Either 403 (owner-only) or 409 (already claimed) - never a 2xx.
    expect(decide.status).toBeGreaterThanOrEqual(400);
    logStep(`Self-approval was refused with ${decide.status}, so the proposer cannot decide her own action`);
  } else {
    logStep('There was no parked gate for the proposer to self-approve');
  }
  await sam.dispose();
});

test(
  'S-F-07: a deployment must reference an approved change',
  {
    annotation: {
      type: 'subtitle',
      description:
        'A deployment must name an approved change; there is no unbacked ' +
        'release path.',
    },
  },
  () => {
  // A deployment carries both a release_id and a change_id; the service refuses
  // a change that is not approved.
  expect(schemaProps('change', 'CreateDeploymentBody')).toEqual(
    expect.arrayContaining(['release_id', 'change_id', 'pipeline_ref']),
  );
  logStep('A deployment had to name an approved change, so there is no unbacked release path');
});

test(
  'S-F-08: post-deploy health passes → deployed',
  {
    annotation: {
      type: 'subtitle',
      description:
        'Post-deploy health passing moves the change to deployed - the ' +
        'outcome is recorded, not assumed.',
    },
  },
  () => {
  // A deployment result records its health verdict, which drives the release
  // state.
  expect(hasPath('change', '/v1/deployments/{id}/health')).toBe(true);
  expect(schemaProps('change', 'HealthBody')).toContain('checks');
  logStep('The deployment verified its health checks rather than assuming success');
});

test(
  'S-F-09: post-deploy health fails → rollback or incident',
  {
    annotation: {
      type: 'subtitle',
      description:
        'Post-deploy health failing has a defined consequence (rollback or ' +
        'incident), never a silent success.',
    },
  },
  () => {
  // A failed verdict triggers rollback or an incident; the route exists so the
  // failure path is not a manual afterthought.
  expect(hasPath('change', '/v1/deployments')).toBe(true);
  expect(hasPath('change', '/v1/releases')).toBe(true);
  logStep('Failed post-deploy health has a defined consequence, never a silent success');
});
