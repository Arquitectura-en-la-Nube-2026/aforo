# Results C6 - integrability trial: new OrderPaid consumer

> Design-time trial, no p4-run. Branch `quality/p4-c6-trial` from tag `v1.0.0-p4-base`. Effort is AI-assisted (Claude Code sub-agent).
> Thresholds: `quality/p4/thresholds.json` C6 (on `origin/quality/p4`). Time log: `quality/p4/c6/time-log.md`.

## 1. Scenario
Add Cloud Run function `ticket-issuance-stub` (no Nest) subscribed to `aforo.orders.order-paid`: validate the envelope (400 -> DLQ), deduplicate by `messageId` durably, log `event=ticket_issuance_requested`.

## 2. Measures

| Id | Value | Threshold | Verdict |
|---|---|---|---|
| I1 | 7 counted Terraform lines (+18 generated `package-lock.json` lines = 25 if the lockfile counts); 0 in `services/`, `packages/common`, `contracts/`, workflows, existing functions | == 0 | FAIL |
| I2 | 0 existing tests changed | == 0 | PASS |
| I3 | PENDING (needs dev environment, trial Terraform apply and 3 real payments by Julian) | p100 <= 90 s | PENDING |
| I4 | about 0.12 h wall clock (AI-assisted, ~7 min); live run needs 6 deployment steps (time-log.md) | report | reported |
| I5 | yes (invalid envelope -> 400; repeated messageId deduplicated, also on a "restarted" consumer) with a fake store; live Firestore not yet verified | true | PASS on unit evidence, live check pending |

### I1 detail (counted lines outside `functions/ticket-issuance-stub/`)
| File | Lines | Counted? | Why |
|---|---|---|---|
| `infra/envs/dev/messaging.tf` | +7 | no | the one new subscription entry on `topic_order_paid` |
| `infra/envs/dev/functions.tf` module block | +20 | no | the one new module block (plus section comment) |
| `infra/envs/dev/functions.tf` `google_project_iam_member.ticket_issuance_stub_firestore` | +6 | **yes** | durable dedup on Firestore needs `roles/datastore.user` for the runtime SA; not a module block or subscription entry |
| `infra/envs/dev/functions.tf` `dlq_topics` merge | +1 | **yes** | without it the new DLQ has no Eventarc trigger, so `dlq-monitor` would not alert (E-05); beyond the strict obligation text, counted conservatively |
| `package-lock.json` | +18 | **yes (generated)** | registers the new workspace; CI runs `npm ci` |
Not written, deploy-only: `.github/workflows/function-ticket-issuance-stub.yml` and the `FUNCTIONS` list in the `Makefile` (a live run deploys by hand; a permanent consumer would add ~16 + ~3 lines).

### I5 evidence
`functions/ticket-issuance-stub/test/handler.test.ts`, 6/6 passing (`npm test -w @aforo/ticket-issuance-stub`): 8 malformed bodies all give 400 and write nothing; a repeated `messageId` gives one `ticket_issuance_requested` and one `ticket_issuance_duplicate`; a new consumer instance built over the same store still deduplicates. Dedup uses the real `consumeOnce` of `@aforo/common` with a Firestore `InboxStore` (transaction: exists-check + create). The unit tests use a FAKE Firestore, so this proves logic, not Firestore semantics. Not in memory: state lives only in the store. Live still to verify: real Firestore dedup across two instances/revision restart, 5 attempts -> DLQ (FLT-06), push OIDC rejection of unauthenticated callers.

## 3. Analysis
- `@aforo/common` needed no change: `parsePushEnvelope` is Nest-free and `consumeOnce` takes any `InboxStore`, so the function plugs in Firestore without Postgres.
- The coupling is in infra, not code: per-consumer IAM for the store, the DLQ-alert list in `dlq-monitor` wiring, the lockfile, and a per-function workflow are all manual edits.
- Strictly I1 > 0, so the verdict is FAIL as defined, though no runtime unit was touched.
- Recommendation (not implemented): the juan-jose.md tactic, an intermediary: a Terraform `consumer` module that bundles subscription, DLQ, DLQ-alert trigger and store IAM (and a light `@aforo/common/envelope` subpath if bundle size matters).
- Limitations: AI-assisted effort is not comparable to human hours; trial not run live.
