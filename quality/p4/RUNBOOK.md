# P4 runbook (environment, protocol, failures)

Only the project owner (Julián) operates `dev` (`aforo-teamf`, `southamerica-east1`). Everyone else
works locally against Prism (`make mock SERVICE=…`, `DRY=1`) and analyses evidence folders. All
`p4-*` targets are test-only (root `Makefile`, last block). They declare no resource: the jobs, the
bucket, the SA, the QA SQL users and `p4_flags_json` live in `infra/envs/dev/p4.tf` on `main`.

## Windows
Wed 23:00–23:45 setup and smoke · Thu 06:00–20:45 measured runs · Fri 05:45–13:45 tactics and
re-verification (README §2). Never leave `dev` on outside a window: `make p4-down CONFIRM=yes`.

## Setup order (first time; Smoke)
1. `quality/p4` pushed with the inputs; the tag `p4-thresholds` pushed (before any measured run).
2. The runner PR (`julian/p4-runner`) is merged to `main`. Tag `v1.0.0-p4-base` = `origin/main`.
3. On `quality/p4`: `git fetch origin && git merge origin/main && git push`. Repeat after every
   `main` merge (deploy-all, tactics). `p4-up` refuses while `infra/` differs from `origin/main`.
4. Quota (read-only, Console → IAM & Admin → Quotas, `run.googleapis.com`, `southamerica-east1`, CPU allocation): ≥ 34 vCPU.
5. `make p4-up`. This runs `tf_apply true true none` (Redis always on; it creates or updates both jobs, the bucket and the
   SQL users while Cloud SQL runs), then `make seed`, then `make p4-check NEW_WINDOW=1`. Memorystore takes ~10 min.
6. `make p4-image`. The build runs in Cloud Build as `aforo-functions-build`, staged in the evidence bucket, and checks
   `k6 v0.55.0` and `psql 17`. The image is pushed by SHA, or reused because tags are immutable. Both jobs are then
   updated by digest, followed by `p4-check ACCEPT_NEW_DIGESTS=1`.
7. `make p4-bootstrap` runs the grants and the privilege check. It must print `privilege check PASSED`. The report is in `gs://aforo-teamf-p4-evidence/_bootstrap/`.
8. `make p4-run SCENARIO=smoke VARIANT=x PHASE=base REP=0` must print `… | REPORT | green | …`.
9. `make p4-down CONFIRM=yes` (prints `activationPolicy=NEVER`, no Memorystore), then `make p4-commit-evidence`.

## Operator protocol (every window; `tasks/david.md` §3)
1. `make p4-up` → `make p4-check`.
2. Per variant:
   - Calibration (`PHASE=cal`, first time per scenario: the same script with `CALIBRATION=1`, generator CPU ≤ 70 %).
   - Then `r0` (conditioning, discarded).
   - Then `r1..r3`: `make p4-run SCENARIO=<cN> VARIANT=<v> PHASE=<phase> REP=<k>`.
3. Operator faults: `make p4-mark EVENT=fault_start|fault_end|shift_start|revision_100` at the exact moment, while
   the run is executing (`quality/p4/.run/current` holds the run id). The marks are merged into `timeline.csv`.
4. Flag toggle: `make p4-flag SERVICE=<svc>[,<svc>] NAME=<ENV> VALUE=<v>` (an empty `VALUE` removes the key).
   - It is a Terraform apply that keeps every other switch, so it creates a **new all-at-once revision of each listed service**.
   - Afterwards, verify 100 % traffic, warm up, and check preflight (~10 min) before the next run.
   - `p4-check ACCEPT_NEW_DIGESTS=1` runs automatically and records the new baseline.
   - FLT-03 (C2-C) is `make p4-flag SERVICE=orders NAME=P4_REV VALUE=<run-id>` plus the marks.
5. Post the verdict line in the team chat. Commit evidence in batches with `make p4-commit-evidence`, never during a run.
6. `make p4-down CONFIRM=yes`.

Never run `deploy-all`, `make apply` or a flag toggle during a measured run. The one exception is FLT-03 (declared).
`p4-run` refuses while the Terraform state lock exists.

## What `p4-run` enforces (before any gcloud call)
- The tree is clean in `quality/p4`, outside `evidence/` and `.run/`.
- HEAD is pushed.
- The tag `p4-thresholds` exists, and `thresholds.json` equals it. The only allowed change is `C1.M6.value`, in a commit whose message contains `C1.M6`.
- The run id is new.
- Then comes the first gcloud check: no Terraform lock, and `p4-check` is OK.

The run itself:
1. Seed a fresh event `p4-<run-id>` (plus a warm-up event) and wait until the gateway serves it.
2. Bundle HEAD into `gs://…/<run-id>/bundle.tgz` and write `run.json`.
3. `gcloud run jobs execute --wait`.
4. Export `logs.ndjson` (Cloud Logging, by correlation id, retried until stable) and `monitoring.json`, and merge the marks.
5. Download the evidence, run `metrics.mjs` and `verdict.mjs`, and add an `INDEX.md` row.

**Correlation ids.** The services accept only UUID v4 correlation ids. Anything else is replaced, see
`packages/common` `normalizeCorrelationId`. So a run is encoded in the id itself: the first 8 hex digits are
`sha256("p4-<run-id>")` and the next 4 encode the population (`lib/common.mjs`, `lib/k6/aforo.js`).
`run.json.correlationHex` holds the 8 digits.

## When something fails
| Failure | Meaning | Action |
|---|---|---|
| `p4-check` FAIL (changed since window baseline) | a served digest/config differs (deploy, flag, prewarmer did not revert config) | if intended: `make p4-check ACCEPT_NEW_DIGESTS=1`; if not: find who deployed, restore, re-check. Runs on a changed env are INCONCLUSIVE |
| `p4-check` WARNING unit not found | a service/function is not deployed | `make deploy SERVICE=<unit>` (or `deploy-all`), then ACCEPT |
| job image `placeholder` | `p4-image` not run since the jobs were created | `make p4-image` |
| preflight failed (`inconclusive-0.txt`) | locks / ACTIVE reservations / event not projected / sector not full | read `oracle.json.preflight.causes`; wait for housekeeping, re-seed with the next rep id; the rep is INCONCLUSIVE (one extra run max) |
| tasks > 0 `oracle preflight failed` | task 0 aborted or did not reach the marker in 120 s | see task 0 logs (job execution in `run.json`) |
| bootstrap grant REFUSED | Cloud SQL refused a GRANT (e.g. a predefined role) | report the exact error; fallback: sample `pg_stat_activity` as a user that already sees other users' `wait_event` (read-only), declared in the report |
| `logsIncomplete: true` | Cloud Logging count not stable in 5 min | reported, not an INCONCLUSIVE cause; re-export later if needed |
| Terraform lock | an apply is running | wait; never force-unlock during a window |

## Declared operator exceptions to "CI owns traffic" (ADR-0004)
- **C5 rollback.** `gcloud run services update-traffic aforo-orders --to-revisions <prev>=100` (measured D3).
- **C3 cool-down between reps.** `gcloud run services update aforo-gateway --min-instances=0`, and the same for
  `aforo-queue`. This works at service level with no new revision, and reproduces the prewarmer revert. Then wait for
  scale-in. `p4-run` records `cooldownVerified` from Cloud Monitoring: instance count ≤ min during the 3 min before t0.
  If it is not verified, the rep is INCONCLUSIVE.

## Plan B (Thu 09:00 trigger: no valid measured run)
- k6 runs on GitHub Actions runners **without** GCP credentials (`grafana/setup-k6-action`, k6 0.55.0), using the same
  scripts and the bundle.
- C3 runs as a matrix of 20–30 jobs.
- The oracle runs through the Cloud SQL Auth Proxy from Julián's machine as `qa_reader`.
- Evidence is assembled into the same folder layout. No WIF and no GCP role is used for P4 runs. The `github-ci` SA is
  `roles/owner`, which is a C4 finding candidate.
