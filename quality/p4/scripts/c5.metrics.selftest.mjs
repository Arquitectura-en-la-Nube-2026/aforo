#!/usr/bin/env node
// Self-tests of the C5 extractor (no GCP, no network): synthetic inputs only. Review 32 rules (DEVIATIONS section 15).
//   node quality/p4/scripts/c5.metrics.selftest.mjs
import { combine, extract, phases } from './c5.metrics.mjs';
import { markCommand, shiftStep } from './c5.shift.mjs';

const checks = [];
const expect = (name, cond, detail = '') => checks.push({ name, ok: !!cond, detail: typeof detail === 'string' ? detail : JSON.stringify(detail) });
const T0 = Date.parse('2026-12-17T16:00:00Z');
const iso = (s) => new Date(T0 + s * 1000).toISOString();
const config = { validity: { baselineMinN: 200, baselineMinSpanS: 60, warmUp: { requests: 150, minShare: 0.9 } }, ttlSec: 480, limits: { D1: 0, D2: 1.5 } };

/** 2 POST/s from 0 to `endS`; `mod(row, tS)` may alter a row. */
function build({ endS = 600, mod = () => {}, warm = 150, marks } = {}) {
  const series = [];
  for (let k = 0; k < endS * 2; k++) {
    const tS = 0.5 * k + 0.1; // completion time, duration 100 ms
    const r = { scenario: 'measure', pop: 'order', status: 201, duration_ms: 100, t: iso(tS), idem: '', cid: '' };
    mod(r, tS);
    series.push(r);
  }
  for (let k = 0; k < warm; k++) series.push({ scenario: 'warm_up', pop: 'warm', status: 201, duration_ms: 90, t: iso(-30 + k * 0.2) });
  const timeline = (marks ?? [
    ['deploy_start', 150], ['shift_start', 300], ['revision_100', 310], ['shift_start', 330], ['revision_100', 338],
  ]).map(([event, s]) => ({ t: iso(s), event, source: 'operator p4-mark' }));
  return { series, timeline, summary: { metrics: { dropped_iterations: { count: 0 } } }, config };
}
const slowAt = (from, to, ms, status = 201) => (r, tS) => {
  if (tS >= from && tS <= to) {
    r.duration_ms = ms;
    r.status = status;
  }
};

// ---- baseline ends at deploy_start - 10 s (steps 2-4 run under load before the shift)
{
  // slow period 140..149 s sits inside deploy (after deploy_start - 10 s): it must not enter the baseline
  const m = extract(build({ mod: slowAt(141, 149, 5000) }));
  expect('baseline ends at deploy_start - 10 s (not at shift_start - 10 s)', m.D2.detail.baseline.to === iso(140), m.D2.detail.baseline);
  expect('baseline p95 not polluted by the slow deploy period; D2 = 1', m.D2.value === 1, m.D2);
  const none = extract(build({ marks: [['shift_start', 300], ['revision_100', 310], ['shift_start', 330], ['revision_100', 338]] }));
  expect('no deploy_start mark -> D2 null, D1 still evaluated', none.D2.value === null && none.D1.value === 0 && /deploy_start/.test(none.D2.detail.baseline.cause), none.D2.detail.baseline);
  expect('phases(): deploy_start is the last mark at/before the rollout shift', phases(build({ marks: [['deploy_start', 100], ['deploy_start', 150], ['shift_start', 300], ['revision_100', 310]] }).timeline).deployStart === T0 + 150_000);
}

// ---- D2 includes failed POSTs at their measured duration
{
  const m = extract(build({ mod: slowAt(300, 305, 20000, 504) }));
  expect('D2: failed POSTs (504 at 20 s) count in the sample -> ratio > 1.5 wins', m.D2.value > 1.5, m.D2.detail);
  expect('D1 sees the same failures', m.D1.value > 0, m.D1.value);
}

// ---- a FAIL in either window wins over null in the other
{
  const ok = build({ endS: 380, mod: slowAt(300, 303, 20000, 504) }); // load ends before the rollback window end -> rollback not covered (null)
  const m = extract(ok);
  expect('D1: rollout violation wins over an uncovered rollback window', m.D1.detail.rollbackD1 === null && m.D1.value > 0, m.D1.detail.rolloutD1);
  const m2 = extract(build({ endS: 380 }));
  expect('D1: no violation + one window null -> null', m2.D1.value === null, m2.D1.value);
  expect('combine(): violation wins, null otherwise, invalid forces null', combine([null, 3], 1) === 3 && combine([null, 1], 1) === null && combine([0, 0], 0) === 0 && combine([0, 0], 0, 'x') === null && combine([5, 0], 0, 'x') === 5);
}

// ---- baseline minimum n and span
{
  const m = extract(build({ marks: [['deploy_start', 60], ['shift_start', 300], ['revision_100', 310], ['shift_start', 330], ['revision_100', 338]] }));
  expect('baseline n < 200 -> D2 null with cause', m.D2.value === null && /< 200/.test(m.D2.detail.baseline.cause), m.D2.detail.baseline);
  const m2 = extract({ ...build({ marks: [['deploy_start', 100], ['shift_start', 300], ['revision_100', 310], ['shift_start', 330], ['revision_100', 338]] }), config: { ...config, validity: { ...config.validity, baselineMinN: 10, baselineMinSpanS: 100 } } });
  expect('baseline span < minimum -> D2 null with cause', m2.D2.value === null && /spans/.test(m2.D2.detail.baseline.cause), m2.D2.detail.baseline);
}

// ---- TTL expiries: windows must end before measureStart + ttlSec
{
  const m = extract(build({ marks: [['deploy_start', 300], ['shift_start', 440], ['revision_100', 450], ['shift_start', 470], ['revision_100', 478]] }));
  expect('window ending after measureStart + ttlSec -> D2 null (ttlConfounded), D1 kept', m.D2.value === null && m.D1.detail.rollback.ttlConfounded === true && m.D1.value === 0, m.D2.detail);
  const ok = extract(build());
  expect('windows before the TTL are not confounded', ok.D1.detail.rollout.ttlConfounded === false && ok.D1.detail.rollback.ttlConfounded === false);
}

// ---- warm-up readiness >= 90 % of 150
{
  const bad = extract(build({ warm: 134 }));
  expect('warm-up 134/150 (< 135) -> not ready: D1/D2 null', bad.D1.value === null && bad.D2.value === null && /warm-up/.test(bad.D1.detail.notReady), bad.D1.detail.notReady);
  const edge = extract(build({ warm: 135 }));
  expect('warm-up 135/150 (= 90 %) -> ready', edge.D1.value === 0 && edge.D2.value === 1, [edge.D1.value, edge.D2.value]);
  const viol = extract({ ...build({ warm: 100, mod: slowAt(300, 305, 20000, 504) }) });
  expect('not ready never hides a visible violation', viol.D1.value > 0 && viol.D2.value > 1.5, [viol.D1.value, viol.D2.value]);
}

// ---- shift_start from the gh step timestamp
{
  const view = { jobs: [{ name: 'deploy', steps: [{ name: 'Deploy without traffic', startedAt: '2026-12-17T16:04:00Z' }, { name: 'Shift traffic', startedAt: '2026-12-17T16:05:12Z', completedAt: '2026-12-17T16:05:20Z', conclusion: 'success' }] }] };
  const s = shiftStep(view);
  expect('shift_start = the "Shift traffic" step startedAt (ms ISO)', s.startedAt === '2026-12-17T16:05:12.000Z' && markCommand(s.startedAt) === 'make p4-mark EVENT=shift_start T=2026-12-17T16:05:12.000Z', s);
  let threw = false;
  try {
    shiftStep({ jobs: [{ name: 'deploy', steps: [{ name: 'Shift traffic' }] }] });
  } catch {
    threw = true;
  }
  expect('a step that never started is refused', threw);
}

const failed = checks.filter((c) => !c.ok);
for (const c of checks) console.log(`${c.ok ? 'ok  ' : 'FAIL'} ${c.name}${c.ok ? '' : ` ${c.detail}`}`);
console.log(`c5 selftest: ${checks.length - failed.length}/${checks.length}`);
process.exit(failed.length ? 1 : 0);
