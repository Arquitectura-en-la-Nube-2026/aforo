#!/usr/bin/env node
// FR-16 semi-automatic oracle (TC-F3-07). Reads two files and never calls gcloud:
//   --journal   the mock payment gateway's request log, exported by the environment owner with
//               `gcloud logging read ... --format=json` (array of log entries) and already filtered
//               to service mock-payment-gateway, route "POST /payments", window [first - 1 min, last + 1 min].
//               One entry per request (functions/mock-payment-gateway/src/handler.ts): jsonPayload
//               {correlationId, route, status, latencyMs}, plus the entry's `timestamp`.
//   --attempts  fr16-attempts.json written by TC-F3-07 ({attempts: [{k, correlationId, status, at}]}).
// The mock is the substitute of the external PSP: its log is the observation point of the messages
// sent to the external system (like a WireMock journal). Nothing of the SUT services is read.
//
// Oracle (FR-16, N = 5 counted as calls): there is an attempt k such that every attempt >= k got 503
// and produced 0 "POST /payments" lines; observedN = calls that reached the PSP before k.
// Plan B (--window): when orders does not propagate X-Correlation-Id to the mock, count every
// "POST /payments" line of the window instead of matching by correlationId.
//
// Usage:
//   node quality/p3/tools/psp-journal.mjs --journal <file> --attempts <file> [--out <file>]
//        [--window] [--expected-n 5] [--margin-s 60]
// Writes {verdict, observedN, note, ...details} to --out (default quality/reports/p3/fr16-journal.json),
// which the traceability reporter adds to the FR-16 row. Exit 0 with a verdict, 2 on bad input.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROUTE = 'POST /payments';
const SERVICE = 'mock-payment-gateway';
const here = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_OUT = path.resolve(here, '../../reports/p3/fr16-journal.json');

function usage(message) {
  if (message) console.error(`psp-journal: ${message}`);
  console.error(
    'usage: psp-journal.mjs --journal <file> --attempts <file> [--out <file>] [--window] [--expected-n 5] [--margin-s 60]',
  );
  process.exit(2);
}

function parseArgs(argv) {
  const args = { window: false, expectedN: 5, marginS: 60, out: DEFAULT_OUT };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = () => {
      const v = argv[++i];
      if (v === undefined || v.startsWith('--')) usage(`${a} needs a value`);
      return v;
    };
    if (a === '--journal') args.journal = value();
    else if (a === '--attempts') args.attempts = value();
    else if (a === '--out') args.out = value();
    else if (a === '--window') args.window = true;
    else if (a === '--expected-n') args.expectedN = Number(value());
    else if (a === '--margin-s') args.marginS = Number(value());
    else if (a === '--help' || a === '-h') usage();
    else usage(`unknown argument ${a}`);
  }
  if (!args.journal || !args.attempts) usage('--journal and --attempts are required');
  if (!Number.isInteger(args.expectedN) || args.expectedN < 1) usage('--expected-n must be a positive integer');
  if (!Number.isFinite(args.marginS) || args.marginS < 0) usage('--margin-s must be >= 0');
  return args;
}

function readJson(file, what) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    usage(`cannot read ${what} ${file}: ${error.message}`);
  }
}

/** ISO timestamp -> ms. gcloud emits up to nanoseconds; Date.parse is only safe up to ms. */
function toMs(iso) {
  if (typeof iso !== 'string') return Number.NaN;
  return Date.parse(iso.replace(/(\.\d{3})\d+/, '$1'));
}

function loadAttempts(raw) {
  const list = Array.isArray(raw) ? raw : raw?.attempts;
  if (!Array.isArray(list) || list.length === 0) usage('attempts file has no attempts');
  const attempts = list.map((a, i) => {
    if (typeof a?.correlationId !== 'string' || !Number.isFinite(toMs(a?.at)))
      usage(`attempt #${i + 1} needs correlationId and an ISO "at"`);
    return { k: a.k ?? i + 1, correlationId: a.correlationId, status: a.status, at: a.at, atMs: toMs(a.at) };
  });
  return attempts.sort((x, y) => x.k - y.k);
}

function loadJournal(raw) {
  if (!Array.isArray(raw)) usage('journal must be a JSON array of log entries (gcloud --format=json)');
  return raw
    .filter((e) => e?.jsonPayload?.route === ROUTE)
    .filter((e) => {
      const service = e?.resource?.labels?.service_name;
      return service === undefined || service === SERVICE;
    })
    .map((e) => ({
      correlationId: e.jsonPayload.correlationId,
      status: e.jsonPayload.status,
      timestamp: e.timestamp,
      ms: toMs(e.timestamp),
    }))
    .sort((x, y) => x.ms - y.ms);
}

/** Smallest k such that every attempt from k on got 503 and produced 0 calls; null when none. */
function openingAttempt(perAttempt) {
  let open = null;
  for (let i = perAttempt.length - 1; i >= 0; i--) {
    const a = perAttempt[i];
    if (a.status === 503 && a.calls === 0) open = a.k;
    else break;
  }
  return open;
}

function analyse(args, attempts, lines) {
  const first = attempts[0].atMs;
  const last = attempts[attempts.length - 1].atMs;
  const margin = args.marginS * 1000;
  const inWindow = lines.filter((l) => l.ms >= first - margin && l.ms <= last + margin);
  const ids = new Set(attempts.map((a) => a.correlationId));
  const matched = lines.filter((l) => ids.has(l.correlationId));
  const mode = args.window ? 'window' : 'correlationId';

  let perAttempt;
  if (mode === 'correlationId') {
    perAttempt = attempts.map((a) => ({
      k: a.k,
      correlationId: a.correlationId,
      status: a.status,
      calls: lines.filter((l) => l.correlationId === a.correlationId).length,
    }));
  } else {
    // Best-effort attribution: a line belongs to the latest attempt started at or before it.
    perAttempt = attempts.map((a) => ({ k: a.k, correlationId: a.correlationId, status: a.status, calls: 0 }));
    for (const l of inWindow) {
      let idx = -1;
      attempts.forEach((a, i) => {
        if (a.atMs <= l.ms) idx = i;
      });
      perAttempt[Math.max(idx, 0)].calls++;
    }
  }

  const details = {
    mode,
    expectedN: args.expectedN,
    attempts: attempts.length,
    journalLines: lines.length,
    linesInWindow: inWindow.length,
    linesMatchingAttempts: matched.length,
    window: {
      from: new Date(first - margin).toISOString(),
      to: new Date(last + margin).toISOString(),
    },
    perAttempt,
  };
  const result = (verdict, observedN, note, extra = {}) => ({ verdict, observedN, note, ...extra, ...details });

  if (mode === 'correlationId' && matched.length === 0 && inWindow.length > 0) {
    return result(
      'INCONCLUSIVE',
      undefined,
      `no "${ROUTE}" line carries an attempt's correlationId, but ${inWindow.length} line(s) are in the window: ` +
        'correlationId is not propagated from orders to the mock; rerun with --window (plan B)',
    );
  }
  if (lines.length === 0 || (mode === 'window' && inWindow.length === 0)) {
    return result(
      'INCONCLUSIVE',
      0,
      `no "${ROUTE}" call observed for the ${attempts.length} attempts: the circuit was already open before the ` +
        'series (e.g. HALF_OPEN left by the timeout phase) or the journal export is empty; N is not measurable',
    );
  }

  const non503 = perAttempt.filter((a) => a.status !== 503);
  const k = openingAttempt(perAttempt);
  const observedN = (k === null ? perAttempt : perAttempt.filter((a) => a.k < k)).reduce((s, a) => s + a.calls, 0);
  const attemptsBeforeOpen = k === null ? perAttempt.length : k - 1;
  const extra = { openedAtAttempt: k, attemptsBeforeOpen };
  const problems = [];

  if (non503.length > 0) problems.push(`attempt(s) ${non503.map((a) => `${a.k}=${a.status}`).join(', ')} did not answer 503`);
  if (k === null)
    problems.push(`the circuit never opened: the last attempt still produced ${perAttempt.at(-1).calls} call(s) to the PSP`);
  if (k !== null && observedN !== args.expectedN)
    problems.push(
      `observed N = ${observedN} call(s) before opening, FR-16 expects ${args.expectedN}` +
        (observedN === 1 ? ' (one call reopened the circuit: likely HALF_OPEN after the timeout phase)' : ''),
    );
  if (k !== null && observedN !== attemptsBeforeOpen)
    problems.push(
      `${observedN} call(s) in ${attemptsBeforeOpen} attempt(s) before opening: failures are not one call per attempt ` +
        `(if the circuit opened after ${args.expectedN} attempts, it counts attempts, not calls: requirement issue, report §7.2)`,
    );

  const how = mode === 'window' ? 'calls attributed by time (plan B, approximate per attempt)' : 'calls matched by correlationId';
  if (problems.length > 0) return result('FAIL', observedN, `${problems.join('; ')}; ${how}`, extra);
  return result(
    'PASS',
    observedN,
    `circuit opened at attempt ${k} after ${observedN} call(s) to the PSP; attempts ${k}..${perAttempt.length} ` +
      `answered 503 with 0 calls; ${how}`,
    extra,
  );
}

const args = parseArgs(process.argv.slice(2));
const attempts = loadAttempts(readJson(args.attempts, 'attempts'));
const lines = loadJournal(readJson(args.journal, 'journal'));
const out = analyse(args, attempts, lines);

mkdirSync(path.dirname(path.resolve(args.out)), { recursive: true });
writeFileSync(args.out, `${JSON.stringify(out, null, 2)}\n`);

console.log(`psp-journal: mode ${out.mode}, ${out.journalLines} "${ROUTE}" line(s), ${out.linesInWindow} in window`);
console.log(' k | status | calls | correlationId');
for (const a of out.perAttempt)
  console.log(`${String(a.k).padStart(2)} | ${String(a.status).padStart(6)} | ${String(a.calls).padStart(5)} | ${a.correlationId}`);
console.log(`verdict ${out.verdict}, observedN ${out.observedN ?? '-'}: ${out.note}`);
console.log(`-> ${args.out}`);
