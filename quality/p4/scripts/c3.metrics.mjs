// C3 extractor (tasks/cristian.md §2; README §5). Measure ids of thresholds.json scenarios.C3: S1..S6.
// Facts only: no threshold literal here; lib/verdict.mjs applies thresholds.json (BASE and FLASH; GATE and calibration
// runs are not judged by S1..S6 and return {}).
//
// Inputs: series-<task>.ndjson written by scripts/c3-sse.mjs (rows: join, stream, rejoin, buyer; probes are scenario
// `recovery`), k6-summary-<task>.json (p4_planned_arrivals, dropped_iterations, `c3` plan facts), logs.ndjson (gateway and
// queue `http.request` lines of the run's correlation ids), monitoring.json (instance_count, startup_latencies), run.json,
// env.json. Validity rules of briefs 69/71 applied from the start: every measure that cannot be computed on complete data is
// null with a cause (verdict INCOMPLETE), never a number computed on a subset.
//
// Readings (closest to the guide; also in DEVIATIONS.md §13):
// - Coverage guard: one `buyer` row and one `join` row per planned arrival (sum of p4_planned_arrivals) and one summary per
//   task; else S1..S4 = null (a task did not report, or a generator error left an unserved arrival: those are in `unserved`).
// - S1 = p95 over ALL arrivals of "time to get a position": the join latency of a 201, and for a buyer that got no position
//   (429, 5xx, no answer) the join request timeout (right-censored: the true wait is >= that). Nothing is dropped.
//   p95 of the 201 joins only is in the detail.
// - S2 = 5xx on join + stream open. Client count (rows with status >= 500; a platform 500/503 that never reaches the app is
//   only visible here) and gateway log count (route /api/v1/queue/<event>/(join|stream), status >= 500; catches 5xx the
//   client gave up on). value = max of the two. Client count > 0 => FAIL whatever the logs. If the client saw none, the logs
//   must be complete (gateway join and stream lines >= the app-answered client requests and run.logsIncomplete not set),
//   else S2 = null.
// - S3 = buyers that did not receive `admitted` / planned arrivals (denominator = planned). One attempt per buyer, no retry;
//   breakdown by cause (platform_429, app_429_*, http_503, http_5xx, stream_cut, never_opens, timeout_120s, ...) and phase,
//   and re-join after a cut (kept / not kept). The re-join never rescues a buyer.
// - S4 = recovery: from the END OF THE ARRIVALS (last measured join, any task) to the instant the first probe buyer (new
//   buyer, task 0, one every few seconds) received `admitted` without error, clamped at 0. If no probe was admitted the value
//   is the span until the last probe ended, a lower bound (`censored: true`), never null and never smaller than the truth.
// - S5 = extra capacity: first arrival -> first request START served by a gateway instance beyond those running at the first
//   arrival (instance ids from the log entries' labels.instanceId; baseline = instance_count of aforo-gateway at the last
//   10 s bucket ending <= first arrival). No instance beyond the baseline: null with `observedS` (cannot be claimed either
//   way). Without instance ids in the logs: first instance_count bucket above the baseline (instance STARTED, not necessarily
//   serving; source says so). The 10 s monitoring bucket is the resolution of that fallback.
// - S6 = requests served by an instance in cold start during the first minute: for every gateway and queue instance beyond
//   the baseline, the requests it served whose start lies within the observed startup latency of the service (mean of
//   run.googleapis.com/container/startup_latencies, 0 if none) after its first served request, restricted to starts within 60 s
//   of the first arrival. At least the request that woke the instance counts. Precondition (else S5 and S6 = null): the
//   prewarmed baseline was observed (>= 1 gateway and queue instance before t0), as the guide requires "verified".
// - Review 32 (DEVIATIONS section 15): unserved arrivals (generator errors, no buyer row) no longer null S1..S4: they are not
//   admitted buyers (S3 = (not admitted + unserved) / planned) and right-censored joins in S1; coverage then needs buyer rows
//   + unserved = planned. S5/S6 extras = instances whose first log line is after the first arrival (never seen before it), at
//   most (peak instance_count - baseline) of them (monitoring bound; the cap is reported). S6 counts the requests the extra
//   instances really served (no max(1, ...)) within the MEAN startup latency of the service. t0Check: the run is valid only if
//   the gateway and queue instance counts during the 3 min before the first arrival never exceeded, and at the first arrival
//   equal, the prewarm minimum (env.json prewarmer TARGET_SERVICES), and the job started on time (lateStartS <= LATE_START_MAX_S);
//   p4-run turns a failed t0Check into cooldownVerified=false (INCONCLUSIVE "C3 cool-down not verified") and S5/S6 are null.
// - Environment facts reported, not judged: lateStartS (wave started after the opening), instances at the first login and at
//   the first arrival (a rise = the logins scaled out before t0), peak concurrent streams (client side), late arrivals.
import { isCalibrationPhase, percentile } from '../lib/common.mjs';

const GATEWAY = 'aforo-gateway';
const QUEUE = 'aforo-queue';
const FIRST_MINUTE_MS = 60_000; // thresholds.json C3.S6 metric: "during the first minute"
const LATE_START_MAX_S = 5; // wave start after salesOpensAt beyond this = the job started late (warm instances, per-task t0)
const T0_WINDOW_MS = 3 * 60_000; // cool-down window ending at the first arrival (c3/cooldown.md: 3 min)
const QUEUE_ROUTE = /^\/api\/v1\/queue\/([^/?]+)\/(join|stream)$/;

const iso = (ms) => (Number.isFinite(ms) ? new Date(ms).toISOString() : null);
const round = (v, d = 3) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 10 ** d) / 10 ** d : v);
const summaries = (summary) => (Array.isArray(summary) ? summary : summary ? [summary] : []);
const nul = (cause, detail = {}) => ({ value: null, detail: { cause, ...detail } });
const count = (xs, key) => {
  const out = {};
  for (const x of xs) out[key(x)] = (out[key(x)] ?? 0) + 1;
  return out;
};

// ---- logs and monitoring ----------------------------------------------------------------------------------------

/** Cloud Logging entries -> http.request lines of the queue routes: { ms, startMs, svc, instance, route, status, kind }. */
export function queueLines(logs, eventId) {
  const out = [];
  for (const e of logs ?? []) {
    const p = e.jsonPayload ?? {};
    const m = QUEUE_ROUTE.exec(String(p.route ?? ''));
    if (!m || (eventId && m[1] !== eventId)) continue;
    const svc = e.resource?.labels?.service_name ?? p.service;
    const ms = Date.parse(e.timestamp ?? p.time ?? '');
    if (!Number.isFinite(ms) || ![GATEWAY, QUEUE].includes(svc)) continue;
    out.push({
      ms,
      startMs: ms - (Number(p.latencyMs) || 0),
      svc,
      instance: e.labels?.instanceId ?? e.labels?.['run.googleapis.com/instanceId'] ?? p.instanceId ?? null,
      route: m[2],
      status: Number(p.status),
    });
  }
  return out;
}

/** All lines (any route) of a service per instance: first start. Includes the login lines of the run. */
export function instanceFirstStarts(logs, svcName) {
  const first = new Map();
  for (const e of logs ?? []) {
    const p = e.jsonPayload ?? {};
    if ((e.resource?.labels?.service_name ?? p.service) !== svcName) continue;
    const id = e.labels?.instanceId ?? e.labels?.['run.googleapis.com/instanceId'] ?? p.instanceId;
    const ms = Date.parse(e.timestamp ?? p.time ?? '');
    if (!id || !Number.isFinite(ms)) continue;
    const start = ms - (Number(p.latencyMs) || 0);
    if (!first.has(id) || start < first.get(id)) first.set(id, start);
  }
  return first;
}

const pointMs = (pt) => Date.parse(pt?.interval?.endTime ?? pt?.interval?.startTime ?? '');
const pointNum = (pt) => Number(pt?.value?.int64Value ?? pt?.value?.doubleValue ?? NaN);

/** Total instances (all states) of a service at the last bucket ending <= ms; null when monitoring is unavailable. */
export function instancesAt(monitoring, svc, ms) {
  const ts = monitoring?.series?.instance_count;
  if (!Array.isArray(ts)) return null;
  let total = 0;
  let seen = false;
  for (const s of ts) {
    if (s.resource?.labels?.service_name !== svc) continue;
    const pts = (s.points ?? []).filter((p) => pointMs(p) <= ms && Number.isFinite(pointNum(p)));
    if (!pts.length) continue;
    seen = true;
    total += pointNum(pts.reduce((a, b) => (pointMs(b) > pointMs(a) ? b : a)));
  }
  return seen ? total : 0;
}

/** First bucket end > ms where the service total exceeds `baseline` (fallback of S5), or null. */
export function firstAboveBaseline(monitoring, svc, ms, baseline) {
  const ts = monitoring?.series?.instance_count;
  if (!Array.isArray(ts)) return null;
  const byEnd = new Map();
  for (const s of ts) {
    if (s.resource?.labels?.service_name !== svc) continue;
    for (const p of s.points ?? []) byEnd.set(pointMs(p), (byEnd.get(pointMs(p)) ?? 0) + (pointNum(p) || 0));
  }
  const hit = [...byEnd.entries()].filter(([t, n]) => t > ms && n > baseline).sort((a, b) => a[0] - b[0])[0];
  return hit ? hit[0] : null;
}

/** Per bucket-end totals of a service's instance_count: Map(endMs -> instances), or null when monitoring is unavailable. */
export function instanceBuckets(monitoring, svc) {
  const ts = monitoring?.series?.instance_count;
  if (!Array.isArray(ts)) return null;
  const byEnd = new Map();
  for (const s of ts) {
    if (s.resource?.labels?.service_name !== svc) continue;
    for (const p of s.points ?? []) byEnd.set(pointMs(p), (byEnd.get(pointMs(p)) ?? 0) + (pointNum(p) || 0));
  }
  return byEnd;
}

/** Highest instance_count bucket of a service ending after `ms`; null when monitoring is unavailable or has no later bucket. */
export function peakAfter(monitoring, svc, ms) {
  const b = instanceBuckets(monitoring, svc);
  const v = b ? [...b.entries()].filter(([t]) => t > ms).map(([, n]) => n) : [];
  return v.length ? Math.max(...v) : null;
}

/** Prewarm minimum per service from env.json (prewarmer TARGET_SERVICES "aforo-gateway:1,aforo-queue:1"), or null. */
export function prewarmMinimums(env) {
  for (const r of env?.units?.prewarmer?.revisions ?? []) {
    const raw = r?.config?.env?.TARGET_SERVICES;
    if (!raw) continue;
    const out = {};
    for (const part of String(raw).split(',')) {
      const [name, n] = part.split(':');
      if (name && Number.isInteger(Number(n))) out[name.trim()] = Number(n);
    }
    if (out[GATEWAY] !== undefined && out[QUEUE] !== undefined) return out;
  }
  return null;
}

/**
 * Cool-down verified AT t0 (review 32): over the 3 min before the first arrival the gateway and queue instance counts never
 * exceed the prewarm minimum and at the first arrival equal it; and the job did not start late. ok=false carries the causes.
 */
export function t0Check({ monitoring, env, firstArrival, lateStartS }) {
  const causes = [];
  const detail = {};
  if (Number.isFinite(lateStartS) && lateStartS > LATE_START_MAX_S) causes.push(`job started late: wave start ${round(lateStartS, 1)} s after salesOpensAt (> ${LATE_START_MAX_S} s)`);
  const mins = prewarmMinimums(env);
  if (!mins) causes.push('prewarm minimum unknown (env.json prewarmer TARGET_SERVICES)');
  if (!Number.isFinite(firstArrival)) causes.push('no first arrival');
  for (const svc of [GATEWAY, QUEUE]) {
    const b = instanceBuckets(monitoring, svc);
    if (!b || !Number.isFinite(firstArrival)) {
      causes.push(`${svc}: instance_count unavailable in monitoring.json`);
      continue;
    }
    const upTo = [...b.entries()].filter(([t]) => t <= firstArrival).sort((a, c) => a[0] - c[0]);
    const win = upTo.filter(([t]) => t > firstArrival - T0_WINDOW_MS);
    const atFirst = upTo.length ? upTo.at(-1)[1] : null;
    const max = win.length ? Math.max(...win.map(([, n]) => n)) : null;
    detail[svc] = { prewarmMin: mins?.[svc] ?? null, maxInLast3Min: max, atFirstArrival: atFirst, buckets: win.length };
    if (!win.length) causes.push(`${svc}: no instance_count bucket in the 3 min before the first arrival`);
    else if (mins && mins[svc] !== undefined) {
      if (max > mins[svc]) causes.push(`${svc}: ${max} instances in the 3 min before the first arrival > prewarm minimum ${mins[svc]}`);
      if (atFirst !== mins[svc]) causes.push(`${svc}: ${atFirst} instances at the first arrival != prewarm minimum ${mins[svc]}`);
    }
  }
  return { ok: causes.length === 0, causes, lateStartS: Number.isFinite(lateStartS) ? round(lateStartS, 1) : null, detail };
}

/** Mean of the startup-latency distribution means of a service (ms), or 0 when unavailable. */
export function startupMs(monitoring, svc) {
  const ts = monitoring?.series?.startup_latencies;
  if (!Array.isArray(ts)) return 0;
  const means = [];
  for (const s of ts)
    if (s.resource?.labels?.service_name === svc)
      for (const p of s.points ?? []) {
        const m = Number(p.value?.distributionValue?.mean);
        if (Number.isFinite(m)) means.push(m);
      }
  return means.length ? means.reduce((a, b) => a + b, 0) / means.length : 0;
}

// ---- measures ---------------------------------------------------------------------------------------------------

const isApp = (r) => r.answeredBy === 'app';

function s1(joins, planned, buyers, unserved) {
  if (joins.length + unserved !== planned || buyers.length + unserved !== planned) return null;
  const timeoutMs = Math.max(0, ...joins.map((r) => Number(r.timeoutMs) || 0));
  if (unserved > 0 && !(timeoutMs > 0)) return null; // an unserved arrival is censored at the join timeout, which no row carries
  const sample = [...joins.map((r) => (r.status === 201 ? r.duration_ms : r.timeoutMs)), ...Array(unserved).fill(timeoutMs)];
  const ok = joins.filter((r) => r.status === 201);
  return {
    value: percentile(sample, 95),
    detail: {
      sample: 'join latency of 201; non-201 / no answer = join timeout (right-censored)',
      n: sample.length,
      failedJoins: joins.length - ok.length,
      unservedCensored: unserved,
      p95Answered201Only: percentile(ok.map((r) => r.duration_ms), 95),
      p50: percentile(sample, 50),
      max: Math.max(...sample),
    },
  };
}

function s2({ joins, streams, lines, run }) {
  const client = [...joins, ...streams].filter((r) => r.status >= 500);
  const server = lines.filter((l) => l.svc === GATEWAY && l.status >= 500);
  const detail = {
    client5xx: client.length,
    clientByStatus: count(client, (r) => `${r.pop}:${r.status}`),
    serverGateway5xx: server.length,
  };
  if (client.length > 0) return { value: Math.max(client.length, server.length), detail };
  const gw = lines.filter((l) => l.svc === GATEWAY);
  const answered = { join: joins.filter(isApp).length, stream: streams.filter(isApp).length };
  const logged = { join: gw.filter((l) => l.route === 'join').length, stream: gw.filter((l) => l.route === 'stream').length };
  const complete = run.logsIncomplete !== true && logged.join >= answered.join && logged.stream >= answered.stream;
  Object.assign(detail, { gatewayLinesJoin: logged.join, gatewayLinesStream: logged.stream, appAnsweredJoin: answered.join, appAnsweredStream: answered.stream, logsComplete: complete });
  if (!complete) return nul('gateway logs incomplete (fewer gateway join/stream lines than app-answered client requests, or logsIncomplete): a server-side 5xx cannot be excluded', detail);
  return { value: server.length, detail };
}

function s3(buyers, planned, unserved) {
  if (buyers.length + unserved !== planned) return null;
  const lost = buyers.filter((b) => b.outcome !== 'admitted');
  const byCause = { ...count(lost, (b) => b.cause), ...(unserved ? { unserved_arrival: unserved } : {}) };
  const byPhase = { ...count(lost, (b) => b.phase), ...(unserved ? { unserved: unserved } : {}) };
  const rejoined = lost.filter((b) => b.rejoin);
  return {
    value: (lost.length + unserved) / planned,
    detail: {
      planned,
      admitted: planned - lost.length - unserved,
      notAdmitted: lost.length + unserved,
      unservedArrivals: unserved,
      byCause,
      byPhase,
      byPhaseCause: { ...count(lost, (b) => `${b.phase}:${b.cause}`), ...(unserved ? { 'unserved:unserved_arrival': unserved } : {}) },
      rejoin: { attempted: rejoined.length, kept: rejoined.filter((b) => b.rejoin.kept).length, notKept: rejoined.filter((b) => !b.rejoin.kept).length, byStatus: count(rejoined, (b) => b.rejoin.status) },
      admittedOnJoin: buyers.filter((b) => b.admittedOnJoin).length,
    },
  };
}

function s4(probes, buyers) {
  if (!probes.length) return nul('no recovery probe rows (task 0 did not run or reported no probe)');
  if (!buyers.length) return nul('no measured arrivals');
  const endOfArrivals = Math.max(...buyers.map((b) => b.tJoinMs));
  const ok = probes.filter((p) => p.outcome === 'admitted');
  const detail = { endOfArrivals: iso(endOfArrivals), probes: probes.length, probesAdmitted: ok.length, byCause: count(probes.filter((p) => p.outcome !== 'admitted'), (p) => p.cause) };
  if (ok.length) return { value: round(Math.max(0, Math.min(...ok.map((p) => p.tAdmittedMs)) - endOfArrivals) / 1000), detail: { ...detail, censored: false } };
  return { value: round(Math.max(0, Math.max(...probes.map((p) => p.tEndMs)) - endOfArrivals) / 1000), detail: { ...detail, censored: true, note: 'no probe admitted: lower bound of the recovery time' } };
}

/** S5 and S6 together (same instance bookkeeping). */
function capacity({ logs, lines, monitoring, firstArrival, loginsStartMs, lateCause = null }) {
  const per = {};
  for (const svc of [GATEWAY, QUEUE]) {
    const baseline = instancesAt(monitoring, svc, firstArrival);
    const atLogins = loginsStartMs ? instancesAt(monitoring, svc, loginsStartMs) : null;
    const starts = [...instanceFirstStarts(logs, svc).entries()].sort((a, b) => a[1] - b[1]);
    // extras = instances whose first log line is after the first arrival (never seen before it), at most peak - baseline of them
    const candidates = starts.filter(([, start]) => start > firstArrival).map(([id, start]) => ({ id, start }));
    const peak = peakAfter(monitoring, svc, firstArrival);
    const bound = baseline !== null && peak !== null ? Math.max(0, peak - baseline) : null;
    // surplus candidates are baseline instances that served their first request after the first arrival: those are the EARLIEST ones
    const extras = baseline === null ? [] : bound === null ? candidates : candidates.slice(Math.max(0, candidates.length - bound));
    per[svc] = { baseline, atLogins, peak, instancesSeen: starts.length, candidates: candidates.length, cappedByMonitoring: bound !== null && candidates.length > bound, extras, starts };
  }
  const pre = Object.fromEntries(Object.entries(per).map(([k, v]) => [k, { instancesAtFirstLogin: v.atLogins, instancesAtFirstArrival: v.baseline, peakInstances: v.peak, instancesWithLogLines: v.instancesSeen, extraCandidates: v.candidates, cappedByMonitoring: v.cappedByMonitoring }]));
  const prewarm = [GATEWAY, QUEUE].every((s) => per[s].baseline !== null && per[s].baseline >= 1);
  const cause = lateCause ? lateCause : !prewarm ? 'prewarmed baseline not observed: need >= 1 gateway and >= 1 queue instance in instance_count before the first arrival (monitoring.json missing or the prewarmer did not warm them)' : null;

  let S5;
  if (cause) S5 = nul(cause, { pre });
  else {
    const g = per[GATEWAY];
    const idsKnown = g.instancesSeen > 0;
    if (idsKnown && g.extras.length) S5 = { value: round(Math.max(0, g.extras[0].start - firstArrival) / 1000), detail: { source: 'logs: first request start of the first gateway instance beyond the baseline', extraInstances: g.extras.length, pre } };
    else {
      const t = firstAboveBaseline(monitoring, GATEWAY, firstArrival, g.baseline);
      if (t !== null) S5 = { value: round(Math.max(0, t - firstArrival) / 1000), detail: { source: 'monitoring: first 10 s bucket with more gateway instances than the baseline (instance started, not necessarily serving)', pre } };
      else S5 = nul('no extra gateway instance observed after the first arrival', { pre, idsInLogs: idsKnown });
    }
  }

  let S6;
  if (cause) S6 = nul(cause, { pre });
  else if (![GATEWAY, QUEUE].some((s) => per[s].instancesSeen > 0)) S6 = nul('logs carry no instance id (labels.instanceId): requests of a cold-start instance cannot be attributed', { pre });
  else {
    const breakdown = {};
    let total = 0;
    for (const svc of [GATEWAY, QUEUE]) {
      const window = startupMs(monitoring, svc); // mean of the observed startup latencies
      let n = 0;
      for (const x of per[svc].extras) {
        if (x.start > firstArrival + FIRST_MINUTE_MS) continue;
        const served = lines.filter((l) => l.svc === svc && l.instance === x.id && l.startMs >= x.start && l.startMs <= x.start + window && l.startMs <= firstArrival + FIRST_MINUTE_MS);
        n += served.length; // requests this instance really served in its start-up window (no max(1, ...): an extra instance may serve none)
      }
      breakdown[svc] = { extraInstances: per[svc].extras.length, coldStartRequests: n, startupWindowMs: window };
      total += n;
    }
    S6 = { value: total, detail: { breakdown, pre } };
  }
  return { S5, S6, pre };
}

/** Peak and mean concurrent streams (client side) from the stream rows: open interval = [t - lifeMs, t]. */
export function concurrentStreams(streams) {
  const ev = [];
  for (const r of streams) {
    if (r.status !== 200 || !Number.isFinite(r.lifeMs)) continue;
    const end = Date.parse(r.t);
    ev.push([end - r.lifeMs, 1], [end, -1]);
  }
  ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let cur = 0;
  let peak = 0;
  for (const [, d] of ev) {
    cur += d;
    peak = Math.max(peak, cur);
  }
  const area = ev.length ? streams.filter((r) => r.status === 200 && Number.isFinite(r.lifeMs)).reduce((a, r) => a + r.lifeMs, 0) : 0;
  const span = ev.length ? ev.at(-1)[0] - ev[0][0] : 0;
  return { peak, meanOverSpan: span ? round(area / span, 1) : null, spanS: round(span / 1000, 1) };
}

export function extract({ summary, series, logs, monitoring, run, env }) {
  const variant = String(run.variant).toUpperCase();
  if (isCalibrationPhase(run.phase) || variant === 'GATE') return {}; // judged by the calibration rule / scripts/c3-gate.mjs
  const sums = summaries(summary);
  const planned = sums.every((s) => s?.metrics?.p4_planned_arrivals) && sums.length ? sums.reduce((a, s) => a + s.metrics.p4_planned_arrivals.count, 0) : null;
  const unserved = sums.reduce((a, s) => a + (s?.metrics?.dropped_iterations?.count ?? 0), 0);
  const measure = series.filter((r) => r.scenario === 'measure');
  const joins = measure.filter((r) => r.pop === 'join');
  const streams = measure.filter((r) => r.pop === 'stream');
  const buyers = measure.filter((r) => r.pop === 'buyer');
  const probes = series.filter((r) => r.scenario === 'recovery' && r.pop === 'probe');
  const facts = sums.map((s) => s.c3).filter(Boolean);
  const tasks = Number(run.tasks ?? 1);

  const coverage = { planned, tasksReported: sums.length, tasksExpected: tasks, buyerRows: buyers.length, joinRows: joins.length, unserved };
  const coverageCause =
    planned === null
      ? 'no p4_planned_arrivals counter in the task summaries'
      : sums.length !== tasks
        ? `${sums.length} task summaries for ${tasks} tasks: a task did not report`
        : buyers.length + unserved !== planned || joins.length !== buyers.length
          ? `buyer rows ${buyers.length} + unserved ${unserved} / join rows ${joins.length} vs planned arrivals ${planned}`
          : null;
  const cov = (m) => (coverageCause ? nul(`coverage: ${coverageCause}`, { coverage }) : m);

  const firstArrival = facts.length ? Math.min(...facts.map((f) => f.firstArrivalMs).filter(Number.isFinite)) : buyers.length ? Math.min(...buyers.map((b) => b.tJoinMs)) : NaN;
  const loginsStartMs = facts.length ? Math.min(...facts.map((f) => Date.parse(f.loginsStart)).filter(Number.isFinite)) : null;
  const lines = queueLines(logs, run.eventId);

  const S1 = cov(s1(joins, planned, buyers, unserved) ?? nul('rows missing', { coverage }));
  const S2 = cov(s2({ joins, streams, lines, run }));
  const S3 = cov(s3(buyers, planned, unserved) ?? nul('rows missing', { coverage }));
  const S4 = cov(s4(probes, buyers));
  const lateStartS = facts.length ? Math.max(...facts.map((f) => f.lateStartS ?? 0)) : null;
  const t0 = t0Check({ monitoring, env, firstArrival, lateStartS });
  const lateCause = Number.isFinite(lateStartS) && lateStartS > LATE_START_MAX_S ? `INCONCLUSIVE: job started late (${round(lateStartS, 1)} s after salesOpensAt > ${LATE_START_MAX_S} s): per-task t0 and warm instances` : null;
  const cap = Number.isFinite(firstArrival)
    ? capacity({ logs, lines, monitoring, firstArrival, loginsStartMs, lateCause })
    : { S5: nul('no measured arrival'), S6: nul('no measured arrival') };

  const environment = {
    variant,
    coverage,
    lateStartS,
    t0Check: t0,
    lateArrivals: facts.reduce((a, f) => a + (f.lateArrivals ?? 0), 0),
    maxLagMs: facts.length ? Math.max(...facts.map((f) => f.maxLagMs ?? 0)) : null,
    firstArrival: iso(firstArrival),
    streams: concurrentStreams(streams),
    logs: { queueRouteLines: lines.length, gateway: lines.filter((l) => l.svc === GATEWAY).length, queue: lines.filter((l) => l.svc === QUEUE).length, logsIncomplete: run.logsIncomplete === true },
  };
  const withEnv = (m) => ({ ...m, detail: { ...(m.detail ?? {}), environment } });
  return { S1: withEnv(S1), S2: withEnv(S2), S3: withEnv(S3), S4: withEnv(S4), S5: withEnv(cap.S5), S6: withEnv(cap.S6) };
}
