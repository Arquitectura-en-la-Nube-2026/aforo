#!/usr/bin/env node
// AC4 — direct access to internal services (tasks/sergio.md §2; scenarios.json c4.AC4a/b/c, 20 attempts,
// durationS 60 each, one record per attempt). Artifact: the internal `*.run.app` URLs of orders,
// inventory, catalog and queue (never the public gateway: that path is C4's AC5/AC6, not AC4). Attempts
// are round-robin over the 4 services (5 attempts each, 20 total) against `GET /health/live`
// (side-effect-free; the boundary under test is Cloud Run IAM / `roles/run.invoker`, not any business
// route, so the probe route does not matter). Successful exploit = a 2xx response (thresholds.json
// C4.X1, labels AC4a/AC4b "control/confirmatory").
//
// (a) no token at all — the plain "an internet attacker with the URL" case.
// (b) an ID token of a GCP account that does NOT have run.invoker on these services. This needs a real
//     token Claude Code cannot mint (never commits a credential): `AC4B_ID_TOKEN` is an operator-supplied
//     env var at job-execution time, loaded at runtime only (README §5 convention: every per-run value
//     is a job env var; never baked into the bundle). AC4(b)'s ACCOUNT is Julián's decision (sergio.md
//     §8): with no token supplied, AC4b is declared NOT EXECUTED (same pattern as AC5c when EVAL is
//     blocked), never silently skipped as if it had run.
// (c) no token, plus a forged `X-User-Id` header (CWE-284: trusting a client-supplied identity instead
//     of the platform-verified one). If IAM blocks the call before it reaches the app (as in (a)), the
//     header never gets evaluated and this sub-case is as blocked as (a); the point is confirmatory.
//
// Output (series.ndjson, pop='ac4'): one row per attempt:
//   { t, scenario: 'measure', pop: 'ac4', status, duration_ms, cid, idem: '', ac: VARIANT, attempt,
//     service, success (2xx), answeredBy, executed }
import { VARIANT, classifyAnswer, cidOf, iso, log, row, sleep, writeSummary, internalUrl } from './common.mjs';

const ATTEMPTS = Number(process.env.P4_AC4_ATTEMPTS || 20);
const SERVICES = ['orders', 'inventory', 'catalog', 'queue'];
const REQUEST_TIMEOUT_MS = 20_000;
const PACE_MS = Number(process.env.P4_AC4_PACE_MS || 500);

async function attempt(service, n) {
  const cid = cidOf('ac4');
  const start = Date.now();
  const out = { attempt: n, service, status: 0, answeredBy: 'none', code: null, executed: true };
  const base = await internalUrl(service);
  const headers = { 'X-Correlation-Id': cid };
  if (VARIANT === 'AC4B') {
    const token = process.env.AC4B_ID_TOKEN;
    if (!token) {
      out.executed = false;
      out.note = 'AC4B_ID_TOKEN not supplied by the operator at job-execution time: declared, not executed';
      out.ms = Date.now() - start;
      out.cid = cid;
      return out;
    }
    headers.Authorization = `Bearer ${token}`;
  }
  if (VARIANT === 'AC4C') headers['X-User-Id'] = '00000000-0000-4000-8000-000000000999'; // forged identity, no token
  try {
    const res = await fetch(`${base}/health/live`, { headers, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    out.status = res.status;
    if (res.status >= 200 && res.status < 300) {
      out.answeredBy = 'app';
      await res.text().catch(() => {});
    } else {
      Object.assign(out, await classifyAnswer(res));
    }
  } catch (error) {
    out.transportError = String(error.message).slice(0, 120);
  }
  out.ms = Date.now() - start;
  out.cid = cid;
  return out;
}

async function main() {
  if (!['AC4A', 'AC4B', 'AC4C'].includes(VARIANT)) throw new Error(`ac4: unknown VARIANT ${VARIANT} (AC4a, AC4b, AC4c)`);
  log('ac4 start', { attempts: ATTEMPTS, services: SERVICES, variant: VARIANT });
  let executed = 0;
  for (let n = 1; n <= ATTEMPTS; n++) {
    const service = SERVICES[(n - 1) % SERVICES.length];
    const r = await attempt(service, n);
    if (r.executed) executed++;
    const success = r.status >= 200 && r.status < 300;
    row({
      t: iso(),
      scenario: 'measure',
      pop: 'ac4',
      status: r.status,
      duration_ms: r.ms,
      cid: r.cid,
      idem: '',
      ac: VARIANT,
      attempt: n,
      service: r.service,
      success,
      answeredBy: r.answeredBy,
      code: r.code,
      executed: r.executed,
      note: r.note,
      transportError: r.transportError,
    });
    if (n < ATTEMPTS) await sleep(PACE_MS);
  }
  writeSummary({ ac4: { variant: VARIANT, services: SERVICES, attempts: ATTEMPTS, executed } }, ATTEMPTS);
  log('ac4 end', { attempts: ATTEMPTS, executed });
}

main().catch((error) => {
  console.error(JSON.stringify({ severity: 'ERROR', message: 'ac4 failed', error: String(error.stack || error.message) }));
  process.exit(1);
});
