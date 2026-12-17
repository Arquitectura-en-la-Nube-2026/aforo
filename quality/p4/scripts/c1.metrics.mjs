// C1 extractor (tasks/juan-esteban.md §2; README §5). Measure ids of thresholds.json scenarios.C1:
// M1..M6 and R_recovery. Facts only: no threshold literal here; lib/verdict.mjs applies thresholds.json
// (and prints n/a for a measure whose variants exclude the run).
//
// Inputs: series.ndjson (scenario=measure rows only; `pop` = sub-phase: n, p1..p4, k<level>p1..p4, rec),
// logs.ndjson (app `http.request` lines of the run's correlation ids: service, route, status, latencyMs),
// oracle.json (consistency, orphans), k6 summary (dropped iterations, c1_err_* counters), activity.ndjson.
//
// Readings (closest to the guide; also in the status):
// - M1/M2: "inventory POST /internal/v1/reservations httpRequest.latency" is read from inventory's own
//   http.request log line (jsonPayload.latencyMs, route /internal/v1/reservations, status 201 | 409),
//   joined to the measured requests by correlation id: p4-run exports only lines carrying the run's
//   correlation ids, and Cloud Run request logs carry none.
// - M3: oversell = reserved seats (ACTIVE + CONFIRMED) - capacity, clamped at 0 (a negative value is
//   unsold seats, not oversell); the raw value is in the detail.
// - M4: numerator = measured POST /orders answered 5xx or 429 (the gateway turns an orders platform
//   429/503 and an inventory/pool timeout into 500 problem+json INTERNAL) or not answered (status 0),
//   + dropped iterations (unserved arrivals, validity.droppedIterations); denominator = measured
//   requests + dropped iterations. The class breakdown (c1_err_* counters) is in the detail.
// - M5: orphans.seats from the oracle, run oracleDelayS (60 s) after the script ends.
// - M6: k6 entry p95, 201 only; the 409 p95 is in the detail. Also computed for N (C1.M6 rule input).
// - R_recovery: p95 of the recovery sub-phase (all outcomes: the sector is expected sold out by then)
//   / median entry p95 (all outcomes) of the C1-N reps of the same phase found in evidence/.
//
// Brief 69 (pre-run review fixes; DEVIATIONS §10, these supersede the readings above where they differ):
// - item 2 censoring: inventory lines on the reservation route whose status is neither 201 nor 409 are `aborted`
//   (the request-logging middleware logs an aborted request on `close` with the default 200). They enter the M1
//   sample as right-censored values = orders' inventory response timeout (served HTTP_RESPONSE_TIMEOUT_MS, env.json;
//   default 2000 ms), i.e. >= that latency; `aborted` is reported.
// - item 3 coverage: inventory 201 lines < k6 201 -> M1 = null (INCOMPLETE); same for M2 with 409.
// - item 6: M1 per pulse (phases) is diagnostic only; the verdict uses the overall M1.
// - item 8 M4: denominator = planned arrivals (p4_planned_arrivals); errors = planned - 201 - 409 (SOLD_OUT |
//   LIMIT_EXCEEDED); every other answer and every unserved arrival is an error.
// - item 9: dropped iterations of the measure scenarios only (dropped.json from the runner).
// - item 10: R_recovery = p95 of the recovery 409s / median p95 of the 409s of the valid (not INCONCLUSIVE) C1-N reps.
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { P4_DIR, isCalibrationPhase, median, percentile, readJson } from '../lib/common.mjs';
import { droppedMeasureOf, plannedOf } from '../lib/metrics.mjs';
import { evaluateRun } from '../lib/verdict.mjs';

const INVENTORY = 'aforo-inventory';
const GATEWAY = 'aforo-gateway';
const RESERVATIONS_ROUTE = '/internal/v1/reservations';
const ORDERS_ROUTE = '/api/v1/orders';
const DEFAULT_INVENTORY_TIMEOUT_MS = 2000; // services/orders/src/config/config.ts http.responseTimeoutMs default

/** Orders' inventory response timeout of the served revision (env.json), else the code default. */
export function censorMs(env) {
  const revs = env?.units?.orders?.revisions ?? [];
  const served = revs.find((r) => Number(r.percent) === 100) ?? revs[0];
  const v = Number(served?.config?.env?.HTTP_RESPONSE_TIMEOUT_MS);
  return Number.isFinite(v) && v > 0 ? v : DEFAULT_INVENTORY_TIMEOUT_MS;
}

const round = (v) => (typeof v === 'number' ? Math.round(v * 1000) / 1000 : v);
const p95 = (rows) => round(percentile(rows.map((r) => r.duration_ms), 95));
const isErr = (s) => s === 0 || s === 429 || s >= 500;

function summaries(summary) {
  return Array.isArray(summary) ? summary : summary ? [summary] : [];
}
const counter = (summary, name) => summaries(summary).reduce((a, s) => a + (s?.metrics?.[name]?.count ?? 0), 0);

/** app http.request lines: { service, route, status, latencyMs, cid } */
function appLines(logs) {
  return logs
    .map((e) => e.jsonPayload ?? {})
    .filter((p) => p.message === 'http.request')
    .map((p) => ({ service: p.service, route: p.route, status: Number(p.status), latencyMs: Number(p.latencyMs), cid: p.correlationId }));
}

function byStatus(rows) {
  const out = {};
  for (const r of rows) out[r.status] = (out[r.status] ?? 0) + 1;
  return out;
}

/**
 * M1/M2/M6 (+ coverage, aborted) for a subset of measured rows. `censor` = latency given to aborted lines (item 2).
 * M4 is computed by the caller (item 8: planned arrivals are known for the whole run only).
 */
export function core(rows, lines, censor) {
  const cids = new Set(rows.map((r) => r.cid));
  const inv = lines.filter((l) => l.service === INVENTORY && l.route === RESERVATIONS_ROUTE && cids.has(l.cid));
  const lat = (st) => inv.filter((l) => l.status === st).map((l) => l.latencyMs);
  const aborted = inv.filter((l) => l.status !== 201 && l.status !== 409);
  const n = (st) => rows.filter((r) => r.status === st).length;
  const coverage = { inv201Lines: lat(201).length, k6_201: n(201), inv409Lines: lat(409).length, k6_409: n(409) };
  const m1Sample = lat(201).concat(aborted.map(() => censor));
  return {
    M1: coverage.inv201Lines < coverage.k6_201 ? null : round(percentile(m1Sample, 95)),
    M1_uncensored: round(percentile(lat(201), 95)),
    M2: coverage.inv409Lines < coverage.k6_409 ? null : round(percentile(lat(409), 95)),
    M6: p95(rows.filter((r) => r.status === 201)),
    p95_409_ms: p95(rows.filter((r) => r.status === 409)),
    p95_all_ms: p95(rows),
    requests: rows.length,
    byStatus: byStatus(rows),
    inventoryLines: inv.length,
    inventoryByStatus: byStatus(inv),
    aborted: aborted.length,
    coverage,
    errors: rows.filter((r) => isErr(r.status)).length,
  };
}

/** M4 (item 8): (planned - 201 - expected 409) / planned; legacy reading when the counters are missing. */
export function m4({ planned, n201, n409Expected, legacy }) {
  if (typeof planned === 'number' && planned > 0 && typeof n409Expected === 'number') {
    const errors = Math.max(0, planned - n201 - n409Expected);
    return { value: errors / planned, errors, denominator: planned, source: 'planned - 201 - 409(SOLD_OUT|LIMIT_EXCEEDED)' };
  }
  return { value: legacy.denom ? legacy.errors / legacy.denom : null, errors: legacy.errors, denominator: legacy.denom, source: 'legacy (no p4_planned_arrivals / c1_409_expected counters)' };
}

function activitySummary(activity, fromMs, toMs) {
  const inWindow = activity.filter((a) => !a.error && Date.parse(a.t) >= fromMs && Date.parse(a.t) <= toMs);
  const perT = {};
  for (const a of inWindow) {
    const k = a.t;
    perT[k] ??= { lock: 0, inventoryActive: 0, inventoryTotal: 0 };
    if (a.wait_event_type === 'Lock') perT[k].lock += a.count;
    if (a.usename === 'inventory') {
      perT[k].inventoryTotal += a.count;
      if (a.state === 'active') perT[k].inventoryActive += a.count;
    }
  }
  const v = Object.values(perT);
  const max = (f) => (v.length ? Math.max(...v.map(f)) : null);
  return { samples: v.length, maxLockWaiters: max((x) => x.lock), maxInventoryActive: max((x) => x.inventoryActive), maxInventoryConnections: max((x) => x.inventoryTotal) };
}

/** Median 409 p95 of the valid (not INCONCLUSIVE) C1-N counted reps of `phase` (R_recovery reference, item 10). */
export function nominalReference(phase, dir = path.join(P4_DIR, 'evidence')) {
  if (!existsSync(dir)) return { value: null, reps: [], skipped: [] };
  const prefix = `c1-n-${String(phase).toLowerCase()}-r`;
  const skipped = [];
  const reps = readdirSync(dir)
    .filter((d) => d.startsWith(prefix) && !/-r0(-|$)/.test(d))
    .filter((d) => {
      let verdict = null;
      try {
        verdict = evaluateRun({ dir: path.join(dir, d) }).verdict;
      } catch {
        verdict = 'INCONCLUSIVE';
      }
      if (verdict === 'INCONCLUSIVE') skipped.push(d);
      return verdict !== 'INCONCLUSIVE';
    })
    .map((d) => ({ run: d, v: readJson(path.join(dir, d, 'metrics.json'), {})?.measures?.entry_p95_409_ms }))
    .filter((r) => typeof r.v === 'number');
  return { value: median(reps.map((r) => r.v)), reps, skipped };
}

export function extract({ summary, series, activity = [], oracle, logs = [], run = {}, env = {}, dropped: droppedFiles = [], evidenceDir }) {
  const variant = String(run.variant ?? '').toUpperCase();
  const measured = series.filter((r) => r.scenario === 'measure');
  const lines = appLines(logs);
  const droppedAll = summaries(summary).reduce((a, s) => a + (s?.metrics?.dropped_iterations?.count ?? 0), 0);
  const droppedMeasure = droppedMeasureOf(droppedFiles);
  const dropped = droppedMeasure ?? droppedAll; // item 9: measure scenarios only (all scenarios for old evidence)
  const censor = censorMs(env);
  const all = core(measured, lines, censor);
  const planned = plannedOf(summary);
  // c1.js emits p4_planned_arrivals together with the c1_409_* counters; k6 omits a counter that never fired (= 0).
  const hasCounters = planned !== null;
  const M4 = m4({
    planned,
    n201: all.byStatus[201] ?? 0,
    n409Expected: hasCounters ? counter(summary, 'c1_409_expected') : null,
    legacy: { errors: all.errors + dropped, denom: all.requests + dropped },
  });

  const consistency = oracle?.consistency;
  const rawOversell = typeof consistency?.oversell === 'number' ? consistency.oversell : null;
  const ts = measured.map((r) => Date.parse(r.t)).filter(Number.isFinite);
  const window = ts.length ? { from: new Date(Math.min(...ts)).toISOString(), to: new Date(Math.max(...ts)).toISOString() } : null;

  // per sub-phase (pulse / level / recovery)
  const phases = {};
  for (const pop of [...new Set(measured.map((r) => r.pop))].sort()) {
    const c = core(measured.filter((r) => r.pop === pop), lines, censor);
    phases[pop] = { requests: c.requests, byStatus: c.byStatus, M1: c.M1, M2: c.M2, M6: c.M6, p95_409_ms: c.p95_409_ms, errors: c.errors, aborted: c.aborted, coverage: c.coverage };
  }
  const levels = {};
  for (const pop of Object.keys(phases)) {
    const m = /^k(\d+)p\d+$/.exec(pop);
    if (!m) continue;
    const rows = measured.filter((r) => r.pop.startsWith(`k${m[1]}p`));
    levels[m[1]] ??= core(rows, lines, censor);
  }

  const measuredCids = new Set(measured.map((r) => r.cid));
  const gw = lines.filter((l) => l.service === GATEWAY && l.route === ORDERS_ROUTE && l.status >= 200 && l.status < 300 && measuredCids.has(l.cid));
  const divergence = {
    p95_k6_2xx_ms: p95(measured.filter((r) => r.status >= 200 && r.status < 300)),
    p95_gateway_2xx_ms: round(percentile(gw.map((l) => l.latencyMs), 95)),
    gatewayLines: gw.length,
  };

  const errorClasses = Object.fromEntries(
    ['c1_err_internal_upstream', 'c1_err_internal_inventory', 'c1_err_internal_other', 'c1_err_platform', 'c1_err_transport', 'c1_err_other'].map((n) => [n.replace('c1_err_', ''), counter(summary, n)]),
  );

  const out = {
    M1: {
      value: all.M1,
      detail: {
        stat: `p95 ms, inventory log latencyMs, 201 + aborted lines censored at ${censor} ms (>=)`,
        lines201: all.inventoryByStatus[201] ?? 0,
        aborted: all.aborted,
        censorMs: censor,
        p95_201_only_ms: all.M1_uncensored,
        coverage: all.coverage,
        ...(all.M1 === null && all.coverage.inv201Lines < all.coverage.k6_201 ? { incomplete: 'inventory 201 lines < k6 201 (log export incomplete)' } : {}),
        inventoryByStatus: all.inventoryByStatus,
        perPulse: Object.fromEntries(Object.entries(phases).map(([k, v]) => [k, v.M1])),
        perPulseNote: 'diagnostic only; the verdict uses the overall M1 (DEVIATIONS §10)',
      },
    },
    M2: { value: all.M2, detail: { stat: 'p95 ms, inventory log latencyMs, 409', lines409: all.inventoryByStatus[409] ?? 0, coverage: all.coverage } },
    M3: { value: rawOversell === null ? null : Math.max(0, rawOversell), detail: { rawOversell, perSector: consistency?.perSector ?? null } },
    M4: {
      value: M4.value,
      detail: {
        source: M4.source,
        errors: M4.errors,
        denominator: M4.denominator,
        plannedArrivals: planned,
        answered201: all.byStatus[201] ?? 0,
        conflict409Expected: counter(summary, 'c1_409_expected'),
        conflict409Unexpected: counter(summary, 'c1_409_unexpected'),
        droppedMeasure: dropped,
        droppedAllScenarios: droppedAll,
        requests: all.requests,
        errorClasses,
        byStatus: all.byStatus,
      },
    },
    M5: { value: oracle?.orphans ? oracle.orphans.seats : null, detail: oracle?.orphans ? { t: oracle.orphans.t, reservations: oracle.orphans.reservations, measureEnd: window?.to ?? null } : null },
    M6: { value: all.M6, detail: { stat: 'k6 entry p95 ms, 201 only', p95_409_ms: all.p95_409_ms, p95_all_ms: all.p95_all_ms } },
    entry_p95_all_ms: all.p95_all_ms,
    entry_p95_409_ms: all.p95_409_ms,
    coverage: all.coverage,
    aborted: all.aborted,
    requests: all.requests,
    dropped_iterations: dropped,
    window,
    phases,
    activity: window ? activitySummary(activity, Date.parse(window.from), Date.parse(window.to)) : null,
    consistency: consistency
      ? { buyersWithMultipleActive: consistency.buyersWithMultipleActive, pendingWithoutReservation: consistency.pendingWithoutReservation, reservationsByStatus: consistency.reservationsByStatus, ordersByStatus: consistency.ordersByStatus }
      : null,
  };
  if (variant === 'N' || isCalibrationPhase(run.phase)) out.client_server_divergence = divergence;
  const single = Object.keys(levels).length === 1; // one K level per run: its M4 is the run's M4 (planned is per run)
  if (Object.keys(levels).length)
    out.levels = Object.fromEntries(Object.entries(levels).map(([k, c]) => [k, { M1: c.M1, M2: c.M2, M4: single ? M4.value : null, M6: c.M6, p95_409_ms: c.p95_409_ms, requests: c.requests, byStatus: c.byStatus, aborted: c.aborted, coverage: c.coverage }]));
  if (variant === 'R') {
    const rec = measured.filter((r) => r.pop === 'rec');
    const ref = nominalReference(run.phase ?? 'base', evidenceDir);
    const recP95 = p95(rec.filter((r) => r.status === 409));
    out.R_recovery = {
      value: recP95 !== null && ref.value ? round(recP95 / ref.value) : null,
      detail: {
        stat: '409 only on both sides (brief 69 item 10)',
        recovery_p95_409_ms: recP95,
        recovery_p95_all_ms: p95(rec),
        recovery_byStatus: byStatus(rec),
        nominal_median_p95_409_ms: ref.value,
        nominal_reps: ref.reps.map((r) => r.run),
        nominal_reps_skipped_inconclusive: ref.skipped,
      },
    };
  }
  return out;
}
