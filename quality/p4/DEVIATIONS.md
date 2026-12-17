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

## 7. Independent oracle reviews (lead's side) and optional member reviews

(none yet — format: `YYYY-MM-DD HH:MM | scenario | reviewer (lead's side / member) | sha | outcome | pre-review runs affected | note`)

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
