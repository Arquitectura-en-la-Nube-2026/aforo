#!/usr/bin/env node
// QA seed generator (test-only). Seeds QA namespaces through the product's own path: an execution
// override of the Cloud Run job aforo-catalog-seed (same image, identity, secrets and Cloud SQL;
// upsert -> outbox -> bus). Inventory and queue project the events by themselves.
//
//   node quality/p3/seed/qa-seed.mjs --ns a,b,c [--force] [--dry-run] [--print-ids]
//
// Only the project owner can run it for real (run.jobs.runWithOverrides). --dry-run prints the
// events JSON and the gcloud command without executing anything.
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { SLOT_DEFS, SLOT_NAMES, isSeedableNamespace, slotIds } from '../shared/qa-ids.mjs';

const PROJECT = process.env.PROJECT || 'aforo-dev-teamf';
const REGION = process.env.REGION || 'southamerica-east1';
const JOB = 'aforo-catalog-seed';
const API_BASE_URL = (
  process.env.API_BASE_URL || 'https://aforo-gateway-68220265740.southamerica-east1.run.app'
).replace(/\/+$/, '');
const DAY = 24 * 3_600_000;

/**
 * Program evaluated inside the job's container (WORKDIR /repo/services/catalog). It replicates
 * main() of services/catalog/src/seed/seed.ts with the QA events in place of the product's:
 * SEED_EVENTS is a mutable exported array and seed() reads it through the module binding.
 * It travels base64-encoded in an env var; requires resolve from the container's WORKDIR.
 */
export const PROGRAM = String.raw`
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const { OutboxPublisher, PubSubRestTransport, runWithCorrelation, StructuredLogger } = require('@aforo/common');
const { loadCatalogConfig } = require('./dist/config/catalog-config');
const { PgOutboxStore } = require('./dist/messaging/stores');
const { SEED_EVENTS } = require('./dist/seed/seed-data');
const { seed } = require('./dist/seed/seed');

async function qaSeed() {
  const qaEvents = JSON.parse(Buffer.from(process.env.QA_EVENTS_B64, 'base64').toString('utf8'));
  SEED_EVENTS.splice(0, Infinity, ...qaEvents);
  const config = loadCatalogConfig();
  const logger = new StructuredLogger('catalog-qa-seed');
  const db = new Pool({ connectionString: config.databaseUrl, max: 1, connectionTimeoutMillis: 10000 });
  const correlationId = randomUUID();
  try {
    await runWithCorrelation({ correlationId }, async () => {
      const events = await seed(db, config);
      logger.write('INFO', 'qa_seed.applied', {
        event: 'qa_seed_applied',
        correlationId,
        events: events.map((e) => ({ id: e.id, name: e.name, saleState: e.saleState })),
      });
      const publisher = new OutboxPublisher(new PgOutboxStore(db), new PubSubRestTransport({ projectId: config.gcpProjectId }));
      try {
        const published = await publisher.flush();
        logger.write('INFO', 'qa_seed.published', { event: 'qa_seed_published', correlationId, published });
      } catch (error) {
        logger.write('WARNING', 'qa_seed.publish_deferred', {
          event: 'qa_seed_publish_deferred',
          correlationId,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    });
  } finally {
    await db.end();
  }
}

qaSeed().catch((error) => {
  process.stderr.write(JSON.stringify({ severity: 'CRITICAL', message: 'qa_seed_failed', error: error instanceof Error ? error.message : String(error) }) + '\n');
  process.exit(1);
});
`;

/** `node -e` bootstrap: decodes and evaluates QA_PROGRAM_B64. Must not contain '@' (gcloud list delimiter below). */
export const BOOTSTRAP = 'eval(Buffer.from(process.env.QA_PROGRAM_B64, "base64").toString("utf8"))';

const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');

/** startsAt base: official / official-spare / rehearsal on catalog page 1 (now+21d); dev-* far away (now+300d). */
const startsBaseMs = (ns, now) => now + (ns.startsWith('dev-') ? 300 : 21) * DAY;

/** The SeedEvent[] (services/catalog/src/seed/seed-data.ts shape) of one namespace. */
export function buildEvents(ns, now = Date.now()) {
  return SLOT_NAMES.map((slot) => {
    const def = SLOT_DEFS[slot];
    const ids = slotIds(ns, slot);
    const opens = now + def.opensOffsetMs;
    const closes = now + def.closesOffsetMs;
    // startsAt never precedes the end of the sale (SCHED: at least close + 1 day).
    const starts = Math.max(startsBaseMs(ns, now), closes + DAY);
    return {
      id: ids.eventId,
      name: `QA ${ns} ${slot}`,
      venue: 'QA Venue',
      startsAt: iso(starts),
      salesOpensAt: iso(opens),
      salesClosesAt: iso(closes),
      sectors: def.sectors.map((s) => ({
        id: ids.sectors[s.name],
        name: s.name,
        capacity: s.capacity,
        priceCents: s.priceCents,
      })),
      rules: { ...def.rules },
    };
  });
}

export function gcloudArgs(eventsB64, programB64) {
  return [
    'run',
    'jobs',
    'execute',
    JOB,
    '--project',
    PROJECT,
    '--region',
    REGION,
    '--wait',
    // '^@^' switches gcloud's list delimiter from ',' to '@' (gcloud topic escaping): base64 has no '@'.
    `--update-env-vars=^@^QA_EVENTS_B64=${eventsB64}@QA_PROGRAM_B64=${programB64}`,
    `--args=^@^-e@${BOOTSTRAP}`,
  ];
}

const shellQuote = (a) => (/^[\w@%+=:,./^-]+$/.test(a) ? a : `'${a.replace(/'/g, `'\\''`)}'`);

function parseArgs(argv) {
  const opts = { ns: [], force: false, dryRun: false, printIds: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--ns')
      opts.ns = (argv[++i] || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    else if (a.startsWith('--ns='))
      opts.ns = a
        .slice(5)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    else if (a === '--force') opts.force = true;
    else if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--print-ids') opts.printIds = true;
    else throw new Error(`Unknown argument ${a}`);
  }
  return opts;
}

/** "One namespace = one clean run": abort if MAIN already exists, unless --force. */
async function guardFresh(namespaces) {
  const problems = [];
  for (const ns of namespaces) {
    const { eventId } = slotIds(ns, 'MAIN');
    let status;
    try {
      status = (
        await fetch(`${API_BASE_URL}/api/v1/events/${eventId}`, {
          signal: AbortSignal.timeout(20_000),
        })
      ).status;
    } catch (error) {
      problems.push(`${ns}: cannot check whether it is seeded (${error.message}); is dev on?`);
      continue;
    }
    if (status === 200)
      problems.push(
        `${ns}: already seeded (MAIN ${eventId} answers 200). One namespace = one clean run; use a new namespace, or --force to re-emit on purpose`,
      );
    else if (status !== 404)
      problems.push(
        `${ns}: cannot check whether it is seeded (GET /events/${eventId} -> ${status})`,
      );
  }
  return problems;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.ns.length === 0)
    throw new Error('usage: qa-seed.mjs --ns a,b,c [--force] [--dry-run] [--print-ids]');
  const invalid = opts.ns.filter((ns) => !isSeedableNamespace(ns));
  if (invalid.length)
    throw new Error(
      `Invalid namespace(s) ${invalid.join(', ')}: must match ^(official|official-spare|rehearsal|dev-[a-z-]+)$`,
    );

  const now = Date.now();
  const events = opts.ns.flatMap((ns) => buildEvents(ns, now));

  if (opts.printIds) {
    for (const ns of opts.ns) {
      for (const slot of SLOT_NAMES) {
        const ids = slotIds(ns, slot);
        console.log(`${ns}\t${slot}\tevent\t${ids.eventId}`);
        for (const [name, id] of Object.entries(ids.sectors))
          console.log(`${ns}\t${slot}\t${name}\t${id}`);
      }
    }
  }

  const eventsB64 = Buffer.from(JSON.stringify(events)).toString('base64');
  const programB64 = Buffer.from(PROGRAM).toString('base64');
  const args = gcloudArgs(eventsB64, programB64);

  if (opts.dryRun) {
    console.log(JSON.stringify(events, null, 2));
    console.log(
      `\n# dry run: not executed (${events.length} events, env payload ${eventsB64.length + programB64.length} bytes)`,
    );
    console.log(['gcloud', ...args].map(shellQuote).join(' '));
    return;
  }

  if (!opts.force) {
    const problems = await guardFresh(opts.ns);
    if (problems.length) {
      for (const p of problems) console.error(`qa-seed: ${p}`);
      process.exit(1);
    }
  }

  console.log(
    `qa-seed: seeding ${opts.ns.join(', ')} (${events.length} events) through ${JOB} with an execution override`,
  );
  const run = spawnSync('gcloud', args, { stdio: 'inherit' });
  if (run.status !== 0) {
    console.error(
      `qa-seed: ${JOB} execution failed (exit ${run.status ?? run.signal}). See the job's logs (event=qa_seed_failed).`,
    );
    process.exit(run.status || 1);
  }
  console.log(
    'qa-seed: done. Inventory and queue project the events from the bus; run make p3-check RUN=<ns> to verify.',
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`qa-seed: ${error.message}`);
    process.exit(1);
  });
}
