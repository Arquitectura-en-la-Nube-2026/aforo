#!/usr/bin/env node
// Self-tests of the C3 package (no GCP, no network): synthetic inputs only.
//   node quality/p4/scripts/c3.metrics.selftest.mjs
import { decide, exportCommand } from './c3-gate.mjs';
import { causeOf, planOffsets, sseParser } from './c3-sse.mjs';
import { concurrentStreams, extract, instancesAt, queueLines } from './c3.metrics.mjs';

const checks = [];
const expect = (name, cond, detail = '') => checks.push({ name, ok: !!cond, detail: typeof detail === 'string' ? detail : JSON.stringify(detail) });
const T0 = Date.parse('2026-12-17T16:00:00Z');
const iso = (ms) => new Date(ms).toISOString();
const EVENT = '8f1b2c3d-0000-4000-8000-000000000001';

// ---- stimulus plan ----------------------------------------------------------------------------------------------
const base = { phases: [{ ratePerS: 50, buyers: 3000 }], shards: 30 };
const all = Array.from({ length: 30 }, (_, k) => planOffsets({ ...base, task: k }).offsets).flat().sort((a, b) => a - b);
expect('BASE: 30 tasks x 100 = 3000 arrivals over 60 s at 50/s', all.length === 3000 && Math.abs(all.at(-1) - 59980) <= 20 && Math.abs(all[1] - all[0] - 20) <= 1, [all.length, all[0], all.at(-1)]);
const flash = { phases: [{ ratePerS: 180, buyers: 1800 }, { ratePerS: 24, buyers: 1200 }], shards: 30 };
const fo = Array.from({ length: 30 }, (_, k) => planOffsets({ ...flash, task: k }).offsets).flat();
expect('FLASH: 1800 buyers in the first 10 s, 1200 in the next 50 s', fo.filter((o) => o < 10_000).length === 1800 && fo.length === 3000 && planOffsets({ ...flash, task: 0 }).nominalEndMs === 60_000, fo.filter((o) => o < 10_000).length);
let threw = false;
try {
  planOffsets({ phases: [{ ratePerS: 50, buyers: 3001 }], shards: 30, task: 0 });
} catch {
  threw = true;
}
expect('arrivals that do not split over the tasks are refused (never rounded down)', threw);

// ---- SSE parser and causes --------------------------------------------------------------------------------------
{
  const ev = [];
  const feed = sseParser((n, d) => ev.push([n, d]));
  feed(': keepalive\n\nevent: position\ndata: {"position":3}\n\nevent: adm');
  feed('itted\r\ndata: {"state":"ADMITTED"}\r\n\r\n');
  expect('SSE parser: keep-alive ignored, event split across chunks', ev.length === 2 && ev[1][0] === 'admitted' && ev[0][1].includes('"position":3'), ev);
  const un = [];
  const f2 = sseParser((n, d) => un.push(n));
  f2('event: admitted\ndata: {}');
  expect('SSE parser: an unterminated block is not dispatched (spec)', un.length === 0);
}
expect('causeOf: platform 429 vs app 429 vs 503 vs cut vs never opens', [
  causeOf('join', { status: 429, answeredBy: 'platform' }).cause === 'platform_429',
  causeOf('join', { status: 429, answeredBy: 'app', code: 'RATE_LIMITED' }).cause === 'app_429_RATE_LIMITED',
  causeOf('stream', { status: 503, answeredBy: 'platform' }).cause === 'http_503',
  causeOf('stream', { status: 200, close: 'eof' }).cause === 'stream_cut',
  causeOf('stream', { status: 0, close: 'open_error' }).cause === 'never_opens',
  causeOf('stream', { status: 200, close: 'timeout' }).cause === 'timeout_120s',
].every(Boolean));

// ---- synthetic C3 run ---------------------------------------------------------------------------------------------
const TASKS = 2;
const PER = 5;
function buildRun({ lostBuyers = [], fail5xx = [], dropBuyerRow = false, probeOk = true, logsIncomplete = false } = {}) {
  const series = [];
  const sums = [];
  let n = 0;
  for (let k = 0; k < TASKS; k++) {
    for (let i = 0; i < PER; i++, n++) {
      const t = T0 + 1000 * n;
      const lost = lostBuyers.includes(n);
      const joinStatus = fail5xx.includes(n) ? 503 : 201;
      const dur = n === 9 ? 3000 : 100 + n; // one slow join
      series.push({ t: iso(t + dur), scenario: 'measure', pop: 'join', status: joinStatus, duration_ms: dur, cid: 'c', idem: '', buyer: `t${k}-b${i}`, timeoutMs: 20000, answeredBy: 'app', code: null });
      if (joinStatus === 201) series.push({ t: iso(t + dur + 4000), scenario: 'measure', pop: 'stream', status: 200, duration_ms: 20, cid: 'c', idem: '', buyer: `t${k}-b${i}`, lifeMs: 4000, close: lost ? 'eof' : 'admitted', answeredBy: 'app' });
      if (!(dropBuyerRow && n === 3))
        series.push({ t: iso(t + dur + 4000), scenario: 'measure', pop: 'buyer', status: lost || joinStatus !== 201 ? 0 : 200, duration_ms: 4100, cid: 'c', idem: '', buyer: `t${k}-b${i}`, outcome: lost || joinStatus !== 201 ? 'not_admitted' : 'admitted', phase: joinStatus !== 201 ? 'join' : 'stream', cause: joinStatus !== 201 ? 'http_503' : 'stream_cut', tJoinMs: t, tAdmittedMs: t + dur + 4000, tEndMs: t + dur + 4000, rejoin: lost ? { status: 201, kept: n % 2 === 0 } : undefined });
    }
    sums.push({ metrics: { p4_planned_arrivals: { count: PER }, dropped_iterations: { count: 0 } }, c3: { firstArrivalMs: T0 + k * 1000, loginsStart: iso(T0 - 20000), lateStartS: 0, lateArrivals: 0, maxLagMs: 5 } });
  }
  const end = T0 + 1000 * (n - 1);
  // probes: two probes, the second admitted 7 s after the end of the arrivals
  series.push({ t: iso(end + 3000), scenario: 'recovery', pop: 'probe', status: 0, duration_ms: 3000, cid: 'p', idem: '', outcome: 'not_admitted', cause: 'stream_cut', tEndMs: end + 3000 });
  series.push({ t: iso(end + 9000), scenario: 'recovery', pop: 'probe', status: probeOk ? 200 : 0, duration_ms: 3000, cid: 'p', idem: '', outcome: probeOk ? 'admitted' : 'not_admitted', cause: 'stream_cut', tAdmittedMs: end + 7000, tEndMs: end + 9000 });
  const line = (svc, instance, ms, route, status, latencyMs = 100) => ({ timestamp: iso(ms), resource: { labels: { service_name: svc } }, labels: { instanceId: instance }, jsonPayload: { message: 'http.request', route: `/api/v1/queue/${EVENT}/${route}`, status, latencyMs } });
  const logs = [];
  for (let i = 0; i < TASKS * PER; i++) {
    logs.push(line('aforo-gateway', i < 4 ? 'g1' : i < 7 ? 'g2' : 'g3', T0 + 1000 * i + 200, 'join', 201));
    logs.push(line('aforo-gateway', i < 4 ? 'g1' : i < 7 ? 'g2' : 'g3', T0 + 1000 * i + 4300, 'stream', 200, 4000));
    logs.push(line('aforo-queue', i < 6 ? 'q1' : 'q2', T0 + 1000 * i + 150, 'join', 201));
  }
  const pt = (end, v) => ({ interval: { endTime: iso(end) }, value: { int64Value: String(v) } });
  const monitoring = {
    series: {
      instance_count: [
        { resource: { labels: { service_name: 'aforo-gateway' } }, metric: { labels: { state: 'idle' } }, points: [pt(T0 - 10_000, 1)] },
        { resource: { labels: { service_name: 'aforo-queue' } }, metric: { labels: { state: 'idle' } }, points: [pt(T0 - 10_000, 1)] },
      ],
      startup_latencies: [{ resource: { labels: { service_name: 'aforo-gateway' } }, points: [{ interval: { endTime: iso(T0 + 20000) }, value: { distributionValue: { mean: 3500 } } }] }],
    },
  };
  return { summary: sums, series, logs, monitoring, run: { variant: 'BASE', phase: 'base', rep: 1, tasks: TASKS, eventId: EVENT, logsIncomplete } };
}
const val = (r, id) => r[id]?.value;
{
  const r = extract(buildRun());
  expect('S1 = p95 over all arrivals (slow join included)', val(r, 'S1') === 3000, r.S1);
  expect('S2 = 0 with complete logs and no 5xx', val(r, 'S2') === 0, r.S2);
  expect('S3 = 0 when every buyer is admitted', val(r, 'S3') === 0, r.S3);
  expect('S4 = admitted probe - end of arrivals (7 s)', val(r, 'S4') === 7, r.S4);
  expect('S5 = first request start of the 2nd gateway instance (4.1 s after the first arrival)', val(r, 'S5') === 4.1, r.S5);
  expect('S6 counts requests of extra instances in the startup window', typeof val(r, 'S6') === 'number' && val(r, 'S6') >= 2, r.S6);
  expect('concurrent streams reported', r.S3.detail.environment.streams.peak >= 1, r.S3.detail.environment.streams);
}
{
  const r = extract(buildRun({ lostBuyers: [1, 2], fail5xx: [6] }));
  expect('S3 = lost / planned with breakdown and re-join', val(r, 'S3') === 3 / 10 && r.S3.detail.byCause.stream_cut === 2 && r.S3.detail.byCause.http_503 === 1 && r.S3.detail.rejoin.attempted === 2, r.S3.detail);
  expect('S2 > 0 from the client 5xx without needing the logs', val(r, 'S2') >= 1, r.S2);
  expect('S1 censors the failed join at its timeout (no PASS bias)', val(r, 'S1') === 20000, r.S1);
}
{
  const r = extract(buildRun({ dropBuyerRow: true }));
  expect('coverage guard: a missing buyer row -> S1..S4 null (INCOMPLETE)', ['S1', 'S2', 'S3', 'S4'].every((id) => val(r, id) === null && /coverage/.test(r[id].detail.cause)), r.S3.detail);
  const r2 = extract(buildRun({ logsIncomplete: true }));
  expect('S2 null when logs are incomplete and the client saw no 5xx', val(r2, 'S2') === null, r2.S2.detail);
  const r3 = extract(buildRun({ probeOk: false }));
  expect('S4 censored lower bound when no probe is admitted (never null, never smaller than the truth)', val(r3, 'S4') === 9 && r3.S4.detail.censored === true, r3.S4);
}
{
  const input = buildRun();
  input.monitoring.series.instance_count = [];
  const r = extract(input);
  expect('prewarmed baseline not observed -> S5 and S6 null', val(r, 'S5') === null && val(r, 'S6') === null, r.S5.detail.cause);
  expect('instancesAt: 0 when monitoring has no series for the service', instancesAt({ series: { instance_count: [] } }, 'aforo-gateway', T0) === 0);
  expect('GATE and calibration runs return no S measures', Object.keys(extract({ ...buildRun(), run: { variant: 'GATE', phase: 'base' } })).length === 0 && Object.keys(extract({ ...buildRun(), run: { variant: 'BASE', phase: 'cal' } })).length === 0);
  expect('queueLines filters by event and route', queueLines(buildRun().logs, 'other').length === 0 && queueLines(buildRun().logs, EVENT).length > 0);
  expect('concurrentStreams of an empty set', concurrentStreams([]).peak === 0);
}

// ---- gate --------------------------------------------------------------------------------------------------------
{
  const req = (ip, i) => ({ timestamp: iso(T0 + i), resource: { labels: { service_name: 'aforo-gateway' } }, httpRequest: { remoteIp: ip, requestUrl: `https://gw.example/api/v1/queue/${EVENT}/join` } });
  const run = { runId: 'c3-gate-base-r0', tasks: 3, eventId: EVENT };
  const a = decide({ run, logEntries: [], requestEntries: [req('1.1.1.1', 1), req('1.1.1.2', 2), req('1.1.1.3', 3), req('1.1.1.3', 4)] });
  expect('gate: 3 distinct IPs for 3 tasks -> (a)', a.verdict === 'GATE-A' && a.facts.distinctRemoteIps === 3, a);
  const b = decide({ run, logEntries: [], requestEntries: [req('1.1.1.1', 1), req('1.1.1.1', 2), req('1.1.1.2', 3)] });
  expect('gate: 2 distinct IPs for 3 tasks -> (b)', b.verdict === 'GATE-B', b);
  const c = decide({ run, logEntries: [{ timestamp: iso(T0), jsonPayload: { route: `/api/v1/queue/${EVENT}/join` } }] });
  expect('gate: no remoteIp in the exported logs -> INCOMPLETE (not a guess)', c.verdict === 'INCOMPLETE', c);
  const other = decide({ run, logEntries: [], requestEntries: [{ ...req('9.9.9.9', 1), httpRequest: { remoteIp: '9.9.9.9', requestUrl: 'https://gw.example/api/v1/queue/other/join' } }] });
  expect('gate: other events are not counted', other.verdict === 'INCOMPLETE', other);
  expect('gate: export command is a read-only gcloud logging read', /^gcloud logging read /.test(exportCommand({ project: 'p', eventId: EVENT, startIso: 'a', endIso: 'b', out: 'o' })));
}

for (const c of checks) console.log(`${c.ok ? 'ok  ' : 'FAIL'} ${c.name}${c.ok ? '' : `\n       ${c.detail}`}`);
const ok = checks.every((c) => c.ok);
console.log(`c3 selftest: ${checks.filter((c) => c.ok).length}/${checks.length} ${ok ? 'passed' : 'FAILED'}`);
process.exit(ok ? 0 : 1);
