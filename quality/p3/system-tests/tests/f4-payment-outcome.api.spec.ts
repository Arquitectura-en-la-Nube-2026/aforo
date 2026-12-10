import { randomUUID } from 'node:crypto';
import { expect, test, type Api, type Buyer } from '../fixtures';
import { payOrder } from '../helpers/pay-order';
import { requireWebhookSecret, signWebhook } from '../helpers/webhook';
import { expectStays } from '../support/waits';
import { expiryMaxMs, PAID_MAX_MS } from '../support/limits';
import type { OrderCreatedDto, OrderStatus, PaymentIntentDto } from '../support/types';

// F4 Payment outcome, API. Owner: Sergio. Expected results come from FR / state-machines.md, never
// from product code. The test acts as the PSP (the external actor) for the webhook cases.

/** Reserves q in a slot/sector and returns the created order. */
async function reserve(
  api: Api,
  buyer: Buyer,
  eventId: string,
  sectorId: string,
  quantity = 1,
): Promise<OrderCreatedDto> {
  const res = await api.post('/api/v1/orders', { buyer, body: { eventId, sectorId, quantity } });
  expect(res.status(), 'reservation created').toBe(201);
  return (await res.json()) as OrderCreatedDto;
}

/** Current status of an order as its owner reads it (a string with the HTTP code when not 200). */
async function statusOf(api: Api, buyer: Buyer, orderId: string): Promise<OrderStatus | string> {
  const res = await api.get(`/api/v1/orders/${orderId}`, { buyer });
  return res.status() === 200
    ? ((await res.json()) as { status: OrderStatus }).status
    : `HTTP ${res.status()}`;
}

test(
  'TC-F4-01 an APPROVED payment on a live reservation reaches PAID',
  { tag: ['@F4', '@FR-18', '@psp', '@api'] },
  async ({ api, buyer, qa }) => {
    const main = await qa.slot('MAIN');
    const order = await reserve(api, buyer, main.eventId, main.sectors.General);

    await payOrder(api, buyer, order.orderId, 'APPROVED');

    // Oracle: FR-18 — the detail reports PAID after an APPROVED payment (acceptance 7–9).
    const detail = await api.get(`/api/v1/orders/${order.orderId}`, { buyer });
    expect(detail.status()).toBe(200);
    expect(((await detail.json()) as { status: OrderStatus }).status).toBe('PAID');
    // Oracle: FR-18 — the same order is PAID in My orders (GET /orders).
    const list = await api.get('/api/v1/orders?page=0&size=50', { buyer });
    expect(list.status()).toBe(200);
    const mine = ((await list.json()) as { items: { orderId: string; status: OrderStatus }[] })
      .items;
    expect(mine.find((o) => o.orderId === order.orderId)?.status).toBe('PAID');
  },
);

test(
  'TC-F4-02 a DECLINED payment stays PENDING_PAYMENT; a new attempt reaches PAID',
  { tag: ['@F4', '@FR-19', '@psp', '@api'] },
  async ({ api, buyer, qa }) => {
    const main = await qa.slot('MAIN');
    const order = await reserve(api, buyer, main.eventId, main.sectors.General);

    const declined = await payOrder(api, buyer, order.orderId, 'DECLINED');
    // Oracle: FR-19 — a DECLINED payment leaves the order PENDING_PAYMENT (state-machines.md).
    expect(await statusOf(api, buyer, order.orderId)).toBe('PENDING_PAYMENT');

    const approved = await payOrder(api, buyer, order.orderId, 'APPROVED');
    // Oracle: FR-19 — a new attempt creates a new payment (a different paymentId).
    expect(approved.paymentId).not.toBe(declined.paymentId);
    // Oracle: FR-19 — the retried payment reaches PAID.
    expect(await statusOf(api, buyer, order.orderId)).toBe('PAID');
  },
);

test(
  'TC-F4-03 an APPROVED payment after the reservation expired leads to REFUND_PENDING',
  { tag: ['@F4', '@FR-21', '@psp', '@api', '@slow'] },
  async ({ api, buyer, qa }) => {
    const ttl = await qa.slot('TTL30');
    const sectorId = ttl.sectors.Mesa;
    const order = await reserve(api, buyer, ttl.eventId, sectorId);

    // Create the payment intent BEFORE expiry (afterwards payment-intents answers 409).
    const intentRes = await api.post(`/api/v1/orders/${order.orderId}/payment-intents`, { buyer });
    expect(intentRes.status(), 'payment intent created before expiry').toBe(201);
    const intent = (await intentRes.json()) as PaymentIntentDto;

    // Oracle: FR-21 — wait until the order expires (TTL 30 s + 60 s tolerance, expiryMaxMs).
    await expect
      .poll(() => statusOf(api, buyer, order.orderId), {
        timeout: expiryMaxMs(ttl.rules.reservationTtlSeconds),
        intervals: [2_000],
        message: 'order reaches EXPIRED',
      })
      .toBe('EXPIRED');

    // Now the PSP sends an APPROVED webhook (via the mock's complete link) for the expired order.
    const complete = await api.get(`${intent.checkoutUrl}/complete?outcome=APPROVED`, {
      maxRedirects: 0,
    });
    expect(complete.status(), 'checkout complete accepted').toBeGreaterThanOrEqual(200);
    expect(complete.status(), 'checkout complete accepted').toBeLessThan(400);

    // Oracle: FR-21 — a late APPROVED moves the order to REFUND_PENDING (state-machines.md).
    await expect
      .poll(() => statusOf(api, buyer, order.orderId), {
        timeout: PAID_MAX_MS,
        intervals: [2_000],
        message: 'order reaches REFUND_PENDING',
      })
      .toBe('REFUND_PENDING');
  },
);

test(
  'TC-F4-04 a DECLINED payment after the reservation expired stays EXPIRED',
  { tag: ['@F4', '@FR-19', '@FR-21', '@psp', '@api', '@slow'] },
  async ({ api, buyer, qa }) => {
    const ttl = await qa.slot('TTL30');
    const sectorId = ttl.sectors.Mesa;
    const order = await reserve(api, buyer, ttl.eventId, sectorId);

    const intentRes = await api.post(`/api/v1/orders/${order.orderId}/payment-intents`, { buyer });
    expect(intentRes.status(), 'payment intent created before expiry').toBe(201);
    const intent = (await intentRes.json()) as PaymentIntentDto;

    await expect
      .poll(() => statusOf(api, buyer, order.orderId), {
        timeout: expiryMaxMs(ttl.rules.reservationTtlSeconds),
        intervals: [2_000],
        message: 'order reaches EXPIRED',
      })
      .toBe('EXPIRED');

    const complete = await api.get(`${intent.checkoutUrl}/complete?outcome=DECLINED`, {
      maxRedirects: 0,
    });
    expect(complete.status(), 'checkout complete accepted').toBeGreaterThanOrEqual(200);
    expect(complete.status(), 'checkout complete accepted').toBeLessThan(400);

    // Oracle: FR-19/FR-21 — a DECLINED webhook causes no refund path; the order stays EXPIRED.
    await expectStays(
      () => statusOf(api, buyer, order.orderId),
      'EXPIRED',
      PAID_MAX_MS,
      'the expired order stays EXPIRED after a DECLINED webhook',
    );
  },
);

test(
  'TC-F4-05 a webhook signed with the wrong secret is rejected with 401',
  { tag: ['@F4', '@FR-20', '@psp', '@api'] },
  async ({ api, buyer, qa }) => {
    const main = await qa.slot('MAIN');
    const order = await reserve(api, buyer, main.eventId, main.sectors.General);
    const intentRes = await api.post(`/api/v1/orders/${order.orderId}/payment-intents`, { buyer });
    expect(intentRes.status(), 'payment intent created').toBe(201);
    const intent = (await intentRes.json()) as PaymentIntentDto;

    const rawBody = JSON.stringify({
      notificationId: randomUUID(),
      paymentId: intent.paymentId,
      orderId: order.orderId,
      status: 'APPROVED',
      occurredAt: new Date().toISOString(),
    });
    // F4-05 does not need the real secret: it signs with a wrong one on purpose.
    const res = await api.post('/api/v1/payments/webhook', {
      rawBody,
      idempotencyKey: false,
      headers: { 'X-Signature': signWebhook(rawBody, 'not-the-webhook-secret') },
    });

    // Oracle: FR-20a — conventions.md: an invalid signature answers 401 INVALID_SIGNATURE.
    await api.expectProblem(res, 401, 'INVALID_SIGNATURE');
    // Oracle: FR-20a — the order is unchanged (still PENDING_PAYMENT).
    expect(await statusOf(api, buyer, order.orderId)).toBe('PENDING_PAYMENT');
  },
);

test(
  'TC-F4-06 a duplicate APPROVED webhook causes no second change',
  { tag: ['@F4', '@FR-20', '@psp', '@api'] },
  async ({ api, buyer, qa }, testInfo) => {
    const secret = requireWebhookSecret(testInfo);
    const main = await qa.slot('MAIN');
    const order = await reserve(api, buyer, main.eventId, main.sectors.General);
    const intentRes = await api.post(`/api/v1/orders/${order.orderId}/payment-intents`, { buyer });
    expect(intentRes.status(), 'payment intent created').toBe(201);
    const intent = (await intentRes.json()) as PaymentIntentDto;

    const notificationId = randomUUID();
    const rawBody = JSON.stringify({
      notificationId,
      paymentId: intent.paymentId,
      orderId: order.orderId,
      status: 'APPROVED',
      occurredAt: new Date().toISOString(),
    });
    const send = () =>
      api.post('/api/v1/payments/webhook', {
        rawBody,
        idempotencyKey: false,
        headers: { 'X-Signature': signWebhook(rawBody, secret) },
      });

    const first = await send();
    // Oracle: FR-20b — a valid webhook is accepted (200) and the order becomes PAID.
    expect(first.status()).toBe(200);
    await expect
      .poll(() => statusOf(api, buyer, order.orderId), { timeout: PAID_MAX_MS, intervals: [2_000] })
      .toBe('PAID');

    const second = await send();
    // Oracle: FR-20b — a duplicate (same notificationId) is acknowledged 200 with no further change.
    expect(second.status()).toBe(200);
    await expectStays(
      () => statusOf(api, buyer, order.orderId),
      'PAID',
      PAID_MAX_MS,
      'the order stays PAID after a duplicate webhook',
    );
  },
);

test(
  'TC-F4-07 an APPROVED webhook over a DECLINED payment causes no change',
  { tag: ['@F4', '@FR-20', '@psp', '@api'] },
  async ({ api, buyer, qa }, testInfo) => {
    const secret = requireWebhookSecret(testInfo);
    const main = await qa.slot('MAIN');
    const order = await reserve(api, buyer, main.eventId, main.sectors.General);
    const intentRes = await api.post(`/api/v1/orders/${order.orderId}/payment-intents`, { buyer });
    expect(intentRes.status(), 'payment intent created').toBe(201);
    const intent = (await intentRes.json()) as PaymentIntentDto;

    // Decline the payment through the mock so it reaches the DECLINED state.
    const declined = await api.get(`${intent.checkoutUrl}/complete?outcome=DECLINED`, {
      maxRedirects: 0,
    });
    expect(declined.status(), 'checkout decline accepted').toBeGreaterThanOrEqual(200);
    expect(declined.status(), 'checkout decline accepted').toBeLessThan(400);
    // The order stays PENDING_PAYMENT after a decline.
    expect(await statusOf(api, buyer, order.orderId)).toBe('PENDING_PAYMENT');

    // Now the PSP sends an APPROVED webhook for the same (DECLINED) payment, new notificationId.
    const rawBody = JSON.stringify({
      notificationId: randomUUID(),
      paymentId: intent.paymentId,
      orderId: order.orderId,
      status: 'APPROVED',
      occurredAt: new Date().toISOString(),
    });
    const res = await api.post('/api/v1/payments/webhook', {
      rawBody,
      idempotencyKey: false,
      headers: { 'X-Signature': signWebhook(rawBody, secret) },
    });
    expect(res.status(), 'webhook acknowledged').toBe(200);

    // Oracle: FR-20c [A] — an APPROVED over a DECLINED payment does not move the order to PAID.
    await expectStays(
      () => statusOf(api, buyer, order.orderId),
      'PENDING_PAYMENT',
      PAID_MAX_MS,
      'the order stays PENDING_PAYMENT after APPROVED over a DECLINED payment',
    );
  },
);

test(
  "TC-F4-08 reading another buyer's order returns 404",
  { tag: ['@F4', '@FR-22', '@api'] },
  async ({ api, qa, twoBuyers }) => {
    const main = await qa.slot('MAIN');
    const { a, b } = twoBuyers;
    const order = await reserve(api, a, main.eventId, main.sectors.General);

    const res = await api.get(`/api/v1/orders/${order.orderId}`, { buyer: b });

    // Oracle: FR-22 — orders.yaml: buyer B reading buyer A's order gets 404 NOT_FOUND.
    await api.expectProblem(res, 404, 'NOT_FOUND');
  },
);

test(
  'TC-F4-09 a DECLINED then APPROVED on the same checkout causes no change',
  { tag: ['@F4', '@FR-20', '@psp', '@api'] },
  async ({ api, buyer, qa }) => {
    const main = await qa.slot('MAIN');
    const order = await reserve(api, buyer, main.eventId, main.sectors.General);
    const intentRes = await api.post(`/api/v1/orders/${order.orderId}/payment-intents`, { buyer });
    expect(intentRes.status(), 'payment intent created').toBe(201);
    const intent = (await intentRes.json()) as PaymentIntentDto;

    const decline = await api.get(`${intent.checkoutUrl}/complete?outcome=DECLINED`, {
      maxRedirects: 0,
    });
    expect(decline.status(), 'decline accepted').toBeLessThan(400);
    const approve = await api.get(`${intent.checkoutUrl}/complete?outcome=APPROVED`, {
      maxRedirects: 0,
    });
    expect(
      approve.status(),
      'second complete accepted or rejected by the mock',
    ).toBeGreaterThanOrEqual(200);

    // Oracle: FR-20 — the invalid payment transition DECLINED→APPROVED must not reach PAID.
    // Expected PASS: the component defect D1 TC-C4-11 is unreachable through this representative path.
    await expectStays(
      () => statusOf(api, buyer, order.orderId),
      'PENDING_PAYMENT',
      PAID_MAX_MS,
      'the order stays PENDING_PAYMENT after DECLINED then APPROVED on the same checkout',
    );
  },
);
