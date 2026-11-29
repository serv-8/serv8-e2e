# serv8-e2e - Scenario Catalogue

> The complete set of end-to-end scenarios for the serv8 vertical. Every
> scenario is one test in the suite; every one drives the UI and the BFF proxy
> only. This file is the contract: a scenario is written here before it is
> coded, and a scenario that cannot pass through the UI/API is a product gap to
> fix in the backend, never a reason to reach for SQL (`DESIGN.md` §9).

## 1. What this suite is, and is not

**It is** the top layer of the serv8 test pyramid: real users, real browsers,
real BFF-proxied HTTP, against a booted fleet. It proves that the eleven
services and five apps compose into the fourteen FitSM processes - not that any
one of them works in isolation (that is each service's `tests/`).

**It is not** a place to test business math. A blast-radius traversal, a
breach-probability formula, or a state-machine transition matrix is a unit or
integration test, because a browser cannot enumerate the edge cases a property
test can. The E2E layer proves *wiring*: that the app calls the right route,
the route enforces the right gate, and the record lands in the right state.

### Hard rules

| Rule | Why |
|---|---|
| UI + BFF proxy only | A test that bypasses the app proves nothing about the app |
| No `psql`, no direct service port | If setup needs SQL, the API is missing - add it |
| Every permission acquired through a real flow | Sign-up, org/env create, role assignment, owner promotion, gate decision |
| All URLs derived from `SENTIN8_DOMAIN` | A hostname literal in a spec is a defect |
| No secrets in fixtures | Credentials come from the environment |
| Seed data is converge-safe and run-scoped | A re-run never collides and never resets |

## 2. Actors

The suite creates these identities through real flows and reuses them across
scenarios. Names are run-scoped (`{base}{RUN_ID}`) so a re-run never collides.

| Actor | Created by | Serves |
|---|---|---|
| **Dana** - platform operator | `sentin8-cli signup` | provisions the org, envs, vertical, app instances |
| **Ravi** - org administrator | staff auth, `sentin8:env:admins` | installs apps, grants group membership |
| **Mira** - process owner | staff auth + `sentin8:env:admins` | owns processes; promotes agents; decides gates |
| **Sam** - service desk agent | staff auth + Desk instance group | works the queue, triages, resolves |
| **Cara** - CAB member | staff auth + Approvals instance group | decides change gates |
| **Ana** - security analyst | staff auth + Desk instance group | confirms cases, proposes containment |
| **Pat** - configuration manager | staff auth + Desk instance group | reconciles drift, computes blast radius |
| **Lena** - capacity/availability owner | staff auth + Board instance group | sets targets, decides forecasts, records DR |
| **Uma** - continual improvement lead | staff auth + Admin instance group | owns the improvement register |
| **Eli** - requester (customer) | portal sign-up | raises and tracks tickets |
| **Nia** - second requester | portal sign-up | proves own-record isolation |

## 3. Scenario index

Nineteen scenario groups, one hundred and three scenarios. Every one names the
service(s) and app(s) it exercises.

| Group | Scenarios | Services | Apps |
|---|---:|---|---|
| A. Provisioning & enrollment | 7 | all 11 | Admin |
| B. Catalogue & commitments | 8 | catalog | Admin, Desk |
| C. Ticket lifecycle & clocks | 12 | ticket, catalog | Portal, Desk |
| D. Known errors & problems | 8 | problem, ticket | Desk, Portal |
| E. CMDB & blast radius | 8 | cmdb | Desk |
| F. Change, release, deployment | 9 | change, cmdb | Desk, Approvals |
| G. Security incidents & containment | 7 | secops | Desk, Approvals |
| H. Operations, availability, capacity | 8 | ops | Board |
| I. Suppliers & customers | 6 | supplier | — (API) |
| J. Continual improvement | 5 | csi | Admin |
| K. Governance: owners & autonomy | 10 | agent | Admin, Approvals |
| L. MCP surface | 6 | mcp, catalog, ticket | — (protocol) |
| M. Multi-tenancy & RLS | 7 | all | Desk, Portal |
| N. Events, audit & correlation | 6 | all | — |
| O. Failure & degradation | 7 | all | Desk, Board |
| P. App-specific UX contracts | 6 | — | all 5 |
| Q. Configuration promotion | 4 | catalog | Admin |
| R. Form-time validation | 5 | validate | Desk, Portal |
| S. Manual-operation mode | 4 | ticket, change, ops | Desk |

## 4. Scenario detail

### Group A - Provisioning & enrollment

Proves the vertical comes up from nothing through the real lifecycle, and that
enrollment enforces its governance asserts.

| ID | Scenario | Passes when |
|---|---|---|
| S-A-01 | Operator signs up and provisions an org | `whoami` resolves; the org exists |
| S-A-02 | Vertical init creates the `serv8` database and applies all 11 migrations | `vertical init` exits 0; every migration is recorded |
| S-A-03 | Vertical enroll registers 11 services, 5 apps, scopes, triggers, schedules | `vertical enroll` exits 0; the app store lists all five app slugs |
| S-A-04 | Enroll refuses a vertical with an ownerless process | enroll exits non-zero; the error names the process |
| S-A-05 | Enroll refuses a binding above `shadow` at seed time | enroll exits non-zero |
| S-A-06 | All 11 services report healthy after boot | every `/v1/health` returns 200 with its own service name |
| S-A-07 | All 5 app instances resolve their runtime context | each app host returns an active context with its own app slug |

### Group B - Catalogue & commitments

The definition plane: no ticket can resolve a commitment that the catalogue did
not define.

| ID | Scenario | Passes when |
|---|---|---|
| S-B-01 | Mira creates a catalogue item in Admin | the item is `pipeline`, owned, visible in the list |
| S-B-02 | Mira moves the item to `live` | lifecycle advances; the item is requestable by Portal |
| S-B-03 | Mira defines targets (TTO/TTR × priority × type) | the target plane returns the full set |
| S-B-04 | A target set is replaced wholesale, never patched | a `PUT` replaces; a partial body is refused |
| S-B-05 | Targets vary by priority (P1 ≠ P4) | both rows read back with their own values |
| S-B-06 | Calendars carry segments per weekday plus holidays | the calendar doc round-trips |
| S-B-07 | Retiring an item that tickets reference is refused | the refusal names the blocking reference |
| S-B-08 | A retired item is not requestable in Portal | the picker excludes it |

### Group C - Ticket lifecycle & clocks

The record plane. Every scenario drives the app, never the service directly.

| ID | Scenario | Passes when |
|---|---|---|
| S-C-01 | Eli raises an incident in Portal | a ticket appears in his own list, state `new` |
| S-C-02 | Intake is idempotent - a double submit opens one ticket | a resubmit returns the same ticket id |
| S-C-03 | Sam triages in Desk against a catalogue item | state `triaged`; a commitment and its selection rule are recorded |
| S-C-04 | Triage resolves the matching rule (not the item alone) | the recorded rule is the one the resolver returned |
| S-C-05 | Three clocks render: TTO, TTU, TTR | each deadline and its passed flag are present |
| S-C-06 | The clock pauses while the ticket waits on the customer | `clock_paused` is true; `awaiting_customer` set |
| S-C-07 | Resuming folds the pending interval into the accumulator | `pending_total_minutes` grows; the clock resumes |
| S-C-08 | A breach badge appears when a promise is missed | the desk shows the breach for that clock |
| S-C-09 | A gated resolve that parks (202) is shown as parked, not failed | the UI says parked; state is `awaiting_approval` |
| S-C-10 | Approving the parked gate lets the resolve apply | state `resolved`; the ledger records the decision |
| S-C-11 | Resolved requires a code; closed requires resolved first | an illegal transition is refused |
| S-C-12 | Eli replies on the thread; internal notes stay hidden | his view shows public messages only |

### Group D - Known errors & problems

Recurrence detection and the KEDB, from the desk and from the portal.

| ID | Scenario | Passes when |
|---|---|---|
| S-D-01 | Closing tickets with similar symptoms produces a cluster | a cluster exists with size ≥ threshold |
| S-D-02 | Sam promotes a cluster into a problem on an explicit decision | a problem record exists; the cluster is linked |
| S-D-03 | Confirming a problem records its root cause | `root_cause` set; state `confirmed` |
| S-D-04 | Publishing a known error requires a manager | publication names its author; state `published` |
| S-D-05 | Desk triage finds the published workaround | the lookup returns the candidate with similarity |
| S-D-06 | Portal self-help finds it before submit | the requester sees the workaround |
| S-D-07 | A bounded lookup says it is bounded | `bounded` is true; the UI says "recent only" |
| S-D-08 | An unpublished known error is not matchable | the lookup excludes drafts |

### Group E - CMDB & blast radius

The dependency graph and the risk question built on it.

| ID | Scenario | Passes when |
|---|---|---|
| S-E-01 | Pat registers CIs of each declared class | every class is storable |
| S-E-02 | Typed edges link CIs with an end discriminator | the traversal follows the edge in its direction |
| S-E-03 | Pass-through collapse yields the downstream set | the result matches the collapsed path |
| S-E-04 | Blast radius reports `is_complete` / `is_split` | both flags are present and correct |
| S-E-05 | A stale radius (CMDB moved) is flagged | `stale` is true with both revisions |
| S-E-06 | A deep graph is bounded and reports `truncated` | the depth cap holds; `truncated` true |
| S-E-07 | Discovery flags an unauthorised asset | an observed asset with no recorded CI is flagged |
| S-E-08 | Pat reconciles a drift finding | the finding moves to decided; the CI updates |

### Group F - Change, release, deployment

Change is where a risky write stops for a human.

| ID | Scenario | Passes when |
|---|---|---|
| S-F-01 | A standard-plus-low-risk change auto-approves | approved with an `agent_auto` decider recorded |
| S-F-02 | A normal change needs CAB | state `cab_review`; it cannot auto-approve |
| S-F-03 | Cara decides the CAB gate in Approvals | approved/rejected with her decision in the ledger |
| S-F-04 | Assessment stamps the CMDB revision it used | `radius_revision` recorded |
| S-F-05 | A stale radius blocks approval | approval is refused until re-assessed |
| S-F-06 | An agent never approves its own change | the proposer's decide attempt is refused |
| S-F-07 | A deployment must reference an approved change | an unapproved reference is refused |
| S-F-08 | Post-deploy health passes → release `deployed` | the deployment records its verdict |
| S-F-09 | Post-deploy health fails → rollback or incident | the failure path is recorded |

### Group G - Security incidents & containment

Containment is proposed by one person and approved by another.

| ID | Scenario | Passes when |
|---|---|---|
| S-G-01 | A signal opens a security case | a case exists with severity |
| S-G-02 | Ana confirms the case | state confirmed; the analyst is recorded |
| S-G-03 | Ana proposes containment in Desk | a pending action exists; nothing applied |
| S-G-04 | Ana cannot approve her own proposal | the approve attempt is refused |
| S-G-05 | Mira approves containment in Approvals | the action applies; the ledger records both |
| S-G-06 | Revoking a token appears in the revocation list | the revocation is listed |
| S-G-07 | A duplicate case requires a link | resolving as duplicate without a link is refused |

### Group H - Operations, availability, capacity

The board displays; it never recomputes.

| ID | Scenario | Passes when |
|---|---|---|
| S-H-01 | Lena sets availability targets with RTO/RPO | the targets round-trip |
| S-H-02 | A DR test cannot pass without evidence | a pass with no evidence is refused |
| S-H-03 | Lena records a DR result on the board | the result is stored with its evidence |
| S-H-04 | A capacity signal appears as a forecast | the forecast shows its utilisation |
| S-H-05 | Lena accepts a forecast | the decision is recorded |
| S-H-06 | The breach watch shows per-ticket probability | each row carries probability and reason |
| S-H-07 | The board's figure equals the service's figure | the UI shows the value the API returned |
| S-H-08 | A report is produced for a period | the report reads back with its metrics |

### Group I - Suppliers & customers

Supplier register, contracts, and the vendor bridge. API-driven (no app yet).

| ID | Scenario | Passes when |
|---|---|---|
| S-I-01 | A supplier is registered with its support channel | the supplier lists with `has_credential` |
| S-I-02 | An underpinning contract links supplier ↔ catalogue item | the contract resolves both ends |
| S-I-03 | A vendor ticket links a supplier to an incident | the vendor ticket references both |
| S-I-04 | A customer group and its contacts exist | the customer record lists its contacts |
| S-I-05 | A communication preference needs a lawful basis | a basis-less preference is refused |
| S-I-06 | Post-ticket feedback records sentiment | feedback links the ticket and the score |

### Group J - Continual improvement

The register and the optimisation scan.

| ID | Scenario | Passes when |
|---|---|---|
| S-J-01 | Uma creates an improvement with an owner and benefit | the row exists with both required fields |
| S-J-02 | An improvement cannot omit its owner or benefit | the create is refused |
| S-J-03 | The scan surfaces human-resolved candidates | findings are listed |
| S-J-04 | Uma promotes a finding into an improvement | the improvement links the finding |
| S-J-05 | Completing an improvement records realised ROI | `realised_roi` set; state complete |

### Group K - Governance: owners & autonomy

The vertical's central claim: an owner, an earned ladder, a gate that holds.

| ID | Scenario | Passes when |
|---|---|---|
| S-K-01 | The seeded register has all fourteen processes | the process list is complete |
| S-K-02 | Owner coverage reports a resolvable owner per process | `identity_reachable` true; no gaps |
| S-K-03 | An owner must be a human, not a machine | a machine subject as owner is refused |
| S-K-04 | A new binding starts at `shadow` | autonomy is `shadow` regardless of request |
| S-K-05 | A shadow binding has no write scope | a write attempt is refused at authorization |
| S-K-06 | Mira promotes one rung, with evidence | autonomy advances one step; history records it |
| S-K-07 | Promotion cannot skip a rung | a two-rung jump is refused |
| S-K-08 | Demotion moves any number down, immediately | demotion lands without an approval |
| S-K-09 | Suspending a binding blocks every write | every write from that agent is refused |
| S-K-10 | A missing confidence parks, never allows | the gate returns parked for that action |

### Group L - MCP surface

The governed tool interface. Protocol-level (HTTP), no browser.

| ID | Scenario | Passes when |
|---|---|---|
| S-L-01 | The MCP listener is off until enabled per env | a call before enable is refused |
| S-L-02 | `tools/list` returns the declared tool set | each tool carries its input schema |
| S-L-03 | A read tool returns real data | the result matches the owning service |
| S-L-04 | A write tool is gated like any write | a gated write parks |
| S-L-05 | An off-allowlist host is refused | a cross-origin/unknown host is refused |
| S-L-06 | The MCP process holds no tables | a stateful tool call still works via the owner |

### Group M - Multi-tenancy & RLS

No record, report, or agent authority crosses environments by accident.

| ID | Scenario | Passes when |
|---|---|---|
| S-M-01 | A second environment is created and isolated | prod records never appear in staging |
| S-M-02 | A cross-tenant read returns zero rows | the read is empty, not an error leak |
| S-M-03 | Every list is scoped to one env | no row from the other env appears |
| S-M-04 | Agent authority does not travel | a promotion in staging has no effect in prod |
| S-M-05 | Calendars are not shared by accident | two envs hold distinct calendar rows |
| S-M-06 | The cross-environment fan-out names each env per row | every row carries its env |
| S-M-07 | A token names exactly one env | a two-env request is refused |

### Group N - Events, audit & correlation

Every decision is reconstructable.

| ID | Scenario | Passes when |
|---|---|---|
| S-N-01 | Intake publishes an event a consumer can act from | the envelope is self-contained |
| S-N-02 | A ticket resolution reaches the problem consumer | the consumer sees the closed incident |
| S-N-03 | A gate decision is in the audit journal | the journal row is present |
| S-N-04 | An agent-originated change correlates run → record | the correlation trail joins both |
| S-N-05 | A run with no decision record is a defect | the correlation check flags it |
| S-N-06 | The event name matches the declared family | the name follows `vertical:service:resource:op` |

### Group O - Failure & degradation

Fail closed, and stay honest while degraded.

| ID | Scenario | Passes when |
|---|---|---|
| S-O-01 | With the AI plane stopped, a human completes triage | the flow works; no data is lost |
| S-O-02 | Denormalised fields show a staleness marker | a stale deadline is marked, not guessed |
| S-O-03 | An unknown instance host fails closed | the app shows the error scaffold |
| S-O-04 | A refused read names the missing scope | the 403 message names the scope |
| S-O-05 | A service down shows one panel's retry, not a dead page | other panels still render |
| S-O-06 | A gate that cannot evaluate parks | the record is `awaiting_approval` |
| S-O-07 | The outbox lag is visible on the health surface | the lag is reported per service |

### Group P - App-specific UX contracts

What each app promises about its own rendering.

| ID | Scenario | Passes when |
|---|---|---|
| S-P-01 | Desk renders actions from state, not role | a `triaged` ticket offers "start work", not "triage" |
| S-P-02 | Desk shows blast-radius honesty flags | `stale`/`truncated`/`is_complete`/`is_split` visible |
| S-P-03 | Portal excludes a retired item | the picker omits it |
| S-P-04 | Admin offers Promote only below the top rung | no Promote at `execute_auto` |
| S-P-05 | Approvals requires a note to refuse | a note-less refusal is refused |
| S-P-06 | Board shows the service's number verbatim | the displayed probability equals the API's |

### Group Q - Configuration promotion

Moving a design between environments creates new records.

| ID | Scenario | Passes when |
|---|---|---|
| S-Q-01 | Export a catalogue from staging | the document carries items, targets, calendars |
| S-Q-02 | Import into prod creates new rows | the import reports created counts |
| S-Q-03 | Import never shares a row or updates `env_id` | the prod rows are distinct |
| S-Q-04 | Import is idempotent on a re-run | existing items are reported, not duplicated |

### Group R - Form-time validation

Declarative rules constrain a record while it is composed, on both the human
form and the agent tool call.

| ID | Scenario | Passes when |
|---|---|---|
| S-R-01 | A rule is declared for a resource kind | the workflow round-trips |
| S-R-02 | The projection shows the field effect | the UI projects the dependent field |
| S-R-03 | A submission that skips validation is still constrained | the write is refused |
| S-R-04 | The same rule applies to an agent tool call | the tool call is refused identically |
| S-R-05 | An invalid criterion is refused at declaration | the declaration is rejected |

### Group S - Manual-operation mode

Humans can always work the process manually.

| ID | Scenario | Passes when |
|---|---|---|
| S-S-01 | Triage works with the AI plane off | the ticket advances |
| S-S-02 | Change approval works with Flow off | the CAB decision still records |
| S-S-03 | Reporting shows the last computed value with a marker | the value is shown, marked stale |
| S-S-04 | Re-enabling automation resumes without replaying writes | no duplicate write occurs |

## 5. Coverage matrix

Each scenario maps back to the business requirement it proves.

| BR | Scenarios |
|---|---|
| BR-GOV-01 (named owner) | S-A-04, S-K-01..03 |
| BR-GOV-02 (audit) | S-N-03..05 |
| BR-GOV-03 (gates) | S-C-09..10, S-F-02..06, S-G-03..05, S-K-10, S-O-06 |
| BR-GOV-04 (API + MCP) | S-L-01..06, all API-driven groups |
| BR-GOV-05 (shadow) | S-A-05, S-K-04..08 |
| BR-SPM-01 (catalogue) | S-B-01..08 |
| BR-SLM-01 (SLA/OLA) | S-B-03..06, S-C-05 |
| BR-SLM-02 (breach) | S-H-06..07 |
| BR-SRM-01 (reports) | S-H-08 |
| BR-SACM-01/02 (availability) | S-H-01..03 |
| BR-CAPM-01/02 (capacity) | S-H-04..05 |
| BR-CRM-01/02 (customer) | S-I-04..06 |
| BR-SUPP-01/02 (supplier) | S-I-01..03 |
| BR-ISRM-01/02 (triage/resolve) | S-C-01..12 |
| BR-ISRM-03 (major incident) | S-C-09..10 (gate path) |
| BR-PM-01/02 (problem/KEDB) | S-D-01..08 |
| BR-CONFM-01/02 (CMDB) | S-E-01..08 |
| BR-CHM-01/02 (change) | S-F-01..06 |
| BR-REL-01/02 (release) | S-F-07..09 |
| BR-ISM-01/02 (security) | S-G-01..07 |
| BR-CSI-01/02 (improvement) | S-J-01..05 |
| Multi-tenancy | S-M-01..07, S-Q-01..04 |
| Validation | S-R-01..05 |
| Availability of the process itself | S-O-01..07, S-S-01..04 |

## 6. Suite layout

```
serv8-e2e/
├── playwright.config.ts        # browser matrix, base URL from SENTIN8_DOMAIN
├── fixtures/
│   ├── env.ts                  # tree-root .env loader (no fallback domain)
│   ├── cli.ts                  # sentin8-cli subprocess runner
│   ├── harness.ts              # Flutter web + auth page helpers
│   ├── testdata.ts             # personas, URL derivation
│   ├── state.ts                # cross-suite state (.e2e-state.json)
│   ├── log.ts                  # ISO-timestamped step log
│   └── index.ts                # barrel
├── tests/
│   ├── global-setup.ts         # org/env/vertical/apps/users through the CLI
│   ├── a_provisioning.spec.ts
│   ├── b_catalogue.spec.ts
│   ├── c_ticket_lifecycle.spec.ts
│   ├── d_problem_kedb.spec.ts
│   ├── e_cmdb_blast.spec.ts
│   ├── f_change_release.spec.ts
│   ├── g_security_containment.spec.ts
│   ├── h_operations.spec.ts
│   ├── i_supplier_customer.spec.ts
│   ├── j_improvement.spec.ts
│   ├── k_governance.spec.ts
│   ├── l_mcp.spec.ts
│   ├── m_multitenancy.spec.ts
│   ├── n_events_audit.spec.ts
│   ├── o_failure_degradation.spec.ts
│   ├── p_app_contracts.spec.ts
│   ├── q_promotion.spec.ts
│   ├── r_validation.spec.ts
│   └── s_manual_mode.spec.ts
├── scripts/
│   └── guard-no-backdoor.ts    # fails the run on any direct DB/backend call
└── docs/ (this catalogue, DESIGN.md, BUSINESS.md)
```

## 7. Ordering & state

The suite is **serial** (`fullyParallel: false`, `workers: 1`): later groups
read records earlier groups produced. State flows through
`.e2e-state.json` - never a shared database cursor, never a hardcoded id.

```
A (provision) → B (define) → C (ticket) → D (KEDB)
                                    ↘ E (CMDB) → F (change) → G (security)
H (ops) → I (supplier) → J (improvement)
K (governance) ⟂ anywhere after A
L (MCP) ⟂ after B+C
M (tenancy) needs A + a second env
N (events) reads C+F+G output
O (failure) injects outage into a booted fleet
P/R/Q/S compose on earlier records
```

Groups that may run independently once `A` completes are marked `⟂`; the rest
are ordered. `O` is the only group permitted to stop a service (and it must
restart it before the group ends).

## 8. What "done" means

A scenario is done when:

1. It is listed in this catalogue.
2. It has a spec in `tests/` that drives the UI/proxy only.
3. It passes against a freshly provisioned fleet.
4. It fails loudly (never silently skips) when its precondition is missing.
5. It leaves no record that breaks a later group's assertions.

The suite is done when every scenario above is green and
`scripts/guard-no-backdoor.ts` proves no spec imported a direct DB client.
