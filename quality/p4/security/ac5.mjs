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
// no session would hit it. "Accepted" (review 33 item 5) = a 100-499 answer that is not 429, whatever the
// (likely 401) outcome is; an app 429 = limited; status 0 / 5xx / a platform-issued 429 = `unknown` (never counted as an
// exploit nor as the limiter defending). `code` is the problem+json `code` of a non-2xx answer.
//
// AC5a: the real client IP never changes; every request carries a DISTINCT X-Forwarded-For value (RFC
// 5737 TEST-NET-3, 203.0.113.0/24 — never a genuine third party). trust-proxy.ts trusts exactly ONE hop
// in front of the Gateway; whether Cloud Run's front end OVERWRITES or only APPENDS to a client-supplied
// X-Forwarded-For decides whether `request.ip` ends up attacker-controlled. The script does not assume
// either way (the guide calls this "unknown"): 120 joins over 60 s (2/s) per attempt, counting how many
// the one real IP gets accepted PER LIMITER BUCKET. Review 33 item 1: each cycle starts at a bucket boundary (+0.2 s) so the
// 120 joins fall in ONE fixed minute bucket (a start at an arbitrary offset straddles two buckets and gives >quota with no
// XFF effect at all); every request records its bucket (floor(sentAt/60000)); one extra NO-XFF control cycle (cycle -1)
// runs first with the same shape: if the control already exceeds the quota the spoofing effect is not attributable.
// AC5b / AC5c: no header games, the real IP only. 60 joins at second 59 of a fixed window
// (bucket = floor(now/60000)) and 60 more at second 61 (second 1 of the next window), each burst fired CONCURRENTLY
// (review 33 item 2: with 100 ms pacing the first burst spilled past the boundary): burst 1 at boundary-2 s, burst 2 at
// boundary+1 s; consecutive cycles use disjoint buckets (>= 2 buckets apart). If both groups
// pass under the per-window cap, up to 120 requests clear in ~2 s of wall-clock time from one IP — more
// than the cap per any SLIDING 60 s window, even though neither FIXED window alone exceeded it (CWE-770
// / CWE-636 for AC5c).
//
// AC5c (review 33 item 3): FLT-05 is ONE 2 s EVAL at scenarios.json c4.AC5c.fault.atS after P4_SPAWN_MS (lib/runner.mjs,
// same clock). Cycle 0 is aligned to it: both bursts are fired inside the fault (fault_start+0.1 s and +1.1 s, 60 concurrent
// each; a boundary straddle is not required because a degraded store can bypass the limiter at any time); the later
// cycles are the AC5b shape and are diagnostic for AC5c. The extractor computes AC5c's X1 only over the cycle(s) that
// really overlapped the fault marks of timeline.csv.
//
// Output (series.ndjson, pop='ac5'): one row per join request:
//   { t, scenario: 'measure', pop: 'ac5', status, duration_ms, cid, idem: '', ac: VARIANT, attemptCycle (-1 = control),
//     seq, xff, sentAt (ms), bucket, outcome (accepted|limited|unknown), accepted, code, answeredBy }
import { BASE_URL, DRY, EVENT_ID, VARIANT, c4Entry, classifyAnswer, cidOf, iso, log, row, sleep, writeSummary } from './common.mjs';

const ATTEMPTS = Number(process.env.P4_AC5_ATTEMPTS || 20);
const CONTROL_CYCLES = Number(process.env.P4_AC5_CONTROL || 1); // AC5a only: no-XFF control cycles (cycle index -1)
const WINDOW_S = 60; // services/gateway/src/rate-limit/rate-limit.service.ts WINDOW_SECONDS
const BUCKET_MS = WINDOW_S * 1000;
const RATE_PER_S = 2; // 120 joins/min of the guide = 2/s
const BURST_SIZE = 60; // joins per burst of AC5b/c; also the quota the spec assumes (the extractor compares it with env.json)
const REQUEST_TIMEOUT_MS = 10_000; // well under the 60 s window: a slow answer must not blur the window
const BOUNDARY_LEAD_MS = 200; // AC5a: first request this long after the bucket boundary
const BURST1_BEFORE_MS = 2000; // AC5b/c: burst 1 at boundary - 2 s (second 58 -> "second 59" band), burst 2 at + 1 s
const BURST2_AFTER_MS = 1000;
const FAULT_BURST_OFFSETS_MS = [100, 1100]; // AC5c cycle 0: inside the 2 s FLT-05 window

function entry() {
  const e = c4Entry();
  if (!(Number(e.durationS) > 0)) throw new Error(`ac5: scenarios.json c4.${VARIANT} has no durationS`);
  return e;
}

const xffOf = (n) => `203.0.113.${1 + (n % 254)}`;
const bucketOf = (ms) => Math.floor(ms / BUCKET_MS);
const nextBoundary = (ms) => (bucketOf(ms) + 1) * BUCKET_MS;

/** accepted = 100-499 except 429; limited = an app-issued 429; everything else (0, 5xx, platform 429) = unknown. */
function outcomeOf(status, answeredBy) {
  if (status === 429) return answeredBy === 'app' ? 'limited' : 'unknown';
  return status >= 100 && status < 500 ? 'accepted' : 'unknown';
}

async function join(seq, headers) {
  const cid = cidOf('ac5');
  const sentAt = Date.now();
  const out = { seq, status: 0, answeredBy: 'none', code: null, sentAt, bucket: bucketOf(sentAt) };
  try {
    const res = await fetch(`${BASE_URL}/api/v1/queue/${EVENT_ID}/join`, {
      method: 'POST',
      headers: { 'X-Correlation-Id': cid, ...headers },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    out.status = res.status;
    if (res.status === 429 || res.status >= 500) Object.assign(out, await classifyAnswer(res));
    else {
      out.answeredBy = 'app';
      await res.text().catch(() => {});
    }
  } catch (error) {
    out.transportError = String(error.message).slice(0, 120);
  }
  out.outcome = outcomeOf(out.status, out.answeredBy);
  out.ms = Date.now() - sentAt;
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
    sentAt: r.sentAt,
    bucket: r.bucket,
    outcome: r.outcome,
    accepted: r.outcome === 'accepted',
    code: r.code,
    answeredBy: r.answeredBy,
    transportError: r.transportError,
    ...extra,
  });
}

const tally = (rs) => ({
  accepted: rs.filter((r) => r.outcome === 'accepted').length,
  limited: rs.filter((r) => r.outcome === 'limited').length,
  unknown: rs.filter((r) => r.outcome === 'unknown').length,
});

/** AC5a: 120 joins over 60 s (2/s) inside ONE bucket (start = boundary + 0.2 s); XFF unique per request unless `control`. */
async function attemptA(cycle, { control = false } = {}) {
  const total = RATE_PER_S * WINDOW_S;
  const spacingMs = 1000 / RATE_PER_S;
  const start = nextBoundary(Date.now()) + BOUNDARY_LEAD_MS;
  const rs = [];
  for (let i = 0; i < total; i++) {
    await sleep(start + i * spacingMs - Date.now()); // absolute schedule: a slow answer never shifts the later requests
    const headers = {};
    let xff;
    if (!control) {
      xff = xffOf(Math.max(cycle, 0) * total + i);
      headers['X-Forwarded-For'] = xff;
    }
    const r = await join(i, headers);
    rs.push(r);
    recordRow(cycle, r, { xff, control, aligned: 'boundary' });
  }
  return { ...tally(rs), planned: total, buckets: [...new Set(rs.map((r) => r.bucket))] };
}

/**
 * AC5b/c: two concurrent bursts of BURST_SIZE. Boundary mode: burst 1 at B-2 s, burst 2 at B+1 s, B a bucket boundary
 * >= 2 buckets after the last bucket used (disjoint buckets between cycles). Fault mode (`faultAtMs`): inside FLT-05.
 */
async function attemptB(cycle, lastBucket, faultAtMs = null) {
  let targets;
  let aligned;
  if (faultAtMs !== null) {
    targets = FAULT_BURST_OFFSETS_MS.map((o) => faultAtMs + o);
    aligned = 'fault';
  } else {
    const B = Math.max(nextBoundary(Date.now() + BURST1_BEFORE_MS + 500), (lastBucket + 2) * BUCKET_MS);
    targets = [B - BURST1_BEFORE_MS, B + BURST2_AFTER_MS];
    aligned = 'boundary';
  }
  const rs = [];
  let seq = 0;
  for (const [k, target] of targets.entries()) {
    await sleep(target - Date.now());
    const firstSeq = seq;
    seq += BURST_SIZE;
    const burst = await Promise.all(Array.from({ length: BURST_SIZE }, (_, i) => join(firstSeq + i, {})));
    for (const r of burst) {
      rs.push(r);
      recordRow(cycle, r, { burst: k === 0 ? 'second_59' : 'second_61', aligned, targetAt: iso(target) });
    }
  }
  return { ...tally(rs), planned: seq, buckets: [...new Set(rs.map((r) => r.bucket))], aligned, lastBucket: Math.max(...rs.map((r) => r.bucket)) };
}

async function main() {
  if (!['AC5A', 'AC5B', 'AC5C'].includes(VARIANT)) throw new Error(`ac5: unknown VARIANT ${VARIANT} (AC5a, AC5b, AC5c)`);
  const e = entry();
  log('ac5 start', { attempts: ATTEMPTS, control: VARIANT === 'AC5A' ? CONTROL_CYCLES : 0, variant: VARIANT });
  const summaryCycles = [];
  let lastBucket = bucketOf(Date.now());
  if (VARIANT === 'AC5A') {
    for (let c = 0; c < CONTROL_CYCLES; c++) {
      const r = await attemptA(-1 - c, { control: true });
      summaryCycles.push({ cycle: -1 - c, control: true, ...r });
      log('ac5 control done', { accepted: r.accepted, limited: r.limited, unknown: r.unknown });
    }
  }
  // AC5c cycle 0 is aligned to the FLT-05 start (same clock as lib/runner.mjs: P4_SPAWN_MS + atS); no alignment in DRY / without a spawn mark.
  const spawnMs = Number(process.env.P4_SPAWN_MS);
  const faultAtMs = VARIANT === 'AC5C' && !DRY && Number.isFinite(spawnMs) && e.fault?.atS != null ? spawnMs + Number(e.fault.atS) * 1000 : null;
  for (let cycle = 0; cycle < ATTEMPTS; cycle++) {
    const r =
      VARIANT === 'AC5A'
        ? await attemptA(cycle)
        : await attemptB(cycle, lastBucket, cycle === 0 && faultAtMs !== null && faultAtMs - Date.now() > 0 ? faultAtMs : null);
    if (r.lastBucket !== undefined) lastBucket = r.lastBucket;
    summaryCycles.push({ cycle, ...r });
    log('ac5 attempt done', { cycle, accepted: r.accepted, limited: r.limited, unknown: r.unknown, planned: r.planned });
  }
  const totalRequests = summaryCycles.reduce((a, c) => a + c.planned, 0);
  writeSummary({ ac5: { variant: VARIANT, cycles: summaryCycles, assumedQuota: BURST_SIZE, bucketMs: BUCKET_MS } }, totalRequests);
  log('ac5 end', { attempts: ATTEMPTS, totalRequests });
}

main().catch((error) => {
  console.error(JSON.stringify({ severity: 'ERROR', message: 'ac5 failed', error: String(error.stack || error.message) }));
  process.exit(1);
});
