// C1 — reservation at the opening (tasks/juan-esteban.md §2). k6 0.55.0, open workload.
// Variants (-e VARIANT=…): F cold open (P without warm-up) · N 20 it/s x 60 s · P 4 pulses of 500
// (startTime 0/5/10/15 s, each spread over 0-3 s) · P100 = P (seed capacity 100) · K one knee level
// (4 pulses of <level>) · R = P, then back to 20 it/s x 60 s after the last pulse.
// Every variant but F starts with warm_up 5 it/s x 30 s on the warm-up event (thresholds.json validity.warmUp).
// 100 % POST /api/v1/orders, quantity 1-4, unique Idempotency-Key, 1 buyer = 1 reservation; tokens are
// created in setup() outside the measure; X-Queue-Pass is the placeholder (D-07, never verified).
// maxVUs >= arrivals of every k6 scenario (open model: a dropped iteration is an unserved arrival).
// No thresholds here: expected values live only in thresholds.json (lib/verdict.mjs).
// CALIBRATION=1 (PHASE=cal | cal-k<level>): the SAME requests as the variant (POST /api/v1/orders on the run's own
// event, same shape); the run is judged by the calibration rule only (lib/verdict.mjs). Lead decision Thu 17 (brief 69,
// DEVIATIONS §10): a /health/live calibration never exercised the reservation route, so c1-p-cal-r0 was INCOMPLETE.
// Requests carry an explicit 20 s timeout and every request-making scenario a 25 s gracefulStop (> 15 s gateway timeout,
// > the request timeout), so no request is cut off unrecorded (brief 69 item 11).
//
// Series sub-phase: C1 has no populations, so the `pop` tag carries the sub-phase of a measured
// request (n, p1..p4, k<level>p1..p4, rec) and c1.metrics.mjs reports per pulse / level / recovery.
import http from 'k6/http';
import exec from 'k6/execution';
import { Counter } from 'k6/metrics';
import { buyerEmail, createOrder, ENV, headers, login, measureTags, uuid, warmupTags } from '../lib/k6/aforo.js';

const VARIANT = String(ENV.VARIANT || 'N').toUpperCase();
const PULSE_SIZE = 500; // ADMISSION_BATCH_SIZE of the guide (pulses of 500 every 5 s)
const PULSE_EVERY_S = 5;
const PULSE_SPREAD_S = 3; // 0-3 s human reaction jitter, spread evenly over the pulse
const PULSES = 4;
const K_LEVELS = [100, 250, 500, 750];
// Ambiguity (guide: "1 exploratory run per level"; p4-run forwards no extra env): the K level comes from
// K_LEVEL or from a PHASE ending in k<level> (e.g. PHASE=k250 -> run id c1-k-k250-r1). Without an explicit
// level, variant K refuses to run (Julián, Thu 17: never the full ladder; levels per DEVIATIONS.md §2).
const K_FROM_PHASE = /(?:^|-)k(\d+)$/i.exec(ENV.PHASE || '');
const K_LEVEL = Number(__ENV.K_LEVEL || (K_FROM_PHASE ? K_FROM_PHASE[1] : 0));
const WARMUP = VARIANT !== 'F';
const WARMUP_RATE = 5;
const WARMUP_S = 30;
const NOMINAL_RATE = 20;
const NOMINAL_S = 60;
// Generator-only priming (no request): every pre-allocated VU parses the setup data (the buyers'
// tokens) BEFORE the measure, so that cost and memory never land inside a pulse. F has no warm-up,
// so it gets a 10 s prime-only lead-in (no traffic to the system: still a cold open).
const PRIME_S = 10;
const REQUEST_TIMEOUT = '20s'; // >= 20 s (brief 69 item 11); the gateway answers or times out at 15 s
const GRACEFUL_STOP = '25s'; // > REQUEST_TIMEOUT: an in-flight request ends (answer or timeout) before the stop
const REQ_PARAMS = { timeout: REQUEST_TIMEOUT };
// 409 codes that are a correct answer of the reservation path (M4: planned - 201 - 409 of these codes = errors)
const EXPECTED_409 = ['SOLD_OUT', 'LIMIT_EXCEEDED'];

const errInternalUpstream = new Counter('c1_err_internal_upstream'); // gateway: "<svc> service unavailable"
const errInternalInventory = new Counter('c1_err_internal_inventory'); // orders: "Inventory answered/unreachable"
const errInternalOther = new Counter('c1_err_internal_other'); // other problem+json INTERNAL
const errPlatform = new Counter('c1_err_platform'); // 429/5xx that is not problem+json (Cloud Run front end)
const errTransport = new Counter('c1_err_transport'); // status 0 (k6 transport error / client timeout)
const errOther = new Counter('c1_err_other'); // any other non-201/409 answer
const conflict409Expected = new Counter('c1_409_expected'); // 409 SOLD_OUT | LIMIT_EXCEEDED (measure only)
const conflict409Unexpected = new Counter('c1_409_unexpected'); // 409 with any other code (an error for M4)
const plannedArrivals = new Counter('p4_planned_arrivals'); // arrivals of the measure scenarios (lib/metrics.mjs)

// ---- plan: one entry per k6 scenario of the measure ------------------------------------------

function pulses(startS, size, label) {
  const out = [];
  for (let i = 0; i < PULSES; i++)
    out.push({ name: `${label}${i + 1}`, pop: `${label}${i + 1}`, kind: 'pulse', startS: startS + i * PULSE_EVERY_S, arrivals: size });
  return out;
}

function plan() {
  const t0 = WARMUP ? PRIME_S + WARMUP_S : PRIME_S + 2;
  if (VARIANT === 'N') return [{ name: 'nominal', pop: 'n', kind: 'rate', startS: t0, rate: NOMINAL_RATE, durationS: NOMINAL_S, arrivals: NOMINAL_RATE * NOMINAL_S }];
  if (VARIANT === 'P' || VARIANT === 'P100' || VARIANT === 'F') return pulses(t0, PULSE_SIZE, 'p');
  if (VARIANT === 'K') {
    if (!K_LEVELS.includes(K_LEVEL))
      throw new Error(`c1: variant K requires an explicit level (PHASE=k<level> or K_LEVEL, one of ${K_LEVELS.join('/')}); got '${__ENV.K_LEVEL || ENV.PHASE || ''}' - refusing to run the full ladder`);
    return [K_LEVEL].flatMap((level, i) => pulses(t0 + i * PULSES * PULSE_EVERY_S, level, `k${level}p`));
  }
  if (VARIANT === 'R') {
    const p = pulses(t0, PULSE_SIZE, 'p');
    const last = p[p.length - 1];
    // "after the last pulse of P": the recovery starts when the last pulse's 0-3 s spread has ended.
    const rec = { name: 'recovery', pop: 'rec', kind: 'rate', startS: last.startS + PULSE_SPREAD_S, rate: NOMINAL_RATE, durationS: NOMINAL_S, arrivals: NOMINAL_RATE * NOMINAL_S };
    return p.concat([rec]);
  }
  throw new Error(`c1: unknown VARIANT ${VARIANT} (F, N, P, P100, K, R)`);
}

const PLAN = plan();
let offset = 0;
for (const s of PLAN) {
  s.offset = offset;
  offset += s.arrivals;
}
const MEASURE_BUYERS = offset;
const WARMUP_ARRIVALS = WARMUP ? WARMUP_RATE * WARMUP_S : 0;
const BY_NAME = Object.fromEntries(PLAN.map((s) => [s.name, s]));

function k6Scenario(s) {
  if (s.kind === 'pulse')
    return {
      executor: 'constant-arrival-rate',
      exec: 'measure',
      rate: s.arrivals,
      timeUnit: `${PULSE_SPREAD_S}s`,
      duration: `${PULSE_SPREAD_S}s`,
      startTime: `${s.startS}s`,
      preAllocatedVUs: s.arrivals,
      maxVUs: s.arrivals,
      gracefulStop: GRACEFUL_STOP,
      tags: { scenario: 'measure' },
    };
  return {
    executor: 'constant-arrival-rate',
    exec: 'measure',
    rate: s.rate,
    timeUnit: '1s',
    duration: `${s.durationS}s`,
    startTime: `${s.startS}s`,
    preAllocatedVUs: Math.min(s.arrivals, 100),
    maxVUs: s.arrivals,
    gracefulStop: GRACEFUL_STOP,
    tags: { scenario: 'measure' },
  };
}

const scenarios = {};
if (WARMUP)
  scenarios.warm_up = {
    executor: 'constant-arrival-rate',
    exec: 'warmUp',
    rate: WARMUP_RATE,
    timeUnit: '1s',
    duration: `${WARMUP_S}s`,
    startTime: `${PRIME_S}s`, // after the prime (c1-p-cal-r1: 5 warm-up drops while the 2000-VU prime saturated the generator)
    preAllocatedVUs: 20,
    maxVUs: WARMUP_ARRIVALS,
    gracefulStop: GRACEFUL_STOP,
    tags: { scenario: 'warm_up' },
  };
for (const s of PLAN) scenarios[s.name] = k6Scenario(s);
const PRIME_VUS = PLAN.reduce((a, s) => a + scenarios[s.name].preAllocatedVUs, 0);
scenarios.prime = {
  executor: 'per-vu-iterations',
  exec: 'prime',
  vus: PRIME_VUS,
  iterations: 1,
  startTime: '0s',
  maxDuration: `${PRIME_S}s`,
  gracefulStop: '0s', // no request in prime; it must never run into the measure
  tags: { scenario: 'prime' },
};

export const options = {
  scenarios,
  setupTimeout: '600s',
  summaryTrendStats: ['avg', 'min', 'med', 'max', 'p(90)', 'p(95)', 'p(99)'],
};

// ---- setup: one simulated login per buyer, outside the measure ----------------------------------

const LOGIN_BATCH = 50;

function loginAll(pop, n) {
  if (ENV.DRY || n === 0) return null; // DRY: login() returns the fixed dummy token, no HTTP call
  const tokens = new Array(n);
  for (let from = 0; from < n; from += LOGIN_BATCH) {
    const idx = [];
    for (let i = from; i < Math.min(n, from + LOGIN_BATCH); i++) idx.push(i);
    const res = http.batch(
      idx.map((i) => {
        const email = buyerEmail(i, pop);
        return {
          method: 'POST',
          url: `${ENV.BASE_URL}/api/v1/auth/login`,
          body: JSON.stringify({ email, displayName: email.split('@')[0].slice(0, 80) }),
          params: { headers: headers(null), tags: { scenario: 'setup', name: 'login' } },
        };
      }),
    );
    res.forEach((r, j) => {
      const i = idx[j];
      // one sequential retry through the shared helper; a second failure aborts the run (no partial buyer set)
      tokens[i] = r.status === 200 ? r.json('accessToken') : login(buyerEmail(i, pop));
    });
  }
  return tokens;
}

export function setup() {
  plannedArrivals.add(MEASURE_BUYERS);
  return {
    measure: loginAll('c1', MEASURE_BUYERS),
    warmup: loginAll('c1warm', WARMUP_ARRIVALS),
    dryToken: ENV.DRY ? login(buyerEmail(0, 'c1')) : null,
  };
}

// ---- iterations ---------------------------------------------------------------------------------

const quantity = () => 1 + Math.floor(Math.random() * 4); // 1-4 (maxPerPerson 4)

function problemCode(res) {
  try {
    return String(res.json('code') || '');
  } catch (e) {
    return '';
  }
}

function classify(res) {
  if (res.status === 201) return;
  if (res.status === 409) return EXPECTED_409.includes(problemCode(res)) ? conflict409Expected.add(1) : conflict409Unexpected.add(1);
  if (res.status === 0) return errTransport.add(1);
  const ct = String(res.headers['Content-Type'] || res.headers['content-type'] || '');
  const problem = /problem\+json/.test(ct);
  if (!problem && (res.status === 429 || res.status >= 500)) return errPlatform.add(1);
  let body = null;
  try {
    body = problem ? res.json() : null;
  } catch (e) {
    body = null;
  }
  if (body && body.code === 'INTERNAL') {
    const detail = String(body.detail || '');
    if (/service unavailable/.test(detail)) return errInternalUpstream.add(1);
    if (/^Inventory (answered|unreachable)/.test(detail)) return errInternalInventory.add(1);
    return errInternalOther.add(1);
  }
  return errOther.add(1);
}

export function measure(data) {
  const s = BY_NAME[exec.scenario.name];
  const i = exec.scenario.iterationInTest;
  const tags = measureTags({ pop: s.pop });
  // k6 starts one extra iteration on the duration boundary (rate x duration + 1): not an arrival of the plan.
  if (i >= s.arrivals) return;
  const token = data.dryToken || data.measure[s.offset + i];
  const res = createOrder(token, { eventId: ENV.EVENT_ID, sectorId: ENV.SECTOR_ID, quantity: quantity() }, uuid(), tags, REQ_PARAMS);
  classify(res);
}

export function warmUp(data) {
  const tags = warmupTags({ pop: 'warm' });
  const i = exec.scenario.iterationInTest;
  if (i >= WARMUP_ARRIVALS) return;
  const token = data.dryToken || data.warmup[i];
  const eventId = ENV.WARMUP_EVENT_ID || (ENV.DRY ? ENV.EVENT_ID : '');
  const sectorId = ENV.WARMUP_SECTOR_ID || (ENV.DRY ? ENV.SECTOR_ID : '');
  if (!eventId || !sectorId) throw new Error('c1: WARMUP_EVENT_ID / WARMUP_SECTOR_ID missing (scenarios.json warmup: true)');
  createOrder(token, { eventId, sectorId, quantity: quantity() }, uuid(), tags, REQ_PARAMS);
}

// Touches the setup data only (parsed once per VU by k6); no request.
export function prime(data) {
  return data.measure ? data.measure.length : 0;
}

export default function () {}
