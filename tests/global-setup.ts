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

  // The engine's mandatory preflight, BEFORE any provisioning mutation:
  // no-backdoor scan (a spec must never reach a DB/DSN/raw port) and subtitle
  // coverage (every scenario states the business consequence of failing).
  // Both replaced this suite's local guard-no-backdoor.ts, which covered only
  // the first (engine DESIGN.md §5).
  const { assertNoBackdoor, assertSubtitles } = await import('@sentin8/e2e-engine/guards');
  const testsDir = join(process.cwd(), 'tests');
  assertNoBackdoor(testsDir);
  assertSubtitles(testsDir);

  const dana = Personas.dana;
  const orgSlug = `serv8-${RUN_ID}`;
  const envSlug = 'prod';
  const staffEnvSlug = 'staff';
  // Customer identities live in their OWN Auth env.
  //
  // A requester is not an employee: they are a person outside the organisation
  // who raises tickets through the Portal, and their directory life-cycle
  // (join, leave, password reset, MFA policy) belongs to the customer
  // relationship, not to staff onboarding. Sharing the staff population would
  // put customers beside the desk that triages their tickets, and every
  // staff-wide policy change would silently apply to them.
  //
  // So Portal is installed against `auth.requester.{org}` and the requester
  // personas are created there; Desk, Admin, Board and Approvals stay on
  // `auth.staff.{org}`.
  const requesterEnvSlug = 'requester';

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
  // The requester Auth env: a customer-identity plane, deliberately NOT the
  // staff one. `staging` mirrors the staff env's type - it is a non-production
  // authentication population.
  const requesterEnvId = await ensureEnv(requesterEnvSlug, 'Requester', 'staging');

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

  // Each app signs its people in against the Auth plane that OWNS them:
  //   staff apps -> auth.staff.{org}      (employees)
  //   Portal     -> auth.requester.{org}  (customers / requesters)
  //
  // This is passed for EVERY app, not only the staff ones. Leaving it off the
  // Portal left the instance with a NULL `auth_domain`, so the app fell back to
  // `https://auth.prod.{org}` - an Auth population where no requester account
  // exists - and every sign-in answered "Invalid email or password".
  const staffAuthUrl = `https://auth.${staffEnvSlug}.${resolvedOrgDomain}`;
  const requesterAuthUrl = `https://auth.${requesterEnvSlug}.${resolvedOrgDomain}`;
  const authUrlFor = (appKey: string): string =>
    appKey === 'portal' ? requesterAuthUrl : staffAuthUrl;
  const instanceIds: Record<string, string> = {};
  const appHostnames: Record<string, string> = {};

  for (const [key, slug] of Object.entries(APP_SLUGS)) {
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
        auth_url: authUrlFor(key),
      };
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

    // Converge the instance's Auth plane.
    //
    // `auth_url` is only honoured at INSTALL, and no API updates
    // `auth_domain` afterwards - so a reused org keeps whatever it was first
    // created with. For the Portal that was NULL, which resolves to
    // `auth.prod.{org}`: an Auth population where no requester account exists,
    // so every sign-in answered "Invalid email or password". The only way to
    // re-point it is to reinstall.
    //
    // Reinstalling ONLY when the domain is wrong keeps the steady state
    // cheap: a correct instance is left completely alone, and a run over a
    // reused org converges instead of inheriting stale wiring.
    if (instanceId) {
      const want = new URL(authUrlFor(key)).host;
      const mode = await cliCall(
        'sys',
        'GET',
        `/v1/app-instance/auth-mode?app_id=${encodeURIComponent(instanceId)}`,
      );
      const have =
        mode.exitCode === 0
          ? ((mode.json as { auth_domain?: string }).auth_domain ?? '')
          : '';
      if (have !== want) {
        logStep(
          `[globalSetup] ${slug}: auth_domain ${have || '(unset)'} -> ${want} ` +
            '(reinstalling, because auth_url is install-time only)',
        );
        const removed = await cliCall(
          'app',
          'POST',
          '/v1/admin/instances/uninstall',
          { instance_id: instanceId },
          prodEnvId,
        );
        if (removed.exitCode !== 0) {
          // NOT fatal: a fresh org installs with the right `auth_url` in the
          // first place, so this only affects an instance inherited from an
          // earlier run. Say so loudly rather than aborting provisioning for
          // the rest of the suite.
          logStep(
            `[globalSetup] WARNING ${slug}: could not re-point its Auth ` +
              `(${removed.stderr.trim().slice(0, 120)}); an inherited instance ` +
              'keeps its old auth_domain - use a fresh run-id to converge',
          );
          instanceId = instanceId; // leave it in place
        } else {
          instanceId = '';
        }
      }
    }

    if (!instanceId) {
      const resp = await cliCall(
        'app',
        'POST',
        '/v1/app/setup',
        {
          listing_id: listingId(slug),
          instance_name: `Serv8 ${key}`,
          auth_url: authUrlFor(key),
        },
        prodEnvId,
      );
      if (resp.exitCode !== 0) {
        assertCliOk(resp, `globalSetup: reinstall ${slug}`);
      }
      const again = await cliCall(
        'sys',
        'GET',
        `/v1/app-instance/auth-mode?hostname=${encodeURIComponent(hostname)}`,
      );
      assertCliOk(again, `globalSetup: auth-mode lookup after reinstall for ${slug}`);
      instanceId =
        (again.json as { application_id?: string }).application_id ?? '';
      logStep(`[globalSetup] reinstalled ${slug} -> ${authUrlFor(key)}`);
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
  // Every persona the suite drives, with the Auth env that OWNS the identity
  // and the app instances whose roles it needs.
  //
  //   env 'staff'      - employees. They reach Desk, Admin, Board, Approvals.
  //   env 'requester'  - customers. They reach the Portal only.
  //
  // The split is deliberate: a requester's directory life-cycle belongs to the
  // customer relationship, not to staff onboarding, so a staff policy change
  // must not silently reach customers (and vice versa).
  const personas: Array<{
    key: string;
    persona: (typeof Personas)[keyof typeof Personas];
    env: 'staff' | 'requester';
    groups: string[];
  }> = [
    { key: 'ravi', persona: Personas.ravi, env: 'staff', groups: ['sentin8:env:admins', 'admin'] },
    { key: 'mira', persona: Personas.mira, env: 'staff', groups: ['sentin8:env:admins', 'admin', 'approvals'] },
    { key: 'sam', persona: Personas.sam, env: 'staff', groups: ['desk', 'approvals'] },
    { key: 'cara', persona: Personas.cara, env: 'staff', groups: ['approvals'] },
    { key: 'ana', persona: Personas.ana, env: 'staff', groups: ['desk', 'approvals'] },
    { key: 'pat', persona: Personas.pat, env: 'staff', groups: ['desk'] },
    { key: 'lena', persona: Personas.lena, env: 'staff', groups: ['board'] },
    { key: 'uma', persona: Personas.uma, env: 'staff', groups: ['admin'] },
    // Requesters: people the ORGANISATION registered and granted the Portal's
    // instance role. Never self-registered - the Portal is the only requester-
    // facing app, and even there the account is opened for them.
    { key: 'eli', persona: Personas.eli, env: 'requester', groups: ['portal'] },
    { key: 'nia', persona: Personas.nia, env: 'requester', groups: ['portal'] },
  ];

  const envIdFor = (env: 'staff' | 'requester'): string =>
    env === 'staff' ? staffEnvId : requesterEnvId;

  /** Find-or-create a group in one Auth env. */
  async function groupIn(envId: string, name: string): Promise<string> {
    const groups = await cliCall('auth', 'GET', '/v1/admin/groups', undefined, envId);
    assertCliOk(groups, `globalSetup: list groups (${name})`);
    const root = groups.json as
      | { groups?: Array<{ id: string; name: string }> }
      | Array<{ id: string; name: string }>;
    const items = Array.isArray(root) ? root : (root?.groups ?? []);
    const hit = items.find((g) => g.name === name);
    if (hit) return hit.id;
    const created = await cliCall('auth', 'POST', '/v1/admin/groups', { name }, envId);
    assertCliOk(created, `globalSetup: create group ${name}`);
    return (created.json as { id: string; name: string }).id;
  }

  async function ensureGroupMember(
    envId: string,
    groupName: string,
    userId: string,
    label: string,
  ): Promise<void> {
    const groupId = await groupIn(envId, groupName);
    await cliCall('auth', 'POST', `/v1/admin/groups/${groupId}/members`, { user_id: userId }, envId);
    logStep(`[globalSetup] ${label}`);
  }

  /** Find-or-create one identity inside the env that owns it. */
  async function ensureUser(
    envId: string,
    key: string,
    persona: (typeof Personas)[keyof typeof Personas],
  ): Promise<string> {
    const list = async (): Promise<Map<string, string>> => {
      const res = await cliCall('auth', 'GET', '/v1/admin/users', undefined, envId);
      assertCliOk(res, 'globalSetup: list users');
      const root = res.json as
        | { users?: Array<{ id: string; email: string }> }
        | Array<{ id: string; email: string }>;
      const items = Array.isArray(root) ? root : (root?.users ?? []);
      return new Map(items.map((u) => [u.email.toLowerCase(), u.id]));
    };

    const byEmail = await list();
    const existing = byEmail.get(persona.email.toLowerCase());
    if (existing) {
      logStep(`[globalSetup] ${key} exists (${existing})`);
      return existing;
    }

    const created = await cliCall(
      'auth',
      'POST',
      '/v1/admin/users',
      {
        email: persona.email,
        first_name: persona.firstName,
        last_name: persona.lastName,
        password: persona.password,
        group_ids: [],
      },
      envId,
    );
    if (created.exitCode === 0 && created.json) {
      return (created.json as { id: string }).id;
    }
    // A creation race: re-list and take the id.
    if (/409|already exists|conflict/i.test(created.stderr + created.stdout)) {
      const again = await list();
      const id = again.get(persona.email.toLowerCase());
      if (id) return id;
      throw new Error(`globalSetup: user ${persona.email} conflicts but is not listed`);
    }
    assertCliOk(created, `globalSetup: create ${key}`);
    throw new Error(`globalSetup: ${key} was created but returned no id`);
  }

  for (const { key, persona, env, groups } of personas) {
    const envId = envIdFor(env);
    const userId = await ensureUser(envId, key, persona);

    for (const g of groups) {
      if (g === 'sentin8:env:admins') {
        await ensureGroupMember(envId, g, userId, `${key} → ${g}`);
        continue;
      }
      // App instance group: `sentin8:app:{instance_id}` (provisioned by setup).
      const instanceId = instanceIds[g];
      const groupName = instanceId
        ? `sentin8:app:${instanceId}`
        : `sentin8:app:serv8_${g}`;
      await ensureGroupMember(envId, groupName, userId, `${key} → ${groupName}`);
    }
  }

  // ── Persist provisioning output for every group ────────────────────
  await saveState({
    runId: RUN_ID,
    domain: DOMAIN,
    orgId,
    orgDomain: resolvedOrgDomain,
    staffEnvId,
    requesterEnvId,
    prodEnvId,
    instanceIds,
    appHostnames,
    markers: { staffAuthUrl, requesterAuthUrl },
  });
  logStep(`[globalSetup] complete - state written (org=${orgSlug})`);
}

export default globalSetup;
