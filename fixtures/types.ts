// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Serv8:E2E
// SPDX-License-Identifier: Apache-2.0

// fixtures/types.ts - the wire shapes the protocol specs read.
//
// Only the fields a test asserts on are typed. These mirror the app models and
// the shipped OpenAPI schemas; a field is added here when a spec asserts on it,
// never speculatively, so the file stays an honest index of what the suite
// actually depends on.

export interface Ticket {
  id: string;
  ticket_type: string;
  state: string;
  title: string;
  body: string;
  requester_sub: string;
  priority: number | null;
  channel: string;
  service_level_id: string | null;
  commitment_rule_id: string | null;
  next_escalation_at: string | null;
  tto_passed: boolean;
  ttu_passed: boolean;
  ttr_passed: boolean;
  escalated: boolean;
  awaiting_approval: boolean;
  pending_total_minutes: number;
  clock_paused: boolean;
  opened_at: string;
}

export interface TicketMessage {
  seq: number;
  author_sub: string;
  author_kind: string;
  body: string;
  internal: boolean;
  at: string;
}

export interface Problem {
  id: string;
  title: string;
  state: string;
  occurrence_count: number;
  root_cause: string | null;
}

export interface KnownErrorCandidate {
  known_error_id: string;
  similarity: number;
  workaround: string;
}

export interface KnownErrorLookup {
  path: string;
  bounded: boolean;
  scanned: number;
  degraded_reason: string | null;
  candidates?: KnownErrorCandidate[];
  candidate?: KnownErrorCandidate;
}

export interface Ci {
  id: string;
  class: string;
  name: string;
  external_ref: string | null;
  lifecycle: string;
  catalogue_item_id: string | null;
  revision: number;
  pass_through: boolean;
}

export interface BlastRadius {
  root_ci: string;
  affected: string[];
  cmdb_revision: number;
  current_revision: number;
  stale: boolean;
  truncated: boolean;
  is_complete: boolean;
  is_split: boolean;
  max_depth: number;
  computed_at: string;
}

export interface DriftFinding {
  id: string;
  kind: string;
  external_ref: string | null;
  detail: string;
  state: string;
  created_at: string;
}

export interface Change {
  id: string;
  change_type: string;
  state: string;
  title: string;
  risk_level: string | null;
  item_id: string | null;
  radius_stale: boolean;
  radius_revision: number | null;
}

export interface SecurityCase {
  id: string;
  title: string;
  state: string;
  verdict: string | null;
  severity: string;
  analyst_sub: string | null;
}

export interface ParkedGate {
  id: string;
  action: string;
  agent_name: string;
  risk_class: string;
  record_ref: string;
  reason: string | null;
  candidate_group: string | null;
  claimed_by: string | null;
  delegated_to: string | null;
  at: string;
  due_at: string | null;
  minutes_to_due: number | null;
  overdue: boolean;
}

export interface ParkedSummary {
  parked: number;
  claimed: number;
  overdue: number;
}

export interface Process {
  id: string;
  code: string;
  name: string;
  parent_id: string | null;
  owner_sub: string | null;
  backup_sub: string | null;
}

export interface Binding {
  id: string;
  process_code: string;
  agent_name: string;
  autonomy: string;
  state: string;
  confidence_threshold_bp: number | null;
  spend_threshold: string | null;
  gated_risk_classes: string[];
}

export interface CoverageReport {
  owned: number;
  unowned: number;
  missing: number;
  without_backup: number;
  identity_reachable: boolean;
  processes: Array<{
    code: string;
    name: string;
    process_id: string;
    owner_sub: string | null;
    backup_sub: string | null;
    owner_named: boolean;
    backup_named: boolean;
    owner_missing: boolean;
  }>;
}

export interface AvailabilityTarget {
  id: string;
  item_id: string;
  target_pct: number;
  rto_minutes: number;
  rpo_minutes: number;
  tier: string;
}

export interface BreachRisk {
  ticket_id: string;
  metric: string;
  probability: number;
  reason: string | null;
}

export interface DrTest {
  id: string;
  item_id: string;
  state: string;
  evidence_ref: string | null;
  ran_at: string | null;
}

export interface Improvement {
  id: string;
  title: string;
  state: string;
  owner_sub: string;
  expected_benefit: string;
  realised_roi: number | null;
}

export interface Supplier {
  id: string;
  name: string;
  state: string;
  support_channel: string;
  has_credential: boolean;
}

export interface CatalogItem {
  id: string;
  code: string;
  name: string;
  lifecycle: string;
  owner_group: string | null;
  parent_id: string | null;
}

/** A generic `{ items: T[] }` or bare-array list envelope. */
export type ListEnvelope<T> = T[] | { items?: T[]; data?: T[] };

/** Unwrap either a bare array or a `{items|data}` envelope. */
export function unwrapList<T>(body: ListEnvelope<T> | unknown): T[] {
  if (Array.isArray(body)) return body as T[];
  if (body && typeof body === 'object') {
    const o = body as { items?: T[]; data?: T[] };
    return o.items ?? o.data ?? [];
  }
  return [];
}
