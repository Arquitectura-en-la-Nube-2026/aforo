#!/usr/bin/env node
// AC3 — sector hoarding without the queue (tasks/sergio.md §2; scenarios.json c4.AC3, durationS 120).
// Attack model: 25 identities x 4 seats each (= 100 = the seeded sector capacity), POST /api/v1/orders
// directly, never joining the queue (no X-Forwarded-For games, no X-Queue-Pass at all: an attacker who
// skipped the queue has none to forward — D-07, "the pass is forwarded and never verified downstream",
// is exercised as-is, not bypassed by the script). Each identity renews its hold once its reservation
// expires (seed.ttlSec, TTL30): an early retry would just hit 409 ACTIVE_RESERVATION_EXISTS (the
// per-buyer "one ACTIVE reservation" unique constraint, services/inventory ReservationsService.reserve),
// so renewal is scheduled strictly AFTER expiresAt.
//
// Response measure (thresholds.json C4, variant AC3): X3 (descriptive, no verdict) = time for one
// attacker to hold 100 % of the sector, and whether renewal sustains it; X2 (log identifiability) also
// applies to AC3. X1 ("successful exploits / attempts") does NOT apply to AC3 (its `variants` list
// excludes AC3): the guide calls AC3 "successful by construction" because D-07 is already a known gap,
// so this script measures IMPACT, it does not re-prove the gap exists.
//
// Output (series.ndjson, pop='ac3'): one row per reservation attempt (initial + every renewal):
//   { t, scenario: 'measure', pop: 'ac3', status, duration_ms, cid, idem, ac: 'AC3', identity, attempt,
//     success (201), code, answeredBy, reservationId, expiresAt, quantity }
import { BASE_URL, DRY, EVENT_ID, SECTOR_ID, SECTOR_CAPACITY, classifyAnswer, cidOf, emailOf, iso, log, loginAll, row, sleep, writeSummary } from './common.mjs';

const IDENTITIES = Number(process.env.P4_AC3_IDENTITIES || 25);
const SEATS_PER_IDENTITY = Number(process.env.P4_AC3_SEATS || 4); // 25 x 4 = 100 = sector capacity
const DURATION_MS = Number(process.env.P4_AC3_DURATION_MS || 120_000);
const RENEW_MARGIN_MS = 1_000; // renew just after expiry, never before
const REQUEST_TIMEOUT_MS = 20_000;

async function reserve(token, identity, attempt) {
  const cid = cidOf('ac3');
  const idem = `p4-ac3-${identity}-${attempt}`;
  const start = Date.now();
  const out = { identity, attempt, status: 0, code: null, answeredBy: 'none', reservationId: null, expiresAt: null };
  try {
    const res = await fetch(`${BASE_URL}/api/v1/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Correlation-Id': cid, Authorization: `Bearer ${token}`, 'Idempotency-Key': idem },
      body: JSON.stringify({ eventId: EVENT_ID, sectorId: SECTOR_ID, quantity: SEATS_PER_IDENTITY }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    out.status = res.status;
    if (res.status === 201) {
      out.answeredBy = 'app';
      const body = await res.json().catch(() => ({}));
      out.reservationId = typeof body?.reservationId === 'string' ? body.reservationId : null;
      out.expiresAt = typeof body?.expiresAt === 'string' ? body.expiresAt : null;
    } else {
      Object.assign(out, await classifyAnswer(res));
    }
  } catch {
    /* status stays 0: no answer within the timeout */
  }
  out.ms = Date.now() - start;
  out.cid = cid;
  out.idem = idem;
  return out;
}

async function identityLoop(token, identity, deadlineMs) {
  let attempt = 0;
  const cycles = [];
  while (Date.now() < deadlineMs) {
    attempt += 1;
    const r = await reserve(token, identity, attempt);
    const success = r.status === 201;
    cycles.push({ attempt, end: Date.now(), success, status: r.status, code: r.code });
    row({
      t: iso(),
      scenario: 'measure',
      pop: 'ac3',
      status: r.status,
      duration_ms: r.ms,
      cid: r.cid,
      idem: r.idem,
      ac: 'AC3',
      identity,
      attempt,
      quantity: SEATS_PER_IDENTITY,
      success,
      code: r.code,
      answeredBy: r.answeredBy,
      reservationId: r.reservationId,
      expiresAt: r.expiresAt,
    });
    if (!success) {
      // A failure that is not "already holding" (e.g. SOLD_OUT because someone else grabbed the seats
      // first) is retried shortly after; "already holding" never happens here (we always wait for expiry).
      await sleep(Math.min(2000, Math.max(0, deadlineMs - Date.now())));
      continue;
    }
    const expiresMs = r.expiresAt ? Date.parse(r.expiresAt) : Date.now() + 30_000;
    const waitMs = Math.max(0, expiresMs - Date.now() + RENEW_MARGIN_MS);
    await sleep(Math.min(waitMs, Math.max(0, deadlineMs - Date.now())));
  }
  return { identity, attempts: attempt, cycles };
}

async function main() {
  const emails = Array.from({ length: IDENTITIES }, (_, i) => emailOf(i, 'ac3'));
  const tokens = await loginAll(emails);
  log('ac3 start', { identities: IDENTITIES, seatsPerIdentity: SEATS_PER_IDENTITY, capacity: SECTOR_CAPACITY, durationMs: DURATION_MS, dry: DRY });

  const t0 = Date.now();
  const deadlineMs = t0 + DURATION_MS;
  const results = await Promise.all(tokens.map((token, i) => identityLoop(token, i, deadlineMs)));

  const attempts = results.reduce((a, r) => a + r.attempts, 0);
  writeSummary({ ac3: { identities: IDENTITIES, seatsPerIdentity: SEATS_PER_IDENTITY, capacity: SECTOR_CAPACITY, startedAt: iso(t0), durationMs: DURATION_MS } }, attempts);
  log('ac3 end', { attempts, identities: IDENTITIES });
}

main().catch((error) => {
  console.error(JSON.stringify({ severity: 'ERROR', message: 'ac3 failed', error: String(error.stack || error.message) }));
  process.exit(1);
});
