import { expect, test } from '../fixtures';
import { EventPage, OrderPage, requirePages } from '../pages';
import { expiryMaxMs } from '../support/limits';
import type { OrderCreatedDto } from '../support/types';

// F5 Expiry, UI. Owner: Cristian. What the buyer sees when the TTL runs out without a payment.

test(
  'TC-F5-20 the order detail shows the expiry and the event shows the seats back',
  { tag: ['@F5', '@FR-23', '@ui'] },
  async ({ page, api, buyer, qa }, testInfo) => {
    requirePages(testInfo, EventPage, OrderPage);
    // Login, three page loads and up to 90 s of expiry do not fit safely in the default 120 s:
    // test.slow() triples the limit of this test.
    test.slow();
    const ttl30 = await qa.slot('TTL30');
    await buyer.loginUi(page);
    const event = await new EventPage(page).open(ttl30.eventId);
    const before = await event.available('Mesa');
    const apiBefore = await api.availabilityOf(ttl30.eventId, ttl30.sectors.Mesa);
    // The reservation is made through the API: the buy screen is F2's object, not this test's.
    const res = await api.post('/api/v1/orders', {
      buyer,
      body: { eventId: ttl30.eventId, sectorId: ttl30.sectors.Mesa, quantity: 1 },
    });
    // Precondition (not an oracle): there is an unpaid order.
    expect(res.status(), 'precondition: order created').toBe(201);
    const { orderId } = (await res.json()) as OrderCreatedDto;
    const order = await new OrderPage(page).open(orderId);
    try {
      // Precondition (not an oracle; FR-06 is F2's): the reservation holds one seat. Without this
      // drop, "the value it showed before" would also hold for a sector that never changed.
      expect(
        await api.availabilityOf(ttl30.eventId, ttl30.sectors.Mesa),
        'precondition: the reservation holds one seat',
      ).toBe(apiBefore - 1);
    } finally {
      // In `finally` so that no reservation is left in flight when the precondition fails.
      // Oracle: FR-23 — acceptance.md:41: an unpaid reservation leaves the order EXPIRED; the
      // detail shows it as "Vencido" (es.ts, mapped by OrderPage) within TTL + 60 s [A].
      await order.waitForStatus('EXPIRED', expiryMaxMs(ttl30.rules.reservationTtlSeconds));
    }
    await event.open(ttl30.eventId);
    // Oracle: FR-23 — acceptance.md:41 (it restores availability): the event page shows for Mesa
    // the value it showed before reserving.
    expect(await event.available('Mesa')).toBe(before);
  },
);
