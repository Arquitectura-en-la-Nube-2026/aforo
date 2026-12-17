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
// - R3: max duration of every measured request (POST /orders and D's payment intents) that overlaps the
//   fault window: [fault_start, fault_end]; FLT-02 (instantaneous) [fault_start, fault_start + R2]
//   (R2 null -> up to the last measured request).
// - R4: max(0, oversell) + buyers with > 1 ACTIVE + PENDING_PAYMENT orders whose reservation is missing +
//   self-409 of pr retries (409 ACTIVE_RESERVATION_EXISTS or IDEMPOTENCY_CONFLICT on attempt >= 2, k6
//   counters). PENDING with a non-ACTIVE reservation is in the detail.
// - R5 (D): p95 of orders' own http.request latencyMs on /api/v1/orders/<id>/payment-intents for requests
//   that started while the payment-gateway circuit was OPEN (orders circuit_state log lines).
// - R6 (D): error ratio of POST /orders overlapping [fault_start, fault_end] + double charges of the PSP
//   journal (both >= 0, so R6 == 0 iff both are 0); both parts in the detail.
import path from 'node:path';
import { P4_DIR, populationOf, readJson, scenarioEntry } from '../lib/common.mjs';

const ORDER_POPS = ['pr', 'pa'];
const PI_POP = 'pi';
const WINDOW_MS = 10_000; // C2.R2 metric: "10 s sliding p95"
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

function faultMarks(timeline) {
  const parse = (d) => {
    try {
      return d ? JSON.parse(d) : {};
    } catch {
      return {};
    }
  };
  const fs = timeline.find((e) => e.event === 'fault_start');
  if (!fs) return null;
  const fe = timeline.find((e) => e.event === 'fault_end' && String(e.t) >= String(fs.t));
  return {
    start: Date.parse(fs.t),
    end: fe ? Date.parse(fe.t) : null,
    startSource: fs.source,
    endSource: fe?.source ?? null,
    detail: { ...parse(fs.detail), ...parse(fe?.detail) },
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
function recovery(orders, f, horizonS, consistency) {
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
  if (first2xx !== null && tau !== null) return { value: round((Math.max(first2xx, tau) - f.end) / 1000), detail: { ...detail, recovered: true } };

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
      inOpen: inOpen.length,
      inOpenByStatus: byStatus(inOpen.map((l) => ({ status: Number(l.p.status) }))),
      ...(inOpen.length ? {} : { cause: intervals.length ? 'no payment intent started while the circuit was OPEN' : 'no circuit_state OPEN line in logs.ndjson' }),
    },
  };
}

export function extract({ summary, series, oracle, timeline = [], logs = [], run = {} }) {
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
  const dropped = summaries(summary).reduce((a, s) => a + (s?.metrics?.dropped_iterations?.count ?? 0), 0);
  const consistency = oracle?.consistency ?? null;
  const f = faultMarks(timeline);
  const noFault = !f ? 'no fault_start mark in timeline.csv' : f.end === null ? 'no fault_end mark after fault_start in timeline.csv' : null;
  const instantaneous = entry.fault?.id === 'FLT-02' || f?.detail?.instantaneous === true;
  const ends = measured.map((r) => r.end);
  const starts = measured.map((r) => r.start);
  const window = measured.length ? { from: iso(Math.min(...starts)), to: iso(Math.max(...ends)) } : null;
  const lastEnd = ends.length ? Math.max(...ends) : null;

  // R1
  const orph = oracle?.orphans;
  const R1 = {
    value: orph ? orph.seats : null,
    detail: orph
      ? { perPopulation: orph.perPopulation, reservations: orph.reservations, readAt: orph.t, readAfterFaultEndS: f?.end ? round((Date.parse(orph.t) - f.end) / 1000) : null }
      : { cause: 'oracle.json has no orphans' },
  };

  // R2
  const R2 = noFault ? { value: null, detail: { cause: noFault } } : recovery(orders, f, Number(entry.oracleDelayS ?? 60), consistency);

  // R3
  let R3;
  if (noFault) R3 = { value: null, detail: { cause: noFault } };
  else if (!window || f.start < Date.parse(window.from)) R3 = { value: null, detail: { cause: 'fault_start before the first measured request: the fault was not under measured load' } };
  else {
    const wEnd = instantaneous ? (typeof R2.value === 'number' ? f.start + R2.value * 1000 : lastEnd) : f.end;
    const during = measured.filter((r) => r.start <= wEnd && r.end >= f.start);
    const maxOf = (rows) => (rows.length ? round(Math.max(...rows.map((r) => r.duration_ms)) / 1000) : null);
    R3 = {
      value: maxOf(during),
      detail: {
        stat: 'max s, k6 entry duration, requests overlapping the fault window',
        window: { from: iso(f.start), to: iso(wEnd), rule: instantaneous ? 'FLT-02: [fault_start, fault_start + R2]' : '[fault_start, fault_end]' },
        requests: during.length,
        maxByPop: Object.fromEntries([...ORDER_POPS, PI_POP].map((p) => [p, maxOf(during.filter((r) => r.pop === p))])),
        byStatus: byStatus(during),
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
    out.R5 = openCircuitLatency(logs);
    const psp = oracle?.psp;
    if (noFault || !psp) out.R6 = { value: null, detail: { cause: noFault ?? 'oracle.json has no psp journal' } };
    else {
      const during = orders.filter((r) => r.start <= f.end && r.end >= f.start);
      const errors = during.filter((r) => isErr(r.status)).length;
      const ratio = during.length ? errors / during.length : null;
      out.R6 =
        ratio === null
          ? { value: null, detail: { cause: 'no POST /orders overlaps the fault window', doubleCharges: psp.doubleCharges } }
          : { value: ratio + psp.doubleCharges, detail: { errorRatio: ratio, errors, requests: during.length, byStatus: byStatus(during), doubleCharges: psp.doubleCharges, payments: psp.payments?.length ?? null } };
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
    fault: f ? { start: iso(f.start), end: iso(f.end), startSource: f.startSource, endSource: f.endSource, instantaneous, measureToFaultS: window ? round((f.start - Date.parse(window.from)) / 1000) : null } : null,
    warmUp: { requests: warm.length, from: warm.length ? warm[0].t : null, to: warm.length ? warm.at(-1).t : null },
    p95_orders_all_ms: p95(orders.filter((r) => !isErr(r.status)).map((r) => r.duration_ms)),
  });
  return out;
}
