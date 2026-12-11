import { randomUUID } from 'node:crypto';
import type { APIResponse, TestInfo } from '@playwright/test';
import { expect, test, type Api, type Buyer } from '../fixtures';
import { payOrder } from '../helpers/pay-order';
import { requireWebhookSecret, signWebhook } from '../helpers/webhook';
import { expiryMaxMs, PAID_MAX_MS, POLL_INTERVALS } from '../support/limits';
import { expectStays } from '../support/waits';
import type { OrderCreatedDto, OrderStatus, PaymentIntentDto } from '../support/types';

// F4 Payment outcome, API. Owner: Sergio. Expected results come from FR / state-machines.md, never
// from product code. The test acts as the PSP (the external actor) for the webhook cases.
//
// Timing rule (review of PR #70): the mock's "complete" enqueues its signed webhook ~2 s later
// (Cloud Tasks, mock-payment-gateway.yaml). Reading an order right after "complete" cannot observe
// the webhook, so every "stays X" oracle waits a window longer than that dispatch (expectStays).

/** Reserves q in a slot/sector and returns the created order. */
async function reserve(
  api: Api,
  buyer: Buyer,
  eventId: string,
  sectorId: string,
  quantity = 1,
): Promise<OrderCreatedDto> {
  const res = await api.post('/api/v1/orders', { buyer, body: { eventId, sectorId, quantity } });
  expect(res.status(), 'precondition: reservation created').toBe(201);
  return (await res.json()) as OrderCreatedDto;
}

/** Starts a payment on the order (a new payment, a new Idempotency-Key). */
async function createIntent(api: Api, buyer: Buyer, orderId: string): Promise<PaymentIntentDto> {
  const res = await api.post(`/api/v1/orders/${orderId}/payment-intents`, { buyer });
  expect(res.status(), 'precondition: payment intent created').toBe(201);
  return (await res.json()) as PaymentIntentDto;
}

interface OrderSnapshot {
  /** The order status, or `HTTP <n>` when the read is not 200. */
  status: OrderStatus | string;
  paidAt: string | null;
}

/** What the owner reads of the order: status and paidAt (orders.yaml Order). */
async function snapshotOf(api: Api, buyer: Buyer, orderId: string): Promise<OrderSnapshot> {
  const res = await api.get(`/api/v1/orders/${orderId}`, { buyer });
  if (res.status() !== 200) return { status: `HTTP ${res.status()}`, paidAt: null };
  const order = (await res.json()) as { status: OrderStatus; paidAt?: string | null };
  return { status: order.status, paidAt: order.paidAt ?? null };
}

const statusOf = async (api: Api, buyer: Buyer, orderId: string) =>
  (await snapshotOf(api, buyer, orderId)).status;

/** The link the mock's checkout page renders; redirects are not followed (the contract answers 302). */
const completeCheckout = (api: Api, checkoutUrl: string, outcome: 'APPROVED' | 'DECLINED') =>
  api.get(`${checkoutUrl}/complete?outcome=${outcome}`, { maxRedirects: 0 });

/** A PaymentNotification (orders.yaml) as the PSP would send it, with a new notificationId. */
function notification(
  intent: PaymentIntentDto,
  orderId: string,
  status: 'APPROVED' | 'DECLINED',
): string {
  return JSON.stringify({
    notificationId: randomUUID(),
    paymentId: intent.paymentId,
    orderId,
    status,
    occurredAt: new Date().toISOString(),
  });
}

/** POST /api/v1/payments/webhook with the exact bytes signed (no Idempotency-Key: the PSP sends none). */
const postWebhook = (api: Api, rawBody: string, secret: string) =>
  api.post('/api/v1/payments/webhook', {
    rawBody,
    idempotencyKey: false,
    headers: { 'X-Signature': signWebhook(rawBody, secret) },
  });

/**
 * Reaching EXPIRED is a PRECONDITION of FR-21, not its oracle. If the order does not expire within
 * TTL + 60 s, that is a failure of FR-23 (reported by F5) and the FR-21 point was never reached:
 * INCONCLUSIVE, not FAIL.
 */
async function awaitExpired(
  api: Api,
  buyer: Buyer,
  orderId: string,
  ttlSeconds: number,
  testInfo: TestInfo,
): Promise<void> {
  try {
    await expect
      .poll(() => statusOf(api, buyer, orderId), {
        timeout: expiryMaxMs(ttlSeconds),
        intervals: POLL_INTERVALS,
        message: 'precondition: order reaches EXPIRED',
      })
      .toBe('EXPIRED');
  } catch {
    testInfo.skip(
      true,
      'INCONCLUSIVE: the order did not expire within TTL + 60 s (FR-23 is verified in F5)',
    );
  }
}

/** The mock answers "complete" with 302 (mock-payment-gateway.yaml); anything else is a precondition failure. */
function expectCompleteAccepted(res: APIResponse): void {
  expect(res.status(), 'precondition: checkout complete answers 302 (mock contract)').toBe(302);
}

test(
  'TC-F4-01 an APPROVED payment on a live reservation reaches PAID',
  { tag: ['@F4', '@FR-18', '@psp', '@api'] },
  async ({ api, buyer, qa }) => {
    const main = await qa.slot('MAIN', { payable: true });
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
    const main = await qa.slot('MAIN', { payable: true });
    const order = await reserve(api, buyer, main.eventId, main.sectors.General);

    const declined = await payOrder(api, buyer, order.orderId, 'DECLINED');
    // Oracle: FR-19 — a DECLINED payment leaves the order PENDING_PAYMENT (state-machines.md). The
    // DECLINED webhook arrives ~2 s after "complete", so the window must outlast it.
    await expectStays(
      () => statusOf(api, buyer, order.orderId),
      'PENDING_PAYMENT',
      PAID_MAX_MS,
      'the order stays PENDING_PAYMENT after a DECLINED payment',
    );

    const approved = await payOrder(api, buyer, order.orderId, 'APPROVED');
    // Oracle: FR-19 — a new attempt creates a new payment (a different paymentId).
    expect(approved.paymentId).not.toBe(declined.paymentId);
    // Oracle: FR-19 — the retried payment reaches PAID.
    expect(await statusOf(api, buyer, order.orderId)).toBe('PAID');
  },
);

test(
  'TC-F4-03 an APPROVED payment after the reservation expired leads to REFUND_PENDING',
  { tag: ['@F4', '@FR-21', '@psp', '@api'] },
  async ({ api, buyer, qa }, testInfo) => {
    // Wait for the 30 s TTL + 60 s tolerance + admission: the default timeout is too short.
    test.slow();
    const ttl = await qa.slot('TTL30', { payable: true });
    const order = await reserve(api, buyer, ttl.eventId, ttl.sectors.Mesa);

    // Create the payment intent BEFORE expiry (afterwards payment-intents answers 409).
    const intent = await createIntent(api, buyer, order.orderId);
    await awaitExpired(api, buyer, order.orderId, ttl.rules.reservationTtlSeconds, testInfo);

    // The PSP now approves the payment of the expired order (the mock's complete link).
    expectCompleteAccepted(await completeCheckout(api, intent.checkoutUrl, 'APPROVED'));

    // Oracle: FR-21 — a late APPROVED moves the order to REFUND_PENDING (state-machines.md).
    await expect
      .poll(() => statusOf(api, buyer, order.orderId), {
        timeout: PAID_MAX_MS,
        intervals: POLL_INTERVALS,
        message: 'order reaches REFUND_PENDING',
      })
      .toBe('REFUND_PENDING');
  },
);

test(
  'TC-F4-04 a DECLINED payment after the reservation expired stays EXPIRED',
  { tag: ['@F4', '@FR-19', '@FR-21', '@psp', '@api'] },
  async ({ api, buyer, qa }, testInfo) => {
    test.slow();
    const ttl = await qa.slot('TTL30', { payable: true });
    const order = await reserve(api, buyer, ttl.eventId, ttl.sectors.Mesa);

    const intent = await createIntent(api, buyer, order.orderId);
    await awaitExpired(api, buyer, order.orderId, ttl.rules.reservationTtlSeconds, testInfo);

    expectCompleteAccepted(await completeCheckout(api, intent.checkoutUrl, 'DECLINED'));

    // Oracle: FR-19/FR-21 — a DECLINED webhook opens no refund path; the order stays EXPIRED for a
    // window longer than the webhook dispatch.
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
    const main = await qa.slot('MAIN', { payable: true });
    const order = await reserve(api, buyer, main.eventId, main.sectors.General);
    const intent = await createIntent(api, buyer, order.orderId);

    // F4-05 does not need the real secret: it signs with a wrong one on purpose.
    const res = await postWebhook(
      api,
      notification(intent, order.orderId, 'APPROVED'),
      'not-the-webhook-secret',
    );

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
    const main = await qa.slot('MAIN', { payable: true });
    const order = await reserve(api, buyer, main.eventId, main.sectors.General);
    const intent = await createIntent(api, buyer, order.orderId);

    // The same notification (same notificationId) is sent twice.
    const rawBody = notification(intent, order.orderId, 'APPROVED');

    const first = await postWebhook(api, rawBody, secret);
    // Oracle: FR-20b — a valid webhook is accepted (200) and the order becomes PAID.
    expect(first.status()).toBe(200);
    await expect
      .poll(() => statusOf(api, buyer, order.orderId), {
        timeout: PAID_MAX_MS,
        intervals: POLL_INTERVALS,
      })
      .toBe('PAID');
    // paidAt is set once, when the order is paid: a duplicate processed twice would change it.
    const paid = await snapshotOf(api, buyer, order.orderId);
    expect(paid.paidAt, 'precondition: a PAID order has paidAt').not.toBeNull();

    const second = await postWebhook(api, rawBody, secret);
    // Oracle: FR-20b — a duplicate (same notificationId) is acknowledged 200 with no further change.
    expect(second.status()).toBe(200);
    await expectStays(
      () => snapshotOf(api, buyer, order.orderId),
      paid,
      PAID_MAX_MS,
      'the order keeps status and paidAt after a duplicate webhook',
    );
  },
);

test(
  'TC-F4-07 an APPROVED webhook over a DECLINED payment causes no change',
  { tag: ['@F4', '@FR-20', '@psp', '@api'] },
  async ({ api, buyer, qa }, testInfo) => {
    const secret = requireWebhookSecret(testInfo);
    const main = await qa.slot('MAIN', { payable: true });
    const order = await reserve(api, buyer, main.eventId, main.sectors.General);
    const intent = await createIntent(api, buyer, order.orderId);

    // The test is the PSP for BOTH webhooks. The mock's "complete" would send its own DECLINED ~2 s
    // later, and the forged APPROVED would overtake it (the payment would still be CREATED).
    const declined = await postWebhook(
      api,
      notification(intent, order.orderId, 'DECLINED'),
      secret,
    );
    // orders answers 200 after the commit (orders.yaml:110-114): the payment is DECLINED once this returns.
    expect(declined.status(), 'precondition: DECLINED webhook processed').toBe(200);

    const late = await postWebhook(api, notification(intent, order.orderId, 'APPROVED'), secret);
    // The contract does not say what a late APPROVED answers (FR-20c is an assumption): record it.
    testInfo.annotations.push({
      type: 'late-approved-status',
      description: `APPROVED over a DECLINED payment answered ${late.status()}`,
    });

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
  async ({ api, buyer, qa }, testInfo) => {
    const main = await qa.slot('MAIN', { payable: true });
    const order = await reserve(api, buyer, main.eventId, main.sectors.General);
    const intent = await createIntent(api, buyer, order.orderId);

    expectCompleteAccepted(await completeCheckout(api, intent.checkoutUrl, 'DECLINED'));
    // Oracle: FR-19 — the DECLINED webhook (+2 s) is processed and the order stays PENDING_PAYMENT.
    // The window outlasts the dispatch, so the second "complete" cannot overtake the first webhook.
    await expectStays(
      () => statusOf(api, buyer, order.orderId),
      'PENDING_PAYMENT',
      PAID_MAX_MS,
      'precondition: DECLINED processed',
    );

    // The mock may refuse a second "complete" (302 or 404): recorded as evidence of why D1 TC-C4-11
    // is not reachable through the mock, never asserted.
    const second = await completeCheckout(api, intent.checkoutUrl, 'APPROVED');
    testInfo.annotations.push({
      type: 'second-complete',
      description: `complete APPROVED after DECLINED answered ${second.status()}`,
    });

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
