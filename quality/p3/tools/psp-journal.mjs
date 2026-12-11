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
//   Options for the verdict: --window forces plan B (time window) even when correlationIds match;
//   --expected-n <n> overrides FR-16's N = 5.
//
// Journal format: the JSON array of `gcloud logging read --format=json`. Fields used per entry:
// jsonPayload.route ("POST /payments"), jsonPayload.correlationId, jsonPayload.status, timestamp.
// Matching: by correlationId (orders forwards X-Correlation-Id to the mock; confirmed on dev with
// TC-F3-01 runs). Fallback (plan B) when no attempt matches any entry: each entry inside the series
// (± SKEW_MS) is assigned to the attempt whose [startedAt, finishedAt] is nearest to its timestamp
// (the attempts run one by one; the clocks are the runner's and Cloud Logging's).
// An attempt may carry a single `at` instead of startedAt/finishedAt (format of Daniel's PR #72
// version); entries of another Cloud Run service are ignored when the journal was exported by hand.
// Integrated from Daniel's version (PR #72): `at` attempts, service filter, nanosecond timestamps,
// --window, --expected-n, the client-status check and the calls-per-attempt note.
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
const N_DEFAULT = 5;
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
    window: false,
    expectedN: N_DEFAULT,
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
    else if (a === '--window') o.window = true;
    else if (a === '--expected-n') o.expectedN = Number(next());
    else throw new Error(`Unknown argument ${a}`);
  }
  if (!Number.isInteger(o.expectedN) || o.expectedN < 1)
    throw new Error('--expected-n must be a positive integer');
  if (!o.export && !(o.journal && o.attempts))
    throw new Error(
      'usage: psp-journal.mjs --export (--since <iso> --until <iso> | --attempts <file>) [--out <file>]\n' +
        '       psp-journal.mjs --journal <file> --attempts <file> [--verdict-out <file>] [--window] [--expected-n 5]',
    );
  return o;
}

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
const iso = (ms) => new Date(ms).toISOString();
// gcloud emits up to nanoseconds; only milliseconds are kept (Date.parse is only specified up to ms).
const ms = (s, what) => {
  const t = typeof s === 'string' ? Date.parse(s.replace(/(\.\d{3})\d+/, '$1')) : Number.NaN;
  if (Number.isNaN(t)) throw new Error(`${what}: not an ISO-8601 time (${s})`);
  return t;
};

/**
 * Attempts file of TC-F3-07: { attempts: [{k, correlationId, status, startedAt, finishedAt}] } or the
 * array. A single `at` stands for both startedAt and finishedAt.
 */
function loadAttempts(file) {
  const raw = readJson(file);
  const attempts = Array.isArray(raw) ? raw : raw?.attempts;
  if (!Array.isArray(attempts)) throw new Error(`${file}: no attempts array`);
  return attempts
    .map((a, i) => {
      const startedAt = a?.startedAt ?? a?.at;
      const finishedAt = a?.finishedAt ?? a?.at;
      if (typeof a?.correlationId !== 'string')
        throw new Error(`${file}: attempt #${i + 1} has no correlationId`);
      ms(startedAt, `attempt #${i + 1} startedAt/at`);
      ms(finishedAt, `attempt #${i + 1} finishedAt/at`);
      return { ...a, k: a.k ?? i + 1, startedAt, finishedAt };
    })
    .sort((a, b) => a.k - b.k);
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
    .filter((e) => {
      const service = e?.resource?.labels?.service_name;
      return service === undefined || service === SERVICE;
    })
    .map((e) => ({
      correlationId: e.jsonPayload.correlationId ?? null,
      status: e.jsonPayload.status ?? null,
      at: ms(e.timestamp, 'journal timestamp'),
    }))
    .sort((a, b) => a.at - b.at);
}

export function verdictOf(entries, attempts, { window = false, expectedN = N_DEFAULT } = {}) {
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
  const mode = matched.length > 0 && !window ? 'correlationId' : 'time-window';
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
      window
        ? 'plan B (--window): calls assigned by time window'
        : 'plan B: no attempt correlationId found in the journal; calls assigned by time window',
    );
  if (foreign > 0)
    reasons.push(
      `${foreign} other ${ROUTE} call(s) during the series (another client paid: frozen-window breach?)`,
    );

  const done = (verdict, observedN, why, extra = {}) => ({
    verdict,
    observedN,
    mode,
    expectedN,
    note: [why, ...reasons].filter(Boolean).join('; '),
    ...extra,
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
  // Every attempt, before and after the breaker opens, must answer 503 (orders.yaml
  // createPaymentIntent 503 PAYMENT_UNAVAILABLE): a client status other than 503 is a failure.
  const non503 = rows.filter((r) => r.status !== 503);
  if (non503.length > 0)
    return done(
      'FAIL',
      undefined,
      `attempt(s) ${non503.map((r) => `${r.k}=${r.status}`).join(', ')} did not answer 503 to the client`,
    );
  // k = first attempt from which no attempt reaches the PSP.
  let k = rows.length;
  while (k > 0 && rows[k - 1].calls === 0) k--;
  const failFastFrom = k + 1;
  const opened = {
    openedAtAttempt: failFastFrom <= rows.length ? failFastFrom : null,
    attemptsBeforeOpen: k,
  };
  if (failFastFrom > rows.length)
    return done(
      'FAIL',
      rows.reduce((s, r) => s + r.calls, 0),
      `calls never stopped: attempt ${rows.length} still reached the PSP (${rows.at(-1).calls} call(s))`,
      opened,
    );
  const observedN = rows.slice(0, k).reduce((s, r) => s + r.calls, 0);
  const shape = `${observedN} call(s) over attempts 1..${k}; attempts ${failFastFrom}..${rows.length} answered without calling the PSP`;
  if (observedN === 1 && k === 1)
    return done(
      'INCONCLUSIVE',
      observedN,
      `${shape}: HALF_OPEN signature (breaker re-opened after one call; run TC-F3-07 first after a recovery to none)`,
      opened,
    );
  // Informational: N counts calls, so retries make fewer attempts than calls before opening.
  const perAttempt =
    observedN === k ? 'one call per attempt' : `${observedN} call(s) in ${k} attempt(s): retries`;
  if (observedN === expectedN) return done('PASS', observedN, `${shape} (${perAttempt})`, opened);
  const byAttempts =
    k === expectedN ? ` (${k} attempts = N: the breaker may count attempts, not calls)` : '';
  return done(
    'FAIL',
    observedN,
    `${shape}; FR-16 expects N = ${expectedN} calls${byAttempts} (requirement question, §7.2)`,
    opened,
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
    `${JSON.stringify({ verdict: result.verdict, observedN: result.observedN, expectedN: result.expectedN, note: result.note, mode: result.mode, openedAtAttempt: result.openedAtAttempt, attemptsBeforeOpen: result.attemptsBeforeOpen, rows: result.rows }, null, 2)}\n`,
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
  if (attempts)
    report(
      verdictOf(entries, attempts, { window: o.window, expectedN: o.expectedN }),
      o.verdictOut,
    );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(`psp-journal: ${String(error.stderr || error.message).split('\n')[0]}`);
    process.exit(2);
  }
}
