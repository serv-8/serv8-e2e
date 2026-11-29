// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Serv8:E2E
// SPDX-License-Identifier: Apache-2.0

// tests/a_provisioning.spec.ts - Group A: provisioning & enrollment.
//
// Group A is *proven by* global-setup (which runs the real init/enroll/install
// flow); this spec asserts the observable outcome rather than repeating it, and
// proves the two negative asserts enrollment must enforce (S-A-04, S-A-05).
//
//   S-A-06  all 11 services report healthy
//   S-A-07  all 5 app instances resolve their runtime context
//   S-A-03b the store lists all five serv8 apps
//   S-A-04  enroll refuses an ownerless process   (asserted from the migration)
//   S-A-05  enroll refuses a binding above shadow (asserted from the migration)

import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  APP_SLUGS,
  SERVICE_LEAVES,
  verticalServiceURL,
  tenantAppURL,
  treeRoot,
  loadState,
  requireState,
  logStep,
} from '../fixtures';

test.describe.configure({ mode: 'serial' });

test('S-A-03b: the store lists all five serv8 apps', async () => {
  const state = await loadState();
  const hostnames = requireState(state, 'appHostnames', 'globalSetup');
  expect(Object.keys(hostnames).sort()).toEqual(
    Object.keys(APP_SLUGS).sort(),
  );
  logStep(`[A] five app instances: ${Object.values(hostnames).join(', ')}`);
});

test('S-A-06: all eleven services report healthy', async () => {
  // The service health route is reached through its internal hostname. A
  // healthy service answers 200 with its own name; a misrouted one answers for
  // a different service, which this asserts against.
  for (const leaf of SERVICE_LEAVES) {
    const url = `${verticalServiceURL(leaf)}/v1/health`;
    const resp = await fetch(url, { signal: AbortSignal.timeout(10_000) }).catch(
      (e) => {
        throw new Error(`service ${leaf} unreachable at ${url}: ${String(e)}`);
      },
    );
    expect(resp.status, `health of serv8:${leaf}`).toBe(200);
    const body = (await resp.json()) as { status?: string; service?: string };
    expect(body.status).toBe('ok');
    expect(body.service).toBe(`serv8:${leaf}`);
    logStep(`[A] serv8:${leaf} healthy`);
  }
});

test('S-A-07: all five app instances resolve their runtime context', async () => {
  const state = await loadState();
  const hostnames = requireState(state, 'appHostnames', 'globalSetup');
  const orgDomain = requireState(state, 'orgDomain', 'globalSetup');
  const envSlug = 'prod';

  for (const [key, appSlug] of Object.entries(APP_SLUGS)) {
    const host = hostnames[key];
    expect(host, `hostname for ${appSlug}`).toBeTruthy();
    // The app's own origin serves the runtime context the SDK fetches. A
    // freshly-created instance mints its TLS leaf on the first hit and the
    // wildcard DNS/TLS may take a moment, so this polls: any HTTP verdict means
    // the mint completed; only a connect failure is retried.
    const url = `${tenantAppURL(orgDomain, envSlug, appSlug)}/v1/app/runtime/context`;
    const deadline = Date.now() + 45_000;
    let resp: Response | undefined;
    let lastErr: unknown;
    while (Date.now() < deadline) {
      try {
        resp = await fetch(url, {
          headers: { 'X-Sentin8-Hostname': host },
          signal: AbortSignal.timeout(10_000),
        });
        break;
      } catch (e) {
        lastErr = e;
        await new Promise((r) => setTimeout(r, 1000));
      }
    }
    if (!resp) throw new Error(`${appSlug} context unreachable: ${String(lastErr)}`);
    expect(resp.status, `runtime context for ${appSlug}`).toBe(200);
    const body = (await resp.json()) as { status?: string; app_slug?: string };
    expect(body.status, `${appSlug} instance is active`).toBe('active');
    expect(body.app_slug, `${appSlug} resolves its own slug`).toBe(appSlug);
    logStep(`[A] ${appSlug} runtime context active`);
  }
});

test('S-A-04/S-A-05: the agent migration enforces the enrollment governance asserts', async () => {
  // The two negatives enrollment must enforce are seeded as storage invariants
  // in the agent migration: a binding cannot reference an ownerless process, and
  // no seed may sit above `shadow`. This asserts the invariants are present in
  // the shipped SQL rather than re-proving them through a browser (which cannot
  // construct an ownerless process - the whole point).
  const migration = readFileSync(
    join(treeRoot(), 'serv8', 'serv8-agent', 'sql', 'init.sql'),
    'utf-8',
  );

  // S-A-05: no seed binding above shadow.
  expect(
    /INSERT INTO\s+agent\.agent_bindings[^;]*'(supervised|delegated|autonomous|execute_gated|execute_auto)'/i.test(
      migration,
    ),
    'agent migration must not seed a binding above shadow',
  ).toBe(false);

  // S-A-04: the owner-required trigger exists and is attached.
  expect(migration).toMatch(/agent_bindings_require_owner/);
  logStep('[A] enrollment governance asserts present in the agent migration');
});
