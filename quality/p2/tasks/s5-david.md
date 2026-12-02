# S5 — inventory → Pub/Sub → orders (K22 ReservationExpired) · David Julián

Rationale for the decisions behind this unit: `../DECISIONS.md` (#11, #13).

**Beyond the statement minimum and gated.** If a gate fails, S5 is dropped and the reason goes to §8 as "interaction
hard to verify". S1–S4 never depend on S5.
**Boundary.** Real: inventory (+PG, outbox), the **Pub/Sub emulator** (the broker is a connector inside S5, so it
must be real), orders (+PG, inbox). Outside: gateway (test calls orders), Cloud Tasks (`/expire`), Scheduler
(`/housekeeping`). PSP unused (`PAYMENT_GATEWAY_URL=http://127.0.0.1:1`).
**Tests go in:** `quality/p2/s5/s5.test.cjs` · **Run:** `npm run test:p2 -- s5` · **Branch:** `quality/p2-david`

## Gates
- Both gates are **GitHub Actions runs** of `p2-integration-tests` (job `s5`, branch `quality/p2-david`; Run workflow
  `unit=s5` re-runs it without pushing); the run URL is the gate's evidence.
- **Gate 1 — Mon 11-30 12:00:** one Actions run: emulator up, topic + push subscription created over REST, one published
  message reaches a tiny host HTTP listener via `host.docker.internal`. Red → NO-GO.
- **Gate 2 — Tue 12-01 20:00:** TC-S5-01 green in the `s5` job of an Actions run. Red → stop.

## A. Contract of K22 (report §4)
- Messages: envelope (`contracts/events/envelope.schema.json`) + `reservation-expired.v1.schema.json`; attributes
  `type`, `correlationId` (`contracts/events/README.md`).
- Producer: outbox row in the same transaction as EXPIRED, flushed after commit; housekeeping flushes leftovers.
- Errors: invalid envelope → 400; 2xx acks; otherwise retry, then DLQ.
- Delivery: at-least-once; consumer inbox keyed by `messageId`.
- Time limits: ack deadline 60 s [A] (infra); end-to-end delivery: none in contract (**A7**: ≤10 s in test) → §8.

## B. Cases (report §5)
| ID | Connector | Aspect | Technique | Inputs | Expected (source) |
|---|---|---|---|---|---|
| TC-S5-01 | K22 (+ outbox leg) | Connectivity + interface/data across the broker | Schema validation + state transition | seed; `POST /api/v1/orders` qty 2; SQL `expires_at = now() - 1s`; inventory `POST /expire` | outbox row published; probe pull subscription gets 1 message valid against envelope + v1 schema, same `reservationId`, `quantity` 2; orders: order EXPIRED, exactly 1 inbox row with that `messageId` (waitUntil 10 s, A7) |
| TC-S5-02 | K22 | Fault: duplicated delivery | Fault injection (crash between publish and mark-published) | after S5-01's state: SQL `published_at = NULL` on that outbox row; `POST /internal/v1/housekeeping` | probe receives a 2nd copy with the **same** `messageId`; orders inbox still 1 row; order unchanged (README "at-least-once") |

## Environment
Emulator `gcr.io/google.com/cloudsdktool/google-cloud-cli:590.0.1-emulators` (pinned in the workflow as `PUBSUB_EMULATOR_IMAGE`), `gcloud beta emulators pubsub start
--host-port=0.0.0.0:8085 --project=test`, `withExtraHosts(host.docker.internal → host-gateway)`. Orders listens on
`0.0.0.0:<P>`; create the push subscription **after** orders starts with
`pushEndpoint=http://host.docker.internal:<P>/internal/v1/events/orders-reservation-expired`. Both services:
`GCP_PROJECT_ID=test`, `PUBSUB_EMULATOR_HOST=<host:mappedPort>`. Own workflow job, image pre-pull.

## Also yours (not phases — written in parallel from Saturday)
Shared base (brief 19 to Claude Code), verifying A0–A8, report §1 (team), §2 (system + repo URL + SHA), §3 (C&C
diagram with the S boundaries, selection by risk, residual risk), the strategy in §4, assembling and submitting
`team-E-p2.pdf` on Thursday.
