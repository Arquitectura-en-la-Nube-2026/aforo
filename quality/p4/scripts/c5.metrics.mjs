// C5 extractor (tasks/cristian.md §3, tasks/david.md §5; README §5). Measure ids of thresholds.json
// scenarios.C5: D1..D3 (D4 comes from the deploy-all rehearsal, not from p4-run: not produced here).
// Facts only: no threshold literal here; lib/verdict.mjs applies thresholds.json.
//
// Inputs: series.ndjson (scenario=measure rows; pop order = POST /api/v1/orders, get = GET /api/v1/orders/{id},
// events = GET /api/v1/events; t = completion time, start = t - duration_ms), timeline.csv (operator marks),
// k6 summary (dropped iterations), logs.ndjson (orders lines of the run's correlation ids: Cloud Run
// resource.labels.revision_name on every line; jsonPayload.serviceVersion = K_REVISION on `order_created`,
// which only the changed revision writes, PR #76).
//
// Readings (closest to the guide; also in the status):
// - Phases from the operator marks: the 1st shift_start and the next revision_100 = rollout; the 2nd pair =
//   rollback (`rollback_start` / `rollback_100` marks are used instead when present). Windows:
//   [shift_start - 10 s, revision_100 + 60 s] (thresholds.json C5.D1).
// - A request belongs to a window when its interval [start, t] overlaps it.
// - Failed request (D1) = status 0 (k6 timeout / no answer), 429 or 5xx, of any class (order/get/events).
//   Unserved arrivals (k6 dropped iterations) have no timestamp in the evidence: every one is counted in BOTH
//   windows (validity.droppedIterations; conservative, never hides a failure).
//   A window not fully covered by measured load (load started after its start or ended before its end) gives
//   null for that phase (0 failures cannot be claimed for an unobserved interval): D1/D2 then MISSING.
//   D1 = max(rollout, rollback) (each must be 0); both in the detail.
// - D2 = max over the two windows of p95(window) / p95(pre-change baseline), POST /orders answered 201 only
//   ("POST /orders with a real reservation"; a 409 SOLD_OUT skips the reservation and would bias the ratio
//   downward). Baseline = measured 201 POST /orders that ended before rollout shift_start - 10 s. Failures
//   are D1's, not D2's. No 201 in a window or in the baseline -> null (cause in the detail). The
//   all-answered-outcomes ratio and the outcome mix per window are reported alongside.
// - D3 = rollback revision_100 - rollback shift_start (s), operator marks (command -> previous revision 100 %).
//   Log cross-check in the detail: the last orders line served by the changed revision after the rollback
//   shift_start (a lower bound of when the previous revision really held 100 %).
// - Revisions: per orders revision, lines, first/last time, serviceVersion values seen; per window the
//   revisions that served it. Reps 2-3 must show a NEW serviceVersion (DEVIATIONS.md §9).
const SHIFT_LEAD_MS = 10_000; // thresholds.json C5.D1 metric: "[traffic shift start - 10 s, …]"
const SETTLE_MS = 60_000; // thresholds.json C5.D1 metric: "[…, new revision at 100% + 60 s]"
const ORDERS = 'aforo-orders';
const CLASSES = ['order', 'get', 'events'];

const isErr = (s) => s === 0 || s === 429 || s >= 500;
const isAnswered = (s) => !isErr(s);
const round = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 1000) / 1000 : v);
const iso = (ms) => (Number.isFinite(ms) ? new Date(ms).toISOString() : null);

function p95(values) {
  const v = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!v.length) return null;
  return v[Math.min(v.length - 1, Math.max(0, Math.ceil(0.95 * v.length) - 1))];
}

function summaries(summary) {
  return Array.isArray(summary) ? summary : summary ? [summary] : [];
}
const droppedOf = (summary) => summaries(summary).reduce((a, s) => a + (s?.metrics?.dropped_iterations?.count ?? 0), 0);

function byStatus(rows) {
  const out = {};
  for (const r of rows) out[r.status] = (out[r.status] ?? 0) + 1;
  return out;
}

/** Operator marks -> { rollout: { shift, full }, rollback: { shift, full }, marks }. */
export function phases(timeline) {
  const ev = timeline
    .map((e) => ({ event: String(e.event ?? ''), ms: Date.parse(e.t), source: e.source }))
    .filter((e) => Number.isFinite(e.ms))
    .sort((a, b) => a.ms - b.ms);
  const pairs = [];
  for (let i = 0; i < ev.length; i++) {
    if (ev[i].event !== 'shift_start') continue;
    const nextShift = ev.findIndex((e, j) => j > i && e.event === 'shift_start');
    const full = ev.find((e, j) => j > i && e.event === 'revision_100' && (nextShift < 0 || j < nextShift));
    pairs.push({ shift: ev[i].ms, full: full ? full.ms : null });
  }
  const rbStart = ev.find((e) => e.event === 'rollback_start');
  const rbFull = rbStart ? ev.find((e) => e.event === 'rollback_100' && e.ms >= rbStart.ms) : null;
  const rollout = pairs[0] ?? null;
  const rollback = rbStart ? { shift: rbStart.ms, full: rbFull ? rbFull.ms : null } : pairs[1] ?? null;
  return {
    rollout,
    rollback,
    marks: ev.filter((e) => /shift_start|revision_100|rollback_/.test(e.event)).map((e) => ({ t: iso(e.ms), event: e.event, source: e.source })),
    extraPairs: Math.max(0, pairs.length - (rbStart ? 1 : 2)),
  };
}

/** orders log lines of the run: { ms, cid, revision, serviceVersion, event, route, status } */
function ordersLines(logs) {
  return logs
    .map((e) => {
      const p = e.jsonPayload ?? {};
      const svc = e.resource?.labels?.service_name ?? p.service;
      return {
        ms: Date.parse(e.timestamp ?? p.time ?? ''),
        svc,
        cid: p.correlationId,
        revision: e.resource?.labels?.revision_name ?? null,
        serviceVersion: p.serviceVersion ?? null,
        event: p.event ?? p.message ?? null,
        route: p.route ?? null,
        status: p.status === undefined ? null : Number(p.status),
      };
    })
    .filter((l) => l.svc === ORDERS && Number.isFinite(l.ms));
}

function revisionSummary(lines) {
  const out = {};
  for (const l of lines) {
    const key = l.revision ?? (l.serviceVersion ? l.serviceVersion : 'unknown');
    const r = (out[key] ??= { lines: 0, first: l.ms, last: l.ms, serviceVersions: [] });
    r.lines++;
    r.first = Math.min(r.first, l.ms);
    r.last = Math.max(r.last, l.ms);
    if (l.serviceVersion && !r.serviceVersions.includes(l.serviceVersion)) r.serviceVersions.push(l.serviceVersion);
  }
  for (const r of Object.values(out)) {
    r.first = iso(r.first);
    r.last = iso(r.last);
  }
  return out;
}

function windowFacts(name, ph, rows, baseline, dropped, span, lines, changedRevisions) {
  if (!ph) return { D1: null, ratio: null, detail: { cause: `no ${name} marks (shift_start, revision_100) in timeline.csv` } };
  if (!Number.isFinite(ph.full)) return { D1: null, ratio: null, detail: { shiftStart: iso(ph.shift), cause: `${name}: no revision_100 mark after its shift_start` } };
  const from = ph.shift - SHIFT_LEAD_MS;
  const to = ph.full + SETTLE_MS;
  const covered = span.from !== null && span.from <= from && span.to >= to;
  const inWin = rows.filter((r) => r.start <= to && r.end >= from);
  const failed = inWin.filter((r) => isErr(r.status));
  const failedByClass = Object.fromEntries(CLASSES.map((c) => [c, byStatus(failed.filter((r) => r.pop === c))]));
  const orders = inWin.filter((r) => r.pop === 'order');
  const p201 = p95(orders.filter((r) => r.status === 201).map((r) => r.duration_ms));
  const pAns = p95(orders.filter((r) => isAnswered(r.status)).map((r) => r.duration_ms));
  const ratio = p201 !== null && baseline.p201 ? p201 / baseline.p201 : null;
  const ratioAnswered = pAns !== null && baseline.pAnswered ? pAns / baseline.pAnswered : null;
  const wl = lines.filter((l) => l.ms >= from && l.ms <= to);
  const detail = {
    window: { from: iso(from), to: iso(to), shiftStart: iso(ph.shift), revision100: iso(ph.full), shiftToFullS: round((ph.full - ph.shift) / 1000) },
    coveredByLoad: covered,
    requests: inWin.length,
    requestsByClass: Object.fromEntries(CLASSES.map((c) => [c, inWin.filter((r) => r.pop === c).length])),
    failedRequests: failed.length,
    unservedArrivalsCounted: dropped,
    failedByClassStatus: failedByClass,
    postOrdersByStatus: byStatus(orders),
    p95PostOrders201Ms: round(p201),
    p95PostOrdersAnsweredMs: round(pAns),
    ratio201: round(ratio),
    ratioAllAnswered: round(ratioAnswered),
    ordersRevisionsInWindow: revisionSummary(wl),
    changedRevisionLines: wl.filter((l) => changedRevisions.has(l.revision ?? l.serviceVersion)).length,
  };
  if (!covered) detail.cause = `${name} window not fully covered by measured load (load ${iso(span.from)} .. ${iso(span.to)})`;
  else if (ratio === null)
    detail.ratioCause = baseline.p201 ? `no 201 POST /orders in the ${name} window` : 'no 201 POST /orders in the pre-change baseline';
  return { D1: covered ? failed.length + dropped : null, ratio: covered ? ratio : null, detail };
}

export function extract({ summary, series = [], timeline = [], logs = [] }) {
  const rows = series
    .filter((r) => r.scenario === 'measure')
    .map((r) => {
      const end = Date.parse(r.t);
      return { ...r, status: Number(r.status) || 0, end, start: end - Number(r.duration_ms || 0) };
    })
    .filter((r) => Number.isFinite(r.end));
  const dropped = droppedOf(summary);
  const span = rows.length ? { from: Math.min(...rows.map((r) => r.start)), to: Math.max(...rows.map((r) => r.end)) } : { from: null, to: null };
  const ph = phases(timeline);
  const lines = ordersLines(logs);

  // Changed revision(s) = those whose order_created lines carry serviceVersion (only the new code writes it).
  const changedRevisions = new Set(lines.filter((l) => l.serviceVersion).map((l) => l.revision ?? l.serviceVersion));

  const baseEnd = ph.rollout ? ph.rollout.shift - SHIFT_LEAD_MS : null;
  const baseRows = baseEnd === null ? [] : rows.filter((r) => r.pop === 'order' && r.end < baseEnd);
  const baseline = {
    p201: p95(baseRows.filter((r) => r.status === 201).map((r) => r.duration_ms)),
    pAnswered: p95(baseRows.filter((r) => isAnswered(r.status)).map((r) => r.duration_ms)),
  };
  const baselineDetail = {
    to: iso(baseEnd),
    from: iso(span.from),
    spanS: baseEnd !== null && span.from !== null ? round((baseEnd - span.from) / 1000) : null,
    postOrdersByStatus: byStatus(baseRows),
    p95PostOrders201Ms: round(baseline.p201),
    p95PostOrdersAnsweredMs: round(baseline.pAnswered),
  };

  const ro = windowFacts('rollout', ph.rollout, rows, baseline, dropped, span, lines, changedRevisions);
  const rb = windowFacts('rollback', ph.rollback, rows, baseline, dropped, span, lines, changedRevisions);

  const both = (a, b) => (a === null || b === null ? null : Math.max(a, b));
  const revisions = revisionSummary(lines);
  const changed = [...changedRevisions];
  const afterRollback = ph.rollback ? lines.filter((l) => l.ms >= ph.rollback.shift && changedRevisions.has(l.revision ?? l.serviceVersion)) : [];
  const lastChangedAfterRollback = afterRollback.length ? Math.max(...afterRollback.map((l) => l.ms)) : null;
  const afterRollout = ph.rollout ? lines.filter((l) => l.ms >= ph.rollout.shift && changedRevisions.has(l.revision ?? l.serviceVersion)) : [];

  const common = {
    marks: ph.marks,
    extraShiftPairsIgnored: ph.extraPairs,
    measuredRequests: rows.length,
    requestsByClass: Object.fromEntries(CLASSES.map((c) => [c, rows.filter((r) => r.pop === c).length])),
    unservedArrivals: dropped,
    load: { from: iso(span.from), to: iso(span.to) },
    ordersLogLines: lines.length,
    revisions,
    changedServiceVersions: changed,
    changedRevisionServedAfterRollout: ph.rollout ? afterRollout.length > 0 : null,
    ...(lines.length ? {} : { logsNote: 'no orders lines in logs.ndjson: revision attribution unavailable' }),
  };

  const d3 = ph.rollback && Number.isFinite(ph.rollback.full) ? round((ph.rollback.full - ph.rollback.shift) / 1000) : null;

  return {
    D1: { value: both(ro.D1, rb.D1), detail: { rollout: ro.detail, rollback: rb.detail, rolloutD1: ro.D1, rollbackD1: rb.D1, ...common } },
    D2: {
      value: round(both(ro.ratio, rb.ratio)),
      detail: { baseline: baselineDetail, rolloutRatio201: round(ro.ratio), rollbackRatio201: round(rb.ratio), rolloutRatioAllAnswered: ro.detail.ratioAllAnswered ?? null, rollbackRatioAllAnswered: rb.detail.ratioAllAnswered ?? null },
    },
    D3: {
      value: d3,
      detail: {
        rollbackShiftStart: iso(ph.rollback?.shift),
        rollbackRevision100: iso(ph.rollback?.full),
        source: 'operator p4-mark',
        lastChangedRevisionLineAfterRollbackShift: iso(lastChangedAfterRollback),
        logLowerBoundS: lastChangedAfterRollback !== null ? round((lastChangedAfterRollback - ph.rollback.shift) / 1000) : null,
        ...(d3 === null ? { cause: 'no rollback shift_start / revision_100 pair in timeline.csv' } : {}),
      },
    },
  };
}
