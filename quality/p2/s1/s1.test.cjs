'use strict';
// S1 — inventory ↔ Postgres (K1). Guide: quality/p2/tasks/s1-cristian.md.
// Real: the inventory service (child process from dist/) and its PostgreSQL 17. Outside: orders (the
// test calls inventory's internal API as orders would, DECISIONS.md #10).
// Oracle: an independent pg connection to inventory's database (the other side of K1), never only
// the service's response.
const test = require('node:test');
const assert = require('node:assert/strict');
const h = require('../harness/index.cjs');

const CAPACITY = 40000; // above smallint's 32767 (DEF-3), far below int4's 2147483647
const INT4_MAX_PLUS_1 = 2147483648; // the first quantity an `integer` column cannot hold

const env = {};

test.before(async () => {
  env.pg = await h.startPostgres(['inventory']);
  env.inventory = await h.startService('inventory', h.baseEnv('inventory', { DATABASE_URL: env.pg.urlFor('inventory') }));
}, { timeout: 300000 });

test.after(async () => {
  for (const party of [env.inventory, env.pg]) {
    if (party) await party.stop().catch((error) => console.error(`stop failed: ${error.message}`));
  }
});

test.beforeEach(async () => {
  await env.pg.truncateAll('inventory');
});

// ---- helpers ------------------------------------------------------------------------------------

/** POST /internal/v1/reservations as orders would: fresh buyer and Idempotency-Key on every call. */
async function reserve(fixture, quantity) {
  const buyerId = h.ids.v4();
  const response = await fetch(`${env.inventory.url}/internal/v1/reservations`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Idempotency-Key': h.ids.v4(),
      'X-Correlation-Id': h.ids.v4(),
    },
    body: JSON.stringify({ eventId: fixture.eventId, sectorId: fixture.sectorId, quantity, buyerId }),
  });
  return { status: response.status, body: await response.json(), buyerId };
}

/** The other side of K1: the reservation rows and the seat counter Postgres holds for the fixture's sector. */
async function stored(fixture) {
  const reservations = await env.pg.query(
    'inventory',
    `SELECT id, buyer_id, status, quantity, unit_price_cents, total_cents,
            extract(epoch FROM expires_at) * 1000 AS expires_at_ms,
            extract(epoch FROM expires_at - created_at) AS ttl_seconds
     FROM reservation WHERE event_id = $1 AND sector_id = $2`,
    fixture.eventId,
    fixture.sectorId,
  );
  const [sector] = await env.pg.query(
    'inventory',
    'SELECT available FROM sector_availability WHERE event_id = $1 AND sector_id = $2',
    fixture.eventId,
    fixture.sectorId,
  );
  return { reservations, available: sector.available };
}

// ---- cases --------------------------------------------------------------------------------------

test('TC-S1-01 inventory reaches Postgres and a reservation round-trips through K1', async () => {
  // Connectivity: readiness runs inventory's database check over K1. The answer alone is the caller's
  // side, so Postgres is asked too: one of the service's connections ran the ping after t0.
  const [{ t0 }] = await env.pg.query('inventory', 'SELECT clock_timestamp() AS t0');
  const ready = await fetch(`${env.inventory.url}/health/ready`);
  assert.equal(ready.status, 200);
  assert.equal((await ready.json()).status, 'ok');
  const pings = await env.pg.query(
    'inventory',
    `SELECT pid FROM pg_stat_activity
     WHERE datname = current_database() AND pid <> pg_backend_pid() AND query = 'SELECT 1' AND query_start >= $1`,
    t0,
  );
  assert.ok(pings.length >= 1, 'Postgres saw the readiness ping (SELECT 1) from inventory');

  const fixture = await h.seed(env.pg); // capacity 10, 5000 cents, at most 4 per person, TTL 480 s
  const { status, body, buyerId } = await reserve(fixture, 3);
  assert.equal(status, 201, JSON.stringify(body));

  // Round trip: what was sent and what the service answered is what Postgres stored (inventory.yaml,
  // CreateReservationRequest and Reservation).
  const { reservations, available } = await stored(fixture);
  assert.equal(reservations.length, 1, 'one reservation row for the sector');
  const [row] = reservations;
  assert.equal(row.id, body.reservationId);
  assert.equal(row.buyer_id, buyerId);
  assert.equal(row.quantity, 3);
  // Step 1 of createReservation: the counter goes down by the quantity (10 - 3), not to any lower value.
  assert.equal(available, fixture.capacity - 3);
  assert.equal(body.status, 'ACTIVE');
  assert.equal(row.status, body.status);
  // bigint columns arrive as strings: compared as integers, the format the contract gives (cents).
  assert.equal(Number(row.unit_price_cents), body.unitPriceCents);
  assert.equal(Number(row.total_cents), body.totalCents);
  assert.equal(body.totalCents, 3 * fixture.priceCents);
  // timestamptz keeps microseconds and expiresAt carries milliseconds: same instant to the millisecond.
  assert.match(body.expiresAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/, 'expiresAt is ISO-8601 in UTC');
  const driftMs = Math.abs(Number(row.expires_at_ms) - Date.parse(body.expiresAt));
  assert.ok(driftMs < 1, `expires_at and expiresAt differ by ${driftMs} ms`);
  // ...and that instant is the fixture's reservationTtlSeconds after the row was created.
  assert.equal(Number(row.ttl_seconds), fixture.reservationTtlSeconds);
});

test('TC-S1-02 q=40000 (= capacity) is stored: 201 and available 0', async () => {
  const fixture = await h.seed(env.pg, { capacity: CAPACITY, maxTicketsPerPerson: CAPACITY });
  const { status, body } = await reserve(fixture, CAPACITY);

  // Both sides in one assertion: a red run shows what Postgres kept next to the answer.
  const db = await stored(fixture);
  const observed = { status, rows: db.reservations.length, available: db.available };
  const seen = `${JSON.stringify(observed)} ${JSON.stringify(body)}`;
  assert.deepEqual(observed, { status: 201, rows: 1, available: 0 }, seen);
  assert.equal(db.reservations[0].quantity, CAPACITY);
});

test('TC-S1-02 q=40001 (= capacity + 1) is rejected: 409 SOLD_OUT and no row', async () => {
  // The per-person limit (40000) is exceeded too: the contract resolves SOLD_OUT first (step 1 before step 3).
  const fixture = await h.seed(env.pg, { capacity: CAPACITY, maxTicketsPerPerson: CAPACITY });
  const { status, body } = await reserve(fixture, CAPACITY + 1);
  assert.equal(status, 409, JSON.stringify(body));
  assert.equal(body.code, 'SOLD_OUT');

  const db = await stored(fixture);
  assert.equal(db.reservations.length, 0);
  assert.equal(db.available, CAPACITY);
});

test('TC-S1-02 q=2147483648 (int4 max + 1) is rejected: 409 SOLD_OUT and no row', async (t) => {
  const fixture = await h.seed(env.pg, { capacity: CAPACITY, maxTicketsPerPerson: CAPACITY });
  const { status, body } = await reserve(fixture, INT4_MAX_PLUS_1);

  // Holds today and stays outside the expected-fail: whatever the answer, nothing may be stored.
  const db = await stored(fixture);
  assert.equal(db.reservations.length, 0);
  assert.equal(db.available, CAPACITY);

  // Expected from the contract alone: quantity has no maximum (inventory.yaml, CreateReservationRequest),
  // so this is step 1 again, more than the seats left: 409 SOLD_OUT, as with 40001.
  // Known deviation (D-17): the value overflows the integer parameter and the answer is 500. The
  // expected-fail stands only for that answer: any other one that is not the 409 turns the test red.
  assert.ok(status === 409 || status === 500, `unexpected ${status}: ${JSON.stringify(body)}`);
  await h.xfail('TC-S1-02', 'D-17 int4 overflow → 500', async () => {
    assert.equal(status, 409, JSON.stringify(body));
    assert.equal(body.code, 'SOLD_OUT');
  })(t);
});
