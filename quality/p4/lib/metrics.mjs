#!/usr/bin/env node
// Operator side (inside make p4-run, after the job and the exports): loads an evidence folder and
// calls the scenario extractor `scripts/<cN>.metrics.mjs` extract({ summary, series, activity,
// oracle, timeline, logs, monitoring, env, run }) -> { <measureId>: value | { value, detail } }.
// Writes metrics.json = { measures, validity } where validity carries the inputs of the
// INCONCLUSIVE rules (generator CPU, preflight, calibration) and the dropped iterations (reported,
// never a cause of INCONCLUSIVE).
//   node quality/p4/lib/metrics.mjs --run quality/p4/evidence/<run-id>
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { P4_DIR, isCalibrationPhase, readJson, readNdjson, readTaskNdjson, readTimeline, scenarioEntry } from './common.mjs';

export function loadEvidence(dir) {
  const files = readdirSync(dir);
  const summaries = files.filter((f) => /^(k6-summary|summary)(-\d+)?\.json$/.test(f)).map((f) => readJson(path.join(dir, f)));
  const generators = files.filter((f) => /^generator(-\d+)?\.json$/.test(f)).map((f) => readJson(path.join(dir, f)));
  const timeline = files.filter((f) => /^timeline(-\d+)?\.csv$/.test(f)).flatMap((f) => readTimeline(path.join(dir, f)));
  timeline.sort((a, b) => String(a.t).localeCompare(String(b.t)));
  return {
    run: readJson(path.join(dir, 'run.json')),
    env: readJson(path.join(dir, 'env.json'), {}),
    summary: summaries.length <= 1 ? summaries[0] ?? null : summaries,
    series: readTaskNdjson(dir, 'series'),
    activity: readNdjson(path.join(dir, 'activity.ndjson')),
    oracle: readJson(path.join(dir, 'oracle.json'), null),
    timeline,
    logs: readNdjson(path.join(dir, 'logs.ndjson')),
    requestLogs: readNdjson(path.join(dir, 'requests.ndjson')), // Cloud Run request logs: written for c4 AC4* runs only (empty otherwise)
    monitoring: readJson(path.join(dir, 'monitoring.json'), null),
    generators,
    calibration: readJson(path.join(dir, 'calibration.json'), null),
    dropped: files.filter((f) => /^dropped(-\d+)?\.json$/.test(f)).map((f) => readJson(path.join(dir, f))),
    inconclusiveFiles: files.filter((f) => /^inconclusive-\d+\.txt$/.test(f)),
  };
}

const summariesOf = (summary) => (Array.isArray(summary) ? summary : summary ? [summary] : []);
const droppedOf = (summary) => summariesOf(summary).reduce((a, s) => a + (s?.metrics?.dropped_iterations?.count ?? 0), 0);
// Counter emitted once in setup() by the scenario scripts: arrivals the plan schedules in the measure scenarios.
export const PLANNED_COUNTER = 'p4_planned_arrivals';
export const plannedOf = (summary) => {
  const s = summariesOf(summary).filter((x) => x?.metrics?.[PLANNED_COUNTER]);
  return s.length ? s.reduce((a, x) => a + (x.metrics[PLANNED_COUNTER].count ?? 0), 0) : null;
};
// Scenarios that never belong to the measure (k6 scenario NAMES, as tagged on dropped_iterations samples).
export const NON_MEASURE_SCENARIOS = ['warm_up', 'prime', 'setup', 'teardown'];

/** dropped*.json ({ byScenario }) written by the runner -> dropped iterations of the measure scenarios only. */
export function droppedMeasureOf(droppedFiles) {
  if (!droppedFiles?.length) return null;
  let n = 0;
  for (const d of droppedFiles)
    for (const [name, count] of Object.entries(d?.byScenario ?? {})) if (!NON_MEASURE_SCENARIOS.includes(name)) n += Number(count) || 0;
  return n;
}

/** [first, last] request time (ms) of the measured rows (scenario = measure), or null. */
export function measuredWindow(series) {
  const ts = series.filter((r) => r.scenario === 'measure').map((r) => Date.parse(r.t)).filter(Number.isFinite);
  return ts.length ? { fromMs: Math.min(...ts), toMs: Math.max(...ts) } : null;
}

/**
 * Generator CPU of the measure (brief 69 item 4): MAX of the 1 s samples inside the measured window, widened by
 * one sample period on each side (a sample is the average of the period that ends at its t). Falls back to the
 * max sample of the whole script (stricter) when no sample falls inside the window.
 */
export function windowCpuMax(generators, window, periodMs = 1000) {
  const all = generators.flatMap((g) => g?.samples ?? []).filter((x) => typeof x?.pct === 'number');
  const maxAll = generators.map((g) => g?.cpuMaxPct).filter((x) => typeof x === 'number');
  const fallback = { value: maxAll.length ? Math.max(...maxAll) : null, source: 'max sample of the whole script (no sample inside the measured window)', samples: 0 };
  if (!window) return fallback;
  const inside = all.filter((x) => {
    const t = Date.parse(x.t);
    return t >= window.fromMs - periodMs && t <= window.toMs + periodMs;
  });
  if (!inside.length) return fallback;
  return { value: Math.max(...inside.map((x) => x.pct)), source: 'max sample inside the measured window', samples: inside.length };
}

/** Calibration rule (brief 69 item 5): failed = cpuMax > limit || dropped > 0 || requests < planned (unknown planned = failed). */
export function judgeCalibration({ cpuMaxPct, dropped, requests, planned, cpuLimitPct }) {
  const reasons = [];
  if (typeof cpuLimitPct !== 'number') reasons.push('generator CPU limit unknown');
  else if (typeof cpuMaxPct !== 'number') reasons.push('generator CPU unknown');
  else if (cpuMaxPct > cpuLimitPct) reasons.push(`generator CPU max ${cpuMaxPct.toFixed(1)} % > ${cpuLimitPct} %`);
  if (!(dropped === 0)) reasons.push(`dropped iterations ${dropped}`);
  if (typeof planned !== 'number') reasons.push(`planned arrivals unknown (no ${PLANNED_COUNTER} counter)`);
  else if (!(requests >= planned)) reasons.push(`requests ${requests} < planned ${planned}`);
  return { calibrationFailed: reasons.length > 0, reasons, cpuMaxPct, cpuLimitPct, dropped, requests, planned };
}

/** Peak generator memory (bytes) over the tasks, from generator*.json. */
const memPeakOf = (generators) => {
  const v = generators.map((g) => g?.memPeakBytes).filter((x) => typeof x === 'number');
  return v.length ? Math.max(...v) : null;
};

export async function computeMetrics(dir) {
  const ev = loadEvidence(dir);
  const entry = scenarioEntry(readJson(path.join(P4_DIR, 'scenarios.json')), ev.run.scenario, ev.run.variant);
  const extractorPath = path.join(P4_DIR, entry.metrics);
  let measures = {};
  let extractorError = null;
  if (!existsSync(extractorPath)) extractorError = `extractor ${entry.metrics} not found`;
  else {
    try {
      const { extract } = await import(pathToFileURL(extractorPath).href);
      measures = (await extract({ ...ev })) ?? {};
    } catch (error) {
      extractorError = String(error.stack || error.message);
    }
  }
  const avgs = ev.generators.map((g) => g.cpuAvgPct).filter((x) => typeof x === 'number');
  const window = measuredWindow(ev.series);
  const cpu = windowCpuMax(ev.generators, window);
  const droppedAll = droppedOf(ev.summary);
  const droppedMeasure = droppedMeasureOf(ev.dropped);
  const validity = {
    // INCONCLUSIVE input (validity.generatorCpuMaxPct): max 1 s sample inside the measured window (brief 69 item 4)
    generatorCpuPct: cpu.value,
    generatorCpuSource: cpu.source,
    generatorCpuWindowSamples: cpu.samples,
    generatorCpuAvgPct: avgs.length ? Math.max(...avgs) : null, // diagnostic only (whole script)
    generatorCpuMaxSamplePct: Math.max(...ev.generators.map((g) => g.cpuMaxPct ?? 0), 0),
    generatorMemPeakBytes: memPeakOf(ev.generators),
    preflightOk: ev.oracle?.preflight ? ev.oracle.preflight.ok === true && ev.inconclusiveFiles.length === 0 : ev.inconclusiveFiles.length ? false : null,
    calibrationFailed: ev.run.calibrationFailed === true,
    droppedIterations: droppedAll,
    droppedMeasureIterations: droppedMeasure,
    plannedArrivals: plannedOf(ev.summary),
    seriesRows: ev.series.length,
    logsRows: ev.logs.length,
    logsIncomplete: ev.run.logsIncomplete === true,
  };
  if (isCalibrationPhase(ev.run.phase)) {
    // A calibration run is judged by the calibration rule only (never by the scenario's measures).
    const thresholds = readJson(path.join(P4_DIR, 'thresholds.json'));
    validity.calibration = judgeCalibration({
      cpuMaxPct: cpu.value,
      dropped: droppedAll,
      requests: ev.series.filter((r) => r.scenario === 'measure').length,
      planned: validity.plannedArrivals,
      cpuLimitPct: thresholds.validity.generatorCpuMaxPct,
    });
    validity.calibrationFailed = validity.calibration.calibrationFailed;
  }
  const out = { runId: ev.run.runId, extractor: entry.metrics, measures, validity, ...(extractorError ? { extractorError } : {}) };
  writeFileSync(path.join(dir, 'metrics.json'), JSON.stringify(out, null, 2));
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const i = process.argv.indexOf('--run');
  if (i < 0) {
    console.error('usage: metrics.mjs --run <evidence dir>');
    process.exit(2);
  }
  computeMetrics(process.argv[i + 1]).then(
    (m) => {
      console.log(`metrics: ${Object.keys(m.measures).length} measure(s) -> ${path.join(process.argv[i + 1], 'metrics.json')}${m.extractorError ? ` (extractor error: ${m.extractorError.split('\n')[0]})` : ''}`);
      process.exit(m.extractorError ? 1 : 0);
    },
    (error) => {
      console.error(`metrics: ${error.message}`);
      process.exit(1);
    },
  );
}
