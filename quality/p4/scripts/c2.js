// C2 — real faults under load during the sale (tasks/juan-esteban.md §3). k6 0.55.0, open workload.
// Variants (-e VARIANT=…): A FLT-01 row lock · B FLT-02 backend termination (both injected by the runner,
// task 0, at scenarios.json fault.atS) · C FLT-03 orders revision replacement · D FLT-04 PSP timeout (C/D are
// operator actions marked with make p4-mark fault_start/fault_end).
// Load: open 20 it/s POST /api/v1/orders as two k6 scenarios = two populations of 10 it/s each, one distinct
// buyer per arrival, unique Idempotency-Key per buyer, for scenarios.json durationS ("120 s run" etc.):
//   pr  retries 5xx / timeout (status 0) / 429 with the SAME Idempotency-Key and body after 2 s, up to 3
//       attempts in total (what the UI does: one key per user attempt, apps/web buy-screen.tsx:55-57);
//   pa  abandons on any error (one attempt).
// D only: every 4th arrival of each population whose order was created (201) starts a payment intent
// (POST /api/v1/orders/{id}/payment-intents) = ~5 it/s, with its population's retry policy (pop tag `pi`).
// Population in the series: tag `pop` (pr | pa | pi) and in the correlation id: lib/k6/aforo.js encodes the
// population in the 2nd group of a v4 UUID (services accept only v4 ids, lib/common.mjs), not as the
// `${CORRELATION_PREFIX}-pr-<uuid>` text of the guide (declared deviation; populationOf() recovers it).
// Buyers -> population for the oracle (orphans byPopulation): buyers.ndjson { email, pop } in OUT_DIR via
// handleSummary (the runner maps email -> buyerId).
// maxVUs >= arrivals of every k6 scenario (a dropped iteration is an unserved arrival).
// No thresholds here: expected values live only in thresholds.json (lib/verdict.mjs).
// CALIBRATION=1 (PHASE=cal, brief 71 item 5 / brief 69 item 5): the SAME requests as the variant (real POST /orders on
// the run's own event, same shape and warm-up); no fault is injected; judged only by the calibration rule.
// Brief 71: full 30 s warm-up for every variant; fault times and loginsS are measured from P4_SPAWN_MS (set by
// lib/runner.mjs right before k6 is spawned); every request carries an explicit 20 s timeout and every scenario a
// gracefulStop (> 15 s gateway timeout, > the request timeout: 25 s, same as C1, DEVIATIONS section 10).
import http from 'k6/http';
import exec from 'k6/execution';
import { sleep } from 'k6';
import { Counter, Trend } from 'k6/metrics';
import { buyerEmail, createOrder, ENV, headers, login, measureTags, uuid, warmupTags } from '../lib/k6/aforo.js';

const T_INIT = Date.now(); // diagnostic only: ~ end of the k6 VU init (initDelayMs = T_INIT - P4_SPAWN_MS)
// Clock of every fault-relative figure: the runner's spawn instant, the one the fault timer is anchored to.
const SPAWN_MS = ENV.P4_SPAWN_MS > 0 ? ENV.P4_SPAWN_MS : ENV.DRY ? T_INIT : 0;
if (!SPAWN_MS) throw new Error('c2: P4_SPAWN_MS missing (set by lib/runner.mjs before spawning k6; DRY=1 may omit it)');
const VARIANT = String(ENV.VARIANT || 'A').toUpperCase();
if (!['A', 'B', 'C', 'D'].includes(VARIANT)) throw new Error(`c2: unknown VARIANT ${VARIANT} (A, B, C, D)`);

// scenarios.json is the single source of the run shape (durationS, fault.atS): read, never duplicated.
const REGISTRY = JSON.parse(open('../scenarios.json')).c2;
const variantKey = Object.keys(REGISTRY).find((k) => !k.startsWith('_') && k.toUpperCase() === VARIANT);
const ENTRY = Object.assign({}, REGISTRY['*'], variantKey ? REGISTRY[variantKey] : {});
const MEASURE_S = Number(ENTRY.durationS);
const RUNNER_FAULT_AT_S = ENTRY.fault && ENTRY.fault.id ? Number(ENTRY.fault.atS) : null;

const POP_RATE = 10; // it/s per population (2 x 10 = 20 it/s, guide §3 mapping)
const POP_ARRIVALS = POP_RATE * MEASURE_S;
const RETRY_AFTER_S = 2;
const MAX_ATTEMPTS = 3;
const PAY_EVERY = 4; // D: 1 of 4 created orders pays -> ~5 it/s of payment intents at 20 it/s
const WARMUP_RATE = 5;
const WARMUP_MAX_S = 30; // thresholds.json validity.warmUp: 5 it/s x 30 s
// Brief 71 item 1: the 30 s warm-up is ALWAYS complete (never truncated). The runner-injected faults (A, B) fire at
// scenarios.json fault.atS counted from the k6 spawn: atS = ceil(1.3 * loginsS of a c2 r0) + 45 (30 s warm-up + 15 s of
// measured load before the fault, recorded in DEVIATIONS). C/D: the operator marks the fault >= 30 s after the
// "c2 measure start" log line.

const plannedArrivals = new Counter('p4_planned_arrivals'); // arrivals of the measure scenarios (lib/metrics.mjs)
const REQUEST_TIMEOUT = '20s'; // explicit, > the 15 s gateway timeout (brief 71 item 5.3)
const GRACEFUL_STOP = '25s'; // > REQUEST_TIMEOUT: an in-flight request ends (answer or timeout) before the stop
const REQ_PARAMS = { timeout: REQUEST_TIMEOUT };
const self409Active = new Counter('c2_self_409_active_reservation'); // pr retry -> 409 ACTIVE_RESERVATION_EXISTS
const self409Idem = new Counter('c2_self_409_idempotency'); // pr retry -> 409 IDEMPOTENCY_CONFLICT
const retry409Other = new Counter('c2_retry_409_other'); // pr retry -> 409 with another code (reported)
const retries = new Counter('c2_retries');
// Epoch ms of every 409 SOLD_OUT answer of the measure; the summary's min = sellOutAt (first one), brief 71 item 2.
const soldOutAt = new Trend('c2_sold_out_at_ms');
const gaveUp = new Counter('c2_gave_up'); // buyer left without an order after its last attempt (pr and pa)

const isRetryable = (s) => s === 0 || s === 429 || s >= 500;

// ---- k6 scenarios -------------------------------------------------------------------------------

function popScenario(pop) {
  return {
    executor: 'constant-arrival-rate',
    exec: pop,
    rate: POP_RATE,
    timeUnit: '1s',
    duration: `${MEASURE_S}s`,
    startTime: '0s',
    preAllocatedVUs: 600, // B: hung connections keep a Pr iteration up to 3 x 20 s + 2 x 2 s; avoids VU init mid-fault
    maxVUs: POP_ARRIVALS,
    gracefulStop: GRACEFUL_STOP,
    tags: { scenario: 'measure' },
  };
}

export const options = {
  scenarios: { pr: popScenario('pr'), pa: popScenario('pa') },
  setupTimeout: '600s',
  summaryTrendStats: ['avg', 'min', 'med', 'max', 'p(90)', 'p(95)', 'p(99)'],
};

// ---- setup: logins (outside the measure), then the warm-up on the warm-up event -----------------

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
          params: { headers: headers(null), tags: { scenario: 'setup', name: 'login' }, timeout: REQUEST_TIMEOUT },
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

const quantity = 1; // one seat per buyer: keeps the 2,000-seat sale open longest under 20 it/s (guide: no quantity for C2)

function warmUpRequest(token) {
  const idem = uuid();
  const h = headers(token, { 'Idempotency-Key': idem, __pop: 'warm' });
  const eventId = ENV.WARMUP_EVENT_ID || (ENV.DRY ? ENV.EVENT_ID : '');
  const sectorId = ENV.WARMUP_SECTOR_ID || (ENV.DRY ? ENV.SECTOR_ID : '');
  if (!eventId || !sectorId) throw new Error('c2: WARMUP_EVENT_ID / WARMUP_SECTOR_ID missing (scenarios.json warmup: true)');
  return {
    method: 'POST',
    url: `${ENV.BASE_URL}/api/v1/orders`,
    body: JSON.stringify({ eventId, sectorId, quantity }),
    params: { headers: h, timeout: REQUEST_TIMEOUT, tags: Object.assign({ name: 'POST /api/v1/orders' }, warmupTags({ pop: 'warm' }), { idem, cid: h['X-Correlation-Id'] }) },
  };
}

/** 5 it/s on the warm-up event (one distinct buyer per request) until `untilMs`, at most WARMUP_MAX_S. */
function warmUp(tokens, untilMs) {
  const start = Date.now();
  let sent = 0;
  for (let s = 0; s < WARMUP_MAX_S && Date.now() + 1000 <= untilMs; s++) {
    const tick = start + s * 1000;
    const batch = [];
    for (let k = 0; k < WARMUP_RATE; k++) batch.push(warmUpRequest(tokens ? tokens[sent + k] : 'dry-run-dummy-token'));
    http.batch(batch);
    sent += WARMUP_RATE;
    const wait = tick + 1000 - Date.now();
    if (wait > 0) sleep(wait / 1000);
  }
  return { sent, seconds: (Date.now() - start) / 1000 };
}

export function setup() {
  const tokens = {
    pr: loginAll('pr', POP_ARRIVALS),
    pa: loginAll('pa', POP_ARRIVALS),
    warm: loginAll('c2warm', WARMUP_RATE * WARMUP_MAX_S),
    dry: ENV.DRY ? login(buyerEmail(0, 'pr')) : null,
  };
  const loginsS = (Date.now() - SPAWN_MS) / 1000;
  const warm = warmUp(tokens.warm, Infinity);
  plannedArrivals.add(2 * POP_ARRIVALS);
  const plan = {
    variant: VARIANT,
    measureS: MEASURE_S,
    popRatePerS: POP_RATE,
    arrivalsPerPop: POP_ARRIVALS,
    runnerFaultAtS: RUNNER_FAULT_AT_S,
    loginsS,
    warmUpS: warm.seconds,
    warmUpRequests: warm.sent,
    measureStartAfterSpawnS: (Date.now() - SPAWN_MS) / 1000,
    spawnMs: SPAWN_MS,
    initDelayMs: T_INIT - SPAWN_MS,
    atSRule: 'ceil(1.3 * loginsS) + 45',
    atSFromThisRun: Math.ceil(1.3 * loginsS) + 45,
    measureStart: new Date().toISOString(),
  };
  // Job log line for the operator (C/D: mark fault_start >= 30 s after this line).
  console.log(JSON.stringify(Object.assign({ message: 'c2 measure start' }, plan)));
  return { pr: tokens.pr, pa: tokens.pa, dry: tokens.dry, plan };
}

// ---- iterations ---------------------------------------------------------------------------------

function problemCode(res) {
  try {
    return res.json('code') || '';
  } catch (e) {
    return '';
  }
}

/** One buyer's request with its population's policy. Returns the last response. */
function attempt(pop, send) {
  const maxAttempts = pop === 'pr' ? MAX_ATTEMPTS : 1;
  let res = null;
  for (let a = 1; a <= maxAttempts; a++) {
    if (a > 1) {
      retries.add(1);
      sleep(RETRY_AFTER_S);
    }
    res = send(a);
    if (!isRetryable(res.status)) break;
  }
  return res;
}

function buyer(pop, data) {
  const i = exec.scenario.iterationInTest;
  const tags = measureTags({ pop });
  // k6 starts one extra iteration on the duration boundary (rate x duration + 1): not an arrival of the plan.
  if (i >= POP_ARRIVALS) return;
  const token = data.dry || data[pop][i];
  const body = { eventId: ENV.EVENT_ID, sectorId: ENV.SECTOR_ID, quantity };
  const key = uuid(); // one key per buyer, reused on every retry (same body)
  const res = attempt(pop, (a) => {
    const r = createOrder(token, body, key, tags, REQ_PARAMS);
    if (r.status === 409) {
      const code = problemCode(r);
      if (code === 'SOLD_OUT') soldOutAt.add(Date.now());
      if (a > 1) {
        if (code === 'ACTIVE_RESERVATION_EXISTS') self409Active.add(1);
        else if (code === 'IDEMPOTENCY_CONFLICT') self409Idem.add(1);
        else retry409Other.add(1);
      }
    }
    return r;
  });
  if (res.status !== 201) {
    if (res.status !== 409) gaveUp.add(1);
    return;
  }
  if (VARIANT === 'D' && i % PAY_EVERY === 0) pay(pop, token, res);
}

function pay(pop, token, created) {
  let orderId = '';
  try {
    orderId = created.json('orderId');
  } catch (e) {
    orderId = '';
  }
  if (!orderId) return;
  const key = uuid();
  const tags = measureTags({ pop: 'pi' });
  attempt(pop, () => {
    const h = headers(token, { 'Idempotency-Key': key, __pop: 'pi' });
    return http.post(`${ENV.BASE_URL}/api/v1/orders/${orderId}/payment-intents`, null, {
      headers: h,
      timeout: REQUEST_TIMEOUT,
      tags: Object.assign({ name: 'POST /api/v1/orders/{id}/payment-intents' }, tags, { idem: key, cid: h['X-Correlation-Id'] }),
    });
  });
}

export function pr(data) {
  buyer('pr', data);
}

export function pa(data) {
  buyer('pa', data);
}

export default function () {}

// buyers.ndjson for the oracle (orphans per population) + the run's plan; stdout keeps a one-line note.
export function handleSummary(data) {
  const lines = [];
  for (const pop of ['pr', 'pa']) for (let i = 0; i < POP_ARRIVALS; i++) lines.push(JSON.stringify({ email: buyerEmail(i, pop), pop }));
  const plan = (data && data.setup_data && data.setup_data.plan) || null;
  const dropped = data && data.metrics && data.metrics.dropped_iterations ? data.metrics.dropped_iterations.values.count : 0;
  const out = {};
  out[`${ENV.OUT_DIR}/buyers.ndjson`] = `${lines.join('\n')}\n`;
  out[`${ENV.OUT_DIR}/c2-plan.json`] = `${JSON.stringify(plan, null, 2)}\n`;
  out.stdout = `c2 ${VARIANT}: ${MEASURE_S} s x 2 populations x ${POP_RATE} it/s; dropped iterations ${dropped}\n`;
  return out;
}
