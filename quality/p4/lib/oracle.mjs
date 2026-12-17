// Oracle of the P4 runs (README §5). Runs in the job, TASK 0 ONLY, as qa_reader: one connection to
// the inventory DB and one to the orders DB (connection budget: max_connections = 25, ADR-0005);
// the activity sampler shares the inventory connection. Read-only fixed statements (lib/sql/oracle.sql).
// It reports facts; verdicts come from lib/verdict.mjs against thresholds.json.
import { appendFileSync, existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { csvField, isoUtc } from './common.mjs';
import { connect, q } from './db.mjs';

let inv = null;
let ord = null;

async function conns() {
  if (!inv) inv = await connect({ user: 'qa_reader', database: 'inventory', appName: 'aforo-p4-oracle' });
  if (!ord) ord = await connect({ user: 'qa_reader', database: 'orders', appName: 'aforo-p4-oracle' });
  return { inv, ord };
}

export async function close() {
  await Promise.allSettled([inv?.end(), ord?.end()]);
  inv = ord = null;
}

/** Appends a mark to timeline.csv (t, event, source, detail) in OUT_DIR. */
export function mark(event, extra = {}, { outDir = process.env.OUT_DIR, source = 'job' } = {}) {
  const file = path.join(outDir, 'timeline.csv');
  if (!existsSync(file)) writeFileSync(file, 't,event,source,detail\n');
  const t = extra.t ?? isoUtc();
  const { t: _t, ...detail } = extra;
  appendFileSync(
    file,
    `${[t, event, source, Object.keys(detail).length ? JSON.stringify(detail) : ''].map(csvField).join(',')}\n`,
  );
  return t;
}

/**
 * Before the load: 0 waiting locks and 0 idle-in-transaction service sessions, 0 ACTIVE reservations
 * of the event, the event's sectors projected with available = capacity; connections per DB user.
 * Instances per service at t0 come from env.json (operator side, Cloud Monitoring).
 */
export async function preflight({ eventId, expiring = null }) {
  const { inv } = await conns();
  const sectors = await q(inv, 'oracle.sql', 'inventory.sector', [eventId]);
  const [{ n: activeReservations }] = await q(inv, 'oracle.sql', 'inventory.active_reservations_count', [eventId]);
  const [{ n: waitingLocks }] = await q(inv, 'oracle.sql', 'cluster.waiting_locks');
  const [{ n: idleInTransaction }] = await q(inv, 'oracle.sql', 'cluster.idle_in_transaction');
  const connections = await q(inv, 'oracle.sql', 'cluster.connections');
  const causes = [];
  if (!sectors.length) causes.push('event not projected in inventory');
  if (sectors.some((s) => s.available !== s.capacity)) causes.push('sector availability != capacity');
  if (activeReservations) causes.push(`${activeReservations} ACTIVE reservations before t0`);
  if (waitingLocks) causes.push(`${waitingLocks} waiting locks`);
  if (idleInTransaction) causes.push(`${idleInTransaction} idle-in-transaction service sessions`);
  if (expiring?.remaining) causes.push(`${expiring.remaining} ACTIVE reservations (any event) expiring within 10 min after ${expiring.waitS} s of wait`);
  return {
    preflightWaitS: expiring?.waitS ?? null,
    t: isoUtc(),
    ok: causes.length === 0,
    causes,
    sectors,
    activeReservations,
    waitingLocks,
    idleInTransaction,
    connections,
  };
}

/** DB-only wait (no service call) until the event's sectors are projected in inventory, at most `maxWaitMs`. */
export async function waitProjected({ eventId, everyMs = 5_000, maxWaitMs = 300_000 }) {
  const { inv } = await conns();
  const start = Date.now();
  for (;;) {
    const sectors = await q(inv, 'oracle.sql', 'inventory.sector', [eventId]);
    if (sectors.length || Date.now() - start >= maxWaitMs) return { waitS: (Date.now() - start) / 1000, projected: sectors.length > 0 };
    await new Promise((r) => setTimeout(r, everyMs));
  }
}

/**
 * Rep independence (brief 71 item 3, also C1): ACTIVE reservations of ANY event that expire within 10 min would be
 * expired by Cloud Tasks inside this run's measure. DB-only poll (every `everyMs`) until there are none, at most
 * `maxWaitMs`. Returns { waitS, remaining }; remaining > 0 becomes a preflight cause.
 */
export async function waitExpiringReservations({ everyMs = 15_000, maxWaitMs = 900_000 } = {}) {
  const { inv } = await conns();
  const start = Date.now();
  let n = 0;
  for (;;) {
    [{ n }] = await q(inv, 'oracle.sql', 'inventory.active_expiring_soon_count');
    if (n === 0 || Date.now() - start >= maxWaitMs) break;
    await new Promise((r) => setTimeout(r, everyMs));
  }
  return { waitS: (Date.now() - start) / 1000, remaining: n };
}

/** Samples pg_stat_activity every `everyMs` into `out` (ndjson). Returns an async stop function. */
export function sampleActivity({ everyMs = 1000, out }) {
  let stopped = false;
  let running = Promise.resolve();
  const tick = async () => {
    if (stopped) return;
    try {
      const { inv } = await conns();
      const t = isoUtc();
      const rows = await q(inv, 'oracle.sql', 'cluster.activity_sample');
      appendFileSync(out, rows.map((r) => JSON.stringify({ t, ...r })).join('\n') + (rows.length ? '\n' : ''));
    } catch (error) {
      appendFileSync(out, `${JSON.stringify({ t: isoUtc(), error: String(error.message) })}\n`);
    }
  };
  const timer = setInterval(() => {
    running = running.then(tick);
  }, everyMs);
  return async () => {
    stopped = true;
    clearInterval(timer);
    await running;
  };
}

/**
 * Orphan seats: ACTIVE reservations of the event without an order, in seats, total and per
 * population. `byPopulation` maps buyerId -> population (built by the runner from buyers*.ndjson).
 */
export async function orphans({ eventId, byPopulation = {} }) {
  const { inv, ord } = await conns();
  const reservations = await q(inv, 'oracle.sql', 'inventory.reservations', [eventId]);
  const orders = await q(ord, 'oracle.sql', 'orders.orders', [eventId]);
  const withOrder = new Set(orders.map((o) => o.reservation_id));
  const orphan = reservations.filter((r) => r.status === 'ACTIVE' && !withOrder.has(r.id));
  const perPopulation = {};
  for (const r of orphan) {
    const pop = byPopulation[r.buyer_id] ?? 'unknown';
    perPopulation[pop] = (perPopulation[pop] ?? 0) + r.quantity;
  }
  return {
    t: isoUtc(),
    seats: orphan.reduce((s, r) => s + r.quantity, 0),
    reservations: orphan.length,
    perPopulation,
    ids: orphan.map((r) => r.id),
    // brief 71 item 8.4: the read must happen before the earliest orphan's expires_at (else it undercounts)
    earliestExpiresAt: orphan.length ? new Date(Math.min(...orphan.map((r) => new Date(r.expires_at).getTime()))).toISOString() : null,
  };
}

/**
 * Consistency after the run: oversell (reserved seats - capacity), buyers with > 1 ACTIVE
 * reservation, PENDING_PAYMENT orders whose reservation is missing / not ACTIVE, availability drift
 * (capacity - available vs ACTIVE + CONFIRMED seats), and counts by status.
 */
export async function consistency({ eventId }) {
  const { inv, ord } = await conns();
  const sectors = await q(inv, 'oracle.sql', 'inventory.sector', [eventId]);
  const reservations = await q(inv, 'oracle.sql', 'inventory.reservations', [eventId]);
  const orders = await q(ord, 'oracle.sql', 'orders.orders', [eventId]);
  const payments = await q(ord, 'oracle.sql', 'orders.payments', [eventId]);
  const held = (r) => r.status === 'ACTIVE' || r.status === 'CONFIRMED';
  const perSector = sectors.map((s) => {
    const reserved = reservations.filter((r) => r.sector_id === s.sector_id && held(r)).reduce((a, r) => a + r.quantity, 0);
    return {
      sectorId: s.sector_id,
      capacity: s.capacity,
      available: s.available,
      reserved,
      oversell: reserved - s.capacity,
      availabilityDrift: s.capacity - s.available - reserved,
    };
  });
  const activeByBuyer = {};
  for (const r of reservations) if (r.status === 'ACTIVE') activeByBuyer[r.buyer_id] = (activeByBuyer[r.buyer_id] ?? 0) + 1;
  const resById = new Map(reservations.map((r) => [r.id, r]));
  const pending = orders.filter((o) => o.status === 'PENDING_PAYMENT');
  const count = (rows) => rows.reduce((m, r) => ({ ...m, [r.status]: (m[r.status] ?? 0) + 1 }), {});
  const paymentsPerOrder = {};
  for (const p of payments) paymentsPerOrder[p.order_id] = (paymentsPerOrder[p.order_id] ?? 0) + 1;
  return {
    t: isoUtc(),
    oversell: perSector.length ? Math.max(...perSector.map((s) => s.oversell)) : null,
    perSector,
    buyersWithMultipleActive: Object.values(activeByBuyer).filter((n) => n > 1).length,
    pendingWithoutReservation: pending.filter((o) => !resById.has(o.reservation_id)).length,
    pendingWithInactiveReservation: pending.filter((o) => resById.get(o.reservation_id) && resById.get(o.reservation_id).status !== 'ACTIVE').length,
    reservationsByStatus: count(reservations),
    ordersByStatus: count(orders),
    ordersWithMultiplePayments: Object.values(paymentsPerOrder).filter((n) => n > 1).length,
    orderIds: orders.map((o) => o.id),
  };
}

/**
 * Mock PSP journal (Firestore `payments`, read-only via roles/datastore.viewer): payments per order
 * of the event; double charge = an order with > 1 APPROVED/REFUNDED payment.
 */
export async function pspJournal({ orderIds }) {
  const { Firestore } = await import('@google-cloud/firestore');
  const db = new Firestore({ projectId: process.env.GCP_PROJECT_ID });
  const docs = [];
  for (let i = 0; i < orderIds.length; i += 30) {
    const snap = await db.collection('payments').where('orderId', 'in', orderIds.slice(i, i + 30)).get();
    snap.forEach((d) => docs.push({ id: d.id, ...d.data() }));
  }
  const charged = {};
  for (const d of docs)
    if (d.status === 'APPROVED' || d.status === 'REFUNDED') charged[d.orderId] = (charged[d.orderId] ?? 0) + 1;
  return {
    t: isoUtc(),
    payments: docs.map((d) => ({ paymentId: d.id, orderId: d.orderId, status: d.status })),
    doubleCharges: Object.values(charged).filter((n) => n > 1).length,
  };
}
