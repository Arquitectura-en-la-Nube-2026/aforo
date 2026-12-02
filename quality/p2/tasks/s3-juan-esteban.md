# S3 — orders ↔ inventory (K13) + contract test · Juan Esteban

Rationale for the decisions behind this unit: `../DECISIONS.md` (#5, #20–#23).

**Boundary.** Real: orders and inventory (child processes) and both Postgres DBs. Outside: the gateway (the test
calls `POST /api/v1/orders` with `X-User-Id`) and catalog (its projection is seeded with `seed()`).
This unit holds the **contract test verified on both sides** (consumer-driven, because K13's provider has one
known consumer and the team owns both sides (U3 Techniques §3.3; DECISIONS #20)).
**Tests go in:** `quality/p2/s3/` · **Contract:** `quality/p2/s3/orders-inventory.contract.json` (not in `contracts/`,
which needs the owner's approval) · **Run:** `npm run test:p2 -- s3` · **Branch:** `quality/p2-juan-esteban`

## A. Contract of K13 (report §4, S3 subsection)
- Operation: `POST /internal/v1/reservations {eventId, sectorId, quantity, buyerId}` + `Idempotency-Key` → 201
  `{reservationId, status, expiresAt, unitPriceCents, totalCents, currency}` (`contracts/openapi/inventory.yaml`).
- Errors: 409 `SOLD_OUT` / `LIMIT_EXCEEDED` / `ACTIVE_RESERVATION_EXISTS`, 404, 422 as problem+json; orders propagates
  the same status and code (`contracts/openapi/orders.yaml:18-20`).
- Formats: ids UUID v4 (**A1**), money integer cents, dates ISO-8601 UTC (`conventions.md`).
- Time limits: 0.5 s connect / 2 s response (`conventions.md:89`).

## B. Cases (report §5)
Contract JSON: interactions I1–I4 (I1 201, I2 `SOLD_OUT`, I3 `ACTIVE_RESERVATION_EXISTS`, I4 404), each with its
provider state, request, response; matched **by type + rules** (provider may send more fields, never fewer).

| ID | Connector | Aspect | Technique | Inputs | Expected (source) |
|---|---|---|---|---|---|
| TC-S3-01 | K13 (+K1, K2) | Connectivity | Smoke | 1 order | reservation row in inventory DB and order row in orders DB with the same `reservationId` |
| TC-S3-02 | K13 | **Contract — provider** | Replay of I1–I4 after building each provider state | I1–I4 | real inventory answers each interaction as the JSON says (verdict per interaction) |
| TC-S3-03 | K13 | **Contract — consumer** | orders' `InventoryClient` against a stub served **from the same JSON** | I1–I4 | each response mapped as the JSON implies (domain value or propagated error) |
| TC-S3-04 | K13 | Interface + data | Round trip + error propagation, real pair | 1 valid order; 1 order on a sold-out sector | `total_cents` and `expires_at` equal in both DBs; `SOLD_OUT` arrives with the same status and code and no order row (orders.yaml:18-20) |

Keep the contract **minimal**: only the fields orders actually uses. Validate that each interaction is also valid
against `inventory.yaml` (one ajv check), so the JSON cannot drift from the published interface.

## Introduced defect DEF-1 (report §7)
"Rename a field": `def-1.patch` makes inventory answer `total` instead of `totalCents`. Run it in Actions (Run workflow,
`unit=s3`, `def=1`). Expected: TC-S3-02 and
TC-S3-04 go red; **TC-S3-03 stays green** (the consumer reads the contract, not the provider) — explain it: the
contract test complements, and does not replace, the verification of the real pair (TC-S3-04; U3 Techniques §3.3;
DECISIONS #23).

## C, D, E (Thursday)
- C: command, isolation (`truncateAll` both DBs, fresh ids), evidence = the Actions run URL + the verdict table from its summary.
- D: K13 covered; operations/response codes exercised (201, 409 ×2, 404); uncovered: 422, `LIMIT_EXCEEDED`, confirm.
- E: findings; contract problems if any interaction disagrees with `inventory.yaml`.
