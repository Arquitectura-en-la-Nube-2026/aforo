'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { ids } = require('./util.cjs');

const SQL = fs.readFileSync(path.join(__dirname, 'seed.sql'), 'utf8');

const DEFAULTS = {
  capacity: 10,
  maxTicketsPerPerson: 4,
  reservationTtlSeconds: 480,
  priceCents: 5000,
};

/**
 * seed(pg, opts) loads harness/seed.sql into the inventory database and returns
 * { eventId, sectorId, capacity, available, priceCents, maxTicketsPerPerson, reservationTtlSeconds }.
 * opts (all optional): eventId, sectorId (fresh v4 by default), capacity (10), available (= capacity),
 * priceCents (5000), maxTicketsPerPerson (4), reservationTtlSeconds (480, >= 30), db ('inventory').
 * Remember: maxTicketsPerPerson must be >= the quantity you reserve, or inventory answers 409 LIMIT_EXCEEDED.
 */
async function seed(pg, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const eventId = o.eventId ?? ids.v4();
  const sectorId = o.sectorId ?? ids.v4();
  const available = o.available ?? o.capacity;
  const rows = await pg.query(
    o.db ?? 'inventory',
    SQL,
    eventId,
    sectorId,
    o.capacity,
    available,
    o.priceCents,
    o.maxTicketsPerPerson,
    o.reservationTtlSeconds,
    o.eventName ?? 'P2 test event',
    o.sectorName ?? 'P2 sector',
  );
  if (rows.length !== 1) throw new Error(`seed: expected 1 sector row, got ${rows.length}`);
  return {
    eventId,
    sectorId,
    capacity: o.capacity,
    available,
    priceCents: o.priceCents,
    maxTicketsPerPerson: o.maxTicketsPerPerson,
    reservationTtlSeconds: o.reservationTtlSeconds,
  };
}

module.exports = { seed, SEED_SQL: SQL };
