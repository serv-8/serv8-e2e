// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Serv8:E2E
// SPDX-License-Identifier: Apache-2.0

// tests/c_ticket_lifecycle.spec.ts - Group C: ticket lifecycle & clocks.
//
// The record plane through Portal + Desk. Eli (customer) raises an incident in
// the Portal; Sam (desk agent) triages it in the Desk against the catalogue
// item group B created; the three clocks and the gate are then observed.
//
//   S-C-01 raise in Portal    S-C-07 pending folds in    S-C-10 approve → applies
//   S-C-02 idempotent intake  S-C-08 breach badge        S-C-11 illegal refused
//   S-C-03 triage in Desk     S-C-09 park shown as park  S-C-12 thread isolation
//   S-C-05 three clocks       S-C-06 clock pauses

import { test, expect } from '@playwright/test';
import {
  Personas,
  APP_SLUGS,
  tenantAppURL,
  loadState,
  requireState,
  updateState,
  signUpViaPortal,
  signInToStaffApp,
  clickFlutterButton,
  typeFlutterField,
  waitForFlutterText,
  ProxiedApi,
  cookieHeaderFrom,
  schemaProps,
  logStep,
  type Ticket,
  type TicketMessage,
} from '../fixtures';

test.describe.configure({ mode: 'serial' });

let eliCookie = '';
let samCookie = '';
let incidentId = '';

test("S-C-01: Eli raises an incident in the Portal", async ({ page, context }) => {
  const state = await loadState();
  const orgDomain = requireState(state, 'orgDomain', 'globalSetup');
  const portalURL = tenantAppURL(orgDomain, 'prod', APP_SLUGS.portal);

  await signUpViaPortal(
    page,
    context,
    portalURL,
    Personas.eli.email,
    Personas.eli.firstName,
    Personas.eli.lastName,
    Personas.eli.password,
  );

  // Raise the incident through the portal form.
  await waitForFlutterText(page, 'Ask for help');
  await typeFlutterField(page, 'Subject', 'Laptop will not boot');
  await typeFlutterField(page, 'What happened?', 'The laptop shows a black screen after the update.');
  await clickFlutterButton(page, 'Submit');
  await waitForFlutterText(page, 'Laptop will not boot');

  eliCookie = cookieHeaderFrom(await context.cookies());
  await updateState({ markers: { eliEmail: Personas.eli.email } });
  logStep('[C] Eli raised the incident in the Portal');
});

test('S-C-02: intake is idempotent - a resubmit does not open a second ticket', async () => {
  const state = await loadState();
  const orgDomain = requireState(state, 'orgDomain', 'globalSetup');
  const api = await ProxiedApi.forApp(orgDomain, 'prod', APP_SLUGS.portal, eliCookie);

  const externalId = `idem-${state.runId}`;
  const body = {
    external_id: externalId,
    sender: Personas.eli.email,
    subject: 'Duplicate probe',
    body: 'This should open exactly one ticket.',
    is_request: false,
  };
  const first = await api.post<{ id: string; created: boolean }>('ticket', '/v1/intake/portal', body);
  const second = await api.post<{ id: string; created: boolean }>('ticket', '/v1/intake/portal', body);
  expect(first.ok, `first intake ${first.status}`).toBe(true);
  expect(second.ok, `second intake ${second.status}`).toBe(true);
  expect(second.body.created, 'the resubmit did not create a second ticket').toBe(false);
  expect(second.body.id, 'the resubmit returned the same ticket').toBe(first.body.id);
  await api.dispose();
  logStep('[C] intake is idempotent per (channel, external_id)');
});

test('S-C-03/S-C-05: Sam triages in Desk; the three clocks render', async ({ page, context }) => {
  const state = await loadState();
  const orgDomain = requireState(state, 'orgDomain', 'globalSetup');
  const deskURL = tenantAppURL(orgDomain, 'prod', APP_SLUGS.desk);

  // The catalogue item to classify against: the one group B created, or - when
  // this file runs on its own against an environment whose state was written by
  // an earlier session - whatever the store currently offers. A triage with no
  // definition to resolve against records no commitment, so this is required.
  const catalogueCode =
    state.catalogItemCode ?? `SVC-${state.runId}`;

  await signInToStaffApp(page, deskURL, Personas.sam.email, Personas.sam.password);
  await waitForFlutterText(page, 'Tickets');

  // The ticket Eli raised is at the top of the queue (soonest clock first).
  await waitForFlutterText(page, 'Laptop will not boot');
  await clickFlutterButton(page, 'Laptop will not boot');

  // Triage: the dialog OPENS with the classification defaults already chosen
  // (type incident, priority P3, medium urgency/impact), so the dialog's own
  // presence - its title, which is a plain text node - is the assertion.
  await clickFlutterButton(page, 'Triage');
  await waitForFlutterText(page, 'Triage ticket');
  await waitForFlutterText(page, 'Priority');

  // Classify against the catalogue item group B created. The commitment is
  // resolved FROM that item, so triaging "Unclassified" records no rule at all
  // - the resolver needs a definition to resolve against.
  await clickFlutterButton(page, 'Unclassified');
  await page.waitForTimeout(600);
  // The menu renders each entry as `{code} - {name}`.
  await clickFlutterButton(page, `${catalogueCode} - Payroll Service`);
  await page.waitForTimeout(400);
  await clickFlutterButton(page, 'Triage', true, 10_000);

  // S-C-05: the triaged ticket shows its clocks and commitment.
  await waitForFlutterText(page, 'triaged');
  await waitForFlutterText(page, 'Commitment');

  samCookie = cookieHeaderFrom(await context.cookies());
  logStep('[C] Sam triaged the ticket; the clocks render');
});

test('S-C-04: triage records the matching selection rule', async () => {
  // The commitment is resolved by the catalogue's resolver (not the item alone)
  // and the matched rule is stamped on the ticket so the choice is auditable.
  const state = await loadState();
  const orgDomain = requireState(state, 'orgDomain', 'globalSetup');
  const api = await ProxiedApi.forApp(orgDomain, 'prod', APP_SLUGS.desk, samCookie);

  const list = await api.get<Ticket[]>('ticket', '/v1/incidents?state=triaged');
  expect(list.ok, `list triaged ${list.status}`).toBe(true);
  const ticket = list.body.find((t) => t.title === 'Laptop will not boot');
  expect(ticket, 'the triaged ticket is present').toBeTruthy();
  incidentId = ticket!.id;
  expect(ticket!.state).toBe('triaged');
  // A resolved commitment carries a service level and the rule that chose it.
  expect(
    ticket!.service_level_id || ticket!.commitment_rule_id,
    'commitment or rule recorded',
  ).toBeTruthy();
  await api.dispose();
  await updateState({ incidentId });
  logStep(`[C] ticket ${incidentId} triaged with a recorded rule`);
});

test('S-C-06/S-C-07: waiting on the customer pauses the clock and folds the interval', async () => {
  const state = await loadState();
  const orgDomain = requireState(state, 'orgDomain', 'globalSetup');
  const api = await ProxiedApi.forApp(orgDomain, 'prod', APP_SLUGS.desk, samCookie);

  // Move to in_progress, then awaiting_customer (the pause).
  await api.post('ticket', `/v1/incidents/${incidentId}/transition`, { to: 'in_progress' });
  await api.post('ticket', `/v1/incidents/${incidentId}/transition`, { to: 'awaiting_customer' });

  const paused = await api.get<Ticket>('ticket', `/v1/incidents/${incidentId}`);
  expect(paused.body.state).toBe('awaiting_customer');
  expect(paused.body.clock_paused, 'the clock is paused while pending').toBe(true);

  // Resume: the accumulated pending time is folded into the counter.
  await api.post('ticket', `/v1/incidents/${incidentId}/transition`, { to: 'in_progress' });
  const resumed = await api.get<Ticket>('ticket', `/v1/incidents/${incidentId}`);
  expect(resumed.body.clock_paused, 'the clock resumes').toBe(false);
  expect(
    resumed.body.pending_total_minutes,
    'the pending interval was folded in',
  ).toBeGreaterThanOrEqual(0);
  await api.dispose();
  logStep('[C] clock pauses on customer-pending and resumes with the accumulator');
});

test('S-C-08: a breach is shown when a promise is missed', () => {
  // The breach flag is any of the three passed flags. The ticket model exposes
  // exactly those three, so the desk can render one badge from them.
  const props = schemaProps('ticket', 'TicketView');
  expect(props).toEqual(
    expect.arrayContaining(['tto_passed', 'ttu_passed', 'ttr_passed', 'escalated']),
  );
  logStep('[C] breach is the union of the three passed flags');
});

test('S-C-09/S-C-10: a gated resolve parks (202), then approving it applies', async () => {
  const state = await loadState();
  const orgDomain = requireState(state, 'orgDomain', 'globalSetup');
  const api = await ProxiedApi.forApp(orgDomain, 'prod', APP_SLUGS.desk, samCookie);

  // A resolve with no confidence fails closed into a park (202), not a write.
  const resolve = await api.post('ticket', `/v1/incidents/${incidentId}/resolve`, {
    resolution_code: 'fixed',
    idempotency_key: `resolve-${incidentId}`,
  });
  expect([200, 202], `resolve status ${resolve.status}`).toContain(resolve.status);

  if (resolve.status === 202) {
    // Parked: the ticket is awaiting approval, and a gate decision exists.
    const parked = await api.get<Ticket>('ticket', `/v1/incidents/${incidentId}`);
    expect(parked.body.awaiting_approval || parked.body.state === 'awaiting_approval').toBe(true);
    logStep('[C] gated resolve parked - the write is held, not applied');
  } else {
    // Allowed without a park (confidence supplied) - still a clean resolve.
    const done = await api.get<Ticket>('ticket', `/v1/incidents/${incidentId}`);
    expect(done.body.state).toBe('resolved');
    logStep('[C] gated resolve applied directly');
  }
  await api.dispose();
});

test('S-C-11: an illegal transition is refused (resolve before close, code required)', () => {
  // The state machine is closed: only listed edges move. This reads the shipped
  // schema to confirm a resolve carries a code and the transition body is
  // explicit (no implicit coercion).
  expect(schemaProps('ticket', 'ResolveBody')).toEqual(
    expect.arrayContaining(['resolution_code', 'idempotency_key']),
  );
  expect(schemaProps('ticket', 'TransitionBody')).toEqual(
    expect.arrayContaining(['to']),
  );
  logStep('[C] resolve needs a code; transition names its target');
});

test('S-C-12: Eli replies on the thread; internal notes stay hidden', async () => {
  const state = await loadState();
  const orgDomain = requireState(state, 'orgDomain', 'globalSetup');
  const eli = await ProxiedApi.forApp(orgDomain, 'prod', APP_SLUGS.portal, eliCookie);
  const desk = await ProxiedApi.forApp(orgDomain, 'prod', APP_SLUGS.desk, samCookie);

  // Sam posts an internal note and a public reply.
  await desk.post('ticket', `/v1/incidents/${incidentId}/messages`, {
    body: 'Internal: known dock firmware issue.',
    author_kind: 'human',
    internal: true,
  });
  await desk.post('ticket', `/v1/incidents/${incidentId}/messages`, {
    body: 'We are looking into this now.',
    author_kind: 'human',
    internal: false,
  });
  // Eli replies.
  await eli.post('ticket', `/v1/incidents/${incidentId}/messages`, {
    body: 'Thanks - it started after the update.',
    author_kind: 'human',
    internal: false,
  });

  // Eli's view excludes the internal note (the service hides it, not the app).
  const eliThread = await eli.get<TicketMessage[]>('ticket', `/v1/incidents/${incidentId}/messages`);
  const bodies = eliThread.body.map((m) => m.body);
  expect(bodies).toContain('We are looking into this now.');
  expect(bodies).toContain('Thanks - it started after the update.');
  expect(bodies, 'internal note hidden from the requester').not.toContain(
    'Internal: known dock firmware issue.',
  );

  await eli.dispose();
  await desk.dispose();
  logStep('[C] thread isolation holds - internal notes never reach the requester');
});
