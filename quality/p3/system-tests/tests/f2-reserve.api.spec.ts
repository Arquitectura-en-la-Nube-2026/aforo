import { expect, test } from '../fixtures';
import type { OrderCreatedDto } from '../support/types';

// F2 Reservation, API. Owner: Sergio. TC-F2-01 is the exemplar of the conventions.

test(
  'TC-F2-01 reserving q=1 in MAIN/General creates a PENDING_PAYMENT order',
  { tag: ['@F2', '@FR-06', '@api'] },
  async ({ api, buyer, qa }) => {
    const main = await qa.slot('MAIN');
    const sectorId = main.sectors.General;
    const price = main.event.sectors.find((s) => s.id === sectorId)!.priceCents;
    const before = await api.availabilityOf(main.eventId, sectorId);

    const res = await api.post('/api/v1/orders', {
      buyer,
      body: { eventId: main.eventId, sectorId, quantity: 1 },
    });

    // Oracle: FR-06 — orders.yaml createOrder answers 201 for a valid sector and quantity.
    expect(res.status()).toBe(201);
    const order = (await res.json()) as OrderCreatedDto;
    // Oracle: FR-06 — the new order is PENDING_PAYMENT (state-machines.md, Order initial state).
    expect(order.status).toBe('PENDING_PAYMENT');
    // Oracle: FR-06 — totalCents = priceCents (read from GET /events before) x quantity 1.
    expect(order.totalCents).toBe(price * 1);
    // Oracle: FR-06 — availability drops by exactly the quantity, relative to the value read before.
    expect(await api.availabilityOf(main.eventId, sectorId)).toBe(before - 1);
  },
);
