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
