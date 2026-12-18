# C6 time log (I4)

Effort is AI-assisted: the whole trial was done by a Claude Code sub-agent (no human implementation time).
Wall clock, UTC, 2026-12-18. Person-hours of human effort: 0 implementation; review by Julian not included.

| Step | Start | End | Notes |
|---|---|---|---|
| Read spec, contracts, prewarmer pattern, common envelope/inbox, Terraform | 16:48 | 16:49 | spec files read from origin/quality/p4 (not in the base tag) |
| Branch from v1.0.0-p4-base | 16:48 | 16:48 | tag present |
| Implement function (handler, Firestore inbox adapter, entry, build, package) | 16:49 | 16:50 | no change to packages/common needed |
| npm install, build common, unit tests, lint, bundle | 16:50 | 16:50 | 6/6 tests, lint clean, esbuild OK |
| Terraform text (subscription, module, IAM, DLQ alert merge) | 16:50 | 16:51 | never planned/applied |
| Measure (diff stat) and write results | 16:51 | 16:55 | |

Total wall clock about 0.12 h (about 7 min).

## Deployment steps a live run would need (not executed)
1. `terraform plan` on the trial branch: 0 to destroy (Julian).
2. `terraform apply` (subscription + DLQ topic, function, IAM, Eventarc DLQ trigger). Function needs a source zip first: the module expects `ticket-issuance-stub/<sha>.zip` in the functions bucket.
3. Build and upload the source zip: `npm ci`, `npm run build -w @aforo/common`, `npm run build -w @aforo/ticket-issuance-stub`, zip dist, `gcloud functions deploy ... --source` (no workflow or Makefile entry exists for it).
4. 3 real payments; read `ticket_issuance_requested` logs (I3).
5. FLT-06: `make poison` against the new subscription; re-push the same message (I5 live); restart instance (new revision or scale to 0) and redeliver.
6. Revert Terraform (destroy the added resources); Firestore collection `ticket_issuance_inbox` stays and must be deleted by hand.

## Re-verification (tactic: intermediary Terraform module `infra/modules/push-consumer`)
AI-assisted (Claude Code sub-agent), wall clock UTC 2026-12-18. Human implementation hours: 0.

### Phase A - tactic refactor (one-time)
| Step | Start | End | Notes |
|---|---|---|---|
| Read trial branch, cloud-function and pubsub-topic modules | 17:00 | 17:03 | |
| Write `modules/push-consumer`, move ticket-issuance-stub onto it, drop its dlq_topics line and map entry | 17:03 | 17:09 | |
| `terraform fmt`, `init -backend=false`, `validate` (never plan/apply) | 17:09 | 17:10 | valid |

### Phase B - second consumer `expiry-audit-stub` (measurement)
| Step | Start | End | Notes |
|---|---|---|---|
| Copy/adapt function from ticket-issuance-stub (ReservationExpired, own inbox collection), tests | 17:10 | 17:12 | |
| One `push-consumer` block in `infra/envs/dev/functions.tf` | 17:12 | 17:13 | no subscription-map entry needed |
| `npm install`, build common, 6/6 tests, tsc, bundle, `terraform fmt -check` + `validate` | 17:13 | 17:15 | |
| Measure and write results | 17:15 | 17:18 | |

Phase A about 0.17 h (10 min), phase B about 0.13 h (8 min), AI-assisted wall clock. Human implementation hours: 0.
Deployment steps a live run of phase B would need are the same as for the first trial (plan, apply, function source zip, poison, redelivery, revert); not executed.
