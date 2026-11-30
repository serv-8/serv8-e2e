// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Serv8:E2E
// SPDX-License-Identifier: Apache-2.0

// fixtures/subtitles.ts - one line per scenario: the PROPERTY it defends.
//
// This is the single source of truth for two consumers:
//
//   * the on-page overlay (fixtures/observer.ts), which shows it as the
//     card's "story" while the browser walks the scenario, and
//   * the specs' own `// SUBTITLE:` headers, which a reader scanning a file
//     sees above each `test(...)`.
//
// A subtitle states the invariant, not a restatement of the title: "a gated
// resolve never silently applies" rather than "test the gated resolve". If a
// scenario's intent changes, this map and the header must change with it.

/** scenario id (as it appears before the colon in a test title) -> property. */
export const SUBTITLES: Record<string, string> = {
  // ── A: provisioning ────────────────────────────────────────────────
  'S-A-03b':
    'Every serv8 app is installed and visible in the store, so the suite has five real apps to drive.',
  'S-A-06':
    'Each service answers its own health probe - a misrouted host would answer for a different service.',
  'S-A-07':
    'Each app boots with a resolvable runtime context; without it the shell renders "Could not load".',
  'S-A-04/S-A-05':
    'The agent schema itself refuses an ownerless binding and a machine-subject owner - governance in storage, not in a UI toggle.',

  // ── B: catalogue ───────────────────────────────────────────────────
  'S-B-01/S-B-02':
    'A catalogue item moves draft -> live through the definition plane, and only a live item is requestable.',
  'S-B-03/S-B-04':
    'A commitment target is a plane keyed by metric x priority and replaced wholesale - never patched pairwise.',
  'S-B-05':
    'The same metric at two priorities carries two different targets, proving it is a plane and not one pair.',
  'S-B-06':
    'A calendar stores weekday segments, holidays and a timezone, which is what makes a clock computable.',
  'S-B-07/S-B-08':
    'Retirement is refused while references exist, and a retired item disappears from what a requester may ask for.',

  // ── C: ticket lifecycle ────────────────────────────────────────────
  'S-C-01':
    'A registered requester raises an incident through the Portal, and it lands on the desk queue.',
  'S-C-02':
    'A resubmitted intake does not open a second ticket - the idempotency key is the contract.',
  'S-C-03/S-C-05':
    'Triage moves the ticket forward and the record carries all three clocks (TTO, TTU, TTR).',
  'S-C-04':
    'Triage stamps which selection rule chose the commitment, so the choice is auditable later.',
  'S-C-06/S-C-07':
    'Waiting on the customer pauses the clock, and the paused interval is folded out of elapsed time.',
  'S-C-08':
    'A missed promise shows as a breach - the breach flag is the union of the three passed flags.',
  'S-C-09/S-C-10':
    'A gated resolve never silently applies: it parks for approval or is refused, and the record stays put until a verdict exists.',
  'S-C-11':
    'The state machine is closed - a resolve before close, or one without a code, is refused.',
  'S-C-12':
    'A requester sees their own thread; an internal note never leaks to the customer.',

  // ── D: problem / KEDB ──────────────────────────────────────────────
  'S-D-01':
    'Closing tickets with the same symptom clusters them, which is the raw material for a problem.',
  'S-D-02':
    'A cluster becomes a problem only on an explicit human decision, reported as such.',
  'S-D-03':
    'Confirming a problem records its root cause; a problem without one is not confirmed.',
  'S-D-04': 'Publishing a known error names the manager accountable for it.',
  'S-D-05/S-D-06':
    'The desk and the portal both reach the same workaround through the governed lookup.',
  'S-D-07':
    'A bounded lookup says it is bounded, so a partial answer is never mistaken for a complete one.',
  'S-D-08':
    'An unpublished known error is not matchable - unreviewed content never reaches a requester.',

  // ── E: CMDB ────────────────────────────────────────────────────────
  'S-E-01':
    'A configuration item can be registered for every declared class, giving the estate a typed inventory.',
  'S-E-02':
    'Edges carry an end discriminator, so a dependency and a reverse dependency are distinguishable.',
  'S-E-03/S-E-04':
    'Blast radius reports both is_complete and is_split - the honest-shape flags, not just a node list.',
  'S-E-05':
    'A radius computed against an old graph shows both revisions, so staleness is visible rather than implied.',
  'S-E-06':
    'A deep traversal is bounded and reports truncated, never silently returning a partial graph as whole.',
  'S-E-07':
    'Discovery flags an asset nobody authorised, which is the point of reconciling against the source of truth.',
  'S-E-08':
    'A drift finding is reconciled by a human and the decision is recorded, not auto-applied.',

  // ── F: change / release ────────────────────────────────────────────
  'S-F-01':
    'A standard change at low risk auto-approves - the classification, not a person, decides.',
  'S-F-02':
    'A normal change routes to CAB, so a routine-looking label cannot bypass the board.',
  'S-F-03/S-F-04':
    'Submitting a change stamps the CMDB revision it was assessed against, which is what later staleness is measured from.',
  'S-F-05':
    'An approval is refused when the assessment radius revision is stale - never approved blind.',
  'S-F-06':
    'An agent never approves the change it proposed, whatever autonomy it holds.',
  'S-F-07':
    'A deployment must name an approved change; there is no unbacked release path.',
  'S-F-08':
    'Post-deploy health passing moves the change to deployed - the outcome is recorded, not assumed.',
  'S-F-09':
    'Post-deploy health failing has a defined consequence (rollback or incident), never a silent success.',

  // ── G: security ────────────────────────────────────────────────────
  'S-G-01':
    'A security signal opens a case, which is the unit a human then investigates.',
  'S-G-02':
    'Confirming a case records that a human accepted it as real, separating detection from judgement.',
  'S-G-03/S-G-04':
    'Containment is proposed and never applied; the proposer cannot approve her own action.',
  'S-G-05':
    'A second person can approve the containment, and the approval records them - not the proposer.',
  'S-G-06':
    'A revoked token appears in the revocation register, reviewable independently of the case.',
  'S-G-07':
    'Marking a case a duplicate requires naming what it duplicates, so false-positive rates stay countable.',

  // ── H: operations ──────────────────────────────────────────────────
  'S-H-01':
    'Availability targets carry RTO and RPO, because "available" without a recovery bound is unfalsifiable.',
  'S-H-02':
    'A DR test cannot pass without evidence - an unevidenced recovery is not a recovery.',
  'S-H-03':
    'A DR result is recorded on the board, so the outcome is visible to the accountable owner.',
  'S-H-04/S-H-05':
    'A capacity forecast appears and a human decides it; the model proposes, the owner commits.',
  'S-H-06':
    'The breach watch shows a per-ticket probability, so triage can act before a promise is missed.',
  'S-H-07':
    'The board shows the service number verbatim - the same figure the rest of the platform reports.',
  'S-H-08':
    'A report is produced for a period, closing the loop between targets and what actually happened.',

  // ── I: supplier / customer ─────────────────────────────────────────
  'S-I-01':
    'A supplier is registered with its support channel, which is how the desk actually reaches them.',
  'S-I-02':
    'An underpinning contract links a supplier to the catalogue item it supports, so the SLA has a backer.',
  'S-I-03':
    'A vendor ticket bridges a supplier and an incident, keeping the external wait visible internally.',
  'S-I-04':
    'A customer group carries its own contacts and preferences, separate from internal users.',
  'S-I-05':
    'A communication preference must name a lawful basis - consent is recorded, not assumed.',
  'S-I-06':
    'Post-ticket feedback records sentiment against the ticket, closing the requester side of the loop.',

  // ── J: improvement ─────────────────────────────────────────────────
  'S-J-01':
    'An improvement carries an owner and an expected benefit, so it is accountable and falsifiable.',
  'S-J-02':
    'An improvement cannot omit its owner or benefit - the register refuses an unownable entry.',
  'S-J-03':
    'The scan surfaces candidates from human-resolved tickets, which is where automation failed.',
  'S-J-04':
    'A finding is promoted into an improvement by a human, keeping the register curated rather than automatic.',
  'S-J-05':
    'Completing an improvement records realised ROI, so the promise is compared with the outcome.',

  // ── K: governance ──────────────────────────────────────────────────
  'S-K-01':
    'The seeded register holds all fourteen FitSM processes, so governance has a complete vocabulary.',
  'S-K-02':
    'Owner coverage resolves an owner per process and reports the gaps - coverage is measured, not claimed.',
  'S-K-03': 'An owner must be a human; a machine workload is refused as an accountable party.',
  'S-K-04':
    'A new binding is born at shadow regardless of what the caller asked for - there is no create-time autonomy.',
  'S-K-05':
    'A shadow binding holds read scopes only, so "shadow" is enforced by capability, not by a UI toggle.',
  'S-K-06/S-K-07':
    'Promotion moves exactly one rung and never skips - the ladder is climbed, not jumped.',
  'S-K-08':
    'Demotion moves any number of rungs down immediately, because reducing authority needs no ceremony.',
  'S-K-09':
    'Suspending a binding blocks every write it might attempt, which is the fail-safe direction.',
  'S-K-10':
    'A missing confidence parks rather than allows - absence of evidence is never evidence of safety.',

  // ── L: MCP ─────────────────────────────────────────────────────────
  'S-L-01':
    'The MCP listener is off until enabled per environment, and when off it answers 503 - a refusal a client can tell apart from a bad request.',
  'S-L-02':
    'tools/list returns the declared tool set, so the surface is explicit rather than discoverable by guessing.',
  'S-L-03':
    'A read tool returns real data through the owner own query - the adapter never mints its own path.',
  'S-L-04':
    'A write tool is gated exactly like any other write, so the tool surface cannot bypass governance.',
  'S-L-05': 'A host outside the declared allowlist is refused, which closes DNS rebinding.',
  'S-L-06':
    'The MCP process holds no tables; a stateful tool calls the owning service, keeping one data path.',

  // ── M: multitenancy ────────────────────────────────────────────────
  'S-M-01/M-03':
    'A second environment is created through the same provisioning path and holds none of the first records.',
  'S-M-02':
    'A cross-tenant read returns zero rows - isolation is enforced in storage, not filtered in a UI.',
  'S-M-04':
    'Agent authority does not travel between environments; a binding is scoped to one env.',
  'S-M-05':
    'Calendars are per-environment, so "default" in one is not "default" in another.',
  'S-M-06':
    'A cross-environment fan-out reports each environment per row, never one merged view.',
  'S-M-07':
    'A token names exactly one environment - the host decides the tenant, not a query parameter.',

  // ── N: events / audit ──────────────────────────────────────────────
  'S-N-01':
    'Intake publishes an event a consumer can act from, so the pipeline is real rather than synchronous-only.',
  'S-N-02':
    'A ticket resolution reaches the problem consumer, which is how clustering learns about closed tickets.',
  'S-N-03':
    'A gate decision is in the audit journal, so a park or refusal is reviewable after the fact.',
  'S-N-04':
    'An agent-originated change correlates run -> record, so machine action is traceable end to end.',
  'S-N-05':
    'A run with no decision record is treated as a defect - an unrecorded machine action is not acceptable.',
  'S-N-06':
    'The event name matches its declared family, so a consumer subscription is trustworthy.',

  // ── O: failure / degradation ───────────────────────────────────────
  'S-O-01':
    'With the AI plane stopped, a human completes triage - automation is an accelerator, not a dependency.',
  'S-O-02':
    'Denormalised fields show a staleness marker, so a cached value is never presented as live.',
  'S-O-03':
    'An unknown instance host fails closed rather than defaulting to some other tenant.',
  'S-O-04':
    'A refused read names the missing scope, turning a 403 into something an operator can act on.',
  'S-O-05':
    'One failing panel shows a retry while the others render - a partial outage is not a dead page.',
  'S-O-06':
    'A gate that cannot be evaluated parks the write, because "could not check" must never mean "allowed".',
  'S-O-07':
    'Outbox lag is visible on the health surface, so a stalled publisher is observable rather than silent.',

  // ── P: app contracts ───────────────────────────────────────────────
  'S-P-01': 'Desk renders actions from the record state, not from the viewer role.',
  'S-P-02':
    'Desk shows the blast-radius honesty flags, so an incomplete graph is disclosed to the person deciding.',
  'S-P-03':
    'The Portal excludes a retired item, so a requester cannot ask for what has been withdrawn.',
  'S-P-04':
    'Admin offers Promote only below the top rung, making the ceiling visible before it is hit.',
  'S-P-05':
    'Approvals requires a note to refuse, so a refusal carries a reason a proposer can act on.',
  'S-P-06':
    'Board shows the service number verbatim - the same figure the platform reports elsewhere.',

  // ── Q: promotion ───────────────────────────────────────────────────
  'S-Q-01':
    'A catalogue exports as a portable document, which is what makes promotion between environments possible.',
  'S-Q-02':
    'Import creates new rows and reports the counts, so an operator sees what a promotion did.',
  'S-Q-03':
    'Import never shares a row and never rewrites env_id - the target environment stays the owner of its data.',
  'S-Q-04':
    'Import is idempotent on a re-run, so a retried promotion cannot duplicate the catalogue.',

  // ── R: validation ──────────────────────────────────────────────────
  'S-R-01':
    'A validation rule is declared per resource kind, so constraints live with the shape they constrain.',
  'S-R-02':
    'The projection shows the field effect, so a client can render the rule without re-deriving it.',
  'S-R-03':
    'A submission that skips the form is still constrained - validation is enforced server-side.',
  'S-R-04':
    'The same rule applies to an agent tool call, so automation meets the identical constraint.',
  'S-R-05':
    'An invalid criterion is refused at declaration, so a broken rule cannot be stored and later trusted.',

  // ── S: manual mode ─────────────────────────────────────────────────
  'S-S-01': 'Triage works with the AI plane off, keeping the core process human-operable.',
  'S-S-02': 'Change approval works with Flow off, so the CAB does not depend on the workflow engine.',
  'S-S-03':
    'Reporting shows the last computed value with a marker, disclosing that it is stale rather than pretending it is live.',
  'S-S-04':
    'Re-enabling automation resumes without replaying writes, so turning it back on does not duplicate work.',
};

/**
 * The scenario id from a test title: `S-C-01: Eli raises…` -> `S-C-01`.
 *
 * Combined ids (`S-C-09/S-C-10: …`) come back whole, which is how the map is
 * keyed.
 */
export function scenarioIdOf(title: string): string {
  const head = title.split(':')[0]?.trim() ?? title;
  return head;
}

/** The subtitle for a title, or a neutral fallback. */
export function subtitleFor(title: string): string {
  const id = scenarioIdOf(title);
  return (
    SUBTITLES[id] ??
    SUBTITLES[id.split('/')[0] ?? ''] ??
    'This scenario asserts the behaviour its title names.'
  );
}
