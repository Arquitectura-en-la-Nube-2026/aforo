# inventory — Inventory & reservations

> Owner: Luis Esteban · Contract: [contracts/openapi/inventory.yaml](../../contracts/openapi/inventory.yaml)
> Status: deployed on `dev` (18 tests incl. Postgres and the E-02 concurrency test); E-02 and reservation
> expiry demonstrated Oct 9 ([docs/evidence/](../../docs/evidence/README.md))

Owner of availability. The only service where a race condition turns into lost money, so there
are **no shortcuts** here. PostgreSQL, database `inventory`. Except for availability, the whole
API is internal: only Orders and Cloud Tasks call it.

## Endpoints

| Operation | Endpoint | Result |
| --------- | -------- | ------ |
| Availability | `GET /api/v1/events/{eventId}/availability` | Public |
| Reserve | `POST /internal/v1/reservations` | 201 `ACTIVE` or 409 |
| Confirm | `POST /internal/v1/reservations/{id}/confirm` | `CONFIRMED` or `EXPIRED` |
| Release | `POST /internal/v1/reservations/{id}/release` | `RELEASED` |
| Expire | `POST /internal/v1/reservations/{id}/expire` | Cloud Tasks target |

## Reservation transaction

Receives `{ eventId, sectorId, quantity, buyerId }` with `Idempotency-Key`. Does not verify any
pass (D-07). In **one local transaction**, in this order:

1. `UPDATE sector_availability SET available = available - :q WHERE sector_id = :s AND available >= :q`
   — 0 rows affected → `409 SOLD_OUT`.
2. Insert the reservation with `expires_at = now() + reservationTtlSeconds`; the partial unique
   index on `(event_id, buyer_id) WHERE status = 'ACTIVE'`
   → `409 ACTIVE_RESERVATION_EXISTS`.
3. Buyer's confirmed total + requested quantity > `maxTicketsPerPerson` → `409 LIMIT_EXCEEDED` (RF-12).
4. Write the outbox record if applicable.

After commit, `flush()` the outbox and enqueue the Cloud Tasks expiry task with delay =
`reservationTtlSeconds` and task name = `reservationId` (that is what prevents duplicates).
If the enqueue is lost, the housekeeping sweep expires the reservation within a minute (ADR-0003).

## Confirm vs. expire

Both are conditional on the same row:

- confirm: `UPDATE reservation SET status = 'CONFIRMED' WHERE id = :id AND status = 'ACTIVE'`
- expire: `UPDATE reservation SET status = 'EXPIRED' WHERE id = :id AND status = 'ACTIVE' AND expires_at <= now()`
  (Entrega 2 §5.4: only once the expiry instant is reached, ADR-0003)

Whoever affects one row wins; the other reads the current status and returns it with `200`
(an early expire call is harmless). `confirm` also increments `buyer_event_total`. `expire`
returns seats to the sector and writes `ReservationExpired` to the outbox. Both are idempotent.

## Housekeeping

`POST /internal/v1/housekeeping` (every minute, ADR-0002): expire every reservation with
`status = 'ACTIVE' AND expires_at <= now()` through the same code path as `/expire`, then flush
the outbox.

## Projection

Sectors, prices and rules are built by consuming `EventPublished` and `SalesRulesConfigured`.
An event not yet projected returns `404`; Catalog is never queried.

## Must-deliver test

**200 concurrent reservations on a sector with 10 seats leave exactly 10 reservations and 190
`SOLD_OUT`.** It's the only piece of E-02 that fits in the slice. Lives in `test/concurrency/`.
In dev it runs against 3 instances × 80 concurrency sharing 6 DB connections (ADR-0005): the
pool queues requests instead of opening connections, which is the aggregate concurrency limit
tactic of E-02. Record the p95 and the counts as evidence.

## Local Cloud Tasks replacement (by Thu Oct 1)

No official emulator. Ship a ~20-line dispatcher that does `setTimeout` and calls the same
`/expire` endpoint, behind the same `ExpiryScheduler` interface, selected by `EXPIRY_SCHEDULER=local`.

## Events

Produces `ReservationExpired` (`aforo.inventory.reservation-expired`). Consumes `EventPublished`
(`inventory-event-published`) and `SalesRulesConfigured` (`inventory-sales-rules`).

## Data

Tables: `sector_availability` (with `version`), `reservation` (with `expires_at`),
`buyer_event_total`, `event_projection`, `idempotency_key`, `inbox`, `outbox`.

Every business table carries `event_id`, and keys and indexes start with it (e.g.
`sector_availability (event_id, sector_id)`): no sharding in the slice, but `event_id` is the
partition key if it is ever needed (ADR-0006). `inbox` and `idempotency_key` are keyed by message
and request key. `idempotency_key.response_body` is `json` (not `jsonb`) so a replay is byte for
byte the first response. A trigger refuses any status change out of a terminal state.

Migrations: `npm run migrate` (needs only `DATABASE_URL`).

## Running the tests

`npm test` runs the unit tests. The Postgres tests, including the concurrency test, are opt-in
and wipe their database, whose name must end in `_test`:

```bash
TEST_DATABASE_URL=postgres://inventory:test@127.0.0.1:5432/inventory_test npm test
```

The concurrency test prints one `concurrency_evidence` line (counts, p50/p95) for the artifact. To
run it against `dev`, see the header of `test/concurrency/concurrency.test.cjs`.

## Tactic T1': deadline rollback (flag, default off)

DEF-06: Orders gives up after 2.0 s but Inventory can still commit, leaving a seat held until the TTL.
Internal header (not in the OpenAPI contract): `X-Request-Deadline: <absolute UTC epoch milliseconds>`, sent by
Orders on `POST /internal/v1/reservations` when `DEADLINE_INTO_INVENTORY=on`. With `DEADLINE_ROLLBACK=on` and a
valid header (digits only, otherwise ignored):

1. Deadline already passed on arrival: rejected before the transaction opens.
2. As the last step inside the reserve transaction (after the per-person limit check), if
   `deadline - now < DEADLINE_ROLLBACK_MARGIN_MS`, it throws and the transaction rolls back: no reservation,
   seats not decremented.

Both answer `INTERNAL` (500): no timeout/unavailable code exists in this contract and none was invented.
A retry with the same `Idempotency-Key` runs again (errors are not stored). Each trigger logs
`deadline_rollback` with `phase`, `remainingMs`, `marginMs`. No release call is involved. Residual window: the
COMMIT itself and the network return can still exceed the caller's timeout.

## Configuration

See [.env.example](.env.example).

| Variable | Default | Meaning |
| -------- | ------- | ------- |
| `T_C1` | `off` | Tactic T(C1). `on`: the Cloud Tasks `createTask` call uses a dedicated keep-alive `https.Agent` and the access token is fetched once at boot. `off`: the shared `HttpClient`, unchanged. |
| `T_C1_TASKS_MAX_SOCKETS` | `16` | Socket cap of that agent (only with `T_C1=on`). |

| `DEADLINE_ROLLBACK` | `off` | Tactic T1' (DEF-06). `on`: see below. `off`: unchanged, the header is ignored. |
| `DEADLINE_ROLLBACK_MARGIN_MS` | `200` | Minimum remaining budget right before COMMIT (only with `DEADLINE_ROLLBACK=on`). |

The mode is logged once at boot (`tactic.t_c1`). Terraform sets `T_C1=on` together with a larger
`DB_POOL_MAX` and a single instance (`t_c1` switch in `infra/envs/dev`).
