#!/usr/bin/env node
// P2 (payment fault) phase driver. It never switches the fault mode: it prints "NOW RUN: make fault
// MODE=<x>", polls the OBSERVED mode with p3-check (read-only gcloud) and, when it matches, runs that
// step's tests. Order (HALF_OPEN risk: a breaker left open by `timeout` re-opens after one failure):
//   1 timeout -> @F3-timeout
//   2 none    -> @F3-recover with P3_FAULT_RECOVERED_FROM=timeout (closes the breaker)
//   3 error   -> TC-F3-07 FIRST (P3_ERROR_PHASE_FRESH=1), then the other @F3-error tests;
//                then the PSP journal export for the series and the FR-16 verdict (psp-journal.mjs)
//   4 none    -> done
// Tests run from a worktree that merges quality/p3 with the members' unmerged F3 branch (local only,
// never pushed). Reports: quality/reports/p3/p2-<timestamp>/<step>/.
//
//   node quality/p3/tools/p2-run.mjs --dry-run                 # print the plan, touch nothing
//   node quality/p3/tools/p2-run.mjs --prepare                 # create/refresh the worktree
//   node quality/p3/tools/p2-run.mjs [--ns official] [--from timeout|recover|error|done]
//        [--declare-fresh] [--poll-ms 20000] [--step-timeout-min 20] [--worktree <path>]
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../../..');
const MAIN_REPORTS = path.join(REPO, 'quality/reports/p3');
const MERGE_BRANCHES = ['origin/quality/p3-cristian'];
const BASE_BRANCH = 'origin/quality/p3';
const CONFIG = 'quality/p3/system-tests/playwright.config.ts';

const STEPS = [
  {
    id: 'timeout',
    mode: 'timeout',
    runs: [{ name: 'f3-timeout', grep: '@F3-timeout', env: { P3_FAULT: 'timeout' } }],
  },
  {
    id: 'recover',
    mode: 'none',
    runs: [
      {
        name: 'f3-recover',
        grep: '@F3-recover',
        env: { P3_FAULT: 'none', P3_FAULT_RECOVERED_FROM: 'timeout' },
      },
    ],
  },
  {
    id: 'error',
    mode: 'error',
    runs: [
      {
        name: 'tc-f3-07',
        grep: 'TC-F3-07',
        env: { P3_FAULT: 'error' },
        fresh: true,
      },
      { name: 'f3-error', grep: '@F3-error', grepInvert: 'TC-F3-07', env: { P3_FAULT: 'error' } },
    ],
    journal: true,
  },
  { id: 'done', mode: 'none', runs: [] },
];

function parseArgs(argv) {
  const o = {
    ns: 'official',
    worktree: path.resolve(REPO, '../aforo-wt-p2'),
    dryRun: false,
    prepare: false,
    from: 'timeout',
    declareFresh: false,
    pollMs: 20_000,
    stepTimeoutMin: 20,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`${a} needs a value`);
      return argv[++i];
    };
    if (a === '--ns') o.ns = next();
    else if (a === '--worktree') o.worktree = path.resolve(next());
    else if (a === '--dry-run') o.dryRun = true;
    else if (a === '--prepare') o.prepare = true;
    else if (a === '--from') o.from = next();
    else if (a === '--declare-fresh') o.declareFresh = true;
    else if (a === '--poll-ms') o.pollMs = Number(next());
    else if (a === '--step-timeout-min') o.stepTimeoutMin = Number(next());
    else throw new Error(`Unknown argument ${a}`);
  }
  if (!STEPS.some((s) => s.id === o.from))
    throw new Error(`--from must be one of ${STEPS.map((s) => s.id).join('|')}`);
  if (o.ns === 'base') throw new Error('P2 pays: never in namespace base (RUNBOOK rule)');
  return o;
}

const stamp = () =>
  new Date()
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d+Z$/, 'Z');
const log = (msg) => console.log(`[p2 ${new Date().toISOString().slice(11, 19)}Z] ${msg}`);
const git = (args, cwd = REPO) => spawnSync('git', args, { cwd, encoding: 'utf8' });
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---- worktree ---------------------------------------------------------------------------------

function worktreeState(wt) {
  if (!existsSync(path.join(wt, '.git'))) return { ok: false, why: `no worktree at ${wt}` };
  const missing = [BASE_BRANCH, ...MERGE_BRANCHES].filter(
    (ref) => git(['merge-base', '--is-ancestor', ref, 'HEAD'], wt).status !== 0,
  );
  const head = git(['rev-parse', '--short', 'HEAD'], wt).stdout.trim();
  return missing.length
    ? { ok: false, why: `worktree ${wt} (${head}) lacks ${missing.join(', ')}: run --prepare` }
    : {
        ok: true,
        why: `worktree ${wt} at ${head} contains ${[BASE_BRANCH, ...MERGE_BRANCHES].join(' + ')}`,
      };
}

function prepare(wt) {
  const run = (args, cwd) => {
    const r = git(args, cwd);
    if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr.trim()}`);
    return r.stdout.trim();
  };
  run(['fetch', '-q', 'origin']);
  if (!existsSync(path.join(wt, '.git'))) run(['worktree', 'add', '--detach', wt, BASE_BRANCH]);
  else {
    if (run(['status', '--porcelain', '--untracked-files=no'], wt))
      throw new Error(`${wt} has uncommitted changes: not touching it`);
    run(['checkout', '-q', '--detach', BASE_BRANCH], wt);
  }
  for (const ref of MERGE_BRANCHES)
    run(['merge', '-q', '--no-edit', '-m', `local P2 merge of ${ref} (never pushed)`, ref], wt);
  const nm = path.join(wt, 'node_modules');
  if (!existsSync(nm)) symlinkSync(path.join(REPO, 'node_modules'), nm);
  log(worktreeState(wt).why);
}

// ---- fault mode -------------------------------------------------------------------------------

function observeFault(o, dir) {
  const r = spawnSync('node', ['quality/p3/tools/p3-check.mjs', '--ns', o.ns], {
    cwd: o.worktree,
    encoding: 'utf8',
  });
  writeFileSync(path.join(dir, 'p3-check.txt'), `${r.stdout}\n${r.stderr}`);
  const mode = /^P3_FAULT_OBSERVED=(\w+)/m.exec(r.stdout ?? '')?.[1];
  return { mode, ok: r.status === 0 };
}

async function waitForMode(o, step, dir) {
  console.log(`\n==> NOW RUN: make fault MODE=${step.mode} && make p3-check RUN=${o.ns}\n`);
  const deadline = Date.now() + o.stepTimeoutMin * 60_000;
  for (;;) {
    const { mode, ok } = observeFault(o, dir);
    if (mode === step.mode && ok) {
      log(`observed fault mode ${mode}, p3-check OK: running step ${step.id}`);
      return mode;
    }
    log(
      `waiting for ${step.mode}: observed ${mode ?? 'unknown'}, p3-check ${ok ? 'OK' : 'FAILED'} (see ${path.relative(REPO, dir)}/p3-check.txt)`,
    );
    if (Date.now() > deadline)
      throw new Error(
        `step ${step.id}: fault mode ${step.mode} not observed in ${o.stepTimeoutMin} min`,
      );
    await pause(o.pollMs);
  }
}

// ---- tests ------------------------------------------------------------------------------------

function playwrightArgs(run) {
  const args = ['playwright', 'test', '-c', CONFIG, '--project=main', '--grep', run.grep];
  if (run.grepInvert) args.push('--grep-invert', run.grepInvert);
  return args;
}

function runEnv(o, run, observed, fresh) {
  return {
    P3_NS: o.ns,
    P3_FAULT_OBSERVED: observed,
    ...run.env,
    ...(run.fresh && fresh ? { P3_ERROR_PHASE_FRESH: '1' } : {}),
  };
}

/** Status of the first test whose title starts with tcId in a Playwright JSON report. */
function statusOf(resultsFile, tcId) {
  if (!existsSync(resultsFile)) return undefined;
  const walk = (suite) => {
    for (const spec of suite.specs ?? [])
      if (spec.title.startsWith(tcId)) return spec.tests?.[0]?.results?.at(-1)?.status;
    for (const child of suite.suites ?? []) {
      const s = walk(child);
      if (s) return s;
    }
    return undefined;
  };
  return walk(JSON.parse(readFileSync(resultsFile, 'utf8')));
}

function runTests(o, run, env, dir) {
  const out = path.join(dir, run.name);
  mkdirSync(out, { recursive: true });
  // TC-F3-07 writes its attempts straight into this run's folder (never a stale copy).
  if (run.fresh) env = { ...env, P3_F3_07_ATTEMPTS: path.join(out, 'f3-07-attempts.json') };
  log(
    `npx ${playwrightArgs(run).join(' ')}  [${Object.entries(env)
      .map(([k, v]) => `${k}=${v}`)
      .join(' ')}]`,
  );
  const r = spawnSync('npx', playwrightArgs(run), {
    cwd: o.worktree,
    env: { ...process.env, ...env },
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  });
  writeFileSync(path.join(out, 'console.txt'), `${r.stdout}\n${r.stderr}`);
  console.log((r.stdout ?? '').trimEnd().split('\n').slice(-15).join('\n'));
  const reports = path.join(o.worktree, 'quality/reports/p3');
  for (const f of ['results.json', 'traceability.md', 'traceability.json'])
    if (existsSync(path.join(reports, f))) cpSync(path.join(reports, f), path.join(out, f));
  if (existsSync(path.join(reports, 'html')))
    cpSync(path.join(reports, 'html'), path.join(out, 'html'), { recursive: true });
  log(`${run.name}: playwright exit ${r.status}; reports in ${path.relative(REPO, out)}`);
  return out;
}

async function exportJournal(attempts, dir) {
  // Cloud Logging ingests with some lag: export until two reads agree (at most 4 reads).
  let previous = -1;
  for (let i = 0; i < 4; i++) {
    const r = spawnSync(
      'node',
      [
        path.join(HERE, 'psp-journal.mjs'),
        '--export',
        '--attempts',
        attempts,
        '--out',
        path.join(dir, 'psp-journal.json'),
        '--verdict-out',
        path.join(dir, 'fr16-journal.json'),
      ],
      { encoding: 'utf8' },
    );
    writeFileSync(path.join(dir, 'psp-journal.txt'), `${r.stdout}\n${r.stderr}`);
    const count = Number(/exported (\d+)/.exec(r.stdout ?? '')?.[1] ?? -1);
    if (r.status !== 0) log(`journal export failed: ${(r.stderr || '').split('\n')[0]}`);
    if (count >= 0 && count === previous) break;
    previous = count;
    await pause(15_000);
  }
  console.log(readFileSync(path.join(dir, 'psp-journal.txt'), 'utf8'));
  for (const f of ['psp-journal.json', 'fr16-journal.json', 'f3-07-attempts.json']) {
    const src = path.join(dir, f);
    if (existsSync(src)) cpSync(src, path.join(MAIN_REPORTS, f));
  }
}

// ---- plan / run -------------------------------------------------------------------------------

function printPlan(o, runDir) {
  console.log(`P2 plan (namespace ${o.ns}; reports ${path.relative(REPO, runDir)}/)`);
  console.log(`  ${worktreeState(o.worktree).why}`);
  let n = 0;
  for (const step of STEPS.slice(STEPS.findIndex((s) => s.id === o.from))) {
    console.log(
      `\n  ${++n}. [${step.id}] print "NOW RUN: make fault MODE=${step.mode}"; poll p3-check --ns ${o.ns} every ${o.pollMs / 1000}s until FAULT_MODE=${step.mode} and the check is OK (timeout ${o.stepTimeoutMin} min)`,
    );
    for (const run of step.runs) {
      const fresh = run.fresh
        ? o.declareFresh || o.from !== 'error'
          ? ' (P3_ERROR_PHASE_FRESH=1 if TC-F3-06 passed in step recover, or --declare-fresh)'
          : ' (no recover step in this run and no --declare-fresh: TC-F3-07 will be INCONCLUSIVE)'
        : '';
      console.log(`     run ${run.name}: npx ${playwrightArgs(run).join(' ')}`);
      console.log(
        `         env ${Object.entries(runEnv(o, run, step.mode, false))
          .map(([k, v]) => `${k}=${v}`)
          .join(' ')}${fresh}`,
      );
    }
    if (step.journal)
      console.log(
        '     journal: psp-journal.mjs --export --attempts <step>/tc-f3-07/f3-07-attempts.json (window = series ± 1 min) -> psp-journal.json + fr16-journal.json (FR-16 verdict); copied to quality/reports/p3/',
      );
    if (step.runs.length === 0)
      console.log('     no tests: P2 done (leave the fault mode at none)');
  }
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  if (o.prepare) return prepare(o.worktree);
  const runDir = path.join(MAIN_REPORTS, `p2-${stamp()}`);
  if (o.dryRun) return printPlan(o, runDir);

  const wt = worktreeState(o.worktree);
  if (!wt.ok) throw new Error(wt.why);
  mkdirSync(runDir, { recursive: true });
  printPlan(o, runDir);
  const summary = { ns: o.ns, worktree: wt.why, startedAt: new Date().toISOString(), steps: [] };
  let fresh = o.declareFresh;
  for (const step of STEPS.slice(STEPS.findIndex((s) => s.id === o.from))) {
    const dir = path.join(runDir, step.id);
    mkdirSync(dir, { recursive: true });
    const observed = await waitForMode(o, step, dir);
    const record = { id: step.id, mode: observed, observedAt: new Date().toISOString(), runs: [] };
    for (const run of step.runs) {
      if (run.fresh && !fresh)
        log(
          'WARNING: breaker not known to be closed (TC-F3-06 did not pass): TC-F3-07 will be INCONCLUSIVE',
        );
      const out = runTests(o, run, runEnv(o, run, observed, fresh), dir);
      record.runs.push({ name: run.name, reports: path.relative(REPO, out) });
      if (step.id === 'recover')
        fresh = fresh || statusOf(path.join(out, 'results.json'), 'TC-F3-06') === 'passed';
      if (run.fresh) fresh = false; // only the first test of the error phase is fresh
    }
    if (step.journal) {
      const attempts = path.join(dir, 'tc-f3-07', 'f3-07-attempts.json');
      if (existsSync(attempts)) await exportJournal(attempts, dir);
      else log('no f3-07-attempts.json (TC-F3-07 did not run its series): no journal export');
    }
    record.finishedAt = new Date().toISOString();
    summary.steps.push(record);
    writeFileSync(path.join(runDir, 'p2-summary.json'), `${JSON.stringify(summary, null, 2)}\n`);
  }
  log(`P2 done. Reports: ${path.relative(REPO, runDir)}/ (p2-summary.json)`);
}

main().catch((error) => {
  console.error(`p2-run: ${error.message}`);
  process.exit(2);
});
