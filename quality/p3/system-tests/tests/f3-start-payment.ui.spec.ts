import { expect, test } from '../fixtures';
import { OrderPage, requirePages } from '../pages';
import type { OrderCreatedDto, ProblemDto } from '../support/types';

// F3 Start payment, UI. Owner: Cristian. Rule R2 of the decision table (fault mode error x
// PENDING_PAYMENT) as the buyer sees it.

test(
  'TC-F3-20 with the PSP in error mode the pay screen shows the generic error with its correlationId',
  { tag: ['@F3', '@FR-15', '@ui', '@psp', '@F3-fault', '@F3-error'] },
  async ({ page, api, buyer, qa }, testInfo) => {
    requirePages(testInfo, OrderPage);
    const main = await qa.slot('MAIN', { payable: true });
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

    // With the PSP failing the click never reaches the mock checkout: requestPayment() only starts
    // the attempt, and the answer to the click is read from the browser's own request.
    const [attempt] = await Promise.all([
      page.waitForResponse(
        (response) =>
          response.request().method() === 'POST' &&
          response.url().endsWith(`/api/v1/orders/${orderId}/payment-intents`),
      ),
      order.requestPayment(),
    ]);

    // Precondition (not an oracle; R2 through the API is TC-F3-04): the attempt was refused.
    expect(attempt.status(), 'precondition: the payment attempt answers 503').toBe(503);
    const problem = (await attempt.json()) as ProblemDto;
    const panel = await order.errorPanel();
    // Oracle: FR-15 (R2) — apps/web/README.md rule 5: the error panel shows a message...
    expect(panel.message).not.toBe('');
    // Oracle: FR-15 (R2) — ...with the correlationId visible: the one of the error just answered.
    expect(panel.correlationId).toBe(problem.correlationId);
    const read = await api.get(`/api/v1/orders/${orderId}`, { buyer });
    // Precondition (not an oracle): the order can be read.
    expect(read.status(), 'precondition: order read').toBe(200);
    // Oracle: FR-15 (R2) — orders.yaml:100 (the buyer may retry while the reservation lives): the
    // failed attempt leaves the order PENDING_PAYMENT.
    expect(((await read.json()) as { status: string }).status).toBe('PENDING_PAYMENT');
  },
);
