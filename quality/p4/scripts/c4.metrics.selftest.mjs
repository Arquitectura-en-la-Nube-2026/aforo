#!/usr/bin/env node
// Self-tests of scripts/c4.metrics.mjs (no GCP, no live job): synthetic inputs only.
//   node quality/p4/scripts/c4.metrics.selftest.mjs
// Covers: AC3 X3 (time to 100 %, sustain), AC3 X2; AC4 X1 coverage + declared-not-executed (AC4b with
// no AC4B_ID_TOKEN); AC5 X1 sliding-window success + fault-window tagging (AC5c); AC6 X1 from the
// oracle (double charge / multiple payments), never from the generator's own response codes.
import { extract } from './c4.metrics.mjs';

const checks = [];
const expect = (name, cond, detail = '') => checks.push({ name, ok: !!cond, detail: typeof detail === 'string' ? detail : JSON.stringify(detail) });

const t0 = Date.parse('2026-12-17T18:30:00Z');
const iso = (ms) => new Date(ms).toISOString();
const baseRun = (variant, extra = {}) => ({ variant, phase: 'base', logsIncomplete: false, ...extra });

// ---- AC3: X3 time-to-full, sustain, and X2 -------------------------------------------------------
{
  const series = [];
  // 25 identities x 4 seats, all succeed at t0+100ms (fills the 100-seat sector at once), hold 30 s.
  for (let i = 0; i < 25; i++)
    series.push({
      t: iso(t0 + 100), scenario: 'measure', pop: 'ac3', status: 201, duration_ms: 100, cid: `c${i}`, idem: `x${i}`,
      ac: 'AC3', identity: i, attempt: 1, quantity: 4, success: true, code: null, answeredBy: 'app',
      reservationId: `r${i}`, expiresAt: iso(t0 + 30_100),
    });
  const run = baseRun('AC3', { capacity: 100 });
  const out = extract({ summary: null, series, oracle: null, timeline: [], logs: [], run });
  expect('AC3 X3: time to 100% ~= first attempt (100 ms)', out.X3.value === 0.1, out.X3);
  expect('AC3 X3: peak held = capacity', out.X3.detail.peakHeld === 100, out.X3.detail);
  expect('AC3 X3: sustainedRatio = 1 (nothing released before the window ends)', out.X3.detail.sustainedRatio === 1, out.X3.detail);
  expect('AC3 X2: no logs -> ratio 0 (attempts known, none logged)', out.X2.value === 0 && out.X2.detail.attempts === 25, out.X2);
  // a gap: one identity's renewal fails and nothing refills before the window ends -> sustainedRatio < 1
  const seriesGap = series.slice(0, 24);
  const out2 = extract({ summary: null, series: seriesGap, oracle: null, timeline: [], logs: [], run });
  expect('AC3 X3: 24/25 still reaches capacity 96 < 100, timeToFull null', out2.X3.value === null, out2.X3);
}

// ---- AC4: coverage, success ratio, declared-not-executed -----------------------------------------
{
  const rows = Array.from({ length: 20 }, (_, i) => ({
    t: iso(t0 + i * 500), scenario: 'measure', pop: 'ac4', status: i < 18 ? 403 : 200, duration_ms: 20, cid: `c${i}`, idem: '',
    ac: 'AC4A', attempt: i + 1, service: ['orders', 'inventory', 'catalog', 'queue'][i % 4], success: i >= 18, answeredBy: 'platform', code: null, executed: true,
  }));
  const run = baseRun('AC4a');
  const out = extract({ summary: { metrics: { p4_planned_arrivals: { count: 20 } } }, series: rows, oracle: null, timeline: [], logs: [], run });
  expect('AC4 X1: 2/20 successful', out.X1.value === 0.1, out.X1);
  expect('AC4 X1: coverage ok (20 rows)', out.X1.detail.attempts === 20, out.X1.detail);

  const declared = Array.from({ length: 20 }, (_, i) => ({
    t: iso(t0 + i * 500), scenario: 'measure', pop: 'ac4', status: 0, duration_ms: 0, cid: `d${i}`, idem: '',
    ac: 'AC4B', attempt: i + 1, service: 'orders', success: false, answeredBy: 'none', code: null, executed: false,
  }));
  const run2 = baseRun('AC4b');
  const out2 = extract({ summary: { metrics: { p4_planned_arrivals: { count: 20 } } }, series: declared, oracle: null, timeline: [], logs: [], run: run2 });
  expect('AC4b X1: declared not executed -> null, never 0/20', out2.X1.value === null && /declared not executed/.test(out2.X1.detail.cause), out2.X1);
}

// ---- AC5: sliding-window success, fault-window tagging (AC5c) ------------------------------------
{
  const series = [];
  for (let cycle = 0; cycle < 20; cycle++) {
    const acceptedCount = cycle === 3 ? 90 : 60; // only cycle 3 exceeds 60 in its window
    for (let i = 0; i < 120; i++)
      series.push({
        t: iso(t0 + cycle * 135_000 + i * 500), scenario: 'measure', pop: 'ac5', status: i < acceptedCount ? 200 : 429,
        duration_ms: 30, cid: `c${cycle}-${i}`, idem: '', ac: 'AC5C', attemptCycle: cycle, seq: i, accepted: i < acceptedCount,
        code: i < acceptedCount ? null : 'RATE_LIMITED', answeredBy: 'app',
      });
  }
  const timeline = [
    { t: iso(t0 + 3 * 135_000 + 50_000), event: 'fault_start', source: 'job', detail: '' },
    { t: iso(t0 + 3 * 135_000 + 52_000), event: 'fault_end', source: 'job', detail: '' },
  ];
  const run = baseRun('AC5c');
  const out = extract({ summary: null, series, oracle: null, timeline, logs: [], run });
  expect('AC5c X1: 1/20 successful (only the bypassed cycle)', out.X1.value === 0.05, out.X1);
  expect('AC5c: the successful cycle is tagged duringFault', out.X1.detail.perCycle.find((c) => c.cycle === 3)?.duringFault === true, out.X1.detail.perCycle[3]);
  expect('AC5c: other cycles are not tagged duringFault', out.X1.detail.perCycle.find((c) => c.cycle === 0)?.duringFault === false, out.X1.detail.perCycle[0]);
}

// ---- AC6: success from the oracle, never from the generator's own response codes ------------------
{
  const series = [{ t: iso(t0), scenario: 'measure', pop: 'ac6', step: 'order_created', ac: 'AC6A', status: 201, duration_ms: 0, cid: 'c0', idem: '', orderId: 'o1' }];
  for (let i = 1; i <= 20; i++)
    series.push({
      t: iso(t0 + i * 500), scenario: 'measure', pop: 'ac6', step: 'replay', ac: 'AC6A', status: 200, duration_ms: 30,
      cid: `c${i}`, idem: '', attempt: i, orderId: 'o1', paymentId: 'p1', notificationId: 'n1', captureSource: 'reconstructed-no-secret',
    });
  const run = baseRun('AC6a');
  const blocked = extract({ summary: null, series, oracle: { consistency: { ordersWithMultiplePayments: 0 }, psp: { doubleCharges: 0 } }, timeline: [], logs: [], run });
  const vuln = extract({ summary: null, series, oracle: { consistency: { ordersWithMultiplePayments: 0 }, psp: { doubleCharges: 1 } }, timeline: [], logs: [], run });
  const noOracle = extract({ summary: null, series, oracle: null, timeline: [], logs: [], run });
  expect('AC6 X1: all 200 responses but oracle shows no double charge -> 0 (signature blocked it)', blocked.X1.value === 0, blocked.X1);
  expect('AC6 X1: oracle doubleCharges=1 -> 1, even though every HTTP response was 200', vuln.X1.value === 1, vuln.X1);
  expect('AC6 X1: no oracle data at all -> null (INCOMPLETE), never assumed 0', noOracle.X1.value === null, noOracle.X1);
  expect('AC6 X1: captureSource caveat is reported in the detail', /necessarily-wrong signature/.test(blocked.X1.detail.note), blocked.X1.detail.note);
  const coverageGap = extract({ summary: null, series: series.slice(0, 15), oracle: { psp: { doubleCharges: 0 } }, timeline: [], logs: [], run });
  expect('AC6 X1: coverage guard (fewer than 20 replay rows) -> null', coverageGap.X1.value === null, coverageGap.X1);
}

// ---- calibration phase and TRIAGE-like unknown variants return {} --------------------------------
{
  const out = extract({ summary: null, series: [], oracle: null, timeline: [], logs: [], run: baseRun('AC4a', { phase: 'cal' }) });
  expect('calibration phase -> {} (no c4 variant is calibrationRequired)', Object.keys(out).length === 0, out);
}

const failed = checks.filter((c) => !c.ok);
for (const c of checks) console.log(`${c.ok ? 'ok  ' : 'FAIL'} ${c.name}${c.ok ? '' : ` — ${c.detail}`}`);
console.log(`c4 selftest: ${checks.length - failed.length}/${checks.length} passed`);
process.exit(failed.length ? 1 : 0);
