import { expect, test, type Api, type Buyer } from '../fixtures';
import { expiryMaxMs, POLL_INTERVALS } from '../support/limits';
import type { OrderCreatedDto } from '../support/types';

// F5 Expiry, API. Owner: Cristian. The actor is time: nobody pays and the TTL of the slot (30 s) runs.
// Techniques: BVA over the TTL (before it: PENDING_PAYMENT; after TTL + 60 s [A]: EXPIRED) and ST
// (EXPIRED -> a new reservation by the same buyer).
//
// Every reservation here is in TTL30/Mesa and nothing is paid. A test ends only after its own
// reservations expired: the next test reads the availability "before" (a relative oracle), and a
// reservation still in flight would return its seat in the middle of that test.

/** Reserves `quantity` seats (precondition of every case: there is an unpaid order). */
async function createOrder(
  api: Api,
  buyer: Buyer,
  eventId: string,
  sectorId: string,
  quantity: number,
): Promise<OrderCreatedDto> {
  const res = await api.post('/api/v1/orders', { buyer, body: { eventId, sectorId, quantity } });
  expect(res.status(), 'precondition: order created').toBe(201);
  return (await res.json()) as OrderCreatedDto;
}

/** Status of the order as its owner reads it (GET /orders/{id}). */
async function orderStatus(api: Api, buyer: Buyer, orderId: string): Promise<string> {
  const res = await api.get(`/api/v1/orders/${orderId}`, { buyer });
  return res.status() === 200
    ? ((await res.json()) as { status: string }).status
    : `HTTP ${res.status()}`;
}

/** Polls the order until it is EXPIRED, for at most TTL + 60 s (expiryMaxMs). */
const waitForExpired = (
  api: Api,
  buyer: Buyer,
  orderId: string,
  ttlSeconds: number,
  message: string,
): Promise<void> =>
  expect
    .poll(() => orderStatus(api, buyer, orderId), {
      timeout: expiryMaxMs(ttlSeconds),
      intervals: POLL_INTERVALS,
      message,
    })
    .toBe('EXPIRED');

test(
  'TC-F5-01 an unpaid order read before the TTL is still PENDING_PAYMENT',
  { tag: ['@F5', '@FR-23', '@api'] },
  async ({ api, buyer, qa }, testInfo) => {
    // Up to 90 s of cleanup plus the entry probes of a cold environment do not fit safely in the
    // default 120 s: test.slow() triples the limit of this test.
    test.slow();
    const ttl30 = await qa.slot('TTL30');
    const ttl = ttl30.rules.reservationTtlSeconds;
    const reservedAt = Date.now();
    const order = await createOrder(api, buyer, ttl30.eventId, ttl30.sectors.Mesa, 1);
    let missedPoint = false;
    try {
      const status = await orderStatus(api, buyer, order.orderId);
      const elapsed = Date.now() - reservedAt;
      testInfo.annotations.push({
        type: 'bva-point',
        description: `read ${elapsed} ms after reserving (TTL ${ttl} s)`,
      });
      // The test point is t < 10 s. A later read is not a failure of the system: no verdict.
      missedPoint = elapsed >= 10_000;
      // Oracle: FR-23 (BVA, before the TTL) — state-machines.md Order: PENDING_PAYMENT until
      // ReservationExpired arrives, and the reservation cannot expire before its TTL.
      if (!missedPoint) expect(status).toBe('PENDING_PAYMENT');
    } finally {
      // Not an oracle: leave no reservation in flight (see the header), also when the check fails.
      await waitForExpired(api, buyer, order.orderId, ttl, 'cleanup: the reservation expires');
    }
    testInfo.skip(missedPoint, 'INCONCLUSIVE: the read missed the BVA point (t >= 10 s)');
  },
);

test(
  'TC-F5-02 an unpaid order becomes EXPIRED and its seats return to the sector',
  { tag: ['@F5', '@FR-23', '@api'] },
  async ({ api, buyer, qa }) => {
    // Up to 90 s of expiry plus the entry probes of a cold environment do not fit safely in the
    // default 120 s: test.slow() triples the limit of this test.
    test.slow();
    const ttl30 = await qa.slot('TTL30');
    const sectorId = ttl30.sectors.Mesa;
    const before = await api.availabilityOf(ttl30.eventId, sectorId);
    const order = await createOrder(api, buyer, ttl30.eventId, sectorId, 1);
    try {
      // Precondition (not an oracle; FR-06 is F2's): the reservation holds one seat. Without this
      // drop, "back at the value read before" would also hold for a sector that never changed.
      expect(
        await api.availabilityOf(ttl30.eventId, sectorId),
        'precondition: the reservation holds one seat',
      ).toBe(before - 1);
    } finally {
      // In `finally` so that no reservation is left in flight when the precondition fails.
      // Oracle: FR-23 (BVA, after the TTL) — acceptance.md:41: letting a reservation expire leaves
      // the order EXPIRED. Bound: TTL + 60 s [A], the one-minute sweep that backs Cloud Tasks
      // (state-machines.md:22-23, ADR-0003).
      await waitForExpired(
        api,
        buyer,
        order.orderId,
        ttl30.rules.reservationTtlSeconds,
        'the unpaid order reaches EXPIRED',
      );
    }
    // Oracle: FR-23 — acceptance.md:41 (it restores availability): the sector is back at the value
    // read before reserving.
    expect(await api.availabilityOf(ttl30.eventId, sectorId)).toBe(before);
  },
);

test(
  'TC-F5-03 after EXPIRED the same buyer can reserve again',
  { tag: ['@F5', '@FR-24', '@api'] },
  async ({ api, buyer, qa }) => {
    const ttl30 = await qa.slot('TTL30');
    const ttl = ttl30.rules.reservationTtlSeconds;
    const sectorId = ttl30.sectors.Mesa;
    // Two expiries in a row (the precondition and the cleanup, up to 90 s each) do not fit in the
    // default 120 s: test.slow() triples the limit of this test.
    test.slow();
    const first = await createOrder(api, buyer, ttl30.eventId, sectorId, 1);
    // Precondition (not an oracle; FR-23 is TC-F5-02): the first order is EXPIRED.
    await waitForExpired(api, buyer, first.orderId, ttl, 'precondition: the first order expires');

    const res = await api.post('/api/v1/orders', {
      buyer,
      body: { eventId: ttl30.eventId, sectorId, quantity: 1 },
    });

    // Oracle: FR-24 — state-machines.md: EXPIRED is terminal for the reservation, so it no longer
    // counts as the buyer's ACTIVE one and orders.yaml createOrder answers 201 again.
    expect(res.status()).toBe(201);

    // Not an oracle: leave no reservation in flight (see the header).
    const second = (await res.json()) as OrderCreatedDto;
    await waitForExpired(
      api,
      buyer,
      second.orderId,
      ttl,
      'cleanup: the second reservation expires',
    );
  },
);
