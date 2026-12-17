// Shared helpers of the C4 abuse-case generators (security/ac3..ac6.mjs). Node 24, no k6: each script IS
// the reproducible exploit (tasks/sergio.md §2, §7), run by lib/runner.mjs as a plain node process
// (scenarios.json c4.*: tasks = 1). Convention mirrors scripts/c3-sse.mjs (also a non-k6 generator).
// Never logs or writes a token, queue pass or the webhook secret (README §7, sergio.md §11); the scripts
// use no DB/Redis credential (lib/runner.mjs strips them for every script, not just these).
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { P4_DIR, correlationHex, correlationId, correlationPrefix, readJson, scenarioEntry } from '../lib/common.mjs';

export const E = process.env;
export const BASE_URL = (E.BASE_URL || 'http://localhost:4010').replace(/\/+$/, '');
export const RUN_ID = E.RUN_ID || 'local-dry';
export const PREFIX = E.CORRELATION_PREFIX || correlationPrefix(RUN_ID);
export const HEX = E.CORRELATION_HEX || correlationHex(PREFIX);
export const EVENT_ID = E.EVENT_ID || '8f1b2c3d-0000-4000-8000-000000000001';
export const SECTOR_ID = E.SECTOR_ID || 'a2a2a2a2-0000-4000-8000-000000000001';
export const SECTOR_CAPACITY = Number(E.SECTOR_CAPACITY || 100);
export const VARIANT = String(E.VARIANT || '').toUpperCase();
export const DRY = E.DRY === '1';
export const OUT = E.OUT_DIR || '/tmp';
export const REGION = E.REGION || 'southamerica-east1';

mkdirSync(OUT, { recursive: true });
const SERIES = path.join(OUT, 'series.ndjson');
writeFileSync(SERIES, '');

export const sleep = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)));
export const iso = (ms = Date.now()) => new Date(ms).toISOString();
export const log = (message, extra = {}) =>
  console.log(JSON.stringify({ severity: 'INFO', message, runId: RUN_ID, variant: VARIANT, ...extra }));

/** Appends one row to series.ndjson (README §4 fields + AC extras: ac, attempt, success, cause, …). */
export const row = (r) => appendFileSync(SERIES, `${JSON.stringify(r)}\n`);

export const cidOf = (pop) => correlationId(HEX, pop);
export const emailOf = (n, pop = 'ac') => `${PREFIX}-${pop}-${n}@p4.aforo.test`.toLowerCase();

const LOGIN_TIMEOUT_MS = 20_000; // explicit, > the 15 s gateway timeout (brief 69 item 11 convention)
const LOGIN_PACE_MS = 100;

async function login(email) {
  const cid = cidOf('login');
  const res = await fetch(`${BASE_URL}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Correlation-Id': cid },
    body: JSON.stringify({ email, displayName: email.split('@')[0].slice(0, 80) }),
    signal: AbortSignal.timeout(LOGIN_TIMEOUT_MS),
  });
  if (res.status !== 200) throw new Error(`login failed for an identity: HTTP ${res.status}`);
  const token = (await res.json())?.accessToken;
  if (!token) throw new Error('login returned no accessToken');
  return token;
}

/** Logs in `emails.length` distinct identities, sequentially, outside any measure. DRY=1 -> dummy tokens. */
export async function loginAll(emails) {
  if (DRY) return emails.map(() => 'dry-run-dummy-token');
  const tokens = [];
  for (const email of emails) {
    try {
      tokens.push(await login(email));
    } catch {
      tokens.push(await login(email)); // one retry, as the other p4 scripts do; a second failure aborts the run
    }
    await sleep(LOGIN_PACE_MS);
  }
  return tokens;
}

/** What a non-2xx answer is: the app (problem+json, with its `code`) or the platform (Google front end). */
export async function classifyAnswer(res) {
  const type = String(res.headers.get('content-type') ?? '');
  if (!type.includes('application/problem+json')) {
    try {
      await res.text();
    } catch {
      /* ignore */
    }
    return { answeredBy: 'platform', code: null };
  }
  let code = null;
  try {
    const body = await res.json();
    code = typeof body?.code === 'string' ? body.code : null;
  } catch {
    /* ignore */
  }
  return { answeredBy: 'app', code };
}

/** Writes the k6-summary.json shim lib/runner.mjs / lib/metrics.mjs read (no k6 ran here; same device as c3-sse.mjs). */
export function writeSummary(extra = {}, attempts = 0) {
  writeFileSync(
    path.join(OUT, 'k6-summary.json'),
    JSON.stringify({ metrics: { p4_planned_arrivals: { count: attempts }, dropped_iterations: { count: 0 } }, ...extra }, null, 2),
  );
}

/** Numeric GCP project id from the metadata server (always reachable from inside a Cloud Run Job); 'dry' in DRY. */
export async function projectNumber() {
  if (DRY) return 'dry';
  const res = await fetch('http://metadata.google.internal/computeMetadata/v1/project/numeric-project-id', {
    headers: { 'Metadata-Flavor': 'Google' },
    signal: AbortSignal.timeout(3000),
  });
  if (!res.ok) throw new Error(`metadata server: HTTP ${res.status}`);
  return (await res.text()).trim();
}

/**
 * URL of an internal service, built the same way Terraform names it (infra/envs/dev/*.tf:
 * `aforo-<service>-<projectNumber>.<region>.run.app`), never through the gateway.
 * `<SERVICE>_INTERNAL_URL` overrides it (operator-only env var at job-execution time, never committed,
 * same mechanism as every other per-run value in README §5 — not a new one). DRY=1 with no override
 * falls back to BASE_URL: Prism has no `aforo-<service>` host, so DRY only checks the request mechanics,
 * never the IAM boundary (that needs the real deployment).
 */
/** scenarios.json c4 entry of the current VARIANT ('*' merged in), read from the bundle (single source). */
export function c4Entry() {
  return scenarioEntry(readJson(path.join(P4_DIR, 'scenarios.json')), 'c4', VARIANT);
}

export async function internalUrl(service) {
  const override = E[`${service.toUpperCase()}_INTERNAL_URL`];
  if (override) return override.replace(/\/+$/, '');
  if (DRY) return BASE_URL;
  const proj = await projectNumber();
  return `https://aforo-${service}-${proj}.${REGION}.run.app`;
}
