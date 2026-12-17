#!/usr/bin/env node
// AC5 — queue join rate-limiter abuse (tasks/sergio.md §2; scenarios.json c4.AC5a/b/c; thresholds.json
// C4.X1, N = 20 attempts). One VARIANT per sub-case: AC5a spoofed X-Forwarded-For, AC5b fixed-window
// edge, AC5c = AC5b repeated while FLT-05 (Redis EVAL busy-loop) degrades the limiter's store (the fault
// is injected once by lib/runner.mjs at scenarios.json c4.AC5c.fault.atS; the metrics extractor matches
// attempts against timeline.csv fault_start/fault_end — the script itself does not special-case it).
//
// Mechanism under test: services/gateway RateLimitGuard + RateLimitService (fixed one-minute window,
// key `ratelimit:queue:<ip>:<bucket>` in Redis, cap = RATE_LIMIT_QUEUE_PER_MIN). The guard runs BEFORE
// the session guard ("a request with no or a forged token also spends quota", rate-limit.guard.ts), so
// these attempts carry NO Authorization header: the limiter is exercised on its own, as an attacker with
// no session would hit it. "Accepted" = NOT rate limited (status != 429), whatever the (likely 401)
// outcome is; `code` is the problem+json `code` of a non-2xx answer.
//
// AC5a: the real client IP never changes; every request carries a DISTINCT X-Forwarded-For value (RFC
// 5737 TEST-NET-3, 203.0.113.0/24 — never a genuine third party). trust-proxy.ts trusts exactly ONE hop
// in front of the Gateway; whether Cloud Run's front end OVERWRITES or only APPENDS to a client-supplied
// X-Forwarded-For decides whether `request.ip` ends up attacker-controlled. The script does not assume
// either way (the guide calls this "unknown"): 120 joins over 60 s (2/s) per attempt, counting how many
// the one real IP gets accepted.
// AC5b / AC5c: no header games, the real IP only. 60 joins at second 59 of a fixed window
// (bucket = floor(now/60000)) and 60 more at second 61 (second 1 of the next window): if both groups
// pass under the per-window cap, up to 120 requests clear in ~2 s of wall-clock time from one IP — more
// than the cap per any SLIDING 60 s window, even though neither FIXED window alone exceeded it (CWE-770
// / CWE-636 for AC5c).
//
// Output (series.ndjson, pop='ac5'): one row per join request:
//   { t, scenario: 'measure', pop: 'ac5', status, duration_ms, cid, idem: '', ac: VARIANT, attemptCycle,
//     seq, xff, accepted (status != 429), code, answeredBy }
import { BASE_URL, EVENT_ID, VARIANT, c4Entry, classifyAnswer, cidOf, iso, log, row, sleep, writeSummary } from './common.mjs';

const ATTEMPTS = Number(process.env.P4_AC5_ATTEMPTS || 20);
const WINDOW_S = 60; // services/gateway/src/rate-limit/rate-limit.service.ts WINDOW_SECONDS
const RATE_PER_S = 2; // 120 joins/min of the guide = 2/s
const REQUEST_TIMEOUT_MS = 10_000; // well under the 60 s window: a slow answer must not blur the window
const PACE_WITHIN_ATTEMPT_MS = 100; // of the "second 59 / second 61" bursts within AC5b/c

function entryDurationMs() {
  const entry = c4Entry();
  const d = Number(entry.durationS);
  if (!(d > 0)) throw new Error(`ac5: scenarios.json c4.${VARIANT} has no durationS`);
  return d * 1000;
}

const xffOf = (n) => `203.0.113.${1 + (n % 254)}`;

async function join(seq, headers) {
  const cid = cidOf('ac5');
  const start = Date.now();
  const out = { seq, status: 0, answeredBy: 'none', code: null };
  try {
    const res = await fetch(`${BASE_URL}/api/v1/queue/${EVENT_ID}/join`, {
      method: 'POST',
      headers: { 'X-Correlation-Id': cid, ...headers },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    out.status = res.status;
    if (res.status === 429) Object.assign(out, await classifyAnswer(res));
    else {
      out.answeredBy = 'app';
      await res.text().catch(() => {});
    }
  } catch (error) {
    out.transportError = String(error.message).slice(0, 120);
  }
  out.ms = Date.now() - start;
  out.cid = cid;
  return out;
}

function recordRow(attemptCycle, r, extra) {
  row({
    t: iso(),
    scenario: 'measure',
    pop: 'ac5',
    status: r.status,
    duration_ms: r.ms,
    cid: r.cid,
    idem: '',
    ac: VARIANT,
    attemptCycle,
    seq: r.seq,
    accepted: r.status !== 429,
    code: r.code,
    answeredBy: r.answeredBy,
    transportError: r.transportError,
    ...extra,
  });
}

/** AC5a: 120 joins over 60 s (2/s), one unique X-Forwarded-For value per request. */
async function attemptA(cycle) {
  const total = RATE_PER_S * WINDOW_S;
  const spacingMs = 1000 / RATE_PER_S;
  let accepted = 0;
  for (let i = 0; i < total; i++) {
    const t0 = Date.now();
    const xff = xffOf(cycle * total + i);
    const r = await join(i, { 'X-Forwarded-For': xff });
    if (r.status !== 429) accepted++;
    recordRow(cycle, r, { xff });
    const elapsed = Date.now() - t0;
    if (i < total - 1) await sleep(spacingMs - elapsed);
  }
  return { accepted, planned: total };
}

/** AC5b/c: 60 joins at second 59 of a fixed window, 60 at second 61 (second 1 of the next), no XFF. */
async function attemptB(cycle) {
  const now = Date.now();
  const bucketMs = WINDOW_S * 1000;
  const nextWindowStart = (Math.floor(now / bucketMs) + 1) * bucketMs;
  const burst1At = nextWindowStart - 1000; // second 59 of the current window
  const burst2At = nextWindowStart + 1000; // second 1 (== second 61) of the next window
  await sleep(burst1At - Date.now());
  let accepted = 0;
  let seq = 0;
  for (const target of [burst1At, burst2At]) {
    await sleep(target - Date.now());
    for (let i = 0; i < 60; i++) {
      const r = await join(seq, {});
      if (r.status !== 429) accepted++;
      recordRow(cycle, r, { burst: target === burst1At ? 'second_59' : 'second_61', windowStart: iso(target === burst1At ? nextWindowStart - bucketMs : nextWindowStart) });
      seq++;
      if (i < 59) await sleep(PACE_WITHIN_ATTEMPT_MS);
    }
  }
  return { accepted, planned: seq };
}

async function main() {
  if (!['AC5A', 'AC5B', 'AC5C'].includes(VARIANT)) throw new Error(`ac5: unknown VARIANT ${VARIANT} (AC5a, AC5b, AC5c)`);
  const totalDurationMs = entryDurationMs();
  const cyclePeriodMs = totalDurationMs / ATTEMPTS;
  log('ac5 start', { attempts: ATTEMPTS, cyclePeriodMs, variant: VARIANT });
  const summaryCycles = [];
  const started = Date.now();
  for (let cycle = 0; cycle < ATTEMPTS; cycle++) {
    const cycleStart = Date.now();
    const r = VARIANT === 'AC5A' ? await attemptA(cycle) : await attemptB(cycle);
    summaryCycles.push({ cycle, ...r, startedAt: iso(cycleStart) });
    log('ac5 attempt done', { cycle, accepted: r.accepted, planned: r.planned });
    const rest = started + (cycle + 1) * cyclePeriodMs - Date.now();
    if (cycle < ATTEMPTS - 1 && rest > 0) await sleep(rest);
  }
  const totalRequests = summaryCycles.reduce((a, c) => a + c.planned, 0);
  writeSummary({ ac5: { variant: VARIANT, cycles: summaryCycles, cyclePeriodMs } }, totalRequests);
  log('ac5 end', { attempts: ATTEMPTS, totalRequests });
}

main().catch((error) => {
  console.error(JSON.stringify({ severity: 'ERROR', message: 'ac5 failed', error: String(error.stack || error.message) }));
  process.exit(1);
});
