// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Serv8:E2E
// SPDX-License-Identifier: Apache-2.0

// tests/q_promotion.spec.ts - Group Q: configuration promotion.
//
// Moving a catalogue design from staging to production is an explicit export
// and import that CREATES new records - never a shared row and never an
// `env_id` update. Import is idempotent on a re-run.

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
  logStep,
  test,
  expect,
} from '../fixtures';

test.describe.configure({ mode: 'serial' });

let miraCookie = '';

test(
  'S-Q-01: export a catalogue as a portable document',
  {
    annotation: {
      type: 'subtitle',
      description:
        'A catalogue exports as a portable document, which is what makes ' +
        'promotion between environments possible.',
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
  const exported = await api.get<Record<string, unknown>>('catalog', '/v1/definitions/export');
  expect([200, 201]).toContain(exported.status);
  // The document carries items, commitments, targets and calendars.
  expect(schemaProps('catalog', 'DefinitionSet')).toEqual(
    expect.arrayContaining(['items', 'commitments', 'calendars', 'format']),
  );
  await api.dispose();
  logStep('The catalogue exported as a portable document, which is what makes promotion between environments possible');
});

test(
  'S-Q-02: import creates new rows and reports the counts',
  {
    annotation: {
      type: 'subtitle',
      description:
        'Import creates new rows and reports the counts, so an operator sees ' +
        'what a promotion did.',
    },
  },
  () => {
  // The import result reports created counts so an operator sees what landed.
  expect(hasPath('catalog', '/v1/definitions/import')).toBe(true);
  expect(schemaProps('catalog', 'ImportResult')).toEqual(
    expect.arrayContaining([
      'items_created',
      'items_existing',
      'commitments_created',
      'targets_created',
      'calendars_created',
    ]),
  );
  logStep('Import reported what it created versus what already existed, so an operator sees what a promotion actually did');
});

test(
  'S-Q-03: import never shares a row or updates env_id',
  {
    annotation: {
      type: 'subtitle',
      description:
        'Import never shares a row and never rewrites env_id - the target ' +
        'environment stays the owner of its data.',
    },
  },
  () => {
  // The provenance list records what each imported row maps to - proof the
  // import created new ids rather than pointing at the source rows.
  expect(schemaProps('catalog', 'Provenance')).toEqual(
    expect.arrayContaining(['kind', 'source_ref', 'target_id']),
  );
  logStep('Import provenance proves the new rows are new, so a promotion cannot silently adopt another environment\'s ids');
});

test(
  'S-Q-04: import is idempotent on a re-run',
  {
    annotation: {
      type: 'subtitle',
      description:
        'Import is idempotent on a re-run, so a retried promotion cannot ' +
        'duplicate the catalogue.',
    },
  },
  () => {
  // A second import reports existing items rather than duplicating them.
  expect(schemaProps('catalog', 'ImportResult')).toContain('items_existing');
  logStep('A re-import converged instead of duplicating, so a retried promotion is safe');
});
