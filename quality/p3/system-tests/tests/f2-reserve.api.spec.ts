import { randomUUID } from 'node:crypto';
import { expect, test } from '../fixtures';
import { payOrder } from '../helpers/pay-order';
import type { OrderCreatedDto } from '../support/types';

// F2 Reservation, API. Owner: Sergio. TC-F2-01 is the exemplar of the conventions.
// Expected results come from the FR / contract, never from product code. Oracles are relative:
// availability is read before acting, and the change is measured against that value.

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

// FR-07: q < 1, non-integer or out of int4 range → 422 VALIDATION_ERROR and nothing changes.
// One test per equivalence class / boundary (EP+BVA of q), each with a unique TC-ID.
const INVALID_QUANTITIES: { id: string; label: string; quantity: unknown; note: string }[] = [
  { id: 'TC-F2-02', label: 'q=0 below the lower bound', quantity: 0, note: 'BVA lower bound' },
  { id: 'TC-F2-03', label: 'q=1.5 non-integer', quantity: 1.5, note: 'EP non-integer' },
  {
    id: 'TC-F2-04',
    label: 'q=2^31 out of the int4 range',
    quantity: 2 ** 31,
    note: 'BVA type bound; 500 would be the D2 int4 overflow defect',
  },
];

for (const c of INVALID_QUANTITIES) {
  test(
    `${c.id} ${c.label} is rejected with 422 and changes nothing`,
    { tag: ['@F2', '@FR-07', '@api'] },
    async ({ api, buyer, qa }) => {
      const main = await qa.slot('MAIN');
      const sectorId = main.sectors.General;
      const before = await api.availabilityOf(main.eventId, sectorId);

      const res = await api.post('/api/v1/orders', {
        buyer,
        body: { eventId: main.eventId, sectorId, quantity: c.quantity },
      });

      // Oracle: FR-07 — orders.yaml/conventions.md reject an invalid quantity with 422 VALIDATION_ERROR.
      await api.expectProblem(res, 422, 'VALIDATION_ERROR');
      // Oracle: FR-07 — availability is unchanged relative to the value read before.
      expect(await api.availabilityOf(main.eventId, sectorId)).toBe(before);
    },
  );
}

test(
  'TC-F2-05 q=3 at B1 capacity reserves and leaves the sector at 0',
  { tag: ['@F2', '@FR-06', '@FR-08', '@api'] },
  async ({ api, buyer, qa }) => {
    const main = await qa.slot('MAIN');
    const sectorId = main.sectors.B1;
    const before = await api.availabilityOf(main.eventId, sectorId);
    // Entry criterion: B1 is single-use per run; if it is not at its initial capacity, skip.
    if (before !== 3)
      test.skip(true, `INCONCLUSIVE: B1 availability is ${before}, not the initial 3`);

    const res = await api.post('/api/v1/orders', {
      buyer,
      body: { eventId: main.eventId, sectorId, quantity: 3 },
    });

    // Oracle: FR-06 — a quantity equal to availability is accepted (201).
    expect(res.status()).toBe(201);
    // Oracle: FR-08 — availability drops to 0, relative to the 3 read before.
    expect(await api.availabilityOf(main.eventId, sectorId)).toBe(before - 3);
  },
);

test(
  'TC-F2-06 q=4 above B2 capacity is rejected with 409 SOLD_OUT',
  { tag: ['@F2', '@FR-08', '@api'] },
  async ({ api, buyer, qa }) => {
    const main = await qa.slot('MAIN');
    const sectorId = main.sectors.B2;
    const before = await api.availabilityOf(main.eventId, sectorId);
    if (before !== 3)
      test.skip(true, `INCONCLUSIVE: B2 availability is ${before}, not the initial 3`);

    const res = await api.post('/api/v1/orders', {
      buyer,
      body: { eventId: main.eventId, sectorId, quantity: 4 },
    });

    // Oracle: FR-08 — inventory.yaml answers 409 SOLD_OUT when availability < quantity.
    await api.expectProblem(res, 409, 'SOLD_OUT');
    // Oracle: FR-08 — availability is unchanged relative to the value read before.
    expect(await api.availabilityOf(main.eventId, sectorId)).toBe(before);
  },
);

test(
  'TC-F2-07 q=4 at the per-person limit reserves',
  { tag: ['@F2', '@FR-09', '@api'] },
  async ({ api, buyer, qa }) => {
    const main = await qa.slot('MAIN');
    const sectorId = main.sectors.General;

    const res = await api.post('/api/v1/orders', {
      buyer,
      body: { eventId: main.eventId, sectorId, quantity: 4 },
    });

    // Oracle: FR-09 — quantity equal to maxTicketsPerPerson (4, qa-ids rules) is accepted (201).
    expect(res.status()).toBe(201);
  },
);

test(
  'TC-F2-08 q=5 over the per-person limit is rejected with 409 LIMIT_EXCEEDED',
  { tag: ['@F2', '@FR-09', '@api'] },
  async ({ api, buyer, qa }) => {
    const main = await qa.slot('MAIN');
    const sectorId = main.sectors.General;
    const before = await api.availabilityOf(main.eventId, sectorId);

    const res = await api.post('/api/v1/orders', {
      buyer,
      body: { eventId: main.eventId, sectorId, quantity: 5 },
    });

    // Oracle: FR-09 — quantity over maxTicketsPerPerson (4) answers 409 LIMIT_EXCEEDED.
    await api.expectProblem(res, 409, 'LIMIT_EXCEEDED');
    // Oracle: FR-09 — availability is unchanged relative to the value read before.
    expect(await api.availabilityOf(main.eventId, sectorId)).toBe(before);
  },
);

test(
  'TC-F2-09 3 confirmed + 1 more reaches the accumulated limit (q=1)',
  { tag: ['@F2', '@FR-09', '@psp', '@api'] },
  async ({ api, buyer, qa }) => {
    const main = await qa.slot('MAIN');
    const sectorId = main.sectors.General;

    const first = await api.post('/api/v1/orders', {
      buyer,
      body: { eventId: main.eventId, sectorId, quantity: 3 },
    });
    expect(first.status(), 'first reservation of 3').toBe(201);
    // payOrder confirms the 3 (CONFIRMED counts toward the per-person total).
    await payOrder(api, buyer, ((await first.json()) as OrderCreatedDto).orderId);

    const res = await api.post('/api/v1/orders', {
      buyer,
      body: { eventId: main.eventId, sectorId, quantity: 1 },
    });

    // Oracle: FR-09 — 3 confirmed + 1 = 4 equals maxTicketsPerPerson, so it is still accepted (201).
    expect(res.status()).toBe(201);
  },
);

test(
  'TC-F2-10 3 confirmed + 2 more exceeds the accumulated limit (q=2)',
  { tag: ['@F2', '@FR-09', '@psp', '@api'] },
  async ({ api, buyer, qa }) => {
    const main = await qa.slot('MAIN');
    const sectorId = main.sectors.General;
    const before = await api.availabilityOf(main.eventId, sectorId);

    const first = await api.post('/api/v1/orders', {
      buyer,
      body: { eventId: main.eventId, sectorId, quantity: 3 },
    });
    expect(first.status(), 'first reservation of 3').toBe(201);
    await payOrder(api, buyer, ((await first.json()) as OrderCreatedDto).orderId);
    const afterPaid = await api.availabilityOf(main.eventId, sectorId);

    const res = await api.post('/api/v1/orders', {
      buyer,
      body: { eventId: main.eventId, sectorId, quantity: 2 },
    });

    // Oracle: FR-09 — 3 confirmed + 2 = 5 over the limit of 4 answers 409 LIMIT_EXCEEDED.
    await api.expectProblem(res, 409, 'LIMIT_EXCEEDED');
    // Oracle: FR-09 — availability does not drop for the rejected request (relative to after the payment).
    expect(await api.availabilityOf(main.eventId, sectorId)).toBe(afterPaid);
    expect(afterPaid, 'the 3 paid did decrement availability').toBe(before - 3);
  },
);

test(
  'TC-F2-11 q=5 at B3 is SOLD_OUT or LIMIT_EXCEEDED with nothing decremented',
  { tag: ['@F2', '@FR-08', '@FR-09', '@api'] },
  async ({ api, buyer, qa }) => {
    const main = await qa.slot('MAIN');
    const sectorId = main.sectors.B3;
    const before = await api.availabilityOf(main.eventId, sectorId);
    if (before !== 3)
      test.skip(true, `INCONCLUSIVE: B3 availability is ${before}, not the initial 3`);

    const res = await api.post('/api/v1/orders', {
      buyer,
      body: { eventId: main.eventId, sectorId, quantity: 5 },
    });

    // Oracle: FR-08 ∧ FR-09 — q=5 breaks both the B3 capacity (3) and the per-person limit (4);
    // the validation order is unspecified (requirement problem §7.2), so either code is correct.
    const problem = (await res.json()) as { code?: string };
    expect(res.status(), 'conflict status').toBe(409);
    expect(['SOLD_OUT', 'LIMIT_EXCEEDED'], `code was ${problem.code}`).toContain(problem.code);
    // Oracle: FR-08/FR-09 — a rejected reservation decrements nothing (relative to before).
    expect(await api.availabilityOf(main.eventId, sectorId)).toBe(before);
  },
);

test(
  'TC-F2-12 a second ACTIVE reservation of the same buyer and event is rejected',
  { tag: ['@F2', '@FR-10', '@api'] },
  async ({ api, buyer, qa }) => {
    const main = await qa.slot('MAIN');
    const sectorId = main.sectors.General;
    const before = await api.availabilityOf(main.eventId, sectorId);

    const first = await api.post('/api/v1/orders', {
      buyer,
      body: { eventId: main.eventId, sectorId, quantity: 1 },
    });
    expect(first.status(), 'first reservation').toBe(201);

    // A new Idempotency-Key, so this is a genuine second attempt, not a replay.
    const second = await api.post('/api/v1/orders', {
      buyer,
      body: { eventId: main.eventId, sectorId, quantity: 1 },
    });

    // Oracle: FR-10 — conventions.md allows one ACTIVE reservation per buyer and event.
    await api.expectProblem(second, 409, 'ACTIVE_RESERVATION_EXISTS');
    // Oracle: FR-10 — availability dropped by exactly 1 (the first reservation only).
    expect(await api.availabilityOf(main.eventId, sectorId)).toBe(before - 1);
  },
);

test(
  'TC-F2-13 the same key and body returns the same order with Idempotent-Replayed',
  { tag: ['@F2', '@FR-11', '@api'] },
  async ({ api, buyer, qa }) => {
    const main = await qa.slot('MAIN');
    const sectorId = main.sectors.General;
    const before = await api.availabilityOf(main.eventId, sectorId);
    const key = randomUUID();
    const body = { eventId: main.eventId, sectorId, quantity: 1 };

    const first = await api.post('/api/v1/orders', { buyer, body, idempotencyKey: key });
    expect(first.status(), 'first reservation').toBe(201);
    const firstOrder = (await first.json()) as OrderCreatedDto;

    const replay = await api.post('/api/v1/orders', { buyer, body, idempotencyKey: key });

    // Oracle: FR-11 — same key and body returns the same orderId.
    expect(replay.status()).toBe(201);
    expect(((await replay.json()) as OrderCreatedDto).orderId).toBe(firstOrder.orderId);
    // Oracle: FR-11 — conventions.md marks the replay with Idempotent-Replayed: true.
    expect(replay.headers()['idempotent-replayed']).toBe('true');
    // Oracle: FR-11 — availability dropped by exactly 1 (a replay does not reserve again).
    expect(await api.availabilityOf(main.eventId, sectorId)).toBe(before - 1);
  },
);

test(
  'TC-F2-14 the same key with a different body is rejected with 409 IDEMPOTENCY_CONFLICT',
  { tag: ['@F2', '@FR-11', '@api'] },
  async ({ api, buyer, qa }) => {
    const main = await qa.slot('MAIN');
    const sectorId = main.sectors.General;
    const key = randomUUID();

    const first = await api.post('/api/v1/orders', {
      buyer,
      body: { eventId: main.eventId, sectorId, quantity: 1 },
      idempotencyKey: key,
    });
    expect(first.status(), 'first reservation').toBe(201);

    const conflict = await api.post('/api/v1/orders', {
      buyer,
      body: { eventId: main.eventId, sectorId, quantity: 2 },
      idempotencyKey: key,
    });

    // Oracle: FR-11 — conventions.md: same key with a different body answers 409 IDEMPOTENCY_CONFLICT.
    await api.expectProblem(conflict, 409, 'IDEMPOTENCY_CONFLICT');
  },
);

test(
  'TC-F2-15 an event published through the organizer API is reservable',
  { tag: ['@F2', '@FR-13', '@api'] },
  async ({ api, buyer }) => {
    // Known defect: FR-13 expects 201, but catalog assigns v5 event/sector ids while orders requires
    // @IsUUID('4'), so createOrder answers 422 (D2 ids v5 vs v4). test.fail() records it as XFAIL.
    test.fail();

    const runId = Date.now().toString(36);
    const auth = { Authorization: buyer.authHeader };
    const startsAt = new Date(Date.now() + 300 * 24 * 3600 * 1000).toISOString();

    const created = await api.post('/api/v1/events', {
      headers: auth,
      body: {
        name: `QA dev-sergio F2-15 ${runId}`,
        startsAt,
        sectors: [{ name: 'General', capacity: 5, priceCents: 5_000_000, currency: 'COP' }],
      },
    });
    expect(created.status(), 'organizer creates the event').toBe(201);
    const event = (await created.json()) as { id: string; sectors: { id: string; name: string }[] };

    // sales-rules is a PUT: the `api` fixture only exposes get/post, so use api.request directly.
    const rules = await api.request.put(`/api/v1/events/${event.id}/sales-rules`, {
      headers: {
        ...auth,
        'Idempotency-Key': randomUUID(),
        'X-Correlation-Id': randomUUID(),
        'Content-Type': 'application/json',
      },
      data: JSON.stringify({
        salesOpensAt: new Date(Date.now() - 3600_000).toISOString(),
        salesClosesAt: startsAt,
        maxTicketsPerPerson: 4,
        reservationTtlSeconds: 480,
      }),
      failOnStatusCode: false,
    });
    expect(rules.status(), 'organizer configures sales rules').toBeLessThan(300);

    const published = await api.post(`/api/v1/events/${event.id}/publish`, { headers: auth });
    expect(published.status(), 'organizer publishes the event').toBeLessThan(300);

    const sectorId = event.sectors.find((s) => s.name === 'General')!.id;
    const res = await api.post('/api/v1/orders', {
      buyer,
      body: { eventId: event.id, sectorId, quantity: 1 },
    });

    // Oracle: FR-13 — conventions.md:100/catalog.yaml: a published event can be reserved (201 expected).
    expect(res.status()).toBe(201);
  },
);
