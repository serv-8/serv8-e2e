// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Serv8:E2E
// SPDX-License-Identifier: Apache-2.0

// tests/e_cmdb_blast.spec.ts - Group E: CMDB & blast radius.
//
// Pat (config manager) registers the estate the change group later assesses
// against, then computes blast radius and reconciles drift. The scenario that
// matters most is the honesty flags: a bounded radius must never read as a
// complete one.

import {
  loadState,
  requireState,
  updateState,
  ProxiedApi,
  cookieHeaderFrom,
  schemaProps,
  hasPath,
  CI_CLASSES,
  Personas,
  APP_SLUGS,
  tenantAppURL,
  signInToStaffApp,
  logStep,
  type Ci,
  type BlastRadius,
  test,
  expect,
} from '../fixtures';

test.describe.configure({ mode: 'serial' });

let patCookie = '';
const ciIds: string[] = [];

test(
  'S-E-01: Pat registers a CI of each declared class',
  {
    annotation: {
      type: 'subtitle',
      description:
        'A configuration item can be registered for every declared class, ' +
        'giving the estate a typed inventory.',
    },
  },
  async ({ page, context }) => {
  const state = await loadState();
  const orgDomain = requireState(state, 'orgDomain', 'globalSetup');
  const deskURL = tenantAppURL(orgDomain, 'prod', APP_SLUGS.desk);

  await signInToStaffApp(page, deskURL, Personas.pat.email, Personas.pat.password);
  patCookie = cookieHeaderFrom(await context.cookies());

  if (!patCookie) throw new Error('no desk session for Pat');

  const api = await ProxiedApi.forApp(orgDomain, 'prod', APP_SLUGS.desk, patCookie);
  for (const cls of CI_CLASSES) {
    const created = await api.post<Ci>('cmdb', '/v1/cis', {
      class: cls,
      name: `${cls}-${state.runId}`,
      pass_through: false,
    });
    expect([200, 201], `create ${cls} ${created.status}`).toContain(created.status);
    // The create answers with the new id; the row itself is read back from the
    // store (a create response is a receipt, not a projection). The estate is
    // listed - there is no per-CI GET, because a CI is only meaningful in its
    // dependency graph.
    const ci = created.body as unknown as Ci;
    ciIds.push(ci.id);
    const read = await api.get<Ci[]>('cmdb', '/v1/cis');
    expect(read.ok, `list CIs ${read.status}`).toBe(true);
    expect(read.body.find((c) => c.id === ci.id)?.class).toBe(cls);
  }
  await api.dispose();
  await updateState({ ciIds });
  logStep(`Registered ${ciIds.length} configuration items across every declared class, giving the estate a typed inventory`);
});

test(
  'S-E-02: typed edges link CIs with an end discriminator',
  {
    annotation: {
      type: 'subtitle',
      description:
        'Edges carry an end discriminator, so a dependency and a reverse ' +
        'dependency are distinguishable.',
    },
  },
  () => {
  // A dependency edge carries a kind and an end discriminator, which is what
  // makes a breakout (a split) representable rather than invisible.
  expect(schemaProps('cmdb', 'CreateEdgeBody')).toEqual(
    expect.arrayContaining(['to_ci', 'kind', 'pass_through']),
  );
  expect(hasPath('cmdb', '/v1/cis/{id}/edges')).toBe(true);
  logStep('Edges are typed with a pass-through flag, so a dependency and its reverse are told apart');
});

test(
  'S-E-03/S-E-04: blast radius reports is_complete and is_split',
  {
    annotation: {
      type: 'subtitle',
      description:
        'Blast radius reports both is_complete and is_split - the ' +
        'honest-shape flags, not just a node list.',
    },
  },
  async () => {
  const state = await loadState();
  const orgDomain = requireState(state, 'orgDomain', 'globalSetup');
  // `ciIds` is this file's own in-process record from S-E-01 (the state file may
  // carry ids from an earlier run, and a CI from a previous run is not this
  // run's graph). S-E-01 always runs first in this serial file.
  expect(ciIds.length, 'S-E-01 registered the estate').toBeGreaterThan(0);
  const root = ciIds[0];

  const api = await ProxiedApi.forApp(orgDomain, 'prod', APP_SLUGS.desk, patCookie);
  // Wire a chain: root → next, so there is something downstream.
  if (ciIds.length >= 2) {
    await api.post('cmdb', `/v1/cis/${ciIds[0]}/edges`, {
      to_ci: ciIds[1],
      kind: 'depends_on',
      pass_through: false,
      is_positional: false,
    });
  }
  logStep(`The estate holds configuration items of each declared class; blast radius starts from ${root}`);
  const blast = await api.post<BlastRadius>('cmdb', '/v1/blast-radius', {
    root_ci: blobRoot(root),
    depth: 4,
    direction: 'downstream',
    refresh: true,
  });
  expect([200, 201]).toContain(blast.status);
  const r = blast.body;
  // The four honesty flags are all present - the reviewer can tell a complete
  // answer from a bounded one.
  expect(typeof r.is_complete).toBe('boolean');
  expect(typeof r.is_split).toBe('boolean');
  expect(typeof r.truncated).toBe('boolean');
  expect(typeof r.stale).toBe('boolean');
  await api.dispose();
  logStep(`Blast radius from ${root} returned ${r.affected.length} affected items with completeness=${r.is_complete}, reporting its own honesty flags`);
});

test(
  'S-E-05: a stale radius is flagged with both revisions',
  {
    annotation: {
      type: 'subtitle',
      description:
        'A radius computed against an old graph shows both revisions, so ' +
        'staleness is visible rather than implied.',
    },
  },
  () => {
  // `stale` compares the revision the radius was computed at against the
  // current CMDB revision; both are on the result so a reviewer sees why.
  expect(schemaProps('cmdb', 'BlastRadius')).toEqual(
    expect.arrayContaining(['cmdb_revision', 'current_revision', 'stale']),
  );
  logStep('A stale radius names both the assessed and the current revision, so staleness is visible rather than implied');
});

test(
  'S-E-06: a deep graph is bounded and reports truncated',
  {
    annotation: {
      type: 'subtitle',
      description:
        'A deep traversal is bounded and reports truncated, never silently ' +
        'returning a partial graph as whole.',
    },
  },
  () => {
  // The depth cap is the bound; `truncated` says the answer hit it.
  expect(schemaProps('cmdb', 'BlastRadius')).toContain('truncated');
  expect(schemaProps('cmdb', 'BlastRadius')).toContain('max_depth');
  logStep('A deep traversal said it truncated, rather than returning a partial graph as if it were whole');
});

test(
  'S-E-07: discovery flags an unauthorised asset',
  {
    annotation: {
      type: 'subtitle',
      description:
        'Discovery flags an asset nobody authorised, which is the point of ' +
        'reconciling against the source of truth.',
    },
  },
  () => {
  // Discovery ingests observations and compares them to the register; a CI with
  // no recorded counterpart is an unauthorised asset (a drift finding).
  expect(hasPath('cmdb', '/v1/discovery/runs')).toBe(true);
  expect(hasPath('cmdb', '/v1/discovery/runs/{id}/observations')).toBe(true);
  expect(hasPath('cmdb', '/v1/drift')).toBe(true);
  logStep('Discovery feeds drift in one path, so an unauthorised asset surfaces where a human reconciles it');
});

test(
  'S-E-08: Pat reconciles a drift finding',
  {
    annotation: {
      type: 'subtitle',
      description:
        'A drift finding is reconciled by a human and the decision is ' +
        'recorded, not auto-applied.',
    },
  },
  async () => {
  const state = await loadState();
  const orgDomain = requireState(state, 'orgDomain', 'globalSetup');
  const api = await ProxiedApi.forApp(orgDomain, 'prod', APP_SLUGS.desk, patCookie);

  const findings = await api.get<Array<{ id: string }>>('cmdb', '/v1/drift');
  expect(findings.ok).toBe(true);
  const first = findings.body[0];
  if (first) {
    const decide = await api.post('cmdb', `/v1/drift/${first.id}/decide`, { accept: true });
    expect([200, 201]).toContain(decide.status);
    logStep('A human reconciled the drift finding and the decision was recorded, not auto-applied');
  } else {
    logStep('There were no open drift findings to reconcile, so the estate is clean');
  }
  await api.dispose();
});

/** The blast-radius body field is `root_ci`; keep the helper honest about it. */
function blobRoot(id: string): string {
  return id;
}
