// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Serv8:E2E
// SPDX-License-Identifier: Apache-2.0

// fixtures/state.ts - cross-group state shared via `.e2e-state.json`.
//
// The suite is serial: later groups read records earlier groups produced. That
// hand-off lives here - an id, a hostname, a decision - never a shared database
// cursor and never a hardcoded id. `globalSetup` writes the provisioning
// output; each group appends what it creates.

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { logStep } from './log.js';

const STATE_PATH = join(process.cwd(), '.e2e-state.json');

/** Everything the groups hand to each other. Every field is optional so a
 *  group can read only what it needs and fail loudly when its precondition is
 *  missing (docs/SCENARIOS.md §8). */
export interface E2EState {
  runId?: string;
  domain?: string;

  // Group A - provisioning
  orgId?: string;
  orgDomain?: string;
  staffEnvId?: string;
  /** The Auth env that owns CUSTOMER identities (Portal requesters). */
  requesterEnvId?: string;
  prodEnvId?: string;
  instanceIds?: Record<string, string>;
  appHostnames?: Record<string, string>;

  // Group B - catalogue
  catalogItemId?: string;
  catalogItemCode?: string;
  serviceLevelId?: string;
  calendarId?: string;

  // Group C - tickets
  incidentId?: string;
  requestId?: string;
  parkedGateId?: string;
  ticketIds?: string[];

  // Group D - problem / KEDB
  problemId?: string;
  knownErrorId?: string;
  clusterId?: string;

  // Group E - cmdb
  ciIds?: string[];
  rootCiId?: string;

  // Group F - change / release
  changeId?: string;
  releaseId?: string;
  deploymentId?: string;

  // Group G - security
  securityCaseId?: string;
  containmentId?: string;

  // Group H - ops
  reportId?: string;

  // Group I - supplier / customer
  supplierId?: string;
  contractId?: string;
  customerId?: string;

  // Group J - improvement
  improvementId?: string;
  findingId?: string;

  // Group K - governance
  bindingId?: string;
  processCode?: string;

  // Group M - second environment
  stagingEnvId?: string;
  stagingOrgDomain?: string;

  // Group Q - promotion
  exportedDocPath?: string;

  // Any per-scenario markers a group wants to leave for a later assertion.
  markers?: Record<string, string>;
}

let cached: E2EState | null = null;

/** Read the state file (empty object when it does not exist yet). */
export async function loadState(): Promise<E2EState> {
  if (cached) return cached;
  try {
    const raw = await readFile(STATE_PATH, 'utf-8');
    cached = JSON.parse(raw) as E2EState;
  } catch {
    cached = {};
  }
  return cached;
}

/** Replace the state file wholesale. */
export async function saveState(state: E2EState): Promise<void> {
  cached = state;
  await mkdir(dirname(STATE_PATH), { recursive: true });
  await writeFile(STATE_PATH, JSON.stringify(state, null, 2));
}

/** Merge a partial update into the state file and return the merged result. */
export async function updateState(partial: Partial<E2EState>): Promise<E2EState> {
  const current = await loadState();
  const merged: E2EState = { ...current, ...partial };
  // Merge the two map fields rather than replacing them, so a later group does
  // not wipe the app hostnames the provisioning group wrote.
  if (current.instanceIds || partial.instanceIds) {
    merged.instanceIds = { ...current.instanceIds, ...partial.instanceIds };
  }
  if (current.appHostnames || partial.appHostnames) {
    merged.appHostnames = { ...current.appHostnames, ...partial.appHostnames };
  }
  if (current.markers || partial.markers) {
    merged.markers = { ...current.markers, ...partial.markers };
  }
  await saveState(merged);
  return merged;
}

/** Wipe the state file (used only by a local reset, never mid-run). */
export async function resetState(): Promise<void> {
  cached = {};
  await saveState({});
}

/**
 * Require a state field, failing loudly when a prior group did not produce it.
 * A silent skip hides a broken chain; a loud throw names the missing link.
 */
export function requireState<K extends keyof E2EState>(
  state: E2EState,
  key: K,
  producer: string,
): NonNullable<E2EState[K]> {
  const value = state[key];
  if (value === undefined || value === null || value === '') {
    throw new Error(
      `state.${String(key)} is missing - ${producer} must run and succeed first ` +
        `(docs/SCENARIOS.md §7).`,
    );
  }
  logStep(`[state] using ${String(key)} from ${producer}`);
  return value as NonNullable<E2EState[K]>;
}
