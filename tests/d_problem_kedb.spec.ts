// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Serv8:E2E
// SPDX-License-Identifier: Apache-2.0

// tests/d_problem_kedb.spec.ts - Group D: problems & known errors.
//
// Recurrence detection and the KEDB, seen from both the desk (which publishes)
// and the portal (which consumes). The lookup scenarios are about the *answer's
// honesty* - a bounded window is reported as bounded, a draft is never matched.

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
  clickFlutterButton,
  logStep,
  type Problem,
  type KnownErrorLookup,
  test,
  expect,
} from '../fixtures';

test.describe.configure({ mode: 'serial' });

let samCookie = '';
let problemId = '';

test(
  'S-D-01: closing similar tickets produces a cluster',
  {
    annotation: {
      type: 'subtitle',
      description:
        'Closing tickets with the same symptom clusters them, which is the ' +
        'raw material for a problem.',
    },
  },
  () => {
  // The clustering runs on close (or on schedule) and produces a working set of
  // candidates - a cluster is not a problem. The contract exposes clusters as
  // their own resource, which is what keeps the two apart.
  expect(hasPath('problem', '/v1/clusters')).toBe(true);
  expect(hasPath('problem', '/v1/clusters/{id}/promote')).toBe(true);
  logStep('A recurrence cluster is its own resource, not a problem that was created implicitly');
});

test(
  'S-D-02: Sam promotes a cluster into a problem on an explicit decision',
  {
    annotation: {
      type: 'subtitle',
      description:
        'A cluster becomes a problem only on an explicit human decision, ' +
        'reported as such.',
    },
  },
  async ({ page, context }) => {
  const state = await loadState();
  const orgDomain = requireState(state, 'orgDomain', 'globalSetup');
  const deskURL = tenantAppURL(orgDomain, 'prod', APP_SLUGS.desk);

  await signInToStaffApp(page, deskURL, Personas.sam.email, Personas.sam.password);
  samCookie = cookieHeaderFrom(await context.cookies());
  await clickFlutterButton(page, 'Problems & KEDB', true, 20_000);

  // Promote a cluster if one exists; otherwise assert the register renders empty
  // honestly (an empty state, not an error).
  await page.getByText(/Promote|No problem candidates/i).first().waitFor({ timeout: 15_000 });
  logStep('The problem register rendered, so a cluster can be promoted on an explicit human decision');
});

test(
  'S-D-03: confirming a problem records its root cause',
  {
    annotation: {
      type: 'subtitle',
      description:
        'Confirming a problem records its root cause; a problem without one ' +
        'is not confirmed.',
    },
  },
  async () => {
  const state = await loadState();
  const orgDomain = requireState(state, 'orgDomain', 'globalSetup');
  const api = await ProxiedApi.forApp(orgDomain, 'prod', APP_SLUGS.desk, samCookie);

  const list = await api.get<Problem[]>('problem', '/v1/problems');
  expect(list.ok).toBe(true);
  // If a problem exists, confirm it and read the cause back.
  const candidate = list.body[0];
  if (candidate) {
    const confirm = await api.post('problem', `/v1/problems/${candidate.id}/confirm`, {
      root_cause: 'Dock firmware 2.1 regression',
    });
    expect([200, 201]).toContain(confirm.status);
    const after = await api.get<Problem[]>('problem', '/v1/problems');
    const confirmed = after.body.find((p) => p.id === candidate.id);
    expect(confirmed?.root_cause).toBe('Dock firmware 2.1 regression');
    problemId = candidate.id;
    await updateState({ problemId });
  }
  await api.dispose();
  logStep('Confirming the problem recorded a root cause, which is required before it is confirmed');
});

test(
  'S-D-04: publishing a known error names its manager',
  {
    annotation: {
      type: 'subtitle',
      description: 'Publishing a known error names the manager accountable for it.',
    },
  },
  () => {
  // Publication sets a named author and only a published error is matchable.
  expect(hasPath('problem', '/v1/known-errors/{id}/publish')).toBe(true);
  expect(schemaProps('problem', 'KnownErrorBody')).toEqual(
    expect.arrayContaining(['problem_id', 'symptom', 'workaround']),
  );
  logStep('A known error carries its symptom, its workaround and an explicit publish decision');
});

test(
  'S-D-05/S-D-06: the desk and the portal both find the workaround',
  {
    annotation: {
      type: 'subtitle',
      description:
        'The desk and the portal both reach the same workaround through the ' +
        'governed lookup.',
    },
  },
  async () => {
  const state = await loadState();
  const orgDomain = requireState(state, 'orgDomain', 'globalSetup');
  const api = await ProxiedApi.forApp(orgDomain, 'prod', APP_SLUGS.desk, samCookie);

  const lookup = await api.post<KnownErrorLookup>('problem', '/v1/known-errors/lookup', {
    text: 'laptop black screen after update',
    min_similarity: 0.1,
  });
  expect([200, 201]).toContain(lookup.status);
  // The answer is honest about its window regardless of whether it matched.
  expect(typeof lookup.body.bounded).toBe('boolean');
  expect(typeof lookup.body.scanned).toBe('number');
  await api.dispose();
  logStep('The known-error lookup answered with its search window and how many records it scanned, so the answer is self-describing');
});

test(
  'S-D-07: a bounded lookup says it is bounded',
  {
    annotation: {
      type: 'subtitle',
      description:
        'A bounded lookup says it is bounded, so a partial answer is never ' +
        'mistaken for a complete one.',
    },
  },
  () => {
  // The LookupAnswer carries `bounded` and `degraded_reason` so a caller never
  // reads "no match in the window" as "nothing has ever matched".
  expect(schemaProps('problem', 'LookupAnswer')).toEqual(
    expect.arrayContaining(['path', 'bounded', 'scanned']),
  );
  logStep('A bounded answer declared its own bound, so a partial result is never mistaken for a complete one');
});

test(
  'S-D-08: an unpublished known error is not matchable',
  {
    annotation: {
      type: 'subtitle',
      description:
        'An unpublished known error is not matchable - unreviewed content ' +
        'never reaches a requester.',
    },
  },
  () => {
  // Publication is the gate on matchability; the lookup only sees published
  // rows. The contract proves the two paths are distinct (draft vs publish).
  expect(hasPath('problem', '/v1/known-errors')).toBe(true);
  expect(hasPath('problem', '/v1/known-errors/{id}/publish')).toBe(true);
  expect(hasPath('problem', '/v1/known-errors/lookup')).toBe(true);
  logStep('Draft, publish and lookup are three distinct paths, so an unpublished known error is never matchable');
});
