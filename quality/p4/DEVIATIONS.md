# P4 — deviations from the plan

Recorded Thu Dec 17 08:15 (Bogotá). Append only: later entries go below with their time; never rewrite a row.
Plan of reference: `README.md` and the member guides `tasks/*.md` as frozen on `quality/p4`.

## 1. Authorship of member scripts

No member script was delivered by Thu 08:15 (readiness check 02:19: no `quality/p4-<name>` branch, no member P4 PR,
only `scripts/smoke.js`, `smoke.metrics.mjs` and `selftest-order.js` present). The Thursday window could not start
otherwise, so Claude Code (operating for Julián) writes the missing scripts from the frozen guides.

| Artifact | Planned author (guide) | Actual author | Why | Mitigation |
|---|---|---|---|---|
| `scripts/c1.js`, `scripts/c1.metrics.mjs` | Huertas (`tasks/juan-esteban.md` §2, §5–§6) | Claude Code (for Julián) | no member script delivered by Thu 08:15 (readiness check 02:19, `.handoff/66-phase-c-readiness.md`); the Thursday window could not start otherwise | owner reviews the oracle (success conditions, extractor measure logic) before the first measured run of the scenario (C1: by 09:30); owner keeps the analysis and writes `results/results-C1.md` |
| `scripts/c2.js`, `scripts/c2.metrics.mjs` | Huertas (`tasks/juan-esteban.md` §3, §5–§6) | Claude Code (for Julián) | same | owner oracle review before the first measured C2 run (by 12:30); owner writes `results/results-C2.md` |
| `scripts/c5.js`, `scripts/c5.metrics.mjs` | Cristian (`tasks/cristian.md` §3) | Claude Code (for Julián) | same | owner oracle review before the first C5 run; owner writes `results/results-C5.md` |
| `scripts/c3-sse.mjs`, `scripts/c3.metrics.mjs`, `scripts/c3-gate.mjs` + `scenarios.json` gate entry (`c3`) | Cristian (`tasks/cristian.md` §2, §4–§5) | Claude Code (for Julián) | same | owner oracle review before the C3 gate (15:30); `c3/prediction.md` stays with Cristian and must precede the first C3 run; owner writes `results/results-C3.md` |
| `security/ac3.mjs`, `ac4.mjs`, `ac5.mjs`, `ac6.mjs`, `scripts/c4.metrics.mjs` | Sergio (`tasks/sergio.md` §2, §6–§7) | Claude Code (for Julián) | same | owner reviews ac3–ac6 and the extractor before C4 (by 18:00); owner keeps triage (`security/triage.md`, `security/finding-ci-wif.md`) and writes `results/results-C4.md` |
| `.github/workflows/p4-security-scans.yml`, builder of `security/candidates.md` | Soracipa (`tasks/daniel.md` §2–§3) | **conditional (only if 2.6 happens)**: Claude Code (for Julián) | only if Soracipa has delivered nothing by 11:00 **and** Julián confirms | owner reviews the workflow and pre-triage rules before Sergio's triage; report §3–4 stays with Soracipa |
| C6 trial (`functions/ticket-issuance-stub/`, Terraform diff on `quality/p4-c6-trial`) | Medina (`tasks/juan-jose.md`) | Medina (unchanged); Cristian if the 12:00 checkpoint is missed | planned backup | if Cristian takes over, a row is appended here with the time |

**Mitigation (applies to every row above):** the owner reviews the oracle (success conditions, extractor measure
logic) **before the first measured run of that scenario**; the review is recorded as a PR/commit comment or as a line
in §7 of this file with its time. The **owner keeps the analysis and writes `results/results-C<n>.md`**. If the
owner's review is missing at run time, the scenario runs only if Julián says so in the status reply; otherwise the
timeline moves to the next item and the gap is recorded here.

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

The Thursday timeline is replaced by `README.md` §2 "Update Thu 17 08:15 — revised timeline" (brief 67 §6). The
original table stays unchanged above it.

## 4. Dropped / deferred items

- **C1-K 3-rep confirmation** at the last passing and first failing level: dropped (cut §2).
- **C1-R and C2-D** reduced to 1 rep each (indicative).
- **C3 FLASH**: not scheduled Thursday (cut).
- **C4**: the `scenarios.json` durations (AC5a/b/c 25–45 min) do not all fit the 18:30–19:45 slot; an order is
  proposed to Julián by 18:00 and what is cut is recorded here.
- **C5**: runs only if the perfective `serviceVersion` change is on `main` at 14:15; otherwise C2-C runs alone and C5
  is recorded as a gap. The "reps 2–3 = same digest, new tag" mechanism is still missing; an operator procedure is
  proposed to Julián before 14:00.
- **`deploy-all` rehearsal** (20:45): needs #75 merged; otherwise the version on `main` is rehearsed and recorded.
- **Plan B** (k6 on GitHub Actions runners): not triggered. The base is green (smoke `smoke-x-base-r0`); no measured
  run had happened only because member scripts were missing.
- **Tactics T1/T2**: implementation owner pending Julián's decision (Huertas or Claude Code); merge cut-off Thu 23:00
  unchanged.

## 5. C1.M6 handling

`thresholds.json` is not touched under brief 67. After C1-N, `2 × median p95 of C1-N` is computed and placed in the
status as a Waiting-for-Julián item ("C1.M6 commit, pre-declared exception, value = …"). The single commit (message
containing `C1.M6`) is made only if Julián approves **before C1-P**; otherwise C1.M6 is reported `n/a` and that is
recorded here.

## 6. Gaps recorded during the window

(none yet)

## 7. Owner reviews of the oracle

(none yet — format: `YYYY-MM-DD HH:MM | artifact | owner | approved / changes requested | link or note`)

## 8. C1 measure redefinitions (recorded 2026-12-17 08:40 Bogotá, before the first measured C1 run)

Recorded before C1-N r1 (no measured C1 run exists yet). **No threshold value changes**: `thresholds.json` stays as
tagged at `p4-thresholds`; only how the measures are read from the evidence is made explicit
(`scripts/c1.metrics.mjs`, 59a1591).

| Measure | Original definition (`tasks/juan-esteban.md` §2) | Definition used | Reason |
|---|---|---|---|
| M1 / M2 | "M1 inventory `POST /internal/v1/reservations` p95 (201 only) **≤ 300 ms** [REPO E-02] · M2 same for 409 (report)"; instruments: "inventory/orders `httpRequest.latency` by correlation prefix" | p95 of inventory's own application request log line (`http.request`, `jsonPayload.latencyMs`, route `/internal/v1/reservations`, status 201 for M1, 409 for M2), joined to the run's measured requests by correlation id | Cloud Run request logs (`httpRequest.latency`) carry no correlation id and are not exported by `p4-run`; the inventory request log line is the only server-side latency attributable to the run |
| M4 | "M4 pool-exhaustion errors / requests **= 0** [E-02]" | numerator = measured `POST /api/v1/orders` answered 5xx or 429, or not answered (status 0), **plus** dropped iterations (unserved arrivals); denominator = measured requests + dropped iterations; reported **unrounded**; class breakdown (`c1_err_*` counters, by status) in the detail | the gateway maps an orders platform 429/503 and an inventory/pool timeout to 500 problem+json `INTERNAL`, so pool exhaustion cannot be separated from other server errors at the client; counting unserved arrivals is the `thresholds.json` `sourceNote` ASSUMPTION |
| R_recovery | "R recovery: after the last pulse of P, back to 20 it/s × 60 s; p95 vs N (report)" | p95 of the recovery sub-phase (all outcomes) / **median** entry p95 (all outcomes) of the C1-N counted reps (r1..r3) **of the same phase** found in `evidence/` | "vs N" names no statistic; the median of same-phase C1-N reps matches the C1.M6 rule and the aggregate rule (median of counted reps) |
