// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Serv8:E2E
// SPDX-License-Identifier: Apache-2.0

# serv8-e2e - End-to-End Test Suite Design

## 1. Scope & Context

**Owned by the suite:**

- The end-to-end scenarios in `docs/SCENARIOS.md` (19 groups), each one a test.
- The fixtures that provision the fleet through the CLI and drive the apps
  through the browser (`fixtures/`).
- The integrity guard that proves no spec reaches past the UI/BFF proxy
  (`scripts/guard-no-backdoor.ts`).

**Explicitly NOT owned (proven one layer down):**

| Concern | Owner |
|---|---|
| State-machine transition matrices, graph traversal, probability math | each service's unit tests |
| Table/column parity with DESIGN.md, registration parity | the drift harness (`scripts/fleet-check.py`) |
| RLS isolation, outbox durability, consumer dedupe as *properties* | per-service integration tests |
| Platform provisioning (org/env/auth internals) | `sentin8/sentin8-e2e` |

## 2. Runtime Architecture

```mermaid
graph TD
    subgraph setup["global-setup (once)"]
        CLI["sentin8-cli<br/>org · env · vertical init+enroll · app install · users"]
    end
    subgraph ui["UI specs (groups A–K, O–S)"]
        BROWSER["Chromium<br/>5 apps + Auth"]
        HARNESS["harness.ts<br/>Flutter semantics helpers"]
    end
    subgraph proto["Protocol specs (groups I, L, M, N)"]
        API["apiclient.ts<br/>ProxiedApi over the BFF /proxy path"]
    end
    subgraph contracts["Contract reads (shape asserts)"]
        SPECS["contracts.ts<br/>committed OpenAPI specs"]
    end
    BFF["Sentin8:BFF"]
    SVC["11 serv8 services"]
    CLI --> FLEET["booted fleet"]
    BROWSER -->|"UI + /proxy"| BFF --> SVC
    API -->|"/proxy/{service}/..."| BFF
    SPECS -.reads.-> DOCS["serv8-sitestage/openapi/*.json"]
```

## 3. Group ordering and state

The suite is serial. `.e2e-state.json` is the only channel between groups:

```
A provision ─┬─> B define ──> C ticket ──> D KEDB
             │                     └────> E CMDB ──> F change ──> G security
             ├─> H ops ──> I supplier ──> J improvement
             ├─> K governance   (after A)
             ├─> L MCP          (after B+C)
             ├─> M tenancy      (needs a 2nd env)
             ├─> N events       (reads C+F+G output)
             └─> O failure, P app-contracts, Q promotion, R validation, S manual
```

A group that needs an id a prior group did not produce **throws** with the
missing producer's name - never a silent skip (`requireState` in
`fixtures/state.ts`).

## 4. Fixtures

| Fixture | Responsibility |
|---|---|
| `env.ts` | Load the tree-root `.env`; error if `SENTIN8_DOMAIN` is unset (no fallback) |
| `cli.ts` | Spawn `sentin8-cli` with an isolated `HOME`; provision org/env/vertical/apps/users |
| `testdata.ts` | Personas, URL derivation, governance vocabulary (ladder, risk classes, states) |
| `harness.ts` | Flutter semantics helpers: wait, click by label, type by label, sign in/up |
| `apiclient.ts` | `ProxiedApi` - the apps' own `/proxy/{service}/...` path over a real session cookie |
| `contracts.ts` | Read committed OpenAPI specs for shape assertions |
| `state.ts` | Cross-group hand-off (`.e2e-state.json`) |
| `types.ts` | The wire shapes specs assert on |

## 5. Why two transports

Most scenarios drive the browser because they are about what a person sees and
does. A few (supplier, MCP, tenancy, events) are about a *wire contract* or a
*governance rule* that a canvas cannot express - and driving a browser to prove
"the event name matches the family" is both fragile and slow. `ProxiedApi`
speaks the same `/proxy/{service}/...` path the apps use, carrying a session a
real sign-in produced, so it is the app's own transport without the pixels - not
a backdoor. `guard-no-backdoor.ts` enforces that no spec imported a database
client, a raw port, or an SQL statement.

## 6. Failure modes

| Failure | Behaviour |
|---|---|
| `SENTIN8_DOMAIN` unset | Fail at config load, before any test |
| A prior group's record missing | `requireState` throws naming the producer |
| An app instance not enrolled | The store lookup in global-setup throws |
| A service unreachable | `fetch`/Playwright raises; the test fails loudly |
| A gate that cannot evaluate | The scenario asserts `awaiting_approval`, never a coercion |

## 7. Invariants

1. No spec reaches a database, a DSN, or a raw service port.
2. Every permission is acquired through a real flow.
3. Every URL derives from `SENTIN8_DOMAIN`.
4. A missing precondition fails loudly, never skips.
5. State hand-off goes through `.e2e-state.json`, never a shared cursor.

## 8. Testing the tests

- `npm run lint` type-checks every fixture and spec (`tsc --noEmit`).
- `npm run guard` proves the no-backdoor invariant.
- `npx playwright test --list` proves every spec discovers and parses.

## 9. Open Questions

- **Parallelism.** The suite is serial by necessity (state flows). A future split
  into independent tenant orgs could parallelise A→H, but only once per-group
  provisioning is cheap.
- **Flutter semantics stability.** The harness keys on semantics labels; a label
  rename breaks a spec rather than a product, which is the correct direction -
  but it argues for a small, stable label vocabulary in the apps.
- **Visual assertions.** Deliberately absent; a pixel diff on a Flutter canvas is
  high-maintenance and proves little an assertion on the record does not.
