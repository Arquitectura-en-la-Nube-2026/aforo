#!/usr/bin/env node
// Operator-side seed of a fresh event per run (README §5), reusing the P3 seed-job override
// (quality/p3/seed/qa-seed.mjs: same image, identity, secrets and Cloud SQL as aforo-catalog-seed;
// upsert -> outbox -> bus) and the P3 id scheme (quality/p3/shared/qa-ids.mjs).
//
//   node quality/p4/lib/seed.mjs --ns p4-<run-id> --capacity 2000 --ttl 480 --max 4 --sales-start-offset -60
//        [--warmup] [--dry-run] [--wait-base-url <gateway url>]
// Prints one JSON line: { eventId, sectorId, warmupEventId, warmupSectorId, capacity }.
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { PROGRAM, gcloudArgs } from '../../p3/seed/qa-seed.mjs';
import { qaId } from '../../p3/shared/qa-ids.mjs';

const DAY = 86_400_000;
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
const SLOT = 'P4';

export function eventIds(ns) {
  return { eventId: qaId(ns, SLOT, 'event'), sectorId: qaId(ns, SLOT, 'sector:General') };
}

/** SeedEvent (services/catalog/src/seed/seed-data.ts shape) of a P4 event. */
export function buildEvent({ ns, capacity, ttlSec, maxPerPerson, salesStartOffsetSec }, now = Date.now()) {
  const { eventId, sectorId } = eventIds(ns);
  const opens = now + salesStartOffsetSec * 1000;
  const closes = Math.max(now, opens) + 2 * DAY;
  return {
    id: eventId,
    name: `QA ${ns}`,
    venue: 'QA Venue',
    startsAt: iso(closes + DAY),
    salesOpensAt: iso(opens),
    salesClosesAt: iso(closes),
    sectors: [{ id: sectorId, name: 'General', capacity, priceCents: 10_000_000 }],
    rules: { maxTicketsPerPerson: maxPerPerson, reservationTtlSeconds: ttlSec, openingWindowSeconds: 0 },
  };
}

/**
 * Seeds the run's event (+ a warm-up event `<ns>-warm` with the same rules, sale open) in ONE
 * execution of the seed job. Returns the ids.
 */
export function seedEvent({ ns, capacity, ttlSec = 480, maxPerPerson = 4, salesStartOffsetSec = -60, warmup = false, dryRun = false }) {
  const now = Date.now();
  const events = [buildEvent({ ns, capacity, ttlSec, maxPerPerson, salesStartOffsetSec }, now)];
  const warmNs = `${ns}-warm`;
  if (warmup) events.push(buildEvent({ ns: warmNs, capacity: 100_000, ttlSec, maxPerPerson, salesStartOffsetSec: -60 }, now));
  const args = gcloudArgs(Buffer.from(JSON.stringify(events)).toString('base64'), Buffer.from(PROGRAM).toString('base64'));
  if (dryRun) {
    console.error(JSON.stringify(events, null, 2));
    console.error(`# dry run: gcloud ${args.slice(0, 9).join(' ')} --update-env-vars=... --args=...`);
  } else {
    const r = spawnSync('gcloud', args, { stdio: ['ignore', 'inherit', 'inherit'] });
    if (r.status !== 0) throw new Error(`seed job execution failed (exit ${r.status})`);
  }
  const ids = eventIds(ns);
  const warm = warmup ? eventIds(warmNs) : { eventId: '', sectorId: '' };
  return { ...ids, warmupEventId: warm.eventId, warmupSectorId: warm.sectorId, capacity };
}

/** Waits (by condition, max `timeoutMs`) until the gateway serves the event's availability with the sector. */
export async function waitAvailability(baseUrl, eventId, sectorId, timeoutMs = 300_000) {
  const deadline = Date.now() + timeoutMs;
  let last = '';
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl.replace(/\/+$/, '')}/api/v1/events/${eventId}/availability`, {
        signal: AbortSignal.timeout(10_000),
      });
      last = `HTTP ${res.status}`;
      if (res.ok && JSON.stringify(await res.json()).includes(sectorId)) return true;
    } catch (error) {
      last = error.message;
    }
    await new Promise((r) => setTimeout(r, 5000));
  }
  throw new Error(`availability of ${eventId} not visible through the gateway after ${timeoutMs / 1000} s (${last})`);
}

function parseArgs(argv) {
  const o = { ns: '', capacity: 0, ttlSec: 480, maxPerPerson: 4, salesStartOffsetSec: -60, warmup: false, dryRun: false, waitBaseUrl: '' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === '--ns') o.ns = next();
    else if (a === '--capacity') o.capacity = Number(next());
    else if (a === '--ttl') o.ttlSec = Number(next());
    else if (a === '--max') o.maxPerPerson = Number(next());
    else if (a === '--sales-start-offset') o.salesStartOffsetSec = Number(next());
    else if (a === '--warmup') o.warmup = true;
    else if (a === '--dry-run') o.dryRun = true;
    else if (a === '--wait-base-url') o.waitBaseUrl = next();
    else throw new Error(`unknown argument ${a}`);
  }
  if (!/^p4-[a-z0-9-]+$/.test(o.ns) || !(o.capacity > 0)) throw new Error('usage: seed.mjs --ns p4-<run-id> --capacity <n> [...]');
  return o;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  (async () => {
    const o = parseArgs(process.argv.slice(2));
    const ids = seedEvent(o);
    if (o.waitBaseUrl && !o.dryRun) {
      await waitAvailability(o.waitBaseUrl, ids.eventId, ids.sectorId);
      if (ids.warmupEventId) await waitAvailability(o.waitBaseUrl, ids.warmupEventId, ids.warmupSectorId);
    }
    console.log(JSON.stringify(ids));
  })().catch((error) => {
    console.error(`p4 seed: ${error.message}`);
    process.exit(1);
  });
}
