#!/usr/bin/env node
// make p4-run, operator side, AFTER the Makefile guards (clean tree, HEAD pushed, thresholds tag,
// no Terraform lock, p4-check OK). Brief 65 C, steps 1-7:
//   1 run id + job   2 seed a fresh event (+ warm-up) and wait for it through the gateway
//   3 bundle -> gs://<bucket>/<run-id>/bundle.tgz   4 run.json (+ cooldownVerified for C3)
//   5 gcloud run jobs execute --wait   6 exports: logs.ndjson, monitoring.json, operator marks
//   7 download evidence, metrics.mjs, verdict.mjs, INDEX.md row, .run/current
//   node quality/p4/lib/p4-run.mjs --scenario c1 --variant P --phase base --rep 1 [--tasks n]
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { P4_DIR, REPO_DIR, correlationHex, correlationPrefix, csvField, isCalibrationPhase, isoUtc, readJson, readNdjson, readTimeline, runId as makeRunId, scenarioEntry } from './common.mjs';
import { PROJECT, REGION, gcloudJson, instanceCounts, timeSeries, tryGcloudJson } from './gcp.mjs';
import { computeMetrics } from './metrics.mjs';
import { applyPlatformMarks, clockOffsetMs, derivePlatformMarksC, derivePlatformMarksD, ordersLines, revisionsSince } from './platform-marks.mjs';
import { seedEvent, waitAvailability } from './seed.mjs';
import { evaluateRun, warmOpen } from './verdict.mjs';

const BUCKET = process.env.P4_BUCKET || `${PROJECT}-p4-evidence`;
const EVIDENCE = path.join(P4_DIR, 'evidence');
const RUN_DIR = path.join(P4_DIR, '.run');
// Files the runner writes to gs://<bucket>/<run-id>/ for its own use; they are not evidence.
const RUNNER_INTERNAL_FILES = ['bundle.tgz', 'preflight.ok', 'preflight.failed'];
const RSYNC_EXCLUDE = 'bundle\\.tgz$|preflight\\.(ok|failed)$';
const sleep = (ms) =>new Promise((r) => setTimeout(r, ms));
const sh = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: 'utf8', cwd: REPO_DIR, maxBuffer: 512 * 1024 * 1024, ...opts });
const say = (m) => console.log(`p4-run: ${m}`);

function parseArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i += 2) o[argv[i].replace(/^--/, '')] = argv[i + 1];
  for (const k of ['scenario', 'variant', 'phase', 'rep']) if (!o[k]) throw new Error(`--${k} is required`);
  return o;
}

async function exportLogs(hex, startIso, endIso, out, filterOverride = null) {
  const filter = filterOverride ?? `timestamp>="${startIso}" AND timestamp<="${endIso}" AND jsonPayload.correlationId=~"^${hex}-"`;
  let prev = -1;
  let stableTimes = 0;
  let entries = [];
  const deadline = Date.now() + 5 * 60_000;
  while (Date.now() < deadline) {
    entries = JSON.parse(sh('gcloud', ['logging', 'read', filter, '--project', PROJECT, '--format=json', '--order=asc', '--limit=1000000']) || '[]');
    if (entries.length === prev) stableTimes++;
    else stableTimes = 0;
    prev = entries.length;
    if (stableTimes >= 2) break;
    await sleep(15_000);
  }
  writeFileSync(out, entries.map((e) => JSON.stringify(e)).join('\n') + (entries.length ? '\n' : ''));
  return { count: entries.length, complete: stableTimes >= 2, filter };
}

async function exportMonitoring(startMs, endMs, out) {
  const svc = 'resource.type="cloud_run_revision" AND resource.labels.service_name=starts_with("aforo-")';
  const queries = {
    instance_count: { filter: `metric.type="run.googleapis.com/container/instance_count" AND ${svc}`, aggregation: { 'aggregation.alignmentPeriod': '10s', 'aggregation.perSeriesAligner': 'ALIGN_MAX' } },
    request_count: { filter: `metric.type="run.googleapis.com/request_count" AND ${svc}`, aggregation: { 'aggregation.alignmentPeriod': '10s', 'aggregation.perSeriesAligner': 'ALIGN_DELTA' } },
    startup_latencies: { filter: `metric.type="run.googleapis.com/container/startup_latencies" AND ${svc}`, aggregation: {} },
    max_request_concurrencies: { filter: `metric.type="run.googleapis.com/container/max_request_concurrencies" AND ${svc}`, aggregation: {} },
  };
  const res = { startTime: new Date(startMs).toISOString(), endTime: new Date(endMs).toISOString(), series: {} };
  for (const [k, q] of Object.entries(queries)) {
    try {
      res.series[k] = await timeSeries({ filter: q.filter, startMs, endMs, aggregation: q.aggregation });
    } catch (error) {
      res.series[k] = { error: String(error.message) };
    }
  }
  writeFileSync(out, JSON.stringify(res, null, 2));
}

function operatorMarks(id, startIso) {
  const f = `logName="projects/${PROJECT}/logs/p4-marks" AND jsonPayload.run_id="${id}" AND timestamp>="${new Date(Date.parse(startIso) - 3_600_000).toISOString()}"`;
  const entries = JSON.parse(sh('gcloud', ['logging', 'read', f, '--project', PROJECT, '--format=json', '--order=asc']) || '[]');
  return entries;
}

/** p4-marks log entries -> timeline rows. The p4-mark detail is kept (brief 71 item 6): every payload field besides
 *  run_id/event/t, plus the Cloud Logging timestamps of the entry. clock_probe entries are not marks. */
function marksToRows(entries) {
  return entries
    .filter((e) => e.jsonPayload?.event !== 'clock_probe')
    .map((e) => {
      const { run_id: _r, event: _e, t: _t, ...rest } = e.jsonPayload ?? {};
      return {
        t: e.jsonPayload?.t ?? e.timestamp,
        event: e.jsonPayload?.event,
        source: 'operator p4-mark',
        detail: JSON.stringify({ ...rest, logTimestamp: e.timestamp, receiveTimestamp: e.receiveTimestamp }),
      };
    });
}

/** Writes one probe line (laptop clock, ms) to the p4-marks log; read back after the run for clockOffsetMs. */
function writeClockProbe(id) {
  try {
    const payload = JSON.stringify({ run_id: id, event: 'clock_probe', t: isoUtc() });
    sh('gcloud', ['logging', 'write', 'p4-marks', payload, '--payload-type=json', '--project', PROJECT]);
    return true;
  } catch (error) {
    say(`WARNING clock probe not written: ${String(error.message).split('\n')[0]}`);
    return false;
  }
}

/** Brief 71 item 10: every run starts with the tactic flag P4_REV at baseline (absent in p4_flags_json). */
export function p4RevAtBaseline(env) {
  try {
    const flags = JSON.parse(env.p4FlagsJson || '{}');
    return !Object.values(flags ?? {}).some((svc) => svc && Object.prototype.hasOwnProperty.call(svc, 'P4_REV'));
  } catch {
    return false;
  }
}

/** Brief 71 item 1: A/B run with a provisional atS cannot be a counted rep (atS comes from the c2 r0 loginsS). */
export function atSProvisionalRefusal(entry, { isCal, rep }) {
  if (!isCal && Number(rep) >= 1 && entry.fault?.atSProvisional === true)
    return `fault.atS=${entry.fault.atS} is provisional (scenarios.json atSProvisional): run c2 r0, set atS = ceil(1.3 * loginsS) + 45, record it in DEVIATIONS section 10, drop atSProvisional, push`;
  return null;
}

/** C3: gateway and queue instance_count <= their min instances during the 3 min before t0. */
async function cooldown(env) {
  const now = Date.now();
  const counts = await instanceCounts(now - 3 * 60_000, now);
  const result = {};
  for (const u of ['gateway', 'queue']) {
    const s = env.units?.[u] ?? {};
    const min = Math.max(Number(s.serviceMinInstances ?? 0), ...(s.revisions ?? []).map((r) => Number(r.config?.minScale ?? 0)));
    const max = counts[`aforo-${u}`]?.max ?? 0;
    result[u] = { minInstances: min, maxInstancesObserved: max, ok: max <= min };
  }
  return { verified: Object.values(result).every((r) => r.ok), detail: result };
}

const up = (x) => String(x ?? '').toUpperCase();
const kLevel = (phase) => {
  const m = /(?:^|-)k(\d+)$/i.exec(String(phase ?? ''));
  return m ? Number(m[1]) : null;
};

/**
 * Does calibration run `cal` (its run.json) cover the run about to start? Same scenario and task count; its variant
 * is the run's own or listed in scenarios.json `calibratedBy`; for C1-K a K calibration must be of the same level
 * (phase cal-k<level>) and a listed non-K calibration covers only levels <= `calibratedByMaxLevel` (brief 69 item 5).
 */
export function calibrationCovers(cal, { scenario, variant, phase, tasks }, entry) {
  if (String(cal.scenario).toLowerCase() !== scenario || Number(cal.tasks ?? 1) !== Number(tasks)) return false;
  const by = (entry.calibratedBy ?? [variant]).map(up);
  if (!by.includes(up(cal.variant))) return false;
  if (up(variant) === 'K') {
    const level = kLevel(phase);
    if (level === null) return false;
    if (up(cal.variant) === 'K') return kLevel(cal.phase) === level;
    return typeof entry.calibratedByMaxLevel === 'number' && level <= entry.calibratedByMaxLevel;
  }
  return true;
}

/** Latest passing calibration run in evidence/ that covers this run, or null. */
export function findCalibration(evidenceDir, target, entry) {
  if (!existsSync(evidenceDir)) return null;
  const runs = readdirSync(evidenceDir)
    .map((d) => readJson(path.join(evidenceDir, d, 'run.json'), null))
    .filter((r) => r && isCalibrationPhase(r.phase) && r.calibrationFailed === false && r.jobExit === 0 && r.envCheck?.ok !== false)
    .filter((r) => calibrationCovers(r, target, entry))
    .sort((a, b) => String(b.start).localeCompare(String(a.start)));
  return runs[0] ?? null;
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  const scenario = o.scenario.toLowerCase();
  const id = makeRunId({ scenario, variant: o.variant, phase: o.phase, rep: o.rep });
  const entry = scenarioEntry(readJson(path.join(P4_DIR, 'scenarios.json')), scenario, o.variant);
  const tasks = Number(o.tasks || (scenario === 'c3' ? entry.tasks ?? 30 : entry.tasks ?? 1));
  const job = scenario === 'c3' || tasks > 1 ? 'aforo-p4-runner-c3' : 'aforo-p4-runner';
  const evDir = path.join(EVIDENCE, id);
  if (existsSync(evDir)) throw new Error(`evidence folder ${path.relative(REPO_DIR, evDir)} already exists (one run id = one run)`);
  // Calibration gate (brief 69 item 5): a counted run needs a passing calibration run that covers its shape.
  const isCal = isCalibrationPhase(o.phase);
  const counted = !isCal && Number(o.rep) >= 1 && entry.calibrationRequired === true;
  let calibration = null;
  if (counted) {
    calibration = findCalibration(EVIDENCE, { scenario, variant: o.variant, phase: o.phase, tasks }, entry);
    if (!calibration)
      throw new Error(`no passing calibration run covers ${scenario}-${o.variant} (${tasks} task(s)); run PHASE=cal${up(o.variant) === 'K' ? '-k<level>' : ''} REP=0 for variant ${(entry.calibratedBy ?? [o.variant]).join('|')} first`);
    say(`calibration ${calibration.runId} (calibrationFailed=false) covers this run`);
  }
  const env = readJson(path.join(RUN_DIR, 'env.json'));
  if (!p4RevAtBaseline(env))
    throw new Error(`P4_REV is not at baseline in p4_flags_json (${env.p4FlagsJson}): restore it first (make p4-flag SERVICE=orders NAME=P4_REV VALUE=) before any run (brief 71 item 10)`);
  const provisional = atSProvisionalRefusal(entry, { isCal, rep: o.rep });
  if (provisional) throw new Error(provisional);
  // Guard before any side effect: the Terraform placeholder is Google's sample job, which exits 0
  // and would look like a run with no evidence.
  const jobState = env.runnerJobs?.[job];
  if (!jobState?.found) throw new Error(`job ${job} not found (p4-check); apply the P4 Terraform on main first`);
  if (jobState.image === 'placeholder') throw new Error(`job ${job} still has the placeholder image; run make p4-image first`);
  const baseUrl = tryGcloudJson(['run', 'services', 'describe', 'aforo-gateway'])?.status?.url;
  if (!baseUrl) throw new Error('cannot resolve the gateway URL');
  const prefix = correlationPrefix(id);
  const hex = correlationHex(prefix);
  say(`run ${id} on job ${job} (${tasks} task(s)); correlation ${prefix} -> ids ${hex}-*`);

  // 2. seed + wait by condition
  const ns = `p4-${id}`;
  const ids = seedEvent({ ns, ...entry.seed, warmup: !!entry.warmup });
  // C1-F (brief 69 item 1): no availability probe through the gateway (it calls inventory) between the seed and the
  // job; the job's oracle waits DB-only for the projection before its preflight.
  const noServiceProbe = scenario === 'c1' && up(o.variant) === 'F';
  if (!noServiceProbe) {
    await waitAvailability(baseUrl, ids.eventId, ids.sectorId);
    if (ids.warmupEventId) await waitAvailability(baseUrl, ids.warmupEventId, ids.warmupSectorId);
    say(`event ${ids.eventId} sector ${ids.sectorId} visible through the gateway`);
  } else say(`event ${ids.eventId} seeded; no gateway probe (C1-F), projection awaited DB-only in the job`);

  // 3. bundle
  const tmp = path.join(RUN_DIR, `bundle-${id}.tgz`);
  sh('git', ['archive', '--format=tar.gz', '-o', tmp, 'HEAD', '--', 'quality/p4', ':(exclude)quality/p4/evidence']);
  sh('gcloud', ['storage', 'cp', tmp, `gs://${BUCKET}/${id}/bundle.tgz`, '--project', PROJECT]);
  rmSync(tmp);

  // 4. run.json
  const run = {
    runId: id,
    scenario,
    variant: o.variant,
    phase: o.phase,
    rep: Number(o.rep),
    gitSha: env.gitSha,
    thresholdsSha256: env.thresholds?.sha256,
    thresholdsCommit: env.thresholds?.lastCommit,
    thresholdsTag: env.thresholds?.tag,
    operator: sh('git', ['config', 'user.name']).trim(),
    job,
    tasks,
    correlationPrefix: prefix,
    correlationHex: hex,
    ...ids,
    envCheck: { ok: !String(env.windowCheck?.status).startsWith('FAIL'), status: env.windowCheck?.status },
    ...(calibration ? { calibrationRunId: calibration.runId, calibrationFailed: false } : {}),
  };
  if (scenario === 'c3') {
    const c = await cooldown(env);
    run.cooldownVerified = c.verified;
    run.cooldown = c.detail;
    say(`cool-down ${c.verified ? 'verified' : 'NOT verified'} ${JSON.stringify(c.detail)}`);
  }
  if (scenario === 'c1' && up(o.variant) === 'F') {
    // Lead decision (Thu 17): a 0-instance cool-down is impossible (Cloud Scheduler housekeeping keeps one instance,
    // ADR-0002). No wait: t0 instances of orders/inventory are recorded and F is a "warm open", never a cold-start verdict.
    try {
      const now = Date.now();
      const counts = await instanceCounts(now - 3 * 60_000, now);
      run.instancesAtT0 = Object.fromEntries(['orders', 'inventory'].map((u) => [u, counts[`aforo-${u}`] ?? { max: 0, latest: 0, note: 'no series in the last 3 min' }]));
    } catch (error) {
      run.instancesAtT0 = { error: String(error.message) };
    }
    run.cooldownVerified = false;
    run.coldStart = 'warm open (cool-down to 0 instances not attempted: housekeeping keeps one instance, lead decision Thu 17)';
    say(`C1-F warm open; instances at t0 ${JSON.stringify(run.instancesAtT0)}`);
  }
  run.start = isoUtc();
  const runJsonTmp = path.join(RUN_DIR, 'run.json');
  writeFileSync(runJsonTmp, JSON.stringify(run, null, 2));
  sh('gcloud', ['storage', 'cp', runJsonTmp, path.join(RUN_DIR, 'env.json'), `gs://${BUCKET}/${id}/`, '--project', PROJECT]);
  writeFileSync(path.join(RUN_DIR, 'current'), `${id}\n`);
  // env.json AS OF THE RUN START (brief 71 item 10): C's p4-flag + p4-check ACCEPT_NEW_DIGESTS=1 overwrite .run/env.json mid-run.
  mkdirSync(evDir, { recursive: true });
  copyFileSync(path.join(RUN_DIR, 'env.json'), path.join(evDir, 'env.json'));
  const probed = scenario === 'c2' ? writeClockProbe(id) : false;

  // 5. execute the job
  const vars = {
    RUN_ID: id,
    SCENARIO: scenario,
    VARIANT: o.variant,
    PHASE: o.phase,
    REP: String(o.rep),
    EVENT_ID: ids.eventId,
    SECTOR_ID: ids.sectorId,
    SECTOR_CAPACITY: String(ids.capacity),
    WARMUP_EVENT_ID: ids.warmupEventId,
    WARMUP_SECTOR_ID: ids.warmupSectorId,
    CALIBRATION: isCal ? '1' : '0',
  };
  const t0 = Date.now();
  const ex = spawnSync(
    'gcloud',
    ['run', 'jobs', 'execute', job, '--project', PROJECT, '--region', REGION, '--wait', '--tasks', String(tasks),
      `--update-env-vars=^@^${Object.entries(vars).map(([k, v]) => `${k}=${v}`).join('@')}`, '--format=value(metadata.name)'],
    { encoding: 'utf8', cwd: REPO_DIR },
  );
  const t1 = Date.now();
  run.end = isoUtc(t1);
  run.jobExit = ex.status;
  run.jobExecution = (ex.stdout || '').trim().split('\n').pop() || null;
  say(`job ${job} execution ${run.jobExecution ?? '?'} exit ${ex.status}`);
  if (ex.status !== 0) process.stderr.write(ex.stderr || '');

  // 7a. download (before the exports so the job's timeline exists)
  mkdirSync(evDir, { recursive: true });
  // --exclude is a gcloud list flag: a value that STARTS with '^' is read as the '^DELIM^' alternate-delimiter syntax,
  // so '^bundle\.tgz$|^preflight…' became just 'preflight…' and bundle.tgz was downloaded (smoke-x-base-r0). No leading
  // '^': gcloud applies re.match (already anchored) to the object path relative to the source prefix.
  sh('gcloud', ['storage', 'rsync', `gs://${BUCKET}/${id}/`, evDir, `--exclude=${RSYNC_EXCLUDE}`, '--project', PROJECT]);
  // Fallback: never keep runner-internal files in the evidence, whatever the gcloud version does with the flag.
  for (const f of RUNNER_INTERNAL_FILES) rmSync(path.join(evDir, f), { force: true });

  run.preflightWaitS = readJson(path.join(evDir, 'oracle.json'), {}).preflight?.preflightWaitS ?? null; // rep independence wait (brief 71 item 3)

  // 6. exports (operator side)
  const startIso = new Date(t0 - 60_000).toISOString();
  const endIso = new Date(t1 + 120_000).toISOString();
  const logs = await exportLogs(hex, startIso, endIso, path.join(evDir, 'logs.ndjson'));
  run.logs = logs;
  if (scenario === 'c4' && up(o.variant).startsWith('AC4')) {
    // Review 33 item 8: Cloud Run IAM rejections never reach the app, so no jsonPayload.correlationId exists for AC4; the
    // extractor matches the attempts against the platform request log of the four internal services instead.
    const reqFilter = `logName="projects/${PROJECT}/logs/run.googleapis.com%2Frequests" AND resource.labels.service_name=~"^aforo-(orders|inventory|catalog|queue)$" AND timestamp>="${startIso}" AND timestamp<="${endIso}"`;
    run.requestLogs = await exportLogs(hex, startIso, endIso, path.join(evDir, 'requests.ndjson'), reqFilter);
  }
  run.logsIncomplete = !logs.complete;
  if (!logs.complete) say('WARNING logs count not stable after 5 min: logsIncomplete=true (reported, not an INCONCLUSIVE cause)');
  await exportMonitoring(t0 - 5 * 60_000, t1 + 120_000, path.join(evDir, 'monitoring.json'));
  const markEntries = operatorMarks(id, run.start);
  const tl = path.join(evDir, 'timeline.csv');
  let rows = [...readTimeline(tl), ...marksToRows(markEntries)].sort((a, b) => String(a.t).localeCompare(String(b.t)));
  if (scenario === 'c2') {
    run.clockOffsetMs = probed ? clockOffsetMs(markEntries) : null; // laptop clock - Cloud Logging receive time (includes the write latency)
    if (['C', 'D'].includes(up(o.variant))) {
      // marks from the platform, millisecond resolution (brief 71 item 6); the operator marks stay as operator_fault_*
      const lines = ordersLines(readNdjson(path.join(evDir, 'logs.ndjson')));
      const opStart = rows.find((r) => r.event === 'fault_start' && r.source === 'operator p4-mark');
      let derived;
      if (up(o.variant) === 'C') {
        const revs = revisionsSince(tryGcloudJson(['run', 'revisions', 'list', '--service', 'aforo-orders']), Date.parse(run.start) - 60_000);
        derived = derivePlatformMarksC({ revisions: revs, lines });
      } else derived = derivePlatformMarksD({ lines, operatorStartMs: opStart ? Date.parse(opStart.t) : NaN, clockOffsetMs: run.clockOffsetMs ?? 0 });
      rows = applyPlatformMarks(rows, derived);
      run.platformMarks = { start: derived.start ? isoUtc(derived.start) : null, end: derived.end ? isoUtc(derived.end) : null, cause: derived.cause };
      say(`platform marks ${JSON.stringify(run.platformMarks)}`);
    }
  }
  writeFileSync(tl, `t,event,source,detail\n${rows.map((r) => [r.t, r.event, r.source, r.detail].map(csvField).join(',')).join('\n')}${rows.length ? '\n' : ''}`);

  // 7b. local metrics + verdict (env.json was copied at the run start)
  writeFileSync(path.join(evDir, 'run.json'), JSON.stringify(run, null, 2));
  const m = await computeMetrics(evDir);
  if (m.extractorError) say(`extractor error: ${m.extractorError.split('\n')[0]}`);
  run.generatorMemPeakBytes = m.validity?.generatorMemPeakBytes ?? null; // brief 69 item 7 (r0 = memory test)
  run.generatorCpuPct = m.validity?.generatorCpuPct ?? null;
  if (isCal) {
    const c = m.validity?.calibration ?? { calibrationFailed: true, reasons: ['no calibration judgement'] };
    run.calibrationFailed = c.calibrationFailed;
    run.calibration = c;
    const calFile = path.join(evDir, 'calibration.json');
    writeFileSync(calFile, JSON.stringify({ ...readJson(calFile, {}), judgedOverAllTasks: c, calibrationFailed: c.calibrationFailed }, null, 2));
    say(`calibration ${c.calibrationFailed ? 'FAILED' : 'PASSED'}${c.reasons?.length ? `: ${c.reasons.join('; ')}` : ''}`);
  }
  if (scenario === 'c3' && !isCal && up(o.variant) !== 'GATE') {
    // Review 32: the cool-down is verified AT t0 (monitoring.json: instance counts in the 3 min before the first arrival never above,
    // and at the first arrival equal to, the prewarm minimum; job not late), on top of the launch-time check, never instead of it.
    const t0c = m.measures?.S1?.detail?.environment?.t0Check ?? null;
    run.cooldownLaunch = run.cooldownVerified ?? null;
    run.t0Check = t0c ?? { ok: false, causes: ['no t0Check from the extractor'] };
    run.cooldownVerified = run.cooldownVerified === true && run.t0Check.ok === true;
    say(`cool-down at t0 ${run.t0Check.ok ? 'verified' : `NOT verified: ${run.t0Check.causes.join('; ')}`}`);
  }
  writeFileSync(path.join(evDir, 'run.json'), JSON.stringify(run, null, 2));
  const v = evaluateRun({ dir: evDir });
  writeFileSync(path.join(evDir, 'verdict.txt'), `${v.lines.join('\n')}\n`);
  const index = path.join(EVIDENCE, 'INDEX.md');
  const labels = [...v.causes, ...(warmOpen(run) ? ['warm open'] : []), ...(run.calibrationRunId ? [`cal ${run.calibrationRunId}`] : [])];
  appendFileSync(index, `| ${id} | ${scenario.toUpperCase()}-${o.variant} | ${v.verdict}${labels.length ? ` (${labels.join('; ')})` : ''} | ${run.gitSha?.slice(0, 12)} | ${run.thresholdsSha256?.slice(0, 12)} | ${run.jobExecution ?? '-'} | ${run.start} |\n`);
  console.log(v.lines.at(-1));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch((error) => {
    console.error(`p4-run: ${error.message}`);
    process.exit(1);
  });
