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
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { P4_DIR, median, percentile, readJson } from '../lib/common.mjs';

const INVENTORY = 'aforo-inventory';
const GATEWAY = 'aforo-gateway';
const RESERVATIONS_ROUTE = '/internal/v1/reservations';
const ORDERS_ROUTE = '/api/v1/orders';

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

/** M1/M2/M4/M6 for a subset of measured rows. */
function core(rows, lines, dropped) {
  const cids = new Set(rows.map((r) => r.cid));
  const inv = lines.filter((l) => l.service === INVENTORY && l.route === RESERVATIONS_ROUTE && cids.has(l.cid));
  const lat = (st) => round(percentile(inv.filter((l) => l.status === st).map((l) => l.latencyMs), 95));
  const errors = rows.filter((r) => isErr(r.status)).length;
  const denom = rows.length + dropped;
  return {
    M1: lat(201),
    M2: lat(409),
    // never rounded: a small non-zero ratio must not become 0
    M4: denom ? (errors + dropped) / denom : null,
    M6: p95(rows.filter((r) => r.status === 201)),
    p95_409_ms: p95(rows.filter((r) => r.status === 409)),
    p95_all_ms: p95(rows),
    requests: rows.length,
    byStatus: byStatus(rows),
    inventoryLines: inv.length,
    inventoryByStatus: byStatus(inv),
    errors,
  };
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

/** Median entry p95 (all outcomes) of the C1-N counted reps of `phase` (R_recovery reference). */
function nominalReference(phase) {
  const dir = path.join(P4_DIR, 'evidence');
  if (!existsSync(dir)) return { value: null, reps: [] };
  const prefix = `c1-n-${String(phase).toLowerCase()}-r`;
  const reps = readdirSync(dir)
    .filter((d) => d.startsWith(prefix) && !/-r0(-|$)/.test(d))
    .map((d) => ({ run: d, v: readJson(path.join(dir, d, 'metrics.json'), {})?.measures?.entry_p95_all_ms }))
    .filter((r) => typeof r.v === 'number');
  return { value: median(reps.map((r) => r.v)), reps };
}

export function extract({ summary, series, activity = [], oracle, logs = [], run = {} }) {
  const variant = String(run.variant ?? '').toUpperCase();
  const measured = series.filter((r) => r.scenario === 'measure');
  const lines = appLines(logs);
  const dropped = summaries(summary).reduce((a, s) => a + (s?.metrics?.dropped_iterations?.count ?? 0), 0);
  const all = core(measured, lines, dropped);

  const consistency = oracle?.consistency;
  const rawOversell = typeof consistency?.oversell === 'number' ? consistency.oversell : null;
  const ts = measured.map((r) => Date.parse(r.t)).filter(Number.isFinite);
  const window = ts.length ? { from: new Date(Math.min(...ts)).toISOString(), to: new Date(Math.max(...ts)).toISOString() } : null;

  // per sub-phase (pulse / level / recovery)
  const phases = {};
  for (const pop of [...new Set(measured.map((r) => r.pop))].sort()) {
    const c = core(measured.filter((r) => r.pop === pop), lines, 0);
    phases[pop] = { requests: c.requests, byStatus: c.byStatus, M1: c.M1, M2: c.M2, M6: c.M6, p95_409_ms: c.p95_409_ms, errors: c.errors };
  }
  const levels = {};
  for (const pop of Object.keys(phases)) {
    const m = /^k(\d+)p\d+$/.exec(pop);
    if (!m) continue;
    const rows = measured.filter((r) => r.pop.startsWith(`k${m[1]}p`));
    levels[m[1]] ??= core(rows, lines, 0);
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
    M1: { value: all.M1, detail: { stat: 'p95 ms, inventory log latencyMs, 201', lines201: all.inventoryByStatus[201] ?? 0, inventoryByStatus: all.inventoryByStatus } },
    M2: { value: all.M2, detail: { stat: 'p95 ms, inventory log latencyMs, 409', lines409: all.inventoryByStatus[409] ?? 0 } },
    M3: { value: rawOversell === null ? null : Math.max(0, rawOversell), detail: { rawOversell, perSector: consistency?.perSector ?? null } },
    M4: { value: all.M4, detail: { errors: all.errors, dropped, requests: all.requests, errorClasses, byStatus: all.byStatus } },
    M5: { value: oracle?.orphans ? oracle.orphans.seats : null, detail: oracle?.orphans ? { t: oracle.orphans.t, reservations: oracle.orphans.reservations, measureEnd: window?.to ?? null } : null },
    M6: { value: all.M6, detail: { stat: 'k6 entry p95 ms, 201 only', p95_409_ms: all.p95_409_ms, p95_all_ms: all.p95_all_ms } },
    entry_p95_all_ms: all.p95_all_ms,
    requests: all.requests,
    dropped_iterations: dropped,
    window,
    phases,
    activity: window ? activitySummary(activity, Date.parse(window.from), Date.parse(window.to)) : null,
    consistency: consistency
      ? { buyersWithMultipleActive: consistency.buyersWithMultipleActive, pendingWithoutReservation: consistency.pendingWithoutReservation, reservationsByStatus: consistency.reservationsByStatus, ordersByStatus: consistency.ordersByStatus }
      : null,
  };
  if (variant === 'N' || run.phase === 'cal') out.client_server_divergence = divergence;
  if (Object.keys(levels).length)
    out.levels = Object.fromEntries(Object.entries(levels).map(([k, c]) => [k, { M1: c.M1, M2: c.M2, M4: c.M4, M6: c.M6, p95_409_ms: c.p95_409_ms, requests: c.requests, byStatus: c.byStatus }]));
  if (variant === 'R') {
    const rec = measured.filter((r) => r.pop === 'rec');
    const ref = nominalReference(run.phase ?? 'base');
    const recP95 = p95(rec);
    out.R_recovery = {
      value: recP95 !== null && ref.value ? round(recP95 / ref.value) : null,
      detail: { recovery_p95_all_ms: recP95, recovery_byStatus: byStatus(rec), nominal_median_p95_all_ms: ref.value, nominal_reps: ref.reps.map((r) => r.run) },
    };
  }
  return out;
}
