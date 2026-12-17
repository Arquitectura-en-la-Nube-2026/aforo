# P4 — C1/C2 analysis draft (+ optional PR review) · Juan Esteban (Huertas)

**Branch:** `quality/p4-juan-esteban` (from `origin/quality/p4`) → PR to `quality/p4`. Julián reviews.
**Conventions:** [`../README.md`](../README.md).

## Assignment — Thu 17 Dec

This section is your assignment. Scripts, runs, extractors, `diagnosis/c1-queries.md`, the T1/T2 PRs and
`results/results-C1.md`, `results/results-C2.md` are **not** yours (Claude Code for Julián). You have no online window
and no backup-operator role.

**Your contributions** (non-blocking; branch `quality/p4-juan-esteban` from `origin/quality/p4` → PR to `quality/p4`):
- **Analysis draft of the C1/C2 results + diagnosis notes for the tactics**, written from the evidence folders
  (`quality/p4/evidence/`) as data appears: `quality/p4/results/drafts/C1-C2-huertas.md`, by
  **Fri 18 Dec 12:00 (Bogotá)**.
- **Optional:** approve PR #76 (C5) before Thu 17 Dec 14:00 (Bogotá); PRs to main need one human reviewer.
- **Optional:** review the T1/T2 PRs to `main` as PR comments, before merge (opened by Claude Code for Julián by
  Thu 17 Dec 23:00 (Bogotá)).

Julián reviews your contribution (PR to `quality/p4`).
Timeline: [`../README.md`](../README.md) §2 "Thu 17 Dec — timeline and ownership"; review model:
[`../DEVIATIONS.md`](../DEVIATIONS.md).

### Links

- [`../README.md`](../README.md) (conventions, §2 timeline and ownership)
- [`../thresholds.json`](../thresholds.json) (measure IDs and thresholds — frozen)
- [`../evidence/INDEX.md`](../evidence/INDEX.md) (one row per run: run-id, verdict, git SHA, thresholds SHA)
- Scenario spec: [C1 spec](#2-c1--reservation-at-the-opening-real-admission-pulses)
- Scenario spec: [C2 spec](#3-c2--real-faults-under-load-during-the-sale)
- Scenario list: [`../README.md#1-scenarios`](../README.md#1-scenarios)

### Acceptance criteria for your draft(s)

- Written in **Spanish** (the report is in Spanish); identifiers, IDs and paths stay as they are.
- **Every claim cites its evidence**: run-id(s) as listed in [`../evidence/INDEX.md`](../evidence/INDEX.md) and the
  evidence path (`quality/p4/evidence/<run-id>/…`); a claim without a run-id or path is not accepted.
- Uses the **measure IDs and thresholds of [`../thresholds.json`](../thresholds.json)** exactly (e.g. `C1.M1 ≤ 300 ms`,
  `C2.R3 ≤ 5.0 s`, `C3.S1`, `C4.X1`, `C5.D1`) and **never changes, re-derives or proposes** a threshold.
- **Does not issue its own verdicts.** Verdicts (PASS/FAIL/INCONCLUSIVE) come only from the computed results
  (`INDEX.md`, `results/results-C<n>.md`); the draft gives interpretation and diagnosis only (why, which resource,
  which tactic the evidence points to, threats to validity).

For C1–C2: diagnosis notes tie each saturation/fault observation to the instrument that shows it (activity samples /
`wait_event`, platform 429, per-service latency, oracle orphans by population); notes on T1/T2 follow the diagnosis
tree, without deciding merges.

---

## Reference plan (Wed 16 Dec) — superseded by the Assignment above; deliverables, owners and deadlines below do NOT apply

> Kept for context only. The scenario specs (elements, response measures, stimulus/fault/attack/change models)
> remain the specification of each scenario; thresholds are those of `../thresholds.json`. Everything below
> about who delivers what, branches, tactics, backups, online windows, checkpoints and deadlines is superseded.

Former header (Wed 16 Dec):

**Tactics:** `juan-esteban/deadline-propagation-inventory`, `juan-esteban/deadline-propagation-orders` (from `main`,
PR to `main`, flag `DEADLINE_PROPAGATION`, default `off`); T2 is a Terraform diff Julián applies.
**Extra role:** backup operator and backup reviewer — you review Julián's base PRs (Wed 22:30–23:00) and you can run the
RUNBOOK with Julián on a call if he is unavailable. **Conventions:** [`../README.md`](../README.md).

### 1. Scope and why
C1 and C2 cover the two most critical risks (R1 inventory integrity at the opening, P×I 25; R2/R5/R9 faults during the
sale) and the D2 feedback (real faults: latency, loss of communication, container termination). The critical path of
D4 goes through you: first verdicts Thu morning → diagnosis → T1/T2 merged by **Thu 23:00** → re-verification Fri.

### 2. C1 — reservation at the opening (real admission pulses)

| Element | Content |
|---|---|
| Source | Distinct authenticated buyers released by the waiting room in batches |
| Stimulus | `POST /api/v1/orders` (quantity 1–4, unique Idempotency-Key) in **pulses of 500 every 5 s** (`ADMISSION_BATCH_SIZE=500`, 5 s tick) with 0–3 s human reaction jitter |
| Artifact | The system at its entry point (gateway → orders → inventory → Cloud SQL) |
| Environment | Sale open, freshly published event, after warm-up; dev config recorded in `env.json` (orders max 1, inventory max 3 × pool 2, `db-f1-micro`); Redis on |
| Response | Each request gets 201 `PENDING_PAYMENT` or 409 `SOLD_OUT`/`LIMIT_EXCEEDED` (problem+json); nothing is oversold |
| Response measure | M1 inventory `POST /internal/v1/reservations` p95 (201 only) **≤ 300 ms** [REPO E-02] · M2 same for 409 (report) · M3 oversell **= 0** every rep [E-02] · M4 pool-exhaustion errors / requests **= 0** [E-02] · M5 seats held without order at +60 s (observation) · M6 entry p95 (201 only; 409 reported) ≤ **2 × median p95 of C1-N** [ASSUMPTION, value committed after C1-N, before C1-P] |

Stimulus model (open workload; `maxVUs ≥ total arrivals`):

| Variant | Model | Data |
|---|---|---|
| F cold open | P without warm-up, orders/inventory verified at 0 — **first run on Thu (07:15)**, 1 run, reported apart | 2,000 seats |
| N nominal | `constant-arrival-rate` 20 it/s × 60 s after warm-up 5 it/s × 30 s | 2,000 seats |
| P pulsed (main) | 4 k6 scenarios with `startTime` 0/5/10/15 s, 500 arrivals each spread over 0–3 s = 2,000 in ~18 s | 2,000 seats |
| P100 oversell | same as P | **100** seats (M3) |
| K knee | pulses of 100/250/500/750 every 5 s, 4 pulses per level; 1 exploratory run per level + 3 reps at the last level that passes and the first that fails | 2,000 seats |
| R recovery | after the last pulse of P, back to 20 it/s × 60 s; p95 vs N (report) | — |

Mix: 100 % order creation; 1 buyer = 1 reservation; tokens created in `setup()` outside the measure; `X-Queue-Pass` is
sent (not verified, D-07: the stimulus models already-admitted traffic). **Approach:** load-driven (N) + limit-seeking
(P, K, R) + variation (F, seat count). **Mapping:** generator = `scripts/c1.js -e VARIANT=…`; point = public
`POST /api/v1/orders`; reset = new event per run + preflight; instruments = inventory/orders `httpRequest.latency` by
correlation prefix, k6, `activity.ndjson` (wait_event `Lock` vs clients waiting for the pool), orders platform 429.
**Verdict rule:** PASS ⇔ M1 ≤ 300 ∧ M3 = 0 ∧ M4 = 0 (median of r1..r3; M3 on every rep); M6 secondary.

Expected / unknown: N PASS likely (75 ms measured at 20/s). P: FAIL likely in M1 or M4 but **where** is unknown —
(a) hot row lock on `sector_availability`, (b) inventory pool (6 connections, 5 s acquire), (c) orders max 1 × 80
(platform 429 before inventory sees the burst: then M1 may pass while the client fails). P100: M3 = 0 expected
(confirmatory, declared as such).

Diagnosis tree → T2 (fixed before running):

| If saturates… | Tactic | Change |
|---|---|---|
| orders (platform 429, single instance) | *Manage resources: increase resources* | orders `concurrency` + `DB_POOL_MAX` within ADR-0005; **not** max instances (in-memory breaker) |
| inventory pool (pool wait, no lock wait) | *increase resources / introduce concurrency* | inventory `DB_POOL_MAX` 2→4, max 3→4, within `max_connections=25` |
| row lock (wait_event `Lock` dominant) | sharded counter → **recommendation only** | apply T2 anyway to show it does **not** move the knee (that is the diagnosis evidence) |

### 3. C2 — real faults under load during the sale

| Element | Content |
|---|---|
| Source | Infrastructure faults (DB, network to DB, execution platform) and an external dependency (PSP) |
| Stimulus | One fault per run (FLT-01..04) injected at t = 30 s with purchase load running |
| Artifact | Order-creation saga (orders → inventory → DB); for D also orders + payment adapter + breaker |
| Environment | Open 20 it/s `POST /orders` (2,000 seats) after warm-up; for D also 5 it/s payment-intents. Two populations at 50 %: **Pr** retries 5xx/timeout/429 with the **same Idempotency-Key** after 2 s, up to 3 attempts (what the UI does, `buy-screen.tsx:55-57`); **Pa** abandons on any error |
| Response | Bounded response per buyer (2xx or problem+json); self-recovery; no seat held without an order; no inconsistencies |
| Response measure | R1 orphan seats at fault_end + 60 s, per population **= 0** [E-02] · R2 recovery **≤ 60 s** [E-03] · R3 max latency per request during the fault **≤ 5.0 s** [ASSUMPTION: connect 0.5 + response 2.0 + **orders pool acquire 2.0** + gateway 0.5] · R4 consistency (oversell, >1 ACTIVE per buyer, PENDING without reservation, self-409 for Pr) **= 0** · D only: R5 payment-intent p95 with circuit open ≤ 50 ms [D-18/E-06, control/confirmatory] · R6 5xx on `POST /orders` during PSP fault = 0 and double charges = 0 [E-06] |

Fault model: **FLT-01 (A)** oracle holds `SELECT … FOR UPDATE` on the sector row for 5 s (lib `holdRowLock`), 120 s run ·
**FLT-02 (B)** `pg_terminate_backend` of `inventory` and `orders` backends (instantaneous), 120 s run · **FLT-03 (C)**
orders revision replacement all-at-once via `make p4-flag SERVICE=orders NAME=P4_REV VALUE=<run-id>` (operator
action by Julián, declared exception to "no apply during a measured run"; start = `p4-mark fault_start` when the apply
is launched, end = `p4-mark fault_end` at new revision 100 %), 180 s run · **FLT-04 (D)** `make fault MODE=timeout` then `none` (Julián, ~1 min
propagation each, mock min 1 during the test, declared), 240 s run. Out of the model (Limitations): pure inter-service
latency, full Cloud SQL outage, Redis loss, combined faults.

**Approach:** fault injection with clients using the system. **Mapping:** generator = `scripts/c2.js` (two k6
scenarios = two populations, 10 it/s each); injection in the job (A, B) or by the operator with `make p4-mark` (C, D);
instruments = per-request series (`series.ndjson`: t, scenario, pop, status, duration_ms, cid, idem), oracle crossing ACTIVE reservations (inventory
DB) × orders (orders DB) by `reservation_id`, orders logs (`breaker_state`, from `logs.ndjson` exported by `p4-run`), PSP journal (D, read in task 0 with the runner
SA's `datastore.viewer`). **Verdict rule:** FAIL if
R1 > 0 (any population) ∨ R2 > 60 s ∨ R3 > 5.0 s ∨ R4 ≠ 0 (D: ∨ R5 > 50 ms ∨ R6 ≠ 0). First 2xx awaited by observable
condition, never fixed time. Verdict per fault: C2-A, C2-B, C2-C, C2-D.

Expected / unknown: A — R3 uncertain now that the budget is 5 s; R1 uncertain per population (Pa: orders gives up at 2 s
and inventory commits → orphans likely; Pr: the idempotent retry may heal them **or** hit `reservation_one_active` →
self-409). B unknown (does `pg` drop broken connections or hand them out dead?). C unknown, PASS plausible (drain on
SIGTERM declared, never observed under load). D: R5 PASS likely; R6 unknown (orders 1 × 80, no bulkhead).

### 4. Tactics you own
- **T1** *Detect/prevent faults: timeout* → **deadline propagation + fail fast**. orders sends its remaining budget
  (header, e.g. `X-Request-Deadline`, internal only — check `contracts/conventions.md`; if a header must be added to an
  internal contract, that is a contract PR first); inventory runs `SET LOCAL lock_timeout` / `statement_timeout` within
  that budget and acquires the pool within it; rollback if the caller is gone (no orphan commit). Pattern: timeout
  budget. Two PRs (inventory, orders), flag `DEADLINE_PROPAGATION` default `off`, unit test asserting the `off` path is
  unchanged. **No** compensation with `release` (idempotency-cache integrity bug) → recommend deferred release via
  housekeeping (ADR-0002).
- **T2** per the diagnosis tree (Terraform diff in your PR description; Julián applies). Record connection budget.
- Only a tactic of a scenario with a **measured FAIL** is merged. Cut-off **Thu 23:00**.
- Re-verification Fri (same stimulus, environment, thresholds), each block after a control run with all flags off:
  T1 on → C2-A ×3, C2-B ×1, C1-P ×3 (trade-off); T2 on → C1-P ×3, C1-K knee level, C2-A ×1, C2-B ×1; combined
  config → C1-P ×1, C2-A ×1.

### 5. Deliverables
| Path | What |
|---|---|
| `quality/p4/scripts/c1.js`, `c1.metrics.mjs` | all variants; `maxVUs ≥ total arrivals`; `measure` vs `warm_up` tags |
| `quality/p4/scripts/c2.js`, `c2.metrics.mjs` | two populations; per-request series with population + key |
| `quality/p4/scenarios.json` (your entries) | seed shape, fault id/time, duration, oracle delay |
| `quality/p4/diagnosis/c1-queries.md` | how you separate lock vs pool vs orders (activity samples, platform 429, logs) |
| `quality/p4/results/results-C1.md`, `results-C2.md` | verdict table (`run-id | measure=value (threshold) | verdict`), ≤ 5 lines of diagnosis, trade-off observed. **Fri 15:00** |
| Tactic PRs | T1 (2 PRs) + T2 diff, tests green, P3 green |

Report text (Spanish; Julián edits into one voice): sections 3–4 of C1 and C2 are transcribed by Daniel; you write in
`results-C<n>.md` the input for **§5** ("Comandos: `make p4-run SCENARIO=c1 VARIANT=P PHASE=base REP=1`…; tabla de
reps con mediana [mín–máx]; veredicto por medida") and **§6** (row: escenario / primer veredicto / diagnóstico /
tactic con categoría y pattern / veredicto después / costo; ≤ 1 paragraph per tactic with trade-offs observed).

### 6. Interfaces to the shared base
`README.md` §5. You consume: script env, `lib/k6/aforo.js`, `lib/inject.mjs` (FLT-01, FLT-02), `lib/oracle.mjs`
(`orphans` with `byPopulation`, `consistency`, `sampleActivity`), `lib/verdict.mjs`. The population of a request must
be recoverable from its correlation id (e.g. `${CORRELATION_PREFIX}-pr-<uuid>`) so the oracle can attribute orphans.

### 7. Assumptions while blocked
| Missing | Assume | Verified by Julián |
|---|---|---|
| Base not ready | interfaces of `README.md` §5; test with `DRY=1` against Prism | Wed 23:45 |
| `qa_reader` cannot see `wait_event` | sampling done by a read-only user that can (declared) | Wed 23:30 |
| Which resource saturates | prepare both T2 diffs | Thu 11:00 |
| Header for the deadline not in a contract | propose the contract change in its own PR; T1 can start using the existing timeout config | Thu 20:00 |

### 8. Checkpoints
Wed 22:45 scripts run with `DRY=1` · Wed 22:30–23:00 review base PRs · Thu 07:15–12:30 your runs (be online) ·
Thu 11:00 C1 diagnosis · Thu 20:00 T1 PRs open · **Thu 23:00 merged** · Fri 06:45–13:00 re-verification ·
**Fri 15:00** results files.

### 9. Acceptance criteria
- ≥ 3 valid counted reps per C1 variant (N, P, P100) and per C2 fault A, B (C, D measured with the same `c2.js`).
- Each verdict line traceable to a run id, git SHA and the `thresholds.json` SHA.
- Diagnosis backed by evidence (activity samples, platform 429, latency per service), not by opinion.
- T1 with unit tests (including `off` = old path), P3 regression green with all flags on.
- Re-verification with the same stimulus/environment/thresholds + trade-off runs of §4.

### 10. Using Claude Code safely
- Give it this guide, `README.md` and `thresholds.json`. Tell it: the expected values come from `thresholds.json`,
  **never** from current system behaviour; do not tune the stimulus until it passes (or fails).
- Never disable or work around the breaker, idempotency or rate limit; never change thresholds.
- It must not run `make`, `terraform`, `gcloud` against dev; it may run k6 locally against Prism.
- Review every oracle it writes: a permissive oracle (e.g. counting 409 as success for R1) is a test designed to pass.

```text
Repo aforo. Branch quality/p4-juan-esteban from origin/quality/p4. Read quality/p4/README.md,
quality/p4/tasks/juan-esteban.md, quality/p4/thresholds.json, quality/p4/scenarios.json and quality/p4/lib/.
Implement quality/p4/scripts/c1.js (variants F,N,P,P100,K,R) and c2.js (populations Pr/Pa) exactly as the
guide specifies (open workload, maxVUs >= total arrivals, measure/warm_up tags, correlation ids with the
population), plus c1.metrics.mjs and c2.metrics.mjs returning the measure ids of thresholds.json.
Expected values come only from thresholds.json; do not design the test to pass or fail; never bypass the
breaker, idempotency or rate limit. Do not run make, terraform or gcloud. Verify with
DRY=1 BASE_URL=http://localhost:4010 k6 run … against `make mock SERVICE=orders`. English, Conventional
Commits (test(quality): …). PR to quality/p4.
```
