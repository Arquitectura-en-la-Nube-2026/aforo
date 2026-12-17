// k6 helpers of the P4 base (README §5). k6 0.55.0. No thresholds here: expected values live only
// in quality/p4/thresholds.json and are applied by lib/verdict.mjs after the run.
//
// Tags on every request: scenario (measure | warm_up), pop, idem, cid. The runner normalises the k6
// CSV (http_req_duration rows) into series.ndjson with exactly the fields of README §4.
// Never log tokens or queue passes.
import http from 'k6/http';
import crypto from 'k6/crypto';

const E = __ENV;
const LOGIN_TIMEOUT = '20s'; // explicit (> the 15 s gateway timeout): no login hangs for k6's default 60 s

export const ENV = {
  BASE_URL: (E.BASE_URL || 'http://localhost:4010').replace(/\/+$/, ''),
  RUN_ID: E.RUN_ID || 'local-dry',
  CORRELATION_PREFIX: E.CORRELATION_PREFIX || `p4-${E.RUN_ID || 'local-dry'}`,
  EVENT_ID: E.EVENT_ID || '8f1b2c3d-0000-4000-8000-000000000002',
  SECTOR_ID: E.SECTOR_ID || 'a2a2a2a2-0000-4000-8000-000000000001',
  SECTOR_CAPACITY: Number(E.SECTOR_CAPACITY || 0),
  WARMUP_EVENT_ID: E.WARMUP_EVENT_ID || '',
  WARMUP_SECTOR_ID: E.WARMUP_SECTOR_ID || '',
  VARIANT: E.VARIANT || '',
  PHASE: E.PHASE || '',
  REP: E.REP || '',
  TASK_INDEX: Number(E.TASK_INDEX || 0),
  TASK_COUNT: Number(E.TASK_COUNT || 1),
  CALIBRATION: E.CALIBRATION === '1',
  DRY: E.DRY === '1',
  OUT_DIR: E.OUT_DIR || '/tmp',
  // Set by lib/runner.mjs right before k6 is spawned (the instant the fault timer is anchored to); 0 when absent.
  P4_SPAWN_MS: Number(E.P4_SPAWN_MS || 0),
};

// See lib/common.mjs: services accept only UUID v4 correlation ids, so the run and the population
// are encoded in the first two groups of a v4 UUID.
const CORRELATION_HEX = E.CORRELATION_HEX || crypto.sha256(ENV.CORRELATION_PREFIX, 'hex').slice(0, 8);
const popHexCache = {};
function popHex(pop) {
  if (!pop) return '0000';
  if (!popHexCache[pop]) popHexCache[pop] = crypto.sha256(`pop|${pop}`, 'hex').slice(0, 4);
  return popHexCache[pop];
}

function randomHex(n) {
  const bytes = new Uint8Array(crypto.randomBytes(Math.ceil(n / 2)));
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += (bytes[i] < 16 ? '0' : '') + bytes[i].toString(16);
  return s.slice(0, n);
}

/** Random UUID v4. */
export function uuid() {
  const h = randomHex(32);
  const variant = ((parseInt(h[16], 16) & 0x3) | 0x8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** Correlation id of this run (UUID v4: <run hex8>-<pop hex4>-4xxx-yxxx-xxxxxxxxxxxx). */
export function correlationId(pop) {
  const h = randomHex(19);
  const variant = ((parseInt(h[3], 16) & 0x3) | 0x8).toString(16);
  return `${CORRELATION_HEX}-${popHex(pop)}-4${h.slice(0, 3)}-${variant}${h.slice(4, 7)}-${h.slice(7, 19)}`;
}

/** Tags of a measured request. */
export function measureTags(extra = {}) {
  return Object.assign({ scenario: 'measure', pop: '' }, extra);
}

/** Tags of a warm-up request (excluded from every measure). */
export function warmupTags(extra = {}) {
  return Object.assign({ scenario: 'warm_up', pop: '' }, extra);
}

/**
 * Request headers: JSON, bearer token if any, X-Correlation-Id of this run, X-Queue-Pass placeholder
 * (forwarded, never verified: D-07). `extra` may override any of them (e.g. a real pass).
 */
export function headers(token, extra = {}) {
  const h = {
    'Content-Type': 'application/json',
    'X-Correlation-Id': correlationId(extra.__pop),
    'X-Queue-Pass': 'p4-placeholder-pass',
  };
  if (token) h.Authorization = `Bearer ${token}`;
  for (const k of Object.keys(extra)) if (k !== '__pop') h[k] = extra[k];
  return h;
}

/** Buyer email of this run: one identity per buyer (login is simulated, D-06). */
export function buyerEmail(n, pop = 'b') {
  return `${ENV.CORRELATION_PREFIX}-${pop}-${n}@p4.aforo.test`.toLowerCase();
}

/**
 * Simulated login (D-06) -> access token. With DRY=1 it returns a fixed dummy token WITHOUT any
 * HTTP call (Prism of orders/queue does not serve /api/v1/auth/login). Call it in setup(), outside
 * the measure.
 */
export function login(email) {
  if (ENV.DRY) return 'dry-run-dummy-token';
  const res = http.post(
    `${ENV.BASE_URL}/api/v1/auth/login`,
    JSON.stringify({ email, displayName: email.split('@')[0].slice(0, 80) }),
    { headers: headers(null), tags: { scenario: 'setup', name: 'login' }, timeout: LOGIN_TIMEOUT },
  );
  if (res.status !== 200) throw new Error(`login failed for a buyer: HTTP ${res.status}`);
  return res.json('accessToken');
}

/**
 * POST /api/v1/orders with an Idempotency-Key. `tags` should come from measureTags()/warmupTags()
 * and may carry `pop`; the request is tagged with idem and cid for the series.
 */
export function createOrder(token, body, key, tags = measureTags(), params = {}) {
  const idem = key || uuid();
  const h = headers(token, { 'Idempotency-Key': idem, __pop: tags.pop });
  // `params` adds request params (e.g. an explicit timeout); headers and tags are always the ones above.
  return http.post(`${ENV.BASE_URL}/api/v1/orders`, JSON.stringify(body), Object.assign({}, params, {
    headers: h,
    tags: Object.assign({ name: 'POST /api/v1/orders' }, tags, { idem, cid: h['X-Correlation-Id'] }),
  }));
}

/** GET with the run's headers and series tags (e.g. /health/live, /api/v1/events). */
export function get(path, token, tags = measureTags(), name = undefined, params = {}) {
  const h = headers(token, { __pop: tags.pop });
  return http.get(`${ENV.BASE_URL}${path}`, Object.assign({}, params, {
    headers: h,
    tags: Object.assign({ name: name || `GET ${path}` }, tags, { idem: '', cid: h['X-Correlation-Id'] }),
  }));
}

/** CALIBRATION=1: the same shape against GET /health/live of the gateway (validity.calibration). */
export function calibrationProbe(tags = measureTags()) {
  return get('/health/live', null, tags, 'GET /health/live');
}
