#!/usr/bin/env node
// Self-tests of the brief 71 fixes (no GCP, no k6): synthetic inputs only.
//   node quality/p4/scripts/c2.metrics.selftest.mjs
import { holdRowLock, terminateBackends } from '../lib/inject.mjs';
import { populationHex } from '../lib/common.mjs';
import { calibrationCovers, atSProvisionalRefusal, p4RevAtBaseline } from '../lib/p4-run.mjs';
import { applyPlatformMarks, derivePlatformMarksC, derivePlatformMarksD, ordersLines, revisionsSince } from '../lib/platform-marks.mjs';
import { atSFor } from './c2.atS.mjs';
import { extract, faultMarks } from './c2.metrics.mjs';

const checks = [];
const expect = (name, cond, detail = '') => checks.push({ name, ok: !!cond, detail: typeof detail === 'string' ? detail : JSON.stringify(detail) });
const throws = async (fn) => {
  try {
    await fn();
    return null;
  } catch (e) {
    return String(e.message);
  }
};

const m0 = Date.parse('2026-12-17T16:00:00Z');
const iso = (ms) => new Date(ms).toISOString();
const at = (s) => iso(m0 + s * 1000);
const cid = (pop, i) => `${'ab12cd34'}-${populationHex(pop)}-4${String(i % 1000).padStart(3, '0')}-8000-000000000000`;
// 20 it/s for 120 s: two populations at 10 it/s, 100 ms each, 201
function measureRows({ seconds = 120, mutate = (r) => r } = {}) {
  const rows = [];
  for (let k = 0; k < seconds * 10; k++)
    for (const pop of ['pr', 'pa']) rows.push(mutate({ t: iso(m0 + k * 100 + 100), scenario: 'measure', pop, status: 201, duration_ms: 100, cid: cid(pop, k), idem: `${pop}-${k}` }));
  return rows;
}
const warmRows = (n = 150) => Array.from({ length: n }, (_, i) => ({ t: iso(m0 - 30000 + i * 200), scenario: 'warm_up', pop: 'warm', status: 201, duration_ms: 90, cid: cid('warm', i), idem: `w-${i}` }));
const tl = (start, end, detail = '', extra = []) => [
  ...(start === null ? [] : [{ t: at(start), event: 'fault_start', source: 'job', detail }]),
  ...(end === null ? [] : [{ t: at(end), event: 'fault_end', source: 'job', detail: '' }]),
  ...extra,
];
const oracle = (over = {}) => ({ preflight: { ok: true }, orphans: { t: at(200), seats: 0, reservations: 0, perPopulation: {}, earliestExpiresAt: null }, consistency: { oversell: -10, perSector: [{ reserved: 1990, capacity: 2000 }], buyersWithMultipleActive: 0, pendingWithoutReservation: 0, pendingWithInactiveReservation: 0 }, ...over });
const summary = (m = {}) => ({ metrics: { dropped_iterations: { count: 0 }, ...m } });
const run = (variant = 'A', over = {}) => ({ variant, logsIncomplete: false, ...over });
const x = (o = {}) => extract({ summary: summary(), series: [...warmRows(), ...measureRows()], oracle: oracle(), timeline: tl(20, 25), run: run(), ...o });

// ---- baseline ---------------------------------------------------------------------------------
{
  const out = x();
  expect('baseline: R2 and R3 computed with a verified fault 20 s into the measure', typeof out.R2.value === 'number' && typeof out.R3.value === 'number', { R2: out.R2, R3: out.R3.value, mtf: out.fault });
  expect('baseline: detail has warmupRows, measureToFaultS, sellOutAt, tau, R3.faultOnly', out.R2.detail.warmupRows === 150 && out.R2.detail.measureToFaultS === 20 && 'sellOutAt' in out.R2.detail && 'tau' in out.R2.detail && out.R3.detail.faultOnly?.diagnosticOnly === true, out.R2.detail);
}

// ---- item 4: fault verification ---------------------------------------------------------------
{
  const mkDeps = (rows) => {
    const marks = [];
    let ended = 0;
    return { marks, ended: () => ended, deps: { connect: async () => ({ end: async () => void ended++ }), q: async (_c, _f, name) => (name === 'lock.sector_for_update' ? rows : name === 'terminate.backends' ? rows : []), mark: (e, d) => (marks.push([e, d]), 't') } };
  };
  let h = mkDeps([]);
  let err = await throws(() => holdRowLock({ sectorId: 's', seconds: 0 }, h.deps));
  expect('FLT-01 with 0 rows throws before fault_start, closes the connection', err && !h.marks.length && h.ended() === 1, { err, marks: h.marks });
  h = mkDeps([{}]);
  err = await throws(() => holdRowLock({ sectorId: 's', seconds: 0 }, h.deps));
  expect('FLT-01 with 1 row marks fault_start then fault_end', err === null && h.marks.map((m) => m[0]).join() === 'fault_start,fault_end', h.marks);
  h = mkDeps([{ terminated: false }]);
  err = await throws(() => terminateBackends({}, h.deps));
  expect('FLT-02 terminating 0 backends throws, no fault_end', err && !h.marks.some((m) => m[0] === 'fault_end'), { err, marks: h.marks });
  h = mkDeps([{ terminated: true }]);
  err = await throws(() => terminateBackends({}, h.deps));
  expect('FLT-02 terminating 1 backend marks fault_end', err === null && h.marks.at(-1)[0] === 'fault_end', h.marks);
  const none = (timeline, o = null) => faultMarks(timeline, o);
  expect('faultMarks rows: 0 -> unverified', none(tl(20, 25, '{"rows":0}')).unverified, none(tl(20, 25, '{"rows":0}')));
  const fe = [{ t: at(25), event: 'fault_end', source: 'job', detail: '{"terminated":0}' }];
  expect('faultMarks terminated: 0 -> unverified', none([{ t: at(20), event: 'fault_start', source: 'job', detail: '' }, ...fe]).unverified);
  expect('faultMarks fault_error without fault_start -> none (cause names the error)', /fault_error: boom/.test(none([{ t: at(20), event: 'fault_error', source: 'job', detail: '{"error":"boom"}' }]).none ?? ''));
  expect('faultMarks injector exit 1 -> unverified', none(tl(20, 25), { fault: { code: 1 } }).unverified);
  for (const [name, timeline] of [['rows: 0', tl(20, 25, '{"rows":0}')], ['fault_error', [...tl(20, null), { t: at(21), event: 'fault_error', source: 'job', detail: '{"error":"x"}' }]]]) {
    const out = x({ timeline });
    expect(`no verified fault (${name}) -> R2 = R3 = null with a cause`, out.R2.value === null && out.R3.value === null && out.R2.detail.cause, out.R2.detail);
  }
  const op = x({ timeline: [{ t: at(20), event: 'operator_fault_start', source: 'operator p4-mark', detail: '' }], run: run('C') });
  expect('C/D without platform marks -> R2 = R3 = null (not verified on the platform)', op.R2.value === null && /not verified on the platform/.test(op.R2.detail.cause), op.R2.detail);
}

// ---- item 1: warm-up and measureToFaultS gate ---------------------------------------------------
{
  const w = x({ series: [...warmRows(149), ...measureRows()] });
  expect('warm-up rows 149 -> R2 = R3 = null', w.R2.value === null && w.R3.value === null && /warm-up incomplete/.test(w.R2.detail.cause), w.R2.detail);
  for (const [s, ok] of [[11, false], [12, true], [35, true], [36, false]]) {
    const out = x({ timeline: tl(s, s + 5) });
    expect(`A measureToFaultS ${s} -> ${ok ? 'computed' : 'null'}`, (typeof out.R2.value === 'number') === ok && out.R2.detail.measureToFaultS === s, out.R2.detail);
  }
  const d29 = x({ run: run('D'), timeline: tl(29, 34) });
  const d30 = x({ run: run('C'), timeline: tl(30, 35) });
  expect('C/D: fault 29 s after measure start -> null, 30 s -> computed', d29.R2.value === null && typeof d30.R2.value === 'number', { d29: d29.R2.detail.cause, d30: d30.R2.detail });
}

// ---- item 2 / 12: sell-out ----------------------------------------------------------------------
{
  const soldAt = (s) => summary({ c2_sold_out_at_ms: { min: m0 + s * 1000, max: m0 + s * 1000 } });
  const early = x({ summary: soldAt(10) });
  expect('sold out before the fault -> R2 = R3 = null, sellOutAt reported', early.R2.value === null && early.R3.value === null && /sold out before the fault/.test(early.R2.detail.cause) && early.sellOutAt, early.R2.detail);
  const late = x({ summary: soldAt(100) });
  expect('sold out after recovery -> R2 computed, sellOutAt in the detail', typeof late.R2.value === 'number' && late.R2.detail.sellOutAt === at(100), late.R2.detail);
  // errors (fast 500) from the fault to 40 s, sell-out at 30 s: the recovery instant (>= 40 s) is not before it
  const errs = measureRows({ mutate: (r) => (Date.parse(r.t) >= m0 + 20000 && Date.parse(r.t) < m0 + 40000 ? { ...r, status: 500, duration_ms: 3 } : r) });
  const rec = x({ series: [...warmRows(), ...errs], summary: soldAt(30), timeline: tl(20, 22) });
  expect('recovery instant after sell-out -> R2 null (tau reported)', rec.R2.value === null && /not before the sell-out/.test(rec.R2.detail.cause) && rec.R2.detail.tau, rec.R2.detail);
}

// ---- item 7: R3 window --------------------------------------------------------------------------
{
  // a request started at 26 s (after fault_end = 25 s) is delayed 4 s by the backlog; R2 = 0.x s
  const rows = measureRows({ mutate: (r) => (r.pop === 'pr' && Date.parse(r.t) === m0 + 26100 + 3900 ? { ...r, duration_ms: 4000 } : r) });
  const out = x({ series: [...warmRows(), ...rows] });
  expect('R3 window extends to fault_end + R2 (delayed request counted); faultOnly does not see it', out.R3.value === 4 && out.R3.detail.faultOnly.value < 4, { v: out.R3.value, faultOnly: out.R3.detail.faultOnly, win: out.R3.detail.window, R2: out.R2.value });
}

// ---- item 9 / 11: R5 and R6 ---------------------------------------------------------------------
{
  const logs = [
    { timestamp: at(20), jsonPayload: { event: 'circuit_state', to: 'OPEN', from: 'CLOSED' } },
    { timestamp: at(22.01), jsonPayload: { message: 'http.request', service: 'aforo-orders', route: '/api/v1/orders/abc/payment-intents', status: 503, latencyMs: 10 } },
    { timestamp: at(23.01), jsonPayload: { message: 'http.request', service: 'aforo-orders', route: '/api/v1/orders/abc/payment-intents', status: 200, latencyMs: 20 } },
  ];
  const base = { run: run('D'), logs, timeline: tl(35, 90), oracle: oracle({ psp: { doubleCharges: 0, payments: [] } }) };
  const ok = x(base);
  expect('R5 computed with a complete log export; aborted lines reported', typeof ok.R5.value === 'number' && ok.R5.detail.aborted.lines === 1, ok.R5.detail);
  const inc = x({ ...base, run: run('D', { logsIncomplete: true }) });
  expect('R5 null with logsIncomplete', inc.R5.value === null && /logsIncomplete/.test(inc.R5.detail.cause), inc.R5.detail);
  const noDrop = x(base);
  const drop = x({ ...base, summary: summary({ dropped_iterations: { count: 40 } }) });
  expect('R6 counts dropped iterations as errors', noDrop.R6.value === 0 && drop.R6.value > 0 && drop.R6.detail.droppedIterations === 40, { noDrop: noDrop.R6.value, drop: drop.R6.detail });
  const dm = x({ ...base, summary: summary({ dropped_iterations: { count: 99 } }), dropped: [{ byScenario: { pr: 3, pa: 2, warm_up: 50 } }] });
  expect('dropped = measure scenarios only (dropped.json), warm_up excluded', dm.dropped_iterations === 5, dm.dropped_iterations);
}

// ---- item 8.4: R1 read before the earliest orphan expires ----------------------------------------
{
  const late = x({ oracle: oracle({ orphans: { t: at(300), seats: 2, reservations: 2, perPopulation: { pr: 2 }, earliestExpiresAt: at(200) } }) });
  const fine = x({ oracle: oracle({ orphans: { t: at(180), seats: 2, reservations: 2, perPopulation: { pr: 2 }, earliestExpiresAt: at(560) } }) });
  const ttl = x({ oracle: oracle({ orphans: { t: at(481), seats: 0, reservations: 0, perPopulation: {}, earliestExpiresAt: null } }) });
  expect('R1 null when the read is not before the earliest orphan expires_at', late.R1.value === null && /earliest orphan/.test(late.R1.detail.cause), late.R1.detail);
  expect('R1 = seats when read in time', fine.R1.value === 2, fine.R1);
  expect('R1 null when read >= TTL after the first measured request (early orphans may be gone)', ttl.R1.value === null && /TTL/.test(ttl.R1.detail.cause), ttl.R1.detail);
}

// ---- item 6: platform marks ---------------------------------------------------------------------
{
  const rev = (name, created, ready) => ({ metadata: { name, creationTimestamp: iso(m0 + created * 1000) }, status: { conditions: [{ type: 'Ready', status: 'True', lastTransitionTime: iso(m0 + ready * 1000) }] } });
  const line = (s, revision) => ({ timestamp: at(s), resource: { labels: { service_name: 'aforo-orders', revision_name: revision } }, jsonPayload: { message: 'http.request' } });
  const logs = [line(10, 'o-1'), line(61.5, 'o-1'), line(62, 'o-2'), line(70, 'o-2'), line(120, 'o-2'), line(121.2, 'o-2'), line(121.9, 'o-2'), line(122, 'o-3'), line(123, 'o-3')];
  const revs = revisionsSince([rev('o-1', -3000, -2990), rev('o-2', 50, 60), rev('o-3', 110, 118)], m0);
  expect('revisionsSince keeps only revisions created in the run', revs.map((r) => r.name).join() === 'o-2,o-3', revs);
  const d = derivePlatformMarksC({ revisions: revs, lines: ordersLines(logs) });
  expect('C: fault_start = later of Ready (60 s) and last line of the old revision (61.5 s)', d.start === m0 + 61500, d);
  expect('C: fault_end = later of Ready (118 s) and last line of the faulty revision (121.9 s)', d.end === m0 + 121900, d);
  expect('C: no new revision -> cause', derivePlatformMarksC({ revisions: [], lines: [] }).cause, '');
  const timeline = applyPlatformMarks([{ t: at(40), event: 'fault_start', source: 'operator p4-mark', detail: '' }, { t: at(130), event: 'fault_end', source: 'operator p4-mark', detail: '' }], d);
  expect('operator marks renamed operator_fault_*, platform marks fault_* (ms resolution)', timeline.some((r) => r.event === 'operator_fault_start') && timeline.find((r) => r.event === 'fault_start' && r.source === 'platform')?.t === at(61.5), timeline);
  const dl = ordersLines([
    { timestamp: at(30), resource: { labels: { service_name: 'aforo-orders' } }, jsonPayload: { event: 'payment_retry' } },
    { timestamp: at(100), resource: { labels: { service_name: 'aforo-orders' } }, jsonPayload: { event: 'payment_retry' } },
    { timestamp: at(160), resource: { labels: { service_name: 'aforo-orders' } }, jsonPayload: { event: 'payment_retry' } },
  ]);
  const dd = derivePlatformMarksD({ lines: dl, operatorStartMs: m0 + 40000 });
  expect('D: first/last payment_retry after the operator mark', dd.start === m0 + 100000 && dd.end === m0 + 160000, dd);
  expect('D: no payment_retry line -> cause, no marks', derivePlatformMarksD({ lines: [], operatorStartMs: m0 }).cause);
}

// ---- gate, atS, P4_REV --------------------------------------------------------------------------
{
  const entry = { calibratedBy: ['A', 'B'] };
  const cal = { scenario: 'c2', variant: 'B', tasks: 1, phase: 'cal' };
  expect('c2 calibration of B covers A', calibrationCovers(cal, { scenario: 'c2', variant: 'A', phase: 'base', tasks: 1 }, entry));
  expect('c2 calibration of B does not cover D', !calibrationCovers(cal, { scenario: 'c2', variant: 'D', phase: 'base', tasks: 1 }, { calibratedBy: ['D'] }));
  expect('atS = ceil(1.3 * loginsS) + 45', atSFor(60) === 123 && atSFor(61.2) === 125, [atSFor(60), atSFor(61.2)]);
  expect('provisional atS refuses a counted rep, not r0 nor a calibration', atSProvisionalRefusal({ fault: { atSProvisional: true, atS: 150 } }, { isCal: false, rep: 1 }) && !atSProvisionalRefusal({ fault: { atSProvisional: true } }, { isCal: false, rep: 0 }) && !atSProvisionalRefusal({ fault: { atSProvisional: true } }, { isCal: true, rep: 1 }) && !atSProvisionalRefusal({ fault: { atS: 123 } }, { isCal: false, rep: 1 }));
  expect('P4_REV baseline check', p4RevAtBaseline({ p4FlagsJson: '{}' }) && p4RevAtBaseline({ p4FlagsJson: '{"orders":{"X":"1"}}' }) && !p4RevAtBaseline({ p4FlagsJson: '{"orders":{"P4_REV":"c2-c-base-r1"}}' }));
}

for (const c of checks) console.log(`${c.ok ? 'ok  ' : 'FAIL'} ${c.name}${c.ok ? '' : `\n       ${c.detail}`}`);
const ok = checks.every((c) => c.ok);
console.log(`c2 selftest: ${checks.filter((c) => c.ok).length}/${checks.length} ${ok ? 'passed' : 'FAILED'}`);
process.exit(ok ? 0 : 1);
