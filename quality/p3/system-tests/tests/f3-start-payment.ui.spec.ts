import { expect, test } from '../fixtures';
import { OrderPage, requirePages } from '../pages';
import type { OrderCreatedDto } from '../support/types';

// F3 Start payment, UI. Owner: Cristian. Rule R2 of the decision table (fault mode error x
// PENDING_PAYMENT) as the buyer sees it.

test(
  'TC-F3-20 with the PSP in error mode the pay screen shows the generic error with its correlationId',
  { tag: ['@F3', '@FR-15', '@ui', '@psp', '@F3-fault', '@F3-error'] },
  async ({ page, api, buyer, qa }, testInfo) => {
    requirePages(testInfo, OrderPage);
    const main = await qa.slot('MAIN');
    // The reservation is made through the API: the buy screen is F2's object, not this test's.
    const created = await api.post('/api/v1/orders', {
      buyer,
      body: { eventId: main.eventId, sectorId: main.sectors.General, quantity: 1 },
    });
    // Precondition (not an oracle): there is an order to pay.
    expect(created.status(), 'precondition: order created').toBe(201);
    const { orderId } = (await created.json()) as OrderCreatedDto;
    await buyer.loginUi(page);
    const order = await new OrderPage(page).open(orderId);

    // With the PSP failing the click never reaches the mock checkout, so the page object that
    // pay() returns is not used.
    await order.pay();

    const panel = await order.errorPanel();
    // Oracle: FR-15 (R2) — apps/web/README.md rule 5: a code without its own text (here
    // PAYMENT_UNAVAILABLE) falls back to the generic message with the correlationId visible.
    expect(panel.message).not.toBe('');
    // Oracle: FR-15 (R2) — the visible correlationId is a UUID (common.yaml Problem.correlationId).
    expect(panel.correlationId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
    const read = await api.get(`/api/v1/orders/${orderId}`, { buyer });
    // Oracle: FR-15 (R2) — orders.yaml:100 (the buyer may retry while the reservation lives): the
    // failed attempt leaves the order PENDING_PAYMENT.
    expect(((await read.json()) as { status: string }).status).toBe('PENDING_PAYMENT');
  },
);
