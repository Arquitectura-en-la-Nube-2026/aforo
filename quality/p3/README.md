# Quality P3 — system-level functional verification (Delivery 3)

Black-box functional tests of the **deployed** Aforo system on GCP `dev` (`aforo-teamf`):
stimuli at the public entry points (web UI, `/api/v1`, the mock checkout page), results observed
at the boundary only. Version under test: **`main@35b7cbb`** (product code identical to `6ed614e`, the D2 version). Plan: `.handoff/d3/plan-v3.md`.
Environment operations (owner) are in [RUNBOOK.md](RUNBOOK.md).
Member guides: `tasks/`.

## Folder map

| Path | What |
|---|---|
| `system-tests/playwright.config.ts` | 1 worker, no retries, projects `main` (all but `@slow`) and `slow` (`@slow`, 15 min) |
| `system-tests/fixtures.ts` | `systemAvailable` (entry criterion, auto), `qa`, `api`, `buyer`, `twoBuyers` — import `test`/`expect` from here |
| `system-tests/requirements.ts` | FR-01..FR-24 (text, source, feature, [A]), `FEATURES`, `ALLOWED_TAGS` |
| `system-tests/reporters/traceability.ts` | FR → tests → verdicts matrix + tag linter |
| `system-tests/pages/` | Page Objects, all implemented (owner Julián, harness owner); new methods are requested from him |
| `system-tests/helpers/` | `payOrder()` (API only), `signWebhook()` / `requireWebhookSecret()` |
| `system-tests/support/` | `env.ts` (variables), `limits.ts` (wait bounds), `waits.ts` (`expectStays`), `types.ts` |
| `system-tests/tests/` | `f<n>-<topic>.<api\|ui>.spec.ts`, `sc<n>-<topic>.ui.spec.ts`, `smoke.spec.ts` |
| `shared/qa-ids.mjs` | namespace → deterministic v4-shaped ids (used by the seed **and** the `qa` fixture) |
| `seed/qa-seed.mjs` | QA seed generator (catalog seed job override); `--dry-run`, `--print-ids` |
| `tools/p3-check.mjs` | entry check + warm-up (viewer-safe) · `tools/no-sleep-guard.sh` CI guard |
| `tools/p2-run.mjs` | P2 fault-phase driver: polls the observed fault mode, runs each phase's tests, exports the PSP journal (`--dry-run` prints the plan) |
| `tools/psp-journal.mjs` | FR-16 semi-automatic oracle: `--export` (read-only `gcloud logging read` of the mock) and `--journal --attempts` → `fr16-journal.json` |

## Environment contract (`system-tests/support/env.ts`)

| Variable | Default | Use |
|---|---|---|
| `BASE_URL` | public dev web | `use.baseURL` |
| `API_BASE_URL` | public dev gateway | fixture `api` |
| `P3_NS` | *(none)* | QA namespace. Unset → every test that uses `qa` is **NOT RUN (precondition): P3_NS not set** |
| `P3_RUN_ID` | `Date.now().toString(36)` | part of unique buyer emails (CI: the run id) |
| `P3_FAULT` | `none` | fault mode **declared** for the run |
| `P3_FAULT_OBSERVED` | *(empty)* | fault mode **observed** (written by `p3-check` / the workflow with gcloud); wins when present |
| `P3_FAULT_RECOVERED_FROM` | *(empty)* | `error` or `timeout`: fault injected and switched off before this run (P2 recovery step, set by the operator in `run.json`). Unset or current mode ≠ `none` → every `@F3-recover` test is **INCONCLUSIVE** |
| `P3_ERROR_PHASE_FRESH` | *(empty)* | `1`: the error phase started right after a recovery to `none` that accepted a payment (breaker closed) and no other `@psp` test ran since. Set by `tools/p2-run.mjs` for TC-F3-07 only. Unset → every `@FR-16` test is **INCONCLUSIVE** (HALF_OPEN risk: a breaker left open by `timeout` re-opens after one failure) |
| `P3_F3_07_ATTEMPTS` | `quality/reports/p3/f3-07-attempts.json` | where TC-F3-07 writes its attempts (correlationId, status, times) for `tools/psp-journal.mjs` |
| `P3_WEBHOOK_SECRET` | *(empty)* | FR-20b/c only. Unset → **NOT RUN (precondition)**. Never commit it |
| `TZ` | forced to `America/Bogota` | determinism |

For the workflow (`run.json` is Juan Esteban's): `ns` → `P3_NS`, `grep` → `--grep`/`--grep-invert`,
`fault` → `P3_FAULT`, `faultRecoveredFrom` → `P3_FAULT_RECOVERED_FROM` (pass it through as env like the other fields), `slow: true` → a parallel job with `--project=slow`. Each job writes a blob to
`quality/reports/p3/blob`; give them distinct names (`PLAYWRIGHT_BLOB_OUTPUT_NAME=report-<project>.zip`)
and merge with `npx playwright merge-reports --reporter=html,./quality/p3/system-tests/reporters/traceability.ts <dir>`
(verified locally with the traceability reporter).

## Namespaces and data

One namespace = one clean run: `official`, `official-spare`, `rehearsal`, `dev-<member>`, each with
slots MAIN (OPEN; General 200, B1..B3 cap 3), TTL30 (OPEN, TTL 30 s; Palco 6, Mesa 10), SCHED and
CLOSED. Ids are computed from the namespace, never searched. Oracles are **relative** (read
availability before acting); every test gets a unique buyer (`tc-<tc-id>-<run>-<rand>@qa.aforo`).
Namespace **`base`** is a fallback for rehearsals: MAIN = Concierto (`General` → Platea), CLOSED =
Festival; TTL30, SCHED and B1..B3 are INCONCLUSIVE there. **Never pay orders in `base`**: a
confirmed reservation consumes the product seed's capacity for good (`qa.slot(name, { payable: true })`
enforces it).

SC-2 takes 4 of the 6 TTL30/Palco seats for good on every pass (buyer B pays), so it passes once per namespace: re-run it on a fresh namespace (P3 → `official-spare`; members → `dev-<name>-b`). SC-1 takes 4 MAIN/General seats per pass (of 200) and the per-person limit only for its own unique buyer.

## Conventions (the reporter enforces the first four)

- Title starts with the TC-ID: `TC-F2-07 …`, `TC-SC1-01 …` (`TC-SMOKE-NN` only with `@smoke`).
- Tags in `test(title, { tag: [...] }, fn)`: exactly one feature tag (`@F1..@F5` matching the TC-ID,
  or `@SC`), `@api` or `@ui`, at least one `@FR-xx`; optional `@psp`, `@slow`, `@smoke`, `@F3-fault`
  (every test that needs fault ≠ none), `@F3-timeout|@F3-error|@F3-recover`. Unknown tag = failed run.
- TC-IDs are unique.
- Every assertion has a comment `// Oracle: FR-xx — <what, and where the expected value comes from>`.
- No fixed waits: only `expect.poll`, `expect(...).toPass`, `waitForResponse`, `waitForURL` and
  web-first assertions, bounded by `support/limits.ts`. `waitForTimeout`, `setTimeout`, `sleep(` and
  `page.clock` are rejected by `tools/no-sleep-guard.sh` (`page.clock` would desync UI and server, FR-05).
- Tests never hold selectors: UI text comes from `apps/web/src/lib/i18n/es.ts` through the Page Objects.
  A missing PO method is added as a stub (signature + `notImplemented`, which throws "not implemented
  yet") and requested from Julián, who implements it.
- Page Object behaviour worth knowing: `BuyPage.reserve()` resolves on the pay screen and **rejects**
  when the screen shows an error panel (read it with `BuyPage.error()`, e.g.
  `await expect(buy.reserve()).rejects.toThrow()`); `OrderPage.requestPayment()` only starts the
  attempt (waits for the `payment-intents` answer), `pay()` also waits for the mock's checkout;
  `OrderPage.status()` reads the badge now (for `expectStays`), `waitForStatus()` polls it and reloads
  when the page stopped polling (non-pending status); `OrderPage.id()` returns the id of the order
  open now (from `/orders/<id>` or `/orders/<id>/pay`; throws on any other page), so tests never parse
  `page.url()` themselves.
- `test.fail()` only for a confirmed defect, with a `// Known defect: …` comment (verdict XFAIL; if it
  passes the reporter counts a FAIL).
- **INCONCLUSIVE** = the system was not available (entry criterion: API, namespace slot, queue, web,
  fault mode). **NOT RUN (precondition)** = an input of the harness is missing (`P3_NS`, webhook
  secret, an unimplemented Page Object). Neither is a FAIL.
- Every test that pays (every `@psp` test, or any test that calls `payOrder` or completes a checkout)
  takes its slot with `qa.slot(name, { payable: true })`. In namespace `base` a payable slot is NOT RUN
  (precondition): `payments are not allowed in the base namespace (RUNBOOK rule)`. The default
  (`payable: false`) changes nothing.

## How to run (members, against dev)

```bash
npm install && npx playwright install chromium       # once
P3_NS=dev-<you> npm run test:p3 -- --grep @F2         # or: cd quality/p3/system-tests && P3_NS=dev-<you> npx playwright test --grep @F2
npm run test:p3:list                                  # list tests
npm run lint:p3                                       # no-sleep guard + tag/title linter (exit ≠ 0 on a violation)
npm run typecheck:p3
node quality/p3/tools/p3-check.mjs --ns dev-<you>     # is my namespace there? (viewer-safe)
```

Reports: `quality/reports/p3/traceability.md|json` (matrix, also in the job summary),
`quality/reports/p3/html` (traces and screenshots of failures), `results.json`, `blob/`.

Branches: `quality/p3-<name>` from `quality/p3`; PR to `quality/p3`. Julián reviews every PR and
every change to the report; there are no cross-reviews between members. Definition of done: plan-v3 §5.
The environment is on demand (see [RUNBOOK.md](RUNBOOK.md) → "On-demand environment"): while it is
off, tests report INCONCLUSIVE, which is expected.
