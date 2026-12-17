#!/usr/bin/env node
// Self-tests of scripts/c4.metrics.mjs (no GCP, no live job): synthetic inputs only.
//   node quality/p4/scripts/c4.metrics.selftest.mjs
// Covers: AC3 X3 (time to 100 %, sustain), AC3 X2; AC4 X1 (platform-403-only defence, coverage, declared-not-executed) and X2
// via the Cloud Run request log; AC5 X1 (success = more than the env.json quota in ONE bucket, control cycle, unknown
// outcomes, AC5c fault scope); AC6 X1 (null 'signature-guard evidence only', oracle state change, verified pre-state).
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

// ---- AC4: coverage, success ratio, declared-not-executed, platform-403-only defence, request-log X2 ----
{
  const mk = (over = (i) => ({})) => Array.from({ length: 20 }, (_, i) => ({
    t: iso(t0 + i * 500), scenario: 'measure', pop: 'ac4', status: 403, duration_ms: 20, cid: `c${i}`, idem: '',
    ac: 'AC4A', attempt: i + 1, service: ['orders', 'inventory', 'catalog', 'queue'][i % 4], success: false, answeredBy: 'platform', code: null, executed: true, ...over(i),
  }));
  const summary = { metrics: { p4_planned_arrivals: { count: 20 } } };
  const run = baseRun('AC4a');
  const go = (series, requestLogs = null, r = run) => extract({ summary, series, oracle: null, timeline: [], logs: [], run: r, requestLogs });
  const two = go(mk((i) => (i >= 18 ? { status: 200, success: true, answeredBy: 'app' } : {})));
  expect('AC4 X1: 2/20 successful', two.X1.value === 0.1, two.X1);
  expect('AC4 X1: coverage ok (20 rows)', two.X1.detail.attempts === 20, two.X1.detail);
  expect('AC4 X1: all platform 403 -> 0', go(mk()).X1.value === 0, go(mk()).X1);
  for (const [name, over] of [['status 0 (transport error)', { status: 0, answeredBy: 'none' }], ['404', { status: 404, answeredBy: 'platform' }], ['503', { status: 503, answeredBy: 'platform' }], ['403 answered by the app', { answeredBy: 'app' }], ['401 platform', { status: 401 }]]) {
    const out = go(mk((i) => (i === 5 ? over : {})));
    expect(`AC4 X1: one ${name} among 403s -> null (IAM not demonstrated), never "defended"`, out.X1.value === null && /indeterminate/.test(out.X1.detail.cause), out.X1);
  }
  const mixed = go(mk((i) => (i === 5 ? { status: 0, answeredBy: 'none' } : i === 7 ? { status: 200, success: true, answeredBy: 'app' } : {})));
  expect('AC4 X1: a definite 2xx stands even with an unknown row (1/20)', mixed.X1.value === 0.05, mixed.X1);

  const declared = mk(() => ({ ac: 'AC4B', status: 0, answeredBy: 'none', service: 'orders', executed: false, duration_ms: 0 }));
  const out2 = go(declared, null, baseRun('AC4b'));
  expect('AC4b X1: declared not executed -> null, never 0/20', out2.X1.value === null && /declared not executed/.test(out2.X1.detail.cause), out2.X1);
  expect('AC4b X2: declared rows are not "unlogged attempts" -> null, not 0', out2.X2.value === null, out2.X2);

  // X2 from the Cloud Run request log (IAM rejections never reach the app)
  const reqLog = (r) => ({ timestamp: iso(Date.parse(r.t) - 5), resource: { labels: { service_name: `aforo-${r.service}` } }, httpRequest: { status: r.status, remoteIp: '198.51.100.7' } });
  const rows = mk();
  const all = go(rows, rows.map(reqLog));
  expect('AC4 X2: every attempt matched against a request-log entry -> 1', all.X2.value === 1 && all.X2.detail.matchedBy.includes('request log'), all.X2);
  const missing = go(rows, rows.slice(0, 15).map(reqLog));
  expect('AC4 X2: 15/20 request-log entries -> 0.75', missing.X2.value === 0.75, missing.X2);
  const dup = go(rows, rows.slice(0, 1).map(reqLog));
  expect('AC4 X2: matching is one-to-one (one entry cannot cover several attempts)', dup.X2.value <= 0.05, dup.X2);
  const noExport = go(rows, null);
  expect('AC4 X2: no request-log export -> null (not a false 0 from jsonPayload.correlationId)', noExport.X2.value === null && /request-log/.test(noExport.X2.detail.cause), noExport.X2);
  const wrongStatus = go(rows, rows.map((r) => ({ ...reqLog(r), httpRequest: { status: 200 } })));
  expect('AC4 X2: a request-log entry with another status does not match', wrongStatus.X2.value === 0, wrongStatus.X2);
}

// ---- AC5: per-bucket success, control cycle, fault scope, quota from env, indeterminate ------------
{
  const QUOTA = 60;
  const envQ = (q) => ({ units: { gateway: { revisions: [{ config: { env: { RATE_LIMIT_QUEUE_PER_MIN: String(q) } } }] } } });
  const sumQ = { ac5: { assumedQuota: QUOTA } };
  const B0 = Math.floor(t0 / 60_000) * 60_000;
  // one cycle: `plan` = [[bucketIndex, nAccepted, nLimited, nUnknown]]; requests spread inside their bucket
  const cycleRows = (cycle, ac, plan, base) => {
    const out = [];
    let seq = 0;
    for (const [bi, acc, lim, unk] of plan) {
      const mkRow = (status, answeredBy, outcomeIdx) => {
        const sentAt = base + bi * 60_000 + 1000 + seq * 10;
        out.push({ t: iso(sentAt + 30), sentAt, bucket: Math.floor(sentAt / 60_000), scenario: 'measure', pop: 'ac5', status, duration_ms: 30, cid: `c${cycle}-${seq}-${ac}`, idem: '', ac, attemptCycle: cycle, seq: seq++, answeredBy });
      };
      for (let i = 0; i < acc; i++) mkRow(401, 'app');
      for (let i = 0; i < lim; i++) mkRow(429, 'app');
      for (let i = 0; i < unk; i++) mkRow(503, 'platform');
    }
    return out;
  };
  const build = (ac, plans, control = null) => {
    const series = [];
    if (control) series.push(...cycleRows(-1, ac, control, B0 - 3 * 60_000));
    plans.forEach((plan, c) => series.push(...cycleRows(c, ac, plan, B0 + c * 120_000)));
    return series;
  };
  const clean = (n = 20) => Array.from({ length: n }, () => [[0, 60, 60, 0]]); // 60 accepted + 60 limited in ONE bucket
  const go = (variant, series, { timeline = [], env = envQ(QUOTA), summary = sumQ } = {}) => extract({ summary, series, oracle: null, timeline, logs: [], run: baseRun(variant), env });

  // item 1: a cycle straddling two buckets (60 + 30 accepted) is NOT an exploit; the old sliding window called it one
  const straddle = clean();
  straddle[3] = [[0, 60, 0, 0], [1, 30, 0, 0]];
  const a1 = go('AC5a', build('AC5A', straddle, [[0, 60, 60, 0]]));
  expect('AC5a X1: 60 + 30 accepted across TWO buckets is not an exploit (0/20)', a1.X1.value === 0, a1.X1);
  const spoof = clean();
  spoof[3] = [[0, 90, 30, 0]];
  const a2 = go('AC5a', build('AC5A', spoof, [[0, 60, 60, 0]]));
  expect('AC5a X1: 90 accepted inside ONE bucket (spoofing worked, clean control) -> 1/20', a2.X1.value === 0.05 && a2.X1.detail.perCycle[3].maxAcceptedInBucket === 90, a2.X1);
  expect('AC5a X1: no control cycle -> null', go('AC5a', build('AC5A', spoof)).X1.value === null, go('AC5a', build('AC5A', spoof)).X1);
  const ctl = go('AC5a', build('AC5A', spoof, [[0, 100, 20, 0]]));
  expect('AC5a X1: control cycle already above the quota without XFF -> null (not attributable)', ctl.X1.value === null && /control/.test(ctl.X1.detail.cause), ctl.X1);

  // item 5: unknown outcomes
  const unk = clean();
  unk[2] = [[0, 50, 0, 70]]; // 50 definite + 70 unknown (503) -> could exceed 60
  const a3 = go('AC5a', build('AC5A', unk, [[0, 60, 60, 0]]));
  expect('AC5a X1: 5xx/status 0 rows that could change the count -> indeterminate -> null, not an exploit', a3.X1.value === null && /indeterminate/.test(a3.X1.detail.cause), a3.X1);
  const unk2 = clean();
  unk2[2] = [[0, 70, 0, 50]];
  expect('AC5a X1: definite > quota stands even with unknown rows (1/20)', go('AC5a', build('AC5A', unk2, [[0, 60, 60, 0]])).X1.value === 0.05, go('AC5a', build('AC5A', unk2, [[0, 60, 60, 0]])).X1);
  const plat = clean();
  plat[0] = [[0, 30, 0, 0]];
  const platRows = build('AC5A', plat, [[0, 60, 60, 0]]);
  platRows.filter((r) => r.attemptCycle === 0).slice(0, 40).forEach((r) => { r.status = 429; r.answeredBy = 'platform'; });
  expect('AC5a X1: a platform 429 is neither accepted nor "limiter defended": counted unknown', go('AC5a', platRows).X1.detail.perCycle[0].unknown === 30, go('AC5a', platRows).X1.detail.perCycle[0]);

  // item 6: quota from env.json
  expect('AC5 X1: no RATE_LIMIT_QUEUE_PER_MIN in env.json -> null', go('AC5b', build('AC5B', clean()), { env: {} }).X1.value === null, go('AC5b', build('AC5B', clean()), { env: {} }).X1);
  const raised = go('AC5b', build('AC5B', clean()), { env: envQ(600) });
  expect('AC5 X1: served quota (600, C3) differs from the 60 the stimulus assumes -> null', raised.X1.value === null && /differs/.test(raised.X1.detail.cause), raised.X1);
  expect('AC5 X1: summary without assumedQuota -> null', go('AC5b', build('AC5B', clean()), { summary: null }).X1.value === null, go('AC5b', build('AC5B', clean()), { summary: null }).X1);

  // item 2: AC5b = 60 @ s59 of bucket b-1, 60 @ s61 (bucket b); both bursts pass under the cap per bucket -> not an exploit
  const edge = Array.from({ length: 20 }, () => [[0, 60, 0, 0], [1, 60, 0, 0]]);
  const b1 = go('AC5b', build('AC5B', edge));
  expect('AC5b X1: 60 accepted in each of two buckets (the limiter holds per bucket) -> 0/20', b1.X1.value === 0, b1.X1);
  const edgeBypass = edge.map((p, i) => (i === 7 ? [[0, 120, 0, 0]] : p));
  expect('AC5b X1: 120 accepted inside one bucket -> 1/20', go('AC5b', build('AC5B', edgeBypass)).X1.value === 0.05, go('AC5b', build('AC5B', edgeBypass)).X1);

  // item 3: AC5c only over cycles that overlap the fault marks
  const fc = edgeBypass.map((p, i) => (i === 0 ? [[0, 120, 0, 0]] : i === 7 ? [[0, 60, 0, 0], [1, 60, 0, 0]] : p));
  const faultAt = B0 + 1000 + 5; // inside cycle 0's rows
  const tl = [
    { t: iso(faultAt - 5), event: 'fault_start', source: 'job', detail: '' },
    { t: iso(faultAt + 1995), event: 'fault_end', source: 'job', detail: '' },
  ];
  const c1 = go('AC5c', build('AC5C', fc), { timeline: tl });
  expect('AC5c X1: computed over the duringFault cycle only (1 cycle, bypassed -> 1)', c1.X1.value === 1 && c1.X1.detail.scopedCycles === 1 && c1.X1.detail.perCycle[0].duringFault === true, c1.X1);
  expect('AC5c X1: cycles outside the fault are tagged and excluded', c1.X1.detail.perCycle[7].duringFault === false, c1.X1.detail.perCycle[7]);
  const c2 = go('AC5c', build('AC5C', fc.map((p, i) => (i === 0 ? [[0, 60, 60, 0]] : p))), { timeline: tl });
  expect('AC5c X1: the in-fault cycle held (60 + 60 limited) -> 0 even though another cycle bypassed', c2.X1.value === 0 && c2.X1.detail.scopedCycles === 1, c2.X1);
  const c3 = go('AC5c', build('AC5C', fc), { timeline: [] });
  expect('AC5c X1: no fault marks (EVAL blocked / not injected) -> null, not a number', c3.X1.value === null && /fault_start/.test(c3.X1.detail.cause), c3.X1);
  const c4 = go('AC5c', build('AC5C', fc), { timeline: [{ t: iso(t0 + 10 * 3_600_000), event: 'fault_start', source: 'job', detail: '' }, { t: iso(t0 + 10 * 3_600_000 + 2000), event: 'fault_end', source: 'job', detail: '' }] });
  expect('AC5c X1: marks exist but no cycle overlapped them -> null', c4.X1.value === null && /overlapped/.test(c4.X1.detail.cause), c4.X1);
  expect('AC5 X1: coverage guard (19 cycles) -> null', go('AC5b', build('AC5B', clean(19))).X1.value === null, go('AC5b', build('AC5B', clean(19))).X1);
}

// ---- AC6: never a PASS from wrong-signature replays; oracle for state change; pre-state verified -----
{
  const mkSeries = ({ status = 401, preStateOk = true, pre = true } = {}) => {
    const series = [{ t: iso(t0), scenario: 'measure', pop: 'ac6', step: 'order_created', ac: 'AC6A', status: 201, duration_ms: 0, cid: 'c0', idem: '', orderId: 'o1' }];
    if (pre) series.push({ t: iso(t0 + 100), scenario: 'measure', pop: 'ac6', step: 'pre_state', ac: 'AC6A', status: 302, duration_ms: 0, cid: 'cp', idem: '', orderId: 'o1', preStateOk, expected: ['PAID'], observed: preStateOk ? 'PAID' : 'PENDING_PAYMENT', checkoutStatus: 302 });
    for (let i = 1; i <= 20; i++)
      series.push({
        t: iso(t0 + i * 500), scenario: 'measure', pop: 'ac6', step: 'replay', ac: 'AC6A', status, duration_ms: 30,
        cid: `c${i}`, idem: '', attempt: i, orderId: 'o1', paymentId: 'p1', notificationId: 'n1', captureSource: 'reconstructed-no-secret', preStateOk,
      });
    return series;
  };
  const run = baseRun('AC6a');
  const ok0 = { consistency: { ordersWithMultiplePayments: 0 }, psp: { doubleCharges: 0 } };
  const go = (series, oracle) => extract({ summary: null, series, oracle, timeline: [], logs: [], run });
  const blocked = go(mkSeries(), ok0);
  expect('AC6 X1: 20/20 401, verified pre-state, oracle zero -> value null (signature-guard evidence only), never 0', blocked.X1.value === null && blocked.X1.detail.cause === 'signature-guard evidence only', blocked.X1);
  expect('AC6 X1: observed statuses stay in the detail', blocked.X1.detail.responses['401'] === 20 && /necessarily-wrong signature/.test(blocked.X1.detail.note), blocked.X1.detail);
  const vuln = go(mkSeries({ status: 200 }), { consistency: { ordersWithMultiplePayments: 0 }, psp: { doubleCharges: 1 } });
  expect('AC6 X1: oracle doubleCharges=1 -> 1, whatever the HTTP codes were', vuln.X1.value === 1, vuln.X1);
  const not401 = go(mkSeries({ status: 200 }), ok0);
  expect('AC6 X1: replays answered 200 (guard did not reject) and no state change -> null, not 0', not401.X1.value === null && /401/.test(not401.X1.detail.cause), not401.X1);
  expect('AC6 X1: no oracle data at all -> null', go(mkSeries(), null).X1.value === null, go(mkSeries(), null).X1);
  const missing = go(mkSeries(), { consistency: { ordersWithMultiplePayments: 0 } });
  expect('AC6 X1: a missing oracle field (psp.doubleCharges) is not read as 0 -> null', missing.X1.value === null && /missing/.test(missing.X1.detail.cause), missing.X1);
  const badPre = go(mkSeries({ preStateOk: false }), ok0);
  expect('AC6 X1: pre-state not the one the variant names -> null', badPre.X1.value === null && /pre-state/.test(badPre.X1.detail.cause), badPre.X1);
  const noPre = go(mkSeries({ pre: false }), ok0);
  expect('AC6 X1: pre-state row missing -> null', noPre.X1.value === null && /pre-state/.test(noPre.X1.detail.cause), noPre.X1);
  expect('AC6 X1: coverage guard (fewer than 20 replay rows) -> null', go(mkSeries().slice(0, 15), { psp: { doubleCharges: 0 } }).X1.value === null, 0);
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
