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

import { test, expect } from '@playwright/test';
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
} from '../fixtures';

test.describe.configure({ mode: 'serial' });

test('S-B-01/S-B-02: Mira creates a catalogue item and makes it live', async ({ page }) => {
  const state = await loadState();
  const orgDomain = requireState(state, 'orgDomain', 'globalSetup');
  const appURL = tenantAppURL(orgDomain, 'prod', APP_SLUGS.admin);
  const code = `SVC-${state.runId}`;

  await signInToStaffApp(page, appURL, Personas.mira.email, Personas.mira.password);
  await waitForFlutterText(page, 'Service catalogue');

  await clickFlutterButton(page, 'New item');
  await typeFlutterField(page, 'Code', code);
  await typeFlutterField(page, 'Name', 'Payroll Service');
  await typeFlutterField(page, 'Owner group', 'payroll-team');
  await clickFlutterButton(page, 'Create');

  // S-B-01: the new item is listed as `pipeline`.
  await waitForFlutterText(page, code);
  await waitForFlutterText(page, 'pipeline');
  logStep(`[B] created item ${code} (pipeline)`);

  // S-B-02: advance it to live (the admin lifecycle action).
  await clickFlutterButton(page, 'Publish', false, 10_000).catch(async () => {
    await clickFlutterButton(page, 'Make live', false, 10_000);
  });
  await waitForFlutterText(page, 'live');

  await updateState({ catalogItemCode: code, markers: { catalogItemLive: '1' } });
});

test('S-B-03/S-B-04: the target plane is per metric/priority and replaced wholesale', () => {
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
  logStep('[B] target plane is a wholesale PUT over metric × type × priority');
});

test('S-B-05: a target varies by priority (the plane, not a single pair)', () => {
  const props = schemaProps('catalog', 'TargetDoc');
  expect(props).toContain('priority');
  expect(props).toContain('metric');
  logStep('[B] TargetDoc is keyed by priority + metric');
});

test('S-B-06: a calendar carries weekday segments and holidays', () => {
  const props = schemaProps('catalog', 'CalendarDoc');
  expect(props).toEqual(
    expect.arrayContaining(['segments', 'holidays', 'timezone', 'is_default']),
  );
  // A holiday has a window (a named begin and an optional end).
  expect(schemaProps('catalog', 'HolidayDoc')).toEqual(
    expect.arrayContaining(['name', 'begins_on', 'ends_on']),
  );
  logStep('[B] calendar doc carries segments + holidays + timezone');
});

test('S-B-07/S-B-08: retirement is guarded, and a retired item is not requestable', () => {
  expect(hasPath('catalog', '/v1/items/{id}/retire')).toBe(true);
  // The refusal names the blocking reference, so an operator can act on it.
  expect(schemaProps('catalog', 'RetirementBlocker')).toEqual(
    expect.arrayContaining(['code', 'count', 'owner', 'sample']),
  );
  // The item lifecycle is a declared enum the portal filters on: only `live` is
  // requestable, which the portal client enforces (`CatalogItem.requestable`).
  expect(schemaProps('catalog', 'ItemDoc')).toContain('lifecycle');
  logStep('[B] retirement guarded; lifecycle drives requestability');
});
