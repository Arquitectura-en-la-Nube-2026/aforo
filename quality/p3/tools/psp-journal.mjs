#!/usr/bin/env node
// FR-16 semi-automatic oracle: the request journal of the mock PSP (the external substitute, like
// Lab 3's WireMock journal) against the attempts TC-F3-07 recorded. Nothing is read from orders.
//
//   Export (read-only gcloud logging read of aforo-mock-payment-gateway, route POST /payments):
//     node quality/p3/tools/psp-journal.mjs --export --since <iso> --until <iso> [--out <file>]
//     node quality/p3/tools/psp-journal.mjs --export --attempts <file> [--out <file>]   # window = attempts ± 1 min
//   Verdict (files only, no gcloud):
//     node quality/p3/tools/psp-journal.mjs --journal <file> --attempts <file> [--verdict-out <file>]
//   Both: --export --attempts <file> also computes the verdict.
//
// Journal format: the JSON array of `gcloud logging read --format=json`. Fields used per entry:
// jsonPayload.route ("POST /payments"), jsonPayload.correlationId, jsonPayload.status, timestamp.
// Matching: by correlationId (orders forwards X-Correlation-Id to the mock; confirmed on dev with
// TC-F3-01 runs). Fallback (plan B) when no attempt matches any entry: each entry inside the series
// (± SKEW_MS) is assigned to the attempt whose [startedAt, finishedAt] is nearest to its timestamp
// (the attempts run one by one; the clocks are the runner's and Cloud Logging's).
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPORTS = path.resolve(HERE, '../../reports/p3');
const PROJECT = process.env.PROJECT || 'aforo-teamf';
const SERVICE = 'aforo-mock-payment-gateway';
const ROUTE = 'POST /payments';
/** FR-16 (D-18): the circuit opens after N = 5 failures, counted as calls ([A] partial). */
const N_EXPECTED = 5;
const WINDOW_MARGIN_MS = 60_000;
const SKEW_MS = 2_000;

function parseArgs(argv) {
  const o = {
    export: false,
    since: undefined,
    until: undefined,
    out: path.join(REPORTS, 'psp-journal.json'),
    journal: undefined,
    attempts: undefined,
    verdictOut: path.join(REPORTS, 'fr16-journal.json'),
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`${a} needs a value`);
      return argv[++i];
    };
    if (a === '--export') o.export = true;
    else if (a === '--since') o.since = next();
    else if (a === '--until') o.until = next();
    else if (a === '--out') o.out = path.resolve(next());
    else if (a === '--journal') o.journal = path.resolve(next());
    else if (a === '--attempts') o.attempts = path.resolve(next());
    else if (a === '--verdict-out') o.verdictOut = path.resolve(next());
    else throw new Error(`Unknown argument ${a}`);
  }
  if (!o.export && !(o.journal && o.attempts))
    throw new Error(
      'usage: psp-journal.mjs --export (--since <iso> --until <iso> | --attempts <file>) [--out <file>]\n' +
        '       psp-journal.mjs --journal <file> --attempts <file> [--verdict-out <file>]',
    );
  return o;
}

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
const iso = (ms) => new Date(ms).toISOString();
const ms = (s, what) => {
  const t = Date.parse(s);
  if (Number.isNaN(t)) throw new Error(`${what}: not an ISO-8601 time (${s})`);
  return t;
};

/** Attempts file of TC-F3-07: { attempts: [{k, correlationId, status, startedAt, finishedAt}] } or the array. */
function loadAttempts(file) {
  const raw = readJson(file);
  const attempts = Array.isArray(raw) ? raw : raw.attempts;
  if (!Array.isArray(attempts)) throw new Error(`${file}: no attempts array`);
  return attempts.slice().sort((a, b) => a.k - b.k);
}

// ---- export -----------------------------------------------------------------------------------

function exportJournal(sinceIso, untilIso, out) {
  const filter = [
    'resource.type="cloud_run_revision"',
    `resource.labels.service_name="${SERVICE}"`,
    `jsonPayload.route="${ROUTE}"`,
    `timestamp>="${sinceIso}"`,
    `timestamp<="${untilIso}"`,
  ].join(' AND ');
  // Read-only: roles/viewer (or logging.viewer) is enough.
  const stdout = execFileSync(
    'gcloud',
    [
      'logging',
      'read',
      filter,
      '--project',
      PROJECT,
      '--order=asc',
      '--limit=10000',
      '--format=json',
    ],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 },
  );
  const entries = JSON.parse(stdout || '[]');
  mkdirSync(path.dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(entries, null, 2)}\n`);
  console.log(
    `psp-journal: exported ${entries.length} ${ROUTE} entries of ${SERVICE} [${sinceIso}, ${untilIso}] -> ${out}`,
  );
  return entries;
}

// ---- verdict ----------------------------------------------------------------------------------

function calls(entries) {
  return entries
    .filter((e) => e?.jsonPayload?.route === ROUTE)
    .map((e) => ({
      correlationId: e.jsonPayload.correlationId ?? null,
      status: e.jsonPayload.status ?? null,
      at: ms(e.timestamp, 'journal timestamp'),
    }))
    .sort((a, b) => a.at - b.at);
}

export function verdictOf(entries, attempts) {
  const all = calls(entries);
  const reasons = [];
  if (attempts.length === 0)
    return {
      verdict: 'INCONCLUSIVE',
      observedN: undefined,
      note: 'no attempts recorded',
      rows: [],
    };

  const ids = new Set(attempts.map((a) => a.correlationId));
  const matched = all.filter((c) => ids.has(c.correlationId));
  const mode = matched.length > 0 ? 'correlationId' : 'time-window';
  const first = ms(attempts[0].startedAt, 'startedAt') - SKEW_MS;
  const last = ms(attempts.at(-1).finishedAt, 'finishedAt') + SKEW_MS;
  // Plan B: each call inside the series goes to exactly one attempt, the one whose
  // [startedAt, finishedAt] is nearest to its timestamp (0 when inside).
  const spans = attempts.map((a) => [ms(a.startedAt, 'startedAt'), ms(a.finishedAt, 'finishedAt')]);
  const nearest = (at) => {
    let best = 0;
    let bestDist = Infinity;
    spans.forEach(([lo, hi], i) => {
      const dist = at < lo ? lo - at : at > hi ? at - hi : 0;
      if (dist < bestDist) [best, bestDist] = [i, dist];
    });
    return best;
  };
  const rows = attempts.map((a, i) => {
    const mine =
      mode === 'correlationId'
        ? all.filter((c) => c.correlationId === a.correlationId)
        : all.filter((c) => c.at >= first && c.at <= last && nearest(c.at) === i);
    return {
      k: a.k,
      correlationId: a.correlationId,
      status: a.status,
      latencyMs: a.latencyMs,
      calls: mine.length,
      providerStatuses: [...new Set(mine.map((c) => c.status))],
    };
  });
  const inSeries = all.filter((c) => c.at >= first && c.at <= last);
  const foreign =
    mode === 'correlationId' ? inSeries.filter((c) => !ids.has(c.correlationId)).length : 0;
  if (mode === 'time-window')
    reasons.push(
      'plan B: no attempt correlationId found in the journal; calls assigned by time window',
    );
  if (foreign > 0)
    reasons.push(
      `${foreign} other ${ROUTE} call(s) during the series (another client paid: frozen-window breach?)`,
    );

  const done = (verdict, observedN, why) => ({
    verdict,
    observedN,
    mode,
    note: [why, ...reasons].filter(Boolean).join('; '),
    rows,
    totalCallsInSeries: inSeries.length,
  });

  if (all.length === 0)
    return done(
      'INCONCLUSIVE',
      undefined,
      'journal has no POST /payments entries (export window wrong, logs not ingested yet, or breaker open from the start)',
    );
  const nonError = rows.filter((r) => r.providerStatuses.some((s) => s !== 503));
  if (nonError.length > 0)
    return done(
      'INCONCLUSIVE',
      undefined,
      `PSP answered other than 503 for attempt(s) ${nonError.map((r) => r.k).join(', ')}: fault mode was not error`,
    );
  if (rows[0].calls === 0)
    return done(
      'INCONCLUSIVE',
      undefined,
      'attempt 1 did not reach the PSP: the breaker was already open (not a fresh error phase)',
    );
  // k = first attempt from which no attempt reaches the PSP.
  let k = rows.length;
  while (k > 0 && rows[k - 1].calls === 0) k--;
  const failFastFrom = k + 1;
  if (failFastFrom > rows.length)
    return done(
      'FAIL',
      rows.reduce((s, r) => s + r.calls, 0),
      `calls never stopped: attempt ${rows.length} still reached the PSP (${rows.at(-1).calls} call(s))`,
    );
  const observedN = rows.slice(0, k).reduce((s, r) => s + r.calls, 0);
  const shape = `${observedN} call(s) over attempts 1..${k}; attempts ${failFastFrom}..${rows.length} answered without calling the PSP`;
  if (observedN === 1 && k === 1)
    return done(
      'INCONCLUSIVE',
      observedN,
      `${shape}: HALF_OPEN signature (breaker re-opened after one call; run TC-F3-07 first after a recovery to none)`,
    );
  if (observedN === N_EXPECTED) return done('PASS', observedN, shape);
  const byAttempts =
    k === N_EXPECTED ? ` (${k} attempts = N: the breaker may count attempts, not calls)` : '';
  return done(
    'FAIL',
    observedN,
    `${shape}; FR-16 expects N = ${N_EXPECTED} calls${byAttempts} (requirement question, §7.2)`,
  );
}

function report(result, out) {
  console.log('\n  k  calls  provider  client  latency  correlationId');
  for (const r of result.rows)
    console.log(
      `${String(r.k).padStart(3)}  ${String(r.calls).padStart(5)}  ${(r.providerStatuses.join(',') || '-').padEnd(8)}  ${String(r.status).padEnd(6)}  ${String(r.latencyMs ?? '').padStart(5)}ms  ${r.correlationId}`,
    );
  console.log(
    `\nFR-16 (${result.mode ?? 'n/a'}): ${result.verdict}${result.observedN !== undefined ? ` N=${result.observedN}` : ''} — ${result.note}`,
  );
  mkdirSync(path.dirname(out), { recursive: true });
  writeFileSync(
    out,
    `${JSON.stringify({ verdict: result.verdict, observedN: result.observedN, note: result.note, mode: result.mode, rows: result.rows }, null, 2)}\n`,
  );
  console.log(`psp-journal: verdict -> ${out}`);
}

function main() {
  const o = parseArgs(process.argv.slice(2));
  const attempts = o.attempts ? loadAttempts(o.attempts) : undefined;
  let entries;
  if (o.export) {
    let since = o.since;
    let until = o.until;
    if ((!since || !until) && attempts?.length) {
      since ??= iso(ms(attempts[0].startedAt, 'startedAt') - WINDOW_MARGIN_MS);
      until ??= iso(ms(attempts.at(-1).finishedAt, 'finishedAt') + WINDOW_MARGIN_MS);
    }
    if (!since || !until) throw new Error('--export needs --since and --until, or --attempts');
    entries = exportJournal(iso(ms(since, '--since')), iso(ms(until, '--until')), o.out);
  } else {
    entries = readJson(o.journal);
    if (!Array.isArray(entries)) throw new Error(`${o.journal}: not a JSON array of log entries`);
  }
  if (attempts) report(verdictOf(entries, attempts), o.verdictOut);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(`psp-journal: ${String(error.stderr || error.message).split('\n')[0]}`);
    process.exit(2);
  }
}
