'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const h = require('../harness/index.cjs');

// CreatePaymentRequest from contracts/openapi/mock-payment-gateway.yaml,
// with Uuid, Cents and Currency resolved from components/common.yaml.
const paymentRequest = {
  method: 'POST',
  urlPath: '/payments',
  bodyPatterns: [{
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
  }],
};

const env = {};

test.before(async () => {
  env.pg = await h.startPostgres(['orders']);
  env.wm = await h.startWireMock();
  env.orders = await h.startService('orders', h.baseEnv('orders', {
    DATABASE_URL: env.pg.urlFor('orders'),
    PAYMENT_GATEWAY_URL: env.wm.url,
    CB_FAILURE_THRESHOLD: '100',
  }));
}, { timeout: 300000 });

test.after(async () => {
  const errors = [];
  for (const party of [env.orders, env.wm, env.pg]) {
    await party?.stop().catch((error) => errors.push(error));
  }
  if (errors.length) throw new AggregateError(errors, 'S2 teardown failed');
});

test.beforeEach(async () => {
  await env.pg.truncateAll('orders');
  await env.wm.reset();
});

async function seedOrder() {
  const orderId = h.ids.v4();
  const buyerId = h.ids.v4();
  await env.pg.query('orders', `
    INSERT INTO "order" (
      id, buyer_id, event_id, sector_id, quantity, reservation_id,
      reservation_expires_at, unit_price_cents, total_cents, status
    ) VALUES ($1, $2, $3, $4, 3, $5, now() + interval '10 minutes', 5000, 15000, 'PENDING_PAYMENT')
  `, orderId, buyerId, h.ids.v4(), h.ids.v4(), h.ids.v4());

  return { orderId, buyerId, key: h.ids.v4(), correlationId: h.ids.v4() };
}

function paymentCreated(order) {
  const paymentId = h.ids.v4();
  return {
    status: 201,
    headers: { 'Content-Type': 'application/json' },
    jsonBody: {
      paymentId,
      orderId: order.orderId,
      status: 'CREATED',
      amountCents: 15000,
      currency: 'COP',
      checkoutUrl: `${env.wm.url}/checkout/${paymentId}`,
      expiresAt: new Date(Date.now() + 600000).toISOString(),
    },
  };
}

async function stubSequence(responses) {
  const scenarioName = 'create payment';
  let requiredScenarioState = 'Started';
  for (const [index, response] of responses.entries()) {
    const newScenarioState = `After attempt ${index + 1}`;
    await env.wm.stub({
      scenarioName,
      requiredScenarioState,
      newScenarioState,
      request: paymentRequest,
      response,
    });
    requiredScenarioState = newScenarioState;
  }
}

function createIntent(order) {
  return fetch(`${env.orders.url}/api/v1/orders/${order.orderId}/payment-intents`, {
    method: 'POST',
    headers: {
      'X-User-Id': order.buyerId,
      'Idempotency-Key': order.key,
      'X-Correlation-Id': order.correlationId,
    },
  });
}

function header(request, name) {
  const value = Object.entries(request.headers).find(([key]) => key.toLowerCase() === name)?.[1];
  return Array.isArray(value) ? value[0] : value;
}

async function assertAttempts(order, count) {
  const events = await env.wm.journal();
  assert.equal(events.length, count, 'number of requests received by WireMock');
  for (const event of events) {
    assert.equal(event.request.method, 'POST');
    assert.equal(event.request.url, '/payments');
    assert.equal(event.wasMatched, true, `WireMock rejected: ${event.request.body}`);
    assert.equal(header(event.request, 'idempotency-key'), order.key);
  }
  return events.map(({ request }) => request);
}

test('TC-S2-01 orders connects to PostgreSQL and the PSP', async () => {
  const ready = await fetch(`${env.orders.url}/health/ready`);
  assert.equal(ready.status, 200);
  assert.equal((await ready.json()).status, 'ok');

  const order = await seedOrder();
  const created = paymentCreated(order);
  await env.wm.stub({ request: paymentRequest, response: created });
  const response = await createIntent(order);
  await assertAttempts(order, 1);
  assert.equal(response.status, 201, await response.text());
  // Other side of K2: orders persisted the PSP's payment in its own database.
  const rows = await env.pg.query(
    'orders',
    'SELECT id, order_id, amount_cents::int AS amount_cents, currency, status FROM payment WHERE order_id = $1',
    order.orderId,
  );
  assert.deepEqual(rows, [{
    id: created.jsonBody.paymentId,
    order_id: order.orderId,
    amount_cents: 15000,
    currency: 'COP',
    status: 'CREATED',
  }]);
});

test('TC-S2-02 PSP receives the agreed JSON types and propagated headers', async () => {
  const order = await seedOrder();
  await env.wm.stub({ request: paymentRequest, response: paymentCreated(order) });
  const response = await createIntent(order);

  const [request] = await assertAttempts(order, 1);
  assert.deepEqual(JSON.parse(request.body), {
    orderId: order.orderId,
    amountCents: 15000,
    currency: 'COP',
    returnUrl: `${h.FRONTEND_ORIGIN}/orders/${order.orderId}`,
  });
  assert.equal(header(request, 'x-correlation-id'), order.correlationId);
  assert.equal(response.status, 201, await response.text());
});

test('TC-S2-03 PSP fails twice, third attempt succeeds', async () => {
  const order = await seedOrder();
  const unavailable = {
    status: 503,
    headers: { 'Content-Type': 'application/problem+json' },
    jsonBody: {
      type: 'about:blank',
      title: 'Service Unavailable',
      status: 503,
      code: 'PAYMENT_UNAVAILABLE',
      correlationId: order.correlationId,
    },
  };
  const created = paymentCreated(order);
  await stubSequence([unavailable, unavailable, created]);

  const response = await createIntent(order);
  assert.equal(response.status, 201, await response.text());
  await assertAttempts(order, 3);
  const rows = await env.pg.query('orders', 'SELECT id, status FROM payment WHERE order_id = $1', order.orderId);
  assert.deepEqual(rows, [{ id: created.jsonBody.paymentId, status: 'CREATED' }]);
});

test('TC-S2-04 PSP response times out on all three attempts', async () => {
  const order = await seedOrder();
  await env.wm.stub({
    request: paymentRequest,
    response: { ...paymentCreated(order), fixedDelayMilliseconds: 5000 },
  });

  const response = await createIntent(order);
  const body = await response.json();
  assert.equal(response.status, 503, JSON.stringify(body));
  assert.match(response.headers.get('content-type') ?? '', /^application\/problem\+json\b/i);
  assert.equal(body.code, 'PAYMENT_UNAVAILABLE');
  // The delayed response may still be completing when orders returns its timeout.
  await h.waitUntil(async () => (await env.wm.journal()).length >= 3);
  await assertAttempts(order, 3);
  // [A] orders.yaml (503 PAYMENT_UNAVAILABLE) does not say whether a payment row is stored before the PSP
  // answers; expected: no row, since the PSP never returned a paymentId.
  const payments = await env.pg.query('orders', 'SELECT id, status FROM payment WHERE order_id = $1', order.orderId);
  assert.deepEqual(payments, []);
  // state-machines.md: an order leaves PENDING_PAYMENT only by webhook or ReservationExpired; the buyer may retry.
  const orders = await env.pg.query('orders', 'SELECT status FROM "order" WHERE id = $1', order.orderId);
  assert.deepEqual(orders, [{ status: 'PENDING_PAYMENT' }]);
});

test('TC-S2-05 PSP resets the first connection, second attempt succeeds', async () => {
  const order = await seedOrder();
  const created = paymentCreated(order);
  await stubSequence([{ fault: 'CONNECTION_RESET_BY_PEER' }, created]);

  const response = await createIntent(order);
  assert.equal(response.status, 201, await response.text());
  await assertAttempts(order, 2);
  const rows = await env.pg.query('orders', 'SELECT id, status FROM payment WHERE order_id = $1', order.orderId);
  assert.deepEqual(rows, [{ id: created.jsonBody.paymentId, status: 'CREATED' }]);
});
