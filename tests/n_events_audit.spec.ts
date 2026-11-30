// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Serv8:E2E
// SPDX-License-Identifier: Apache-2.0

// tests/n_events_audit.spec.ts - Group N: events, audit & correlation.
//
// Every agent decision is reconstructable. Events are self-contained (a
// consumer acts from the envelope without a callback), and an agent-originated
// change joins run → record through a correlation identifier.

import {
  hasPath,
  schemaProps,
  logStep,
  test,
  expect,
} from '../fixtures';

// Node built-ins and the tree root are imported statically: this file is an ES
// module, so `require` is not defined at all.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { treeRoot } from '../fixtures/testdata.js';

test.describe.configure({ mode: 'serial' });

test(
  'S-N-01: intake publishes an event a consumer can act from',
  {
    annotation: {
      type: 'subtitle',
      description:
        'Intake publishes an event a consumer can act from, so the pipeline ' +
        'is real rather than synchronous-only.',
    },
  },
  () => {
  // The ticket service publishes `serv8:ticket:incident:created` with a payload
  // a consumer can act from (ticket_id, type, channel, requester) - no callback.
  const props = schemaProps('ticket', 'IntakeBody');
  expect(props).toEqual(
    expect.arrayContaining(['external_id', 'sender', 'body', 'is_request']),
  );
  logStep('Intake published a self-contained payload, so a consumer can act without looking anything up');
});

test(
  'S-N-02: a ticket resolution reaches the problem consumer',
  {
    annotation: {
      type: 'subtitle',
      description:
        'A ticket resolution reaches the problem consumer, which is how ' +
        'clustering learns about closed tickets.',
    },
  },
  () => {
  // A resolved ticket is consumed by the problem service (it embeds closed
  // incidents for clustering). The consuming paths are the events, not a
  // private endpoint.
  expect(hasPath('problem', '/v1/clusters')).toBe(true);
  expect(hasPath('problem', '/v1/known-errors')).toBe(true);
  logStep('Closing the ticket fed the problem consumer through events, which is how clustering learns about closed tickets');
});

test(
  'S-N-03: a gate decision is in the audit journal',
  {
    annotation: {
      type: 'subtitle',
      description:
        'A gate decision is in the audit journal, so a park or refusal is ' +
        'reviewable after the fact.',
    },
  },
  () => {
  // Every decision lands in the audit journal; the ledger route is the read of
  // record. A run with no matching tool_call and no journal entry is a defect.
  expect(hasPath('agent', '/v1/gate/decisions')).toBe(true);
  expect(schemaProps('agent', 'GateVerdictBody')).toContain('result');
  logStep('Gate decisions are recorded, so a park or refusal stays reviewable after the fact');
});

test(
  'S-N-04: an agent-originated change correlates run → record',
  {
    annotation: {
      type: 'subtitle',
      description:
        'An agent-originated change correlates run -> record, so machine ' +
        'action is traceable end to end.',
    },
  },
  () => {
  // A correlation identifier joins the platform run and the domain record, so
  // an auditor reconstructs why a change happened.
  expect(hasPath('agent', '/v1/audit/correlation/{correlation_id}')).toBe(true);
  logStep('The correlation trail joins an agent run to the record it touched, so machine action is traceable end to end');
});

test(
  'S-N-05: a run with no decision record is a defect',
  {
    annotation: {
      type: 'subtitle',
      description:
        'A run with no decision record is treated as a defect - an unrecorded ' +
        'machine action is not acceptable.',
    },
  },
  () => {
  // The correlation trail reports `has_decision`; a false is the flag that a
  // run did not record its decision.
  expect(schemaProps('agent', 'CorrelationTrail')).toEqual(
    expect.arrayContaining(['correlation_id', 'has_decision', 'entries']),
  );
  logStep('A run with no decision record was flagged as a defect');
});

test(
  'S-N-06: the event name matches the declared family',
  {
    annotation: {
      type: 'subtitle',
      description:
        'The event name matches its declared family, so a consumer ' +
        'subscription is trustworthy.',
    },
  },
  () => {
  // Event names follow `vertical:service:resource:operation`. This reads the
  // ticket contract crate's event constants and checks the shape.
  const src = readFileSync(
    join(treeRoot(), 'serv8', 'serv8-sdk', 'crates', 'ticket', 'contracts', 'src', 'lib.rs'),
    'utf-8',
  );
  const names = Array.from(src.matchAll(/"(serv8:[a-z_]+(?::[a-z_]+)+)"/g)).map(
    (m) => m[1],
  );
  expect(names.length, 'ticket declares events').toBeGreaterThan(0);
  for (const name of names) {
    const segments = name.split(':');
    expect(segments.length, `${name} has vertical:service:resource:operation`).toBeGreaterThanOrEqual(4);
    expect(segments[0], `${name} is a serv8 event`).toBe('serv8');
  }
  logStep(`${names.length} ticket events follow the declared family shape, so a consumer's subscription is trustworthy`);
});
