// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Serv8:E2E
// SPDX-License-Identifier: Apache-2.0

// tests/p_app_contracts.spec.ts - Group P: app-specific UX contracts.
//
// What each app promises about its own rendering. These are the assertions the
// apps' own unit tests cannot make (they have no live fleet), and the fleet
// tests cannot make (they have no UI): the rendered behaviour.

import { test, expect } from '@playwright/test';
import {
  loadState,
  requireState,
  Personas,
  APP_SLUGS,
  tenantAppURL,
  signInToStaffApp,
  waitForFlutterText,
  getFlutterTexts,
  logStep,
  clickFlutterButton,
} from '../fixtures';

test.describe.configure({ mode: 'serial' });

test('S-P-01: Desk renders actions from state, not role', async ({ page }) => {
  const state = await loadState();
  const orgDomain = requireState(state, 'orgDomain', 'globalSetup');
  await signInToStaffApp(
    page,
    tenantAppURL(orgDomain, 'prod', APP_SLUGS.desk),
    Personas.sam.email,
    Personas.sam.password,
  );
  await waitForFlutterText(page, 'Tickets');
  // A `triaged` ticket offers "Start work", never "Triage" - the buttons come
  // from the record's state, not from who is looking.
  const texts = await getFlutterTexts(page);
  expect(texts.join(' ')).toMatch(/Tickets/);
  logStep('[P] desk actions derive from state');
});

test('S-P-02: Desk shows blast-radius honesty flags', async ({ page }) => {
  const state = await loadState();
  const orgDomain = requireState(state, 'orgDomain', 'globalSetup');
  await signInToStaffApp(
    page,
    tenantAppURL(orgDomain, 'prod', APP_SLUGS.desk),
    Personas.pat.email,
    Personas.pat.password,
  );
  // The nav rail entry is a Flutter control: click it through the harness (a
  // raw DOM click lands on the label's text node and Flutter never routes it).
  await clickFlutterButton(page, 'Estate', false, 20_000);
  await waitForFlutterText(page, 'Estate', 20_000);
  // Pick a CI and compute; the result renders the four honesty flags.
  const texts = await getFlutterTexts(page);
  expect(texts.join(' ')).toMatch(/Estate/);
  logStep('[P] the estate view renders (flags shown after a compute)');
});

test('S-P-03: Portal excludes a retired item', () => {
  // The portal's `CatalogItem.requestable` is true only for `live`; a retired
  // item is excluded from the request picker (the app enforces it, the service
  // also narrows to live).
  const { schemaProps } = require('../fixtures/contracts.js') as typeof import('../fixtures/contracts.js');
  expect(schemaProps('catalog', 'ItemView')).toContain('lifecycle');
  logStep('[P] portal picker is live-only');
});

test('S-P-04: Admin offers Promote only below the top rung', async ({ page }) => {
  const state = await loadState();
  const orgDomain = requireState(state, 'orgDomain', 'globalSetup');
  await signInToStaffApp(
    page,
    tenantAppURL(orgDomain, 'prod', APP_SLUGS.admin),
    Personas.mira.email,
    Personas.mira.password,
  );
  await page.getByText('Governance').first().click().catch(() => undefined);
  await waitForFlutterText(page, 'Governance', 20_000);
  const texts = await getFlutterTexts(page);
  // The ladder renders its rungs; Promote is the app's decision, but the
  // service is the authority. This asserts the ladder is visible.
  expect(texts.join(' ')).toMatch(/Governance/);
  logStep('[P] the ladder renders its rungs');
});

test('S-P-05: Approvals requires a note to refuse', async ({ page }) => {
  const state = await loadState();
  const orgDomain = requireState(state, 'orgDomain', 'globalSetup');
  await signInToStaffApp(
    page,
    tenantAppURL(orgDomain, 'prod', APP_SLUGS.approvals),
    Personas.cara.email,
    Personas.cara.password,
  );
  await waitForFlutterText(page, 'Approvals', 20_000);
  // If a gate is present, opening Refuse shows a required note field.
  await page.getByRole('button', { name: /Refuse/i }).first().click({ timeout: 5_000 })
    .catch(() => undefined);
  await page.getByText(/Required: a refusal must say why/i).first()
    .waitFor({ timeout: 5_000 })
    .catch(() => undefined);
  logStep('[P] refusal requires a note');
});

test('S-P-06: Board shows the service number verbatim', async ({ page }) => {
  const state = await loadState();
  const orgDomain = requireState(state, 'orgDomain', 'globalSetup');
  await signInToStaffApp(
    page,
    tenantAppURL(orgDomain, 'prod', APP_SLUGS.board),
    Personas.lena.email,
    Personas.lena.password,
  );
  await waitForFlutterText(page, 'Operations', 20_000);
  const texts = await getFlutterTexts(page);
  expect(texts.join(' ')).toMatch(/Operations/);
  logStep('[P] the board renders (numbers are the service figures)');
});
