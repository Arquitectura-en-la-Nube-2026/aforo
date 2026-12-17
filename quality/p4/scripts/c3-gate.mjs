#!/usr/bin/env node
// C3 IP rate-limit gate (tasks/cristian.md §2; review 32 BLOCKER, DEVIATIONS section 15). After the GATE smoke
// (`make p4-run SCENARIO=c3 VARIANT=GATE PHASE=base REP=0`) count the DISTINCT client IPs the gateway saw on the queue
// join/stream routes of the run's event and decide, with the numbers on one line:
//   GATE-A  distinct IPs >= requiredIps AND the smoke exercised the quota AND 0 x 429 on the queue routes
//           -> run C3 with the limiter intact;
//   GATE-B  otherwise (too few distinct IPs, or any 429 during the smoke)
//           -> representational equivalence (RATE_LIMIT_QUEUE_PER_MIN raised by Terraform only during C3, declared validity
//              threat; default while blocked).
// requiredIps = ceil(planned buyers x requests per buyer / RATE_LIMIT_QUEUE_PER_MIN): the real wave is 3,000 buyers, each sends a
// join and a stream open (>= 2 requests, no retry), and the gateway allows RATE_LIMIT_QUEUE_PER_MIN (60) per client IP per
// minute, so the whole wave needs >= 100 distinct IPs (a task of 100 buyers alone is 200 requests/min). The quota is read from the
// run's env.json (the served gateway config), the buyers from c3-sse SHAPES: no literal here. Cloud Run job tasks may share
// egress IPs: the count is empirical, never assumed from the task number.
// The smoke must exercise the quota: it sends >= (quota + 1) x requiredIps requests in one minute (scenarios.json GATE), so with
// fewer than requiredIps distinct IPs some IP would exceed the quota and show 429 (pigeonhole). A smoke that sent less is
// INCOMPLETE, not GATE-A.
// The decision is HUMAN-ONLY (Julián); this tool only reports. The count needs a client IP, which exists only in the Cloud
// Run request log (httpRequest.remoteIp), NOT in the application lines that p4-run exports into logs.ndjson (they carry no IP).
// So the tool looks for remoteIp in logs.ndjson and in an optional second export, and when there is none it prints the
// read-only export command for the operator (it never runs gcloud) and exits 3 (INCOMPLETE).
//   node quality/p4/scripts/c3-gate.mjs quality/p4/evidence/c3-gate-base-r0 [--requests <file.ndjson|.json>]
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { readJson, readNdjson, readTaskNdjson } from '../lib/common.mjs';
import { SHAPES } from './c3-sse.mjs';

const GATEWAY = 'aforo-gateway';
const REQUESTS_PER_BUYER = 2; // one join + one stream open per buyer, one attempt, no retry (c3-sse.mjs)
const QUEUE_URL = (eventId) => new RegExp(`/api/v1/queue/${eventId}/(join|stream)(\\?|$)`);

/** Entries (Cloud Logging JSON) -> [{ ip, route, ms }] for the gateway's queue routes of the event. */
export function gatewayClientIps(entries, eventId) {
  const re = QUEUE_URL(eventId);
  const out = [];
  for (const e of entries) {
    const svc = e.resource?.labels?.service_name;
    if (svc && svc !== GATEWAY) continue;
    const ip = e.httpRequest?.remoteIp ?? e.jsonPayload?.remoteIp ?? null;
    const url = e.httpRequest?.requestUrl ?? e.jsonPayload?.route ?? '';
    const m = re.exec(String(url).replace(/^https?:\/\/[^/]+/, ''));
    if (!ip || !m) continue;
    out.push({ ip, route: m[1], status: Number(e.httpRequest?.status ?? e.jsonPayload?.status ?? 0), ms: Date.parse(e.timestamp ?? e.httpRequest?.requestTime ?? '') });
  }
  return out;
}

/** The read-only command that exports the request log lines the gate needs (printed, never executed). */
export function exportCommand({ project, eventId, startIso, endIso, out }) {
  const filter = `logName="projects/${project}/logs/run.googleapis.com%2Frequests" AND resource.labels.service_name="${GATEWAY}" AND httpRequest.requestUrl:"/api/v1/queue/${eventId}/" AND timestamp>="${startIso}" AND timestamp<="${endIso}"`;
  return `gcloud logging read '${filter}' --project ${project} --format=json --order=asc --limit=1000000 > ${out}`;
}

/** Quota per client IP per minute of the gateway as served (env.json), or null. Lowest value over the revisions: conservative. */
export function quotaOf(env) {
  const v = (env?.units?.gateway?.revisions ?? []).map((r) => Number(r?.config?.env?.RATE_LIMIT_QUEUE_PER_MIN)).filter((n) => Number.isFinite(n) && n > 0);
  return v.length ? Math.min(...v) : null;
}

/** Buyers of the real C3 wave (BASE and FLASH are both 3,000): the largest of the variants. */
export const plannedBuyers = (shapes = SHAPES) => Math.max(...Object.values(shapes).map((phases) => phases.reduce((a, p) => a + p.buyers, 0)));

export const requiredIps = (buyers, quota, perBuyer = REQUESTS_PER_BUYER) => Math.ceil((buyers * perBuyer) / quota);

export function decide({ run, env, logEntries, requestEntries = [], series = [], shapes = SHAPES }) {
  const hits = gatewayClientIps([...logEntries, ...requestEntries], run.eventId);
  const perIp = {};
  for (const h of hits) perIp[h.ip] = (perIp[h.ip] ?? 0) + 1;
  const distinct = Object.keys(perIp).length;
  const quota = quotaOf(env);
  const buyers = plannedBuyers(shapes);
  const required = quota ? requiredIps(buyers, quota) : null;
  const queueRows = series.filter((r) => r.pop === 'join' || r.pop === 'stream');
  const sent = queueRows.length;
  const rateLimited = queueRows.filter((r) => r.status === 429);
  const logged429 = hits.filter((h) => h.status === 429).length;
  const needSent = quota && required ? (quota + 1) * required : null;
  const facts = {
    run: run.runId,
    tasks: Number(run.tasks),
    quotaPerIpPerMin: quota,
    plannedBuyers: buyers,
    requestsPerBuyer: REQUESTS_PER_BUYER,
    requiredDistinctIps: required,
    distinctRemoteIps: distinct,
    requestsSent: sent,
    requestsSentNeeded: needSent,
    requestsWithIp: hits.length,
    meanRequestsPerIp: distinct ? Math.round((hits.length / distinct) * 10) / 10 : 0,
    maxRequestsOnOneIp: Object.values(perIp).length ? Math.max(...Object.values(perIp)) : 0,
    clientSide429: rateLimited.length,
    gatewayLog429: logged429,
    clientSide429ByAnswer: rateLimited.reduce((a, r) => ({ ...a, [`${r.answeredBy ?? '?'}:${r.code ?? ''}`]: (a[`${r.answeredBy ?? '?'}:${r.code ?? ''}`] ?? 0) + 1 }), {}),
    cooldownVerified: run.cooldownVerified ?? null,
  };
  if (!quota) return { verdict: 'INCOMPLETE', recommendation: null, facts, reason: 'RATE_LIMIT_QUEUE_PER_MIN not found in env.json (units.gateway.revisions[].config.env)' };
  if (!hits.length) return { verdict: 'INCOMPLETE', recommendation: null, facts, reason: 'no log entry carries a client IP (httpRequest.remoteIp) on the queue routes of this event' };
  const numbers = `${distinct} distinct IPs vs ${required} required (ceil(${buyers} x ${REQUESTS_PER_BUYER} / ${quota})); ${sent} requests sent (>= ${needSent} needed), ${facts.meanRequestsPerIp} per IP on average, max ${facts.maxRequestsOnOneIp} on one IP; 429: ${rateLimited.length} client / ${logged429} gateway log`;
  if (sent < needSent) return { verdict: 'INCOMPLETE', recommendation: null, facts, reason: `the smoke sent ${sent} < ${needSent} requests: it cannot exercise the quota (${numbers})` };
  const a = distinct >= required && rateLimited.length === 0 && logged429 === 0;
  return {
    verdict: a ? 'GATE-A' : 'GATE-B',
    recommendation: a ? '(a) run C3 with the limiter intact: the egress IPs carry the wave under the per-IP quota' : '(b) representational equivalence: RATE_LIMIT_QUEUE_PER_MIN raised by Terraform only during C3 (declared validity threat; limiter verified in C4)',
    facts,
    reason: a ? numbers : `${distinct < required ? 'tasks share egress IPs (too few distinct IPs); ' : ''}${rateLimited.length + logged429 > 0 ? 'the limiter throttled the smoke; ' : ''}${numbers}`,
  };
}

function main(argv) {
  const dir = argv.find((a) => !a.startsWith('--'));
  if (!dir) {
    console.error('usage: c3-gate.mjs <evidence dir of the GATE run> [--requests <exported request log>]');
    process.exit(2);
  }
  const run = readJson(path.join(dir, 'run.json'));
  const logEntries = readNdjson(path.join(dir, 'logs.ndjson'));
  const ri = argv.indexOf('--requests');
  let requestEntries = [];
  if (ri >= 0) {
    const text = readFileSync(argv[ri + 1], 'utf8').trim();
    requestEntries = text.startsWith('[') ? JSON.parse(text) : text.split('\n').filter(Boolean).map((l) => JSON.parse(l));
  }
  const res = decide({ run, env: readJson(path.join(dir, 'env.json'), {}), logEntries, requestEntries, series: readTaskNdjson(dir, 'series') });
  console.log(JSON.stringify(res.facts, null, 2));
  if (res.verdict === 'INCOMPLETE') {
    const project = process.env.PROJECT || 'aforo-teamf';
    const out = path.join(dir, 'gate-requests.json');
    console.log(`c3 gate | INCOMPLETE | ${res.reason}`);
    console.log('Export the Cloud Run request log of the run window (read-only) and re-run with --requests:');
    console.log(exportCommand({ project, eventId: run.eventId, startIso: new Date(Date.parse(run.start) - 60_000).toISOString(), endIso: new Date(Date.parse(run.end) + 120_000).toISOString(), out }));
    console.log(`node quality/p4/scripts/c3-gate.mjs ${dir} --requests ${out}`);
    process.exit(3);
  }
  console.log(`c3 gate | ${res.verdict} | ${res.reason} | recommendation ${res.recommendation} | decision: HUMAN-ONLY (Julian); default while blocked = (b)`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));
