#!/usr/bin/env node
// Self-tests of the brief 69 fixes (no GCP, no k6): synthetic inputs only.
//   node quality/p4/scripts/c1.metrics.selftest.mjs
// Covers: censoring of aborted lines (item 2), coverage -> M1/M2 null (item 3), measured-window CPU max (item 4),
// calibration truth table + gate coverage (item 5), M4 on planned arrivals (item 8), dropped excludes warm-up
// (item 9), R_recovery 409-only + INCONCLUSIVE N reps skipped (item 10).
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { judgeCalibration, droppedMeasureOf, measuredWindow, windowCpuMax } from '../lib/metrics.mjs';
import { droppedByScenario } from '../lib/runner.mjs';
import { calibrationCovers } from '../lib/p4-run.mjs';
import { extract, nominalReference } from './c1.metrics.mjs';

const checks = [];
const expect = (name, cond, detail = '') => checks.push({ name, ok: !!cond, detail: typeof detail === 'string' ? detail : JSON.stringify(detail) });

const INV = 'aforo-inventory';
const ROUTE = '/internal/v1/reservations';
const t0 = Date.parse('2026-12-17T15:00:00Z');
const iso = (ms) => new Date(ms).toISOString();
const row = (i, status, pop = 'p1') => ({ t: iso(t0 + i * 10), scenario: 'measure', pop, status, duration_ms: 100 + i, cid: `cid-${i}`, idem: `k-${i}` });
const line = (i, status, latencyMs) => ({ jsonPayload: { message: 'http.request', service: INV, route: ROUTE, status, latencyMs, correlationId: `cid-${i}` } });
const summary = (extra = {}) => ({ metrics: { p4_planned_arrivals: { count: 100 }, c1_409_expected: { count: 0 }, ...extra } });
const env = { units: { orders: { revisions: [{ percent: 100, config: { env: { HTTP_RESPONSE_TIMEOUT_MS: '2000' } } }] } } };

// ---- item 2: censoring --------------------------------------------------------------------------
{
  // 100 measured 201s; inventory: 90 fast 201 lines (50 ms) + 10 of the 201s also have a line... plus 10 aborted (200 on close)
  const series = Array.from({ length: 100 }, (_, i) => row(i, 201));
  const logs = Array.from({ length: 100 }, (_, i) => line(i, 201, 50));
  for (let i = 0; i < 10; i++) series.push(row(100 + i, 500));
  for (let i = 0; i < 10; i++) logs.push(line(100 + i, 200, 1200)); // aborted at the orders timeout, logged 200
  const out = extract({ summary: summary({ p4_planned_arrivals: { count: 110 } }), series, logs, run: { variant: 'P', phase: 'base' }, env });
  expect('item 2: aborted lines counted', out.M1.detail.aborted === 10, out.M1.detail);
  expect('item 2: aborted enter M1 as censored 2000 ms (p95 of 100x50 + 10x2000 = 2000)', out.M1.value === 2000, `M1=${out.M1.value} uncensored=${out.M1.detail.p95_201_only_ms}`);
  expect('item 2: uncensored p95 reported separately', out.M1.detail.p95_201_only_ms === 50);
  expect('item 6: per-pulse M1 in the detail', out.M1.detail.perPulse?.p1 === 2000, out.M1.detail.perPulse);
}

// ---- item 3: coverage -----------------------------------------------------------------------------
{
  const series = Array.from({ length: 50 }, (_, i) => row(i, 201)).concat(Array.from({ length: 20 }, (_, i) => row(50 + i, 409)));
  const logs = Array.from({ length: 40 }, (_, i) => line(i, 201, 80)).concat(Array.from({ length: 20 }, (_, i) => line(50 + i, 409, 30)));
  const out = extract({ summary: summary({ p4_planned_arrivals: { count: 70 }, c1_409_expected: { count: 20 } }), series, logs, run: { variant: 'P', phase: 'base' }, env });
  expect('item 3: inventory 201 lines (40) < k6 201 (50) -> M1 null', out.M1.value === null && out.M1.detail.incomplete, out.M1.detail.coverage);
  expect('item 3: M2 complete stays computed', out.M2.value === 30, `M2=${out.M2.value}`);
  expect('item 3: coverage saved', out.coverage.inv201Lines === 40 && out.coverage.k6_201 === 50 && out.coverage.inv409Lines === 20 && out.coverage.k6_409 === 20, out.coverage);
  const out2 = extract({ summary: summary(), series, logs: logs.slice(0, 50), run: { variant: 'P', phase: 'base' }, env });
  expect('item 3: inventory 409 lines < k6 409 -> M2 null', out2.M2.value === null, out2.M2.detail.coverage);
}

// ---- item 8: M4 on planned arrivals ---------------------------------------------------------------
{
  // planned 100: 60 x 201, 30 x 409 (25 SOLD_OUT/LIMIT_EXCEEDED, 5 other code), 5 x 400, 5 never sent (dropped)
  const series = [];
  for (let i = 0; i < 60; i++) series.push(row(i, 201));
  for (let i = 0; i < 30; i++) series.push(row(60 + i, 409));
  for (let i = 0; i < 5; i++) series.push(row(90 + i, 400));
  const logs = series.filter((r) => r.status !== 400).map((r, i) => line(Number(r.cid.slice(4)), r.status, 40));
  const out = extract({ summary: summary({ c1_409_expected: { count: 25 }, c1_409_unexpected: { count: 5 }, dropped_iterations: { count: 5 } }), series, logs, run: { variant: 'P', phase: 'base' }, env });
  expect('item 8: M4 = (100 - 60 - 25) / 100 = 0.15', Math.abs(out.M4.value - 0.15) < 1e-12, out.M4.detail);
  expect('item 8: denominator = planned arrivals', out.M4.detail.denominator === 100);
}

// ---- item 9: dropped excludes warm-up ---------------------------------------------------------------
{
  const csv = ['metric_name,timestamp,metric_value,scenario', 'dropped_iterations,1,1,warm_up', 'dropped_iterations,2,1,warm_up', 'dropped_iterations,3,1,p2', 'dropped_iterations,4,1,prime', 'http_req_duration,5,10,measure'].join('\n');
  const by = droppedByScenario(csv);
  expect('item 9: runner counts dropped per k6 scenario name', by.warm_up === 2 && by.p2 === 1 && by.prime === 1, by);
  expect('item 9: measure-only dropped = 1', droppedMeasureOf([{ byScenario: by }]) === 1);
  const out = extract({ summary: summary({ dropped_iterations: { count: 4 } }), series: [row(0, 201)], logs: [line(0, 201, 10)], run: { variant: 'P', phase: 'base' }, env, dropped: [{ byScenario: by }] });
  expect('item 9: extractor reports measure-only dropped (1, not 4)', out.dropped_iterations === 1 && out.M4.detail.droppedAllScenarios === 4, out.M4.detail);
}

// ---- item 4: CPU max inside the measured window --------------------------------------------------------
{
  const series = [{ ...row(0, 201), t: iso(t0) }, { ...row(1, 201), t: iso(t0 + 3000) }, { t: iso(t0 - 20_000), scenario: 'warm_up', status: 201 }];
  const samples = [
    { t: iso(t0 - 20_000), pct: 95 }, // setup logins / warm-up: outside the measure
    { t: iso(t0 + 1000), pct: 40 },
    { t: iso(t0 + 2000), pct: 72 },
    { t: iso(t0 + 9000), pct: 99 }, // tail: outside
  ];
  const w = measuredWindow(series);
  const c = windowCpuMax([{ samples, cpuMaxPct: 99 }], w);
  expect('item 4: generatorCpuPct = max sample inside the measured window (72)', c.value === 72, c);
  const none = windowCpuMax([{ samples: [{ t: iso(t0 - 60_000), pct: 10 }], cpuMaxPct: 88 }], w);
  expect('item 4: no sample inside -> stricter fallback (max of whole script)', none.value === 88, none);
}

// ---- item 5: calibration truth table + gate --------------------------------------------------------------
{
  const base = { cpuMaxPct: 50, cpuLimitPct: 70, dropped: 0, requests: 2000, planned: 2000 };
  const table = [
    [{}, false],
    [{ cpuMaxPct: 70 }, false],
    [{ cpuMaxPct: 70.1 }, true],
    [{ dropped: 1 }, true],
    [{ requests: 1999 }, true],
    [{ requests: 2001 }, false],
    [{ planned: null }, true],
    [{ cpuMaxPct: null }, true],
  ];
  const bad = table.filter(([d, want]) => judgeCalibration({ ...base, ...d }).calibrationFailed !== want);
  expect(`item 5: calibrationFailed truth table (${table.length} cases)`, bad.length === 0, bad);

  const entryP = { calibratedBy: ['P'] };
  const entryF = { calibratedBy: ['F', 'P'] };
  const entryK = { calibratedBy: ['K', 'P'], calibratedByMaxLevel: 500 };
  const cal = (variant, phase = 'cal', tasks = 1) => ({ scenario: 'c1', variant, phase, tasks });
  const t = (variant, phase = 'base', tasks = 1) => ({ scenario: 'c1', variant, phase, tasks });
  const cases = [
    ['P cal covers P', calibrationCovers(cal('P'), t('P'), entryP), true],
    ['P cal covers F', calibrationCovers(cal('P'), t('F'), entryF), true],
    ['P cal does not cover N (default: own variant)', calibrationCovers(cal('P'), t('N'), {}), false],
    ['P cal, 2 tasks, does not cover a 1-task run', calibrationCovers(cal('P', 'cal', 2), t('P'), entryP), false],
    ['P cal covers K250', calibrationCovers(cal('P'), t('K', 'k250'), entryK), true],
    ['P cal does not cover K750', calibrationCovers(cal('P'), t('K', 'k750'), entryK), false],
    ['K cal-k750 covers K750', calibrationCovers(cal('K', 'cal-k750'), t('K', 'k750'), entryK), true],
    ['K cal-k250 does not cover K750', calibrationCovers(cal('K', 'cal-k250'), t('K', 'k750'), entryK), false],
    ['c2 cal does not cover c1', calibrationCovers({ ...cal('P'), scenario: 'c2' }, t('P'), entryP), false],
  ];
  for (const [name, got, want] of cases) expect(`item 5 gate: ${name}`, got === want, `got ${got}`);
}

// ---- item 10: R_recovery 409-only, INCONCLUSIVE N reps skipped -----------------------------------------------
{
  const root = mkdtempSync(path.join(os.tmpdir(), 'c1-selftest-'));
  const mkN = (rep, p409, cpu) => {
    const d = path.join(root, `c1-n-base-r${rep}`);
    mkdirSync(d, { recursive: true });
    writeFileSync(path.join(d, 'run.json'), JSON.stringify({ runId: `c1-n-base-r${rep}`, scenario: 'c1', variant: 'N', phase: 'base', rep, envCheck: { ok: true }, jobExit: 0 }));
    writeFileSync(path.join(d, 'metrics.json'), JSON.stringify({ measures: { M1: 100, M3: 0, M4: 0, entry_p95_409_ms: p409, entry_p95_all_ms: 999 }, validity: { generatorCpuPct: cpu } }));
    writeFileSync(path.join(d, 'oracle.json'), JSON.stringify({ preflight: { ok: true } }));
  };
  mkN(1, 100, 30);
  mkN(2, 200, 30);
  mkN(3, 5000, 95); // generator CPU > limit -> INCONCLUSIVE -> skipped
  const ref = nominalReference('base', root);
  expect('item 10: INCONCLUSIVE N rep skipped; median 409 p95 of the valid reps = 150', ref.value === 150 && ref.skipped.length === 1, ref);
  const rec = Array.from({ length: 20 }, (_, i) => ({ ...row(i, 409, 'rec'), duration_ms: 300 })).concat(Array.from({ length: 5 }, (_, i) => ({ ...row(20 + i, 201, 'rec'), duration_ms: 10 })));
  const out = extract({ summary: summary(), series: rec, logs: [], run: { variant: 'R', phase: 'base' }, env, evidenceDir: root });
  expect('item 10: R_recovery = recovery 409 p95 (300) / 150 = 2', out.R_recovery.value === 2, out.R_recovery.detail);
  rmSync(root, { recursive: true, force: true });
}

for (const c of checks) console.log(`${c.ok ? 'ok  ' : 'FAIL'} ${c.name}${c.ok ? '' : `\n       ${c.detail}`}`);
const ok = checks.every((c) => c.ok);
console.log(`c1 selftest: ${checks.filter((c) => c.ok).length}/${checks.length} ${ok ? 'passed' : 'FAILED'}`);
process.exit(ok ? 0 : 1);
