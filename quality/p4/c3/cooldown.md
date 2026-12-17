# C3 cool-down between reps (independence)

C3 needs the gateway and the queue at their **prewarmed baseline** at t0 (the prewarmer holds min 1) and instances 2..n at zero. Each rep ends
with extra instances alive, and `min_instance_count` is in Terraform `ignore_changes` (the prewarmer owns it), so Terraform cannot reset it.
The operator reproduces the prewarmer's revert at service level (no new revision; declared exception to "CI owns traffic", RUNBOOK):

1. `gcloud run services update aforo-gateway --min-instances=0` and the same for `aforo-queue` (`--project aforo-teamf --region southamerica-east1`).
2. Wait for scale-in. Verify in Cloud Monitoring (metric `run.googleapis.com/container/instance_count`, resource `cloud_run_revision`,
   `service_name = aforo-gateway | aforo-queue`, aligner `ALIGN_MAX`, 60 s): the maximum over the last 3 minutes is 0 for both services
   (the same query `lib/gcp.mjs instanceCounts` runs).
3. Seed and start the next rep (`make p4-run`): the prewarmer warms the new event ~11 min before `salesOpensAt`; the job starts after that.

`p4-run` records `run.json.cooldownVerified` right before the job: instance count of each service during the 3 minutes before t0 is **<= its
min instances** (`cooldown()` in `lib/p4-run.mjs`). If it is not verified the rep is INCONCLUSIVE ("C3 cool-down not verified",
thresholds.json `validity.inconclusiveOnlyIf`) and is repeated at most once (`-x2`). Between the verified cool-down and t0 nothing may call the
gateway or the queue except the prewarmer and the job's own logins (paced, `scripts/c3-sse.mjs`).

After the prewarm, the extractor additionally needs >= 1 gateway and >= 1 queue instance in `monitoring.json` before the first arrival; if the
prewarmer failed to warm them S5 and S6 are null (INCOMPLETE) and the rep is analysed as a prewarmer finding, not as a C3 PASS or FAIL.
