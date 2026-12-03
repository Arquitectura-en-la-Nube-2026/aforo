'use strict';
// S4a: the gateway's public route to orders and the payment webhook relay (K10), with K13 (orders ->
// inventory) and K14 (orders -> PSP) as the other legs the test reads. Real: gateway, orders and
// inventory (child processes) and their PostgreSQL databases. Outside: the buyer's browser and the
// PSP's webhook sender (this test logs in, calls the gateway and signs the webhook) and the PSP
// itself (WireMock, A0).
const test = require('node:test');
const assert = require('node:assert/strict');
const h = require('../harness/index.cjs');

const QUANTITY = 2;
const PRICE_CENTS = 5000;

// CreatePaymentRequest from contracts/openapi/mock-payment-gateway.yaml, with Uuid, Cents and
// Currency resolved from components/common.yaml (same matcher as S2).
const paymentRequest = {
  method: 'POST',
  urlPath: '/payments',
  bodyPatterns: [
    {
      matchesJsonSchema: {
        type: 'object',
        required: ['orderId', 'amountCents', 'currency', 'returnUrl'],
        additionalProperties: false,
        properties: {
          orderId: { type: 'string', format: 'uuid' },
          amountCents: { type: 'integer', minimum: 0 },
          currency: { type: 'string', enum: ['COP'] },
          returnUrl: { type: 'string', format: 'uri' },
        },
      },
    },
  ],
};

const env = {};

test.before(
  async () => {
    env.pg = await h.startPostgres(['inventory', 'orders']);
    env.wm = await h.startWireMock();
    env.inventory = await h.startService(
      'inventory',
      h.baseEnv('inventory', { DATABASE_URL: env.pg.urlFor('inventory') }),
    );
    env.orders = await h.startService(
      'orders',
      h.baseEnv('orders', {
        DATABASE_URL: env.pg.urlFor('orders'),
        INVENTORY_URL: env.inventory.url,
        PAYMENT_GATEWAY_URL: env.wm.url,
      }),
    );
    env.gateway = await h.startService(
      'gateway',
      h.baseEnv('gateway', {
        ORDERS_URL: env.orders.url,
        INVENTORY_URL: env.inventory.url,
        MOCK_PAYMENT_GATEWAY_URL: env.wm.url,
      }),
    );
  },
  { timeout: 300000 },
);

test.after(async () => {
  const errors = [];
  for (const party of [env.gateway, env.orders, env.inventory, env.wm, env.pg]) {
    await party?.stop().catch((error) => errors.push(error));
  }
  if (errors.length) throw new AggregateError(errors, 'S4a teardown failed');
});

test.beforeEach(async () => {
  await env.pg.truncateAll('inventory');
  await env.pg.truncateAll('orders');
  await env.wm.reset();
});

/** Compares with a message that names the connector and shows both sides. */
function expectEqual(tag, actual, expected) {
  assert.deepEqual(
    actual,
    expected,
    `${tag}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`,
  );
}

/** Seeds the event, logs a buyer in and creates the order through the gateway's public route. */
async function createOrder() {
  const fixture = await h.seed(env.pg, {
    capacity: 10,
    maxTicketsPerPerson: 4,
    priceCents: PRICE_CENTS,
  });
  const buyer = await h.loginDev(env.gateway.url);
  const response = await fetch(`${env.gateway.url}/api/v1/orders`, {
    method: 'POST',
    headers: {
      ...buyer.headers,
      'Content-Type': 'application/json',
      'Idempotency-Key': h.ids.v4(),
    },
    body: JSON.stringify({
      eventId: fixture.eventId,
      sectorId: fixture.sectorId,
      quantity: QUANTITY,
    }),
  });
  const order = await response.json();
  assert.equal(response.status, 201, `create order: ${JSON.stringify(order)}`);
  return { buyer, order };
}

/** The PSP answers 201 with the payment the contract describes for this order. */
function paymentCreated(order) {
  const paymentId = h.ids.v4();
  return {
    status: 201,
    headers: { 'Content-Type': 'application/json' },
    jsonBody: {
      paymentId,
      orderId: order.orderId,
      status: 'CREATED',
      amountCents: order.totalCents,
      currency: 'COP',
      checkoutUrl: `${env.wm.url}/checkout/${paymentId}`,
      expiresAt: new Date(Date.now() + 600000).toISOString(),
    },
  };
}

/** Starts the payment through the gateway's public route; the PSP stub is registered first. */
async function createPaymentIntent(buyer, order) {
  const created = paymentCreated(order);
  await env.wm.stub({ request: paymentRequest, response: created });
  const response = await fetch(
    `${env.gateway.url}/api/v1/orders/${order.orderId}/payment-intents`,
    { method: 'POST', headers: { ...buyer.headers, 'Idempotency-Key': h.ids.v4() } },
  );
  const intent = await response.json();
  assert.equal(response.status, 201, `create payment intent: ${JSON.stringify(intent)}`);
  assert.equal(intent.paymentId, created.jsonBody.paymentId, 'payment id from the PSP');
  return intent;
}

/** A PaymentNotification (orders.yaml) with a fresh notificationId. */
function notification(intent, order, status = 'APPROVED') {
  return {
    notificationId: h.ids.v4(),
    paymentId: intent.paymentId,
    orderId: order.orderId,
    status,
    occurredAt: new Date().toISOString(),
  };
}

/** What the PSP's webhook sender does: POST the exact bytes it signed to the gateway. */
function postWebhook(rawBody, secret) {
  return fetch(`${env.gateway.url}/api/v1/payments/webhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Signature': h.signWebhook(rawBody, secret) },
    body: rawBody,
  });
}

const inboxIds = () => env.pg.query('orders', 'SELECT message_id FROM inbox');

test('TC-S4-01 each connector records exactly one exchange: route, K13, K14 and webhook', async () => {
  const { buyer, order } = await createOrder();

  expectEqual(
    '[K10 route] orders database',
    await env.pg.query('orders', 'SELECT id, buyer_id, reservation_id, status FROM "order"'),
    [
      {
        id: order.orderId,
        buyer_id: buyer.userId,
        reservation_id: order.reservationId,
        status: 'PENDING_PAYMENT',
      },
    ],
  );
  expectEqual(
    '[K13] inventory database',
    await env.pg.query('inventory', 'SELECT id, buyer_id, quantity, status FROM reservation'),
    [{ id: order.reservationId, buyer_id: buyer.userId, quantity: QUANTITY, status: 'ACTIVE' }],
  );

  const intent = await createPaymentIntent(buyer, order);
  const journal = await env.wm.journal();
  assert.equal(journal.length, 1, `[K14] requests received by the PSP: ${journal.length}`);
  const [exchange] = journal;
  assert.equal(exchange.request.method, 'POST', '[K14] method');
  assert.equal(exchange.request.url, '/payments', '[K14] path');
  assert.equal(exchange.wasMatched, true, `[K14] the PSP rejected: ${exchange.request.body}`);
  expectEqual('[K14] request body', JSON.parse(exchange.request.body), {
    orderId: order.orderId,
    amountCents: order.totalCents,
    currency: 'COP',
    returnUrl: `${h.FRONTEND_ORIGIN}/orders/${order.orderId}`,
  });

  const approved = notification(intent, order);
  const response = await postWebhook(JSON.stringify(approved), h.WEBHOOK_SECRET);
  assert.equal(response.status, 200, `[K10 webhook] status ${response.status}`);
  expectEqual('[K10 webhook] inbox rows', await inboxIds(), [
    { message_id: approved.notificationId },
  ]);
  expectEqual(
    '[K13] reservation after the webhook',
    await env.pg.query('inventory', 'SELECT id, status FROM reservation'),
    [{ id: order.reservationId, status: 'CONFIRMED' }],
  );
});

test('TC-S4-02 the gateway forwards the webhook bytes unchanged: pretty JSON passes, wrong secret gets 401', async () => {
  const { buyer, order } = await createOrder();
  const intent = await createPaymentIntent(buyer, order);

  // The real mock sends compact JSON, which a re-serializing gateway would leave intact.
  const accepted = notification(intent, order);
  const pretty = JSON.stringify(accepted, null, 2);
  assert.notEqual(pretty, JSON.stringify(accepted), 'the fixture must not be canonical JSON');
  const first = await postWebhook(pretty, h.WEBHOOK_SECRET);
  assert.equal(
    first.status,
    200,
    `[K10 webhook] signed pretty-printed body: ${await first.text()}`,
  );
  expectEqual('[K10 webhook] inbox after the signed body', await inboxIds(), [
    { message_id: accepted.notificationId },
  ]);

  const forged = notification(intent, order);
  const second = await postWebhook(JSON.stringify(forged, null, 2), 'not-the-secret');
  assert.equal(second.status, 401, `[K10 webhook] wrong secret: status ${second.status}`);
  assert.match(second.headers.get('content-type') ?? '', /^application\/problem\+json\b/i);
  assert.equal((await second.json()).code, 'INVALID_SIGNATURE');
  expectEqual('[K10 webhook] inbox after the wrong secret', await inboxIds(), [
    { message_id: accepted.notificationId },
  ]);
});
