# P4 — C3 prediction (Little's law) + C3/C5 analysis draft · Cristian

**Branch:** `quality/p4-cristian` (from `origin/quality/p4`) → PR to `quality/p4`. Julián reviews.
**Conventions:** [`../README.md`](../README.md).

## Assignment — Thu 17 Dec

This section is your assignment. Scripts, runs, extractors and results files of C3 and C5 are Claude Code's for Julián;
your contributions are the two files below.

**Your contributions** (non-blocking; branch `quality/p4-cristian` from `origin/quality/p4` → PR to `quality/p4`):
- **`c3/prediction.md`** — Little's law prediction (L = λW) of concurrent streams, base and flash:
  `quality/p4/c3/prediction.md`, by **Thu 17 Dec 15:00 (Bogotá)**; it precedes the first C3 run
  (Thu 17 Dec 16:00 (Bogotá)). If it is not in by then, the prediction is written from Julián's side before that run.
- **Analysis draft for C3 and C5**, from the evidence folders: `quality/p4/results/drafts/C3-C5-cristian.md`, by
  **Fri 18 Dec 12:00 (Bogotá)**.

Julián reviews your contribution (PR to `quality/p4`).
Timeline: [`../README.md`](../README.md) §2 "Thu 17 Dec — timeline and ownership"; review model:
[`../DEVIATIONS.md`](../DEVIATIONS.md).

### Links

- [`../README.md`](../README.md) (conventions, §2 timeline and ownership)
- [`../thresholds.json`](../thresholds.json) (measure IDs and thresholds — frozen)
- [`../evidence/INDEX.md`](../evidence/INDEX.md) (one row per run: run-id, verdict, git SHA, thresholds SHA)
- Scenario spec: [C3 spec](#2-c3--arrival-wave-at-the-opening-e-01)
- Scenario spec: [C5 spec](#3-c5--deployability-under-load-you-probe--analysis-julián-execution)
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

For C3: `c3/prediction.md` states λ, W and L = λW with units for base and flash, the comparison against the
240-stream capacity, and is committed **before** Thu 17 Dec 16:00 (Bogotá) (a prediction after the run is not a
prediction). The C3/C5 draft analyses S1–S6 and D1–D4 from evidence only.

---

## Reference plan (Wed 16 Dec) — superseded by the Assignment above; deliverables, owners and deadlines below do NOT apply

> Kept for context only. The scenario specs (elements, response measures, stimulus/fault/attack/change models)
> remain the specification of each scenario; thresholds are those of `../thresholds.json`. Everything below
> about who delivers what, branches, tactics, backups, online windows, checkpoints and deadlines is superseded.

Former header (Wed 16 Dec):

T4 (only if C3 has a measured FAIL): `cristian/gateway-resources` Terraform diff, Julián applies.
**Backup:** you take over C6 if Juan José misses the **Thu 12:00** checkpoint. **Conventions:** [`../README.md`](../README.md).

### 1. Scope and why
C3 tests the centrepiece of the architecture (R3, P×I 20): D1 only verified pure formulas. C5 is a mandatory
design-time scenario whose executor (Julián) has the least time: you own its probe script and its analysis, and you can
do that during the ~15 min waits of each C3 cool-down.

### 2. C3 — arrival wave at the opening (E-01)

| Element | Content |
|---|---|
| Source | 3,000 distinct buyers arriving at the opening |
| Stimulus | Each does `POST /api/v1/queue/{eventId}/join` and opens the SSE status stream until `admitted` (max 120 s) |
| Artifact | The system at its entry point (gateway → queue → Redis) |
| Environment | Opening with the prewarmer active (event `salesStart` = now + 11 min; the warm-up **is** the prewarmer, verified: min instances = 1 observed in gateway and queue before t0); Memorystore on; instances 2..n verified at zero (cool-down) |
| Response | Each buyer gets a position and a pass; the system scales; if it degrades, it does so in a controlled way and recovers |
| Response measure | S1 join p95 **≤ 2,000 ms** [E-01] · S2 5xx on join + stream open **= 0** [E-01] · S3 share not admitted **= 0 %** [ASSUMPTION], broken down by cause (platform 429 / 503 / stream cut before admitted / never opens) and whether re-join keeps the position · S4 recovery **≤ 60 s** [ASSUMPTION, E-03] · S5 extra capacity **≤ 90 s** [E-01] · S6 requests served by a cold-start instance in the first minute **= 0** [E-01] |

Stimulus model: open. **Base** (E-01 literal) 50 arrivals/s × 60 s = 3,000. **Flash crowd** (limit-seeking) 60 % in the
first 10 s (180/s), then 24/s up to 3,000. Session: join → SSE → close on `admitted` (admission 500/5 s: ~250–900
concurrent streams vs the theoretical 240 = 80 × 3 of the gateway). Generator: Cloud Run job **`aforo-p4-runner-c3`** (1 vCPU /
2 GiB per task, 30 tasks in parallel) with **30 tasks × 100 buyers** (Node 24 SSE client), calibrated (memory per
stream, CPU < 70 %). Julián checks the regional Cloud Run CPU quota (≥ 34 vCPU) on Wed night.

**Before the first C3 run** commit `quality/p4/c3/prediction.md`: Little's law prediction (L = λW) of concurrent
streams for base and flash (λ = 50/s, admission 100/s → W ≈ 3–5 s → L ≈ 150–250, at the edge of 240; flash builds a
backlog). This makes S3 a falsifiable prediction, not a configuration count.

**IP rate-limit gate** (Thu 13:45, decision 14:00 by Julián): (a) 30 s smoke with 30 tasks, count distinct `remoteIp`
in gateway logs; ≥ 30 → run with the limiter intact; (b) otherwise **representational equivalence**:
`RATE_LIMIT_QUEUE_PER_MIN` raised by Terraform **only during C3** to a value where no modelled buyer is limited (what
happens with 3,000 real IPs: 2 requests per buyer). Declared as a validity threat; the limiter itself is verified in C4.
**Default while blocked = (b)**; the script supports both.

**Cool-down between reps** (independence): `min_instance_count` is in Terraform `ignore_changes` (the prewarmer owns
it), so Terraform cannot force 0. Julián reproduces the prewarmer revert with
`gcloud run services update --min-instances=0` (service level, no new revision), declared; then wait for scale-in
verified in Cloud Monitoring; `p4-run` records it as `run.json.cooldownVerified`. Not verified → rep INCONCLUSIVE. ~30 min per rep (11 min prewarmer lead + ~3 min wave +
cool-down).

**Approach:** load-driven (base) + limit-seeking (flash). **Mapping:** generator `scripts/c3-sse.mjs` (30 tasks);
point = gateway `/queue` routes; reset = new event + previous event's keys gone + cool-down verified; instruments =
client (t_join, status, t_stream_open, t_admitted, close reason), Cloud Monitoring (instances,
`max_request_concurrencies`, platform 429), logs (starts, `remoteIp`). **Verdict rule:** PASS ⇔ S1 ∧ S2 ∧ S3 ∧ S4 ∧ S5 ∧
S6 (median of r1..r3 for S1, S4, S5; S2, S3, S6 every rep).

Expected / unknown: FAIL likely in S2/S3 past ~240 streams; unknown: queueing vs 429 vs cut streams; position kept or
not; self-recovery; real cold start of instances 2–3 vs 4,070 ms measured in E-01.

**C3' fallback** (if the gate makes C3 unviable, decided by Thu 14:00): PSP slow under load with the real breaker =
fault D of C2 promoted: 5 min `MODE=timeout`, 10 it/s, measures R5, R6 and "≥ 95 % of affected payments complete ≤ 10
min after recovery" [REPO E-06]. Script `scripts/c3p.js`.

**T4** (only on a measured FAIL): *Manage resources: increase resources* by config (gateway concurrency 80→250, max
3→6, prewarm 2 instances). Re-verify C3 base ×3 after a control run + AC5b ×1 (trade-off). Polling instead of SSE is
**not** implemented (clashes with the 60/min limit).

### 3. C5 — deployability under load (you: probe + analysis; Julián: execution)

| Element | Content |
|---|---|
| Source | A team developer |
| Stimulus (change model) | *Perfective*: add `serviceVersion` to the `order_created` log in **orders**, deployed with the blue/green pipeline (D-19), then **rolled back** |
| Artifact | The deployment pipeline and the orders revision (SPOF, max 1) |
| Environment | Previous version serving; realistic purchase load: open 10 it/s (70 % `POST /orders` with a real reservation, 20 % `GET /orders/{id}`, 10 % `GET /events`), 2,000 seats, after warm-up |
| Response | The change reaches 100 % by digest with no failed requests or latency spikes; the rollback is equally clean |
| Response measure | D1 failed requests (5xx, platform 429, timeouts) in [shift start − 10 s, new revision 100 % + 60 s], rollout and rollback separately **= 0** [D-19] · D2 p95 `POST /orders` in the window vs pre-change baseline **≤ 1.5×** [ASSUMPTION] · D3 rollback time **≤ 60 s** [ASSUMPTION, 8.3 s measured] · D4 `make deploy-all` = 1 command (compliance) |

Mapping: generator = Julián running `make deploy SERVICE=orders` / rollback `--to-revisions` while the job runs
`scripts/c5.js`; reps 2–3 need a new revision of the **same** change (same digest, new tag); instruments = per-request
series, revision timestamps (`make p4-mark EVENT=shift_start|revision_100`), `gh run view --json` timings, gateway
logs. Verdict: PASS ⇔ D1 = 0 ∧ D2 ≤ 1.5 ∧ D3 ≤ 60 (3 reps of rollout + rollback; D1 every rep). Sequenced **before**
C2-C (both change the orders revision). Re-verification if it fails: a perfective change in **inventory** with the
same load. Expected: unknown (`--to-latest` moves 100 % to a cold revision with max 1; breaker resets).

### 4. Deliverables
| Path | What |
|---|---|
| `quality/p4/scripts/c3-sse.mjs`, `c3.metrics.mjs` | Node 24 SSE client, per-buyer record with close reason, task sharding by `TASK_INDEX` |
| `quality/p4/scripts/c3-gate.mjs` | IP gate smoke + distinct `remoteIp` count (from exported logs) |
| `quality/p4/c3/prediction.md` | Little's law prediction, committed before the first C3 run |
| `quality/p4/c3/cooldown.md` | how cool-down is verified (Monitoring query) |
| `quality/p4/scripts/c3p.js` | only if C3' is chosen |
| `quality/p4/scripts/c5.js`, `c5.metrics.mjs` | the C5 probe and D1–D3 extraction from series + marks |
| `quality/p4/results/results-C3.md`, `results-C5.md` | verdict tables, ≤ 5 lines of diagnosis, trade-off. **Fri 15:00** |

Report input (Spanish) in the results files for §5 (commands, reps table, verdicts) and §6 (T4 row if applied).

### 5. Interfaces to the shared base
`README.md` §5: script env (`TASK_INDEX`, `TASK_COUNT`, `OUT_DIR`), series format (`series.ndjson`, fields of README
§4), marks (`timeline.csv`), `lib/verdict.mjs`. `c3-sse.mjs` (Node, not k6) writes `series-<TASK_INDEX>.ndjson` itself
in that format (plus your per-buyer record); your extractor merges them. Tasks > 0 open no DB/Redis connection (the
oracle runs in task 0 only). S5/S6 come from `monitoring.json`/`logs.ndjson`, exported by `p4-run` after the job; the
extractor runs on Julián's machine.

### 6. Assumptions while blocked
| Missing | Assume | Verified |
|---|---|---|
| Gate result | (b) representational equivalence | Thu 14:00 |
| Cool-down mechanism | `--min-instances=0` service-level + scale-in observed | Thu 14:15 |
| Job memory per stream | 100 streams per task within 2 GiB (1 vCPU) | calibration Thu 06:30 |

### 7. Checkpoints
Wed 22:45 `c3-sse.mjs` and `c5.js` run with `DRY=1` · Thu 12:00 be ready to take C6 if needed · Thu 12:30–13:45 C5 runs
(online) · 13:45 gate · 14:15–17:30 C3 · Thu 23:00 T4 merged only if FAIL · **Fri 15:00** results.

### 8. Acceptance criteria
- Client calibrated (CPU < 70 %, memory per stream measured); 3 independent reps (cool-down verified or INCONCLUSIVE).
- S3 breakdown by cause and S4 recovery reported; prediction committed before C3.
- C5: D1 per rep for rollout and rollback, D2 and D3 with medians; gate decision documented.

### 9. Using Claude Code safely
- Expected values come only from `thresholds.json`; do not tune arrivals until it passes or fails.
- Do not lower the rate limit or remove streams to "make room"; the only exception (b) is Julián's Terraform change.
- No `make`, `terraform`, `gcloud` against dev.

```text
Repo aforo. Branch quality/p4-cristian from origin/quality/p4. Read quality/p4/README.md,
quality/p4/tasks/cristian.md, quality/p4/thresholds.json, quality/p4/scenarios.json, quality/p4/lib/.
Implement scripts/c3-sse.mjs (Node 24, 100 buyers per task, open arrivals base/flash, record per buyer:
t_join, status, t_stream_open, t_admitted, close reason, re-join position), c3-gate.mjs, c3.metrics.mjs,
c5.js (open 10 it/s, 70/20/10 mix) and c5.metrics.mjs (D1..D3 from series and timeline marks).
Expected values only from thresholds.json; never bypass the rate limit or the breaker. Do not run make,
terraform or gcloud. Verify locally with DRY=1 against `make mock SERVICE=queue` / `SERVICE=orders`.
English, Conventional Commits. PR to quality/p4.
```
