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
import { P4_DIR, readJson, readNdjson, readTaskNdjson, readTimeline, scenarioEntry } from './common.mjs';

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
    monitoring: readJson(path.join(dir, 'monitoring.json'), null),
    generators,
    calibration: readJson(path.join(dir, 'calibration.json'), null),
    inconclusiveFiles: files.filter((f) => /^inconclusive-\d+\.txt$/.test(f)),
  };
}

const droppedOf = (summary) =>
  (Array.isArray(summary) ? summary : summary ? [summary] : []).reduce((a, s) => a + (s?.metrics?.dropped_iterations?.count ?? 0), 0);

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
  const cpus = ev.generators.map((g) => g.cpuAvgPct).filter((x) => typeof x === 'number');
  const validity = {
    generatorCpuPct: cpus.length ? Math.max(...cpus) : null,
    generatorCpuMaxSamplePct: Math.max(...ev.generators.map((g) => g.cpuMaxPct ?? 0), 0),
    preflightOk: ev.oracle?.preflight ? ev.oracle.preflight.ok === true && ev.inconclusiveFiles.length === 0 : ev.inconclusiveFiles.length ? false : null,
    calibrationFailed: ev.run.calibrationFailed === true,
    droppedIterations: droppedOf(ev.summary),
    seriesRows: ev.series.length,
    logsRows: ev.logs.length,
    logsIncomplete: ev.run.logsIncomplete === true,
  };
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
