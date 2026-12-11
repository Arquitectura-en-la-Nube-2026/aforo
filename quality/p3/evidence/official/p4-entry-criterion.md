# P4 — entry criterion (Lab 3 E1.1): environment off ⇒ INCONCLUSIVE

After `make down`, the environment was observed off at 15:44 Bogotá (2026-12-11). Then the system
tests were run locally against it. Every test must be INCONCLUSIVE (skipped), never PASS or FAIL.

## 1. Environment off

```
$ node quality/p3/tools/p3-check.mjs --ns official --no-gcloud
step       item                       verdict  detail
1 version  all units                  SKIPPED  no gcloud (--no-gcloud)
2 data     API GET /api/v1/events     FAIL     -> 500 (system not available: environment off or not deployed)
2 data     MAIN event                 FAIL     GET /events/<MAIN> -> 500
2 data     TTL30 event                FAIL     GET /events/<TTL30> -> 500
2 data     SCHED event                FAIL     GET /events/<SCHED> -> 500
2 data     CLOSED event               FAIL     GET /events/<CLOSED> -> 500
3 queue    MAIN status                FAIL     GET /queue/<MAIN>/status -> 500
4 warm-up  mock checkout (random id)  OK       GET /mock-gateway/checkout/<v4> -> 404 NOT_FOUND from the mock (expected)
4 warm-up  GET /api/v1/orders         WARN     -> 500
p3-check: FAILED (6)
```

## 2. `@smoke` — 2/2 INCONCLUSIVE

```
$ P3_NS=official npx playwright test -c quality/p3/system-tests/playwright.config.ts --grep @smoke
Running 2 tests using 1 worker
  2 skipped
  TC-SMOKE-01  inconclusive [main] @smoke @api
  TC-SMOKE-02  inconclusive [main] @smoke @api @FR-06
```

## 3. `@F2` — 16/16 INCONCLUSIVE

```
$ P3_NS=official npx playwright test -c quality/p3/system-tests/playwright.config.ts --grep @F2
Running 16 tests using 1 worker
  16 skipped
  TC-F2-01     inconclusive [main] @F2 @FR-06 @api
  TC-F2-02     inconclusive [main] @F2 @FR-07 @api
  TC-F2-03     inconclusive [main] @F2 @FR-07 @api
  TC-F2-04     inconclusive [main] @F2 @FR-07 @api
  TC-F2-05     inconclusive [main] @F2 @FR-06 @FR-08 @api
  TC-F2-06     inconclusive [main] @F2 @FR-08 @api
  TC-F2-07     inconclusive [main] @F2 @FR-09 @api
  TC-F2-08     inconclusive [main] @F2 @FR-09 @api
  TC-F2-09     inconclusive [main] @F2 @FR-09 @psp @api
  TC-F2-10     inconclusive [main] @F2 @FR-09 @psp @api
  TC-F2-11     inconclusive [main] @F2 @FR-08 @FR-09 @api
  TC-F2-12     inconclusive [main] @F2 @FR-10 @api
  TC-F2-13     inconclusive [main] @F2 @FR-11 @api
  TC-F2-14     inconclusive [main] @F2 @FR-11 @api
  TC-F2-15     inconclusive [main] @F2 @FR-13 @api
  TC-F2-20     inconclusive [main] @F2 @FR-12 @ui
```

Result: E1.1 holds — with the system unavailable no test passes or fails.
