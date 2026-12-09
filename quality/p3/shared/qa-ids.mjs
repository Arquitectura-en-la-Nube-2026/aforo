// Single source of truth for QA namespace -> ids (used by seed/qa-seed.mjs AND the `qa` fixture).
// Ids are computed, never looked up: no catalog search, no manifests passed between machines.
// Each id is a SHA-256 of 'aforo-qa|<ns>|<slot>|<part>' shaped as a UUID v4 (version nibble 4,
// RFC 4122 variant), so it passes the product's @IsUUID('4') validation.
import { createHash } from 'node:crypto';

/** Namespaces the seed accepts. `base` is NOT seedable: it maps to the product seed (rehearsal only). */
export const NAMESPACE_RE = /^(official|official-spare|rehearsal|dev-[a-z-]+)$/;
export const BASE_NAMESPACE = 'base';

export const SLOT_NAMES = /** @type {const} */ (['MAIN', 'TTL30', 'SCHED', 'CLOSED']);

/**
 * QA slot definitions (plan-v3 §2.2). Times are offsets in ms from the seed's `now`.
 * Prices are integer cents (COP).
 */
const H = 3_600_000;
const D = 24 * H;
export const SLOT_DEFS = {
  MAIN: {
    expectedSaleState: 'OPEN',
    opensOffsetMs: -3 * H,
    closesOffsetMs: 20 * D,
    sectors: [
      { name: 'General', capacity: 200, priceCents: 10_000_000 },
      { name: 'B1', capacity: 3, priceCents: 5_000_000 },
      { name: 'B2', capacity: 3, priceCents: 5_000_000 },
      { name: 'B3', capacity: 3, priceCents: 5_000_000 },
    ],
    rules: { maxTicketsPerPerson: 4, reservationTtlSeconds: 480, openingWindowSeconds: 0 },
  },
  TTL30: {
    expectedSaleState: 'OPEN',
    opensOffsetMs: -3 * H,
    closesOffsetMs: 20 * D,
    sectors: [
      { name: 'Palco', capacity: 6, priceCents: 20_000_000 },
      { name: 'Mesa', capacity: 10, priceCents: 8_000_000 },
    ],
    rules: { maxTicketsPerPerson: 4, reservationTtlSeconds: 30, openingWindowSeconds: 0 },
  },
  SCHED: {
    expectedSaleState: 'SCHEDULED',
    opensOffsetMs: 40 * D,
    closesOffsetMs: 45 * D,
    sectors: [{ name: 'General', capacity: 10, priceCents: 10_000_000 }],
    rules: { maxTicketsPerPerson: 4, reservationTtlSeconds: 480, openingWindowSeconds: 0 },
  },
  CLOSED: {
    expectedSaleState: 'CLOSED',
    opensOffsetMs: -3 * D,
    closesOffsetMs: -1 * D,
    sectors: [{ name: 'General', capacity: 10, priceCents: 10_000_000 }],
    rules: { maxTicketsPerPerson: 4, reservationTtlSeconds: 480, openingWindowSeconds: 0 },
  },
};

/**
 * Namespace `base`: the product seed (services/catalog/src/seed/seed-data.ts), for rehearsals when
 * no QA namespace is seeded. MAIN = Concierto (OPEN until 2026-12-30), `General` -> Platea;
 * CLOSED = Festival. TTL30, SCHED and B1..B3 do not exist there.
 * WARNING: never pay orders in `base` (a CONFIRMED reservation consumes real capacity for good).
 */
const BASE_SLOTS = {
  MAIN: {
    eventId: '8f1b2c3d-0000-4000-8000-000000000002',
    sectors: {
      General: 'a2a2a2a2-0000-4000-8000-000000000001',
      Balcón: 'a2a2a2a2-0000-4000-8000-000000000002',
    },
    expectedSaleState: 'OPEN',
    rules: { maxTicketsPerPerson: 4, reservationTtlSeconds: 480, openingWindowSeconds: 30 },
  },
  CLOSED: {
    eventId: '8f1b2c3d-0000-4000-8000-000000000001',
    sectors: { General: 'a1a1a1a1-0000-4000-8000-000000000001' },
    expectedSaleState: 'CLOSED',
    rules: { maxTicketsPerPerson: 4, reservationTtlSeconds: 480, openingWindowSeconds: 30 },
  },
};

/** Shapes the first 16 bytes of `bytes` as a UUID v4 string. */
export function uuidv4Shape(bytes) {
  const b = Buffer.from(bytes.subarray(0, 16));
  b[6] = (b[6] & 0x0f) | 0x40; // version 4
  b[8] = (b[8] & 0x3f) | 0x80; // RFC 4122 variant
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Deterministic v4-shaped id for one part (`event` or `sector:<name>`) of a slot of a namespace. */
export function qaId(ns, slot, part) {
  return uuidv4Shape(createHash('sha256').update(`aforo-qa|${ns}|${slot}|${part}`).digest());
}

export function isSeedableNamespace(ns) {
  return NAMESPACE_RE.test(ns);
}

/**
 * Ids and expectations of one slot. Returns null when the slot does not exist in the namespace
 * (only possible for `base`).
 */
export function slotIds(ns, slot) {
  if (!SLOT_NAMES.includes(slot)) throw new Error(`Unknown slot ${slot}`);
  if (ns === BASE_NAMESPACE) {
    const s = BASE_SLOTS[slot];
    return s
      ? {
          eventId: s.eventId,
          sectors: { ...s.sectors },
          expectedSaleState: s.expectedSaleState,
          rules: { ...s.rules },
        }
      : null;
  }
  const def = SLOT_DEFS[slot];
  const sectors = {};
  for (const sector of def.sectors) sectors[sector.name] = qaId(ns, slot, `sector:${sector.name}`);
  return {
    eventId: qaId(ns, slot, 'event'),
    sectors,
    expectedSaleState: def.expectedSaleState,
    rules: { ...def.rules },
  };
}
