// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Serv8:E2E
// SPDX-License-Identifier: Apache-2.0

// tests/global-setup.ts - runs ONCE before all test files.
//
// Provisioning happens entirely through the sentin8-cli binary (never the Dash
// UI, never SQL). The steps mirror docs/SCENARIOS.md group A:
//
//   1. CLI sign-in as Dana (the platform operator for this run).
//   2. serv8 org + staff/prod envs.
//   3. Vertical init (one migration per service) then enroll (services + apps).
//   4. App instances installed from the store listings.
//   5. Staff users (Ravi, Mira, Sam, Cara, Ana, Pat, Lena, Uma) + group
//      membership in each app instance group, so the staff apps accept them.
//
// The resulting org/env/hostname data is written to `.e2e-state.json` and read
// by every group. If any setup step has no API, that is a product gap to fix in
// the backend - never a reason to reach for SQL (DESIGN.md §9).

import { join } from 'node:path';
import { readdirSync, existsSync } from 'node:fs';
import {
  Personas,
  APP_SLUGS,
  RUN_ID,
  DOMAIN,
  orgDomain,
  treeRoot,
} from '../fixtures/testdata.js';
import {
  runCli,
  cliCall,
  cliDoSettled,
  cliCallSettled,
  cliSignIn,
  cliRefreshToken,
  assertCliOk,
  verticalInit,
  verticalEnroll,
} from '../fixtures/cli.js';
import { saveState } from '../fixtures/state.js';
import { logStep } from '../fixtures/log.js';

let done = false;

/** The service + app repo dirs, discovered on disk. */
function serv8RepoDirs(): string[] {
  // serv8-e2e/../ → the vertical group. Only a directory that carries a
  // `service-registration.json` is an enrollment fragment; the SDK, the site
  // and the sitestage snapshots have none and must be skipped (the CLI
  // refuses a directory with neither a fragment nor a legacy registry file).
  const groupRoot = join(treeRoot(), 'serv8');
  return readdirSync(groupRoot)
    .filter((d) => d.startsWith('serv8-') && d !== 'serv8-e2e')
    .map((d) => join(groupRoot, d))
    .filter((p) => existsSync(join(p, 'service-registration.json')));
}

export async function globalSetup(): Promise<void> {
  if (done) return;
  done = true;

  const dana = Personas.dana;
  const orgSlug = `serv8-${RUN_ID}`;
  const envSlug = 'prod';
  const staffEnvSlug = 'staff';

  // ── 1. CLI sign-in as Dana ─────────────────────────────────────────
  await cliSignIn(dana.email, dana.password);
  assertCliOk(await runCli(['whoami']), 'globalSetup: whoami after sign-in');

  // ── 2. Org + envs ──────────────────────────────────────────────────
  const declaredOrgDomain = orgDomain(orgSlug);

  let org = await cliDoSettled('sys', 'org', 'create', {
    display_name: `Serv8 E2E ${RUN_ID}`,
    name: orgSlug,
    slug: orgSlug,
    domain: declaredOrgDomain,
  });
  // A same-window re-run collides on the slug; reuse the existing org.
  if (org.exitCode !== 0 && /HTTP 409|already exists|Conflict/i.test(org.stderr + org.stdout)) {
    logStep(`[globalSetup] org ${orgSlug} exists (reusing)`);
    const listed = await runCli(['call', 'sys', 'GET', '/v1/o?limit=200']);
    const items = (listed.json as Array<{ id: string; slug?: string }>) ?? [];
    const existing = items.find((o) => o.slug === orgSlug);
    if (!existing) {
      throw new Error(`globalSetup: org ${orgSlug} conflicts but is not listed`);
    }
    org = { ...org, exitCode: 0, json: existing } as typeof org;
  }
  assertCliOk(org, 'globalSetup: create serv8 org');
  const orgId = (org.json as { id: string }).id;
  const resolvedOrgDomain =
    (org.json as { custom_domain?: string }).custom_domain ?? declaredOrgDomain;

  // Provisioning barrier: wait for the creator's access-model membership.
  assertCliOk(
    await cliCallSettled('sys', 'GET', `/v1/org/${orgId}`),
    'globalSetup: verify org (provisioning barrier)',
  );

  // ── 3. Vertical init + enroll - BEFORE the envs (order is load-bearing) ──
  //
  // `vertical init/enroll` seeds each service's Shield policy sets into the
  // SYSTEM env. Sys copies every `origin='platform'` set from the SYSTEM env
  // into a new tenant env at env creation (`seed_env_platform_policies_tx`,
  // called from `provision_env_access`). Create the envs FIRST and that copy
  // never runs, so Shield fails closed with `policy.no_set_for_env` on every
  // tenant request and the app shows "Could not load". Enroll, then create.
  const repos = serv8RepoDirs();
  logStep(`[globalSetup] vertical init/enroll over ${repos.length} repo dirs`);
  assertCliOk(await verticalInit(repos), 'globalSetup: vertical init');
  assertCliOk(await verticalEnroll(repos), 'globalSetup: vertical enroll');

  // ── 4. Tenant envs (find-or-create so a re-run converges) ──────────
  async function ensureEnv(
    slug: string,
    displayName: string,
    envType: 'staging' | 'production',
  ): Promise<string> {
    const existing = await cliCall('sys', 'GET', `/v1/e?org_id=${orgId}`);
    assertCliOk(existing, 'globalSetup: list envs for org');
    const eroot = existing.json as
      | { items?: Array<{ id: string; slug?: string; name?: string }> }
      | Array<{ id: string; slug?: string; name?: string }>;
    const eitems = Array.isArray(eroot) ? eroot : (eroot?.items ?? []);
    const hit = eitems.find((e) => (e.slug ?? e.name) === slug);
    if (hit) {
      logStep(`[globalSetup] env ${slug} exists (reusing ${hit.id})`);
      return hit.id;
    }
    const created = await cliDoSettled('sys', 'env', 'create', {
      org_id: orgId,
      display_name: displayName,
      name: slug,
      slug,
      env_type: envType,
    });
    assertCliOk(created, `globalSetup: create ${slug} env`);
    return (created.json as { id: string }).id;
  }

  const staffEnvId = await ensureEnv(staffEnvSlug, 'Staff', 'staging');
  const prodEnvId = await ensureEnv(envSlug, 'Production', 'production');

  assertCliOk(
    await cliCallSettled('sys', 'GET', `/v1/env/${prodEnvId}`),
    'globalSetup: verify prod env',
  );

  // Org + env creation granted Dana new scopes; refresh the token.
  await cliRefreshToken(dana.email, dana.password);

  // ── 4. Install the five app instances from the store ───────────────
  const listings = await cliCall('app', 'GET', '/v1/app/store/listings');
  assertCliOk(listings, 'globalSetup: list app store listings');
  const listingItems =
    ((listings.json as { items?: Array<{ id: string; app_slug: string }> }).items ??
      (listings.json as Array<{ id: string; app_slug: string }>)) ?? [];
  const listingId = (slug: string): string => {
    const hit = listingItems.find((l) => l.app_slug === slug);
    if (!hit) {
      throw new Error(
        `globalSetup: listing ${slug} not in store (${listingItems.length} listings) - ` +
          'did vertical enroll register the apps?',
      );
    }
    return hit.id;
  };

  const staffAuthUrl = `https://auth.${staffEnvSlug}.${resolvedOrgDomain}`;
  const instanceIds: Record<string, string> = {};
  const appHostnames: Record<string, string> = {};

  for (const [key, slug] of Object.entries(APP_SLUGS)) {
    const isStaffApp = key !== 'portal';
    const hostname = `${slug}.${envSlug}.${resolvedOrgDomain}`;

    // Find-or-install: a reused org already has its instances, and a second
    // `app setup` collides on `app_instances_hostname_key` (500). Resolve the
    // existing instance's id first and only install when it is absent.
    const existing = await cliCall(
      'sys',
      'GET',
      `/v1/app-instance/auth-mode?hostname=${encodeURIComponent(hostname)}`,
    );
    let instanceId =
      existing.exitCode === 0
        ? ((existing.json as { application_id?: string }).application_id ?? '')
        : '';

    if (!instanceId) {
      const body: Record<string, unknown> = {
        listing_id: listingId(slug),
        instance_name: `Serv8 ${key}`,
      };
      if (isStaffApp) body.auth_url = staffAuthUrl;
      const resp = await cliCall('app', 'POST', '/v1/app/setup', body, prodEnvId);
      if (
        resp.exitCode !== 0 &&
        !/duplicate key|already exists|conflict/i.test(resp.stderr + resp.stdout)
      ) {
        assertCliOk(resp, `globalSetup: install ${slug}`);
      }
      const again = await cliCall(
        'sys',
        'GET',
        `/v1/app-instance/auth-mode?hostname=${encodeURIComponent(hostname)}`,
      );
      assertCliOk(again, `globalSetup: auth-mode lookup for ${slug}`);
      instanceId =
        (again.json as { application_id?: string }).application_id ?? '';
      logStep(`[globalSetup] installed ${slug} → ${hostname}`);
    } else {
      logStep(`[globalSetup] ${slug} instance exists (${instanceId})`);
    }

    instanceIds[key] = instanceId;
    appHostnames[key] = hostname;
  }

  // ── 5. Staff users + group membership ──────────────────────────────
  // Staff users live in the org-scoped (staff) Auth env.
  // Each persona belongs to EVERY app they open in the suite, not just a
  // "home" app: the gate is per-instance (`sentin8:app:{instance_id}`), so a
  // user who signs in to Admin and then Desk must be in both instance groups.

  // ── 5. Staff users + group membership ──────────────────────────────
  // Staff users live in the org-scoped (staff) Auth env.
  //
  // Each persona belongs to EVERY app they open in the suite, not just a
  // "home" app: the gate is per-instance (`sentin8:app:{instance_id}`), so a
  // user who signs in to Admin and then Desk must be in both instance groups.
  const staffUsers: Array<{ key: string; persona: typeof Personas[keyof typeof Personas]; groups: string[] }> = [
    { key: 'ravi', persona: Personas.ravi, groups: ['sentin8:env:admins', 'admin'] },
    { key: 'mira', persona: Personas.mira, groups: ['sentin8:env:admins', 'admin', 'approvals'] },
    { key: 'sam', persona: Personas.sam, groups: ['desk', 'approvals'] },
    { key: 'cara', persona: Personas.cara, groups: ['approvals'] },
    { key: 'ana', persona: Personas.ana, groups: ['desk', 'approvals'] },
    { key: 'pat', persona: Personas.pat, groups: ['desk'] },
    { key: 'lena', persona: Personas.lena, groups: ['board'] },
    { key: 'uma', persona: Personas.uma, groups: ['admin'] },
  ];

  async function ensureGroupMember(groupName: string, userId: string, label: string): Promise<void> {
    const groups = await cliCall('auth', 'GET', '/v1/admin/groups', undefined, staffEnvId);
    assertCliOk(groups, `globalSetup: list groups (${label})`);
    const root = groups.json as
      | { groups?: Array<{ id: string; name: string }> }
      | Array<{ id: string; name: string }>;
    const items = Array.isArray(root) ? root : (root?.groups ?? []);
    let group = items.find((g) => g.name === groupName);
    if (!group) {
      const created = await cliCall('auth', 'POST', '/v1/admin/groups', { name: groupName }, staffEnvId);
      assertCliOk(created, `globalSetup: create group ${groupName}`);
      group = created.json as { id: string; name: string };
    }
    await cliCall('auth', 'POST', `/v1/admin/groups/${group.id}/members`, { user_id: userId }, staffEnvId);
    logStep(`[globalSetup] ${label}`);
  }

  // Find-or-create each staff identity: a reused org already has them, and a
  // second create returns 409. The list is `{ users: [...] }`.
  const existingUsers = await cliCall('auth', 'GET', '/v1/admin/users', undefined, staffEnvId);
  assertCliOk(existingUsers, 'globalSetup: list existing staff users');
  const userRoot = existingUsers.json as
    | { users?: Array<{ id: string; email: string }> }
    | Array<{ id: string; email: string }>;
  const existingList = Array.isArray(userRoot) ? userRoot : (userRoot?.users ?? []);
  const byEmail = new Map(existingList.map((u) => [u.email.toLowerCase(), u.id]));

  for (const { key, persona, groups } of staffUsers) {
    let userId = byEmail.get(persona.email.toLowerCase());

    if (!userId) {
      const created = await cliCall('auth', 'POST', '/v1/admin/users', {
        email: persona.email,
        first_name: persona.firstName,
        last_name: persona.lastName,
        password: persona.password,
        group_ids: [],
      }, staffEnvId);
      if (created.exitCode === 0 && created.json) {
        userId = (created.json as { id: string }).id;
        byEmail.set(persona.email.toLowerCase(), userId);
      } else if (/409|already exists|conflict/i.test(created.stderr + created.stdout)) {
        // Lost a creation race - re-list and take the id.
        const again = await cliCall('auth', 'GET', '/v1/admin/users', undefined, staffEnvId);
        assertCliOk(again, 'globalSetup: re-list staff users');
        const aroot = again.json as
          | { users?: Array<{ id: string; email: string }> }
          | Array<{ id: string; email: string }>;
        const alist = Array.isArray(aroot) ? aroot : (aroot?.users ?? []);
        userId = alist.find((u) => u.email.toLowerCase() === persona.email.toLowerCase())?.id;
        if (!userId) {
          throw new Error(`globalSetup: user ${persona.email} conflicts but is not listed`);
        }
      } else {
        assertCliOk(created, `globalSetup: create staff user ${key}`);
      }
    } else {
      logStep(`[globalSetup] staff user ${key} exists (${userId})`);
    }

    if (!userId) {
      throw new Error(`globalSetup: staff user ${persona.email} has no id`);
    }

    for (const g of groups) {
      if (g === 'sentin8:env:admins') {
        await ensureGroupMember(g, userId, `${key} → ${g}`);
        continue;
      }
      // App instance group: `sentin8:app:{instance_id}` (provisioned by setup).
      const instanceId = instanceIds[g];
      const groupName = instanceId
        ? `sentin8:app:${instanceId}`
        : `sentin8:app:serv8_${g}`;
      await ensureGroupMember(groupName, userId, `${key} → ${groupName}`);
    }
  }

  // ── Persist provisioning output for every group ────────────────────
  await saveState({
    runId: RUN_ID,
    domain: DOMAIN,
    orgId,
    orgDomain: resolvedOrgDomain,
    staffEnvId,
    prodEnvId,
    instanceIds,
    appHostnames,
    markers: { staffAuthUrl },
  });
  logStep(`[globalSetup] complete - state written (org=${orgSlug})`);
}

export default globalSetup;
