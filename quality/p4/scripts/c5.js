// C5 — deployability under load: the probe (tasks/cristian.md §3, tasks/david.md §5). k6 0.55.0, open workload.
// One variant (thresholds.json C5._variants "*": VARIANT=X). The stimulus is the OPERATOR's: during the measure,
// `make deploy SERVICE=orders` (rollout, 0 -> 100 % in one step) and then the rollback
// `gcloud run services update-traffic aforo-orders --to-revisions <prev>=100`, each marked with
// marks (rollout pair first, rollback pair second; DEVIATIONS.md §9, review 32 in §15): `make p4-mark EVENT=deploy_start`
// right before `make deploy` (the D2 baseline ends 10 s before it), `shift_start` from the "Shift traffic" step timestamp
// (scripts/c5.shift.mjs), `revision_100` when the new revision serves 100 %; the rollback is ONE chained command
// (RUNBOOK "C5 operator procedure"). This script only produces the realistic purchase load the guide specifies:
//   open 10 it/s for scenarios.json c5 durationS, as three k6 scenarios = exact 70/20/10 mix:
//     order   7 it/s  POST /api/v1/orders, one distinct buyer per arrival (real reservation attempt), quantity 1
//     get     2 it/s  GET /api/v1/orders/{id} by the order's owner (the UI's order poll)
//     events  1 it/s  GET /api/v1/events (public catalog list)
//   after warm_up 5 it/s x 30 s POST /orders on the warm-up event (thresholds.json validity.warmUp).
// The request class is the series `pop` tag (order | get | events); the series has no route field (README §4).
// One attempt per arrival: no client retry (a retry would hide a failed request from D1).
// maxVUs >= arrivals of every k6 scenario (a dropped iteration is an unserved arrival, counted in D1).
// No thresholds here: expected values live only in thresholds.json (lib/verdict.mjs).
// CALIBRATION=1: same shape against GET /health/live (validity.calibration).
//
// Readings (closest to the guide; also in the status):
// - GET /orders/{id} targets: k6 VUs of different scenarios share no memory, so the get scenario polls the
//   orders created by the warm-up (real orders of real buyers, each read with its owner's token), not the
//   orders of the measured POSTs. setup() aborts the run if the warm-up created no order (nothing to poll).
// - quantity 1 per buyer (the guide gives none; keeps 2,000 seats open longest at 7 it/s).
// - Open risk, not changed here: with the guide's 2,000 seats (scenarios.json c5 seed) 7 POST/s sell the
//   sector out ~286 s into the measure until TTL expiries (480 s) release seats; POST /orders then answers
//   409 SOLD_OUT, and a window with no 201 leaves C5.D2 without a value (MISSING). Resolved: seed capacity 7000
//   (>= 7 x 900 x 1.1, DEVIATIONS section 14).
// - DRY only: DRY_MEASURE_S shortens the measure and DRY_EVENTS_BASE_URL points GET /events at a second
//   Prism (catalog); both are ignored unless DRY=1, so a live run always uses scenarios.json durationS.
import http from 'k6/http';
import exec from 'k6/execution';
import { sleep } from 'k6';
import { Counter } from 'k6/metrics';
import { buyerEmail, calibrationProbe, createOrder, ENV, get, headers, login, measureTags, uuid, warmupTags } from '../lib/k6/aforo.js';

const VARIANT = String(ENV.VARIANT || 'X').toUpperCase();

// scenarios.json is the single source of the run shape (durationS): read, never duplicated.
const REGISTRY = JSON.parse(open('../scenarios.json')).c5;
const variantKey = Object.keys(REGISTRY).find((k) => !k.startsWith('_') && k.toUpperCase() === VARIANT);
const ENTRY = Object.assign({}, REGISTRY['*'], variantKey ? REGISTRY[variantKey] : {});
const MEASURE_S = ENV.DRY && Number(__ENV.DRY_MEASURE_S) > 0 ? Number(__ENV.DRY_MEASURE_S) : Number(ENTRY.durationS);
if (!(MEASURE_S > 0)) throw new Error('c5: scenarios.json c5 durationS missing');
const EVENTS_BASE_URL = ENV.DRY && __ENV.DRY_EVENTS_BASE_URL ? __ENV.DRY_EVENTS_BASE_URL.replace(/\/+$/, '') : ENV.BASE_URL;

// Guide: "open 10 it/s (70 % POST /orders with a real reservation, 20 % GET /orders/{id}, 10 % GET /events)".
const MIX = { order: 7, get: 2, events: 1 };
const WARMUP_RATE = 5;
const WARMUP_S = 30; // thresholds.json validity.warmUp: 5 it/s x 30 s
const quantity = 1;
const REQUEST_TIMEOUT = '20s'; // explicit, > the 15 s gateway timeout (brief 71 item 5.3)
const GRACEFUL_STOP = '25s'; // > REQUEST_TIMEOUT, same as C1/C2 (DEVIATIONS section 10)
const REQ_PARAMS = { timeout: REQUEST_TIMEOUT };

const noTarget = new Counter('c5_get_without_target'); // get arrival with no order to read (should stay 0)

// ---- k6 scenarios -------------------------------------------------------------------------------

// k6 scenario name = series class (pop); exec = the iteration function below.
const EXEC = { order: 'postOrder', get: 'pollOrder', events: 'listEvents' };

function rateScenario(name) {
  const rate = MIX[name];
  return {
    executor: 'constant-arrival-rate',
    exec: EXEC[name],
    rate,
    timeUnit: '1s',
    duration: `${MEASURE_S}s`,
    startTime: '0s',
    preAllocatedVUs: Math.min(600, rate * MEASURE_S), // brief 71 item 5.3: no VU init mid-rollout (capped at arrivals)
    maxVUs: rate * MEASURE_S, // = total arrivals of the scenario
    gracefulStop: GRACEFUL_STOP,
    tags: { scenario: 'measure' },
  };
}

export const options = {
  scenarios: { order: rateScenario('order'), get: rateScenario('get'), events: rateScenario('events') },
  setupTimeout: '900s',
  summaryTrendStats: ['avg', 'min', 'med', 'max', 'p(90)', 'p(95)', 'p(99)'],
};

const ORDER_ARRIVALS = MIX.order * MEASURE_S;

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

function warmUpRequest(token) {
  const idem = uuid();
  const h = headers(token, { 'Idempotency-Key': idem, __pop: 'warm' });
  const eventId = ENV.WARMUP_EVENT_ID || (ENV.DRY ? ENV.EVENT_ID : '');
  const sectorId = ENV.WARMUP_SECTOR_ID || (ENV.DRY ? ENV.SECTOR_ID : '');
  if (!eventId || !sectorId) throw new Error('c5: WARMUP_EVENT_ID / WARMUP_SECTOR_ID missing (scenarios.json warmup: true)');
  if (ENV.CALIBRATION)
    return { method: 'GET', url: `${ENV.BASE_URL}/health/live`, params: { headers: headers(null, { __pop: 'warm' }), timeout: REQUEST_TIMEOUT, tags: Object.assign({ name: 'GET /health/live' }, warmupTags({ pop: 'warm' }), { idem: '', cid: h['X-Correlation-Id'] }) } };
  return {
    method: 'POST',
    url: `${ENV.BASE_URL}/api/v1/orders`,
    body: JSON.stringify({ eventId, sectorId, quantity }),
    params: { headers: h, timeout: REQUEST_TIMEOUT, tags: Object.assign({ name: 'POST /api/v1/orders' }, warmupTags({ pop: 'warm' }), { idem, cid: h['X-Correlation-Id'] }) },
  };
}

/** 5 it/s x 30 s on the warm-up event, one distinct buyer per request; returns the created orders. */
function warmUp(tokens) {
  const start = Date.now();
  const created = [];
  for (let s = 0; s < WARMUP_S; s++) {
    const tick = start + s * 1000;
    const batchTokens = [];
    for (let k = 0; k < WARMUP_RATE; k++) batchTokens.push(tokens ? tokens[s * WARMUP_RATE + k] : 'dry-run-dummy-token');
    const res = http.batch(batchTokens.map((t) => warmUpRequest(t)));
    res.forEach((r, k) => {
      if (r.status !== 201) return;
      let orderId = '';
      try {
        orderId = r.json('orderId');
      } catch (e) {
        orderId = '';
      }
      if (orderId) created.push({ t: batchTokens[k], o: orderId });
    });
    const wait = tick + 1000 - Date.now();
    if (wait > 0) sleep(wait / 1000);
  }
  return { created, seconds: (Date.now() - start) / 1000, sent: WARMUP_S * WARMUP_RATE };
}

export function setup() {
  const t0 = Date.now();
  const tokens = {
    order: loginAll('order', ORDER_ARRIVALS),
    warm: loginAll('c5warm', WARMUP_RATE * WARMUP_S),
    dry: ENV.DRY ? login(buyerEmail(0, 'order')) : null,
  };
  const loginsS = (Date.now() - t0) / 1000;
  const warm = warmUp(tokens.warm);
  if (!ENV.CALIBRATION && warm.created.length === 0)
    throw new Error('c5: the warm-up created no order: GET /api/v1/orders/{id} has no target (environment not ready)');
  const measureStartMs = Date.now();
  const plan = {
    variant: VARIANT,
    measureS: MEASURE_S,
    mixPerS: MIX,
    arrivals: { order: MIX.order * MEASURE_S, get: MIX.get * MEASURE_S, events: MIX.events * MEASURE_S },
    loginsS,
    warmUpS: warm.seconds,
    warmUpRequests: warm.sent,
    warmUpOrdersCreated: warm.created.length,
    measureStart: new Date(measureStartMs).toISOString(),
    measureEnd: new Date(measureStartMs + MEASURE_S * 1000).toISOString(),
  };
  // Job log line for the operator: rollout shift_start well after measureStart (pre-change baseline) and the
  // rollback's revision_100 + 60 s before measureEnd (both D1 windows must be covered by load).
  console.log(JSON.stringify(Object.assign({ message: 'c5 measure start' }, plan)));
  return { order: tokens.order, dry: tokens.dry, pool: warm.created, plan };
}

// ---- iterations ---------------------------------------------------------------------------------

export function postOrder(data) {
  const tags = measureTags({ pop: 'order' });
  const i = exec.scenario.iterationInTest;
  // k6 starts one extra iteration on the duration boundary (rate x duration + 1): not an arrival of the plan.
  if (i >= ORDER_ARRIVALS) return;
  if (ENV.CALIBRATION) return calibrationProbe(tags);
  const token = data.dry || data.order[i];
  createOrder(token, { eventId: ENV.EVENT_ID, sectorId: ENV.SECTOR_ID, quantity }, uuid(), tags, REQ_PARAMS);
}

export function pollOrder(data) {
  const tags = measureTags({ pop: 'get' });
  if (exec.scenario.iterationInTest >= MIX.get * MEASURE_S) return;
  if (ENV.CALIBRATION) return calibrationProbe(tags);
  const pool = data.pool || [];
  if (!pool.length) {
    noTarget.add(1);
    return;
  }
  const target = pool[Math.floor(Math.random() * pool.length)];
  getOrder(target, tags);
}

function getOrder(target, tags) {
  const h = headers(target.t, { __pop: tags.pop });
  return http.get(`${ENV.BASE_URL}/api/v1/orders/${target.o}`, {
    headers: h,
    timeout: REQUEST_TIMEOUT,
    tags: Object.assign({ name: 'GET /api/v1/orders/{id}' }, tags, { idem: '', cid: h['X-Correlation-Id'] }),
  });
}

export function listEvents() {
  const tags = measureTags({ pop: 'events' });
  if (exec.scenario.iterationInTest >= MIX.events * MEASURE_S) return;
  if (ENV.CALIBRATION) return calibrationProbe(tags);
  if (EVENTS_BASE_URL === ENV.BASE_URL) return get('/api/v1/events', null, tags, 'GET /api/v1/events', REQ_PARAMS);
  const h = headers(null, { __pop: tags.pop });
  return http.get(`${EVENTS_BASE_URL}/api/v1/events`, {
    headers: h,
    timeout: REQUEST_TIMEOUT,
    tags: Object.assign({ name: 'GET /api/v1/events' }, tags, { idem: '', cid: h['X-Correlation-Id'] }),
  });
}

export default function () {}

export function handleSummary(data) {
  const plan = (data && data.setup_data && data.setup_data.plan) || null;
  const dropped = data && data.metrics && data.metrics.dropped_iterations ? data.metrics.dropped_iterations.values.count : 0;
  const out = {};
  out[`${ENV.OUT_DIR}/c5-plan.json`] = `${JSON.stringify(plan, null, 2)}\n`;
  out.stdout = `c5 ${VARIANT}: ${MEASURE_S} s x 10 it/s (order ${MIX.order}, get ${MIX.get}, events ${MIX.events}); dropped iterations ${dropped}\n`;
  return out;
}
