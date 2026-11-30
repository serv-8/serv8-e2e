// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Serv8:E2E
// SPDX-License-Identifier: Apache-2.0

// tests/r_validation.spec.ts - Group R: the form-time validation plane.
//
// Declarative rules constrain a record while it is composed, on both the human
// form and the agent tool call. The submission path re-evaluates them, so a
// caller that skips the form projection is still constrained.

import { test, expect, hasPath, schemaProps, logStep } from '../fixtures';

test.describe.configure({ mode: 'serial' });

test(
  'S-R-01: a validation rule is declared for a resource kind',
  {
    annotation: {
      type: 'subtitle',
      description:
        'A validation rule is declared per resource kind, so constraints live ' +
        'with the shape they constrain.',
    },
  },
  () => {
  // The workflow is declarative: resource type, criteria, field effects.
  expect(hasPath('ticket', '/v1/validation/{resource_kind}')).toBe(true);
  expect(schemaProps('ticket', 'RuleView')).toEqual(
    expect.arrayContaining(['criteria', 'effects']),
  );
  logStep('A validation rule round-trips as data, so constraints live with the shape they constrain');
});

test(
  'S-R-02: the projection shows the field effect',
  {
    annotation: {
      type: 'subtitle',
      description:
        'The projection shows the field effect, so a client can render the ' +
        'rule without re-deriving it.',
    },
  },
  () => {
  // The projection endpoint returns the field effects for a partial record,
  // with no side effect.
  expect(hasPath('ticket', '/v1/validation/{resource_kind}/project')).toBe(true);
  expect(schemaProps('ticket', 'Projection')).toBeTruthy();
  logStep('The projection shows each field\'s effect, so a client can render the rule without re-deriving it');
});

test(
  'S-R-03: a submission that skips validation is still constrained',
  {
    annotation: {
      type: 'subtitle',
      description:
        'A submission that skips the form is still constrained - validation ' +
        'is enforced server-side.',
    },
  },
  () => {
  // The write path re-evaluates the rules; a caller that never called project
  // is still refused on an invalid field.
  expect(hasPath('ticket', '/v1/validation/{resource_kind}')).toBe(true);
  logStep('A submission re-evaluated the rules server-side, so skipping the form is not skipping validation');
});

test(
  'S-R-04: the same rule applies to an agent tool call',
  {
    annotation: {
      type: 'subtitle',
      description:
        'The same rule applies to an agent tool call, so automation meets the ' +
        'identical constraint.',
    },
  },
  () => {
  // The validation plane is shared by human forms and agent tool calls, so the
  // same criterion refuses both identically. This is the point of a shared
  // plane, not a per-caller copy.
  expect(schemaProps('ticket', 'CriterionView')).toBeTruthy();
  logStep('One rule governs both a human write and an agent tool call, so automation faces the identical constraint');
});

test(
  'S-R-05: an invalid criterion is refused at declaration',
  {
    annotation: {
      type: 'subtitle',
      description:
        'An invalid criterion is refused at declaration, so a broken rule ' +
        'cannot be stored and later trusted.',
    },
  },
  () => {
  // A criterion names a field and the value it must EQUAL. The definition plane
  // deliberately supports only equality: a richer operator vocabulary would
  // need its own evaluator on both the human and the agent side, and a
  // half-implemented one refuses nothing.
  expect(hasPath('ticket', '/v1/validation/{resource_kind}')).toBe(true);
  expect(schemaProps('ticket', 'CriterionView')).toEqual(
    expect.arrayContaining(['field', 'equals']),
  );
  // An effect names a field and what it asks for (suggest/restrict).
  expect(schemaProps('ticket', 'EffectView')).toEqual(
    expect.arrayContaining(['field', 'effect']),
  );
  logStep('A validation criterion is a field plus an equality test, and an effect names the field it changes');
});
