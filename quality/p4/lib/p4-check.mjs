#!/usr/bin/env node
// make p4-check (operator side, read-only gcloud + Cloud Monitoring): writes quality/p4/.run/env.json
// = served revision + image digest per unit (9), Cloud Run config of the served revisions
// (min/max/concurrency/plain env: pool sizes, rate limits, tactic flags), Cloud SQL tier /
// activation / max_connections / CPU at t0, Redis state, instances per service at t0, runner job
// images (both jobs; `placeholder` before the first make p4-image), p4_flags_json, git SHA,
// thresholds.json SHA.
// Window baseline: quality/p4/.run/window-env.json, written by the first p4-check after p4-up
// (--new-window). p4-check FAILS when a served digest or config differs from the baseline, unless
// ACCEPT_NEW_DIGESTS=1 (after a deploy or a flag toggle; the baseline is then replaced).
//   node quality/p4/lib/p4-check.mjs [--new-window] [--out <file>]
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { P4_DIR, REPO_DIR, isoUtc, readJson } from './common.mjs';
import { PROJECT, REGION, instanceCounts, pointValue, timeSeries, tryGcloudJson } from './gcp.mjs';

export const UNITS = ['gateway', 'catalog', 'queue', 'orders', 'inventory', 'web', 'prewarmer', 'dlq-monitor', 'mock-payment-gateway'];
export const JOBS = ['aforo-p4-runner', 'aforo-p4-runner-c3'];
const RUN_DIR = path.join(P4_DIR, '.run');
const git = (...a) => execFileSync('git', ['-C', REPO_DIR, ...a], { encoding: 'utf8' }).trim();
const digestOf = (image) => /@(sha256:[0-9a-f]{64})/.exec(image ?? '')?.[1] ?? null;

function unitState(unit) {
  const svc = tryGcloudJson(['run', 'services', 'describe', `aforo-${unit}`]);
  if (!svc) return { found: false };
  const served = (svc.status?.traffic ?? []).filter((t) => (t.percent ?? 0) > 0);
  const revisions = served.map((t) => {
    const rev = tryGcloudJson(['run', 'revisions', 'describe', t.revisionName]) ?? {};
    const c = rev.spec?.containers?.[0] ?? {};
    const ann = rev.metadata?.annotations ?? {};
    return {
      revision: t.revisionName,
      percent: t.percent,
      digest: digestOf(rev.status?.imageDigest) ?? digestOf(c.image),
      config: {
        concurrency: rev.spec?.containerConcurrency ?? null,
        minScale: ann['autoscaling.knative.dev/minScale'] ?? null,
        maxScale: ann['autoscaling.knative.dev/maxScale'] ?? null,
        cpu: c.resources?.limits?.cpu ?? null,
        memory: c.resources?.limits?.memory ?? null,
        timeoutSeconds: rev.spec?.timeoutSeconds ?? null,
        env: Object.fromEntries((c.env ?? []).filter((e) => 'value' in e).map((e) => [e.name, e.value])),
        secretEnv: (c.env ?? []).filter((e) => e.valueFrom).map((e) => e.name).sort(),
      },
    };
  });
  return {
    found: true,
    serviceMinInstances: svc.metadata?.annotations?.['run.googleapis.com/minScale'] ?? null,
    revisions,
  };
}

function jobImage(job) {
  const j = tryGcloudJson(['run', 'jobs', 'describe', job]);
  if (!j) return { found: false, image: null, digest: null };
  const image = j.spec?.template?.spec?.template?.spec?.containers?.[0]?.image ?? null;
  return { found: true, image: image && !image.includes('cloudrun/container') ? image : 'placeholder', digest: digestOf(image) };
}

async function monitoringAtT0(now) {
  try {
    const instances = await instanceCounts(now - 5 * 60_000, now);
    const cpu = await timeSeries({
      filter: 'metric.type="cloudsql.googleapis.com/database/cpu/utilization"',
      startMs: now - 10 * 60_000,
      endMs: now,
    });
    const point = cpu[0]?.points?.[0];
    return { instances, cloudSqlCpu: point ? pointValue(point) : null };
  } catch (error) {
    return { error: String(error.message) };
  }
}

function tfFlags() {
  try {
    return execFileSync('terraform', ['-chdir=infra/envs/dev', 'output', '-raw', 'switch_p4_flags_json'], {
      cwd: REPO_DIR,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return '{}';
  }
}

export async function collectEnv() {
  const now = Date.now();
  const units = Object.fromEntries(UNITS.map((u) => [u, unitState(u)]));
  const sql = tryGcloudJson(['sql', 'instances', 'describe', 'aforo-pg'], { regional: false }) ?? {};
  const redis = tryGcloudJson(['redis', 'instances', 'list']) ?? [];
  const mon = await monitoringAtT0(now);
  const thresholdsFile = path.join(P4_DIR, 'thresholds.json');
  return {
    t: isoUtc(now),
    project: PROJECT,
    region: REGION,
    gitSha: git('rev-parse', 'HEAD'),
    thresholds: {
      sha256: createHash('sha256').update(readFileSync(thresholdsFile)).digest('hex'),
      lastCommit: git('log', '-1', '--format=%H', '--', 'quality/p4/thresholds.json'),
      tag: (() => {
        try {
          return git('rev-parse', 'p4-thresholds^{commit}');
        } catch {
          return null;
        }
      })(),
    },
    units,
    cloudSql: {
      tier: sql.settings?.tier ?? null,
      activationPolicy: sql.settings?.activationPolicy ?? null,
      state: sql.state ?? null,
      maxConnections: (sql.settings?.databaseFlags ?? []).find((f) => f.name === 'max_connections')?.value ?? null,
      cpuAtT0: mon.cloudSqlCpu ?? null,
    },
    redis: redis.map((r) => ({ name: r.name?.split('/').pop(), state: r.state, tier: r.tier, memorySizeGb: r.memorySizeGb })),
    instancesAtT0: mon.instances ?? null,
    monitoringError: mon.error ?? null,
    runnerJobs: Object.fromEntries(JOBS.map((j) => [j, jobImage(j)])),
    p4FlagsJson: tfFlags(),
  };
}

/** The part of env.json that must not change inside a window: served digests + config, jobs, SQL, flags. */
export function fingerprint(env) {
  return {
    units: Object.fromEntries(
      Object.entries(env.units).map(([u, s]) => [
        u,
        (s.revisions ?? []).map((r) => ({ digest: r.digest, percent: r.percent, config: r.config })).sort((a, b) => String(a.digest).localeCompare(String(b.digest))),
      ]),
    ),
    runnerJobs: Object.fromEntries(Object.entries(env.runnerJobs).map(([j, v]) => [j, v.digest ?? v.image])),
    cloudSql: { tier: env.cloudSql.tier, maxConnections: env.cloudSql.maxConnections },
    p4FlagsJson: env.p4FlagsJson,
  };
}

export function diffFingerprints(a, b, prefix = '') {
  const out = [];
  const keys = new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})]);
  for (const k of keys) {
    const x = a?.[k];
    const y = b?.[k];
    const p = prefix ? `${prefix}.${k}` : k;
    if (x && y && typeof x === 'object' && typeof y === 'object') out.push(...diffFingerprints(x, y, p));
    else if (JSON.stringify(x) !== JSON.stringify(y)) out.push(`${p}: ${JSON.stringify(x)} -> ${JSON.stringify(y)}`);
  }
  return out;
}

async function main(argv) {
  const newWindow = argv.includes('--new-window');
  const outIdx = argv.indexOf('--out');
  const out = outIdx >= 0 ? argv[outIdx + 1] : path.join(RUN_DIR, 'env.json');
  const accept = process.env.ACCEPT_NEW_DIGESTS === '1';
  mkdirSync(RUN_DIR, { recursive: true });
  const env = await collectEnv();
  const baselineFile = path.join(RUN_DIR, 'window-env.json');
  const missing = Object.entries(env.units).filter(([, s]) => !s.found).map(([u]) => u);
  let status = 'OK';
  let diffs = [];
  if (newWindow || !existsSync(baselineFile)) {
    writeFileSync(baselineFile, JSON.stringify(env, null, 2));
    status = 'OK (new window baseline)';
  } else {
    diffs = diffFingerprints(fingerprint(readJson(baselineFile)), fingerprint(env));
    if (diffs.length && accept) {
      writeFileSync(baselineFile, JSON.stringify(env, null, 2));
      status = `OK (ACCEPT_NEW_DIGESTS=1: baseline replaced, ${diffs.length} change(s))`;
    } else if (diffs.length) status = 'FAIL';
  }
  env.windowCheck = { status, diffs, baselineT: readJson(baselineFile).t };
  writeFileSync(out, JSON.stringify(env, null, 2));
  for (const [u, s] of Object.entries(env.units))
    console.log(`p4-check: ${u.padEnd(21)} ${s.found ? s.revisions.map((r) => `${r.revision} ${r.percent}% ${String(r.digest).slice(0, 19)}`).join(', ') : 'NOT FOUND'}`);
  for (const [j, v] of Object.entries(env.runnerJobs)) console.log(`p4-check: job ${j.padEnd(17)} ${v.found ? v.digest ?? v.image : 'NOT FOUND'}`);
  console.log(`p4-check: cloud sql ${env.cloudSql.tier} ${env.cloudSql.activationPolicy} max_connections=${env.cloudSql.maxConnections}; redis ${env.redis.map((r) => r.state).join(',') || 'none'}; p4_flags=${env.p4FlagsJson}`);
  if (missing.length) console.log(`p4-check: WARNING units not found: ${missing.join(', ')}`);
  for (const d of diffs) console.log(`p4-check: changed since window baseline: ${d}`);
  console.log(`p4-check: ${status} -> ${path.relative(REPO_DIR, out)}`);
  if (status === 'FAIL') {
    console.log('p4-check: served digests/config differ from the window baseline. After an intended deploy or flag toggle: make p4-check ACCEPT_NEW_DIGESTS=1');
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main(process.argv.slice(2)).catch((error) => {
    console.error(`p4-check: ${error.message}`);
    process.exit(1);
  });
