# S4a — gateway connectors: public route and payment webhook (K10) · Sergio

Rationale for the decisions behind this unit: `../DECISIONS.md` (#6, #18, #19).

**Boundary (shared with Daniel's S4b, separate files).** Real: gateway, orders, inventory (child processes) and their
Postgres DBs. Outside: the browser and the PSP / Cloud Tasks — the **test** logs in (`AUTH_MODE=dev`), calls the
gateway, and sends the signed webhook; the PSP is WireMock (**A0**).
**Tests go in:** `quality/p2/s4/s4a.test.cjs` (Daniel uses `s4b.test.cjs`; each file builds its own environment
with the harness — ~20 duplicated lines are accepted so nobody waits for anybody).
**Run:** `npm run test:p2 -- s4` · **Branch:** `quality/p2-sergio`

## A. Contracts (report §4, S4 subsection — yours: gateway→orders route and K10)
- gateway→orders: public `/api/v1/orders*` proxied to orders (`services/gateway/src/orders/orders-proxy.controller.ts`);
  time limit 15 s [A] (same file, line 18).
- K10 webhook: `POST /api/v1/payments/webhook` (same path on gateway and orders, `contracts/openapi/orders.yaml:104`) with
  `X-Signature: sha256=<hex HMAC-SHA256(raw body, WEBHOOK_SECRET)>`; the gateway forwards the **bytes unchanged**
  (`orders-proxy.controller.ts:74-85`); orders answers 200 when processed or already processed (**A5**), 401 on a bad
  signature (`common.yaml` webhookSignature). Time limit: **none in the contract** → report in §8.

## B. Cases (report §5)
Oracle: each hop's state (orders inbox/payment rows, inventory reservation row, WireMock journal).

| ID | Connector | Aspect | Technique | Inputs | Expected (source) |
|---|---|---|---|---|---|
| TC-S4-01 | gateway→orders, K10, K13, K14 | Connectivity | Smoke per connector (tag each one) | login → order → payment intent → signed APPROVED webhook | each connector records exactly 1 exchange: order row, reservation row, 1 journal request, 1 inbox row |
| TC-S4-02 | K10 | Interface + data | Byte preservation across the gateway | webhook body signed **pretty-printed** (non-canonical JSON); second webhook signed with a wrong secret | first → 200 and processed (1 inbox row); second → 401 and no inbox row (orders.yaml, common.yaml) |

Why pretty-printed: the real mock sends compact JSON; if the gateway re-serialized the body, compact JSON would hide it.

## C, D, E (Thursday)
- C: command, isolation (`truncateAll` all DBs, `wiremock.reset()`, fresh ids), evidence = the Actions run URL + the verdict table from its summary.
- D: connectors exercised in S4 (give Daniel nothing: write your own coverage rows).
- E: findings; contract problem: K10 has no time limit.
- **Also yours:** the connector table in report §3 (David Julián reviews). The table in the Google Doc already has
  K1…K24 preloaded; fill its columns "Componentes que une | Tipo | Interfaz" from `../CONNECTORS.md`
  (columns From → To, Kind, Interface / contract).
