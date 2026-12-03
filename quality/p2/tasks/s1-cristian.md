# S1 — inventory ↔ Postgres (K1) · Cristian

Rationale for the decisions behind this unit: `../DECISIONS.md` (#3, #29, #30).

**Boundary.** Real: the inventory service (child process) and its Postgres 17. Outside: orders (the test calls
inventory's internal API as orders would). Statement: this is the **data-store** sub-structure.
**Tests go in:** `quality/p2/s1/s1.test.cjs` · **Run:** `npm run test:p2 -- s1` · **Branch:** `quality/p2-cristian`

## A. Contract of K1 (write in report §4, S1 subsection)
State each clause with its source; code-only → [A].
- Operations: `POST /internal/v1/reservations` stores a reservation row and decrements seats in one transaction
  (`contracts/openapi/inventory.yaml`, `services/inventory/migrations/001_init.sql`).
- Data formats: `quantity` integer ≥ 1 (`inventory.yaml`), money integer cents + `COP`, `expiresAt` ISO-8601 UTC
  (`contracts/conventions.md`); DB types `integer` / `bigint` / `timestamptz` (`001_init.sql`).
- Errors: `409 SOLD_OUT` when not enough seats, whatever the quantity: the schema sets no maximum
  (`inventory.yaml:196`), so a value the DB cannot hold is also `409 SOLD_OUT` (`inventory.yaml:36`), never 500.
- Time limits: pool connection timeout 5000 ms [A] (`services/inventory/src/db/db.service.ts:24-25`).

## B. Cases (report §5)
Oracle: the harness `query('inventory', …)` connection — the other side of K1, independent of the service.

| ID | Connector | Aspect | Technique | Inputs | Expected (source) |
|---|---|---|---|---|---|
| TC-S1-01 | K1 | Connectivity + data | Smoke + round trip | `seed()`; 1 reservation q=3 | `/health/ready` ok; the row exists and its `expires_at`, `unit_price_cents`, `total_cents` equal the response's `expiresAt`, `unitPriceCents`, `totalCents` (inventory.yaml) |
| TC-S1-02 | K1 | Data | BVA across the connector | `seed({ capacity: 40000, maxTicketsPerPerson: 40000 })`: q=40000; then q=40001 on a fresh sector; then q=2147483648 | 201 and available 0; 409 `SOLD_OUT` and no row; 409 `SOLD_OUT` and no row again (the contract sets no maximum). Today the last one answers 500 → wrap that input in `xfail('TC-S1-02', 'D-17 int4 overflow → 500', …)` |

Important: `maxTicketsPerPerson` must be ≥ the quantity, or you get `409 LIMIT_EXCEEDED` instead of 201.

## Introduced defect DEF-3 (report §7)
"Narrow a limit on one side only": `quality/p2/defects/def-3.patch` changes `reservation.quantity` to `smallint` in
`services/inventory/migrations/001_init.sql`; the DEF run (Actions → Run workflow, `unit=s1`, `def=3`) applies it only for that run and reverts it (each suite migrates a
fresh database, so the narrowed column exists only in the DEF run). Expected: TC-S1-02 (q=40000) detects it. Report which tests went red.

## C, D, E (Thursday)
- C: command, isolation (`truncateAll` + fresh ids), evidence = the Actions run URL + the verdict table from its summary.
- D: connectors K1 covered; operations exercised (`POST /internal/v1/reservations`, `/health/ready`); uncovered:
  expiry, confirm, concurrency (say why: out of the minimum).
- E: TC-S1-02 overflow → 500 (expected 409 `SOLD_OUT`): parties inventory + PG, connector K1. Contract problem: no maximum
  quantity in `inventory.yaml`.
