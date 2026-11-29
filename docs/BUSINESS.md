# serv8-e2e - Business Requirements & Value

> Audience: product owners, QA leads, auditors, and anyone evaluating what the
> serv8 end-to-end suite **guarantees to the business**.

## 1. Business Purpose

- **Prove the vertical works as a whole.** The services and apps are tested in
  isolation; this suite proves they compose into the fourteen FitSM processes a
  person actually runs.
- **Prove the governance claim end to end.** "Every agent is bound to a named
  human owner, promoted one rung, and gated before a risky write" is a claim
  about a chain of components. This suite proves the chain holds through real
  flows, not through a mock.
- **Prove isolation.** No record, report, calendar, or agent authority crosses an
  environment by accident - proven from the outside, the way an auditor sees it.
- **Prove manual survival.** With automation off, a human can still work the
  process; the system degrades the automation, never the record.

## 2. What a green run means

| Guarantee | Proven by |
|---|---|
| The vertical comes up from nothing through the real lifecycle | Group A |
| Every ticket resolves a commitment the catalogue defined | Groups B, C |
| A parked gate stops the write until a human decides | Group C, K |
| An agent cannot approve its own action | Groups F, G |
| A known workaround reaches triage and self-service | Group D |
| Blast radius is honest about being bounded | Group E |
| Containment is proposed by one person and approved by another | Group G |
| The board shows the service's number, never its own | Group H |
| Every process has a resolvable human owner | Group K |
| The MCP surface is off, allowlisted, and gated | Group L |
| Environments do not cross | Group M |
| Every agent decision is reconstructable | Group N |
| Humans work the process with automation off | Groups O, S |
| No test ever reached the database | `scripts/guard-no-backdoor.ts` |

## 3. Requirements

| ID | Requirement |
|---|---|
| BR-E2E-01 | The suite proves every service (11) and every app (5) through real flows |
| BR-E2E-02 | Every permission is acquired through the UI or CLI, never seeded by SQL |
| BR-E2E-03 | No spec reaches a database, a DSN, or a raw service port (guard-enforced) |
| BR-E2E-04 | Every target URL derives from `SENTIN8_DOMAIN` |
| BR-E2E-05 | A missing precondition fails loudly, never skips silently |
| BR-E2E-06 | The suite is run-scoped and re-runnable without a reset |
| BR-E2E-07 | Each scenario maps to the business requirement it proves (`SCENARIOS.md` §5) |
| BR-E2E-08 | The governance invariants (owner, ladder, gate, isolation) are proven end to end |

## 4. Coverage

The scenario catalogue (`docs/SCENARIOS.md`) covers all 14 FitSM process codes
across the 11 services and all 5 apps. Its §5 matrix traces each BR-* to the
scenarios that prove it, so an auditor reads one table and sees the whole claim.

## 5. Success Criteria

| KPI | Target |
|---|---|
| Services exercised | 11 of 11 |
| Apps exercised | 5 of 5 |
| BRs with at least one E2E scenario | 100 percent |
| Specs that reach past the UI/BFF proxy | zero |
| Governance invariants proven end to end | 100 percent |
