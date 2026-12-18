# C3 — prediction of concurrent streams (Little's law, L = λW)

> Committed Thu 17 Dec 2026, before the first C3 run (16:00). Author: Cristian. Nothing below was measured in C3:
> the inputs are configuration and code read at `c21a525`, and the figures come from the arithmetic shown here and
> from [`prediction-model.mjs`](prediction-model.mjs). The expected values of S1–S6 are those of `thresholds.json`.

## 1. Inputs

| Input | Value | Source |
|---|---|---|
| Arrivals, base | 50/s × 60 s = 3,000 buyers | `tasks/cristian.md` §2 |
| Arrivals, flash | 180/s × 10 s (1,800), then 24/s × 50 s (1,200) | same |
| Admission | one batch of ≤ 500 per 5 s window = 100/s on average | `infra/envs/dev/services.tf:125-126`; one batch per window: `services/queue/src/queue/admission.service.ts:50,55` |
| How a stream learns of the admission | it polls Redis every 1 s; a stream opened after the admission closes on its first snapshot | `services/queue/src/queue/queue-stream.service.ts:12,93` |
| Slots a stream holds | one in-flight request on the gateway and one on the queue, for its whole life | `services/gateway/src/queue/queue-proxy.service.ts:137` |
| Gateway slots | 3 instances × 80 = **240**; one warm instance at t0 = 80 | `services.tf:44`, `infra/modules/cloud-run-service/variables.tf:24-26`, `infra/envs/dev/functions.tf:122` |
| Queue slots | 2 instances × 250 = 500; one warm instance at t0 = 250 | `services.tf:109-110`, `functions.tf:122` |
| No free slot | the request waits (pending) up to max(10 s, 3.5 × average startup), then `429` "no available instance" | Cloud Run docs, [instance autoscaling](https://docs.cloud.google.com/run/docs/about-instance-autoscaling) |
| Gateway → queue timeout | 8 s for a join and for the stream's headers | `queue-proxy.service.ts:17` |
| Cold start | ~3.2 s (queue); 4,070 ms for the first join after idle | `queue-proxy.service.ts:14`, `docs/evidence/e01-prewarming/README.md:23` |

## 2. Little's law

W is the time a stream stays open: the wait for the next admission tick plus the lag of the stream's own poll.

**Base.** 250 buyers arrive per 5 s window and a batch takes 500, so no backlog forms: every buyer is admitted at
the first tick after the join. Wait for the tick: uniform 0–5 s, mean 2.5 s. Poll lag: uniform 0–1 s, mean 0.5 s.

`W = 2.5 + 0.5 = 3.0 s` (worst case 6 s) → `L = λW = 50 × 3.0 = 150` streams on average (model: 144–148).

The mean hides the shape. L(t) is a sawtooth with the period of the tick: **peak = λ × 5 s = 250** at each tick,
because everyone who arrived since the previous tick is still open, and ≈ 50 one second later. Example with a tick
at t = 5 s: 250 streams are open at 5.0 s; by 6.0 s those 250 have polled and closed, and the 50 arrivals of that
second are open.

**Flash.** 180/s arrive against 100/s admitted, so a backlog builds for 10 s and Little's law holds only as a time
average. The peak depends on φ, the time from the first arrival to the first tick (0–5 s, unknown before the run):
`peak = max(900, 1300 − 156φ)` for φ ≤ 2.78 s and `180φ + 400` after it → **900–1,300** streams (model: 919–1,293).
Worked example, φ = 5 s: tick at 5 s finds 900 waiting and leaves 400; at 10 s, 400 + 900 = 1,300 and leaves 800; at
15 s, 920; at 20 s, 540; at 25 s, 160 and the backlog is gone. Mean over the 60 s: 217–286 streams →
`W = L/λ = 4.3–5.7 s` with λ = 3,000 / 60 s; worst case ≈ 11 s (a buyer who joins with 1,300 ahead needs three ticks).

## 3. Demand against the slots

| Variant | Mean L | Peak L | Gateway: 240 slots (80 at t0) | Queue: 500 slots (250 at t0) |
|---|---|---|---|---|
| Base | 150 | 250 | 104 % at each tick; 313 % of the one warm instance | 50 %; 100 % of the one warm instance |
| Flash | 217–286 | 900–1,300 | 375–542 % | never reached: the gateway lets through at most 240 requests |

## 4. Predictions

Rows that quote the model assume: FIFO pending queue; gateway at 80 slots until instances 2–3 serve (5 s or 10 s
after t0), then 240; seven values of φ; no client retry.

| # | Variant | Prediction | Refuted if |
|---|---|---|---|
| B1 | Base | The gateway runs at its ceiling for the whole wave: 3 instances with ≈ 80 concurrent requests each at every tick (5 s sawtooth) | 2 instances are enough, or more than 3 serve |
| B2 | Base | **S6 > 0 (FAIL).** The warm instance's 80 slots are full about 2 s after t0 (80 ÷ 50/s = 1.6 s, a little later if a tick falls first), so instances 2 and 3 start cold within the first ~10 s and serve requests that were pending. The queue's second instance should start too (240 in flight is 96 % of its 250, target 60 %) | every request of the first minute is served by a prewarmed instance |
| B3 | Base | **S5 PASS**: the new gateway instances serve about 5 s after the first arrival (the 60 % concurrency target, 48 of 80, is passed at ~1 s and a cold start takes 3.2–4.1 s), far below 90 s | — |
| B4 | Base | The system degrades by **waiting, not by rejecting: S2 = 0 and S3 = 0 %.** A request waits at most ~5 s, until the next tick frees slots (model: 5.0 s), under the 10 s pending window and the 8 s gateway → queue timeout | any platform 429 or 5xx on join or stream open, or a stream cut before `admitted` |
| B5 | Base | **S1 FAIL (likely): join p95 1.3–4.3 s.** 250 arrivals per tick against 240 slots leave no slack, so the backlog made while the gateway has 80 slots lasts the whole wave: a buyer who arrives with the slots full waits for the next tick. Join latency is bimodal (well under 1 s, or 1–5 s) with a 5 s period. p95 ≤ 2 s in only 3 of 14 model cells (instances 2–3 serving by 5 s **and** φ between 1 and 2.5 s) | median p95 ≤ 2,000 ms over r1..r3 with no bimodal shape |
| B6 | Base | **S4 PASS, about 10 s.** A buyer who joins right after the last arrival queues just behind the wave's last buyers, who finish ≤ 9.2 s after it (model); once the backlog is gone a new buyer needs one tick plus one poll, ≤ 6 s | — |
| F1 | Flash | 900–1,300 streams wanted, 3.8–5.4 × the gateway's slots: the 240 stay full and every other request waits for a tick to free one | — |
| F2 | Flash | **S1 FAIL**: join p95 5.4–9.4 s | — |
| F3 | Flash | **S3 between 0 and 10 %**, cause "stream never opens": platform 429 on the stream of a buyer who already joined (worst cell: 303 streams and 3 joins refused). Requests wait right at the 10 s limit (model: 10.0 s); with a 14 s window (3.5 × 4 s startup) nobody is refused | S3 > 10 %, or the main cause is a cut stream or a 5xx |
| F4 | Flash | A re-join keeps the place: it returns the pass if the buyer was admitted, else the same position (`services/queue/src/queue/queue-scripts.ts:26-30`) | a re-join returns a later position |
| F5 | Flash | **S2 = 0**: the platform refuses with 429, not 5xx, and the queue never has more than 240 requests in flight | — |

**Predicted verdict: base FAIL**, by S6 (one prewarmed instance is 80 slots against the 250 needed) and probably S1.
Flash FAIL (S1, S6; S3 at the limit); flash is not scheduled on Thursday (`DEVIATIONS.md` §4).

This differs from the guide's expectation of a FAIL in S2/S3 past ~240 streams: in base the excess over 240 is 10
requests that wait under 1 s, so the predicted symptom is join latency (S1), not lost buyers (S3).

## 5. Limits

- It is a model. FIFO pending queue, one step from 80 to 240 slots, 50 ms per join, no network latency, no client
  retry or re-join. The autoscaler's timing is the main unknown: Cloud Run may exceed `max_instances` for a short
  time ([docs](https://docs.cloud.google.com/run/docs/configuring/max-instances)), which would refute B1 and relieve B5.
- During scale-out Cloud Run can also answer HTTP 500 "no available instance"
  ([troubleshooting](https://docs.cloud.google.com/run/docs/troubleshooting)); that would break B4 from the platform side.
- It only holds without application rate limiting. If the 100 buyers of a task share one IP they send 200 requests
  in 60 s against 60 per fixed minute (`services.tf:70`, `services/gateway/src/rate-limit/rate-limit.service.ts:7`):
  at most 120 pass (two windows), ≥ 40 % get `429 RATE_LIMITED` and the wave never reaches these stream counts. So
  it holds under gate (b), and under gate (a) only if each buyer has its own IP.

## 6. Reproduce and compare

`node quality/p4/c3/prediction-model.mjs` (no dependencies, ~2 min) prints the four tables behind §2–§4: demand with
no slot limit; 80 → 240 slots at 5 s and at 10 s with a 10 s pending window; and at 5 s with a 14 s one.

After the runs, compare B1–B3 with `monitoring.json` (instances, `max_request_concurrencies`, startups), B4 with the
per-buyer close reasons, and B5 with the join latency of `series-*.ndjson` plotted against arrival time.
