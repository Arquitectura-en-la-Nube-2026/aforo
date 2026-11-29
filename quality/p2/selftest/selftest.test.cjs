'use strict';
// Selftest of the shared base (not a case of the deliverable): Postgres with one database per
// service, inventory + orders + gateway as child processes, WireMock, seed(), loginDev() and
// signWebhook() all work together. If this is green, every unit can build its environment.
const test = require('node:test');
const assert = require('node:assert/strict');
const h = require('../harness/index.cjs');

const env = {};

test.before(async () => {
  env.pg = await h.startPostgres(['inventory', 'orders']);
  env.wm = await h.startWireMock();
  env.inventory = await h.startService('inventory', h.baseEnv('inventory', { DATABASE_URL: env.pg.urlFor('inventory') }));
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
}, { timeout: 300000 });

test.after(async () => {
  for (const party of [env.gateway, env.orders, env.inventory, env.wm, env.pg]) {
    if (party) await party.stop().catch((error) => console.error(`stop failed: ${error.message}`));
  }
});

test.beforeEach(async () => {
  await env.pg.truncateAll('inventory');
  await env.pg.truncateAll('orders');
  await env.wm.reset();
});

test('SELFTEST-01 every service answers /health/ready', async () => {
  for (const service of [env.inventory, env.orders, env.gateway]) {
    const response = await fetch(`${service.url}/health/ready`);
    assert.equal(response.status, 200, `${service.name} /health/ready`);
    const body = await response.json();
    assert.equal(body.status, 'ok', `${service.name} readiness body ${JSON.stringify(body)}`);
  }
});

test('SELFTEST-02 seed() + POST /api/v1/orders through the gateway answers 201, PSP unused', async () => {
  const fixture = await h.seed(env.pg, { capacity: 10, maxTicketsPerPerson: 4, priceCents: 5000 });
  const buyer = await h.loginDev(env.gateway.url);
  const correlationId = h.ids.v4();
  const response = await fetch(`${env.gateway.url}/api/v1/orders`, {
    method: 'POST',
    headers: {
      ...buyer.headers,
      'Content-Type': 'application/json',
      'Idempotency-Key': h.ids.v4(),
      'X-Correlation-Id': correlationId,
    },
    body: JSON.stringify({ eventId: fixture.eventId, sectorId: fixture.sectorId, quantity: 2 }),
  });
  const body = await response.json();
  assert.equal(response.status, 201, JSON.stringify(body));
  assert.equal(body.status, 'PENDING_PAYMENT');
  assert.equal(body.totalCents, 10000);

  const [reservation] = await env.pg.query('inventory', 'SELECT * FROM reservation WHERE id = $1', body.reservationId);
  assert.equal(reservation?.status, 'ACTIVE');
  assert.equal(reservation.buyer_id, buyer.userId);
  const [sector] = await env.pg.query('inventory', 'SELECT available FROM sector_availability WHERE sector_id = $1', fixture.sectorId);
  assert.equal(sector.available, 8);
  const [order] = await env.pg.query('orders', 'SELECT * FROM "order" WHERE id = $1', body.orderId);
  assert.equal(order?.reservation_id, body.reservationId);

  assert.equal((await env.wm.journal()).length, 0, 'the PSP must not be called when an order is created');
});

test('SELFTEST-03 signWebhook() passes the signature guard through the gateway; a wrong secret gets 401', async () => {
  const body = JSON.stringify({
    notificationId: h.ids.v4(),
    paymentId: h.ids.v4(),
    orderId: h.ids.v4(),
    status: 'APPROVED',
    occurredAt: new Date().toISOString(),
  });
  const send = (signature) =>
    fetch(`${env.gateway.url}/api/v1/payments/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Signature': signature },
      body,
    });
  const good = await send(h.signWebhook(body, h.WEBHOOK_SECRET));
  assert.notEqual(good.status, 401, `signed webhook rejected: ${await good.text()}`);
  const bad = await send(h.signWebhook(body, 'not-the-secret'));
  assert.equal(bad.status, 401);
});
