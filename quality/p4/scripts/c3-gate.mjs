#!/usr/bin/env node
// C3 IP rate-limit gate (tasks/cristian.md §2): after the GATE smoke (`make p4-run SCENARIO=c3 VARIANT=GATE PHASE=base REP=0`,
// 30 tasks x 30 s, sale open) count the DISTINCT client IPs the gateway saw on the queue join/stream routes of the run's
// event, and recommend:
//   (a) distinct IPs >= tasks  -> run C3 with the limiter intact (every task is a different IP, like 3,000 real buyers);
//   (b) otherwise              -> representational equivalence (RATE_LIMIT_QUEUE_PER_MIN raised by Terraform only during C3,
//                                 declared as a validity threat; default while blocked).
// The decision is HUMAN-ONLY (Julián); this tool only reports. The count needs a client IP, which exists only in the Cloud
// Run request log (httpRequest.remoteIp), NOT in the application lines that p4-run exports into logs.ndjson (they carry no IP).
// So the tool looks for remoteIp in logs.ndjson and in an optional second export, and when there is none it prints the
// read-only export command for the operator (it never runs gcloud) and exits 3 (INCOMPLETE).
//   node quality/p4/scripts/c3-gate.mjs quality/p4/evidence/c3-gate-base-r0 [--requests <file.ndjson|.json>]
// No threshold literals: the number of IPs required is the number of tasks of the run (run.json).
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { readJson, readNdjson, readTaskNdjson } from '../lib/common.mjs';

const GATEWAY = 'aforo-gateway';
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
    out.push({ ip, route: m[1], ms: Date.parse(e.timestamp ?? e.httpRequest?.requestTime ?? '') });
  }
  return out;
}

/** The read-only command that exports the request log lines the gate needs (printed, never executed). */
export function exportCommand({ project, eventId, startIso, endIso, out }) {
  const filter = `logName="projects/${project}/logs/run.googleapis.com%2Frequests" AND resource.labels.service_name="${GATEWAY}" AND httpRequest.requestUrl:"/api/v1/queue/${eventId}/" AND timestamp>="${startIso}" AND timestamp<="${endIso}"`;
  return `gcloud logging read '${filter}' --project ${project} --format=json --order=asc --limit=1000000 > ${out}`;
}

export function decide({ run, logEntries, requestEntries = [], series = [] }) {
  const tasks = Number(run.tasks);
  const hits = gatewayClientIps([...logEntries, ...requestEntries], run.eventId);
  const perIp = {};
  for (const h of hits) perIp[h.ip] = (perIp[h.ip] ?? 0) + 1;
  const distinct = Object.keys(perIp).length;
  const rateLimited = series.filter((r) => r.pop === 'join' || r.pop === 'stream').filter((r) => r.status === 429);
  const facts = {
    run: run.runId,
    tasks,
    distinctRemoteIps: distinct,
    requestsWithIp: hits.length,
    maxRequestsOnOneIp: Object.values(perIp).length ? Math.max(...Object.values(perIp)) : 0,
    clientSide429: rateLimited.length,
    clientSide429ByAnswer: rateLimited.reduce((a, r) => ({ ...a, [`${r.answeredBy ?? '?'}:${r.code ?? ''}`]: (a[`${r.answeredBy ?? '?'}:${r.code ?? ''}`] ?? 0) + 1 }), {}),
    cooldownVerified: run.cooldownVerified ?? null,
  };
  if (!hits.length) return { verdict: 'INCOMPLETE', recommendation: null, facts, reason: 'no log entry carries a client IP (httpRequest.remoteIp) on the queue routes of this event' };
  const a = distinct >= tasks;
  return {
    verdict: a ? 'GATE-A' : 'GATE-B',
    recommendation: a ? '(a) run C3 with the limiter intact: every task reaches the gateway from its own IP' : '(b) representational equivalence: RATE_LIMIT_QUEUE_PER_MIN raised by Terraform only during C3 (declared validity threat; limiter verified in C4)',
    facts,
    reason: a ? `${distinct} distinct IPs >= ${tasks} tasks` : `${distinct} distinct IPs < ${tasks} tasks: tasks share egress IPs, the per-IP quota would throttle modelled buyers`,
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
  const res = decide({ run, logEntries, requestEntries, series: readTaskNdjson(dir, 'series') });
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
