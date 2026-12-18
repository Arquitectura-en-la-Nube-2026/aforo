#!/usr/bin/env node
// Verdict of a P4 run (README §3, §5). Reads ONLY thresholds.json for expected values.
//   node quality/p4/lib/verdict.mjs --run quality/p4/evidence/<run-id>          -> verdict.txt + verdict line
//   node quality/p4/lib/verdict.mjs --aggregate C1 --variant P --phase base [--evidence <dir>]
//   node quality/p4/lib/verdict.mjs --selftest
// Rules (thresholds.json):
//   - a measure whose `variants` exclude the run's VARIANT prints n/a (never FAIL);
//   - a variant whose `_variants` note says "no verdict" (C1-F, C1-K) is report-only: values printed, never FAIL;
//   - op "report" / verdict false -> report; verdict "secondary" / "compliance" -> evaluated, labelled, not in the rep verdict;
//   - INCONCLUSIVE only for the causes of validity.inconclusiveOnlyIf; dropped iterations never;
//   - aggregate = median of valid counted reps; everyRep (integrity) measures checked on every rep.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { P4_DIR, isCalibrationPhase, median, readJson } from './common.mjs';

const THRESHOLDS_FILE = path.join(P4_DIR, 'thresholds.json');

const isMeasure = (k, v) => !k.startsWith('_') && v && typeof v === 'object' && 'metric' in v;
const eqi = (a, b) => String(a).toUpperCase() === String(b).toUpperCase();

function variantNote(scenario, variant) {
  const notes = scenario._variants ?? {};
  const key = Object.keys(notes).find((k) => eqi(k, variant));
  return key ? notes[key] : '';
}

export function reportOnlyVariant(scenario, variant) {
  return /no verdict/i.test(variantNote(scenario, variant));
}

function valueOf(metrics, sid, mid) {
  const m = metrics?.measures ?? metrics ?? {};
  const raw = m[`${sid}.${mid}`] ?? m[mid];
  if (raw && typeof raw === 'object' && 'value' in raw) return raw.value;
  return raw;
}

function compare(op, v, threshold) {
  if (op === '<=') return v <= threshold;
  if (op === '>=') return v >= threshold;
  if (op === '<') return v < threshold;
  if (op === '==') return v === threshold;
  throw new Error(`unknown op ${op}`);
}

const fmt = (v) => (typeof v === 'number' ? (Number.isInteger(v) ? String(v) : v.toFixed(3).replace(/0+$/, '').replace(/\.$/, '')) : JSON.stringify(v));

/** Evaluates one measure: { id, status: PASS|FAIL|n/a|report|missing|pending, primary, everyRep, value, text } */
export function evaluateMeasure(sid, mid, def, scenario, variant, metrics) {
  const id = `${sid}.${mid}`;
  const applies = (def.variants ?? ['*']).some((x) => x === '*' || eqi(x, variant));
  const value = valueOf(metrics, sid, mid);
  const unit = def.unit && def.unit !== '1' ? ` ${def.unit}` : '';
  const base = { id, value, primary: def.verdict === true, label: typeof def.verdict === 'string' ? def.verdict : def.label, everyRep: !!def.everyRep };
  if (!applies) return { ...base, status: 'n/a', primary: false, text: `${id} | n/a | variant ${variant} not in ${JSON.stringify(def.variants)}` };
  const thr = def.op === 'report' ? 'report' : `${def.op} ${def.value === null ? '(not set)' : fmt(def.value)}${unit}`;
  if (value === undefined || value === null)
    return { ...base, status: def.op === 'report' || def.verdict === false ? 'report' : 'missing', text: `${id} | ${def.op === 'report' || def.verdict === false ? 'report' : 'MISSING'} | no value (${thr})` };
  if (def.op === 'report' || def.verdict === false || reportOnlyVariant(scenario, variant))
    return { ...base, status: 'report', primary: false, text: `${id} | report | ${fmt(value)}${unit} (${thr}; ${reportOnlyVariant(scenario, variant) ? `variant ${variant}: report only` : 'no verdict'})` };
  if (def.value === null) return { ...base, status: 'pending', primary: false, text: `${id} | pending | ${fmt(value)}${unit} (threshold not set yet${def.rule ? `: ${def.rule}` : ''})` };
  const ok = compare(def.op, value, def.value);
  const label = base.label && !base.primary ? ` [${base.label}]` : base.label ? ` [${base.label}]` : '';
  return { ...base, status: ok ? 'PASS' : 'FAIL', text: `${id} | ${ok ? 'PASS' : 'FAIL'} | ${fmt(value)}${unit} (${thr})${label} [${def.source ?? ''}]` };
}

/** INCONCLUSIVE causes of a run (validity.inconclusiveOnlyIf only). */
export function inconclusiveCauses(thresholds, { run = {}, metrics = {}, oracle = null, inconclusiveFiles = [] }) {
  const causes = thresholds.validity.inconclusiveOnlyIf;
  const pick = (re) => causes.find((c) => re.test(c));
  const out = [];
  const cpu = metrics?.validity?.generatorCpuPct;
  if (typeof cpu === 'number' && cpu > thresholds.validity.generatorCpuMaxPct) out.push(`${pick(/CPU/)} (${fmt(cpu)}%)`);
  if (run.calibrationFailed === true || metrics?.validity?.calibrationFailed === true) out.push(pick(/calibration/));
  if (oracle?.preflight?.ok === false || inconclusiveFiles.length || metrics?.validity?.preflightOk === false) out.push(pick(/preflight/));
  if (run.envCheck?.ok === false) out.push(pick(/digests/));
  // The cool-down cause of validity.inconclusiveOnlyIf is C3's; C1-F reports an unverified cold start as "warm open".
  if (run.cooldownVerified === false && String(run.scenario).toLowerCase() === 'c3') out.push(pick(/cool-down/));
  return out;
}

/** C1-F whose cold start (orders + inventory at 0 instances) was not verified: reported, never a cold-start verdict. */
export const warmOpen = (run) => String(run.scenario).toLowerCase() === 'c1' && eqi(run.variant, 'F') && run.cooldownVerified !== true;

/**
 * Calibration run (phase cal | cal-<x>): judged ONLY by the calibration rule (brief 69 item 5), never by the scenario's
 * measures (the traffic goes to GET /health/live, so reservation measures are empty by design).
 */
function evaluateCalibration({ run, metrics, label, causes }) {
  const c = metrics?.validity?.calibration ?? null;
  const failed = c ? c.calibrationFailed === true : run.calibrationFailed !== false;
  // only the causes that do not come from the calibration rule itself make a calibration run INCONCLUSIVE
  const other = causes.filter((x) => !/CPU|calibration/i.test(x));
  const verdict = other.length ? 'INCONCLUSIVE' : failed ? 'CAL-FAIL' : 'CAL-PASS';
  const facts = c
    ? `cpuMax=${fmt(c.cpuMaxPct)}% (<= ${fmt(c.cpuLimitPct)}%) dropped=${fmt(c.dropped)} (== 0) requests=${fmt(c.requests)} (>= planned ${fmt(c.planned)})`
    : 'no calibration judgement in metrics.json';
  const lines = [`calibration | ${failed ? 'FAIL' : 'PASS'} | ${facts}${c?.reasons?.length ? ` | ${c.reasons.join('; ')}` : ''}`];
  lines.push(`${label} | ${verdict}${other.length ? ` (${other.join('; ')})` : ''} | ${facts}`);
  return { runId: label, verdict, lines, measures: [], causes: other, calibrationFailed: failed };
}

/** Evaluates a run folder (or the given objects). Returns { runId, verdict, lines, measures, causes }. */
export function evaluateRun({ dir, run, metrics, oracle, inconclusiveFiles, thresholds = readJson(THRESHOLDS_FILE) }) {
  if (dir) {
    run ??= readJson(path.join(dir, 'run.json'));
    metrics ??= readJson(path.join(dir, 'metrics.json'), {});
    oracle ??= readJson(path.join(dir, 'oracle.json'), null);
    inconclusiveFiles ??= readdirSync(dir).filter((f) => /^inconclusive-\d+\.txt$/.test(f));
  }
  inconclusiveFiles ??= [];
  const sid = String(run.scenario).toUpperCase();
  const label = `${String(run.runId ?? `${run.scenario}-${run.variant}-${run.phase}-r${run.rep}`)}`;
  const scenario = thresholds.scenarios[sid];
  const causes = inconclusiveCauses(thresholds, { run, metrics, oracle, inconclusiveFiles });
  if (isCalibrationPhase(run.phase)) return evaluateCalibration({ run, metrics, label, causes });

  if (!scenario) {
    // smoke (or any run without thresholds): REPORT, green = job exit 0, preflight OK, evidence, metrics
    const red = [];
    if (run.jobExit !== 0) red.push(`job exit ${run.jobExit}`);
    if (oracle?.preflight?.ok !== true) red.push('preflight not OK');
    if (!metrics || !Object.keys(metrics.measures ?? {}).length) red.push('metrics not computed');
    if (inconclusiveFiles.length) red.push('inconclusive task files');
    const values = Object.entries(metrics?.measures ?? {}).map(([k, v]) => `${k}=${fmt(v?.value ?? v)}`);
    const verdict = 'REPORT';
    const line = `${label} | ${verdict} | ${red.length ? `red: ${red.join(', ')}` : 'green'} | ${values.join(' ')}`;
    return { runId: label, verdict, green: red.length === 0, lines: [line], measures: [], causes };
  }

  const measures = Object.entries(scenario)
    .filter(([k, v]) => isMeasure(k, v))
    .map(([mid, def]) => evaluateMeasure(sid, mid, def, scenario, run.variant, metrics));
  const primary = measures.filter((m) => m.primary);
  let verdict;
  if (causes.length) verdict = 'INCONCLUSIVE';
  else if (reportOnlyVariant(scenario, run.variant) || !primary.length) verdict = 'REPORT';
  else if (primary.some((m) => m.status === 'FAIL')) verdict = 'FAIL';
  else if (primary.some((m) => m.status === 'missing')) verdict = 'INCOMPLETE';
  else verdict = 'PASS';
  const summary = measures
    .filter((m) => m.status !== 'n/a')
    .map((m) => `${m.id.split('.')[1]}=${m.value === undefined || m.value === null ? '-' : fmt(m.value)}${m.status === 'FAIL' ? '!' : ''}`)
    .join(' ');
  const warm = warmOpen(run) ? ' (warm open: cold start not verified, not a cold-start verdict)' : '';
  const line = `${label} | ${verdict}${causes.length ? ` (${causes.join('; ')})` : ''}${warm} | ${summary}`;
  return { runId: label, verdict, lines: [...measures.map((m) => m.text), line], measures, causes, warmOpen: !!warm };
}

/** Median over valid counted reps r1..r3 (an -x2 repeat replaces its INCONCLUSIVE rep). */
export function aggregate({ scenario: sidIn, variant, phase, evidence, thresholds = readJson(THRESHOLDS_FILE) }) {
  const sid = String(sidIn).toUpperCase();
  const scenario = thresholds.scenarios[sid];
  if (!scenario) throw new Error(`no scenario ${sid} in thresholds.json`);
  const prefix = `${sid}-${variant}-${phase}-r`.toLowerCase();
  const dirs = existsSync(evidence) ? readdirSync(evidence).filter((d) => d.startsWith(prefix) && !/-r0(-|$)/.test(d)) : [];
  const reps = dirs.map((d) => ({ dir: d, ...evaluateRun({ dir: path.join(evidence, d), thresholds }), metrics: readJson(path.join(evidence, d, 'metrics.json'), {}) }));
  const valid = reps.filter((r) => r.verdict !== 'INCONCLUSIVE');
  const lines = [];
  const results = [];
  for (const [mid, def] of Object.entries(scenario).filter(([k, v]) => isMeasure(k, v))) {
    const perRep = valid.map((r) => r.measures.find((m) => m.id === `${sid}.${mid}`));
    if (!perRep.length || perRep.every((m) => m?.status === 'n/a')) {
      lines.push(`${sid}.${mid} | n/a`);
      continue;
    }
    if (def.everyRep && perRep.some((m) => m?.status === 'FAIL')) {
      results.push({ mid, def, status: 'FAIL' });
      const failed = valid.filter((_, i) => perRep[i]?.status === 'FAIL').map((r) => r.dir);
      // Label only (W-11): the rule is unchanged; an everyRep measure fails the aggregate if ANY rep violates it.
      lines.push(`${sid}.${mid} | FAIL | violated on ${failed.length} of ${valid.length} rep(s): ${failed.join(', ')} (everyRep measure: any violating rep fails the aggregate)`);
      continue;
    }
    const values = perRep.map((m) => m?.value).filter((v) => typeof v === 'number');
    const agg = { measures: { [mid]: values.length ? median(values) : perRep[0]?.value } };
    const m = evaluateMeasure(sid, mid, def, scenario, variant, agg);
    results.push({ mid, def, status: m.status, primary: m.primary });
    lines.push(`${m.text.replace(' | ', ' | median: ').replace('median: ', '')} (median of ${values.length} rep(s))`);
  }
  const primary = results.filter((r) => r.def.verdict === true);
  let verdict;
  if (reportOnlyVariant(scenario, variant)) verdict = 'REPORT';
  else if (valid.length === 0) verdict = 'INCONCLUSIVE';
  else if (primary.some((r) => r.status === 'FAIL')) verdict = 'FAIL';
  else if (primary.some((r) => r.status === 'missing')) verdict = 'INCOMPLETE';
  else verdict = 'PASS';
  const note = valid.length < thresholds.validity.repsCounted ? ` (only ${valid.length} valid counted rep(s) of ${thresholds.validity.repsCounted}: exploratory)` : '';
  lines.push(`${sid}-${String(variant).toUpperCase()}-${phase} aggregate | ${verdict}${note} | reps: ${reps.map((r) => `${r.dir}=${r.verdict}`).join(', ')}`);
  return { verdict, lines };
}

// ---- self-test ----------------------------------------------------------------------------

function selftest() {
  const thresholds = readJson(THRESHOLDS_FILE);
  const root = mkdtempSync(path.join(os.tmpdir(), 'p4-verdict-'));
  const mk = (name, run, metrics, oracle = { preflight: { ok: true } }) => {
    const d = path.join(root, name);
    mkdirSync(d, { recursive: true });
    writeFileSync(path.join(d, 'run.json'), JSON.stringify({ runId: name, envCheck: { ok: true }, jobExit: 0, ...run }));
    writeFileSync(path.join(d, 'metrics.json'), JSON.stringify(metrics));
    writeFileSync(path.join(d, 'oracle.json'), JSON.stringify(oracle));
    return evaluateRun({ dir: d, thresholds });
  };
  const c1 = (rep, measures, cpu = 30, extra = {}) =>
    mk(`c1-p-base-r${rep}`, { scenario: 'c1', variant: 'P', phase: 'base', rep }, { measures, validity: { generatorCpuPct: cpu, ...extra } });
  const checks = [];
  const expect = (name, cond, detail) => checks.push({ name, ok: !!cond, detail });

  const pass = c1(1, { M1: 210, M2: 40, M3: 0, M4: 0, M5: 0, M6: 900 });
  expect('C1-P synthetic PASS', pass.verdict === 'PASS', pass.lines.at(-1));
  const fail = c1(2, { M1: 450, M3: 0, M4: 0 });
  expect('C1-P synthetic FAIL (M1 > threshold)', fail.verdict === 'FAIL', fail.lines.at(-1));
  const inc = c1(3, { M1: 210, M3: 0, M4: 0 }, 80);
  expect('CPU 80 % -> INCONCLUSIVE', inc.verdict === 'INCONCLUSIVE', inc.lines.at(-1));
  const dropped = mk('c1-n-base-r1', { scenario: 'c1', variant: 'N', phase: 'base', rep: 1 }, { measures: { M1: 120, M3: 0, M4: 0.02 }, validity: { generatorCpuPct: 40, droppedIterations: 37 } });
  expect('dropped iterations + CPU 40 % -> not INCONCLUSIVE', dropped.verdict !== 'INCONCLUSIVE', dropped.lines.at(-1));
  const k = mk('c1-k-base-r1', { scenario: 'c1', variant: 'K', phase: 'base', rep: 1 }, { measures: { M1: 5000, M3: 3, M4: 0.5 }, validity: { generatorCpuPct: 30 } });
  expect('C1-K never FAIL', k.verdict !== 'FAIL' && !k.lines.some((l) => / \| FAIL \| /.test(l)), k.lines.at(-1));
  const f = mk('c1-f-base-r1', { scenario: 'c1', variant: 'F', phase: 'base', rep: 1 }, { measures: { M1: 5000, M3: 3, M4: 0.5 }, validity: { generatorCpuPct: 30 } });
  expect('C1-F never FAIL', f.verdict !== 'FAIL' && !f.lines.some((l) => / \| FAIL \| /.test(l)), f.lines.at(-1));
  const c2a = mk('c2-a-base-r1', { scenario: 'c2', variant: 'A', phase: 'base', rep: 1 }, { measures: { R1: 0, R2: 12, R3: 2.1, R4: 0 }, validity: { generatorCpuPct: 20 } });
  const na = ['C2.R5', 'C2.R6'].every((id) => c2a.measures.find((m) => m.id === id)?.status === 'n/a');
  expect('C2-A prints n/a for R5 and R6', na && c2a.verdict === 'PASS', c2a.lines.filter((l) => /R5|R6/.test(l)).join(' / '));
  const c3 = mk('c3-base-base-r1', { scenario: 'c3', variant: 'BASE', phase: 'base', rep: 1, cooldownVerified: false }, { measures: { S1: 800, S2: 0, S3: 0, S4: 10, S5: 30, S6: 0 }, validity: { generatorCpuPct: 20 } });
  expect('C3 cooldownVerified false -> INCONCLUSIVE', c3.verdict === 'INCONCLUSIVE', c3.lines.at(-1));
  const pre = mk('c1-p-base-r4', { scenario: 'c1', variant: 'P', phase: 'base', rep: 4 }, { measures: { M1: 1, M3: 0, M4: 0 } }, { preflight: { ok: false, causes: ['x'] } });
  expect('preflight failed -> INCONCLUSIVE', pre.verdict === 'INCONCLUSIVE', pre.lines.at(-1));
  const smoke = mk('smoke-x-base-r0', { scenario: 'smoke', variant: 'x', phase: 'base', rep: 0 }, { measures: { requests: 150, error_ratio: 0, p95_ms: 40 } });
  expect('smoke -> REPORT green', smoke.verdict === 'REPORT' && smoke.green, smoke.lines[0]);
  // brief 69: calibration judged by its own rule; C1-F warm open; M1 null (coverage) -> INCOMPLETE
  const calOk = { cpuMaxPct: 45, cpuLimitPct: thresholds.validity.generatorCpuMaxPct, dropped: 0, requests: 2000, planned: 2000, reasons: [], calibrationFailed: false };
  const cal = mk('c1-p-cal-r0', { scenario: 'c1', variant: 'P', phase: 'cal', rep: 0 }, { measures: { M1: null, M6: null, M3: 0, M4: 0 }, validity: { generatorCpuPct: 45, calibration: calOk, calibrationFailed: false } });
  expect('calibration run with empty reservation measures -> CAL-PASS (not INCOMPLETE)', cal.verdict === 'CAL-PASS', cal.lines.at(-1));
  const calBad = mk('c1-p-cal-r1', { scenario: 'c1', variant: 'P', phase: 'cal', rep: 1 }, { measures: {}, validity: { generatorCpuPct: 80, calibration: { ...calOk, cpuMaxPct: 80, calibrationFailed: true, reasons: ['cpu'] }, calibrationFailed: true } });
  expect('calibration CPU 80 % -> CAL-FAIL', calBad.verdict === 'CAL-FAIL', calBad.lines.at(-1));
  const calNone = mk('c1-p-cal-r2', { scenario: 'c1', variant: 'P', phase: 'cal', rep: 2 }, { measures: {}, validity: { generatorCpuPct: 10 } });
  expect('calibration without a judgement -> CAL-FAIL', calNone.verdict === 'CAL-FAIL', calNone.lines.at(-1));
  const fWarm = mk('c1-f-base-r2', { scenario: 'c1', variant: 'F', phase: 'base', rep: 2, cooldownVerified: false }, { measures: { M1: 900, M3: 0, M4: 0 }, validity: { generatorCpuPct: 30 } });
  expect('C1-F cooldownVerified false -> REPORT warm open (not INCONCLUSIVE)', fWarm.verdict === 'REPORT' && fWarm.warmOpen, fWarm.lines.at(-1));
  const cov = mk('c1-n-base-r9', { scenario: 'c1', variant: 'N', phase: 'base', rep: 9 }, { measures: { M1: null, M3: 0, M4: 0 }, validity: { generatorCpuPct: 30 } });
  expect('M1 null (coverage guard) -> INCOMPLETE', cov.verdict === 'INCOMPLETE', cov.lines.at(-1));
  const agg = aggregate({ scenario: 'C1', variant: 'P', phase: 'base', evidence: root, thresholds });
  expect('aggregate C1-P runs (r1 PASS, r2 FAIL, r3 INCONCLUSIVE excluded)', agg.lines.length > 1, agg.lines.at(-1));

  rmSync(root, { recursive: true, force: true });
  for (const c of checks) console.log(`${c.ok ? 'ok  ' : 'FAIL'} ${c.name}\n       ${c.detail}`);
  const ok = checks.every((c) => c.ok);
  console.log(`verdict selftest: ${checks.filter((c) => c.ok).length}/${checks.length} ${ok ? 'passed' : 'FAILED'}`);
  process.exit(ok ? 0 : 1);
}

// ---- CLI ----------------------------------------------------------------------------------

function main(argv) {
  const opt = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--selftest') opt.selftest = true;
    else if (a.startsWith('--')) opt[a.slice(2)] = argv[++i];
  }
  if (opt.selftest) return selftest();
  if (opt.run) {
    const res = evaluateRun({ dir: opt.run });
    writeFileSync(path.join(opt.run, 'verdict.txt'), `${res.lines.join('\n')}\n`);
    console.log(res.lines.at(-1));
    return;
  }
  if (opt.aggregate) {
    const res = aggregate({ scenario: opt.aggregate, variant: opt.variant, phase: opt.phase ?? 'base', evidence: opt.evidence ?? path.join(P4_DIR, 'evidence') });
    console.log(res.lines.join('\n'));
    return;
  }
  console.error('usage: verdict.mjs --run <evidence dir> | --aggregate C1 --variant P --phase base [--evidence dir] | --selftest');
  process.exit(2);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));
