# P4 — deviations from the plan

Revised Thu 17 08:46 by brief 68 (lead's decision 08:37): review model and ownership rewritten in place; history in git.

Recorded Thu Dec 17 08:15 (Bogotá). Append only: later entries go below with their time; never rewrite a row, except
revisions a brief authorizes in place (noted above).
Plan of reference: `README.md` and the member guides `tasks/*.md` as frozen on `quality/p4`.

## 1. Authorship of member scripts

Scenario scripts and extractors are produced centrally on `quality/p4` by Claude Code (operating for Julián) from the
frozen guides, so the Thursday window starts on time and the critical path does not depend on member availability
(lead's decision, Thu 08:37). Member contributions are listed in each guide's "Assignment — Thu 17 Dec" section.

| Artifact | Planned author (guide) | Actual author | Why | Mitigation |
|---|---|---|---|---|
| `scripts/c1.js`, `scripts/c1.metrics.mjs` | Huertas (`tasks/juan-esteban.md` §2, §5–§6) | Claude Code (for Julián) | scripts produced centrally on `quality/p4` so the Thursday window starts on time and the critical path does not depend on member availability (lead's decision, Thu 08:37) | independent challenger review by the lead's side before the first measured run of the scenario (§7); member review optional input; results file written by Claude Code for Julián, member draft as input |
| `scripts/c2.js`, `scripts/c2.metrics.mjs` | Huertas (`tasks/juan-esteban.md` §3, §5–§6) | Claude Code (for Julián) | same | same |
| `scripts/c5.js`, `scripts/c5.metrics.mjs` | Cristian (`tasks/cristian.md` §3) | Claude Code (for Julián) | same | same |
| `scripts/c3-sse.mjs`, `scripts/c3.metrics.mjs`, `scripts/c3-gate.mjs` + `scenarios.json` gate entry (`c3`) | Cristian (`tasks/cristian.md` §2, §4–§5) | Claude Code (for Julián) | same | same |
| `security/ac3.mjs`, `ac4.mjs`, `ac5.mjs`, `ac6.mjs`, `scripts/c4.metrics.mjs` | Sergio (`tasks/sergio.md` §2, §6–§7) | Claude Code (for Julián) | same | same |
| `.github/workflows/p4-security-scans.yml`, builder of `security/candidates.md` | Soracipa (`tasks/daniel.md` §2–§3) | Soracipa; **Claude Code (for Julián) if nothing is pushed on `quality/p4-daniel` by 11:00** (no confirmation step) | same | same |
| C6 trial (`functions/ticket-issuance-stub/`, Terraform diff on `quality/p4-c6-trial`) | Medina (`tasks/juan-jose.md`) | Medina; **Claude Code (for Julián) if the 12:00 checkpoint has nothing usable** (completes usable partial work; mixed authorship recorded with times) | critical path independent of member availability (lead's decision, Thu 08:37); planned checkpoint 12:00 | independent challenger review by the lead's side before the first measured run of the scenario (§7); member review optional input; results file written by Claude Code for Julián, member draft as input; if Claude Code performs or completes the trial, I4 effort is recorded as AI-assisted (limitation, §6 and `results/results-C6.md`) |

**Review model (applies to every row above; replaces the owner-review mitigation, brief 68 §1.2):**
- **Independent challenger review by the lead's side** (the chat orchestrator, for Julián) of each scenario's oracle —
  success conditions, generator stimulus vs guide, extractor measure logic, no threshold literals — **before the first
  measured run of that scenario**. As soon as a scenario's scripts are pushed, a `68/REVIEW-REQUEST C<n>` line is posted
  in the live status and the review is listed in `Waiting for Julián`; the result comes back as a brief file in
  `.handoff/` and is recorded in §7 with time and outcome.
- **`pre-review` contingency:** if the review result is not in at the slot time, the scenario runs on schedule and those
  runs are labelled `pre-review` in the status and in §7. Nothing on the critical path waits for a review.
- **Re-extraction rule:** if the later review finds an **extractor/verdict** defect, the extractor is fixed and the
  verdicts re-extracted from the same raw evidence (extractors run after the job; old and new values recorded). If it
  finds a **stimulus/generator** defect, the affected reps become INCONCLUSIVE (cause: generator defect) and get the
  protocol's one extra run each. A threshold is never changed and an oracle never relaxed after seeing a result.
- **Member review** of scripts/oracles is optional input: recorded in §7 and applied only through the rule above (never
  silently, never mid-scenario). Final ownership of every critical-path artifact, including every
  `results/results-C<n>.md`, is Julián's side (Claude Code for Julián); member drafts are inputs, cited by path.

## 2. Minimum-valid cut (adopted Thu 08:15)

- **C1-K: 2 levels**, exploratory, 1 run each; no 3-rep confirmation at the knee.
- **C1-R ×1** and **C2-D ×1**: single-rep observations, reported as "1 rep — indicative, not a scenario verdict";
  no `--aggregate` for them.
- **≥ 3 counted reps for every measured verdict** (C1-N, C1-P, C1-P100, C2-A, C2-B, C2-C, C5, C3 base); integrity
  measures on every rep; the **`r0` conditioning run is kept** before every variant's reps.
- **Friday control runs with all flags off are kept** before each re-verification block.
- Anything that does not fit its slot is skipped and recorded as a gap; no window is extended without Julián.

### C1-K level rule (written before running)

Level 500 (= variant P) is already measured by C1-P and is not re-run under K. The **first K level** is chosen from
the **median result of C1-P (r1..r3)**: **250** if C1-P FAILs, **750** if C1-P PASSes. A **second level** is run only
if time allows inside the 11:15 slot, one step further toward the knee in the same direction (if 250 FAILs → 100; if
250 PASSes → none needed, the knee lies between 250 and 500; if 750 PASSes → beyond the guide's grid, not run, recorded;
if 750 FAILs → none needed, the knee lies between 500 and 750). If C1-P is INCONCLUSIVE, no K level is run and the gap
is recorded. Each K run is 1 exploratory run, reported as indicative.

### C1-K level rule — update Thu 17 08:40 (Julián; supersedes the rule above where they differ)

C1-K runs **exactly 2 levels**: **500** (= C1-P, already measured by C1-P r1..r3, not re-run under K) plus **one** K run
at **250 if the C1-P median verdict is FAIL**, or **750 if it is PASS**. **No third level**: the optional second step
(100 after a 250 FAIL; anything beyond the grid) is dropped. If C1-P is INCONCLUSIVE, no K level is run and the gap is
recorded. `scripts/c1.js` variant K now refuses to run (non-zero exit, explicit message) without an explicit level
(`PHASE=k<level>` or `K_LEVEL`); it never runs the full 100/250/500/750 ladder. The K run is 1 exploratory run,
reported as indicative.

## 3. Revised timeline

The Thursday timeline is replaced by `README.md` §2 "Thu 17 Dec — timeline and ownership" (briefs 67 §6, 68 §6). The
original table stays unchanged above it.

## 4. Dropped / deferred items

- **C1-K 3-rep confirmation** at the last passing and first failing level: dropped (cut §2).
- **C1-R and C2-D** reduced to 1 rep each (indicative).
- **C3 FLASH**: not scheduled Thursday (cut).
- **C4**: the `scenarios.json` durations (AC5a/b/c 25–45 min) do not all fit the 18:30–19:45 slot; an order is
  proposed to Julián by 18:00 and what is cut is recorded here.
- **C5**: runs only if the perfective `serviceVersion` change (#76) is on `main` at 14:15; otherwise C2-C runs alone and
  C5 is recorded as a gap. Reps 2–3 procedure: §9.
- **`deploy-all` rehearsal** (20:45): needs #75 merged; otherwise the version on `main` is rehearsed and recorded.
- **Plan B** (k6 on GitHub Actions runners): not triggered. The base is green (smoke `smoke-x-base-r0`).
- **Tactics T1/T2**: coded by Claude Code (Julián 08:36); PR approval by one human reviewer (Huertas if available,
  otherwise a teammate arranged by Julián); merges by Julián ≤ 23:00.

## 5. C1.M6 handling

`thresholds.json` is not touched under brief 67. After C1-N, `2 × median p95 of C1-N` is computed and placed in the
status as a Waiting-for-Julián item ("C1.M6 commit, pre-declared exception, value = …"). The single commit (message
containing `C1.M6`) is made only if Julián approves **before C1-P**; otherwise C1.M6 is reported `n/a` and that is
recorded here.

## 6. Gaps recorded during the window

(none yet)

- 2026-12-17 13:45 -05 | **`c1-f-base-r1` is VOID** (exec `aforo-p4-runner-pzmpg`, started 08:59, evidence `73cb8d2`): it ran before the
  brief 69 fixes and without a passing calibration run (gate of §10 item 5). Kept in `evidence/` and `INDEX.md`, **not counted**,
  not used for any verdict or diagnosis value. C1-F is re-run after a passing calibration (§10).
- 2026-12-17 13:45 -05 | **`c1-p-cal-r0` no longer qualifies** as the calibration of any counted run: it predates the 1 s CPU sampling and
  the calibration rule (§10 items 4–5), it has no `p4_planned_arrivals`, and it ran against `/health/live` (re-extraction with
  the fixed code: `CAL-FAIL`, "planned arrivals unknown"). A new calibration run is required.

- 2026-12-17 15:55 -05 | **Security scans covered from Julián's side** (brief 67 package 2.6, brief 68 §2): the scan workflow and the candidates
  builder were written here because nothing was available on `origin/quality/p4-daniel` at this time. Files:
  `.github/workflows/p4-security-scans.yml` (Semgrep 1.190.0, Trivy v0.77.0 fs/config/image of `gateway` and `orders` built in CI,
  npm audit prod and full, ZAP 2.17.1 baseline against the two public URLs; no `id-token`, no WIF, no secrets, `contents: read`,
  actions pinned to commit SHAs; triggers: `workflow_dispatch` and push to `quality/p4`/`quality/p4-daniel` limited to
  the workflow and builder paths) and `quality/p4/security/build-candidates.mjs` (+ placeholder `candidates.md`, regenerated from a run).
  Linted with actionlint 1.7.12 and a builder selftest on synthetic input; the workflow has not been run on GitHub. If a
  member version appears later, the two are compared and one is recorded here.

## 7. Independent oracle reviews (lead's side) and optional member reviews

(none yet — format: `YYYY-MM-DD HH:MM | scenario | reviewer (lead's side / member) | sha | outcome | pre-review runs affected | note`)

- 2026-12-17 13:45 -05 | C1 | lead's independent challenger | `3a6a7e1` | reviewed pre-run at ~08:45 on 2026-12-17; record:
  `.handoff/69-c1-review-fixes.md` (Appendix A): 1 BLOCKER, 6 MAJOR, 5 MINOR, all applied before any counted C1 run (§10) |
  pre-review runs affected: `c1-f-base-r1` (VOID, §6) | Members' review is not a gate (brief 68); this replaces the missing
  owner review of the C1 oracle (brief 69 item 12).

## 8. C1 measure redefinitions (recorded 2026-12-17 08:40 Bogotá, before the first measured C1 run)

Recorded before C1-N r1 (no measured C1 run exists yet). **No threshold value changes**: `thresholds.json` stays as
tagged at `p4-thresholds`; only how the measures are read from the evidence is made explicit
(`scripts/c1.metrics.mjs`, 59a1591).

| Measure | Original definition (`tasks/juan-esteban.md` §2) | Definition used | Reason |
|---|---|---|---|
| M1 / M2 | "M1 inventory `POST /internal/v1/reservations` p95 (201 only) **≤ 300 ms** [REPO E-02] · M2 same for 409 (report)"; instruments: "inventory/orders `httpRequest.latency` by correlation prefix" | p95 of inventory's own application request log line (`http.request`, `jsonPayload.latencyMs`, route `/internal/v1/reservations`, status 201 for M1, 409 for M2), joined to the run's measured requests by correlation id | Cloud Run request logs (`httpRequest.latency`) carry no correlation id and are not exported by `p4-run`; the inventory request log line is the only server-side latency attributable to the run |
| M4 | "M4 pool-exhaustion errors / requests **= 0** [E-02]" | numerator = measured `POST /api/v1/orders` answered 5xx or 429, or not answered (status 0), **plus** dropped iterations (unserved arrivals); denominator = measured requests + dropped iterations; reported **unrounded**; class breakdown (`c1_err_*` counters, by status) in the detail | the gateway maps an orders platform 429/503 and an inventory/pool timeout to 500 problem+json `INTERNAL`, so pool exhaustion cannot be separated from other server errors at the client; counting unserved arrivals is the `thresholds.json` `sourceNote` ASSUMPTION |
| R_recovery | "R recovery: after the last pulse of P, back to 20 it/s × 60 s; p95 vs N (report)" | p95 of the recovery sub-phase (all outcomes) / **median** entry p95 (all outcomes) of the C1-N counted reps (r1..r3) **of the same phase** found in `evidence/` | "vs N" names no statistic; the median of same-phase C1-N reps matches the C1.M6 rule and the aggregate rule (median of counted reps) |

## 9. C5 reps 2–3 (decision Thu 08:37)

Numbered §9 because §8 (C1 measure redefinitions) was already recorded; this is brief 68's "§8 C5 reps 2–3".

**Rule:** reps 2 and 3 **rerun `make deploy SERVICE=orders` on the same `main` commit**, provided it creates a new
revision and performs the same traffic-shift sequence as rep 1 — the rollout mechanism is the stimulus and must be
identical. Rep 1 is never the merge itself.

**What the repo shows (read, not run):** `make deploy` = `gh workflow run service-orders.yml --ref main` + watch; it
takes **no** inputs (no revision suffix, label or annotation knob; `service-orders.yml` declares `workflow_dispatch`
without inputs). `_service.yml` deploy job:
1. image `sha-<full sha>` **reused** if it exists → same digest;
2. migration jobs set to the digest and `aforo-orders-migrate` executed `--wait`;
3. `gcloud run deploy aforo-orders --image <digest> --no-traffic --tag sha-<short>`;
4. smoke on the tag URL, ≤ 5 attempts 5 s apart;
5. `gcloud run services update-traffic aforo-orders --to-latest` = **one step 0 → 100 %**.

`DEPLOY_ON_MERGE` is unset, so merging #76 does not deploy by itself.

**Case 1 expected:** every `gcloud run deploy` call creates a new revision even with the same digest, so a rerun of
`make deploy` gives a new revision (new `K_REVISION` = new `serviceVersion`) and the identical shift. Forcing a new
revision through `make deploy` (case 2) is **not available** without a code/CI change, which is not allowed. The only
live risk is step 3 reassigning the existing tag `sha-<short>`.

**Procedure:**
- Before rep 1 (after #76 is merged by a human and before 14:15): record the pre-change revision `<prev>` (name +
  digest) serving 100 %. Every rollback goes to `<prev>` with `update-traffic --to-revisions <prev>=100` (declared
  operator exception, RUNBOOK). Each rep = rollout (`make deploy`) + rollback, with marks `shift_start`/`revision_100`.
- **Freeze merges to `main` from the first C5 rep until rep 3's rollback**: any merge changes `github.sha` → new image
  tag → new digest → reps not comparable.
- **Digest verification:** at reps 2 and 3, right after step 3, verify read-only (`gcloud run revisions list/describe`)
  that a **new** revision exists and that its digest equals rep 1's; both are recorded in the status.
- **Fallback:** if the workflow fails at step 3 or no new revision appears, `gcloud run deploy aforo-orders --image
  <same digest> --no-traffic --tag c5-r<N>` is allowed **only** if it reproduces steps 2–5 in order — migrate job
  executed `--wait`, deploy no-traffic, the same smoke loop on the tag URL, and the identical single
  `update-traffic --to-latest` (0 → 100 %) as the shift — with steps 2–4 finished before `shift_start − 10 s`. An entry
  is written in this section **before** that run.
- **INCONCLUSIVE rule:** if the fallback cannot be guaranteed to reproduce the stimulus, the rep is **INCONCLUSIVE**
  (cause: stimulus not reproducible). The stimulus is never changed.

## 10. Brief 69 — C1 pre-run fixes (recorded 2026-12-17 13:45 -05, before any counted C1 run)

Recorded before C1 r0/r1; no counted C1 run exists (`c1-f-base-r1` is VOID, §6). **No threshold value changes**:
`thresholds.json` stays as tagged at `p4-thresholds` (guard OK); the frozen seed and the C1 stimulus shapes are unchanged.
Code: `lib/{metrics,runner,p4-run,verdict,oracle,common}.mjs`, `lib/sql/oracle.sql`, `lib/k6/aforo.js`, `scripts/c1.js`,
`scripts/c1.metrics.mjs`, `scenarios.json` (c1: `calibrationRequired`, `calibratedBy`; no shape field changed).

1. **C1.M1 censoring (item 2):** the C1.M1 sample includes aborted reservation requests (logged status ≠ 201/409, typically
   200 on `close`) as censored values ≥ 2000 ms (= the served orders `HTTP_RESPONSE_TIMEOUT_MS`, `env.json`; code default
   2000 ms); `aborted` count reported. The 201-only p95 stays in the detail. The middleware is not changed.
2. **Coverage guard (item 3):** inventory 201 lines < k6 201 → M1 = null (verdict INCOMPLETE); same for M2 with 409;
   `coverage` saved for every rep.
3. **Per-pulse M1 (item 6):** later pulses are dominated by the sold-out 409 path, measured separately as C1.M2. The C1
   verdict uses the frozen M1 definition (overall); per-pulse M1 values are diagnostic and do not enter the verdict.
4. **Generator validity (items 4, 9):** CPU sampled every 1 s; `generatorCpuPct` = max sample inside the measured window
   (± one period; falls back to the whole-script max, stricter); `cpuAvgPct` diagnostic only. Dropped iterations from the
   measure scenarios only (per k6 scenario name, `dropped.json`).
5. **Calibration (item 5, lead decisions Thu 17):** `calibrationFailed = cpuMax > validity.generatorCpuMaxPct ∨ dropped > 0 ∨
   requests < planned` (planned = `p4_planned_arrivals`; unknown planned = failed), written to `calibration.json` and
   `run.json`. A calibration run is judged **only** by this rule (`CAL-PASS`/`CAL-FAIL`), never by the C1 measures.
   **Deviation from `thresholds.json` `validity.calibration` text** ("against GET /health/live"), lead decision: a C1
   calibration (`PHASE=cal`, or `cal-k<level>` for a K level) sends **the variant's real requests** (POST `/api/v1/orders` on
   the run's own event, same shape and warm-up), so it exercises the reservation route. Diagnosis of `c1-p-cal-r0` (08:53,
   INCOMPLETE, M1/M6 missing): by design its traffic went to the gateway's `GET /health/live` (`CALIBRATION=1` →
   `calibrationProbe`), confirmed in its evidence — 2152 `/health/live` + 2150 `/api/v1/auth/login` gateway lines, **0
   inventory lines, 0 `/api/v1/orders`**, all 2001 measured rows 200 — and `verdict.mjs` then applied the C1 thresholds to a
   calibration run (no 201 → M1/M6 missing → INCOMPLETE); the divergence check filtered gateway lines on `/api/v1/orders`
   (none). The log filter itself was correct. Also fixed: the k6 duration-boundary extra iteration was probed (2001 ≠ 2000).
   **Gate:** `p4-run` refuses a counted C1 run (rep ≥ 1) unless a calibration run with `calibrationFailed === false`, same
   task count, covers its variant (`scenarios.json` `calibratedBy`: F, P, P100 ← P; K ← P for levels ≤ 500, else
   `cal-k<level>`; N and R ← their own calibration); the id is stored as `run.calibrationRunId` and shown in `INDEX.md`.
   Passing calibration run id(s) for the counted runs: _pending operator — filled here before C1 r1_.
6. **C1-F (item 1, lead decision Thu 17):** a 0-instance cool-down is impossible (Cloud Scheduler housekeeping keeps one
   instance, ADR-0002). No cool-down wait; orders/inventory instances at t0 recorded (`run.instancesAtT0`); every C1-F run is
   labelled **"warm open"** in `INDEX.md` and its verdict line and is **not a cold-start verdict**. The gateway availability
   probe (which calls inventory) is skipped for C1-F; the job waits DB-only for the event projection before its preflight.
   C1-F timeline shift: _none so far (operator records any shift ≤ 30 min here before r1)_.
7. **Generator memory (item 7):** r0 doubles as the memory test; the runner records `memPeakBytes` (cgroup peak, else max
   sample) → `run.generatorMemPeakBytes`. r0 peak memory: _pending operator — filled here before r1; if r0 OOMs, the
   affected variants are split across 2 tasks and recorded here before r1_.
8. **M4, R_recovery, k6 stops (items 8, 10, 11):** M4 denominator = planned arrivals; errors = planned − 201 −
   409(`SOLD_OUT` | `LIMIT_EXCEEDED`) (supersedes the §8 M4 reading). R_recovery compares 409-only on both sides and the C1-N
   reference skips INCONCLUSIVE reps (supersedes the §8 R_recovery statistic). Every request carries an explicit 20 s
   timeout and every request-making scenario `gracefulStop: '25s'` (brief: 20 s; 25 s keeps the stop after the 20 s request
   timeout so no request is cut off unrecorded; > 15 s gateway timeout); the no-request `prime` scenario keeps `0s`.
9. **Rep independence (brief 71 item 3, applied to C1 here because it lives in the shared runner/oracle):** before the
   preflight, task 0 polls (DB-only, every 15 s, ≤ 900 s) until no ACTIVE reservation of any event expires within 10 min;
   remaining > 0 is a preflight cause (INCONCLUSIVE); the wait is `oracle.json` `preflight.preflightWaitS`. Deviation from
   the brief's "p4-run waits": the operator machine has no DB access, so the wait runs in the job (still DB-only, before any
   load). Consequence: back-to-back reps wait ~8–10 min for the previous rep's reservations (TTL 480 s) to expire.

## 11. C2 changes — brief 71 (recorded 2026-12-17 14:05 -05, before C2-A r1)

Every entry below is timestamped 2026-12-17 14:05 -05 unless it says otherwise, i.e. before the start of any counted C2 rep
(none exists; the C2 calibration and r0 are pending the operator). **`thresholds.json` is unchanged** (guard OK). Code:
`scripts/c2.js`, `scripts/c2.metrics.mjs`, `scenarios.json` (c2 only), `lib/{inject,oracle,runner,p4-run,k6/aforo}.mjs|js`,
new `lib/platform-marks.mjs`, `scripts/c2.atS.mjs`, `scripts/c2.metrics.selftest.mjs`. (The brief called this section "§10"; §10 is
already brief 69, so it is §11.)

1. **Population encoded in the v4 correlation ID** (`lib/k6/aforo.js`, `lib/common.mjs populationOf`): the services accept only v4
   correlation ids, so the guide's `${CORRELATION_PREFIX}-pr-<uuid>` text cannot reach the logs; the run is the first 8 hex digits
   and the population the next 4. Mismatches between the id and the series `pop` are counted (`cidPopulationMismatch`).
2. **Full 30 s warm-up for every variant; `atS` from a c2 r0** (2026-12-17 14:05 -05; Julián's decision: A/B keep the full 30 s
   warm-up, fault magnitude (5 s lock for A, one termination for B) and duration unchanged, `atS` raised): `warmUp(…, Infinity)`;
   the runner sets `P4_SPAWN_MS = Date.now()` right before `runScript`, the same instant the fault timer starts, and passes it
   to k6; `c2.js` uses it for `loginsS`, `measureStartAfterSpawnS`, `atSFromThisRun` (and fails fast without it outside DRY);
   `T_INIT` is only `initDelayMs`. **Procedure to set `atS`:** (a) c2 r0 of A (conditioning, not counted; it fires the fault at the
   provisional `atS = 150` so it also exercises the injector); (b) `node quality/p4/scripts/c2.atS.mjs quality/p4/evidence/c2-a-base-r0`
   prints `atS = ceil(1.3 * loginsS) + 45` and the predicted `measureToFaultS = atS - loginsS - 30`; (c) put the integer in
   `scenarios.json` c2.A and c2.B `fault.atS`, delete `atSProvisional`, record here the r0 id, the measured `loginsS` and `atS`
   (and r0's `run.generatorMemPeakBytes`), push, **then** r1. `p4-run` refuses a counted (rep >= 1, non-calibration) A/B run while
   `atSProvisional` is true. Note for the operator: with this formula `measureToFaultS = 0.3 * loginsS + 15` (+ rounding), so the
   gate below (<= 35 s) holds only for `loginsS <= ~66 s`; `c2.atS.mjs` prints "OUT OF GATE" otherwise and then a DECISION is needed
   (the formula is not changed here). **Validity gate** (`c2.metrics.mjs`): warm-up rows < 150, or A/B `measureToFaultS` outside
   [12, 35], or C/D `measureToFaultS` < 30 (the C/D rule stays "fault_start >= 30 s after the 'c2 measure start' log line"; the
   [12, 35] window cannot apply to an operator-timed fault with ~1 min of propagation) => R2 = R3 = null with `detail.cause` =>
   rep INCOMPLETE, re-run, not counted. `warmupRows` and `measureToFaultS` are in the detail of every rep.
   r0 id / measured `loginsS` / resulting `atS` / peak memory: _pending operator, filled here before r1_.
3. **C/D seed capacity 4000 / 5300** (approved, brief 71 item 2). Rationale, verbatim: "C2's fault model presupposes seats
   available during the fault window. With 2000 seats the sector sells out at ~100 s and the fault would act on the sold-out 409
   path, so the stimulus would not be the one specified. C capacity raised to 4000 and D to 5300 (≥ 20 it/s × durationS × 1.1).
   Thresholds unchanged. Contrast with C1, where sell-out is part of the burst stimulus and the seed stays frozen (brief 69 item
   6)." A/B keep 2000. **`sellOutAt`** = first 409 `SOLD_OUT` of the measure (k6 Trend `c2_sold_out_at_ms`, summary min), in the
   detail of every rep; `sellOutAt` before `fault_start` => R2 = R3 = null, cause "sector sold out before the fault" (INCOMPLETE).
4. **R1 read at script end + `oracleDelayS` (60 s)** instead of `fault_end` + 60 s (the runner reads after the script; unchanged
   code, now recorded). The extractor checks the read happens before the earliest orphan's `expires_at`
   (`oracle.orphans.earliestExpiresAt`); otherwise R1 = null (INCOMPLETE). Added (stricter): also null when the read is >= the
   reservation TTL (480 s) after the first measured request, because early orphans could have expired unseen.
5. **R4 also counts `IDEMPOTENCY_CONFLICT`** (409 on a Pr retry of the same key), together with `ACTIVE_RESERVATION_EXISTS`.
6. **R3 window = `[fault_start, fault_end + R2]` for every variant** (R2 null => `fault_end` + 10 s); the old
   `[fault_start, fault_end]` window is reported as `R3.detail.faultOnly` (diagnostic). The verdict uses the new window
   (deviation from `thresholds.json` `faultWindow` text, brief 71 item 7; the threshold value is unchanged).
7. **Mandatory fault verification** (item 4): FLT-01 throws (=> `fault_error`, no `fault_end`) unless exactly 1 row is locked;
   FLT-02 throws unless >= 1 backend was terminated; the extractor treats `fault_error`, an injector exit code != 0,
   `rows: 0`, `terminated: 0` as no fault => R2 = R3 = null. For C/D the fault must be confirmed by platform timestamps (no
   revision transition / no `payment_retry` line => no `fault_start` mark => R2 = R3 = null). **Label:** the verdict shows such a
   rep as INCOMPLETE (never PASS), not INCONCLUSIVE: `validity.inconclusiveOnlyIf` in `thresholds.json` is frozen and has no such
   cause; the rep is not counted and is re-run either way. **Platform marks** (item 6, `lib/platform-marks.mjs`, derived by
   `p4-run` before the extractor): C: `fault_start` = the later of the new orders revision's `Ready` `lastTransitionTime` and the
   last orders log line served by another revision (traffic 100 %); `fault_end` = the same for the restored revision (the 2nd
   revision created during the run); D: first / last `payment_retry` (or payment-intents timeout) orders log line after the
   operator mark. They are written as `fault_start`/`fault_end` with `source: platform` (ms); the operator marks stay as
   `operator_fault_start`/`operator_fault_end` and now keep their p4-mark detail (+ Cloud Logging timestamps). `run.json`
   `clockOffsetMs` = laptop clock − Cloud Logging receive time of one probe line written at the run start (includes the write
   latency). Limitation: the D `payment_retry` lines must carry the run's correlation id to be in `logs.ndjson` (same filter as R5).
8. **Rep independence** (item 3, also C1): already implemented by brief 69 (§10.9: DB-only wait of the job, <= 900 s, until no
   ACTIVE reservation expires within 10 min; `preflightWaitS` in `oracle.json`, now also copied to `run.json`). C2 reuses it.
9. **Generator validity** (item 5): sampler 1 s, `generatorCpuPct` = max sample inside the measured window, calibration gate and
   r0 peak memory were done by brief 69 (§10.4, 5, 7) and are shared; C2 is now gated too: `scenarios.json` c2 `calibrationRequired`,
   `calibratedBy` A↔B, C↔D (C is covered by D's calibration, A/B by each other, D by its own), calibration = the variant's real
   requests (no `/health/live`) with **no fault** and `p4_planned_arrivals` counted in setup. New for C2: both population scenarios
   `preAllocatedVUs: 600` (maxVUs unchanged), explicit `timeout: '20s'` on every request (orders, payment intents, warm-up, logins),
   `gracefulStop: '25s'` on both scenarios (brief: 20 s; 25 s as in C1 §10.8 so that a request ends by its 20 s timeout before the
   stop and is recorded). r0 peak memory => `run.generatorMemPeakBytes`; if r0 OOMs, split the affected variants with `TASK_COUNT=2`
   and record it here before r1.
10. **R5 / R6 / R2** (items 9, 11, 12): R5 = null (cause `logsIncomplete`) when `run.logsIncomplete`; payment-intent log lines
    with a status that is neither 2xx nor 4xx are reported as `aborted` (an aborted request logged as 200 cannot be detected
    from the log; `k6PaymentIntentRows` vs `paymentIntentLines` is in the detail). R6 counts dropped iterations of the measure
    scenarios as errors and as requests (`dropped*.json` by k6 scenario name; warm-up excluded). Status 0 and 429 count as
    errors in R2 and R6 and a 409 is never a success (Julián, unchanged). R2 requires the recovery instant < `sellOutAt`, else
    R2 = null (cause); `tau` and `sellOutAt` are in the detail.
11. **P4_REV and env.json** (item 10): `env.json` is copied into the evidence folder at the run start; `p4-run` refuses to start
    any run unless `p4_flags_json` has no `P4_REV` (the C rep's fault_end IS the restore: `make p4-flag … NAME=P4_REV VALUE=`).
12. **Review record:** "C2 implementation reviewed pre-run by the lead's independent challenger on 2026-12-17; record:
    `.handoff/71-c2-review-fixes.md` (Appendix A)."
13. **C2-A/B shift (brief 71 §1 point 4):** _none so far (the operator records any shift, new start time and reason here before the
    shifted r1)_.

## 12. Operator log, window Thu 17 Dec (append only; each entry stamped before the run it affects)

- 2026-12-17 14:15 -05 | `p4-up` done 14:12 (plan 11 add / 8 change / 0 destroy; `p4-check` OK; no runner image rebuild: lib/ ships in the bundle).
  Run id `c1-p-cal-r0` already exists in evidence (old route-wrong calibration, CAL-FAIL, §10), and one run id = one run, so the
  passing C1 calibrations use REP=1 (`c1-p-cal-r1`; N: `c1-n-cal-r1`; R: `c1-r-cal-r1`). Counted runs are REP>=1 with a non-cal phase, so the
  gate is unaffected.

## 13. C3 package — brief 67 §2 package 2.4 (recorded 2026-12-17 14:25 -05, before any C3 run)

Every entry is timestamped 2026-12-17 14:25 -05, i.e. before the gate run and before any C3 rep (none exists). **`thresholds.json` is
unchanged** (guard OK). Code: `scripts/c3-sse.mjs`, `scripts/c3.metrics.mjs`, `scripts/c3-gate.mjs`, `scripts/c3.metrics.selftest.mjs`,
`scenarios.json` (c3 only), `c3/cooldown.md`. Cristian's branch `origin/quality/p4-cristian` holds only `c3/prediction.md` (+ model): no
C3 script exists there; the prediction is cited, not used by any script or oracle. Validity lessons of briefs 69/71 applied from the start.

1. **Entries in `scenarios.json` (c3):** new variant `GATE` (30 tasks x 30 s, `gate.buyersPerTask` = 10 joins per task, sale already open,
   run as REP=0 so it is never a counted rep); `BASE` and `FLASH` get `calibrationRequired: true` and `calibratedBy` themselves
   (30-task `PHASE=cal REP=0` of the same variant first; brief 69 item 5). Nothing else in `scenarios.json` changed.
2. **Series/summary file names.** The script writes `series.ndjson` and `k6-summary.json` into its own `OUT_DIR` (not `series-<task>.ndjson`
   as the guide says): `lib/runner.mjs` suffixes them with `-<task>` when it copies to the evidence (final names are the guide's) and its in-job
   calibration judge reads exactly those unsuffixed names. `k6-summary.json` is a shim (`p4_planned_arrivals`, `dropped_iterations`, plus `c3`
   plan facts); it is not a k6 summary.
3. **No retry, one attempt per buyer.** A buyer that does not receive `admitted` is a not-admitted buyer; the diagnostic re-join after a stream
   cut ("does re-join keep the position") never rescues it. Platform 429 vs application 429 is told apart by `application/problem+json`.
4. **Calibration cannot hold SSE.** `CALIBRATION=1` replays the arrival shape as two `GET /health/live` per buyer (join and "stream"), no logins,
   no wait for the opening, no probes. Memory per stream is therefore measured by the peak generator memory (`generator.json`, `run.generatorMemPeakBytes`)
   of the first real run (r0 doubles as the memory test, brief 69 item 7); if r0 OOMs, 100 buyers per task are too many for 2 GiB and that is
   recorded before r1.
5. **Wave start.** T0 = the event's `salesOpensAt` (`GET /api/v1/events/{id}`), never before the end of the task's own logins + 5 s. Logins are
   sequential per task, paced 100 ms (<= 30 concurrent in the job, well below the gateway's 80 slots) so they do not scale the gateway before the
   wave. If the job starts late (preflight wait of the oracle: up to 900 s), the wave starts late and `lateStartS` is reported; instance counts at the
   first login and at the first arrival are in `S5/S6.detail.pre` (a rise = the logins scaled out; reported, not judged).
6. **S1** includes every arrival: a join that got no position counts at its 20 s join timeout (right-censored). **S2** = max(client 5xx, gateway-log 5xx);
   client > 0 is a FAIL regardless of logs, otherwise incomplete gateway logs make S2 null (INCOMPLETE). **S3** denominator = planned arrivals, one
   attempt, breakdown by cause and phase. **S4**: probe buyers (task 0, one every 2 s after the nominal end of the arrivals, up to 120 s) from the end of
   the arrivals to the first `admitted`; no probe admitted = a censored lower bound, never null. Under gate (a) the probes come from task 0's IP,
   whose per-minute quota the wave already used: a validity threat to S4, to be read with the gate decision.
7. **S5 / S6 need instance ids** (`labels.instanceId` of the Cloud Run log entries) and `monitoring.json` `instance_count`; without them (or without
   >= 1 gateway and queue instance before the first arrival) S5 and S6 are null (INCOMPLETE), not guessed. Definitions of "extra instance" and
   "cold-start request" are in the header of `scripts/c3.metrics.mjs`; `startup_latencies` mean is the cold-start window. 10 s monitoring buckets are
   the resolution of the S5 fallback (no instance ids).
8. **Gate.** `logs.ndjson` is exported with `jsonPayload.correlationId=~"^<hex>-"` (`lib/p4-run.mjs`): application lines only, **no client IP**. The
   Cloud Run request log (`httpRequest.remoteIp`) is not in it. `scripts/c3-gate.mjs` therefore returns INCOMPLETE and prints the read-only
   `gcloud logging read` export command (it never runs gcloud) unless the entries carry an IP; `--requests <file>` takes that export. `lib/p4-run.mjs`
   was not changed (outside the package). Required distinct IPs = the run's number of tasks (no literal). The decision (a)/(b) stays HUMAN-ONLY.
9. **Cool-down** (`c3/cooldown.md`, written because it was absent): `run.cooldownVerified` comes from `lib/p4-run.mjs` (instance count <= min during the
   3 min before t0); an unverified cool-down makes the run INCONCLUSIVE (thresholds.json validity rule, also for GATE).
10. **Review record:** C3 oracle posted for the lead's independent review (`.handoff/BUS-to-cowork.md`, `REVIEW` entry); counted C3 runs wait for it.
- 2026-12-17 14:26 -05 | **C1 calibration FAIL `c1-p-cal-r1` and fix (C-11 option c, Code's decision under protocol 72).** Cause: 5 `warm_up` dropped
  iterations (measure 0; cpuMaxWindow 26.9 %, requests 2000 = planned, peak generator memory 3.01 GB) because `warm_up` started at t=0 together
  with the 2000-VU `prime` (generator CPU 79 % while VUs parse the tokens). Change (`scripts/c1.js` mechanics only): `warm_up` startTime = PRIME_S
  (10 s, after the prime ends), so every non-F measure starts at 40 s instead of 30 s (t0 = PRIME_S + WARMUP_S). Measured stimulus (shapes,
  rates, quantities, warm-up 5 it/s x 30 s) unchanged; the calibration gate keeps the all-drops rule; `c1-p-cal-r1` stays in the index as
  CAL-FAIL. DRY (Prism, P): 2150 requests, 0 dropped; c1 selftest 27/27. Calibration reruns use rep 2 (`c1-p-cal-r2`; N and R: `-r2` too, same script).

## 14. C5 capacity and generator timeouts — C-06 option (a), brief 71 item 5.3 (recorded 2026-12-17 14:30 -05, before any counted C5 run)

Decided by Cowork (`.handoff/BUS-to-code.md` W-02, C-06). No counted C5 run exists; `thresholds.json` is unchanged (guard OK).

1. **Seed capacity 2000 -> 7000** (`scenarios.json` c5 `*`; rate, mix and durationS unchanged). Rule: >= 7 POST/s x 900 s x 1.1 = 6,930 -> 7,000
   (same rule as the C2-C/D seed entries of brief 71). With 2,000 seats 7 POST/s sold the sector out ~286 s into the measure and
   the rollout/rollback windows would have acted on the sold-out 409 path (C5.D2 without a 201 to measure). The `c5.js` header
   note about this open risk is replaced by a pointer to this section.
2. **Generator validity aligned with C1/C2** (`scripts/c5.js`, `lib/k6/aforo.js` `get()` gains an optional `params` argument, backward
   compatible): every request (logins, warm-up, POST /orders, GET /orders/{id}, GET /events) carries an explicit `timeout: '20s'`
   (> 15 s gateway timeout); every scenario `gracefulStop: '25s'` (was 70 s; 25 s as C1/C2, §10); `preAllocatedVUs = min(600, arrivals of
   the scenario)` (was `max(10, rate x 10)`) so no VU is initialised mid-rollout; `maxVUs` = arrivals of the scenario, unchanged.
- 2026-12-17 14:35 -05 | C1 calibration passing: `c1-p-cal-r2` (CAL-PASS: cpuMaxWindow 31.0 %, dropped 0, requests 2000/2000); covers F/P/P100/K<=500. Next: r0 of P as memory test (peak recorded below), then F r1 (warm open: dev not scaled to 0 for a verified cooldown is attempted by p4-run; label per its run record).
- 2026-12-17 14:45 -05 | **C1-P r0 (`c1-p-base-r0`, conditioning, discarded)**: job exit 0, no OOM, `generatorMemPeakBytes` = 3,006,050,304 (2.8 GiB of 8 GiB), so no TASK_COUNT=2 split for P/P100/F/K<=500 (K750, 3000 VUs, to be watched). r0 verdict (not counted, reported only): M1 FAIL 673 ms, M3 0, M4 0. Next: C1-F r1 (cooldown attempted by p4-run; labelled warm open if `cooldownVerified` is false; no cold-start verdict).

## 15. Review 32 fixes: C5 and C3 oracles (recorded 2026-12-17 14:45 -05, before any counted C3 or C5 run)

Source: `.handoff/reviews/32-c3-c5-challenge.md`, `.handoff/BUS-to-code.md` W-03. Mechanics are Code's (protocol 72); thresholds.json is untouched
(guard OK), no threshold literal is added (limits are read from thresholds.json; the new run-shape rules live in scenarios.json
`c5.*.validity` and as named constants), stimulus magnitudes and shapes are unchanged except the GATE smoke volume below, which the review
requires. Selftests: c1 27/27, c2 42/42, verdict 16/16, c3 47/47 (was 29), c5 18/18 (new `scripts/c5.metrics.selftest.mjs`).

### C5
1. **BLOCKER, baseline and shift.** New mark `deploy_start` (`make p4-mark EVENT=deploy_start` right before `make deploy`). The D2 baseline is the POSTs
   that ended before `deploy_start - 10 s` (migrate, no-traffic revision and smoke run under load before the shift); no `deploy_start` -> D2 null with cause.
   `shift_start` is no longer a hand mark: `scripts/c5.shift.mjs <gh run id>` reads the "Shift traffic" step `startedAt` from `gh run view --json jobs` and
   prints (or with `--mark` runs) `make p4-mark EVENT=shift_start T=<that timestamp>`. `make p4-mark` gained an optional `T=<UTC ISO>` (validated; default = now, so C1/C2
   marks are unchanged).
2. **BLOCKER, rollback.** One chained line `make p4-mark EVENT=shift_start && gcloud run services update-traffic ... --to-revisions <prev>=100 --quiet && make p4-mark EVENT=revision_100`
   in RUNBOOK "C5 operator procedure". Not a script; the operator pastes one line. D3 stays command -> revision_100 from the marks.
3. **MAJOR, FAIL wins over null.** `combine()`: any window with D1 > thresholds D1.value, or ratio > thresholds D2.value, is the result; null only if none violates.
4. **MAJOR, D2 sample.** 201 POSTs plus failed POSTs (status 0 / 429 / 5xx) at their measured duration (the 20 s timeout for status 0), in both the windows and the baseline.
   Details renamed `*Sample*` (was `*201*`); the all-answered ratio stays as a diagnostic.
5. **MAJOR, baseline minimum.** `validity.baselineMinN` 200 and `baselineMinSpanS` 60 (scenarios.json c5): else D2 null with cause.
6. **MAJOR, TTL.** Both windows must end before the first measured request + `seed.ttlSec` (480 s): else D2 null (`ttlConfounded` in the window detail), D1 still evaluated.
   Consequence for the operator: rollout and rollback both fit in roughly the first 7 min of the 15 min measure (RUNBOOK). The stimulus (rate, mix, duration) is unchanged.
7. **MAJOR, warm-up.** `validity.warmUp` requests 150, minShare 0.9: fewer than 135 orders created in `scenario=warm_up` -> D1 and D2 null (`notReady`), except that a visible violation still wins.
8. Capacity 7000 is recorded as OK (>= 6300, section 14).
9. DRY: k6 0.55.0 against Prism orders :4962 and catalog :4963, 60 s override: 150/150 warm-up orders, 0 dropped.

### C3
1. **BLOCKER, gate.** `c3-gate.mjs`: requiredIps = ceil(planned buyers x 2 requests / quota) = ceil(3000 x 2 / 60) = 100, planned buyers from c3-sse SHAPES (max of BASE/FLASH),
   quota from the run's env.json (`RATE_LIMIT_QUEUE_PER_MIN`; missing -> INCOMPLETE). GATE-A iff distinct remote IPs >= required AND the smoke exercised the quota AND 0 x 429 (client rows and
   gateway request log); otherwise GATE-B; a smoke that sent fewer than (quota + 1) x required requests is INCOMPLETE. The distinct IPs are counted empirically from the Cloud Run request log
   (the tasks may share egress IPs: the one-line output prints distinct vs required, requests sent, mean/max per IP, 429 counts). Decision stays HUMAN-ONLY.
2. **BLOCKER, smoke volume (reading).** The review asks "at least 61 req/IP and 0 x 429". A per-IP minimum cannot be arranged when the IP count is unknown, so the smoke sends the volume that
   makes the quota bind if the IPs are too few (pigeonhole): `scenarios.json` GATE = 30 tasks x 102 buyers = 3,060 buyers = 6,120 requests in 60 s (was 30 x 10 in 30 s), >= (60 + 1) x 100 = 6,100.
   With fewer than 100 distinct IPs some IP exceeds 60 and the limiter answers 429, so 0 x 429 plus >= 100 distinct IPs is the GATE-A evidence. Costs one more minute of the GATE run.
3. **MAJOR, unserved.** Unserved arrivals no longer null S1..S4: S3 = (not admitted + unserved) / planned (cause `unserved_arrival`), S1 counts them censored at the join timeout. Coverage is
   buyer rows + unserved = planned (a missing buyer row beyond that still nulls S1..S4).
4. **MAJOR, S5/S6 extras.** Extras = instances whose first log line is after the first arrival (never seen before it), capped at (peak instance_count after the first arrival - baseline); when more
   candidates exist the earliest are dropped (prewarmed idle instances serving their first request). Reported: `extraCandidates`, `cappedByMonitoring`, `peakInstances`.
5. **MAJOR, S6.** `max(1, ...)` removed (served requests are counted as they are); the start-up window is the MEAN of the service's observed startup latencies (was the max).
6. **MAJOR, late start.** `lateStartS > 5` s -> S5/S6 null with an INCONCLUSIVE cause and `t0Check.ok=false`. Since thresholds.json `inconclusiveOnlyIf` is frozen, `p4-run` maps a failed `t0Check` to
   `run.cooldownVerified=false` (the existing cause "C3 cool-down not verified"); the launch value is kept as `run.cooldownLaunch` and the final value is launch AND t0 (never weaker).
7. **MAJOR, cool-down at t0.** `t0Check` from monitoring.json: gateway and queue instance counts in the 3 min before the first arrival never above, and at the first arrival equal to, the prewarm minimum
   (env.json prewarmer `TARGET_SERVICES`); missing monitoring or minimum = not verified. See `c3/cooldown.md`.
8. DRY: c3-sse BASE vs Prism queue :4961, TASK_COUNT=2: 100/100 admitted per task, 0 unserved; extractor runs on the DRY output.
- 2026-12-17 14:46 -05 | C1-F: run id `c1-f-base-r1` is taken by the VOID stray run (§6), and one run id = one run, so the single C1-F run uses REP=2 (`c1-f-base-r2`). Same for any later id clash.

## 16. C4 package — brief 67 §2 package 2.5 (recorded 2026-12-17 20:10 -05, before any C4 run)

Every entry is timestamped 2026-12-17 20:10 -05, i.e. before the first C4 job execution (none exists yet). `thresholds.json` is
unchanged (guard OK). Code: `security/ac3.mjs`, `security/ac4.mjs`, `security/ac5.mjs`, `security/ac6.mjs`, `security/common.mjs`
(shared helpers, same device as `scripts/c3-sse.mjs`), `scripts/c4.metrics.mjs`, `scripts/c4.metrics.selftest.mjs`. No
`scenarios.json` entry was added or changed: the `c4` entries (AC3, AC4a/b/c, AC5a/b/c, AC6a/b/c) were already present on
`quality/p4` before this package. Validity lessons of briefs 69/71 applied from the start (coverage guard -> INCOMPLETE, no
threshold literals, rep independence n/a — C4 abuse cases are not load-based and carry no `calibrationRequired`).

1. **AC exploits genuinely try, within the attack model, no more and no less** (brief 72 §2 rule). Every script hits the real
   deployed mechanism (gateway `RateLimitGuard`/`RateLimitService`, `WebhookSignatureGuard`, Cloud Run IAM / `roles/run.invoker`,
   `reservation_one_active` / `LIMIT_EXCEEDED`) with no retries that the attack model itself excludes, no XFF/queue-pass headers
   beyond what an attacker genuinely controls, and never a token the script was not given.
2. **AC3** (hoarding): 25 identities x 4 seats = the seeded sector capacity, `POST /api/v1/orders` directly, **no**
   `X-Queue-Pass` header at all (an attacker who skipped the queue has none — D-07 is exercised as-is, never bypassed by the
   script). Renewal is scheduled strictly after each hold's `expiresAt` (an earlier retry would just hit 409
   `ACTIVE_RESERVATION_EXISTS`, `services/inventory/.../reservations.service.ts`). `thresholds.json` excludes AC3 from `X1`'s
   `variants` ("successful by construction", D-07 known); this package computes only `X2` and `X3` for it, as specified.
3. **AC4(b)'s account is Julián's decision**, implemented parameterised (`sergio.md` §8, this brief's instruction): the script
   reads `AC4B_ID_TOKEN` from the job environment at execution time (operator-supplied, never committed, same per-run-value
   mechanism as every other job env var of README §5 — not a new one). With no token supplied, AC4b is `executed: false` on
   every row and the extractor reports `X1 = null` ("declared not executed"), **never** a false `0/20`. Posted as the open item
   below (re `.handoff/BUS-to-cowork.md`).
4. **AC4's internal-service URLs** are not configured anywhere a p4 script can read (no env var, `env.json` never reaches the
   job): `security/common.mjs#internalUrl` derives them from the GCP metadata server's numeric project id, following the exact
   naming Terraform already uses (`infra/envs/dev/*.tf`: `aforo-<service>-<projectNumber>.<region>.run.app`) — no new GCP
   resource, no Terraform change. `<SERVICE>_INTERNAL_URL` overrides it for an operator who wants a different target; `DRY=1`
   with no override falls back to `BASE_URL` (Prism has no `aforo-<service>` host, so DRY only checks request mechanics, never
   the IAM boundary, which needs the real deployment).
5. **AC5's requests carry no `Authorization` header.** `RateLimitGuard` runs before the session guard specifically so "a
   request with no or a forged token also spends quota" (`rate-limit.guard.ts` comment): exercising the limiter alone, with no
   token, is the closest reading, not a weaker attack. "Accepted" = `status != 429`, whatever the (likely 401) outcome is.
   AC5a sends a distinct `X-Forwarded-For` per request from RFC 5737 TEST-NET-3 (`203.0.113.0/24`, never a real third party).
   AC5b/c compute the fixed window boundary the same way the limiter does (`Math.floor(now/60000)`, `rate-limit.service.ts`)
   and fire 60 requests at second 59 and 60 at second 61 of that boundary. The script does not assume whether the attack
   succeeds (the guide calls AC5a/b/c "unknown"); the extractor judges each of the N=20 attempt cycles independently by the
   maximum accepted count in any sliding 60 s sub-window of that cycle's own requests. AC5c tags each cycle `duringFault`
   against `timeline.csv` `fault_start`/`fault_end` (diagnostic only; `X1`'s value is still the ratio over all 20 cycles, per
   thresholds.json's N=20 definition) instead of trying to align the script's own clock to the fault's `atS` — the fault
   (`lib/inject.mjs` FLT-05, injected once by `lib/runner.mjs`) is outside the script's control by design (README §5, task 0 only).
6. **AC6 (webhook replay) — the one item kept intact per Julián's decision** (`DEVIATIONS.md` §4 authorship table / this brief's
   "AC5 cut first" instruction). Read closely before trusting a 0/20 here: the HMAC guard
   (`services/orders/src/payments/webhook-signature.ts`) is the only control between "captured" and "forged", and **no p4
   script ever gets `WEBHOOK_SECRET`** (`lib/runner.mjs` strips every secret env var from every script, AC6 included). There
   is also no channel an autonomous script can use to observe a genuinely delivered notification's exact bytes: the Cloud
   Tasks task enqueued by `mock-payment-gateway` carries no signature (computed only at `/webhook-dispatch` dispatch time);
   the Firestore `payments` journal (`roles/datastore.viewer`, as `sergio.md` names) is a `PaymentRecord` with no
   `notificationId`/`occurredAt`/signature field (`functions/mock-payment-gateway/src/repository.ts`); Cloud Logging is not
   reachable from inside the job (confirmed independently for C3, `.handoff/BUS-to-cowork.md` C-12); and every run seeds a
   fresh `p4-<run-id>` namespace, so an operator-captured pair from an earlier run would not match this run's `paymentId`
   anyway — there is no reusable "load it at runtime" slot for this one, unlike AC4(b)'s ID token.
   **Closest reading kept, not silently**: the script drives the order/payment to the exact pre-state the guide names (AC6a
   after the order is PAID; AC6b after the reservation independently EXPIRED, then a genuine APPROVED completion that
   `webhook.service.ts` routes to the refund branch; AC6c after a genuine DECLINED outcome for the same payment), computes
   the notification body with the SAME deterministic `notificationId` algorithm `mock-payment-gateway` itself uses
   (`functions/mock-payment-gateway/src/util.ts deterministicUuid`, public code, not a secret), and replays it 20 times with
   a syntactically valid but certainly-wrong `X-Signature`. Success (`X1`) is read from the oracle
   (`oracle.consistency.ordersWithMultiplePayments`, `oracle.psp.doubleCharges` — `scenarios.json` already sets `psp: true`
   for AC6a/b/c), **never** from the generator's own HTTP response codes (a 200 from the webhook controller means only that
   the request was accepted for processing, not that anything changed — `WebhookController` always answers 200 unless the
   signature guard itself throws). The extractor's `X1.detail.note` restates this every time: a 0/20 here shows the signature
   guard blocked a mismatched replay; it does **not** establish that a genuinely valid replay would also be blocked by the
   inbox / conditional-transition layer beneath it — `sergio.md`'s own "AC6 unknown … or DEF-04 might reappear via replay"
   stays open. If this surfaces an actual double charge or multiple-payment count under the reconstructed signature too (it
   should not, by construction), that is itself the headline finding (the guard not checking the digest).
7. **X2** (log identifiability) is computed identically for every AC: the share of this run's distinct correlation ids (one
   per attempt/request) that appear in the exported `logs.ndjson`. `alert` (yes/no) is reported as `null`, never judged: no
   alerting pipeline exists in this deployment to query (thresholds.json's own source note: ASSUMPTION, U5 5.2).
8. **Coverage guard everywhere**: AC4/AC5/AC6 `X1` is null (INCOMPLETE) unless the expected number of rows is present (AC4/AC6:
   exactly the planned attempts; AC5: exactly 20 attempt cycles); AC3's `X3` is null unless the cumulative held seats actually
   reach the sector's capacity. Never a number computed on a subset.
9. **Open items posted to `.handoff/BUS-to-cowork.md`** (re this package): AC4(b) account (`AC4B_ID_TOKEN`, Julián's decision,
   `sergio.md` §8) and the AC6 capture limitation of item 6 above.
10. **DRY checks** (this package, before the push): `node --check` on every file; DRY vs Prism `orders` (:4061, routes
    `/api/v1/orders`, `/api/v1/orders/{id}/payment-intents`, `/api/v1/payments/webhook`) and Prism `queue` (:4062, route
    `/api/v1/queue/{eventId}/join`) for AC3/AC6 and AC5 respectively (AC4's internal-service calls fall back to `BASE_URL`
    under `DRY=1`, mechanics only); `node scripts/c4.metrics.selftest.mjs` (17/17, synthetic inputs, no GCP); existing
    `c1`/`c2`/`c3` selftests (27/27, 42/42, 29/29), `lib/verdict.mjs --selftest` (16/16) and the thresholds guard all still
    pass unchanged.
11. **Review record:** C4 oracle posted for the lead's independent review (`.handoff/BUS-to-cowork.md`, `REVIEW` entry);
    counted C4 runs wait for it, per brief 72's reviews-pending list.
12. **Review 33 (`.handoff/reviews/33-c4-challenge.md`, W-06) fixes, recorded 2026-12-17 18:50 -05, before any counted C4 run.**
    Thresholds untouched (guard OK); stimulus magnitudes unchanged (120 joins/60 s; 60 + 60 per cycle; 20 attempts); no
    mechanism weakened; mechanics are Code's call (brief 72 decision rights). These supersede items 5 and 6's earlier wording
    where they differ. AC4(b) stays "not executed" (W-05: no fresh GCP identity without invoker exists; its residual risk goes to
    Findings, AC4a/c cover unauthenticated access). AC6 stays as built (W-05): it proves the signature guard rejects a
    mismatched replay; the valid-signature replay vs the inbox / conditional transition goes to Limitations, never a PASS.
    - **B1 AC5a** (`security/ac5.mjs`, `scripts/c4.metrics.mjs`): each cycle starts at a limiter bucket boundary + 0.2 s with an
      absolute 2/s schedule, so the 120 joins fall in ONE bucket; every row records `sentAt` and `bucket` (floor(sentAt/60000));
      success = MORE than the quota accepted inside ONE bucket (no sliding window, no cross-bucket total). One extra no-XFF
      control cycle (`attemptCycle -1`, same shape, runs first; `P4_AC5_CONTROL`, default 1): if it already exceeds the quota in a
      bucket, or is indeterminate, X1 is null ("not attributable"). Cycles run back-to-back on consecutive buckets (distinct
      limiter keys, distinct XFF per request): 21 x 60 s = 21 min, inside the scenario's 1500 s. No threshold or magnitude changed.
    - **B2 AC5b/c**: the two bursts are fired concurrently (`Promise.all`, 60 each): burst 1 at boundary - 2 s, burst 2 at
      boundary + 1 s; consecutive cycles are >= 2 buckets apart (disjoint keys); each request records its bucket. 20 x 120 s
      = 40 min inside the scenario's 2700 s.
    - **B3 AC5c**: cycle 0 is aligned to FLT-05: it waits for `P4_SPAWN_MS + c4.AC5c.fault.atS` (the runner's own clock) and
      fires both 60-bursts inside the 2 s fault (+0.1 s, +1.1 s), a boundary straddle not being required for a degraded store
      to bypass the limiter; the other 19 cycles keep the AC5b shape and are diagnostic. X1 is computed only over cycles whose
      requests overlap the `fault_start`/`fault_end` marks (n reported, expected 1); null without marks (EVAL blocked, fault
      not injected) or when no cycle overlaps. The scenario's fault shape (atS 55, 2 s) is unchanged.
    - **B4 + M9 AC6**: X1 is `null` with cause "signature-guard evidence only" when all 20 replays were 401, the pre-state is
      verified and the oracle fields (`psp.doubleCharges`, `consistency.ordersWithMultiplePayments`) are present and 0; a missing
      oracle field is never read as 0; any replay not 401 -> null ("guard did not demonstrably block"); an oracle state change
      -> 1 (definite finding). `security/ac6.mjs` now verifies the pre-state and writes a `pre_state` row + `preStateOk` on
      every replay row: AC6a checkout 302 and order PAID; AC6b checkout 302 and order EXPIRED or REFUND_PENDING (the late
      APPROVED may move it, state-machines.md); AC6c checkout 302 and order still PENDING_PAYMENT (a DECLINED payment leaves the
      order there; the payment's own DECLINED state is not observable from the script). Failed pre-state -> X1 null.
    - **M5**: accepted = status 100-499 except 429; limited = an app-issued 429; status 0, 5xx and a platform-issued 429 are
      `unknown`. A cycle whose accepted + unknown could exceed the quota and whose definite count does not is indeterminate ->
      X1 null; a definite exceedance stands (an exploit already proven). A platform 429 never counts as limiter-defended.
    - **M6**: the quota is read from `env.json` (`units.gateway.revisions[].config.env.RATE_LIMIT_QUEUE_PER_MIN`, lowest over
      revisions); null when missing or different from the `assumedQuota` the generator wrote to its summary (its burst size, the
      one place the stimulus' 60 lives; C3 may raise the served value). No threshold literal in the extractor.
    - **M7 AC4**: defended only on a platform-issued 403; status 0, 404, 5xx, an app answer or 401 -> `unknown` -> X1 null
      unless a 2xx already proves an exploit.
    - **M8 X2**: declared rows (`executed:false`) are excluded (AC4b X2 null, not 0); for AC4a/b/c IAM rejections never reach the
      app, so executed attempts are matched one-to-one against Cloud Run request-log entries (service, `httpRequest.status`, receive
      time inside the attempt interval; remote IPs listed in the detail). `lib/p4-run.mjs` exports them to `requests.ndjson` for
      c4 AC4* runs only (new, additive; `lib/metrics.mjs` loads it as `requestLogs`, empty for every other run: c1/c2/c3/c5
      behaviour is identical). Null when the export is absent.
    - **M10 AC4c**: probes an identity-bearing GET: orders `GET /api/v1/orders` (listMyOrders), queue
      `GET /api/v1/queue/{eventId}/status`. inventory and catalog have no identity-bearing GET in their contracts, so they keep a
      side-effect-free GET of their API (`/events/{id}/availability`, `/events`) and rows carry `identityRoute:false`: the
      header is not evaluated there and the report must not claim it was. The 4-service round robin (20 attempts) is unchanged.
    - **Checks (18:50 -05)**: `c4` selftest 49/49 (cases per fixed rule), c1 27/27, c2 42/42, c3 47/47, c5 18/18, verdict 16/16,
      thresholds guard OK; DRY (Prism orders :4081, queue :4082) of AC4a/b/c, AC5a/b/c and AC6a OK. Not run live.
- 2026-12-17 15:10 -05 | **`c1-n-cal-r2` INVALID** (CAL-PASS cpuMax 3.8 %, dropped 0, 1200/1200, but an external ZAP scan overlapped, GitHub run 50144665457, 14:59-15:03): not used as a calibration; N calibration to be rerun before any counted N rep. No other run overlapped (`c1-f-base-r2` ended earlier).
- 2026-12-17 15:10 -05 | **Window paused** (usage limit, Julián): no new run started. Complete: C1 calibration P (`c1-p-cal-r2` PASS), P r0 (memory 3.0 GB, no OOM), F (`c1-f-base-r2`, warm open REPORT). Not done: N, P, P100, K, R, all C2. dev turned off after this entry; on resume (~18:00) `p4-up` and the calibrations (N, R, K750, C2 A and D) are rerun as the gate requires (the P calibration still qualifies if the shape and image are unchanged).
- 2026-12-17 18:22 -05 | **Window resumed** (Julián, 18:20; the pause entry above is cancelled: dev stayed ON, because the `p4-down` of the pause was stuck in terraform and was interrupted before changing anything; Cloud SQL ALWAYS, Redis READY). `c1-n-cal-r2` stays INVALID (ZAP overlap). N calibration is rerun as `c1-n-cal-r3`. Counted-run order: N r0..r3 -> C1.M6 -> P r1..r3 -> P100 r0..r3 -> K (one level) -> R if time; C2 and C4 only if the window allows (hard stop p4-down 21:30).
- 2026-12-17 18:30 -05 | passing N calibration: `c1-n-cal-r3` (CAL-PASS cpuMax 3.0 %, dropped 0, 1200/1200). Counted N runs: r0 (discarded) + r1..r3.
- 2026-12-17 20:22 -05 | C1-K level: C1-P median FAIL -> exactly one extra level 250 (`c1-k-k250-r1`; P calibration `c1-p-cal-r2` covers K<=500).
- 2026-12-17 20:32 -05 | C1-K250 `c1-k-k250-r1` done (REPORT, M1 p95 196 ms, mem 1.2 GB). **C1-R skipped tonight** (it needs its own calibration and ~35 min with rep independence; with the #76 merge gap and the 21:30 hard stop it does not fit; W-02 cut order: R first). C2 (cal A/D, r0 atS, A/B/C/D) not started: moved to Friday. Next: #76 merge gap, then p4-down.
- 2026-12-17 21:14 -05 | #76 not merged by 21:06 (30 min wait elapsed); dev turned off: Cloud SQL NEVER, no Memorystore. Not done tonight: C1-R, all C2 (cal A/D, r0 atS first), C4. Calibrations P (`c1-p-cal-r2`) and N (`c1-n-cal-r3`) remain valid for C1 reruns; C2/R/K750 calibrations on resume.

### 11.2 C2-A/B fault.atS set from r0 (recorded 2026-12-17 23:08 -05, before C2-A r1; unattended chain, W-09)
- Source run: c2-a-base-r0; loginsS=7.29; atS = ceil(1.3 x loginsS) + 45 = 55 s (rule of section 11, brief 71 item 1). Output of c2.atS.mjs: `loginsS=7.29 atS=55 predicted measureToFaultS=17.7 s (gate [12, 35])
scenarios.json c2.A and c2.B: fault.atS = 55; remove fault.atSProvisional; record the r0 id, loginsS and atS in DEVIATIONS section 10 before r1`
- scenarios.json c2.A and c2.B: fault.atS=55, atSProvisional removed. Fault magnitude and duration unchanged.

### 11.3 verdict.mjs aggregate label (recorded 2026-12-18 05:30 -05, W-11; no rule change)
- The everyRep FAIL line printed "violated on rep(s) <ids> (every rep)", which read as "violated on every rep" when only some reps violated (C2-B: only r3). Now: "violated on <n> of <N> rep(s): <ids> (everyRep measure: any violating rep fails the aggregate)". Rule, thresholds and verdicts unchanged; selftest 16/16.
- Re-rendered aggregates (C1-N/P/P100, C2-A/B) in quality/p4/report/aggregates.txt. C2-B: R1/R4 violated on 1 of 3 reps (r3); aggregate FAIL as before.

### 11.4 C2-C/D operator faults scripted; targeted applies (recorded 2026-12-18 07:42 -05, before C2-C r1)
- c2-c-base-r0 (conditioning) was INCOMPLETE: R2/R3 "no fault_end mark after fault_start". FLT-03 is replace + restore of the orders revision inside the run (platform-marks.mjs: fault_end = the restored revision serving 100 %); the injector only replaced, and a full `make apply` took ~108 s, so the platform fault_start landed 141 s into the 180 s measure. The next run was refused by the P4_REV baseline guard (brief 71 item 10), and the chain did p4-down as designed.
- Change (operator mechanics only; stimulus, fault model, durations and thresholds unchanged): the same Terraform switch, applied with `-target=module.orders` (C) / `-target=module.mock_payment_gateway` (D) through `make apply` / `make fault` with TF_APPLY_FLAGS, so each apply only refreshes the unit under fault. C: operator fault_start at measure start + 10 s (platform fault_start = new revision Ready + 100 %, expected ≥ 30 s after measure start), replace apply, restore apply, operator fault_end. D: fault_start at + 35 s, timeout, hold 30 s (C-33 default), none, fault_end. A full `make apply` after the last C/D run reconciles state outputs; no run is active then.
- If a platform fault_start lands < 30 s after measure start, R2 is null by the existing rule (C/D measureToFaultS ≥ 30): reported as such, not re-run.

### 11.5 T1' re-verification of C2-A/B (recorded 2026-12-18 09:32 -05, before any T1' run; W-15)
- T1 as merged (#79, DEADLINE_PROPAGATION) bounds only the payment-intent call; DEF-06 (quality/p4/report/def-06.md) is on createOrder → inventory. T1 re-verification limited to C2-A (c2-a-t1-r0..r3); B t1 skipped (W-15 option b).
- T1' = #81 (inventory DEADLINE_ROLLBACK, margin 200 ms: budget check right before COMMIT → ROLLBACK + INTERNAL 500) + #82 (orders DEADLINE_INTO_INVENTORY: header `X-Request-Deadline` = absolute UTC epoch ms = now + HTTP_RESPONSE_TIMEOUT_MS 2000). Header name is internal (READMEs); contracts unchanged. Residual window: COMMIT + return after the check.
- Run ids: control on the new images (flags off) = c2-a-ctl-r2 (c2-a-ctl-r1 was the control for T1); T1' runs use phase `t1p` (c2-a-t1p-r0..r3, c2-b-t1p-r0..r3). Stimulus, atS=55, fault magnitude and thresholds unchanged. Deploy: `make deploy SERVICE=inventory` then `orders` from main (targeted, not deploy-all), no run in flight.

### 11.6 C5 r1–r3 rollback target wrong (operator bug); corrected reps r4–r6 count (recorded 2026-12-18 13:25 -05, before C5 r4; W-20)
- **Bug 1 (operator script, not the platform):**
  - What: the C5 operator read the rollback target as `status.traffic[0].revisionName`, the first traffic entry (a 0 % tagged revision), not the revision at 100 % before the shift.
  - Effect: r1–r3 rolled back to `aforo-orders-00002-gum` (image `sha256:dff0bd81…`, built 2026-12-09) instead of `aforo-orders-00020-glp` (`sha256:502c5ed8…`, serving before r1).
  - Duration: orders served that image from the r1 rollback (12:15 -05) until it was restored after r3.
- **Bug 2:**
  - `make deploy` lists the dispatch run 5 s after `gh workflow run`, so it can watch the *previous* run. In r2 it did: r2 watched r1's run 50346304798, its shift_start mark reused r1's time, and r2 is INCOMPLETE.
  - This race is in `make deploy` on `main`. It is reported as a finding, not fixed in the window.
- **Fix, in the operator only (stimulus, thresholds and mechanism unchanged):**
  - Rollback target = the single revision at `percent==100` before the deploy, with its image digest logged. The run aborts if there isn't exactly one.
  - The GitHub run is resolved as the `workflow_dispatch` run of `service-orders.yml` created after deploy_start (60 s skew slack). It is watched to completion before `c5.shift.mjs --mark`.
- **Reporting:**
  - r1 and r3 stay reported. Their rollout window is valid; their rollback window is a threat to validity because the target is the wrong version.
  - r2 stays INCOMPLETE as-is.
  - None of them form the verdict. The C5 verdict is computed over **r4–r6** (3 counted reps, same procedure).
  - The tool aggregate over all base reps is shown with this note.

### 11.7 C3 GATE-B: representational equivalence (recorded 2026-12-18 16:18 -05, before C3 BASE cal/r1; rule pre-approved by Julian, W-25)
- Gate smoke `c3-gate-base-r0`: c3 gate | INCOMPLETE | the smoke sent 4466 < 6100 requests: it cannot exercise the quota (23 distinct IPs vs 100 required (ceil(3000 x 2 / 60)); 4466 requests sent (>= 6100 needed), 194.2 per IP on average, max 374 on one IP; 429: 1706 client / 1706 gateway log)
- `RATE_LIMIT_QUEUE_PER_MIN` raised to 6000 (= requiredIps x quota: the whole modelled wave from one egress IP is not limited) via `p4-flag gateway`, during C3 only, removed after r3 and before C4. Declared validity threat: C3 measures the waiting room without the per-IP limiter; with AC5 cut, the limiter is not verified anywhere in P4 (report section 7).

### 11.8 Access-token refresh in `lib/gcp.mjs`; r1 telemetry re-acquired (recorded 2026-12-18 17:24 -05, before C3 BASE r2)
- `c3-base-base-r1` came out INCONCLUSIVE ("C3 cool-down not verified"). The cause is a tool fault, not the system:
  - `monitoring.json` holds `instance_count: monitoring 401 (invalid authentication credentials)`.
  - `accessToken()` cached one `gcloud auth print-access-token` for the whole process, and it expired during the ~20 min run.
  - So t0Check had no instance counts, and S5/S6 were null.
- **Fix (tool only; thresholds, stimulus and mechanism unchanged):** the token is re-fetched every 4 min.
- **r1 stays INCONCLUSIVE (not re-acquired):** its *launch-time* cool-down check had already failed on its own (queue max 2 > min 1, `run.json.cooldownLaunch=false`). Re-acquiring the 401'd telemetry cannot change the verdict.
- Per README (at most one extra run per INCONCLUSIVE), `c3-base-base-r1-x2` runs after r2 and r3, with the same GATE-B config and the same cool-down procedure. The INCONCLUSIVE r1 stays in the index with its cause.

### 11.9 C3 cool-down: no service update (recorded 2026-12-18 17:46 -05, before C3 BASE r3)
- The RUNBOOK cool-down (`gcloud run services update <svc> --min-instances=0`) creates a new revision on every call (gateway 00028–00031, one per cool-down). The new revision's instance plus the old one's sum to 2 > min 1 in p4-run's 3-min launch window.
- So r1 (queue 2 > 1) and r2 (gateway 2 > 1) are INCONCLUSIVE, "C3 cool-down not verified". That is a property of the operator procedure, not of the system under test.
- From r3 the operator does not update the services. It waits until p4-run's own rule holds, using the same query (instance_count, max over 3 min ≤ service min), then launches. p4-run still verifies at launch and at t0, unchanged.
- r1-x2 and r2-x2 run once each (at most one extra run per INCONCLUSIVE rep). Both INCONCLUSIVE reps stay in the index with their cause.
