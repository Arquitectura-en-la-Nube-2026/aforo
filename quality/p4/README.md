# Quality P4 — system-level non-functional verification (Delivery 4)

Run-time and design-time verification of quality-attribute scenarios C1–C6 against the **deployed**
Aforo system on GCP `dev` (`aforo-teamf`, `southamerica-east1`). Stimuli enter at the public gateway
(`/api/v1`) with breaker, idempotency and rate limiting active; design-time scenarios (C5, C6) work on
the deployment pipeline and the code. Thresholds are frozen in [`thresholds.json`](thresholds.json)
(tag `p4-thresholds`, committed before the first measured run). Report: Google Doc **team-E-p4**
(single editor: Julián), PDF submitted by **Fri Dec 18, 22:00** (Bogotá).

Member guides: [`tasks/`](tasks/) (`david.md` = Julián, as in D3). Environment operations: `RUNBOOK.md`
(written with the shared base). Branches: `quality/p4-<name>` from `quality/p4`, PR to `quality/p4`;
tactics (product code) on `<name>/<topic>` from `main`, PR to `main`, behind a flag whose default is
today's behaviour. **Julián reviews every PR and every change to the report**; PRs to `main`
need one human reviewer.

## 1. Scenarios

| ID | Attribute | Type | Approach | Main measure (threshold, source) | Owner | Tactic if it fails |
|---|---|---|---|---|---|---|
| C1 | Performance / scalability of the reservation at the opening | run | load-driven + limit-seeking + variation | inventory p95 (201) ≤ 300 ms [REPO E-02]; oversell 0; pool errors 0 | Julián (Claude Code); input: Huertas | T2 increase resources (by diagnosis); sharded counter → recommendation |
| C2 | Reliability: real faults under load | run | fault injection (FLT-01..04) | orphans 0 at +60 s; recovery ≤ 60 s; max/request ≤ 5.0 s [ASSUMPTION]; consistency 0 | Julián (Claude Code); input: Huertas | T1 deadline propagation + fail fast |
| C3 | Scalability / elasticity of the waiting room | run | load-driven + limit-seeking | degradation shape (not admitted 0 %); 5xx 0; join p95 ≤ 2 s [E-01] | Julián (Claude Code); input: Cristian | T4 increase resources (config) |
| C4 | Security: controls whose real behaviour is unknown | run | weakness exploitation + SAST/SCA/DAST | exploits/attempts 0/20 per abuse case [L4, E-08] | Julián (Claude Code); input: Sergio (scans: Daniel) | pre-decided per abuse case (below) |
| C5 | Deployability under load | design | change-based trial + load probe | failed requests in rollout/rollback 0 [D-19] | Julián executes (Claude Code); input: Cristian | warm-before-shift + gradual shift |
| C6 | Integrability of a new `OrderPaid` consumer | design | change-based trial | lines changed outside the new element to meet all consumer obligations 0 | Juan José (trial); Julián (Claude Code) completes if needed | use an intermediary (`@aforo/common/envelope`) |

Pre-decided C4 tactics: AC5a → fix `trust-proxy` hops; AC5b → sliding window / token bucket (+ C3 base ×1);
AC5c → fail-closed on queue routes (+ C3 base ×1); AC6 → timestamp + nonce = contract change →
recommendation; signed queue pass → recommendation.

## 2. Timeline (Bogotá) and owners

| When | What | Who |
|---|---|---|
| Wed 20:30 | Branch `quality/p4` with this README, guides and `thresholds.json` | Julián |
| Wed 20:30–22:45 | Shared base (image, two jobs, `make p4-*`, `lib/`); members write scripts against Prism (no GCP) | Julián + Claude Code / all |
| **Wed 22:30** | **`thresholds.json` committed and tagged** | Julián |
| Wed 22:45 | Infra PR (jobs, bucket, SQL users, `p4_flags_json`) to `main` reviewed by Huertas → merge → tag `v1.0.0-p4-base` → merge `origin/main` into `quality/p4` | Julián, Huertas |
| Wed 23:00–23:45 | Environment ON: `p4-up` → `p4-image` → `p4-bootstrap` (SQL privilege check) → 30 s smoke → `p4-down` | Julián |
| Thu 06:00–20:45 | Measured runs (order: C1-F, C1-N, C1-P/P100/K/R, C2-A/B, C5 → C2-C, C3 gate, C3, C4, C2-D, C6, `deploy-all` rehearsal) | Julián operates; owners measure |
| Thu 09:00 | Plan B trigger (no valid measured run → k6 on GitHub Actions runners) | Julián |
| Thu 12:00 | C6 checkpoint; scans + `candidates.md` | Juan José; Daniel |
| Thu 14:00 | C3 / C3' decision | Julián + Cristian |
| Thu 18:00 | Report sections 3–4 transcribed | Daniel |
| **Thu 23:00** | **Merge cut-off to `main`** (only tactics of scenarios with a measured FAIL) | Julián |
| Fri 05:45–13:45 | Deploy tactics → control runs (all flags off) → re-verification per tactic → combined config → P3 regression → `p4-down` | Julián operates; owners measure |
| **Fri 15:00** | `results/results-C<n>.md` from every owner | owners |
| Fri 15:00–20:00 | Single-voice write-up, one review, test PDF at 20:00 | Julián |
| **Fri ≤ 22:00** | **PDF submitted** | Julián |

The Saturday 9:00 presentation is not part of the deliverable; it is prepared after submission.

### Thu 17 Dec — timeline and ownership

Supersedes the Thursday rows of the table above, which stays unchanged. Each scenario's oracle gets an independent
challenger review by the lead's side before its first measured run; member contributions are non-blocking input,
never a gate (review model: [`DEVIATIONS.md`](DEVIATIONS.md) §1, §7). C5 reps 2–3 rerun `make deploy SERVICE=orders` on
the same `main` commit; merges to `main` are frozen from the first C5 rep until rep 3's rollback
([`DEVIATIONS.md`](DEVIATIONS.md) §9).

| # | Time | Step | Notes |
|---|---|---|---|
| 6.1 | 08:45 | `p4-up` → `p4-image` → `p4-check`; post `68/REVIEW-REQUEST C1` | — |
| 68.a | ≤ 09:40 | docs pushed between steps | no run in flight |
| 6.2 | 09:45 | C1 calibration | |
| 6.3 | 10:00 | C1-F (first measured C1 run: `pre-review` if no C1 review result yet) → extractor completeness check | |
| 6.4 | 10:15 | **C1-N r0 + r1..r3 on schedule** → C1.M6 value | no wait for any member |
| 68.b | 11:00 | Soracipa check: nothing on `quality/p4-daniel` → Claude Code writes scans + candidates (subagent, off the critical path) | |
| 6.5 | 11:15 | C1-P, C1-P100 (r0 + 3), C1-K 2 explicit levels, C1-R ×1 | |
| 68.c | 12:00 | Medina checkpoint on `quality/p4-c6-trial` → use / complete / perform; C2 scripts pushed + REVIEW-REQUEST C2; Soracipa deadline | |
| 68.d | ≤ 12:30 | `diagnosis/c1-queries.md` + C1 diagnosis (Claude Code) → T2 diff / T1 work starts | |
| 6.6 | 13:00 | C2-A, C2-B (r0 + 3) | |
| 68.e | ≤ 13:45 | c5 scripts + REVIEW-REQUEST C5; `Waiting for Julián`: #76 approval (human) + merge ≤ 14:00, `<prev>` recorded, main merge freeze | |
| 6.7 | 14:15 | C5 ×3 per `DEVIATIONS.md` §9 (only if #76 on `main`; else C2-C only and C5 gap) **then** C2-C ×3 | freeze until C5 rep 3 rollback |
| 68.f | 15:00 / 15:45 | Cristian `c3/prediction.md` due 15:00; else Claude Code commits it by 15:45 | must precede 16:00 |
| 6.8 | 15:30 | C3 gate → recommendation (decision HUMAN-ONLY, default (b)) | REVIEW-REQUEST C3 ≤ 15:00 |
| 6.9 | 16:00 | C3 base r0 + ×3 | |
| 6.10 | 18:30 | C4 (REVIEW-REQUEST C4 ≤ 17:00; order proposal by 18:00: keep AC6, cut AC5 variants first) | no wait for Sergio |
| 6.11 | 19:45 | C2-D ×1 | |
| 6.12 | 20:15 | C6 window with the trial branch from 68.c (trial Terraform vs guard = Julián's call) | |
| 6.13–6.15 | 20:45 → | `deploy-all` rehearsal, **`p4-down` mandatory 21:15 + verify**, evidence commit | |
| 6.16 | ≤ 23:00 | T1/T2 PRs by Claude Code; human approval + Julián merge ≤ 23:00 | |
| Fri | 10:00 / 12:00 | Sergio drafts / Huertas + Cristian drafts → read as input | never waited for |
| Fri | 15:00 | all `results/results-C<n>.md` by Claude Code (for Julián) | |

| Scenario | Scripts + runs + results (Claude Code for Julián) | Non-blocking contribution (member, deadline) |
|---|---|---|
| C1, C2 | `scripts/c1*`, `scripts/c2*`, runs, `diagnosis/c1-queries.md`, C1/C2 diagnosis, T1/T2 PRs to `main`, `results/results-C1.md`, `results/results-C2.md` | Huertas: `results/drafts/C1-C2-huertas.md` (Fri 12:00); optional review of the T1/T2 PRs (before merge) |
| C3 | `scripts/c3-sse.mjs`, `c3.metrics.mjs`, `c3-gate.mjs` + gate entry, `c3/cooldown.md`, gate recommendation, runs, `results/results-C3.md` | Cristian: `c3/prediction.md` (Thu 15:00); `results/drafts/C3-C5-cristian.md` (Fri 12:00) |
| C4 | `security/ac3–ac6.mjs`, `scripts/c4.metrics.mjs`, runs, `security/triage.md`, `security/finding-ci-wif.md`, `results/results-C4.md` | Sergio: `security/drafts/manual-repro-sergio.md`, `security/drafts/triage-sergio.md` (Fri 10:00); Daniel: `p4-security-scans.yml` + `security/candidates.md` (Thu 12:00) |
| C5 | `scripts/c5.js`, `c5.metrics.mjs`, execution (reps per `DEVIATIONS.md` §9), `results/results-C5.md` | Cristian: `results/drafts/C3-C5-cristian.md` (Fri 12:00) |
| C6 | completes the trial if needed, `c6/*`, 20:15 window, `results/results-C6.md` | Juan José: trial on `quality/p4-c6-trial` + `c6/time-log.md` (checkpoint Thu 12:00) |

**Minimum-valid cut (adopted Thu 08:15):**
- **C1-K: 2 levels** (exploratory, 1 run each; no 3-rep confirmation at the knee). 500 (= P) is measured by C1-P; the
  adjacent level follows C1-P's median result (250 if FAIL, 750 if PASS), plus one more toward the knee if time
  allows; the full rule is in `DEVIATIONS.md` §2, written before running.
- **C1-R ×1**, **C2-D ×1**: single-rep observations ("1 rep — indicative, not a scenario verdict"); no `--aggregate`.
- **≥ 3 counted reps for every measured verdict** (C1-N, C1-P, C1-P100, C2-A, C2-B, C2-C, C5, C3 base); integrity
  measures on every rep; the `r0` conditioning run is kept before every variant's reps.
- **Friday control runs with all flags off are kept** before each re-verification block.
- Anything that does not fit its slot is skipped and recorded as a gap (no window is extended without Julián).

## 3. Run protocol (fixed; `make p4-run` enforces what it can)

Only Julián runs against GCP (`make p4-run …` from his machine). **No member-triggered runs via CI/WIF**
(the `github-ci` service account is `roles/owner` and WIF only checks the repository — this is a C4 finding
candidate). Members prepare scripts, `scenarios.json` entries and metric extractors; they get evidence
folders back and analyse them.

Per variant: `p4-check` (served digests + config → `env.json`) → seed a **new event per run** →
oracle preflight (0 locks, 0 ACTIVE reservations, connections per DB user, instances per service at t0) →
**calibration** (first time per scenario: the real script against `/health/live` at the same rate/shape;
generator CPU ≤ 70 %) → **conditioning run `r0`** (discarded, declared) → **3 counted reps** (`r1..r3`),
each: warm-up (except C1-F, C3) → measure → fault at t = 30 s if any → oracle at +60 s → verdict.

- Verdict per rep: `C<n>-<VARIANT>-<phase>-r<k> | PASS/FAIL/INCONCLUSIVE | measure=value (threshold)`.
  Scenario verdict on the **median** of valid counted reps; integrity measures checked on every rep.
- **INCONCLUSIVE only if**: generator CPU > 70 %, calibration failed, preflight failed, served
  digests/config differ from `env.json`, C3 cool-down not verified. **Never** because of dropped iterations:
  scripts set `maxVUs ≥ total arrivals`; any dropped iteration is reported as an unserved arrival and
  counted as a failed request.
- Client/server divergence check only in calibration and C1-N, on 2xx.
- Friday: a **control run** (all tactic flags off, new images) before each re-verification block.
  Each flag toggle (`make p4-flag SERVICE=<svc> NAME= VALUE=`) is a new all-at-once revision: verify 100 % +
  warm-up + preflight (~10 min).
- At most one extra run per INCONCLUSIVE variant; the INCONCLUSIVE stays in the index with its cause.

## 4. Evidence format

```
quality/p4/evidence/
  INDEX.md                      # one row per run: run-id | scenario | verdict | git SHA | thresholds SHA | job execution | time
  <run-id>/
    run.json                    # scenario, variant, phase, rep, git SHA, thresholds SHA, operator, start/end UTC
    env.json                    # served digest per unit (9), Cloud Run config (min/max/concurrency/flags), Cloud SQL tier/max_connections/CPU at t0,
                                # Redis state, instances per service at t0, p4_flags
    calibration.json            # only for cal runs: generator CPU, achieved rate, dropped
    k6-summary.json | summary.json
    series.ndjson               # (series-<task>.ndjson when tasks > 1) one JSON object per request:
                                # { t, scenario, pop, status, duration_ms, cid, idem } — normalised by the runner from the
                                # k6 CSV (tags scenario/pop/idem/cid); .mjs generators write the same format themselves
    activity.ndjson             # task 0 only: pg_stat_activity samples every 1 s (usename, state, wait_event_type, wait_event, count)
    oracle.json                 # task 0 only: preflight + post-run oracle results
    timeline.csv                # t, event (fault_start, fault_end, shift_start, revision_100, …), source (job | operator p4-mark)
    logs.ndjson                 # exported by p4-run AFTER the job (Cloud Logging, CORRELATION_PREFIX + run window)
    monitoring.json             # exported by p4-run AFTER the job (instances, request counts by class, startup latency)
    metrics.json                # computed by p4-run locally: lib/metrics.mjs → scripts/<cN>.metrics.mjs
    verdict.txt                 # one line per measure (n/a if the measure's variants exclude the run) + the rep verdict
```

## 5. Interfaces of the shared base (code against these while the base is being built)

| Piece | Interface |
|---|---|
| Scenario registry | `quality/p4/scenarios.json`: per scenario/variant `{ script, metrics, seed: { capacity, ttlSec, maxPerPerson, salesStartOffsetSec }, fault: { id, atS } \| null, tasks, durationS, oracleDelayS }`. Owners edit **their** entries |
| Script env | `BASE_URL`, `RUN_ID`, `CORRELATION_PREFIX` (`p4-<run-id>`), `OUT_DIR`, `EVENT_ID`, `SECTOR_ID`, `SECTOR_CAPACITY`, `WARMUP_EVENT_ID`, `WARMUP_SECTOR_ID`, `VARIANT`, `PHASE`, `REP`, `TASK_INDEX`, `TASK_COUNT`, `CALIBRATION` (`1` → target `/health/live` with the same shape), `DRY` (`1` → local run against Prism; `login()` returns a fixed dummy token without any HTTP call) |
| k6 helpers | `lib/k6/aforo.js`: `login(email)` → token; `createOrder(token, body, key, tags)`; `headers(token, extra)` (adds `X-Correlation-Id: ${CORRELATION_PREFIX}-<uuid>`, `X-Queue-Pass` placeholder); `measureTags(extra)` / `warmupTags()` |
| Oracle (`lib/oracle.mjs`, runs in the job, **task 0 only**) | `preflight({ eventId })`, `orphans({ eventId, byPopulation })`, `consistency({ eventId })`, `sampleActivity({ everyMs, out })` → stop fn, `mark(event, extra)` |
| Injectors (`lib/inject.mjs`, task 0 only) | **FLT-01** `holdRowLock({ sectorId, seconds: 5 })` · **FLT-02** `terminateBackends({ users: ['inventory','orders'] })` · **FLT-05** `redisBusy({ ms: 2000 })` (EVAL busy-loop). FLT-03/04/06 are operator actions with `make p4-mark` |
| Series | `series[-<TASK_INDEX>].ndjson`, fields of §4 exactly; extractors read only this file (never the raw k6 CSV). The population is also in the correlation id (`${CORRELATION_PREFIX}-pr-<uuid>`) |
| Metrics extractor | `scripts/<cN>.metrics.mjs` exports `extract({ summary, series, activity, oracle, timeline, logs, monitoring, env, run })` → `{ <measureId>: value \| { value, detail } }` with the measure ids of `thresholds.json`. Runs on Julián's machine inside `p4-run`, after the job (not in the job) |
| Verdict | `node lib/verdict.mjs --run evidence/<run-id>` and `--aggregate C1 --variant P --phase base` (median over r1..r3); applies each measure only to its `variants` in `thresholds.json` |
| Seed | `lib/seed.mjs seedEvent({ ns, capacity, ttlSec, maxPerPerson, salesStartOffsetSec })` → `{ eventId, sectorId }` (operator side, reuses the P3 seed-job override) |

Local check without GCP: `make mock SERVICE=orders` (Prism on :4010), then
`DRY=1 BASE_URL=http://localhost:4010 k6 run quality/p4/scripts/c1.js -e VARIANT=N` (k6 0.55.0 binary; no Docker needed).
A second mock: `make mock SERVICE=queue PRISM_PORT=4011`.

## 6. ID conventions

| ID | Meaning | Example |
|---|---|---|
| `C1..C6` + measure id | scenario and measure, exactly as in `thresholds.json` | `C2.R3` |
| run id | `<scenario>-<variant>-<phase>-r<k>`, lowercase; phase ∈ `cal, base, ctl, t1, t2, ac5a, ac5b, ac5c, t4, c5t, c6t, all`; `r0` = conditioning (discarded); repeat of an INCONCLUSIVE adds `-x2` | `c1-p-base-r2`, `c2-a-t1-r1`, `c1-p-ctl-r1` |
| event namespace | `p4-<run-id>` (one fresh event per run) | `p4-c1-p-base-r2` |
| `DEF-06`, `DEF-07`, … | defects **found** in D4 (continues D3's DEF-01..05) | `DEF-06 orphan seats after fault A (Pa)` |
| `FLT-nn` | faults **injected** | FLT-01 row lock 5 s · FLT-02 backend termination · FLT-03 orders revision replacement · FLT-04 PSP timeout · FLT-05 Redis EVAL busy-loop · FLT-06 poison message to the new C6 subscription |
| `AC3..AC6` | abuse cases (AC4a/b/c, AC5a/b/c, AC6a/b/c sub-variants) | `AC5b` |
| `T1, T2, T4`, `T-AC5a`… | tactics | `T1 deadline propagation` |
| tags | `v1.0.0-p4-base` (before tactics), `v1.0.0-p4-tactics` (after), `p4-thresholds` | — |

## 7. Rules for everyone (and for Claude Code)

- English in code, comments, logs, commits; the report is in Spanish.
- **Do not design a test to pass** (or to fail): the expected value comes from `thresholds.json` and its
  source, never from what the system currently does. Never relax an oracle after seeing a result.
- **Never disable or bypass the mechanism under test** (breaker, idempotency, rate limit, IAM, signature).
  The only declared exception is the C3 rate-limit representational equivalence, decided by Julián.
- **Thresholds are frozen** in `thresholds.json`; a change after the tag invalidates the runs.
- Never commit secrets, tokens, the webhook secret or SQL passwords; never log JWTs or queue passes.
- Do not run `make`, `terraform` or `gcloud` against dev: Julián is the only operator.
