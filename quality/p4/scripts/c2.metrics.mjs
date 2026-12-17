// C2 extractor (tasks/juan-esteban.md §3; README §5). Measure ids of thresholds.json scenarios.C2: R1..R6.
// Facts only: no threshold literal here; lib/verdict.mjs applies thresholds.json (n/a for R5/R6 outside D).
//
// Inputs: series.ndjson (scenario=measure rows; pop pr | pa = POST /orders of the two populations, pi = D's
// payment intents; t = completion time, start = t - duration_ms), timeline.csv (first fault_start, first
// fault_end after it: job marks for A/B, operator p4-mark for C/D), oracle.json (orphans, consistency, psp),
// k6 summary (c2_* counters, dropped iterations), logs.ndjson (D: orders circuit_state + http.request lines).
//
// Readings (closest to the guide; also in the status):
// - "Error" of a request = status 0 (no answer / k6 timeout), 429 or 5xx (same class as C1.M4).
// - R1: oracle orphan seats (ACTIVE reservations without an order) of every population together, read
//   oracleDelayS after the script; per population in the detail. A 409 never counts as a served buyer.
// - R2: pre-fault p95 = POST /orders completed before fault_start (needs one full 10 s window of measured
//   load); an error counts as an unbounded latency in every p95 of R2 (a fast 5xx is not a recovery).
//   Recovery instant = max(first 2xx completed at/after fault_end, first tau >= max(fault_end,
//   fault_start + 10 s) whose window (tau - 10 s, tau] has p95 <= 2 x pre-fault p95); R2 = instant - fault_end.
//   Never recovered: R2 = observed span + 0.001 s (a lower bound) when the span after fault_end reaches the
//   scenario's oracleDelayS horizon, else null; sold out before the fault with no later 2xx: null.
// - R3: max duration of every measured request (POST /orders and D's payment intents) that overlaps
//   [fault_start, fault_end + R2] for EVERY variant (R2 null -> fault_end + 10 s; brief 71 item 7: requests delayed by
//   the backlog after the release count). detail.faultOnly = the old [fault_start, fault_end] window (diagnostic).
// - Validity gate (brief 71 items 1, 2, 4): R2 = R3 = null (rep INCOMPLETE, re-run, not counted) when there is no
//   VERIFIED fault (fault_error, 0 rows locked, 0 backends terminated, no platform mark for C/D), warm-up rows <
//   WARMUP_MIN_ROWS, measureToFaultS outside [MTF_MIN_S, MTF_MAX_S] (A/B; C/D: >= MTF_OPERATOR_MIN_S), or the sector
//   sold out before the fault (sellOutAt). The scenario thresholds stay in thresholds.json (verdict.mjs).
// - R4: max(0, oversell) + buyers with > 1 ACTIVE + PENDING_PAYMENT orders whose reservation is missing +
//   self-409 of pr retries (409 ACTIVE_RESERVATION_EXISTS or IDEMPOTENCY_CONFLICT on attempt >= 2, k6
//   counters). PENDING with a non-ACTIVE reservation is in the detail.
// - R5 (D): p95 of orders' own http.request latencyMs on /api/v1/orders/<id>/payment-intents for requests
//   that started while the payment-gateway circuit was OPEN (orders circuit_state log lines); null when the log
//   export is incomplete (run.logsIncomplete); `aborted` lines (status neither 2xx nor 4xx) reported (brief 71 item 9).
// - R6 (D): error ratio of POST /orders overlapping [fault_start, fault_end] + double charges of the PSP
//   journal (both >= 0, so R6 == 0 iff both are 0); both parts in the detail. Dropped iterations of the measure
//   scenarios count as errors (and as requests): an unserved arrival is a failed one (brief 71 item 11).
import path from 'node:path';
import { P4_DIR, populationOf, readJson, scenarioEntry } from '../lib/common.mjs';
import { droppedMeasureOf } from '../lib/metrics.mjs';

const ORDER_POPS = ['pr', 'pa'];
const PI_POP = 'pi';
const WINDOW_MS = 10_000; // C2.R2 metric: "10 s sliding p95"
// Validity gate of a rep (brief 71, not thresholds.json): warm-up 5 it/s x 30 s = 150 rows; the runner-injected fault
// (A/B) must fall 12..35 s into the measure (one full 10 s pre-fault window + margin .. 15 s planned + slack); the
// operator-timed fault (C/D) >= 30 s after "c2 measure start" (lead decision Thu 17).
export const WARMUP_MIN_ROWS = 150;
export const MTF_MIN_S = 12;
export const MTF_MAX_S = 35;
export const MTF_OPERATOR_MIN_S = 30;
const R3_DEFAULT_TAIL_MS = 10_000; // R3 window tail after fault_end when R2 is null (brief 71 item 7)
const ORDERS = 'aforo-orders';
const PI_ROUTE = /^\/api\/v1\/orders\/[^/]+\/payment-intents$/;

const isErr = (s) => s === 0 || s === 429 || s >= 500;
const is2xx = (s) => s >= 200 && s < 300;
const round = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 1000) / 1000 : v);
const iso = (ms) => (Number.isFinite(ms) ? new Date(ms).toISOString() : null);

/** p95 that keeps +Infinity (errors) in the ranking; same index rule as lib/common.mjs percentile. */
function p95inf(values) {
  const v = values.filter((x) => !Number.isNaN(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  return v[Math.min(v.length - 1, Math.max(0, Math.ceil(0.95 * v.length) - 1))];
}
const p95 = (values) => {
  const v = p95inf(values.filter(Number.isFinite));
  return v === null ? null : round(v);
};
const latency = (r) => (isErr(r.status) ? Infinity : r.duration_ms);

function summaries(summary) {
  return Array.isArray(summary) ? summary : summary ? [summary] : [];
}
const counter = (summary, name) => summaries(summary).reduce((a, s) => a + (s?.metrics?.[name]?.count ?? 0), 0);

/**
 * First fault_start and the first fault_end after it, or null. `unverified` = why the fault is not a verified one
 * (brief 71 item 4): a fault_error mark, an injector that exited non-zero, 0 rows locked, 0 backends terminated.
 */
export function faultMarks(timeline, oracle = null) {
  const parse = (d) => {
    try {
      return d ? JSON.parse(d) : {};
    } catch {
      return {};
    }
  };
  const err = timeline.find((e) => e.event === 'fault_error');
  const fs = timeline.find((e) => e.event === 'fault_start');
  const opStart = timeline.find((e) => e.event === 'operator_fault_start');
  if (!fs)
    return {
      none: err
        ? `fault_error: ${parse(err.detail).error ?? 'injector failed'} (the fault was not applied)`
        : opStart
          ? 'fault not verified on the platform (no revision transition / payment_retry line found for the operator mark)'
          : 'no fault_start mark in timeline.csv',
    };
  const fe = timeline.find((e) => e.event === 'fault_end' && String(e.t) >= String(fs.t));
  const detail = { ...parse(fs.detail), ...parse(fe?.detail) };
  const injectorExit = oracle?.fault && typeof oracle.fault.code === 'number' ? oracle.fault.code : null;
  let unverified = null;
  if (err) unverified = `fault_error: ${parse(err.detail).error ?? 'injector failed'}`;
  else if (injectorExit !== null && injectorExit !== 0) unverified = `injector exited ${injectorExit}`;
  else if (detail.rows === 0) unverified = 'FLT-01 locked 0 rows (no-op fault)';
  else if (detail.terminated === 0) unverified = 'FLT-02 terminated 0 backends (no-op fault)';
  return {
    start: Date.parse(fs.t),
    end: fe ? Date.parse(fe.t) : null,
    startSource: fs.source,
    endSource: fe?.source ?? null,
    detail,
    unverified,
  };
}

/** Per population: buyers (Idempotency-Key groups), final outcome, attempts. */
function outcomes(rows) {
  const byKey = new Map();
  for (const r of rows) {
    const k = `${r.pop}|${r.idem}`;
    if (!byKey.has(k)) byKey.set(k, []);
    byKey.get(k).push(r);
  }
  const out = {};
  for (const list of byKey.values()) {
    list.sort((a, b) => a.end - b.end);
    const pop = list[0].pop;
    const last = list.at(-1);
    const o = (out[pop] ??= { buyers: 0, final2xx: 0, final409: 0, finalError: 0, finalOther: 0, retried: 0, maxAttempts: 0, retryThen409: 0 });
    o.buyers++;
    if (is2xx(last.status)) o.final2xx++;
    else if (last.status === 409) o.final409++;
    else if (isErr(last.status)) o.finalError++;
    else o.finalOther++;
    if (list.length > 1) o.retried++;
    if (list.length > 1 && last.status === 409) o.retryThen409++;
    o.maxAttempts = Math.max(o.maxAttempts, list.length);
  }
  return out;
}

function byStatus(rows) {
  const out = {};
  for (const r of rows) out[r.status] = (out[r.status] ?? 0) + 1;
  return out;
}

/** R2: { value, detail }. */
function recovery(orders, f, horizonS, consistency, sellOutAt = null) {
  const pre = orders.filter((r) => r.end < f.start);
  const preFrom = pre.length ? Math.min(...pre.map((r) => r.start)) : null;
  const preSpanMs = preFrom === null ? 0 : f.start - preFrom;
  const detail = { preFaultRequests: pre.length, preFaultSpanS: round(preSpanMs / 1000) };
  if (preSpanMs < WINDOW_MS) return { value: null, detail: { ...detail, cause: 'no full 10 s window of measured load before fault_start' } };
  const preP95 = p95inf(pre.map(latency));
  detail.preFaultP95Ms = round(preP95);
  if (!Number.isFinite(preP95)) return { value: null, detail: { ...detail, cause: 'pre-fault p95 unbounded (> 5 % errors before the fault)' } };
  const target = 2 * preP95;
  detail.recoveredP95TargetMs = round(target);
  detail.sellOutAt = iso(sellOutAt);

  const sorted = [...orders].sort((a, b) => a.end - b.end);
  const lastEnd = sorted.length ? sorted.at(-1).end : f.end;
  const first2xx = sorted.find((r) => r.end >= f.end && is2xx(r.status))?.end ?? null;
  const from = Math.max(f.end, f.start + WINDOW_MS);
  const candidates = [from, ...sorted.filter((r) => r.end > from).map((r) => r.end)];
  let tau = null;
  let windowP95 = null;
  for (const c of candidates) {
    const w = sorted.filter((r) => r.end > c - WINDOW_MS && r.end <= c);
    if (!w.length) continue;
    const v = p95inf(w.map(latency));
    if (v <= target) {
      tau = c;
      windowP95 = v;
      break;
    }
  }
  Object.assign(detail, { first2xxAfterFaultEnd: iso(first2xx), windowRecoveredAt: iso(tau), windowP95Ms: round(windowP95) });
  detail.tau = iso(tau);
  if (first2xx !== null && tau !== null) {
    const instant = Math.max(first2xx, tau);
    // brief 71 item 12: after the sell-out every answer is a 409 and is not comparable with the mixed pre-fault p95
    if (sellOutAt !== null && instant >= sellOutAt)
      return { value: null, detail: { ...detail, recovered: true, cause: `recovery instant ${iso(instant)} is not before the sell-out ${iso(sellOutAt)} (409-only answers are not a recovery)` } };
    return { value: round((instant - f.end) / 1000), detail: { ...detail, recovered: true } };
  }

  const last2xx = [...sorted].reverse().find((r) => is2xx(r.status))?.end ?? null;
  const soldOut = (consistency?.perSector ?? []).some((s) => s.reserved >= s.capacity);
  if (first2xx === null && soldOut && (last2xx === null || last2xx < f.start))
    return { value: null, detail: { ...detail, recovered: false, cause: 'sector sold out before the fault: no 2xx is possible after fault_end' } };
  const observedS = (lastEnd - f.end) / 1000;
  detail.recovered = false;
  detail.observedAfterFaultEndS = round(observedS);
  if (observedS >= horizonS) return { value: round(observedS + 0.001), detail: { ...detail, lowerBound: true } };
  return { value: null, detail: { ...detail, cause: `not recovered and observed only ${round(observedS)} s after fault_end (< oracleDelayS ${horizonS} s)` } };
}

function logLines(logs) {
  return logs.map((e) => ({ ts: Date.parse(e.timestamp ?? e.jsonPayload?.time ?? ''), p: e.jsonPayload ?? {} }));
}

/** R5: orders' payment-intent latency for requests started while the circuit was OPEN. */
function openCircuitLatency(logs) {
  const lines = logLines(logs);
  const transitions = lines
    .filter((l) => (l.p.event === 'circuit_state' || l.p.message === 'circuit_state') && Number.isFinite(l.ts))
    .sort((a, b) => a.ts - b.ts);
  const intervals = [];
  for (let i = 0; i < transitions.length; i++)
    if (transitions[i].p.to === 'OPEN') intervals.push({ from: transitions[i].ts, to: transitions.slice(i + 1).find((t) => t.p.to !== 'OPEN')?.ts ?? Infinity });
  const pis = lines.filter((l) => l.p.message === 'http.request' && l.p.service === ORDERS && PI_ROUTE.test(String(l.p.route)) && Number.isFinite(l.ts));
  // brief 71 item 9: an aborted request is logged on `close` with a status that is neither 2xx nor 4xx (C1 class)
  const aborted = pis.filter((l) => !(Number(l.p.status) >= 200 && Number(l.p.status) < 500));
  const inOpen = pis.filter((l) => {
    const start = l.ts - Number(l.p.latencyMs);
    return intervals.some((iv) => start >= iv.from && start < iv.to);
  });
  return {
    value: inOpen.length ? p95(inOpen.map((l) => Number(l.p.latencyMs))) : null,
    detail: {
      stat: 'p95 ms, orders http.request latencyMs, payment intents started with the circuit OPEN',
      openIntervals: intervals.map((iv) => ({ from: iso(iv.from), to: iso(iv.to) })),
      transitions: transitions.map((t) => ({ t: iso(t.ts), from: t.p.from, to: t.p.to })),
      paymentIntentLines: pis.length,
      aborted: { lines: aborted.length, byStatus: byStatus(aborted.map((l) => ({ status: Number(l.p.status) }))) },
      inOpen: inOpen.length,
      inOpenByStatus: byStatus(inOpen.map((l) => ({ status: Number(l.p.status) }))),
      ...(inOpen.length ? {} : { cause: intervals.length ? 'no payment intent started while the circuit was OPEN' : 'no circuit_state OPEN line in logs.ndjson' }),
    },
  };
}

export function extract({ summary, series, oracle, timeline = [], logs = [], run = {}, dropped: droppedFiles = [] }) {
  const variant = String(run.variant ?? '').toUpperCase();
  let entry = {};
  try {
    entry = scenarioEntry(readJson(path.join(P4_DIR, 'scenarios.json')), 'c2', variant);
  } catch {
    entry = {};
  }
  const measured = series
    .filter((r) => r.scenario === 'measure')
    .map((r) => ({ ...r, end: Date.parse(r.t), start: Date.parse(r.t) - r.duration_ms }));
  const orders = measured.filter((r) => ORDER_POPS.includes(r.pop));
  const pis = measured.filter((r) => r.pop === PI_POP);
  const warm = series.filter((r) => r.scenario === 'warm_up');
  const droppedAll = summaries(summary).reduce((a, s) => a + (s?.metrics?.dropped_iterations?.count ?? 0), 0);
  // measure scenarios only (dropped*.json by k6 scenario name); the k6 summary total when the runner wrote none
  const dropped = droppedMeasureOf(droppedFiles) ?? droppedAll;
  const consistency = oracle?.consistency ?? null;
  const f = faultMarks(timeline, oracle);
  const runnerInjected = Boolean(entry.fault?.id);
  const ends = measured.map((r) => r.end);
  const starts = measured.map((r) => r.start);
  const window = measured.length ? { from: iso(Math.min(...starts)), to: iso(Math.max(...ends)) } : null;
  const lastEnd = ends.length ? Math.max(...ends) : null;
  const ttlMs = Number(entry.seed?.ttlSec ?? 480) * 1000;

  const sellOutMs = summaries(summary).map((s) => s?.metrics?.c2_sold_out_at_ms?.min).filter((x) => Number.isFinite(x));
  const sellOutAt = sellOutMs.length ? Math.min(...sellOutMs) : null; // first 409 SOLD_OUT of the measure
  const warmupRows = warm.length;
  const measureToFaultS = f.start !== undefined && window ? round((f.start - Date.parse(window.from)) / 1000) : null;

  // ---- fault validity (brief 71 items 1, 2, 4): why R2 / R3 cannot be computed, or null
  let noFault = f.none ?? f.unverified ?? (f.end === null ? 'no fault_end mark after fault_start in timeline.csv' : null);
  if (!noFault) {
    if (warmupRows < WARMUP_MIN_ROWS) noFault = `warm-up incomplete: ${warmupRows} rows < ${WARMUP_MIN_ROWS}`;
    else if (runnerInjected && !(measureToFaultS >= MTF_MIN_S && measureToFaultS <= MTF_MAX_S))
      noFault = `measureToFaultS ${measureToFaultS} outside [${MTF_MIN_S}, ${MTF_MAX_S}] (fault not at the planned point of the measure)`;
    else if (!runnerInjected && !(measureToFaultS >= MTF_OPERATOR_MIN_S))
      noFault = `measureToFaultS ${measureToFaultS} < ${MTF_OPERATOR_MIN_S} (operator fault before 30 s of measured load)`;
    else if (sellOutAt !== null && sellOutAt < f.start) noFault = `sector sold out before the fault (sellOutAt ${iso(sellOutAt)} < fault_start ${iso(f.start)})`;
  }
  const gateDetail = { warmupRows, measureToFaultS, sellOutAt: iso(sellOutAt) };
  const instantaneous = entry.fault?.id === 'FLT-02' || f.detail?.instantaneous === true;

  // R1: read at script end + oracleDelayS (not fault_end + 60 s); valid only before the earliest orphan expires
  const orph = oracle?.orphans;
  let R1;
  if (!orph) R1 = { value: null, detail: { cause: 'oracle.json has no orphans' } };
  else {
    const readMs = Date.parse(orph.t);
    const earliest = orph.earliestExpiresAt ? Date.parse(orph.earliestExpiresAt) : null;
    const firstStart = window ? Date.parse(window.from) : null;
    const detail = {
      perPopulation: orph.perPopulation,
      reservations: orph.reservations,
      readAt: orph.t,
      readAfterFaultEndS: f.end ? round((readMs - f.end) / 1000) : null,
      readAfterLastRequestS: lastEnd ? round((readMs - lastEnd) / 1000) : null,
      earliestOrphanExpiresAt: orph.earliestExpiresAt ?? null,
    };
    let cause = null;
    if (earliest !== null && readMs >= earliest) cause = `read at ${orph.t} is not before the earliest orphan's expires_at ${orph.earliestExpiresAt}`;
    else if (firstStart !== null && readMs - firstStart >= ttlMs) cause = `read ${round((readMs - firstStart) / 1000)} s after the first measured request >= reservation TTL ${ttlMs / 1000} s: early orphans may have expired`;
    R1 = cause ? { value: null, detail: { ...detail, cause } } : { value: orph.seats, detail };
  }

  // R2
  const R2 = noFault ? { value: null, detail: { cause: noFault, ...gateDetail } } : recovery(orders, f, Number(entry.oracleDelayS ?? 60), consistency, sellOutAt);
  Object.assign(R2.detail, gateDetail);

  // R3: [fault_start, fault_end + R2] for every variant (R2 null -> fault_end + 10 s); old window in detail.faultOnly
  let R3;
  if (noFault) R3 = { value: null, detail: { cause: noFault, ...gateDetail } };
  else if (!window || f.start < Date.parse(window.from)) R3 = { value: null, detail: { cause: 'fault_start before the first measured request: the fault was not under measured load', ...gateDetail } };
  else {
    const tailMs = typeof R2.value === 'number' ? R2.value * 1000 : R3_DEFAULT_TAIL_MS;
    const wEnd = f.end + tailMs;
    const overlapping = (to) => measured.filter((r) => r.start <= to && r.end >= f.start);
    const during = overlapping(wEnd);
    const faultOnly = overlapping(f.end);
    const maxOf = (rows) => (rows.length ? round(Math.max(...rows.map((r) => r.duration_ms)) / 1000) : null);
    R3 = {
      value: maxOf(during),
      detail: {
        stat: 'max s, k6 entry duration, requests overlapping the fault window',
        window: { from: iso(f.start), to: iso(wEnd), rule: `[fault_start, fault_end + ${typeof R2.value === 'number' ? 'R2' : '10 s (R2 null)'}]` },
        requests: during.length,
        maxByPop: Object.fromEntries([...ORDER_POPS, PI_POP].map((p) => [p, maxOf(during.filter((r) => r.pop === p))])),
        byStatus: byStatus(during),
        faultOnly: { window: { from: iso(f.start), to: iso(f.end) }, value: maxOf(faultOnly), requests: faultOnly.length, diagnosticOnly: true },
        ...gateDetail,
        ...(during.length ? {} : { cause: 'no measured request overlaps the fault window' }),
      },
    };
  }

  // R4
  const selfActive = counter(summary, 'c2_self_409_active_reservation');
  const selfIdem = counter(summary, 'c2_self_409_idempotency');
  const R4 =
    consistency && summaries(summary).length
      ? {
          value:
            Math.max(0, consistency.oversell ?? 0) + consistency.buyersWithMultipleActive + consistency.pendingWithoutReservation + selfActive + selfIdem,
          detail: {
            oversellRaw: consistency.oversell,
            buyersWithMultipleActive: consistency.buyersWithMultipleActive,
            pendingWithoutReservation: consistency.pendingWithoutReservation,
            pendingWithInactiveReservation: consistency.pendingWithInactiveReservation,
            selfConflictPr: { activeReservationExists: selfActive, idempotencyConflict: selfIdem, other409OnRetry: counter(summary, 'c2_retry_409_other') },
            reservationsByStatus: consistency.reservationsByStatus,
            ordersByStatus: consistency.ordersByStatus,
          },
        }
      : { value: null, detail: { cause: consistency ? 'k6 summary missing (self-409 counters)' : 'oracle.json has no consistency' } };

  const out = { R1, R2, R3, R4 };

  if (variant === 'D') {
    if (run.logsIncomplete === true) out.R5 = { value: null, detail: { cause: 'logsIncomplete: the Cloud Logging export did not stabilise (R5 reads orders log latencies)', paymentIntentLinesNotComputed: true } };
    else {
      out.R5 = openCircuitLatency(logs);
      out.R5.detail.k6PaymentIntentRows = pis.length;
    }
    const psp = oracle?.psp;
    if (noFault || !psp) out.R6 = { value: null, detail: { cause: noFault ?? 'oracle.json has no psp journal' } };
    else {
      const during = orders.filter((r) => r.start <= f.end && r.end >= f.start);
      const errors = during.filter((r) => isErr(r.status)).length;
      // an unserved arrival (dropped iteration) is a failed request: counted in errors and in requests
      const total = during.length + dropped;
      const ratio = total ? (errors + dropped) / total : null;
      out.R6 =
        ratio === null
          ? { value: null, detail: { cause: 'no POST /orders overlaps the fault window', doubleCharges: psp.doubleCharges } }
          : { value: ratio + psp.doubleCharges, detail: { errorRatio: ratio, errors, droppedIterations: dropped, requests: during.length, byStatus: byStatus(during), doubleCharges: psp.doubleCharges, payments: psp.payments?.length ?? null } };
    }
  }

  const mismatched = measured.filter((r) => populationOf(r.cid, [...ORDER_POPS, PI_POP]) !== r.pop).length;
  Object.assign(out, {
    requests: { orders: orders.length, paymentIntents: pis.length, byPop: Object.fromEntries([...ORDER_POPS, PI_POP].map((p) => [p, byStatus(measured.filter((r) => r.pop === p))])) },
    outcomes: outcomes([...orders, ...pis]),
    retries: counter(summary, 'c2_retries'),
    gaveUp: counter(summary, 'c2_gave_up'),
    dropped_iterations: dropped,
    cidPopulationMismatch: mismatched,
    window,
    sellOutAt: iso(sellOutAt),
    fault: f.start !== undefined ? { start: iso(f.start), end: iso(f.end), startSource: f.startSource, endSource: f.endSource, instantaneous, measureToFaultS, verified: !f.unverified, ...(f.unverified ? { unverified: f.unverified } : {}) } : { none: f.none },
    warmUp: { requests: warmupRows, from: warm.length ? warm[0].t : null, to: warm.length ? warm.at(-1).t : null },
    p95_orders_all_ms: p95(orders.filter((r) => !isErr(r.status)).map((r) => r.duration_ms)),
  });
  return out;
}
