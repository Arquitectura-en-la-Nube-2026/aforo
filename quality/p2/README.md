# Quality P2 — integration-level verification

C&C diagram with K1–K24 and the S1–S5 boundaries: `diagram/aforo-cc-p2.png` (source `diagram/aforo-cc-p2.drawio`).

Defense slides: `presentation/index.html`.

Why each decision: see `DECISIONS.md`.

Software Quality course, Project Delivery 2 (deadline **Fri 2026-12-04 23:59**, team target: **Thu 12-03 ~23:00**).
The test object is the **interaction**: a sub-structure of ≥2 real components and the connector between them.
Inside a sub-structure everything is real; only parties outside it are substituted (statement §2).
This folder is test-only: **no product code (`src/`, migrations) is changed**. Defects are reported, not fixed.
Version under test: `main` @ `6ed614e` (merge of `b02e6a5`, same tree; cite the final SHA in §2 of the report).

**Report:** Google Doc `team-E-p2` (link in the team chat). Each owner writes **their own unit's subsections** in it.

## Units (one owner each, end to end)

| Unit | Owner | Components (real) | Connectors | Cases | Introduced defect | Guide |
|---|---|---|---|---|---|---|
| S1 | Cristian | inventory + PG | K1 inventory→PG | TC-S1-01..02 | DEF-3 | `tasks/s1-cristian.md` |
| S2 | Juan José | orders + PG; PSP virtualized (WireMock) | K2 orders→PG, K14 orders→PSP | TC-S2-01..05 | DEF-2 | `tasks/s2-juan-jose.md` |
| S3 | Juan Esteban | orders + inventory + PGs | K13 orders→inventory | TC-S3-01..04 | DEF-1 | `tasks/s3-juan-esteban.md` |
| S4a | Sergio | gateway + orders + inventory + PGs; PSP virtualized | gateway→orders route, K10 webhook | TC-S4-01..02 | — | `tasks/s4-sergio.md` |
| S4b | Daniel | same environment as S4a | flows across all S4 connectors | TC-S4-03..04 | — | `tasks/s4-daniel.md` |
| S5 | David Julián | inventory + Pub/Sub emulator + orders + PGs | K22 ReservationExpired | TC-S5-01..02 (gated) | — | `tasks/s5-david.md` |

S5 is **beyond the statement minimum and gated** (go/no-go Mon 12:00). S1–S4 never depend on it.
David Julián also owns the shared base (this folder's `harness/`, CI skeleton), report §1–§3 and the strategy in §4.

**Strict minimum.** Do exactly your cases: each case covers a clause of the statement, which sets minimums and
assesses the analysis (statement §3.5), not the number of cases. Anything interesting outside the plan → one line in
your Findings (part E), no extra test. Each unit's report subsection ≤ 1.5 pages, no introductions or theory.

## Strategy: bottom-up with drivers

We use bottom-up integration with drivers (`DECISIONS.md` #14–#16). Aforo's architecture is layered
(Postgres → inventory → orders → gateway); every component already passed the D1 component verification
(availability, U3 Concepts §8); and a driver is just an HTTP client, while a stub of inventory or Postgres would have
to reproduce transactions and seat counting (scaffolding cost, U3 Concepts §7.4). Each step adds 1–2 connectors, so a
new failure lies in what was just added (localization, U3 Concepts §7). The known cost is that the business flows are
verified last. We mitigate it by designing and implementing S4 from day 1, in parallel: risk sets the design priority,
dependency sets the execution and diagnosis order.

| Step | Unit | Adds (connectors) | Driver (the test acts as) | Stub / virtualized |
|---|---|---|---|---|
| 1 | S1 | K1 inventory→PG | orders (internal API calls) | — |
| 2 | S2 | K2 orders→PG, K14 orders→PSP | gateway (`X-User-Id`); the order is seeded by SQL because inventory is outside S2 (using K13 would make a red unable to tell K13 from K14) | PSP (WireMock, A0) |
| 3 | S3 | K13 orders→inventory | gateway | — (catalog projection seeded) |
| 4 | S4 | gateway→orders route, K10 webhook; the two flows | browser, PSP webhook sender, Cloud Tasks (`/expire`) | PSP (WireMock, A0) |
| 5 | S5 (gated) | K22 ReservationExpired via the Pub/Sub emulator (real broker) | gateway, Cloud Tasks (`/expire`), Scheduler (`/housekeeping`) | — |

In CI each unit runs in an independent job so a red unit never leaves the others without a verdict. The bottom-up
order is kept when diagnosing: **on the same commit, a unit's red is analyzed only when its predecessors are green**
(`DECISIONS.md` #41).

## Your deliverable = your unit's "ficha" (written directly in the report's sections)

| Part | Report section | Content |
|---|---|---|
| A | §4 Contracts | Per connector: operations/messages, data formats, error behavior, **time limits**, source of each clause. Code-only → mark **[A]** |
| B | §5 Test design | Case table: ID, sub-structure, connector, aspect, technique, inputs, expected result |
| C | §6 Environment & execution | Tools, your command, how test data are isolated, evidence = **Actions run URL + the verdict table from its summary** |
| D | §7 Adequacy | Connectors / interface operations / flows your cases exercise, what stays uncovered; your DEF result (which tests detected it; strengthened test if undetected) |
| E | §8 Findings | Defects (parties + connector, expected vs observed), contract problems, interactions hard to verify (with reason) |

Write it in the Google Doc `team-E-p2` (link in the team chat), following `quality/p2/report-style.md`, which mirrors the team-E-p1 style.

## Conventions

- **Runner:** `node:test` (CommonJS `.test.cjs`), services as child processes from `dist/`. Tests in `quality/p2/<unit>/`.
- **Test name starts with its ID:** `test('TC-S2-03 PSP fails twice, third attempt succeeds', …)`.
- **Expected comes from the contract or an assumption (A#), never from the code.** If the code disagrees today, wrap
  the case in `xfail(id, defect, fn)` (strict: it turns red if it starts passing) and report it in part E.
- **Oracle on the connector or the other side**, never only the caller's response: independent pg connection,
  WireMock journal, the other service's DB, the Pub/Sub probe subscription.
- **Isolation:** `truncateAll` before each test, fresh v4 ids (`ids.v4()`), `wiremock.reset()`. Each suite creates and
  destroys its own containers. No `sleep`: use `waitUntil`.
- **No hard-coded ports or addresses.** Everything comes from the harness.
- Code, names, comments in **English** (repo rule). The report is in Spanish (English terms in parentheses).

## Harness (`quality/p2/harness/index.cjs`)

```js
const h = require('../harness/index.cjs');
h.startPostgres(['inventory', 'orders']) // → { urlFor(db), query(db, sql, ...args), truncateAll(db), stop() }
                                         //   one postgres:17 container, one database per service
h.startService('orders', env)            // runs `node dist/db/migrate.js` (inventory, orders; gateway has no DB),
                                         // spawns services/orders/dist/main.js on a free PORT, waits GET /health/ready = 200
                                         // → { name, url, port, logFile, logs(), stop() }
h.startWireMock()                        // wiremock/wiremock:3.9.1 → { url, stub(mapping), journal(), unmatched(), reset(), stop() }
                                         //   journal() is oldest first
h.waitUntil(fn, ms)                      // polls until fn() is truthy (default 10 s); returns fn's value
h.xfail(id, defect, fn)                  // strict expected-fail; the verdict line says XFAIL
h.ids.v4()                               // fresh UUID v4
h.seed(pg, opts)                         // loads harness/seed.sql into the INVENTORY database: event_projection
                                         // (published + rules) + one sector, fresh v4 ids → { eventId, sectorId, ... }
                                         // opts: capacity (10), available (= capacity), priceCents (5000),
                                         //       maxTicketsPerPerson (4), reservationTtlSeconds (480, >= 30), eventId, sectorId
h.baseEnv(service, overrides)            // fixed env below + your overrides (DATABASE_URL, upstream URLs, CB_*, ...)
h.loginDev(gatewayUrl, label?)           // POST /api/v1/auth/login (D-06) → { token, userId, email, headers: { Authorization } }
h.signWebhook(rawBody, secret)           // → X-Signature value `sha256=<hex HMAC-SHA256(raw bytes)>`; secret: h.WEBHOOK_SECRET
```

Facts checked in the code while building the base:
- Orders keeps **no** event projection: `POST /api/v1/orders` only needs the projection in inventory (`seed()`).
  Inventory answers 404 unless both `published_at` and `rules_at` are set; it does not check the sales window.
- `loginDev` cannot choose the user id: the gateway derives it as a **UUID v5 of the email** (`login.service.ts`), and
  orders/inventory accept it (they do not require v4 for `X-User-Id`/`buyerId`). Always use the returned `userId`.
  This is a documented exception to the v4 rule (`contracts/conventions.md:19`), not a finding (see A1).
- Webhook path is `POST /api/v1/payments/webhook` on **both** the gateway (`orders-proxy.controller.ts:74-85`) and
  orders (`webhook.controller.ts:9,15`, `contracts/openapi/orders.yaml:104`). A signed webhook for an unknown payment
  answers 404; a wrong signature answers 401.
- Service logs (JSON lines, with `correlationId`) go to `quality/reports/p2/logs/<unit>/<service>-*.log`; read them in a
  test with `service.logs()`.

Base env per service: `harness/env.cjs` exports `baseEnv(service, overrides)` with the fixed values below
(verified in `services/*/src/config`). Anything not overridden that points to another party is a closed port.

| Service | Fixed env (ports/URLs come from the harness) |
|---|---|
| all | `AUTH_MODE=dev` (orders defaults to `cloud`!), `LOG_LEVEL=info`, `PUBSUB_EMULATOR_HOST=127.0.0.1:1` (closed port; S5 overrides), `PORT` (set by `startService`) |
| inventory | `DATABASE_URL` (required), `GCP_PROJECT_ID=test` (required), `EXPIRY_SCHEDULER=local` (default is `cloud-tasks`, which requires `SELF_URL`, `TASKS_INVOKER_SERVICE_ACCOUNT`), `TOPIC_RESERVATION_EXPIRED`, `DB_POOL_MAX=2` |
| orders | required: `DATABASE_URL`, `GCP_PROJECT_ID`, `INVENTORY_URL`, `PAYMENT_GATEWAY_URL`, `TOPIC_ORDER_PAID`, `FRONTEND_ORIGIN`, `WEBHOOK_SECRET`; fixed like `infra/envs/dev/services.tf`: `HTTP_CONNECT_TIMEOUT_MS=500`, `HTTP_RESPONSE_TIMEOUT_MS=2000`, `CB_FAILURE_THRESHOLD=5`, `CB_RESET_TIMEOUT_MS=30000`, `RETRY_MAX_ATTEMPTS=3`, `RETRY_BASE_DELAY_MS=200`, `RETRY_MAX_DELAY_MS=5000`, `DB_POOL_MAX=3` |
| gateway | required: `AUTH_SECRET` (≥32 bytes), `AUTH_ISSUER`, `FRONTEND_ORIGIN`, `ORDERS_URL`, `INVENTORY_URL`, `CATALOG_URL`, `QUEUE_URL`, `MOCK_PAYMENT_GATEWAY_URL` (the last three dummy); `REDIS_URL=` (empty: rate limit off). No database, no migration |

Note: orders' migration (`dist/db/migrate.js`) loads the full orders config, so it needs the whole orders env, not
only `DATABASE_URL` (inventory's needs only `DATABASE_URL`). `startService` passes the same env to both.

## Assumptions (adopted; David Julián verifies them — a wrong one changes one expected value, not the design)

| ID | Assumption | Source |
|---|---|---|
| A0 | The payment provider (PSP) is **outside** the system; the mock-payment-gateway is a test double of it | CLAUDE.md "Known gaps". In the architecture the PSP is an external provider outside the team's control (U3 Concepts §2.4), so statement §2 allows substituting it (`DECISIONS.md` #7) |
| A1 | IDs are UUID v4; fixtures use v4. User ids (`sub` = `userId`/`buyerId`) are UUID v5 by a documented exception (`conventions.md:19`), accepted by orders/inventory: not a finding. Catalog generates v5 **event and sector** ids while orders requires v4 `eventId` (`@IsUUID('4')`), so a catalog-created event would get 422 → contract problem in §8 (no test) | `contracts/conventions.md:19`, `contracts/conventions.md:100` |
| A2 | Withdrawn (it expected 422 for a quantity the DB cannot hold). No assumption is needed: the schema accepts the value (no maximum), so step 1 of `createReservation` answers 409 `SOLD_OUT`, never 500 | `inventory.yaml:36,196` |
| A3 | orders→PSP: ≤3 attempts on 5xx/timeout/transport error, same `Idempotency-Key`; 0.5 s connect / 2 s response | `conventions.md:44,89`; attempts from `infra/envs/dev/services.tf` [A] |
| A5 | Webhook answers 200 also for duplicates; effect at most once per `notificationId` | `orders.yaml:110-123` |
| A6 | APPROVED after the reservation EXPIRED → order REFUND_PENDING, payment REFUNDED, one refund request | `docs/architecture/state-machines.md` |
| A7 | (S5) ReservationExpired is delivered within 10 s in the test (no limit in the contract → §8) | [A] |
| A8 | (S5) The emulator behaves like Pub/Sub for push and ack; IAM/OIDC on push is not emulated | Pub/Sub emulator docs |

(Inventory error propagation through orders is not an assumption: `orders.yaml:18-20`.)

## Workflow (CI only: nobody needs Docker)

Everything runs in GitHub Actions: a single environment, with explicit configuration, repeatable from the run link
(U3 Techniques §9.4, §10). Local Docker is optional and never counts as evidence.

Every valid run (cases, DEF, evidence) is a GitHub Actions run of `.github/workflows/p2-integration-tests.yml`:
one **independent** job per unit (`fail-fast: false`, a red job never skips another), Testcontainers PostgreSQL 17 +
WireMock 3.9.1 on the runner. The run page's **summary** shows, per unit, the `TC-ID | Verdict | Note` table and a
link to the JUnit + verdicts + service/container logs artifact; you do not need to download anything to read it.

1. Branch from the shared branch: `git fetch && git switch -c quality/p2-<name> origin/quality/p2`.
2. Write your tests in `quality/p2/<unit>/`, commit and push. Pushing to `quality/p2-**` runs the workflow; your
   unit's job (`s1` … `s5`) holds the verdict per case in the run summary. Conventional commit:
   `test(quality): add S2 fault cases`.
3. DEF: **Actions → p2-integration-tests → Run workflow**, branch = your branch, `unit` = your unit, `def` = your
   defect number. The job applies `quality/p2/defects/def-<n>.patch` (`DEF=<n> npm run test:p2 -- <unit>`), rebuilds,
   runs and reverts. Its summary starts with an "Introduced-defect run" banner and lists the cases that went red.
   Commit the patch file, never the defect itself; format in `quality/p2/defects/README.md`.
   Note on DEF-1: TC-S3-03 does not detect it, because the consumer is verified against the contract, not against
   the provider. That is why the contract test complements, and does not replace, the test of the real pair
   (TC-S3-04; U3 Techniques §3.3).
   (`Run workflow` with `def = none` re-runs just your unit without pushing.)
4. PR into `quality/p2` (not `main`), one reviewer; the PR runs every unit again.

What the job runs: `npm ci`, `npm run build:p2` (common, inventory, orders, gateway — the plain `npm run build` builds
only common and gateway), then `npm run test:p2 -- <unit>` (= `quality/p2/run.sh <unit>`): `node --test
--test-concurrency=1` over `quality/p2/<unit>/*.test.cjs`, one `TC-ID | verdict` line per case (PASS, FAIL, XFAIL,
SKIP), `quality/reports/p2/<unit>.xml` (JUnit), `<unit>.verdicts.txt` and logs under `quality/reports/p2/logs/<unit>/`
(`.def-<n>` suffix in DEF runs). A unit without tests prints "no tests yet" and stays green; `selftest` checks the base.

**Local runs are optional and never count as evidence.** `npm ci && npm run build:p2` locally only if you want to
typecheck/compile before pushing. Running a suite locally without Docker is possible with
`P2_PG_URL=postgres://postgres@localhost:55432/postgres` (a throwaway PostgreSQL 17, see `quality/README.md`; the
harness creates uniquely named databases there) and `P2_WIREMOCK_URL=<running WireMock 3.9.1>`.

## Schedule (everyone in parallel; the only serial step is pasting on Thursday)

| When | Everyone | Milestone |
|---|---|---|
| Sat–Sun | Parts A and B of your ficha in the report (contract + case table) | Sun 23:00 design frozen (commit SHA cited in the report) |
| Mon–Tue | Implement your cases | Tue 20:00 your `-01` green **in your unit's CI job** |
| Wed | Finish cases, your CI job green, your DEF run (Run workflow, `def`) | Wed 20:00 all cases run in CI |
| Thu | Parts C, D, E | 18:00 ficha complete · 21:00 team review · ~23:00 submission (David Julián) |
| Fri | Buffer only | 20:00 hard stop |

If you fall behind on Wednesday, pair with someone; no case is removed.
