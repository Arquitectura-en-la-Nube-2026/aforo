#!/usr/bin/env node
// C3 — arrival wave at the opening (E-01), tasks/cristian.md §2. Node 24 SSE client (not k6), one process per Cloud Run
// job task (job aforo-p4-runner-c3, 30 tasks x 100 buyers), started by lib/runner.mjs with the common env of README §5.
// Variants (scenarios.json c3): BASE 50 arrivals/s x 60 s = 3,000 buyers (E-01 literal) · FLASH 180/s for 1,800 buyers
// then 24/s for 1,200 (limit-seeking) · GATE the IP rate-limit gate smoke (30 s, `gate.buyersPerTask` buyers per task).
//
// Stimulus (open model; arrivals never wait for earlier buyers): every buyer of the task is scheduled at a fixed instant
// counted from T0; the shape of the whole wave is divided over scenarios.json `tasks` shards (task k takes the phase
// k/tasks of the inter-arrival time, so the shards interleave into the aggregate rate). One distinct buyer per arrival:
//   POST /api/v1/queue/{eventId}/join  ->  GET /api/v1/queue/{eventId}/stream (SSE) until `event: admitted` (max 120 s
//   since the join). ONE attempt, no retry: a buyer that does not receive `admitted` is a not-admitted buyer (S3). After a
//   stream cut BEFORE `admitted` the buyer re-joins once (diagnostic only: "does re-join keep the position"); that
//   re-join never rescues the buyer for S3.
// T0 = the event's salesOpensAt (GET /api/v1/events/{id}); logins (outside the measure, sequential, paced, so as not to
// scale the gateway before the wave) start immediately; the wave never starts before T0 and never before its logins end.
// Recovery probes (S4, task 0 only): after the nominal end of the arrivals, one NEW buyer every PROBE_EVERY_S until one
// completes join + stream + admitted without error; the probes are series rows of scenario `recovery`, never of `measure`.
//
// The rate limiter and the queue admission are never bypassed or adapted: no X-Forwarded-For, no pass headers, no retries
// on 429/5xx. Gate (b) (the limiter raised by Terraform during C3) is the operator's declared exception, not the script's.
// Tokens, queue passes (`passToken`) and bodies are never logged or written; response bodies are only parsed for `code`.
//
// Output (OUT_DIR, one directory per task; lib/runner.mjs suffixes the names with -<task> when it copies to the evidence):
//   series.ndjson   README §4 fields { t, scenario, pop, status, duration_ms, cid, idem } + extras per row kind:
//     pop=join     status/duration_ms of the join (status 0 = no answer), timeoutMs, answeredBy (app|platform|none), code
//     pop=stream   status = HTTP status of the stream open (0 = never opened), duration_ms = request -> headers, lifeMs
//                  (headers -> close), close (admitted|eof|error|timeout|open_rejected|open_error), answeredBy, code
//     pop=rejoin   the diagnostic re-join (status, state, position)
//     pop=buyer    ONE per arrival: outcome admitted|not_admitted, phase, cause, tJoinMs, tStreamOpenMs, tAdmittedMs,
//                  lagMs (start - scheduled), position first/last, rejoin { kept }, admittedOnJoin
//     pop=probe, probe-join, probe-stream   S4 probes (scenario recovery), same fields as the buyer rows
//   k6-summary.json  the shape lib/runner.mjs and lib/metrics.mjs read from a k6 run (p4_planned_arrivals,
//                  dropped_iterations) + `c3` (plan and facts of this task). Name kept so the runner's in-job calibration
//                  judge (lib/runner.mjs) works unchanged.
// CALIBRATION=1: the same arrival shape against GET /health/live (join and "stream" are two GETs), no logins, no probes,
//   no wait for the opening. It cannot hold an SSE stream, so memory per stream is measured by the peak memory of the
//   generator (generator.json) in the r0 run (DEVIATIONS).
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { correlationHex, correlationId, correlationPrefix } from '../lib/common.mjs';

const E = process.env;
const BASE_URL = (E.BASE_URL || 'http://localhost:4010').replace(/\/+$/, '');
const RUN_ID = E.RUN_ID || 'local-dry';
const PREFIX = E.CORRELATION_PREFIX || correlationPrefix(RUN_ID);
const HEX = E.CORRELATION_HEX || correlationHex(PREFIX);
const EVENT_ID = E.EVENT_ID || '8f1b2c3d-0000-4000-8000-000000000001';
const VARIANT = String(E.VARIANT || 'BASE').toUpperCase();
const TASK = Number(E.TASK_INDEX || 0);
const TASK_COUNT = Number(E.TASK_COUNT || 1);
const CAL = E.CALIBRATION === '1';
const DRY = E.DRY === '1';
const OUT = E.OUT_DIR || '/tmp';
const SCENARIOS_FILE = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../scenarios.json');

// Stimulus constants of the guide (not thresholds): the maximum wait of a buyer, request timeouts (explicit, > the 15 s
// gateway timeout, brief 69 item 11), login pacing, probe cadence.
const MAX_WAIT_MS = 120_000; // "until admitted (max 120 s)"
const JOIN_TIMEOUT_MS = 20_000;
const LOGIN_TIMEOUT_MS = 20_000;
const LOGIN_PACE_MS = 100; // sequential per task: <= 30 concurrent logins in the whole job (< the gateway's 80 slots)
const WAVE_MARGIN_MS = 5_000; // after the logins end / T0 in DRY
const PROBE_EVERY_MS = 2_000;
const PROBE_WINDOW_MS = 120_000;
export const SHAPES = {
  BASE: [{ ratePerS: 50, buyers: 3000 }],
  FLASH: [
    { ratePerS: 180, buyers: 1800 },
    { ratePerS: 24, buyers: 1200 },
  ],
};

const sleep = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)));
const iso = (ms) => new Date(ms).toISOString();
const log = (message, extra = {}) => console.log(JSON.stringify({ severity: 'INFO', message, runId: RUN_ID, task: TASK, ...extra }));

// ---- plan ---------------------------------------------------------------------------------------------------------

/** scenarios.json c3 entry of the variant ('*' merged with it), read from the bundle (single source of the run shape). */
function entryOf() {
  const reg = JSON.parse(readFileSync(SCENARIOS_FILE, 'utf8')).c3;
  const key = Object.keys(reg).find((k) => !k.startsWith('_') && k.toUpperCase() === VARIANT);
  if (!key) throw new Error(`c3: unknown VARIANT ${VARIANT}`);
  return { ...(reg['*'] ?? {}), ...reg[key] };
}

/** Per-task arrival offsets (ms from T0): the task's share of every phase of the wave. */
export function planOffsets({ phases, shards, task }) {
  const offsets = [];
  let phaseStartMs = 0;
  for (const p of phases) {
    const buyers = p.buyers / shards;
    if (!Number.isInteger(buyers)) throw new Error(`c3: ${p.buyers} buyers do not split into ${shards} tasks`);
    const spacingMs = (1000 * shards) / p.ratePerS; // one task's inter-arrival time
    for (let i = 0; i < buyers; i++) offsets.push(Math.round(phaseStartMs + (i + task / shards) * spacingMs));
    phaseStartMs += (1000 * p.buyers) / p.ratePerS;
  }
  return { offsets, nominalEndMs: phaseStartMs };
}

function shapeOf(entry) {
  if (VARIANT === 'GATE') {
    const perTask = Number(entry.gate?.buyersPerTask);
    if (!(perTask > 0) || !(Number(entry.durationS) > 0)) throw new Error('c3: GATE needs scenarios.json gate.buyersPerTask and durationS');
    const total = perTask * entry.tasks;
    return [{ ratePerS: total / Number(entry.durationS), buyers: total }];
  }
  if (!SHAPES[VARIANT]) throw new Error(`c3: no shape for VARIANT ${VARIANT}`);
  return SHAPES[VARIANT];
}

// ---- rows ---------------------------------------------------------------------------------------------------------

const SERIES = path.join(OUT, 'series.ndjson');
const row = (r) => appendFileSync(SERIES, `${JSON.stringify(r)}\n`);
const cidOf = (pop) => correlationId(HEX, pop);
const emailOf = (n, pop) => `${PREFIX}-${pop}-${n}@p4.aforo.test`.toLowerCase();

// ---- HTTP ---------------------------------------------------------------------------------------------------------

const auth = (token, cid) => ({ 'X-Correlation-Id': cid, ...(token ? { Authorization: `Bearer ${token}` } : {}) });

/** What a non-2xx answer is: the app (problem+json with a `code`) or the platform (Google frontend: no problem+json). */
async function classifyAnswer(res) {
  const type = String(res.headers.get('content-type') ?? '');
  if (!type.includes('application/problem+json')) {
    try {
      await res.body?.cancel();
    } catch {
      /* ignore */
    }
    return { answeredBy: 'platform', code: null };
  }
  let code = null;
  try {
    const body = await res.json();
    code = typeof body?.code === 'string' ? body.code : null;
  } catch {
    /* ignore */
  }
  return { answeredBy: 'app', code };
}

async function login(email, cid) {
  const res = await fetch(`${BASE_URL}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Correlation-Id': cid },
    body: JSON.stringify({ email, displayName: email.split('@')[0].slice(0, 80) }),
    signal: AbortSignal.timeout(LOGIN_TIMEOUT_MS),
  });
  if (res.status !== 200) throw new Error(`login failed for a buyer: HTTP ${res.status}`);
  const token = (await res.json())?.accessToken;
  if (!token) throw new Error('login returned no accessToken');
  return token;
}

async function loginAll(emails) {
  if (DRY || CAL) return emails.map(() => 'dry-run-dummy-token'); // calibration: no logins (GET /health/live needs none)
  const tokens = [];
  for (const email of emails) {
    const cid = cidOf('login');
    try {
      tokens.push(await login(email, cid));
    } catch {
      tokens.push(await login(email, cid)); // one retry; a second failure aborts the task (no partial buyer set)
    }
    await sleep(LOGIN_PACE_MS);
  }
  return tokens;
}

/** POST join -> { status, ms, answeredBy, code, state, position, admitted } (status 0 = no answer within the timeout). */
async function join(token, pop) {
  const cid = cidOf(pop);
  const start = Date.now();
  const out = { cid, start, status: 0, answeredBy: 'none', code: null, state: null, position: null };
  try {
    const res = await fetch(CAL ? `${BASE_URL}/health/live` : `${BASE_URL}/api/v1/queue/${EVENT_ID}/join`, {
      method: CAL ? 'GET' : 'POST',
      headers: auth(token, cid),
      signal: AbortSignal.timeout(JOIN_TIMEOUT_MS),
    });
    out.status = res.status;
    if (res.status === 201 || (CAL && res.status === 200)) {
      out.answeredBy = 'app';
      if (!CAL) {
        const body = await res.json().catch(() => ({}));
        out.state = typeof body.state === 'string' ? body.state : null;
        out.position = Number.isInteger(body.position) ? body.position : null;
      } else await res.body?.cancel();
    } else Object.assign(out, await classifyAnswer(res));
  } catch {
    /* status stays 0: no answer (network error or the explicit timeout) */
  }
  out.ms = Date.now() - start;
  out.end = start + out.ms;
  return out;
}

/**
 * SSE parser: feed(chunk) calls onEvent(name, data) per complete event (terminated by a blank line, as in the SSE spec);
 * flush() dispatches an unterminated last block (used ONLY with DRY=1: Prism's example body has no trailing blank line).
 * Comments (keep-alives) are ignored.
 */
export function sseParser(onEvent) {
  let buffer = '';
  const dispatch = (block) => {
    let name = 'message';
    const data = [];
    for (const line of block.split('\n')) {
      if (line.startsWith(':')) continue;
      if (line.startsWith('event:')) name = line.slice(6).trim();
      else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
    }
    if (data.length || name !== 'message') onEvent(name, data.join('\n'));
  };
  const feed = (chunk) => {
    buffer += chunk.replace(/\r\n/g, '\n');
    let i;
    while ((i = buffer.indexOf('\n\n')) >= 0) {
      const block = buffer.slice(0, i);
      buffer = buffer.slice(i + 2);
      dispatch(block);
    }
  };
  feed.flush = () => {
    if (buffer.trim()) dispatch(buffer);
    buffer = '';
  };
  return feed;
}

/** GET stream until `event: admitted` or the deadline. Never records the pass. */
async function stream(token, pop, deadlineMs) {
  const cid = cidOf(pop);
  const start = Date.now();
  const out = { cid, start, status: 0, openMs: null, answeredBy: 'none', code: null, close: 'open_error', admitted: false, position: null, lifeMs: null };
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), Math.max(1, deadlineMs - start));
  let res;
  try {
    res = await fetch(CAL ? `${BASE_URL}/health/live` : `${BASE_URL}/api/v1/queue/${EVENT_ID}/stream`, {
      headers: { ...auth(token, cid), Accept: 'text/event-stream' },
      signal: ac.signal,
    });
  } catch {
    clearTimeout(timer);
    out.close = ac.signal.aborted ? 'timeout' : 'open_error';
    out.end = Date.now();
    return out;
  }
  out.status = res.status;
  out.openMs = Date.now() - start;
  const openedAt = Date.now();
  if (CAL) {
    clearTimeout(timer);
    await res.body?.cancel().catch(() => {});
    Object.assign(out, { answeredBy: 'app', close: 'admitted', admitted: true, lifeMs: 0, end: Date.now() });
    return out;
  }
  if (res.status !== 200) {
    Object.assign(out, await classifyAnswer(res));
    clearTimeout(timer);
    out.close = 'open_rejected';
    out.end = Date.now();
    return out;
  }
  out.answeredBy = 'app';
  out.close = 'eof';
  const decoder = new TextDecoder();
  const feed = sseParser((name, data) => {
    if (name !== 'admitted' && name !== 'position') return;
    let body = null;
    try {
      body = JSON.parse(data);
    } catch {
      /* not JSON: ignored */
    }
    if (Number.isInteger(body?.position)) out.position = body.position;
    // contract: `event: admitted` carries state ADMITTED and a passToken (only its presence is checked; never stored)
    if (name === 'admitted') {
      out.admitted = body?.state === 'ADMITTED' && typeof body?.passToken === 'string' && body.passToken.length > 0;
      out.close = out.admitted ? 'admitted' : 'bad_admitted';
      out.admittedAt = Date.now();
    }
  });
  try {
    for await (const chunk of res.body) {
      feed(decoder.decode(chunk, { stream: true }));
      if (out.close === 'admitted' || out.close === 'bad_admitted') break;
    }
  } catch {
    if (out.close !== 'admitted') out.close = ac.signal.aborted ? 'timeout' : 'error';
  }
  if (DRY && out.close === 'eof') feed.flush();
  clearTimeout(timer);
  if (out.close === 'eof' && ac.signal.aborted) out.close = 'timeout';
  ac.abort(); // the client closes the stream after `admitted` (contract)
  out.lifeMs = Date.now() - openedAt;
  out.end = Date.now();
  return out;
}

// ---- buyer --------------------------------------------------------------------------------------------------------

/** Why a buyer did not receive `admitted`: { phase, cause } with the S3 breakdown of thresholds.json. */
export function causeOf(phase, r) {
  if (r.status === 0 || r.close === 'open_error') return { phase, cause: 'never_opens' };
  if (r.status === 429) return { phase, cause: r.answeredBy === 'app' ? `app_429${r.code ? `_${r.code}` : ''}` : 'platform_429' };
  if (r.status === 503) return { phase, cause: 'http_503' };
  if (r.status >= 500) return { phase, cause: 'http_5xx' };
  if (r.status >= 400) return { phase, cause: `http_4xx${r.code ? `_${r.code}` : `_${r.status}`}` };
  if (r.close === 'timeout') return { phase, cause: 'timeout_120s' };
  if (r.close === 'bad_admitted') return { phase, cause: 'bad_admitted' };
  return { phase, cause: 'stream_cut' }; // eof | error before `admitted`
}

/** One buyer: join -> stream -> (diagnostic re-join after a cut). Writes its rows; returns the buyer record. */
async function runBuyer({ id, token, scheduledMs, popBase, scenario }) {
  const startedMs = Date.now();
  const deadline = startedMs + MAX_WAIT_MS;
  const rec = { buyer: id, outcome: 'not_admitted', phase: null, cause: null, tJoinMs: startedMs, lagMs: startedMs - scheduledMs, admittedOnJoin: false };
  const tag = (pop, r, extra) => ({ t: iso(r.end), scenario, pop: popBase ? `${popBase}-${pop}` : pop, status: r.status, duration_ms: r.ms ?? r.openMs ?? 0, cid: r.cid, idem: '', buyer: id, ...extra });
  const j = await join(token, 'b');
  row(tag('join', j, { timeoutMs: JOIN_TIMEOUT_MS, answeredBy: j.answeredBy, code: j.code }));
  rec.firstPosition = j.position;
  rec.admittedOnJoin = j.state === 'ADMITTED';
  if (j.status !== 201 && !(CAL && j.status === 200)) {
    Object.assign(rec, causeOf('join', j));
  } else {
    const s = await stream(token, 'b', deadline);
    row(tag('stream', s, { duration_ms: s.openMs ?? s.end - s.start, lifeMs: s.lifeMs, close: s.close, answeredBy: s.answeredBy, code: s.code }));
    rec.tStreamOpenMs = s.status === 200 ? s.start + (s.openMs ?? 0) : null;
    rec.lastPosition = s.position ?? j.position;
    if (s.admitted) {
      rec.outcome = 'admitted';
      rec.tAdmittedMs = s.admittedAt ?? s.end;
    } else {
      Object.assign(rec, causeOf('stream', s));
      if (!CAL && popBase === '' && (s.close === 'eof' || s.close === 'error')) {
        // diagnostic only: does a re-join keep the position (natural idempotency, queue contract)?
        const r = await join(token, 'b');
        row(tag('rejoin', r, { answeredBy: r.answeredBy, code: r.code, state: r.state, position: r.position }));
        const prev = rec.lastPosition ?? rec.firstPosition;
        rec.rejoin = { status: r.status, state: r.state, position: r.position, previousPosition: prev, kept: r.status === 201 && (r.state === 'ADMITTED' || (prev !== null && r.position === prev)) };
      }
    }
  }
  const endMs = Date.now();
  rec.tEndMs = endMs;
  row({
    t: iso(endMs),
    scenario,
    pop: popBase ? popBase : 'buyer',
    status: rec.outcome === 'admitted' ? 200 : 0,
    duration_ms: (rec.tAdmittedMs ?? endMs) - rec.tJoinMs,
    cid: j.cid,
    idem: '',
    ...rec,
  });
  return rec;
}

// ---- main ---------------------------------------------------------------------------------------------------------

async function opensAt() {
  if (DRY || CAL) return null;
  let last = '';
  for (let i = 0; i < 3; i++) {
    try {
      const res = await fetch(`${BASE_URL}/api/v1/events/${EVENT_ID}`, { headers: { 'X-Correlation-Id': cidOf('event') }, signal: AbortSignal.timeout(JOIN_TIMEOUT_MS) });
      last = `HTTP ${res.status}`;
      const ms = res.ok ? Date.parse((await res.json())?.salesOpensAt ?? '') : NaN;
      if (Number.isFinite(ms)) return ms;
    } catch (error) {
      last = error.message;
    }
    await sleep(2000);
  }
  throw new Error(`c3: cannot read salesOpensAt of the event (${last}); the wave must not start before the opening`);
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  writeFileSync(SERIES, '');
  const entry = entryOf();
  const shards = Number(entry.tasks);
  if (TASK_COUNT !== shards && !DRY) throw new Error(`c3: TASK_COUNT ${TASK_COUNT} != scenarios.json tasks ${shards}: arrivals are never lowered`);
  if (TASK >= shards) {
    log('c3: this task has no shard (DRY with more tasks than shards)');
    return writeFileSync(path.join(OUT, 'k6-summary.json'), JSON.stringify({ metrics: { p4_planned_arrivals: { count: 0 }, dropped_iterations: { count: 0 } }, c3: { shard: false } }));
  }
  const { offsets, nominalEndMs } = planOffsets({ phases: shapeOf(entry), shards, task: TASK });
  const probesHere = TASK === 0 && !CAL && VARIANT !== 'GATE';
  const probeCount = probesHere ? Math.floor(PROBE_WINDOW_MS / PROBE_EVERY_MS) : 0;

  const loginsStart = Date.now();
  const buyerN = (i) => TASK * offsets.length + i;
  const emails = offsets.map((_, i) => emailOf(buyerN(i), 'b'));
  const probeEmails = Array.from({ length: probeCount }, (_, k) => emailOf(k, 'probe'));
  const tokens = await loginAll([...emails, ...probeEmails]);
  const loginsMs = Date.now() - loginsStart;
  const openingMs = await opensAt();
  // T0: the opening; never earlier than the end of this task's logins (+ a margin). All tasks share the same opening.
  const earliest = Date.now() + WAVE_MARGIN_MS;
  const t0 = Math.max(openingMs ?? 0, earliest);
  const lateStartS = openingMs === null ? null : Math.max(0, (t0 - openingMs) / 1000);
  log('c3 wave start', { variant: VARIANT, planned: offsets.length, t0: iso(t0), salesOpensAt: openingMs === null ? null : iso(openingMs), lateStartS, loginsS: loginsMs / 1000, calibration: CAL });

  const buyers = [];
  let unserved = 0;
  const running = offsets.map((offset, i) =>
    sleep(t0 + offset - Date.now()).then(() =>
      runBuyer({ id: `t${TASK}-b${i}`, token: tokens[i], scheduledMs: t0 + offset, popBase: '', scenario: 'measure' }).then(
        (rec) => buyers.push(rec),
        (error) => {
          unserved++; // a generator error is an unserved arrival (never silently dropped)
          log('c3 buyer error', { buyer: `t${TASK}-b${i}`, error: String(error.message).slice(0, 120) });
        },
      ),
    ),
  );

  // S4 probes (task 0): after the nominal end of the arrivals, until one probe completes without error
  const probes = [];
  let recovered = false;
  const probeRun = (async () => {
    for (let k = 0; k < probeCount && !recovered; k++) {
      await sleep(t0 + nominalEndMs + k * PROBE_EVERY_MS - Date.now());
      if (recovered) break;
      probes.push(
        runBuyer({ id: `t${TASK}-p${k}`, token: tokens[offsets.length + k], scheduledMs: t0 + nominalEndMs + k * PROBE_EVERY_MS, popBase: 'probe', scenario: 'recovery' }).then((rec) => {
          if (rec.outcome === 'admitted') recovered = true;
          return rec;
        }),
      );
    }
    return Promise.all(probes);
  })();

  await Promise.all(running);
  const probeRecs = await probeRun;
  const lags = buyers.map((b) => b.lagMs).sort((a, b) => a - b);
  const arrivalSpacingMs = offsets.length > 1 ? Math.min(...offsets.slice(1).map((o, i) => o - offsets[i]).filter((d) => d > 0)) : 0;
  const c3 = {
    variant: VARIANT,
    calibration: CAL,
    shards,
    task: TASK,
    planned: offsets.length,
    t0: iso(t0),
    nominalEndMs,
    salesOpensAt: openingMs === null ? null : iso(openingMs),
    lateStartS,
    loginsStart: iso(loginsStart),
    loginsS: loginsMs / 1000,
    firstArrivalMs: buyers.length ? Math.min(...buyers.map((b) => b.tJoinMs)) : null,
    lastArrivalMs: buyers.length ? Math.max(...buyers.map((b) => b.tJoinMs)) : null,
    arrivalSpacingMs,
    lateArrivals: lags.filter((l) => l > arrivalSpacingMs).length, // started later than one inter-arrival time (reported)
    maxLagMs: lags.length ? lags.at(-1) : null,
    probes: { launched: probeRecs.length, admitted: probeRecs.filter((p) => p.outcome === 'admitted').length },
  };
  writeFileSync(
    path.join(OUT, 'k6-summary.json'),
    JSON.stringify({ metrics: { p4_planned_arrivals: { count: offsets.length }, dropped_iterations: { count: unserved } }, c3 }, null, 2),
  );
  log('c3 task end', { admitted: buyers.filter((b) => b.outcome === 'admitted').length, buyers: buyers.length, unserved, probes: c3.probes });
}

if (process.argv[1] && import.meta.url === new URL(`file://${path.resolve(process.argv[1])}`).href)
  main().catch((error) => {
    console.error(JSON.stringify({ severity: 'ERROR', message: 'c3 failed', runId: RUN_ID, task: TASK, error: String(error.stack || error.message) }));
    process.exit(1);
  });
