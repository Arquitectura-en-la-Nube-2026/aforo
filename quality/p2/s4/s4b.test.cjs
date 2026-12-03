'use strict';
// S4b: the two business flows across gateway, orders and inventory. Guide: quality/p2/tasks/s4-daniel.md.
// Real: gateway, orders and inventory (child processes) and their PostgreSQL databases. Outside: the
// buyer's browser and the PSP's webhook sender (this test logs in, calls the gateway and signs the
// webhook), Cloud Tasks (this test calls inventory's /expire) and the PSP itself (WireMock, A0).
// Oracles at every hop: inventory's reservation row, orders' order/payment/outbox rows, the WireMock
// journal and each service's request log (X-Correlation-Id, conventions.md "Correlation ID").
// OrderPaid is checked as the outbox row: publishing goes to a closed port in this environment.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const Ajv2020 = require('ajv/dist/2020');
const addFormats = require('ajv-formats');
const h = require('../harness/index.cjs');

const QUANTITY = 2;
// OrderPaid's topic (contracts/events/README.md, topic table; orders reads it from TOPIC_ORDER_PAID).
const ORDER_PAID_TOPIC = 'aforo.orders.order-paid';
const PRICE_CENTS = 5000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// CreatePaymentRequest from contracts/openapi/mock-payment-gateway.yaml, with Uuid, Cents and
// Currency resolved from components/common.yaml (same matcher as S2 and S4a).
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

// OrderPaid as published: envelope + order-paid.v1 (contracts/events/).
const ajv = new Ajv2020({ allErrors: true, strict: false });
addFormats(ajv);
const EVENTS = path.join(h.ROOT, 'contracts', 'events');
const validateEnvelope = ajv.compile(require(path.join(EVENTS, 'envelope.schema.json')));
const validateOrderPaid = ajv.compile(require(path.join(EVENTS, 'order-paid.v1.schema.json')));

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
  if (errors.length) throw new AggregateError(errors, 'S4b teardown failed');
});

test.beforeEach(async () => {
  await env.pg.truncateAll('inventory');
  await env.pg.truncateAll('orders');
  await env.wm.reset();
});

// ---- helpers ------------------------------------------------------------------------------------

/** Compares with a message that names the hop and shows both sides. */
function expectEqual(tag, actual, expected) {
  assert.deepEqual(
    actual,
    expected,
    `${tag}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`,
  );
}

/**
 * One fresh X-Correlation-Id per request of the flow. `seenAt` checks that the id reached a hop
 * (at least one 2xx request line carries it), not that it appears only once.
 */
const correlationIds = () => ({ order: h.ids.v4(), intent: h.ids.v4(), webhook: h.ids.v4() });

/** Seeds the event, logs a buyer in and creates the order through the gateway's public route. */
async function createOrder(correlationId) {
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
      'X-Correlation-Id': correlationId,
    },
    body: JSON.stringify({
      eventId: fixture.eventId,
      sectorId: fixture.sectorId,
      quantity: QUANTITY,
    }),
  });
  const order = await response.json();
  assert.equal(response.status, 201, `create order: ${JSON.stringify(order)}`);
  assert.equal(order.status, 'PENDING_PAYMENT', 'order created PENDING_PAYMENT');
  return { fixture, buyer, order };
}

/** The PSP answers 201 with the Payment the contract describes (mock-payment-gateway.yaml). */
function pspPayment(order, paymentId, status) {
  return {
    status: 201,
    headers: { 'Content-Type': 'application/json' },
    jsonBody: {
      paymentId,
      orderId: order.orderId,
      status,
      amountCents: order.totalCents,
      currency: 'COP',
      checkoutUrl: `${env.wm.url}/checkout/${paymentId}`,
      expiresAt: new Date(Date.now() + 600000).toISOString(),
    },
  };
}

/** Starts the payment through the gateway; the PSP stub is registered first. */
async function createPaymentIntent(buyer, order, correlationId) {
  const paymentId = h.ids.v4();
  await env.wm.stub({ request: paymentRequest, response: pspPayment(order, paymentId, 'CREATED') });
  const response = await fetch(
    `${env.gateway.url}/api/v1/orders/${order.orderId}/payment-intents`,
    {
      method: 'POST',
      headers: {
        ...buyer.headers,
        'Idempotency-Key': h.ids.v4(),
        'X-Correlation-Id': correlationId,
      },
    },
  );
  const intent = await response.json();
  assert.equal(response.status, 201, `create payment intent: ${JSON.stringify(intent)}`);
  assert.equal(intent.paymentId, paymentId, 'payment id from the PSP');
  return intent;
}

/** What the PSP's webhook sender does: POST the exact signed bytes of an APPROVED notification. */
async function postApprovedWebhook(intent, order, correlationId) {
  const rawBody = JSON.stringify({
    notificationId: h.ids.v4(),
    paymentId: intent.paymentId,
    orderId: order.orderId,
    status: 'APPROVED',
    occurredAt: new Date().toISOString(),
  });
  const response = await fetch(`${env.gateway.url}/api/v1/payments/webhook`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Signature': h.signWebhook(rawBody, h.WEBHOOK_SECRET),
      'X-Correlation-Id': correlationId,
    },
    body: rawBody,
  });
  // A5: the webhook answers 200 when processed.
  assert.equal(
    response.status,
    200,
    `webhook APPROVED: ${response.status} ${await response.text()}`,
  );
}

/** The `http.request` lines a service logged for one correlation id (conventions.md "Logs"). */
function requestLines(party, correlationId) {
  return party
    .logs()
    .split('\n')
    .filter((line) => line.startsWith('{'))
    .map((line) => {
      try {
        return JSON.parse(line);
      } catch {
        return null;
      }
    })
    .filter((entry) => entry?.message === 'http.request' && entry.correlationId === correlationId);
}

/** True when `party` logged a 2xx request carrying `correlationId` (log lines are written on finish). */
async function seenAt(party, correlationId) {
  const ok = () =>
    requestLines(party, correlationId).some((entry) => entry.status >= 200 && entry.status < 300);
  return h.waitUntil(ok, 5000).catch(() => false);
}

function header(request, name) {
  const value = Object.entries(request.headers).find(([key]) => key.toLowerCase() === name)?.[1];
  return Array.isArray(value) ? value[0] : value;
}

const reservationRows = () => env.pg.query('inventory', 'SELECT id, status FROM reservation');
const orderRows = () => env.pg.query('orders', 'SELECT id, status FROM "order"');
const paymentRows = () => env.pg.query('orders', 'SELECT id, status FROM payment');
const orderPaidRows = () =>
  env.pg.query(
    'orders',
    "SELECT id, topic, correlation_id, payload FROM outbox WHERE type = 'OrderPaid'",
  );

// ---- cases ---------------------------------------------------------------------------------------

test('TC-S4-03 main flow: order, payment intent and APPROVED webhook end PAID with one OrderPaid', async () => {
  const cid = correlationIds();
  const { fixture, buyer, order } = await createOrder(cid.order);
  const intent = await createPaymentIntent(buyer, order, cid.intent);
  await postApprovedWebhook(intent, order, cid.webhook);

  // Final states on each side (state-machines.md: Reservation, Order, Payment).
  expectEqual('[inventory] reservation', await reservationRows(), [
    { id: order.reservationId, status: 'CONFIRMED' },
  ]);
  expectEqual('[orders] order', await orderRows(), [{ id: order.orderId, status: 'PAID' }]);
  expectEqual('[orders] payment', await paymentRows(), [
    { id: intent.paymentId, status: 'APPROVED' },
  ]);

  // OrderPaid via outbox: exactly one row, valid against the event contract, for this order.
  const rows = await orderPaidRows();
  assert.equal(rows.length, 1, `[orders] OrderPaid outbox rows: ${rows.length}`);
  const [row] = rows;
  assert.equal(row.topic, ORDER_PAID_TOPIC, '[orders] OrderPaid outbox topic');
  const envelope = row.payload;
  assert.ok(validateEnvelope(envelope), `envelope: ${ajv.errorsText(validateEnvelope.errors)}`);
  assert.equal(envelope.type, 'OrderPaid');
  assert.equal(envelope.producer, 'orders');
  assert.ok(
    validateOrderPaid(envelope.data),
    `order-paid.v1: ${ajv.errorsText(validateOrderPaid.errors)}`,
  );
  expectEqual(
    '[orders] OrderPaid data',
    {
      orderId: envelope.data.orderId,
      reservationId: envelope.data.reservationId,
      paymentId: envelope.data.paymentId,
      eventId: envelope.data.eventId,
      sectorId: envelope.data.sectorId,
      buyerId: envelope.data.buyerId,
      quantity: envelope.data.quantity,
      totalCents: envelope.data.totalCents,
    },
    {
      orderId: order.orderId,
      reservationId: order.reservationId,
      paymentId: intent.paymentId,
      eventId: fixture.eventId,
      sectorId: fixture.sectorId,
      buyerId: buyer.userId,
      quantity: QUANTITY,
      totalCents: QUANTITY * PRICE_CENTS,
    },
  );

  // The PSP received exactly the one payment request of this flow.
  const journal = await env.wm.journal();
  assert.equal(journal.length, 1, `[PSP] requests received: ${journal.length}`);
  assert.equal(journal[0].wasMatched, true, `[PSP] rejected: ${journal[0].request.body}`);

  // Same X-Correlation-Id at every hop of each request (conventions.md "Correlation ID").
  expectEqual(
    'X-Correlation-Id seen per hop',
    {
      'order: gateway': await seenAt(env.gateway, cid.order),
      'order: orders': await seenAt(env.orders, cid.order),
      'order: inventory (reserve)': await seenAt(env.inventory, cid.order),
      'intent: gateway': await seenAt(env.gateway, cid.intent),
      'intent: orders': await seenAt(env.orders, cid.intent),
      'intent: PSP (journal)': header(journal[0].request, 'x-correlation-id') === cid.intent,
      'webhook: gateway': await seenAt(env.gateway, cid.webhook),
      'webhook: orders': await seenAt(env.orders, cid.webhook),
      'webhook: inventory (confirm)': await seenAt(env.inventory, cid.webhook),
      'webhook: outbox row': row.correlation_id === cid.webhook,
      'webhook: OrderPaid envelope': envelope.correlationId === cid.webhook,
    },
    {
      'order: gateway': true,
      'order: orders': true,
      'order: inventory (reserve)': true,
      'intent: gateway': true,
      'intent: orders': true,
      'intent: PSP (journal)': true,
      'webhook: gateway': true,
      'webhook: orders': true,
      'webhook: inventory (confirm)': true,
      'webhook: outbox row': true,
      'webhook: OrderPaid envelope': true,
    },
  );
});

test('TC-S4-04 error flow: APPROVED after the reservation EXPIRED ends REFUND_PENDING with one refund', async () => {
  const cid = correlationIds();
  const { buyer, order } = await createOrder(cid.order);
  // The intent goes first: once the reservation is gone, orders answers 409 to a new intent.
  const intent = await createPaymentIntent(buyer, order, cid.intent);

  // Time moved by SQL (DECISIONS.md #29), then Cloud Tasks' call to inventory.
  await env.pg.query(
    'inventory',
    "UPDATE reservation SET expires_at = now() - interval '1 second' WHERE id = $1",
    order.reservationId,
  );
  const expire = await fetch(
    `${env.inventory.url}/internal/v1/reservations/${order.reservationId}/expire`,
    { method: 'POST', headers: { 'X-Correlation-Id': h.ids.v4() } },
  );
  const transition = await expire.json();
  assert.equal(expire.status, 200, `expire: ${JSON.stringify(transition)}`);
  assert.equal(transition.status, 'EXPIRED', 'precondition: reservation expired in inventory');

  // The PSP accepts the refund (refundPayment, mock-payment-gateway.yaml).
  await env.wm.stub({
    request: { method: 'POST', urlPath: `/payments/${intent.paymentId}/refunds` },
    response: pspPayment(order, intent.paymentId, 'REFUNDED'),
  });
  await postApprovedWebhook(intent, order, cid.webhook);

  // A6: reservation stays EXPIRED (never reactivated), order REFUND_PENDING, payment REFUNDED.
  // Checked right after the 200, without waiting: the webhook is processed synchronously, refund
  // included (orders.yaml webhook, ADR-0002), so a late REFUNDED would be a regression.
  expectEqual('[inventory] reservation', await reservationRows(), [
    { id: order.reservationId, status: 'EXPIRED' },
  ]);
  expectEqual('[orders] order', await orderRows(), [
    { id: order.orderId, status: 'REFUND_PENDING' },
  ]);
  expectEqual('[orders] payment', await paymentRows(), [
    { id: intent.paymentId, status: 'REFUNDED' },
  ]);

  // A6: exactly one refund request reached the PSP, with a UUID Idempotency-Key.
  const refunds = (await env.wm.journal()).filter(
    (event) => event.request.url === `/payments/${intent.paymentId}/refunds`,
  );
  assert.equal(refunds.length, 1, `[PSP] refund requests: ${refunds.length}`);
  assert.equal(refunds[0].request.method, 'POST', '[PSP] refund method');
  assert.equal(refunds[0].wasMatched, true, '[PSP] refund request matched the stub');
  assert.match(
    header(refunds[0].request, 'idempotency-key') ?? '',
    UUID,
    '[PSP] refund Idempotency-Key is a UUID (common.yaml IdempotencyKey)',
  );

  // No OrderPaid: the order was never paid.
  expectEqual('[orders] OrderPaid outbox rows', await orderPaidRows(), []);
});
