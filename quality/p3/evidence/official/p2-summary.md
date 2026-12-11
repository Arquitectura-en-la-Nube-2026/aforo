# P2 — payment-fault driver (namespace `official`)

Driver `quality/p3/tools/p2-run.mjs`, worktree at `0505e0f` (tag `v1.0.0-p3`), started 2026-12-11T19:16:50Z.
Each step waits until `p3-check` observes the fault mode (`make fault MODE=…`), then runs its tests.

| Step | Mode | Observed (UTC / Bogotá) | Tests | Verdict |
|---|---|---|---|---|
| timeout | timeout | 19:43:39Z / 14:43 | TC-F3-05 (@FR-15) | pass |
| recover | none | 19:58:12Z / 14:58 | TC-F3-06 (@FR-15) | pass (first try) |
| error | error | 20:07:25Z / 15:07 | TC-F3-07 (@FR-16, fresh) | pass |
| error | error | 20:07:25Z / 15:07 | TC-F3-04 (@FR-15, api), TC-F3-20 (@FR-15, ui) | pass, pass |
| done | none | 20:19:08Z / 15:19 | — | — |

FR-15: PASS (4/4). FR-16: PASS (TC-F3-07 pass + PSP-journal verdict below).

## FR-16 — PSP journal (mode `correlationId`)

Window [2026-12-11T20:06:43Z, 20:08:52Z]: 6 `POST /payments` entries exported from
`aforo-mock-payment-gateway`; 5 matched to attempts.

**Verdict: PASS — N = 5 (expected 5), circuit open from attempt k = 3.**
5 PSP calls over attempts 1–2 (retries inside an attempt); attempts 3–8 answered 503 without calling the PSP.

| k | PSP calls | provider status | client status | latency | correlationId |
|---|---|---|---|---|---|
| 1 | 3 | 503 | 503 | 1057 ms | 393852a3 |
| 2 | 2 | 503 | 503 | 2865 ms | e7abb735 |
| 3 | 0 | — | 503 | 197 ms | 62b143ae |
| 4 | 0 | — | 503 | 691 ms | 4c303db7 |
| 5 | 0 | — | 503 | 209 ms | d2538aff |
| 6 | 0 | — | 503 | 204 ms | 69ce961f |
| 7 | 0 | — | 503 | 207 ms | dce951e3 |
| 8 | 0 | — | 503 | 1350 ms | 69b75922 |
