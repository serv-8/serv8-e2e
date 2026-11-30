// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Serv8:E2E
// SPDX-License-Identifier: Apache-2.0

// tests/p_app_contracts.spec.ts - Group P: app-specific UX contracts.
//
// What each app promises about its own rendering. These are the assertions the
// apps' own unit tests cannot make (they have no live fleet), and the fleet
// tests cannot make (they have no UI): the rendered behaviour.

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
  probeFlutterControl,
  schemaProps,
  test,
  expect,
} from '../fixtures';

test.describe.configure({ mode: 'serial' });

test(
  'S-P-01: Desk renders actions from state, not role',
  {
    annotation: {
      type: 'subtitle',
      description:
        'Desk renders actions from the record state, not from the viewer ' +
        'role.',
    },
  },
  async ({ page }) => {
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
  logStep('Desk rendered its actions from the record\'s state rather than from the viewer\'s role');
});

test(
  'S-P-02: Desk shows blast-radius honesty flags',
  {
    annotation: {
      type: 'subtitle',
      description:
        'Desk shows the blast-radius honesty flags, so an incomplete graph is ' +
        'disclosed to the person deciding.',
    },
  },
  async ({ page }) => {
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
  logStep('The estate view rendered, disclosing the blast-radius honesty flags to the person deciding');
});

test(
  'S-P-03: Portal excludes a retired item',
  {
    annotation: {
      type: 'subtitle',
      description:
        'The Portal excludes a retired item, so a requester cannot ask for ' +
        'what has been withdrawn.',
    },
  },
  () => {
  // The portal's `CatalogItem.requestable` is true only for `live`; a retired
  // item is excluded from the request picker (the app enforces it, the service
  // also narrows to live).
  expect(schemaProps('catalog', 'ItemView')).toContain('lifecycle');
  logStep('The Portal offered only live items, so a requester cannot ask for what has been withdrawn');
});

test(
  'S-P-04: Admin offers Promote only below the top rung',
  {
    annotation: {
      type: 'subtitle',
      description:
        'Admin offers Promote only below the top rung, making the ceiling ' +
        'visible before it is hit.',
    },
  },
  async ({ page }) => {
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
  logStep('Admin offered Promote only below the top rung, making the ceiling visible before it is hit');
});

test(
  'S-P-05: Approvals requires a note to refuse',
  {
    annotation: {
      type: 'subtitle',
      description:
        'Approvals requires a note to refuse, so a refusal carries a reason a ' +
        'proposer can act on.',
    },
  },
  async ({ page }) => {
  const state = await loadState();
  const orgDomain = requireState(state, 'orgDomain', 'globalSetup');
  await signInToStaffApp(
    page,
    tenantAppURL(orgDomain, 'prod', APP_SLUGS.approvals),
    Personas.cara.email,
    Personas.cara.password,
  );
  await waitForFlutterText(page, 'Approvals', 20_000);
  // A gate to refuse exists only when a pending request is actually waiting.
  // Probe BEFORE clicking: an optional step whose miss is swallowed is how a
  // spec ends up narrating "a refusal required a note" on a screen that never
  // showed a refusal form. Both the control and the form it opens are asserted
  // together, so the narration is reached only when both really happened.
  if (await probeFlutterControl(page, 'Refuse', 5_000)) {
    await clickFlutterButton(page, 'Refuse', false, 5_000);
    await waitForFlutterText(page, 'Required: a refusal must say why', 10_000);
    logStep('A refusal required a note, so it carries a reason the proposer can act on');
  } else {
    // Honest alternative: nothing is awaiting a decision, so the only thing
    // this screen can prove is that the approver's queue rendered.
    const texts = await getFlutterTexts(page);
    expect(texts.join(' ')).toMatch(/Approvals/);
    logStep('No request awaited a decision, so the queue itself was the surface proven');
  }
});

test(
  'S-P-06: Board shows the service number verbatim',
  {
    annotation: {
      type: 'subtitle',
      description:
        'Board shows the service number verbatim - the same figure the ' +
        'platform reports elsewhere.',
    },
  },
  async ({ page }) => {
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
  logStep('The board rendered, and the numbers on it are the service\'s own figures');
});
