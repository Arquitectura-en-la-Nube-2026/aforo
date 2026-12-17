#!/usr/bin/env node
// Self-tests of the C3 package (no GCP, no network): synthetic inputs only.
//   node quality/p4/scripts/c3.metrics.selftest.mjs
import { readFileSync } from 'node:fs';
import { decide, exportCommand, plannedBuyers, quotaOf, requiredIps } from './c3-gate.mjs';
import { causeOf, planOffsets, sseParser } from './c3-sse.mjs';
import { concurrentStreams, extract, instancesAt, queueLines, startupMs, t0Check } from './c3.metrics.mjs';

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
function buildRun({ lostBuyers = [], fail5xx = [], dropBuyerRow = false, probeOk = true, logsIncomplete = false, unservedTask1 = 0, lateStartS = 0 } = {}) {
  const series = [];
  const sums = [];
  let n = 0;
  for (let k = 0; k < TASKS; k++) {
    for (let i = 0; i < PER; i++, n++) {
      if (k === 1 && i >= PER - unservedTask1) continue; // generator error: no rows (unserved arrival)
      const t = T0 + 1000 * n;
      const lost = lostBuyers.includes(n);
      const joinStatus = fail5xx.includes(n) ? 503 : 201;
      const dur = n === 9 ? 3000 : 100 + n; // one slow join
      series.push({ t: iso(t + dur), scenario: 'measure', pop: 'join', status: joinStatus, duration_ms: dur, cid: 'c', idem: '', buyer: `t${k}-b${i}`, timeoutMs: 20000, answeredBy: 'app', code: null });
      if (joinStatus === 201) series.push({ t: iso(t + dur + 4000), scenario: 'measure', pop: 'stream', status: 200, duration_ms: 20, cid: 'c', idem: '', buyer: `t${k}-b${i}`, lifeMs: 4000, close: lost ? 'eof' : 'admitted', answeredBy: 'app' });
      if (!(dropBuyerRow && n === 3))
        series.push({ t: iso(t + dur + 4000), scenario: 'measure', pop: 'buyer', status: lost || joinStatus !== 201 ? 0 : 200, duration_ms: 4100, cid: 'c', idem: '', buyer: `t${k}-b${i}`, outcome: lost || joinStatus !== 201 ? 'not_admitted' : 'admitted', phase: joinStatus !== 201 ? 'join' : 'stream', cause: joinStatus !== 201 ? 'http_503' : 'stream_cut', tJoinMs: t, tAdmittedMs: t + dur + 4000, tEndMs: t + dur + 4000, rejoin: lost ? { status: 201, kept: n % 2 === 0 } : undefined });
    }
    sums.push({ metrics: { p4_planned_arrivals: { count: PER }, dropped_iterations: { count: k === 1 ? unservedTask1 : 0 } }, c3: { firstArrivalMs: T0 + k * 1000, loginsStart: iso(T0 - 20000), lateStartS, lateArrivals: 0, maxLagMs: 5 } });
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
        { resource: { labels: { service_name: 'aforo-gateway' } }, metric: { labels: { state: 'idle' } }, points: [pt(T0 - 10_000, 1), pt(T0 + 10_000, 3)] },
        { resource: { labels: { service_name: 'aforo-queue' } }, metric: { labels: { state: 'idle' } }, points: [pt(T0 - 10_000, 1), pt(T0 + 10_000, 2)] },
      ],
      startup_latencies: [{ resource: { labels: { service_name: 'aforo-gateway' } }, points: [{ interval: { endTime: iso(T0 + 20000) }, value: { distributionValue: { mean: 3500 } } }] }],
    },
  };
  const env = { units: { prewarmer: { revisions: [{ config: { env: { TARGET_SERVICES: 'aforo-gateway:1,aforo-queue:1' } } }] } } };
  return { summary: sums, series, logs, monitoring, env, run: { variant: 'BASE', phase: 'base', rep: 1, tasks: TASKS, eventId: EVENT, logsIncomplete } };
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

// ---- review 32 fixes ---------------------------------------------------------------------------------------------
{
  const r = extract(buildRun({ unservedTask1: 1 }));
  expect('unserved arrival: S1..S4 stay computed (not null)', ['S1', 'S2', 'S3', 'S4'].every((id) => val(r, id) !== null), ['S1', 'S2', 'S3', 'S4'].map((id) => val(r, id)));
  expect('unserved arrival counts as a buyer that was not admitted in S3', val(r, 'S3') === 1 / 10 && r.S3.detail.byCause.unserved_arrival === 1, r.S3.detail);
  expect('unserved arrival is a censored join in S1 (20 s)', val(r, 'S1') === 20000, r.S1);
  const r2 = extract(buildRun({ unservedTask1: 2, dropBuyerRow: true }));
  expect('a missing buyer row beyond the unserved ones still nulls S1..S4', val(r2, 'S3') === null);
}
{
  // a prewarmed gateway instance g0 whose first line is after the first arrival is a candidate but not an extra: the bound
  // peak(3) - baseline(1) = 2 keeps the LATEST two (g2, g3); S5 comes from g2, not from the idle prewarmed one
  const input = buildRun();
  const r = extract(input);
  const pre = r.S5.detail.pre['aforo-gateway'];
  expect('S5/S6: extras capped by peak - baseline (earliest candidate dropped)', pre.extraCandidates === 3 && pre.cappedByMonitoring === true && val(r, 'S5') === 4.1, [pre, val(r, 'S5')]);
  // S6 = requests the extra instances served in the (mean) startup window; no max(1, ...)
  // queue: baseline q1 (candidate, capped away: peak 2 - baseline 1 = 1 -> the latest, q2); startup window 0 -> only the request at its start
  expect('S6 = requests the extra instances really served in their start-up window (queue q2: 1, no max(1, ...) inflation)', r.S6.detail.breakdown['aforo-queue'].coldStartRequests === 1 && r.S6.detail.breakdown['aforo-queue'].extraInstances === 1, r.S6.detail.breakdown);
  const mon = buildRun().monitoring;
  mon.series.startup_latencies = [{ resource: { labels: { service_name: 'aforo-gateway' } }, points: [1000, 3000, 5000].map((m, i) => ({ interval: { endTime: iso(T0 + i) }, value: { distributionValue: { mean: m } } })) }];
  expect('S6 window = mean of the startup latency means (not the max)', startupMs(mon, 'aforo-gateway') === 3000);
}
{
  const ok = extract(buildRun());
  expect('t0Check ok: counts <= prewarm min in the 3 min before the first arrival and = at the first arrival', ok.S5.detail.environment.t0Check.ok === true, ok.S5.detail.environment.t0Check);
  const late = extract(buildRun({ lateStartS: 7 }));
  expect('late job start (> 5 s) -> S5 and S6 null with INCONCLUSIVE cause, t0Check false', val(late, 'S5') === null && val(late, 'S6') === null && /late/.test(late.S5.detail.cause) && late.S5.detail.environment.t0Check.ok === false, late.S5.detail);
  const mkMon = (gwBuckets) => {
    const m = buildRun().monitoring;
    m.series.instance_count[0].points = gwBuckets.map(([dt, v]) => ({ interval: { endTime: iso(T0 + dt) }, value: { int64Value: String(v) } }));
    return m;
  };
  const above = t0Check({ monitoring: mkMon([[-150_000, 2], [-10_000, 1]]), env: buildRun().env, firstArrival: T0, lateStartS: 0 });
  expect('t0Check: an extra instance still alive 2.5 min before t0 -> not verified', above.ok === false && /3 min/.test(above.causes.join()), above.causes);
  const below = t0Check({ monitoring: mkMon([[-10_000, 0]]), env: buildRun().env, firstArrival: T0, lateStartS: 0 });
  expect('t0Check: count at the first arrival != prewarm minimum (0 vs 1) -> not verified', below.ok === false && /!= prewarm/.test(below.causes.join()), below.causes);
  const none = t0Check({ monitoring: null, env: buildRun().env, firstArrival: T0, lateStartS: 0 });
  expect('t0Check: no monitoring -> not verified (never assumed)', none.ok === false, none.causes);
  const old = t0Check({ monitoring: mkMon([[-400_000, 2], [-10_000, 1]]), env: buildRun().env, firstArrival: T0, lateStartS: 0 });
  expect('t0Check: a count before the 3 min window is not held against the run', old.ok === true, old.causes);
}

// ---- gate (review 32: >= ceil(2 x 3000 / 60) = 100 distinct IPs, smoke >= 61 req/IP, 0 x 429) -------------------------------
{
  const gwEnv = { units: { gateway: { revisions: [{ config: { env: { RATE_LIMIT_QUEUE_PER_MIN: '60' } } }] } } };
  const req = (ip, i, status = 201, route = 'join') => ({ timestamp: iso(T0 + i), resource: { labels: { service_name: 'aforo-gateway' } }, httpRequest: { remoteIp: ip, status, requestUrl: `https://gw.example/api/v1/queue/${EVENT}/${route}` } });
  const run = { runId: 'c3-gate-base-r0', tasks: 30, eventId: EVENT };
  const rows = (n, status = 201) => Array.from({ length: n }, () => ({ pop: 'join', status }));
  // n distinct IPs, each carrying `per` requests
  const traffic = (n, per, status = 201) => Array.from({ length: n * per }, (_, i) => req(`10.0.${Math.floor((i % n) / 250)}.${(i % n) % 250}`, i, status));
  expect('required IPs = ceil(3000 x 2 / 60) = 100 (not the number of tasks)', requiredIps(plannedBuyers(), quotaOf(gwEnv)) === 100 && quotaOf(gwEnv) === 60);
  const a = decide({ run, env: gwEnv, logEntries: [], requestEntries: traffic(100, 62), series: rows(6200) });
  expect('gate: 100 distinct IPs, 6,200 requests, 0 x 429 -> GATE-A with the numbers', a.verdict === 'GATE-A' && a.facts.distinctRemoteIps === 100 && /100 distinct IPs vs 100 required/.test(a.reason), a);
  const few = decide({ run, env: gwEnv, logEntries: [], requestEntries: traffic(30, 207), series: rows(6210) });
  expect('gate: 30 distinct IPs (one per task) is NOT enough -> GATE-B', few.verdict === 'GATE-B' && /too few distinct IPs/.test(few.reason), few);
  const lim = decide({ run, env: gwEnv, logEntries: [], requestEntries: [...traffic(100, 62), req('9.9.9.9', 1, 429)], series: [...rows(6200), ...rows(3, 429)] });
  expect('gate: enough IPs but a 429 during the smoke -> GATE-B', lim.verdict === 'GATE-B' && /throttled/.test(lim.reason) && lim.facts.clientSide429 === 3 && lim.facts.gatewayLog429 === 1, lim);
  const small = decide({ run, env: gwEnv, logEntries: [], requestEntries: traffic(120, 20), series: rows(2400) });
  expect('gate: a smoke below (quota + 1) x required requests cannot exercise the quota -> INCOMPLETE', small.verdict === 'INCOMPLETE' && /cannot exercise/.test(small.reason), small);
  const noq = decide({ run, env: {}, logEntries: [], requestEntries: traffic(100, 62), series: rows(6200) });
  expect('gate: no RATE_LIMIT_QUEUE_PER_MIN in env.json -> INCOMPLETE (no literal fallback)', noq.verdict === 'INCOMPLETE', noq.reason);
  const c = decide({ run, env: gwEnv, logEntries: [{ timestamp: iso(T0), jsonPayload: { route: `/api/v1/queue/${EVENT}/join` } }] });
  expect('gate: no remoteIp in the exported logs -> INCOMPLETE (not a guess)', c.verdict === 'INCOMPLETE', c);
  const other = decide({ run, env: gwEnv, logEntries: [], requestEntries: [{ ...req('9.9.9.9', 1), httpRequest: { remoteIp: '9.9.9.9', requestUrl: 'https://gw.example/api/v1/queue/other/join' } }] });
  expect('gate: other events are not counted', other.verdict === 'INCOMPLETE', other);
  expect('gate: export command is a read-only gcloud logging read', /^gcloud logging read /.test(exportCommand({ project: 'p', eventId: EVENT, startIso: 'a', endIso: 'b', out: 'o' })));
  const sc = JSON.parse(readFileSync(new URL('../scenarios.json', import.meta.url), 'utf8')).c3.GATE;
  expect('scenarios.json GATE smoke sends >= (quota + 1) x requiredIps requests in 60 s', sc.durationS === 60 && sc.tasks * sc.gate.buyersPerTask * 2 >= 61 * 100, sc);
}

for (const c of checks) console.log(`${c.ok ? 'ok  ' : 'FAIL'} ${c.name}${c.ok ? '' : `\n       ${c.detail}`}`);
const ok = checks.every((c) => c.ok);
console.log(`c3 selftest: ${checks.filter((c) => c.ok).length}/${checks.length} ${ok ? 'passed' : 'FAILED'}`);
process.exit(ok ? 0 : 1);
