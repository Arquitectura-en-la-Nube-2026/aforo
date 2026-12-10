#!/usr/bin/env node
// P3 entry check + warm-up. Viewer-safe: it only reads (gcloud describe with roles/viewer, public HTTP).
//
//   node quality/p3/tools/p3-check.mjs --ns <ns> [--no-gcloud]
//
// (1) deployed SHA of every unit vs the version under test, and the mock's FAULT_MODE (gcloud only)
// (2) GET /events/{id} + /availability of the namespace's slots -> 200 and the expected saleState
// (3) queue status with a probe buyer is not 5xx
// (4) warm-up WITHOUT touching orders/payment-intents (a cold mock reopens the circuit breaker, E-06)
// Exit != 0 if (1)-(3) fail. (1) is SKIPPED without gcloud and WARN when a version can't be
// resolved; it FAILs only when a resolved SHA differs from the target in product code.
import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SLOT_NAMES, slotIds } from '../shared/qa-ids.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../../..');
const PROJECT = process.env.PROJECT || 'aforo-teamf';
const REGION = process.env.REGION || 'southamerica-east1';
const API = (
  process.env.API_BASE_URL || 'https://aforo-gateway-131072608617.southamerica-east1.run.app'
).replace(/\/+$/, '');
const TARGET_SHA = process.env.P3_TARGET_SHA || '35b7cbb';
const PRODUCT_PATHS = ['services/*/src', 'apps/web/src', 'functions/*/src', 'packages/common/src'];
const SERVICES = ['gateway', 'catalog', 'queue', 'orders', 'inventory', 'web'];
const MOCK = 'mock-payment-gateway';

const rows = [];
const add = (step, item, verdict, detail = '') => rows.push({ step, item, verdict, detail });

function parseArgs(argv) {
  const opts = { ns: undefined, gcloud: true };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--ns') opts.ns = argv[++i];
    else if (argv[i].startsWith('--ns=')) opts.ns = argv[i].slice(5);
    else if (argv[i] === '--no-gcloud') opts.gcloud = false;
    else throw new Error(`Unknown argument ${argv[i]}`);
  }
  if (!opts.ns) throw new Error('usage: p3-check.mjs --ns <ns> [--no-gcloud]');
  return opts;
}

// ---- (1) deployed version and fault mode ------------------------------------------------------

function gcloudReady() {
  const which = spawnSync('gcloud', ['--version'], { stdio: 'ignore' });
  if (which.error || which.status !== 0) return false;
  const acct = spawnSync(
    'gcloud',
    ['auth', 'list', '--filter=status:ACTIVE', '--format=value(account)'],
    { encoding: 'utf8' },
  );
  return acct.status === 0 && acct.stdout.trim().length > 0;
}

const gcloudRaw = (args) =>
  JSON.parse(
    execFileSync('gcloud', [...args, '--project', PROJECT, '--format=json'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }),
  );
const gcloudJson = (args) => gcloudRaw([...args, '--region', REGION]);
const firstLine = (error) => String(error.stderr || error.message).split('\n')[0];
const digestOf = (image) => /@(sha256:[0-9a-f]{64})/.exec(image ?? '')?.[1] ?? null;

/** The image digest a revision actually runs (Cloud Run resolves a multi-arch index to one manifest). */
function revisionDigest(revision) {
  const rev = gcloudJson(['run', 'revisions', 'describe', revision]);
  return digestOf(rev.status?.imageDigest) ?? digestOf(rev.spec?.containers?.[0]?.image);
}

/**
 * A service's serving SHA. CI promotes a revision with a `sha-<short>` traffic tag (_service.yml),
 * but any later Terraform apply (env on/off) rolls a new revision from the same image and the tag
 * stays on the old one. So: the serving revision's image digest must equal the digest of a revision
 * carrying a `sha-*` tag. Fallback: the image the service template pins, looked up by digest among
 * the Artifact Registry tags (CI tags every image with the full git SHA).
 */
function serviceSha(name) {
  const svc = gcloudJson(['run', 'services', 'describe', `aforo-${name}`]);
  const traffic = svc.status?.traffic ?? [];
  const serving = traffic.filter((t) => (t.percent ?? 0) > 0).map((t) => t.revisionName);
  if (serving.length !== 1)
    return { sha: null, note: `serving revisions: ${serving.join(', ') || 'none'}` };
  const rev = serving[0];
  const tagged = traffic.filter((t) => /^sha-[0-9a-f]{7,40}$/.test(t.tag ?? ''));
  const direct = tagged.find((t) => t.revisionName === rev);
  if (direct) return { sha: direct.tag.slice(4), note: `tag on ${rev}` };
  const digest = revisionDigest(rev);
  if (!digest) return { sha: null, note: `no image digest on ${rev}` };
  for (const t of tagged) {
    if (revisionDigest(t.revisionName) === digest)
      return { sha: t.tag.slice(4), note: `digest = ${t.tag} (${t.revisionName}); serving ${rev}` };
  }
  const pinned = svc.spec?.template?.spec?.containers?.[0]?.image ?? '';
  const pinnedDigest = digestOf(pinned);
  if (pinnedDigest && rev === svc.status?.latestReadyRevisionName) {
    try {
      const repo = pinned.split('@')[0];
      const tags = gcloudRaw(['artifacts', 'docker', 'tags', 'list', repo]);
      const hit = tags.find((t) => (t.version ?? '').endsWith(pinnedDigest));
      if (hit) {
        const sha = hit.tag.split('/').pop();
        if (/^[0-9a-f]{7,40}$/.test(sha))
          return { sha, note: `image tag ${sha.slice(0, 7)} (registry); serving ${rev}` };
      }
    } catch (error) {
      return {
        sha: null,
        note: `no sha-* tag with digest ${digest.slice(7, 19)}; registry: ${firstLine(error)}`,
      };
    }
  }
  return {
    sha: null,
    note: `no sha-* tag or registry tag matches ${rev} (${digest.slice(7, 19)})`,
  };
}

/**
 * The mock's SHA. CI uploads gs://aforo-teamf-functions/<fn>/<sha40>.zip and deploys from it, but
 * Cloud Functions copies it to its own bucket as function-source.zip, so the name is lost: match the
 * deployed archive's MD5 against the immutable CI archives.
 */
function mockShaAndFault() {
  const fn = gcloudJson(['functions', 'describe', `aforo-${MOCK}`, '--gen2']);
  const fault = fn.serviceConfig?.environmentVariables?.FAULT_MODE ?? null;
  const src = fn.buildConfig?.source?.storageSource ?? {};
  const named = /([0-9a-f]{40})\.zip$/.exec(src.object ?? '')?.[1];
  if (named) return { sha: named, note: src.object, fault };
  if (!src.bucket || !src.object) return { sha: null, note: 'no storage source', fault };
  try {
    const deployed = gcloudRaw([
      'storage',
      'objects',
      'describe',
      `gs://${src.bucket}/${src.object}`,
    ]).md5_hash;
    const archives = gcloudRaw([
      'storage',
      'objects',
      'list',
      `gs://${PROJECT}-functions/${MOCK}/**`,
    ]);
    const hit = archives.find(
      (o) => o.md5_hash === deployed && /[0-9a-f]{40}\.zip$/.test(o.name ?? ''),
    );
    return hit
      ? { sha: /([0-9a-f]{40})\.zip$/.exec(hit.name)[1], note: `source md5 = ${hit.name}`, fault }
      : { sha: null, note: `source md5 ${deployed} matches no CI archive`, fault };
  } catch (error) {
    return { sha: null, note: `source archive unreadable: ${firstLine(error)}`, fault };
  }
}

/** OK if the SHA is the target, or product code is identical between them (plan-v3: H3). */
function shaVerdict(sha) {
  if (!sha) return ['WARN', 'deployed SHA unresolved (evidence only)'];
  if (TARGET_SHA.startsWith(sha) || sha.startsWith(TARGET_SHA))
    return ['OK', `${sha} = ${TARGET_SHA}`];
  const known = spawnSync('git', ['-C', REPO, 'cat-file', '-e', `${sha}^{commit}`]);
  if (known.status !== 0)
    return ['WARN', `${sha} not in the local clone (git fetch origin, then retry)`];
  const diff = spawnSync('git', [
    '-C',
    REPO,
    'diff',
    '--quiet',
    sha,
    TARGET_SHA,
    '--',
    ...PRODUCT_PATHS,
  ]);
  return diff.status === 0
    ? ['OK', `${sha} ≡ ${TARGET_SHA} (no product diff)`]
    : ['FAIL', `${sha} differs from ${TARGET_SHA} in product code`];
}

function checkVersions(useGcloud) {
  if (!useGcloud || !gcloudReady()) {
    add(
      '1 version',
      'all units',
      'SKIPPED',
      useGcloud ? 'no gcloud (not installed or not authenticated)' : 'no gcloud (--no-gcloud)',
    );
    return undefined;
  }
  for (const name of SERVICES) {
    try {
      const { sha, note } = serviceSha(name);
      const [verdict, detail] = shaVerdict(sha);
      add('1 version', `aforo-${name}`, verdict, `${detail}; ${note}`);
    } catch (error) {
      add('1 version', `aforo-${name}`, 'WARN', `describe failed: ${firstLine(error)}`);
    }
  }
  try {
    const { sha, note, fault } = mockShaAndFault();
    const [verdict, detail] = shaVerdict(sha);
    add('1 version', MOCK, verdict, `${detail}; ${note}`);
    add(
      '1 version',
      'FAULT_MODE (observed)',
      fault ? 'INFO' : 'WARN',
      fault ?? 'not found in the function env',
    );
    return fault ?? undefined;
  } catch (error) {
    add('1 version', MOCK, 'WARN', `describe failed: ${firstLine(error)}`);
    return undefined;
  }
}

// ---- HTTP -------------------------------------------------------------------------------------

/** GET that absorbs cold starts and 429 (retries for up to 30 s). */
async function get(url, headers = {}) {
  const deadline = Date.now() + 30_000;
  for (;;) {
    let status = 0;
    let body;
    let cause;
    try {
      const res = await fetch(url, {
        headers: { 'X-Correlation-Id': randomUUID(), ...headers },
        redirect: 'manual',
        signal: AbortSignal.timeout(20_000),
      });
      status = res.status;
      const text = await res.text();
      try {
        body = JSON.parse(text);
      } catch {
        body = text;
      }
    } catch (error) {
      cause = error.message;
    }
    const transient = status === 0 || status === 429 || status >= 500;
    if (!transient || Date.now() >= deadline) return { status, body, cause };
    await new Promise((r) => setTimeout(r, 2_000));
  }
}

async function login() {
  const email = `p3-check-${Date.now().toString(36)}-${randomUUID().slice(0, 6)}@qa.aforo`;
  const res = await fetch(`${API}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Correlation-Id': randomUUID() },
    body: JSON.stringify({ email, displayName: 'P3 check' }),
    signal: AbortSignal.timeout(20_000),
  });
  if (res.status !== 200) throw new Error(`login ${res.status}`);
  return (await res.json()).accessToken;
}

async function checkSlots(ns) {
  // A Google front-end 404 (HTML) on the API means the service is not there at all: say so first.
  const list = await get(`${API}/api/v1/events?status=PUBLISHED&page=0&size=1`);
  add(
    '2 data',
    'API GET /api/v1/events',
    list.status === 200 ? 'OK' : 'FAIL',
    `-> ${list.status}${list.status === 200 ? '' : ' (system not available: environment off or not deployed)'}${list.cause ? ` (${list.cause})` : ''}`,
  );
  for (const slot of SLOT_NAMES) {
    const ids = slotIds(ns, slot);
    if (!ids) {
      add('2 data', `${slot}`, 'N/A', `not available in namespace ${ns}`);
      continue;
    }
    const ev = await get(`${API}/api/v1/events/${ids.eventId}`);
    if (ev.status !== 200) {
      add(
        '2 data',
        `${slot} event`,
        'FAIL',
        `GET /events/${ids.eventId} -> ${ev.status}${ev.cause ? ` (${ev.cause})` : ''}`,
      );
      continue;
    }
    const state = ev.body?.saleState;
    add(
      '2 data',
      `${slot} event`,
      state === ids.expectedSaleState ? 'OK' : 'FAIL',
      `saleState ${state} (expected ${ids.expectedSaleState})`,
    );
    const av = await get(`${API}/api/v1/events/${ids.eventId}/availability`);
    const summary =
      av.status === 200
        ? av.body.sectors.map((s) => `${s.name} ${s.available}/${s.capacity}`).join(', ')
        : `${av.status}${av.cause ? ` (${av.cause})` : ''}`;
    add('2 data', `${slot} availability`, av.status === 200 ? 'OK' : 'FAIL', summary);
  }
}

async function checkQueue(ns, token) {
  const ids = slotIds(ns, 'MAIN');
  if (!token) return add('3 queue', 'MAIN status', 'FAIL', 'probe login failed');
  const st = await get(`${API}/api/v1/queue/${ids.eventId}/status`, {
    Authorization: `Bearer ${token}`,
  });
  const ok = st.status !== 0 && st.status < 500;
  add(
    '3 queue',
    'MAIN status',
    ok ? 'OK' : 'FAIL',
    `GET /queue/${ids.eventId}/status -> ${st.status}${st.status === 404 ? ' (not in the queue: expected)' : ''}${st.cause ? ` (${st.cause})` : ''}`,
  );
}

async function warmUp(token) {
  // Never through orders/payment-intents: a cold mock (~2.8 s) > orders' 2 s timeout reopens the CB.
  const mock = await get(`${API}/mock-gateway/checkout/${randomUUID()}`);
  // The mock answers 404 NOT_FOUND; the Google front end's HTML 404 means nothing is deployed there.
  const googleFrontEnd404 =
    typeof mock.body === 'string' &&
    mock.body.includes('The requested URL was not found on this server');
  const mockAnswered = mock.status === 404 && !googleFrontEnd404;
  add(
    '4 warm-up',
    'mock checkout (random id)',
    mockAnswered ? 'OK' : 'WARN',
    `GET /mock-gateway/checkout/<v4> -> ${mock.status}${mockAnswered ? ' NOT_FOUND from the mock (expected)' : " (expected the mock's 404; got the Google front end or another status)"}`,
  );
  if (!token) return add('4 warm-up', 'GET /api/v1/orders', 'WARN', 'probe login failed');
  const orders = await get(`${API}/api/v1/orders?page=0&size=1`, {
    Authorization: `Bearer ${token}`,
  });
  add(
    '4 warm-up',
    'GET /api/v1/orders',
    orders.status === 200 ? 'OK' : 'WARN',
    `-> ${orders.status}`,
  );
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  console.log(`p3-check: namespace ${opts.ns}, API ${API}, version under test ${TARGET_SHA}`);
  const fault = checkVersions(opts.gcloud);
  if (fault) {
    // Hand the observed fault mode to the harness (P3_FAULT_OBSERVED wins over the declared one).
    const runDir = path.resolve(HERE, '../.run');
    mkdirSync(runDir, { recursive: true });
    writeFileSync(path.join(runDir, 'fault-observed'), `${fault}\n`);
    if (process.env.GITHUB_ENV)
      appendFileSync(process.env.GITHUB_ENV, `P3_FAULT_OBSERVED=${fault}\n`);
    console.log(`P3_FAULT_OBSERVED=${fault}`);
  }
  await checkSlots(opts.ns);
  let token;
  try {
    token = await login();
  } catch (error) {
    add('3 queue', 'probe login', 'FAIL', error.message);
  }
  await checkQueue(opts.ns, token);
  await warmUp(token);

  const w = (k) => Math.max(...rows.map((r) => String(r[k]).length), k.length);
  const [ws, wi, wv] = [w('step'), w('item'), w('verdict')];
  console.log(`\n${'step'.padEnd(ws)}  ${'item'.padEnd(wi)}  ${'verdict'.padEnd(wv)}  detail`);
  for (const r of rows)
    console.log(`${r.step.padEnd(ws)}  ${r.item.padEnd(wi)}  ${r.verdict.padEnd(wv)}  ${r.detail}`);
  const failed = rows.filter((r) => r.verdict === 'FAIL' && !r.step.startsWith('4'));
  console.log(
    `\np3-check: ${failed.length === 0 ? 'OK' : `FAILED (${failed.length})`} — see quality/p3/RUNBOOK.md for what to do on each failure`,
  );
  process.exit(failed.length === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error(`p3-check: ${error.message}`);
  process.exit(2);
});
