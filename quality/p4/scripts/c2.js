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
// CALIBRATION=1: same shape against GET /health/live (validity.calibration).
import http from 'k6/http';
import exec from 'k6/execution';
import { sleep } from 'k6';
import { Counter } from 'k6/metrics';
import { buyerEmail, calibrationProbe, createOrder, ENV, headers, login, measureTags, uuid, warmupTags } from '../lib/k6/aforo.js';

const T_INIT = Date.now(); // ~ process start (the runner starts the fault timer right before spawning k6)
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
// Ambiguity (guide: fault "at t = 30 s with purchase load running", after warm-up; runner: fault.atS counts
// from the k6 spawn, before setup and warm-up): for the runner-injected faults (A, B) the warm-up is cut so
// the measured load starts PRE_FAULT_S before atS (pre-fault p95 of C2.R2 needs one full 10 s window + margin);
// C/D keep the full 30 s warm-up and the operator marks the fault >= 30 s after the "c2 measure start" log line.
const PRE_FAULT_S = 15;

const self409Active = new Counter('c2_self_409_active_reservation'); // pr retry -> 409 ACTIVE_RESERVATION_EXISTS
const self409Idem = new Counter('c2_self_409_idempotency'); // pr retry -> 409 IDEMPOTENCY_CONFLICT
const retry409Other = new Counter('c2_retry_409_other'); // pr retry -> 409 with another code (reported)
const retries = new Counter('c2_retries');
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
    preAllocatedVUs: 100,
    maxVUs: POP_ARRIVALS,
    gracefulStop: '190s', // in-flight retries finish: 3 attempts x k6's default 60 s request timeout + 2 x 2 s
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

const quantity = 1; // one seat per buyer: keeps the 2,000-seat sale open longest under 20 it/s (guide: no quantity for C2)

function warmUpRequest(token) {
  const idem = uuid();
  const h = headers(token, { 'Idempotency-Key': idem, __pop: 'warm' });
  const eventId = ENV.WARMUP_EVENT_ID || (ENV.DRY ? ENV.EVENT_ID : '');
  const sectorId = ENV.WARMUP_SECTOR_ID || (ENV.DRY ? ENV.SECTOR_ID : '');
  if (!eventId || !sectorId) throw new Error('c2: WARMUP_EVENT_ID / WARMUP_SECTOR_ID missing (scenarios.json warmup: true)');
  if (ENV.CALIBRATION)
    return { method: 'GET', url: `${ENV.BASE_URL}/health/live`, params: { headers: headers(null, { __pop: 'warm' }), tags: Object.assign({ name: 'GET /health/live' }, warmupTags({ pop: 'warm' }), { idem: '', cid: h['X-Correlation-Id'] }) } };
  return {
    method: 'POST',
    url: `${ENV.BASE_URL}/api/v1/orders`,
    body: JSON.stringify({ eventId, sectorId, quantity }),
    params: { headers: h, tags: Object.assign({ name: 'POST /api/v1/orders' }, warmupTags({ pop: 'warm' }), { idem, cid: h['X-Correlation-Id'] }) },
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
  const loginsS = (Date.now() - T_INIT) / 1000;
  // A/B: warm-up ends PRE_FAULT_S before the runner's fault (clock = k6 spawn ~ T_INIT); C/D: full warm-up.
  const untilMs = RUNNER_FAULT_AT_S === null ? Infinity : T_INIT + (RUNNER_FAULT_AT_S - PRE_FAULT_S) * 1000;
  const warm = warmUp(tokens.warm, untilMs);
  const plan = {
    variant: VARIANT,
    measureS: MEASURE_S,
    popRatePerS: POP_RATE,
    arrivalsPerPop: POP_ARRIVALS,
    runnerFaultAtS: RUNNER_FAULT_AT_S,
    loginsS,
    warmUpS: warm.seconds,
    warmUpRequests: warm.sent,
    measureStartAfterSpawnS: (Date.now() - T_INIT) / 1000,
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
  if (ENV.CALIBRATION) return calibrationProbe(tags);
  // k6 starts one extra iteration on the duration boundary (rate x duration + 1): not an arrival of the plan.
  if (i >= POP_ARRIVALS) return;
  const token = data.dry || data[pop][i];
  const body = { eventId: ENV.EVENT_ID, sectorId: ENV.SECTOR_ID, quantity };
  const key = uuid(); // one key per buyer, reused on every retry (same body)
  const res = attempt(pop, (a) => {
    const r = createOrder(token, body, key, tags);
    if (a > 1 && r.status === 409) {
      const code = problemCode(r);
      if (code === 'ACTIVE_RESERVATION_EXISTS') self409Active.add(1);
      else if (code === 'IDEMPOTENCY_CONFLICT') self409Idem.add(1);
      else retry409Other.add(1);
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
