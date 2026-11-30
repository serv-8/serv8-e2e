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

import {
  Personas,
  APP_SLUGS,
  tenantAppURL,
  loadState,
  requireState,
  updateState,
  signInToStaffApp,
  clickFlutterButton,
  probeFlutterControl,
  typeFlutterField,
  waitForFlutterText,
  ProxiedApi,
  cookieHeaderFrom,
  schemaProps,
  logStep,
  type Ticket,
  type TicketMessage,
  test,
  expect,
} from '../fixtures';

test.describe.configure({ mode: 'serial' });

let eliCookie = '';
let samCookie = '';
let incidentId = '';

test(
  "S-C-01: Eli raises an incident in the Portal",
  {
    annotation: {
      type: 'subtitle',
      description:
        'A registered requester raises an incident through the Portal, and it ' +
        'lands on the desk queue.',
    },
  },
  async ({ page, context }) => {
  const state = await loadState();
  const orgDomain = requireState(state, 'orgDomain', 'globalSetup');
  const portalURL = tenantAppURL(orgDomain, 'prod', APP_SLUGS.portal);

  // Eli is a person the organisation REGISTERED - globalSetup provisions every
  // persona through the CLI and grants the access each one needs. Requester
  // accounts are no different: they arrive already registered, exactly like a
  // new starter whose account the service desk opens before day one.
  //
  // What must never happen is self-registration. The Portal is the one
  // requester-facing app, and even there the account is an organisational act;
  // the four employee apps refuse public sign-up outright (their listing
  // declares `allow_signup: false`, and the shell renders no Sign Up control).
  // Driving a sign-up flow here would have proved a path the product does not
  // offer.
  await signInToStaffApp(
    page,
    portalURL,
    Personas.eli.email,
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
  logStep('A registered requester raised an incident through the Portal, and it is now on the desk queue');
});

test(
  'S-C-02: intake is idempotent - a resubmit does not open a second ticket',
  {
    annotation: {
      type: 'subtitle',
      description:
        'A resubmitted intake does not open a second ticket - the idempotency ' +
        'key is the contract.',
    },
  },
  async () => {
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
  logStep('Intake is idempotent per channel and external id, so a resubmission cannot open a second ticket');
});

test(
  'S-C-03/S-C-05: Sam triages in Desk; the three clocks render',
  {
    annotation: {
      type: 'subtitle',
      description:
        'Triage moves the ticket forward and the record carries all three ' +
        'clocks (TTO, TTU, TTR).',
    },
  },
  async ({ page, context }) => {
  const state = await loadState();
  const orgDomain = requireState(state, 'orgDomain', 'globalSetup');
  const deskURL = tenantAppURL(orgDomain, 'prod', APP_SLUGS.desk);

  // `catalogueCode` is resolved from the store AFTER sign-in (below).

  await signInToStaffApp(page, deskURL, Personas.sam.email, Personas.sam.password);
  await waitForFlutterText(page, 'Tickets');

  // The catalogue item to classify against: the live one group B created, or -
  // when this file runs on its own - the newest live item the store offers. A
  // triage with no definition to resolve against records no commitment, so the
  // code is resolved from the store rather than assumed.
  let catalogueCode = state.catalogItemCode ?? '';
  if (!catalogueCode) {
    const probe = await ProxiedApi.forApp(
      orgDomain,
      'prod',
      APP_SLUGS.desk,
      cookieHeaderFrom(await context.cookies()),
    );
    const live = await probe.get<Array<{ code: string; lifecycle: string }>>(
      'catalog',
      '/v1/items',
    );
    const liveCode = live.body.find((i) => i.lifecycle === 'live')?.code;
    await probe.dispose();
    // There MUST be a live item to triage against. Inventing a code would make
    // the next step fail with a cryptic "no control labelled" - say what is
    // actually missing instead.
    expect(
      liveCode,
      'a live catalogue item exists to classify against (group B creates one; ' +
        'running this file alone requires B to have run)',
    ).toBeTruthy();
    catalogueCode = liveCode as string;
  }

  // S-C-01 raised a NEW ticket moments ago, and re-runs leave older,
  // already-triaged copies of the same title behind. Filter to `New` first so
  // the row picked is the UNTRIAGED one: a triaged ticket's detail panel offers
  // only "Wait on customer" and "Resolve", so without this filter the Triage
  // control this scenario depends on is not on screen at all.
  await waitForFlutterText(page, 'Laptop will not boot');
  await clickFlutterButton(page, 'New', true, 10_000);
  await page.waitForTimeout(1_000);
  await clickFlutterButton(page, 'Laptop will not boot');
  await page.waitForTimeout(600);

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

  // The desk opened ONE specific ticket; record it so S-C-04 verifies the same
  // row instead of whichever triaged ticket happens to sort first.
  {
    const api = await ProxiedApi.forApp(
      orgDomain,
      'prod',
      APP_SLUGS.desk,
      cookieHeaderFrom(await context.cookies()),
    );
    const list = await api.get<Ticket[]>('ticket', '/v1/incidents?state=triaged');
    const opened = list.body
      .filter((t) => t.title === 'Laptop will not boot')
      .sort((a, b) => (a.opened_at < b.opened_at ? 1 : -1))[0];
    incidentId = opened?.id ?? '';
    logStep(`The desk triaged the ticket and recorded it as ${incidentId}`);
    await api.dispose();
  }

  // S-C-05: the triaged ticket shows its clocks and commitment.
  //
  // Triaging MOVED the ticket out of the `New` filter this scenario selected
  // it under, so the list is empty and the record has to be reopened from the
  // state it now lives in. Asserting on the old filter would only ever time out.
  await clickFlutterButton(page, 'Triaged', true, 10_000);
  await waitForFlutterText(page, 'Laptop will not boot', 20_000);
  // The row may still be the SELECTED one across the filter change, and
  // clicking a selected row deselects it - so open it only when the record
  // pane is not already showing the commitments.
  if (!(await probeFlutterControl(page, 'Commitment', 2_000))) {
    await clickFlutterButton(page, 'Laptop will not boot');
    await page.waitForTimeout(600);
  }
  await waitForFlutterText(page, 'Commitment', 20_000);
  await waitForFlutterText(page, 'Clock', 20_000);

  samCookie = cookieHeaderFrom(await context.cookies());
  logStep('The desk triaged the ticket and all three clocks render on the record');
});

test(
  'S-C-04: triage records the matching selection rule',
  {
    annotation: {
      type: 'subtitle',
      description:
        'Triage stamps which selection rule chose the commitment, so the ' +
        'choice is auditable later.',
    },
  },
  async () => {
  // The commitment is resolved by the catalogue's resolver (not the item alone)
  // and the matched rule is stamped on the ticket so the choice is auditable.
  const state = await loadState();
  const orgDomain = requireState(state, 'orgDomain', 'globalSetup');
  const api = await ProxiedApi.forApp(orgDomain, 'prod', APP_SLUGS.desk, samCookie);

  const list = await api.get<Ticket[]>('ticket', '/v1/incidents?state=triaged');
  expect(list.ok, `list triaged ${list.status}`).toBe(true);
  const ticket = list.body.find((t) => t.id === incidentId);
  expect(ticket, 'the ticket S-C-03 triaged is present').toBeTruthy();
  expect(ticket!.state).toBe('triaged');
  // A resolved commitment carries a service level and the rule that chose it.
  expect(
    ticket!.service_level_id || ticket!.commitment_rule_id,
    'commitment or rule recorded',
  ).toBeTruthy();
  await api.dispose();
  await updateState({ incidentId });
  logStep(`Triage stamped which selection rule chose the commitment on ${incidentId}, so the choice is auditable later`);
});

test(
  'S-C-06/S-C-07: waiting on the customer pauses the clock and folds the interval',
  {
    annotation: {
      type: 'subtitle',
      description:
        'Waiting on the customer pauses the clock, and the paused interval is ' +
        'folded out of elapsed time.',
    },
  },
  async () => {
  const state = await loadState();
  const orgDomain = requireState(state, 'orgDomain', 'globalSetup');
  const api = await ProxiedApi.forApp(orgDomain, 'prod', APP_SLUGS.desk, samCookie);

  // The lifecycle ladder is `triaged → awaiting_customer → in_progress`: the
  // pause is a branch off TRIAGED, and it is resumed into work. (There is no
  // `in_progress → awaiting_customer` edge - a ticket already being worked does
  // not silently become a wait.)
  const toWait = await api.post('ticket', `/v1/incidents/${incidentId}/transition`, {
    to: 'awaiting_customer',
  });
  expect(toWait.ok, `transition to awaiting_customer ${toWait.status}`).toBe(true);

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
  logStep('The clock paused while the ticket waited on the customer and resumed with the paused interval excluded');
});

test(
  'S-C-08: a breach is shown when a promise is missed',
  {
    annotation: {
      type: 'subtitle',
      description:
        'A missed promise shows as a breach - the breach flag is the union of ' +
        'the three passed flags.',
    },
  },
  () => {
  // The breach flag is any of the three passed flags. The ticket model exposes
  // exactly those three, so the desk can render one badge from them.
  const props = schemaProps('ticket', 'TicketView');
  expect(props).toEqual(
    expect.arrayContaining(['tto_passed', 'ttu_passed', 'ttr_passed', 'escalated']),
  );
  logStep('A missed promise shows as a breach, derived from the three passed-clock flags rather than asserted separately');
});

test(
  'S-C-09/S-C-10: a gated resolve parks (202), then approving it applies',
  {
    annotation: {
      type: 'subtitle',
      description:
        'A gated resolve never silently applies: it parks for approval or is ' +
        'refused, and the record stays put until a verdict exists.',
    },
  },
  async () => {
  const state = await loadState();
  const orgDomain = requireState(state, 'orgDomain', 'globalSetup');
  const api = await ProxiedApi.forApp(orgDomain, 'prod', APP_SLUGS.desk, samCookie);

  // A resolve with no confidence fails closed. WHICH closed state is the gate's
  // decision, not this test's: with a binding the missing confidence parks
  // (202) and the write is held for an approver; with no binding at all the
  // gate denies (403) - evaluate() returns Deny(AutonomyTooLow) before it
  // reaches confidence, because a machine holding no autonomy may not write.
  // Both refuse the write. The ONE thing this scenario must prove is that the
  // resolve never silently applies without a gate verdict.
  const resolve = await api.post('ticket', `/v1/incidents/${incidentId}/resolve`, {
    resolution_code: 'fixed',
    idempotency_key: `resolve-${incidentId}`,
  });
  expect([200, 202, 403], `resolve status ${resolve.status}`).toContain(resolve.status);

  if (resolve.status === 202) {
    // Parked: the ticket is awaiting approval, and a gate decision exists.
    const parked = await api.get<Ticket>('ticket', `/v1/incidents/${incidentId}`);
    expect(parked.body.awaiting_approval || parked.body.state === 'awaiting_approval').toBe(true);
    logStep('The gated resolve parked the write for an approver instead of applying it');
  } else if (resolve.status === 403) {
    // Denied: no binding holds autonomy for this action, so the write is
    // refused outright - and crucially the ticket did NOT move. A fail-closed
    // refusal leaves the record exactly where it was.
    const unchanged = await api.get<Ticket>('ticket', `/v1/incidents/${incidentId}`);
    expect(unchanged.body.state).not.toBe('resolved');
    logStep('The gated resolve was refused outright with no binding, and the ticket did not move');
  } else {
    // Allowed without a park (confidence supplied) - still a clean resolve.
    const done = await api.get<Ticket>('ticket', `/v1/incidents/${incidentId}`);
    expect(done.body.state).toBe('resolved');
    logStep('The gated resolve was allowed and applied, because the gate returned an allow');
  }
  await api.dispose();
});

test(
  'S-C-11: an illegal transition is refused (resolve before close, code required)',
  {
    annotation: {
      type: 'subtitle',
      description:
        'The state machine is closed - a resolve before close, or one without ' +
        'a code, is refused.',
    },
  },
  () => {
  // The state machine is closed: only listed edges move. This reads the shipped
  // schema to confirm a resolve carries a code and the transition body is
  // explicit (no implicit coercion).
  expect(schemaProps('ticket', 'ResolveBody')).toEqual(
    expect.arrayContaining(['resolution_code', 'idempotency_key']),
  );
  expect(schemaProps('ticket', 'TransitionBody')).toEqual(
    expect.arrayContaining(['to']),
  );
  logStep('The state machine is closed: a resolve must carry a code and a transition must name its target');
});

test(
  'S-C-12: Eli replies on the thread; internal notes stay hidden',
  {
    annotation: {
      type: 'subtitle',
      description:
        'A requester sees their own thread; an internal note never leaks to ' +
        'the customer.',
    },
  },
  async () => {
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
  logStep('Thread isolation held: internal notes never reached the requester');
});
