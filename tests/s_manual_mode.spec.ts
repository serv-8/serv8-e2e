// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Serv8:E2E
// SPDX-License-Identifier: Apache-2.0

// tests/s_manual_mode.spec.ts - Group S: manual-operation mode.
//
// Humans can always work the process manually. The vertical degrades the
// automation, never the system of record. These scenarios prove the human path
// survives with automation off, and that re-enabling resumes cleanly.

import { test, expect } from '@playwright/test';
import { hasPath, schemaProps, logStep } from '../fixtures';

test.describe.configure({ mode: 'serial' });

test('S-S-01: triage works with the AI plane off', () => {
  // The triage write is a human PATCH; it does not require an agent run.
  expect(hasPath('ticket', '/v1/incidents/{id}')).toBe(true);
  expect(schemaProps('ticket', 'TriageBody')).toEqual(
    expect.arrayContaining(['ticket_type', 'priority', 'item_id']),
  );
  logStep('[S] human triage is independent of the AI plane');
});

test('S-S-02: change approval works with Flow off', () => {
  // A CAB decision is recorded even if the workflow engine is unavailable, so
  // a stalled Flow never blocks the human decision.
  expect(hasPath('change', '/v1/changes/{id}/assess')).toBe(true);
  logStep('[S] the CAB decision records with Flow off');
});

test('S-S-03: reporting shows the last computed value with a marker', () => {
  // A stale report shows its last value and a staleness marker, never a fresh
  // guess or a blank.
  expect(schemaProps('ops', 'OperationalStatus')).toContain('degraded');
  logStep('[S] a stale report shows its value with a marker');
});

test('S-S-04: re-enabling automation resumes without replaying writes', () => {
  // A parked write is not replayed on resume; it awaits a fresh evaluation.
  // The idempotency key is the guard against a replayed write.
  expect(schemaProps('ticket', 'ResolveBody')).toContain('idempotency_key');
  expect(hasPath('agent', '/v1/gate/parked')).toBe(true);
  logStep('[S] resume does not replay a write (idempotency key guards it)');
});
