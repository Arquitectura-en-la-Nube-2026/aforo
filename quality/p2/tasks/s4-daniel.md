# S4b — the two business flows · Daniel

Rationale for the decisions behind this unit: `../DECISIONS.md` (#6, #18, #19).

**Boundary (shared with Sergio's S4a, separate files).** Real: gateway, orders, inventory (child processes) and their
Postgres DBs — the flows cross **≥3 components** as the statement requires. Outside: browser, PSP (WireMock, **A0**),
Cloud Tasks (the test calls `/expire` and sends the signed webhook).
**Tests go in:** `quality/p2/s4/s4b.test.cjs` (build your own environment with the harness; do not wait for Sergio).
**Run:** `npm run test:p2 -- s4` · **Branch:** `quality/p2-daniel`

## A. Contract clauses your flows rely on (report §4 — one short paragraph; the K10/route contracts are Sergio's)
- Order and reservation state machines (`docs/architecture/state-machines.md`).
- A5 (webhook 200, effect once) and **A6** (APPROVED after EXPIRED → order REFUND_PENDING, payment REFUNDED, refund).

## B. Cases (report §5)
Oracles at every hop, not only the final response: inventory reservation row, orders order/payment/outbox rows,
WireMock journal. `OrderPaid` is checked as the **outbox row** (publishing is disabled in the test).

| ID | Connector | Aspect | Technique | Inputs | Expected (source) |
|---|---|---|---|---|---|
| TC-S4-03 | all S4 connectors | **Business flow — main** | Scenario-based | login (dev) → `POST /api/v1/orders` → payment intent → signed APPROVED webhook through the gateway | reservation CONFIRMED; order PAID; 1 `OrderPaid` outbox row; same `X-Correlation-Id` seen at each hop (state-machines.md, A5) |
| TC-S4-04 | all S4 connectors | **Business flow — error** | Error flow | order → payment intent **first** → expire the reservation (SQL: `expires_at = now() - 1s`, then inventory `POST /internal/v1/reservations/{id}/expire`) → signed APPROVED webhook | reservation EXPIRED; order REFUND_PENDING; payment REFUNDED; 1 refund request in the journal; no `OrderPaid` row (A6) |

Order matters in TC-S4-04: create the payment intent before expiring, or orders answers 409.

## C, D, E (Thursday)
- C: command, isolation, evidence = the Actions run URL + the verdict table from its summary.
- D: flows covered (main, late-approval error); uncovered flows (declined payment, duplicate webhook, expiry by
  timer) and why.
- E: findings from the flows.
- **Also yours:** the coverage **matrix** of report §7 — each owner writes their own rows; you only join them on
  Thursday afternoon into one table (connectors × operations × flows) and add the closing table row per unit (connector, other party,
  oracle, what breaking it showed, what it cannot show), which records each sub-structure's limits for §7.
