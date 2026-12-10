import { randomUUID } from 'node:crypto';
import type { APIResponse } from '@playwright/test';
import { expect, test, type Api, type Buyer, type RequestOptions } from '../fixtures';
import { payOrder } from '../helpers/pay-order';
import { expiryMaxMs, POLL_INTERVALS, RECOVER_MAX_MS, RECOVER_RETRY_MS } from '../support/limits';
import type { OrderCreatedDto, PaymentIntentDto } from '../support/types';

// F3 Start payment, API. Owner: Cristian. Design: Juan José's decision table (fault mode of the
// PSP x state of the order), rules R1..R6; each test names its rule.

/** Creates an order (precondition of every rule: there is an order to pay). */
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

/** One payment attempt: a new Idempotency-Key per call (fixture `api`). */
const startPayment = (
  api: Api,
  buyer: Buyer,
  orderId: string,
  options: RequestOptions = {},
): Promise<APIResponse> =>
  api.post(`/api/v1/orders/${orderId}/payment-intents`, { buyer, ...options });

/**
 * Every amount the mock checkout page carries ("COP 200,000": en-US format, in pesos), in cents and
 * without repeats. All of them count: with two different ones the buyer cannot tell which is charged.
 */
function checkoutAmountsCents(html: string): number[] {
  const shown = [...html.matchAll(/COP\s+([\d,]+(?:\.\d+)?)/g)].map((match) =>
    Math.round(Number(match[1].replace(/,/g, '')) * 100),
  );
  return [...new Set(shown)];
}

test(
  'TC-F3-01 paying a PENDING_PAYMENT order reaches a checkout that shows totalCents',
  { tag: ['@F3', '@FR-14', '@api', '@psp'] },
  async ({ api, buyer, qa }) => {
    const main = await qa.slot('MAIN', { payable: true });
    const order = await createOrder(api, buyer, main.eventId, main.sectors.General, 2);

    const res = await startPayment(api, buyer, order.orderId);

    // Oracle: FR-14 (R1) — orders.yaml createPaymentIntent: 201 with the checkout URL to redirect to.
    expect(res.status()).toBe(201);
    const intent = (await res.json()) as PaymentIntentDto;
    const checkout = await api.get(intent.checkoutUrl);
    // Oracle: FR-14 (R1) — acceptance step 7 (they pay in the mock): the page behind checkoutUrl opens.
    expect(checkout.status()).toBe(200);
    // Oracle: FR-14 (R1) — the amount on the checkout equals totalCents of the order (the 201 of
    // createOrder for quantity 2).
    expect(checkoutAmountsCents(await checkout.text())).toEqual([order.totalCents]);
  },
);

test(
  'TC-F3-02 paying an EXPIRED order is rejected with RESERVATION_EXPIRED',
  { tag: ['@F3', '@FR-17', '@api'] },
  async ({ api, buyer, qa }) => {
    // Up to 90 s of expiry plus the entry probes of a cold environment do not fit safely in the
    // default 120 s: test.slow() triples the limit of this test.
    test.slow();
    const ttl30 = await qa.slot('TTL30');
    const order = await createOrder(api, buyer, ttl30.eventId, ttl30.sectors.Mesa, 1);
    // Precondition (not an oracle; FR-23 is verified in F5): the order is EXPIRED.
    await expect
      .poll(() => orderStatus(api, buyer, order.orderId), {
        timeout: expiryMaxMs(ttl30.rules.reservationTtlSeconds),
        intervals: POLL_INTERVALS,
        message: 'precondition: the order reaches EXPIRED',
      })
      .toBe('EXPIRED');

    const res = await startPayment(api, buyer, order.orderId);

    // Oracle: FR-17 (R4) — orders.yaml:94-97: 409 RESERVATION_EXPIRED when the order is no longer
    // PENDING_PAYMENT.
    await api.expectProblem(res, 409, 'RESERVATION_EXPIRED');
  },
);

test(
  'TC-F3-03 paying a PAID order is rejected with 409',
  { tag: ['@F3', '@FR-17', '@api', '@psp'] },
  async ({ api, buyer, qa }, testInfo) => {
    const main = await qa.slot('MAIN', { payable: true });
    const order = await createOrder(api, buyer, main.eventId, main.sectors.General, 1);
    // Precondition (not an oracle; FR-18 is verified in F4): the order is PAID.
    await payOrder(api, buyer, order.orderId);

    const res = await startPayment(api, buyer, order.orderId);

    // Oracle: FR-17 (R5) — orders.yaml:94-97: an order that is no longer PENDING_PAYMENT answers 409.
    // The decision table fixes only the status for PAID; the code is recorded as evidence.
    expect(res.status()).toBe(409);
    // Recorded, never asserted. A 409 without a JSON body is recorded as such instead of failing here.
    const body = (await res.json().catch(() => null)) as { code?: string } | null;
    testInfo.annotations.push({
      type: 'note',
      description: `409 code for a PAID order: ${body?.code ?? 'no JSON body'}`,
    });
  },
);

// R2 (fault mode error) and R3 (timeout) expect the same action, so they share one body.
for (const [tcId, mode] of [
  ['TC-F3-04', 'error'],
  ['TC-F3-05', 'timeout'],
] as const) {
  test(
    `${tcId} with the PSP in ${mode} mode paying answers 503 and the order stays PENDING_PAYMENT`,
    { tag: ['@F3', '@FR-15', '@api', '@psp', '@F3-fault', `@F3-${mode}`] },
    async ({ api, buyer, qa }) => {
      const main = await qa.slot('MAIN', { payable: true });
      const order = await createOrder(api, buyer, main.eventId, main.sectors.General, 1);
      const correlationId = randomUUID();

      const res = await startPayment(api, buyer, order.orderId, { correlationId });

      // Oracle: FR-15 (R2, R3) — orders.yaml:99-100: 503 PAYMENT_UNAVAILABLE when the payment
      // gateway fails or times out.
      const problem = await api.expectProblem(res, 503, 'PAYMENT_UNAVAILABLE');
      // Oracle: FR-15 — common.yaml Problem.correlationId is required and conventions.md:33 says the
      // X-Correlation-Id of the request is propagated: the error carries the id this attempt sent.
      expect(problem.correlationId).toBe(correlationId);
      // Oracle: FR-15 — orders.yaml:100 (the buyer may retry while the reservation lives): the
      // failed attempt leaves the order PENDING_PAYMENT.
      expect(await orderStatus(api, buyer, order.orderId)).toBe('PENDING_PAYMENT');
    },
  );
}

test(
  'TC-F3-06 once the PSP recovers a new attempt reaches the checkout',
  { tag: ['@F3', '@FR-15', '@api', '@psp', '@F3-fault', '@F3-recover'] },
  async ({ api, buyer, qa }, testInfo) => {
    const main = await qa.slot('MAIN', { payable: true });
    const order = await createOrder(api, buyer, main.eventId, main.sectors.General, 1);
    const started = Date.now();
    const statuses: number[] = [];
    let intent: PaymentIntentDto | undefined;

    // Oracle: FR-15 (R6) — acceptance E-06 (with MODE=none the payment completes again): the buyer
    // retries, one new attempt every RECOVER_RETRY_MS, and within RECOVER_MAX_MS one is accepted.
    await expect(async () => {
      const res = await startPayment(api, buyer, order.orderId);
      statuses.push(res.status());
      expect(res.status(), `payment attempt ${statuses.length}`).toBe(201);
      intent = (await res.json()) as PaymentIntentDto;
    }).toPass({ intervals: [RECOVER_RETRY_MS], timeout: RECOVER_MAX_MS });
    // Recorded, never asserted: how long the recovery took and what each attempt answered. The
    // harness runs this test only after an injected fault (P3_FAULT_RECOVERED_FROM); a 503 in this
    // list shows the breaker was still closing, a lone 201 that it had already closed.
    testInfo.annotations.push({
      type: 'recover-ms',
      description: `attempts answered ${statuses.join(', ')}; ${Date.now() - started} ms until one was accepted`,
    });

    const checkout = await api.get(intent!.checkoutUrl);
    // Oracle: FR-15 (R6) — "a new attempt reaches the checkout": the page behind checkoutUrl opens
    // and offers the payment of this order (the page of a finished payment shows no amount).
    expect(checkout.status()).toBe(200);
    expect(checkoutAmountsCents(await checkout.text())).toEqual([order.totalCents]);
  },
);
