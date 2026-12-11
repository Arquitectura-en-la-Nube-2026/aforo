# P3 official run — consolidated traceability (namespace `official`)

- Code under test: `quality/p3` @ `0505e0f` (run.json commit on P0 SHA `e96bf51`; test code identical) (product deployed on dev: `35b7cbb`, checked by p3-check with gcloud)
- P1 (fault none, main + slow): https://github.com/Arquitectura-en-la-Nube-2026/aforo/actions/runs/48853710239
- P2 (payment faults, driver): `p2/` (timeout → recover → error + PSP journal → none)
- Rule: P2 verdicts replace P1 INCONCLUSIVE for the F3 fault tests; FR-16 also needs the PSP journal verdict.

**Tests:** 50 (pass 46, fail 2, xfail 2, inconclusive 0, not run 0)

**FR (24):** verified 20 · failed 2 (FR-07, FR-20) · xfail (confirmed defect) 2 (FR-05, FR-13) · unverified 0 (none)

## Matrix (FR → TCs → verdicts)

| FR | F | Requirement | [A] | TCs (verdict) | Verdict |
|---|---|---|---|---|---|
| FR-01 | F1 | Joining an OPEN event returns 201 with position ≥ 1 and estimatedWaitSeconds = ceil(position/batch)·interval |  | TC-F1-01 pass, TC-SC1-01 pass | **PASS** |
| FR-02 | F1 | Joining a SCHEDULED or CLOSED event returns 409 SALE_NOT_OPEN; the UI does not offer joining |  | TC-F1-02 pass, TC-F1-03 pass, TC-F1-21 pass | **PASS** |
| FR-03 | F1 | Re-joining returns the existing entry: same position (WAITING) or same passToken and passExpiresAt (ADMITTED) |  | TC-F1-04 pass | **PASS** |
| FR-04 | F1 | Admission issues a pass with passExpiresAt ≈ now + 600 s; the UI moves to the buy screen with a countdown |  | TC-F1-05 pass, TC-SC1-01 pass | **PASS** |
| FR-05 | F1 | When the pass expires the UI returns to the queue, status answers 404 and re-joining issues a new pass |  | TC-F1-22 xfail | **FAIL** |
| FR-06 | F2 | A valid sector and quantity returns 201 PENDING_PAYMENT, totalCents = price·quantity, and availability drops by quantity |  | TC-F2-01 pass, TC-F2-05 pass, TC-SC1-01 pass, TC-SC2-01 pass, TC-SMOKE-02 pass | **PASS** |
| FR-07 | F2 | A quantity < 1, non-integer or out of range returns 422 VALIDATION_ERROR and changes nothing |  | TC-F2-02 pass, TC-F2-03 pass, TC-F2-04 fail | **FAIL** |
| FR-08 | F2 | Available < quantity returns 409 SOLD_OUT and changes nothing |  | TC-F2-05 pass, TC-F2-06 pass, TC-F2-11 pass, TC-SC2-01 pass | **PASS** |
| FR-09 | F2 | Confirmed + quantity > max per person returns 409 LIMIT_EXCEEDED and changes nothing |  | TC-F2-07 pass, TC-F2-08 pass, TC-F2-09 pass, TC-F2-10 pass, TC-F2-11 pass, TC-SC1-01 pass | **PASS** |
| FR-10 | F2 | Only one ACTIVE reservation per buyer and event: another returns 409 ACTIVE_RESERVATION_EXISTS |  | TC-F2-12 pass | **PASS** |
| FR-11 | F2 | Same Idempotency-Key and body returns the same order with Idempotent-Replayed; a different body returns 409 IDEMPOTENCY_CONFLICT |  | TC-F2-13 pass, TC-F2-14 pass | **PASS** |
| FR-12 | F2 | The UI never offers a quantity the server would reject under FR-08/FR-09 | full | TC-F2-20 pass | **PASS** |
| FR-13 | F2 | Every published event can be reserved |  | TC-F2-15 xfail | **FAIL** |
| FR-14 | F3 | Paying a PENDING_PAYMENT order leads to a checkout whose amount equals totalCents |  | TC-F3-01 pass, TC-SC1-01 pass | **PASS** |
| FR-15 | F3 | With the PSP failing, paying returns 503 PAYMENT_UNAVAILABLE and a generic error with correlationId, and the order stays PENDING_PAYMENT; on |  | TC-F3-04 pass, TC-F3-05 pass, TC-F3-06 pass, TC-F3-20 pass | **PASS** |
| FR-16 | F3 | After N failures (N = 5; counted as calls) the circuit opens: later attempts return 503 without calling the PSP | partial | TC-F3-07 pass | **PASS** (journal PASS N=5, k=3) |
| FR-17 | F3 | Paying an order that is not PENDING_PAYMENT returns 409 RESERVATION_EXPIRED; the UI does not offer paying |  | TC-F3-02 pass, TC-F3-03 pass | **PASS** |
| FR-18 | F4 | Pay leads to PAID in the order detail and in My orders |  | TC-F4-01 pass, TC-F4-20 pass, TC-SC1-01 pass, TC-SC2-01 pass | **PASS** |
| FR-19 | F4 | Decline leaves the order PENDING_PAYMENT; a new attempt creates a new payment and reaches PAID |  | TC-F4-02 pass, TC-F4-04 pass, TC-F4-20 pass | **PASS** |
| FR-20 | F4 | Webhook: (a) invalid signature → 401 INVALID_SIGNATURE; (b) duplicate → no change; (c) APPROVED over a DECLINED payment → no change | partial | TC-F4-05 pass, TC-F4-06 pass, TC-F4-07 fail, TC-F4-09 pass | **FAIL** |
| FR-21 | F4 | APPROVED after the reservation expired leads to REFUND_PENDING |  | TC-F4-03 pass, TC-F4-04 pass, TC-F4-21 pass | **PASS** |
| FR-22 | F4 | Reading another buyer's order returns 404 |  | TC-F4-08 pass | **PASS** |
| FR-23 | F5 | Without payment before the TTL the order becomes EXPIRED and availability is restored (tolerance 60 s) | partial | TC-F5-01 pass, TC-F5-02 pass, TC-F5-20 pass, TC-SC2-01 pass | **PASS** |
| FR-24 | F5 | After EXPIRED the same buyer can reserve again |  | TC-F5-03 pass, TC-SC2-01 pass | **PASS** |

## Compact table (for the report)

| FR | TCs | veredicto |
|---|---|---|
| FR-01 | TC-F1-01, TC-SC1-01 | PASS |
| FR-02 | TC-F1-02, TC-F1-03, TC-F1-21 | PASS |
| FR-03 | TC-F1-04 | PASS |
| FR-04 | TC-F1-05, TC-SC1-01 | PASS |
| FR-05 | TC-F1-22 | FAIL (xfail) |
| FR-06 | TC-F2-01, TC-F2-05, TC-SC1-01, TC-SC2-01, TC-SMOKE-02 | PASS |
| FR-07 | TC-F2-02, TC-F2-03, TC-F2-04 | FAIL |
| FR-08 | TC-F2-05, TC-F2-06, TC-F2-11, TC-SC2-01 | PASS |
| FR-09 | TC-F2-07, TC-F2-08, TC-F2-09, TC-F2-10, TC-F2-11, TC-SC1-01 | PASS |
| FR-10 | TC-F2-12 | PASS |
| FR-11 | TC-F2-13, TC-F2-14 | PASS |
| FR-12 | TC-F2-20 | PASS |
| FR-13 | TC-F2-15 | FAIL (xfail) |
| FR-14 | TC-F3-01, TC-SC1-01 | PASS |
| FR-15 | TC-F3-04, TC-F3-05, TC-F3-06, TC-F3-20 | PASS |
| FR-16 | TC-F3-07 | PASS (N=5) |
| FR-17 | TC-F3-02, TC-F3-03 | PASS |
| FR-18 | TC-F4-01, TC-F4-20, TC-SC1-01, TC-SC2-01 | PASS |
| FR-19 | TC-F4-02, TC-F4-04, TC-F4-20 | PASS |
| FR-20 | TC-F4-05, TC-F4-06, TC-F4-07, TC-F4-09 | FAIL |
| FR-21 | TC-F4-03, TC-F4-04, TC-F4-21 | PASS |
| FR-22 | TC-F4-08 | PASS |
| FR-23 | TC-F5-01, TC-F5-02, TC-F5-20, TC-SC2-01 | PASS |
| FR-24 | TC-F5-03, TC-SC2-01 | PASS |

## Per-TC results

| ID | veredicto | evidencia | note |
|---|---|---|---|
| TC-F1-01 | pass | P1 run 48853710239 (p1/p3-report) |  |
| TC-F1-02 | pass | P1 run 48853710239 (p1/p3-report) |  |
| TC-F1-03 | pass | P1 run 48853710239 (p1/p3-report) |  |
| TC-F1-04 | pass | P1 run 48853710239 (p1/p3-report) |  |
| TC-F1-05 | pass | P1 run 48853710239 (p1/p3-report) |  |
| TC-F1-21 | pass | P1 run 48853710239 (p1/p3-report) |  |
| TC-F1-22 | xfail | P1 run 48853710239 (p1/p3-report) | confirmed defect: FR-05: at zero the buy screen shows a notice with a link, without navigating to the queue |
| TC-F2-01 | pass | P1 run 48853710239 (p1/p3-report) |  |
| TC-F2-02 | pass | P1 run 48853710239 (p1/p3-report) |  |
| TC-F2-03 | pass | P1 run 48853710239 (p1/p3-report) |  |
| TC-F2-04 | fail | P1 run 48853710239 (p1/p3-report) | Error: HTTP status (expected 422 VALIDATION_ERROR) expect(received).toBe(expected) // Object.is equality |
| TC-F2-05 | pass | P1 run 48853710239 (p1/p3-report) |  |
| TC-F2-06 | pass | P1 run 48853710239 (p1/p3-report) |  |
| TC-F2-07 | pass | P1 run 48853710239 (p1/p3-report) |  |
| TC-F2-08 | pass | P1 run 48853710239 (p1/p3-report) |  |
| TC-F2-09 | pass | P1 run 48853710239 (p1/p3-report) |  |
| TC-F2-10 | pass | P1 run 48853710239 (p1/p3-report) |  |
| TC-F2-11 | pass | P1 run 48853710239 (p1/p3-report) |  |
| TC-F2-12 | pass | P1 run 48853710239 (p1/p3-report) |  |
| TC-F2-13 | pass | P1 run 48853710239 (p1/p3-report) |  |
| TC-F2-14 | pass | P1 run 48853710239 (p1/p3-report) |  |
| TC-F2-15 | xfail | P1 run 48853710239 (p1/p3-report) | confirmed defect |
| TC-F2-20 | pass | P1 run 48853710239 (p1/p3-report) |  |
| TC-F3-01 | pass | P1 run 48853710239 (p1/p3-report) |  |
| TC-F3-02 | pass | P1 run 48853710239 (p1/p3-report) |  |
| TC-F3-03 | pass | P1 run 48853710239 (p1/p3-report) |  |
| TC-F3-04 | pass | P2 step error (p2/error/f3-error/) |  |
| TC-F3-05 | pass | P2 step timeout (p2/timeout/f3-timeout/) |  |
| TC-F3-06 | pass | P2 step recover (p2/recover/f3-recover/) |  |
| TC-F3-07 | pass | P2 step error (p2/error/tc-f3-07/) |  |
| TC-F3-20 | pass | P2 step error (p2/error/f3-error/) |  |
| TC-F4-01 | pass | P1 run 48853710239 (p1/p3-report) |  |
| TC-F4-02 | pass | P1 run 48853710239 (p1/p3-report) |  |
| TC-F4-03 | pass | P1 run 48853710239 (p1/p3-report) |  |
| TC-F4-04 | pass | P1 run 48853710239 (p1/p3-report) |  |
| TC-F4-05 | pass | P1 run 48853710239 (p1/p3-report) |  |
| TC-F4-06 | pass | P1 run 48853710239 (p1/p3-report) |  |
| TC-F4-07 | fail | P1 run 48853710239 (p1/p3-report) | Error: the order stays PENDING_PAYMENT after APPROVED over a DECLINED payment expect(received).toEqual(expected[ |
| TC-F4-08 | pass | P1 run 48853710239 (p1/p3-report) |  |
| TC-F4-09 | pass | P1 run 48853710239 (p1/p3-report) |  |
| TC-F4-20 | pass | P1 run 48853710239 (p1/p3-report) |  |
| TC-F4-21 | pass | P1 run 48853710239 (p1/p3-report) |  |
| TC-F5-01 | pass | P1 run 48853710239 (p1/p3-report) |  |
| TC-F5-02 | pass | P1 run 48853710239 (p1/p3-report) |  |
| TC-F5-03 | pass | P1 run 48853710239 (p1/p3-report) |  |
| TC-F5-20 | pass | P1 run 48853710239 (p1/p3-report) |  |
| TC-SC1-01 | pass | P1 run 48853710239 (p1/p3-report) |  |
| TC-SC2-01 | pass | P1 run 48853710239 (p1/p3-report) |  |
| TC-SMOKE-01 | pass | P1 run 48853710239 (p1/p3-report) |  |
| TC-SMOKE-02 | pass | P1 run 48853710239 (p1/p3-report) |  |

## Not verified / failed FRs

- **FR-07** FAIL: TC-F2-04 fail — Error: HTTP status (expected 422 VALIDATION_ERROR) expect(received).toBe(expected) // Object.is equality
- **FR-20** FAIL: TC-F4-07 fail — Error: the order stays PENDING_PAYMENT after APPROVED over a DECLINED payment expect(received).toEqual(expected[
- **FR-05** FAIL (xfail): TC-F1-22 xfail — confirmed defect: FR-05: at zero the buy screen shows a notice with a link, without navigating to the queue
- **FR-13** FAIL (xfail): TC-F2-15 xfail — confirmed defect

## Classification of FAIL/XFAIL
- TC-F2-04 (FR-07) FAIL — known system defect: `quantity = 2^31` answers 500 instead of 422 VALIDATION_ERROR.
- TC-F2-15 (FR-13) XFAIL — known, confirmed defect.
- TC-F1-22 (FR-05) XFAIL — known, confirmed defect: at zero the buy screen shows a notice with a link instead of returning to the queue.
- TC-F4-07 (FR-20c [A]) FAIL — **new, system defect** (first execution with the webhook secret set): an APPROVED webhook over a DECLINED payment answered 200 and the order moved to PAID (order `ec8954a0-3c55-461c-a0e8-6e0331d51a7b`). `docs/architecture/state-machines.md` makes DECLINED terminal for a payment. Test not changed during the official run.
