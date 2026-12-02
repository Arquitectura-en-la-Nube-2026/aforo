# S2 — orders ↔ payment provider (K14) + orders DB (K2) · Juan José

Rationale for the decisions behind this unit: `../DECISIONS.md` (#4, #7, #9, #24).

**Boundary.** Real: the orders service (child process), its HTTP client + retry/circuit breaker, its Postgres.
Outside: the payment provider (PSP), virtualized with **WireMock** (assumption **A0**); the gateway (the test calls
orders as the gateway would, with `X-User-Id`); the order row is seeded by SQL (inventory is outside).
No harness helper seeds it: insert into the orders `"order"` table yourself with `status = 'PENDING_PAYMENT'`,
`reservation_expires_at` in the future (else 409 `RESERVATION_EXPIRED`), `total_cents = unit_price_cents * quantity`
(CHECK) and a unique `reservation_id`; send `X-User-Id` = its `buyer_id` and a v4 `Idempotency-Key`.
This unit holds the **3 required faults**.
**Tests go in:** `quality/p2/s2/s2.test.cjs` · **Run:** `npm run test:p2 -- s2` · **Branch:** `quality/p2-juan-jose`

## A. Contracts of K14 and K2 (report §4, S2 subsection)
- K14 operation: `POST /payments` of `contracts/openapi/mock-payment-gateway.yaml` — body `{orderId, amountCents,
  currency, returnUrl}`, headers `Idempotency-Key`, `X-Correlation-Id`.
- Formats: `amountCents` integer (`Cents` schema), `currency` `COP` (`conventions.md`).
- Errors: on exhaustion orders answers `503 PAYMENT_UNAVAILABLE` problem+json (`contracts/openapi/orders.yaml`).
- Time limits and retries: **A3** (0.5 s connect / 2 s response; ≤3 attempts on 5xx/timeout/transport, same key).
- K2: orders' own DB; time limit 2000 ms [A] (`services/orders/src/db/db.service.ts:19`).

## B. Cases (report §5)
Oracle: the WireMock **journal** (other side of K14) + the orders DB.
Env: `CB_FAILURE_THRESHOLD=100` so the breaker never changes results across tests. Stubs use
`matchesJsonSchema` from the yaml and reply with `Content-Type: application/json`.

| ID | Connector | Aspect | Technique | Inputs | Expected (source) |
|---|---|---|---|---|---|
| TC-S2-01 | K2, K14 | Connectivity | Smoke | seeded order; `POST /api/v1/orders/{id}/payment-intents` | DB ready check ok; 1 matched request in the journal |
| TC-S2-02 | K14 | Interface + data | Oracle on the other side | order 3 × 5000 | journal: `amountCents` 15000, `currency` COP, `Idempotency-Key` and `X-Correlation-Id` present (mock-payment-gateway.yaml) |
| TC-S2-03 | K14 | **Fault: party fails** | Fault injection (WireMock scenario) | 503, 503, then 201 | client 201; journal 3 requests with the **same** key; 1 payment row (A3) |
| TC-S2-04 | K14 | **Fault: party does not answer** | Fault injection (`fixedDelayMilliseconds: 5000`) | delay 5 s vs 2 s timeout | 503 `PAYMENT_UNAVAILABLE`; journal 3 attempts; no APPROVED payment (orders.yaml, A3). Assert counts and states, not latency |
| TC-S2-05 | K14 | **Fault: dropped connection** | Fault injection (`fault: CONNECTION_RESET_BY_PEER`) | reset, then 201 | retried with the same key → 201; journal 2 requests (A3) |

## Introduced defect DEF-2 (report §7)
"Change a format": `def-2.patch` makes orders send `amountCents` as a string (`"15000"`). Run it in Actions (Run workflow, `unit=s2`, `def=2`). Expected: TC-S2-02 goes red
(WireMock does not match the schema and answers 404). Note which other cases also went red.

## C, D, E (Thursday)
- C: command, isolation (`truncateAll`, `wiremock.reset()` per test, fresh orders process if needed), evidence = the Actions run URL + the verdict table from its summary.
- D: K2, K14 covered; operation `POST /payments`; uncovered: refunds, 4xx mapping (why: out of the minimum).
- E: anything observed; contract problems: "same key on retry" is not written in a contract (A3).
