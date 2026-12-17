#!/usr/bin/env node
// P4 runner (inside the job; started by run.sh from the run's bundle). README §5 and brief D:
//   task 0 ONLY: oracle preflight (abort -> INCONCLUSIVE with cause) -> marker preflight.ok ->
//                activity sampler -> fault at fault.atS as a child process -> script ->
//                wait oracleDelayS -> orphans / consistency (+ PSP journal) -> oracle.json
//   tasks > 0:   wait for preflight.ok (1080 s; else inconclusive-<task>.txt and exit 0); never open a
//                DB or Redis connection
//   every task:  the script (k6 for .js, node for .mjs) writing to /tmp first; k6 CSV normalised to
//                series[-<task>].ndjson (README §4 fields); generator CPU from /proc; then everything
//                is copied to /mnt/p4/<run-id>/ (task-suffixed when tasks > 1).
// No metrics.mjs here: Logging/Monitoring measures are computed by p4-run on the operator side.
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  P4_DIR,
  correlationHex,
  correlationPrefix,
  isoUtc,
  parseCsv,
  readJson,
  readNdjson,
  scenarioEntry,
} from './common.mjs';

const env = process.env;
const RUN_ID = env.RUN_ID;
const TASK = Number(env.CLOUD_RUN_TASK_INDEX ?? env.TASK_INDEX ?? 0);
const TASKS = Number(env.CLOUD_RUN_TASK_COUNT ?? env.TASK_COUNT ?? 1);
const MOUNT = env.EVIDENCE_MOUNT || '/mnt/p4';
const EVIDENCE = path.join(MOUNT, RUN_ID ?? '');
const OUT = path.join('/tmp', `p4-out-${TASK}`);
// task 0 may first wait up to 900 s for expiring reservations (oracle.waitExpiringReservations), then preflight
const PREFLIGHT_WAIT_MS = 1_080_000;
// Written by task 0 only: never task-suffixed.
const TASK_ZERO_FILES = ['oracle.json', 'activity.ndjson', 'timeline.csv'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (message, extra = {}) =>
  console.log(JSON.stringify({ severity: 'INFO', message, runId: RUN_ID, task: TASK, ...extra }));

const suffix = (file) => {
  if (TASKS <= 1) return file;
  const ext = path.extname(file);
  return `${path.basename(file, ext)}-${TASK}${ext}`;
};

// ---- generator CPU (/proc/stat) -----------------------------------------------------------

function cpuTimes() {
  try {
    const [line] = readFileSync('/proc/stat', 'utf8').split('\n');
    const v = line.trim().split(/\s+/).slice(1).map(Number);
    const idle = v[3] + (v[4] || 0);
    return { idle, total: v.reduce((a, b) => a + b, 0) };
  } catch {
    return null;
  }
}

// Generator memory in use (bytes): the container's cgroup (v2, then v1), else MemTotal - MemAvailable.
const readNum = (f) => {
  try {
    const v = Number(readFileSync(f, 'utf8').trim());
    return Number.isFinite(v) ? v : null;
  } catch {
    return null;
  }
};
function memUsed() {
  const cg = readNum('/sys/fs/cgroup/memory.current') ?? readNum('/sys/fs/cgroup/memory/memory.usage_in_bytes');
  if (cg !== null) return { bytes: cg, source: 'cgroup' };
  try {
    const kv = Object.fromEntries(
      readFileSync('/proc/meminfo', 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => [l.split(':')[0], Number(l.split(':')[1].trim().split(/\s+/)[0]) * 1024]),
    );
    return { bytes: kv.MemTotal - kv.MemAvailable, source: '/proc/meminfo' };
  } catch {
    return null;
  }
}
const memPeakCgroup = () => readNum('/sys/fs/cgroup/memory.peak') ?? readNum('/sys/fs/cgroup/memory/memory.max_usage_in_bytes');

// 1 s period (brief 69 item 4): the C1 pulses last 3 s, so a 5 s sample could never show one.
function cpuSampler(everyMs = 1000) {
  const samples = [];
  const first = cpuTimes();
  let prev = first;
  let memPeak = null;
  let memSource = null;
  const timer = setInterval(() => {
    const now = cpuTimes();
    const mem = memUsed();
    if (mem) {
      memSource = mem.source;
      memPeak = Math.max(memPeak ?? 0, mem.bytes);
    }
    if (prev && now && now.total > prev.total)
      samples.push({ t: isoUtc(), pct: 100 * (1 - (now.idle - prev.idle) / (now.total - prev.total)), memBytes: mem?.bytes ?? null });
    prev = now;
  }, everyMs);
  return () => {
    clearInterval(timer);
    const last = cpuTimes();
    const avg = first && last && last.total > first.total ? 100 * (1 - (last.idle - first.idle) / (last.total - first.total)) : null;
    const cgPeak = memPeakCgroup();
    return {
      source: first ? '/proc/stat' : 'unavailable',
      periodMs: everyMs,
      cpuAvgPct: avg,
      cpuMaxPct: samples.length ? Math.max(...samples.map((s) => s.pct)) : avg,
      // brief 69 item 7: peak memory of the generator (r0 doubles as the memory test)
      memPeakBytes: cgPeak ?? memPeak,
      memPeakSource: cgPeak !== null ? 'cgroup peak' : memSource ? `max ${memSource} sample` : 'unavailable',
      samples,
    };
  };
}

/** k6 CSV -> dropped iterations by k6 scenario NAME (dropped_iterations samples carry the scenario name). */
export function droppedByScenario(csvText) {
  const [head, ...rest] = parseCsv(csvText);
  if (!head) return {};
  const col = Object.fromEntries(head.map((h, i) => [h, i]));
  const out = {};
  for (const r of rest) {
    if (r[col.metric_name] !== 'dropped_iterations') continue;
    const name = r[col.scenario] || '(none)';
    out[name] = (out[name] ?? 0) + Number(r[col.metric_value] || 0);
  }
  return out;
}

// ---- script --------------------------------------------------------------------------------

function runScript(entry, scriptEnv) {
  const script = path.join(P4_DIR, entry.script);
  const isK6 = script.endsWith('.js');
  const args = isK6
    ? ['run', '--quiet', '--summary-export', path.join(OUT, 'k6-summary.json'), '--out', `csv=${path.join(OUT, 'k6.csv')}`, script]
    : [script];
  const cmd = isK6 ? 'k6' : process.execPath;
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { env: { ...scriptEnv, K6_CSV_TIME_FORMAT: 'unix_milli' }, stdio: 'inherit' });
    child.on('exit', (code, signal) => resolve({ code, signal }));
    child.on('error', (error) => resolve({ code: -1, error: String(error.message) }));
  });
}

/** k6 CSV (http_req_duration rows) -> series ndjson with exactly { t, scenario, pop, status, duration_ms, cid, idem }. */
export function normaliseK6Csv(csvText) {
  const rows = parseCsv(csvText);
  const [head, ...rest] = rows;
  if (!head) return [];
  const col = Object.fromEntries(head.map((h, i) => [h, i]));
  const out = [];
  for (const r of rest) {
    if (r[col.metric_name] !== 'http_req_duration') continue;
    const extra = Object.fromEntries(
      (r[col.extra_tags] || '')
        .split('&')
        .filter(Boolean)
        .map((kv) => {
          const i = kv.indexOf('=');
          return [decodeURIComponent(kv.slice(0, i)), decodeURIComponent(kv.slice(i + 1))];
        }),
    );
    const tag = (k) => (col[k] !== undefined && r[col[k]] !== '' ? r[col[k]] : extra[k] ?? '');
    const ts = Number(r[col.timestamp]);
    const scenario = tag('scenario');
    if (scenario === 'setup') continue;
    out.push({
      t: new Date(ts > 1e14 ? ts / 1000 : ts > 1e11 ? ts : ts * 1000).toISOString(),
      scenario,
      pop: tag('pop'),
      status: Number(tag('status')) || 0,
      duration_ms: Number(r[col.metric_value]),
      cid: tag('cid'),
      idem: tag('idem'),
    });
  }
  return out;
}

// ---- main ---------------------------------------------------------------------------------

async function waitForPreflight() {
  const ok = path.join(EVIDENCE, 'preflight.ok');
  const failed = path.join(EVIDENCE, 'preflight.failed');
  const deadline = Date.now() + PREFLIGHT_WAIT_MS;
  while (Date.now() < deadline) {
    if (existsSync(ok)) return true;
    if (existsSync(failed)) return false;
    await sleep(1000);
  }
  return false;
}

async function main() {
  if (!RUN_ID) throw new Error('RUN_ID is required');
  mkdirSync(OUT, { recursive: true });
  mkdirSync(EVIDENCE, { recursive: true });
  const scenarios = readJson(path.join(P4_DIR, 'scenarios.json'));
  const entry = scenarioEntry(scenarios, env.SCENARIO, env.VARIANT);
  const prefix = correlationPrefix(RUN_ID);
  const task = { task: TASK, tasks: TASKS, start: isoUtc(), script: entry.script };
  log('p4 runner start', { scenario: env.SCENARIO, variant: env.VARIANT, script: entry.script });

  let oracle = null;
  let stopActivity = null;
  let faultChild = null;
  const oracleReport = {};

  if (TASK === 0) {
    oracle = await import('./oracle.mjs');
    try {
      // rep independence first (DB-only wait), then the preflight proper
      // C1-F seeds without a gateway probe: wait for the projection DB-only (no-op when already projected)
      const projection = await oracle.waitProjected({ eventId: env.EVENT_ID });
      log('p4 preflight wait for the event projection', projection);
      const expiring = await oracle.waitExpiringReservations();
      log('p4 preflight wait for expiring reservations', expiring);
      oracleReport.preflight = await oracle.preflight({ eventId: env.EVENT_ID, expiring });
    } catch (error) {
      oracleReport.preflight = { ok: false, causes: [`oracle preflight error: ${error.message}`] };
    }
    if (!oracleReport.preflight.ok) {
      writeFileSync(path.join(EVIDENCE, 'preflight.failed'), oracleReport.preflight.causes.join('\n'));
      writeFileSync(path.join(OUT, 'inconclusive-0.txt'), `oracle preflight failed: ${oracleReport.preflight.causes.join('; ')}\n`);
      writeFileSync(path.join(OUT, 'oracle.json'), JSON.stringify(oracleReport, null, 2));
      await oracle.close();
      return finish(task, { aborted: 'preflight failed' });
    }
    writeFileSync(path.join(EVIDENCE, 'preflight.ok'), isoUtc());
    stopActivity = oracle.sampleActivity({ everyMs: 1000, out: path.join(OUT, 'activity.ndjson') });
  } else if (!(await waitForPreflight())) {
    writeFileSync(path.join(OUT, `inconclusive-${TASK}.txt`), 'oracle preflight failed\n');
    return finish(task, { aborted: 'oracle preflight failed or not reached in 1080 s' });
  }

  const scriptEnv = {
    ...env,
    RUN_ID,
    CORRELATION_PREFIX: prefix,
    CORRELATION_HEX: correlationHex(prefix),
    OUT_DIR: OUT,
    TASK_INDEX: String(TASK),
    TASK_COUNT: String(TASKS),
  };
  // Scripts never see DB or Redis credentials; tasks > 0 never get them at all.
  for (const k of ['QA_READER_PASSWORD', 'P4_INJECTOR_PASSWORD', 'OWNER_SECRET_DIR']) delete scriptEnv[k];
  if (TASK !== 0) delete scriptEnv.REDIS_URL;

  const stopCpu = cpuSampler();
  task.scriptStart = isoUtc();
  // Brief 71 item 1: ONE clock for the fault timer and the script: P4_SPAWN_MS = the instant right before runScript.
  const spawnMs = Date.now();
  scriptEnv.P4_SPAWN_MS = String(spawnMs);
  task.spawnMs = spawnMs;
  // fault at atS, as a child process (task 0); never in a calibration run (no fault in the calibration shape)
  if (TASK === 0 && entry.fault?.id && env.CALIBRATION !== '1') {
    const f = entry.fault;
    const args = [path.join(P4_DIR, 'lib/inject.mjs'), f.id];
    if (f.id === 'FLT-01') args.push('--sector', env.SECTOR_ID, '--seconds', String(f.seconds ?? 5));
    if (f.id === 'FLT-02') args.push('--users', (f.users ?? ['inventory', 'orders']).join(','));
    if (f.id === 'FLT-05') args.push('--ms', String(f.ms ?? 2000));
    faultChild = sleep((f.atS ?? 30) * 1000).then(
      () =>
        new Promise((resolve) => {
          const c = spawn(process.execPath, args, { env: { ...env, OUT_DIR: OUT }, stdio: 'inherit' });
          c.on('exit', (code) => resolve({ fault: f.id, code }));
        }),
    );
  }
  const result = await runScript(entry, scriptEnv);
  task.scriptEnd = isoUtc();
  task.exit = result;
  const generator = stopCpu();
  writeFileSync(path.join(OUT, 'generator.json'), JSON.stringify(generator, null, 2));

  if (faultChild) oracleReport.fault = await faultChild;

  // normalise k6 CSV -> series (+ dropped iterations per k6 scenario: measure-only counts, brief 69 item 9)
  if (existsSync(path.join(OUT, 'k6.csv'))) {
    const csv = readFileSync(path.join(OUT, 'k6.csv'), 'utf8');
    const series = normaliseK6Csv(csv);
    writeFileSync(path.join(OUT, 'series.ndjson'), series.map((s) => JSON.stringify(s)).join('\n') + (series.length ? '\n' : ''));
    writeFileSync(path.join(OUT, 'dropped.json'), JSON.stringify({ byScenario: droppedByScenario(csv) }, null, 2));
  }

  if (env.CALIBRATION === '1') {
    // Task-local judgement (brief 69 item 5); p4-run re-judges over all tasks and records it in run.json.
    const { judgeCalibration, measuredWindow, plannedOf, windowCpuMax } = await import('./metrics.mjs');
    const summary = readJson(path.join(OUT, 'k6-summary.json'), {});
    const all = readNdjson(path.join(OUT, 'series.ndjson'));
    const series = all.filter((s) => s.scenario === 'measure');
    const ts = series.map((s) => Date.parse(s.t));
    const spanS = ts.length > 1 ? (Math.max(...ts) - Math.min(...ts)) / 1000 : null;
    const cpu = windowCpuMax([generator], measuredWindow(all), generator.periodMs);
    const dropped = summary?.metrics?.dropped_iterations?.count ?? 0;
    const judged = judgeCalibration({
      cpuMaxPct: cpu.value,
      dropped,
      requests: series.length,
      planned: plannedOf(summary),
      cpuLimitPct: readJson(path.join(P4_DIR, 'thresholds.json')).validity.generatorCpuMaxPct,
    });
    writeFileSync(
      path.join(OUT, 'calibration.json'),
      JSON.stringify(
        {
          calibrationFailed: judged.calibrationFailed,
          reasons: judged.reasons,
          generatorCpuMaxWindowPct: cpu.value,
          generatorCpuSource: cpu.source,
          generatorCpuAvgPct: generator.cpuAvgPct,
          generatorCpuMaxPct: generator.cpuMaxPct,
          generatorMemPeakBytes: generator.memPeakBytes,
          requests: series.length,
          plannedArrivals: judged.planned,
          achievedRatePerS: spanS ? series.length / spanS : null,
          droppedIterations: dropped,
        },
        null,
        2,
      ),
    );
  }

  if (TASK === 0) {
    await stopActivity?.();
    const delay = Number(entry.oracleDelayS ?? 0);
    if (delay > 0) await sleep(delay * 1000);
    const byPopulation = await buyersByPopulation();
    try {
      oracleReport.orphans = await oracle.orphans({ eventId: env.EVENT_ID, byPopulation });
      oracleReport.consistency = await oracle.consistency({ eventId: env.EVENT_ID });
      if (entry.psp) oracleReport.psp = await oracle.pspJournal({ orderIds: oracleReport.consistency.orderIds });
    } catch (error) {
      oracleReport.error = String(error.message);
    }
    await oracle.close();
    writeFileSync(path.join(OUT, 'oracle.json'), JSON.stringify(oracleReport, null, 2));
  }
  return finish(task, {});
}

/** buyers*.ndjson ({ email, pop } or { buyerId, pop }) written by the scripts -> { buyerId: pop }. */
async function buyersByPopulation() {
  const map = {};
  const files = readdirSync(EVIDENCE).filter((f) => /^buyers(-\d+)?\.ndjson$/.test(f));
  if (existsSync(path.join(OUT, 'buyers.ndjson'))) files.push(path.join(OUT, 'buyers.ndjson'));
  const { buyerIdFromEmail } = await import('./buyers.mjs');
  for (const f of files)
    for (const b of readNdjson(path.isAbsolute(f) ? f : path.join(EVIDENCE, f)))
      map[b.buyerId ?? buyerIdFromEmail(b.email)] = b.pop;
  return map;
}

function finish(task, extra) {
  task.end = isoUtc();
  Object.assign(task, extra);
  writeFileSync(path.join(OUT, 'task.json'), JSON.stringify(task, null, 2));
  // copy /tmp -> /mnt/p4/<run-id>/ (task-suffixed when tasks > 1); the raw k6 CSV stays out
  for (const f of readdirSync(OUT)) {
    if (f === 'k6.csv') continue;
    const keep = TASK_ZERO_FILES.includes(f) || new RegExp(`-${TASK}\\.[a-z]+$`).test(f);
    const target = keep ? f : suffix(f);
    copyFileSync(path.join(OUT, f), path.join(EVIDENCE, target));
  }
  log('p4 runner end', { exit: task.exit, aborted: extra.aborted });
  const code = task.exit?.code;
  // k6 exits 99 when a script-level threshold fails: not a runner failure (verdicts come later).
  process.exit(code == null || code === 0 || code === 99 ? 0 : 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(JSON.stringify({ severity: 'ERROR', message: 'p4 runner failed', runId: RUN_ID, task: TASK, error: String(error.stack || error.message) }));
    process.exit(1);
  });
}
