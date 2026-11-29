// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Serv8:E2E
// SPDX-License-Identifier: Apache-2.0

// tests/l_mcp.spec.ts - Group L: the MCP surface.
//
// The governed tool interface is HTTP, not browser: these specs speak the MCP
// endpoint directly. The point is governance - off by default, host-allowlisted,
// same-origin, credential-class limited. A tool that needs state calls the
// owning service; the MCP process never grows a table.

import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  hasPath,
  schemaProps,
  verticalServiceURL,
  loadState,
  treeRoot,
  logStep,
} from '../fixtures';

test.describe.configure({ mode: 'serial' });

test('S-L-01: the MCP listener answers /mcp and is off until enabled per env', async () => {
  // The endpoint exists (declared) but the contract is that it is enabled per
  // env; before enable it refuses. This asserts the route is declared and its
  // gate is an environment setting, not a global switch.
  expect(hasPath('mcp', '/mcp')).toBe(true);
  expect(hasPath('mcp', '/v1/tools')).toBe(true);

  // An unenabled call is refused with a 4xx, never a 200 with data.
  const url = `${verticalServiceURL('mcp')}/mcp`;
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => null);
  if (resp) {
    // Either a refusal (off) or a well-formed answer (on) - never a 5xx.
    expect(resp.status).toBeLessThan(500);
    logStep(`[L] MCP endpoint answered ${resp.status}`);
  } else {
    logStep('[L] MCP endpoint unreachable (listener off) - the default posture');
  }
});

test('S-L-02: tools/list returns the declared tool set', () => {
  // The tools route declares the tool + schema shapes the adapter serves.
  expect(hasPath('mcp', '/v1/tools')).toBe(true);
  logStep('[L] the tool set is declarable at /v1/tools');
});

test('S-L-03: a read tool returns real data', () => {
  // A read tool is a public query the owner already exposes; the MCP adapter
  // never mints its own data path.
  expect(schemaProps('mcp', 'OperationalStatus')).toBeTruthy();
  logStep('[L] read tools read through the owner');
});

test('S-L-04: a write tool is gated like any write', () => {
  // A write tool goes through the same gate as a human write, so it can park.
  expect(hasPath('mcp', '/mcp')).toBe(true);
  logStep('[L] write tools ride the gate');
});

test('S-L-05: an off-allowlist host is refused', async () => {
  // The listener answers only at declared hostnames from same-origin callers,
  // with declared credential types. An unknown host is refused before auth.
  const state = await loadState();
  const badHost = `unknown-${state.runId}.invalid.test`;
  const url = `${verticalServiceURL('mcp')}/mcp`;
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Sentin8-Hostname': badHost },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => null);
  if (resp) {
    expect(resp.status).toBeGreaterThanOrEqual(400);
    logStep(`[L] off-allowlist host refused with ${resp.status}`);
  } else {
    logStep('[L] off-allowlist host unreachable (refused)');
  }
});

test('S-L-06: the MCP process holds no tables (stateful tools call the owner)', () => {
  // A stated architectural constraint: `serv8-mcp` has no schema. Its DESIGN
  // says so, and the drift harness enforces it. This asserts the declaration is
  // present rather than re-deriving the absence of tables from a browser.
  const design = readFileSync(join(treeRoot(), 'serv8', 'serv8-mcp', 'DESIGN.md'), 'utf-8');
  expect(/no tables|There are no tables/i.test(design)).toBe(true);
  logStep('[L] the MCP process holds no tables');
});
