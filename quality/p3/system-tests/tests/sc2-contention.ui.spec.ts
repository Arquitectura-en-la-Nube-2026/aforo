import { es } from '../../../../apps/web/src/lib/i18n/es';
import { expect, test } from '../fixtures';
import { BuyPage, EventPage, MockCheckoutPage, OrderPage, QueuePage, requirePages } from '../pages';
import { POLL_INTERVALS, expiryMaxMs } from '../support/limits';
import type { OrderCreatedDto } from '../support/types';

// SC-2 Contention for the last seats, UI. Owner: Juan Esteban.
// Cross-actor + time scenario (L2 §6): buyer A (API) takes the seats buyer B (UI) is about to
// reserve; B is refused (SOLD_OUT); A does not pay, the reservation expires (the actor is time) and
// the seats come back; B buys them; A can reserve again after its EXPIRED order.
// Risk: the phase of the buy screen's 10 s availability refresh. Mitigation: wait for one refresh
// (waitForResponse), act through the API at once (< 1 s) and assert B's quantity before the click.

test(
  'TC-SC2-01 two buyers contend for a box: B is sold out, A expires, B buys the freed seats',
  { tag: ['@SC', '@ui', '@psp', '@FR-06', '@FR-08', '@FR-18', '@FR-23', '@FR-24'] },
  async ({ twoBuyers, qa, api }, testInfo) => {
    // Admission + refresh + expiry (<= TTL + 60 s) + admission + PAID exceed the default 120 s.
    test.slow();
    requirePages(testInfo, EventPage, QueuePage, BuyPage, OrderPage, MockCheckoutPage);
    const { a, b } = twoBuyers;
    const ttl30 = await qa.slot('TTL30', { payable: true });
    const sectorId = ttl30.sectors.Palco;
    const q = ttl30.rules.maxTicketsPerPerson; // 4
    const initial = await api.availabilityOf(ttl30.eventId, sectorId);
    // Precondition: q fits for one buyer but not for both (Palco capacity 6). Each pass leaves Palco at
    // 6 - q = 2 for good (B pays q), so SC-2 passes once per namespace; a re-run needs a fresh one.
    if (initial < q || initial - q >= q)
      testInfo.skip(
        true,
        `INCONCLUSIVE: Palco availability is ${initial} (needs ${q}..${2 * q - 1}); namespace ${qa.ns} already consumed by a previous SC-2 pass, use a fresh namespace`,
      );

    // Step 1: B enters through the UI, reaches the purchase and prepares 4 in Palco.
    await b.loginUi(b.page);
    const queueB = await (await new EventPage(b.page).open(ttl30.eventId)).joinQueue();
    const buyB = await queueB.waitForAdmission();
    await buyB.select('Palco');
    await buyB.setQuantity(q);

    // Step 2: right after one availability refresh of B's screen, A reserves 4 through the API.
    await buyB.waitForAvailabilityRefresh();
    const resA = await api.post('/api/v1/orders', {
      buyer: a,
      body: { eventId: ttl30.eventId, sectorId, quantity: q },
    });
    // Oracle: FR-06 — A's valid reservation is accepted as PENDING_PAYMENT (orders.yaml createOrder).
    expect(resA.status()).toBe(201);
    const orderA = (await resA.json()) as OrderCreatedDto;
    // Oracle: FR-06 — the new order starts PENDING_PAYMENT (state-machines.md, Order initial state).
    expect(orderA.status).toBe('PENDING_PAYMENT');
    const afterA = await api.availabilityOf(ttl30.eventId, sectorId);
    // Oracle: FR-06 — availability drops by q, relative to the value read at the start.
    expect(afterA).toBe(initial - q);

    // Step 3: B still has 4 selected and confirms.
    // Oracle: FR-08 (precondition of the step) — B's screen still asks for q when B clicks.
    expect(await buyB.quantity()).toBe(q);
    await expect(buyB.reserve()).rejects.toThrow();

    // Step 4: B sees SOLD_OUT and nothing changes.
    // Oracle: FR-08 — available < q is refused as SOLD_OUT (inventory.yaml); text from es.ts.
    expect(await buyB.error()).toBe(es.errors.SOLD_OUT.title);
    // Oracle: FR-08 — the refusal changes nothing: availability equals the value read after A.
    expect(await api.availabilityOf(ttl30.eventId, sectorId)).toBe(afterA);

    // Step 5: A does not pay -> EXPIRED -> availability restored -> B buys 4 -> PAID.
    await expect
      .poll(
        async () => {
          const res = await api.get(`/api/v1/orders/${orderA.orderId}`, { buyer: a });
          return ((await res.json()) as { status: string }).status;
        },
        { timeout: expiryMaxMs(ttl30.rules.reservationTtlSeconds), intervals: POLL_INTERVALS },
      )
      // Oracle: FR-23 — without payment before the TTL (30 s) the order is EXPIRED ([A] tolerance 60 s).
      .toBe('EXPIRED');
    await expect
      .poll(() => api.availabilityOf(ttl30.eventId, sectorId), {
        timeout: expiryMaxMs(ttl30.rules.reservationTtlSeconds),
        intervals: POLL_INTERVALS,
      })
      // Oracle: FR-23 — the expired seats return: availability equals the value read at the start.
      .toBe(initial);
    const tabB = await b.context.newPage();
    const eventB = await new EventPage(tabB).open(ttl30.eventId);
    // Oracle: FR-23 — B sees the restored availability on the event page.
    expect(await eventB.available('Palco')).toBe(initial);
    const buyB2 = await (await eventB.joinQueue()).waitForAdmission();
    await buyB2.select('Palco');
    await buyB2.setQuantity(q);
    const orderB = await buyB2.reserve();
    const paidB = await (await orderB.pay()).pay();
    // Oracle: FR-18 — B's payment approved -> the order detail shows PAID.
    await paidB.waitForStatus('PAID');

    // Step 6: after its EXPIRED order, A can reserve again (initial - q seats are left).
    const resA2 = await api.post('/api/v1/orders', {
      buyer: a,
      body: { eventId: ttl30.eventId, sectorId, quantity: 1 },
    });
    // Oracle: FR-24 — after EXPIRED the same buyer can reserve again (state-machines.md).
    expect(resA2.status()).toBe(201);
  },
);
