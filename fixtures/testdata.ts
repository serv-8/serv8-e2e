// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Serv8:E2E
// SPDX-License-Identifier: Apache-2.0

// fixtures/testdata.ts - shared test data (URL derivation, personas, hostnames).
//
// Everything is TENANT-ORG/ENV-first: this suite drives the five serv8 apps and
// their tenant auth hosts. Every URL is one of:
//
//   app runtime      https://{app-slug}.{env-slug}.{org-domain}
//   BFF proxy        https://bff8.{app-slug}.{env-slug}.{org-domain}
//   tenant auth      https://auth.{org-domain}
//   staff auth env   https://auth.{env-slug}.{org-domain}
//
// There is deliberately no hardcoded hostname literal: every target derives
// from SENTIN8_DOMAIN (DESIGN.md §9 - a hostname literal in a spec is a defect).

import { platformDomain } from './env.js';

/** Re-exported so a spec that imports only from testdata still resolves the
 *  tree root (contracts.ts reads committed specs relative to it). */
export { treeRoot } from './env.js';

/** Sentin8 platform root domain (from the tree-root `.env`). */
export const DOMAIN = platformDomain();

// ── Run isolation ─────────────────────────────────────────────────────
// A fresh run id per invocation so a re-run never collides and never resets.
//
// CRITICAL: the id MUST be identical across processes. Playwright runs
// globalSetup in the main process and each spec in a worker process; a bare
// `Date.now()` at module load gives each process a DIFFERENT id, so the setup
// creates `mira.<A>@…` while the worker signs in as `mira.<B>@…` - "invalid
// email or password" against a user that never existed. The id is therefore
// persisted to a small file the first time it is computed, and every later
// process reads that same value.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

const RUN_ID_FILE = join(process.cwd(), '.tmp', 'run-id');

function resolveRunId(): string {
  try {
    const existing = readFileSync(RUN_ID_FILE, 'utf-8').trim();
    if (existing) return existing;
  } catch {
    // no file yet - this is the first process, compute below
  }
  const id = Date.now().toString().slice(-8);
  try {
    mkdirSync(dirname(RUN_ID_FILE), { recursive: true });
    writeFileSync(RUN_ID_FILE, id);
  } catch {
    // best-effort; a read-only FS still yields a usable in-process id
  }
  return id;
}

export const RUN_ID = resolveRunId();

/** Append the run id to a base name so every created record is run-scoped. */
export function withRunID(base: string): string {
  return `${base}${RUN_ID}`;
}

// ── Tenant org/env URL helpers ────────────────────────────────────────

/** Tenant org domain: `{org-slug}.{SENTIN8_DOMAIN}`. */
export function orgDomain(orgSlug: string, domain: string = DOMAIN): string {
  return `${orgSlug}.${domain}`;
}

/** Tenant auth URL for an org: `https://auth.{org-domain}` (customer journeys). */
export function tenantAuthURL(orgDomainOrSlug: string): string {
  const d = orgDomainOrSlug.includes('.')
    ? orgDomainOrSlug
    : orgDomain(orgDomainOrSlug);
  return `https://auth.${d}`;
}

/** Staff auth env URL: `https://auth.{env-slug}.{org-domain}` (staff journeys). */
export function staffAuthURL(orgDomainOrSlug: string, envSlug = 'staff'): string {
  const d = orgDomainOrSlug.includes('.')
    ? orgDomainOrSlug
    : orgDomain(orgDomainOrSlug);
  return `https://auth.${envSlug}.${d}`;
}

/** App runtime URL: `https://{app-slug}.{env-slug}.{org-domain}`. */
export function tenantAppURL(
  orgDomainOrSlug: string,
  envSlug: string,
  appSlug: string,
): string {
  const d = orgDomainOrSlug.includes('.')
    ? orgDomainOrSlug
    : orgDomain(orgDomainOrSlug);
  return `https://${appSlug}.${envSlug}.${d}`;
}

/** BFF proxy URL: `https://bff8.{app-slug}.{env-slug}.{org-domain}`. */
export function tenantBff8URL(
  orgDomainOrSlug: string,
  envSlug: string,
  appSlug: string,
): string {
  const d = orgDomainOrSlug.includes('.')
    ? orgDomainOrSlug
    : orgDomain(orgDomainOrSlug);
  return `https://bff8.${appSlug}.${envSlug}.${d}`;
}

/** Vertical service URL (system env): `https://{subdomain}.ops.sys.{DOMAIN}`. */
export function verticalServiceURL(service: string, domain: string = DOMAIN): string {
  return `https://${service}.ops.sys.${domain}`;
}

/** The platform Auth host the CLI's device flow talks to. */
export const Auth8URL = `https://auth.ops.sys.${DOMAIN}`;

// ── serv8 hostnames ───────────────────────────────────────────────────
// The five app slugs (from each app's service-registration.json `apps[]`).
export const APP_SLUGS = {
  desk: 'serv8-desk',
  portal: 'serv8-portal',
  admin: 'serv8-admin',
  board: 'serv8-board',
  approvals: 'serv8-approvals',
} as const;

// The eleven services, keyed by their enrolled leaf (the BFF proxy segment is
// the leaf WITHOUT the vertical prefix: `serv8-ticket` → `ticket`).
export const SERVICE_LEAVES = [
  'agent',
  'catalog',
  'ticket',
  'problem',
  'cmdb',
  'change',
  'secops',
  'ops',
  'supplier',
  'csi',
  'mcp',
] as const;

export type ServiceLeaf = (typeof SERVICE_LEAVES)[number];

// ── Personas ──────────────────────────────────────────────────────────

export interface Persona {
  key: string;
  firstName: string;
  lastName: string;
  email: string;
  password: string;
  role: string;
}

const PASSWORD = 'Serv8!e2e-Passw0rd';

function persona(
  key: string,
  firstName: string,
  lastName: string,
  role: string,
): Persona {
  return {
    key,
    firstName,
    lastName,
    email: withRunID(`${key}.`) + '@example.test',
    password: PASSWORD,
    role,
  };
}

/**
 * The identities the suite creates through real flows (docs/SCENARIOS.md §2).
 * Email local-parts are run-scoped so a re-run never collides.
 */
export const Personas = {
  /** Platform operator - provisions the org, envs, vertical, app instances. */
  dana: persona('dana', 'Dana', 'Operator', 'platform operator'),
  /** Org administrator - installs apps, grants group membership. */
  ravi: persona('ravi', 'Ravi', 'Admin', 'org administrator'),
  /** Process owner - owns processes, promotes agents, decides gates. */
  mira: persona('mira', 'Mira', 'Owner', 'process owner'),
  /** Service desk agent - works the queue. */
  sam: persona('sam', 'Sam', 'Desk', 'service desk agent'),
  /** CAB member - decides change gates. */
  cara: persona('cara', 'Cara', 'Cab', 'cab member'),
  /** Security analyst - confirms cases, proposes containment. */
  ana: persona('ana', 'Ana', 'Sec', 'security analyst'),
  /** Configuration manager - reconciles drift, computes blast radius. */
  pat: persona('pat', 'Pat', 'Cfg', 'configuration manager'),
  /** Capacity/availability owner - sets targets, decides forecasts, DR. */
  lena: persona('lena', 'Lena', 'Ops', 'capacity owner'),
  /** Continual improvement lead - owns the improvement register. */
  uma: persona('uma', 'Uma', 'Csi', 'improvement lead'),
  /** Requester - raises and tracks tickets. */
  eli: persona('eli', 'Eli', 'Requester', 'customer'),
  /** Second requester - proves own-record isolation. */
  nia: persona('nia', 'Nia', 'Requester', 'customer'),
} as const;

export type PersonaKey = keyof typeof Personas;

// ── Governance vocabulary ─────────────────────────────────────────────

/** The four-rung autonomy ladder (`agent` contracts). */
export const AUTONOMY_LADDER = [
  'shadow',
  'advise',
  'execute_gated',
  'execute_auto',
] as const;

/** The seeded risk classes (`agent` contracts). */
export const RISK_CLASSES = [
  'read',
  'write',
  'financial',
  'production',
  'identity',
  'security',
] as const;

/** The fourteen FitSM process codes the register must seed. */
export const FITS_M_PROCESSES = [
  'SPM',
  'SLM',
  'SRM',
  'SACM',
  'CAPM',
  'ISRM',
  'SUPP',
  'CRM',
  'ISM',
  'CHM',
  'REL',
  'CSI',
] as const;

/** The CI classes (`cmdb` contracts). */
export const CI_CLASSES = [
  'server',
  'application',
  'api',
  'database',
  'network',
  'service',
] as const;

/** The ticket states (`ticket` contracts). */
export const TICKET_STATES = [
  'new',
  'triaged',
  'in_progress',
  'awaiting_customer',
  'pending_change',
  'resolved',
  'closed',
  'rejected',
  'major',
  'awaiting_approval',
] as const;
