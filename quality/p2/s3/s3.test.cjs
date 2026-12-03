'use strict';
// S3: orders <-> inventory over K13 (POST /internal/v1/reservations), plus the consumer-driven contract
// verified on both sides (quality/p2/tasks/s3-juan-esteban.md; DECISIONS #20-#23).
// Real parties: orders, inventory and both PostgreSQL databases. The test plays the gateway
// (POST /api/v1/orders with X-User-Id) and catalog (its projection is seeded with seed()).
// Two orders instances share the orders DB: `orders` talks to the real inventory, `ordersOnStub` talks
// to WireMock serving the contract (TC-S3-03 only).
const test = require('node:test');
const assert = require('node:assert/strict');
const h = require('../harness/index.cjs');
const k13 = require('./contract.cjs');

const env = {};

test.before(
  async () => {
    env.pg = await h.startPostgres(['inventory', 'orders']);
    env.wm = await h.startWireMock();
    env.inventory = await h.startService(
      'inventory',
      h.baseEnv('inventory', {
        DATABASE_URL: env.pg.urlFor('inventory'),
      }),
    );
    env.orders = await h.startService(
      'orders',
      h.baseEnv('orders', {
        DATABASE_URL: env.pg.urlFor('orders'),
        INVENTORY_URL: env.inventory.url,
      }),
    );
    env.ordersOnStub = await h.startService(
      'orders',
      h.baseEnv('orders', {
        DATABASE_URL: env.pg.urlFor('orders'),
        INVENTORY_URL: env.wm.url,
      }),
    );
  },
  { timeout: 300000 },
);

test.after(async () => {
  const errors = [];
  for (const party of [env.ordersOnStub, env.orders, env.inventory, env.wm, env.pg]) {
    await party?.stop().catch((error) => errors.push(error));
  }
  if (errors.length) throw new AggregateError(errors, 'S3 teardown failed');
});

test.beforeEach(async () => {
  await env.pg.truncateAll('inventory');
  await env.pg.truncateAll('orders');
  await env.wm.reset();
});

// ---- helpers --------------------------------------------------------------------------------------
function freshVars(extra = {}) {
  return {
    eventId: h.ids.v4(),
    sectorId: h.ids.v4(),
    buyerId: h.ids.v4(),
    idempotencyKey: h.ids.v4(),
    correlationId: h.ids.v4(),
    ...extra,
  };
}

/** Builds the interaction's provider state in the inventory DB and returns the placeholder values. */
async function providerState(id) {
  const vars = freshVars();
  switch (id) {
    case 'I1':
      await h.seed(env.pg, {
        eventId: vars.eventId,
        sectorId: vars.sectorId,
        capacity: 10,
        priceCents: 5000,
        maxTicketsPerPerson: 4,
      });
      break;
    case 'I2':
      await h.seed(env.pg, {
        eventId: vars.eventId,
        sectorId: vars.sectorId,
        capacity: 10,
        available: 0,
      });
      break;
    case 'I3':
      await h.seed(env.pg, {
        eventId: vars.eventId,
        sectorId: vars.sectorId,
        capacity: 10,
        available: 9,
      });
      await env.pg.query(
        'inventory',
        `
        INSERT INTO reservation (id, event_id, sector_id, buyer_id, quantity, unit_price_cents, total_cents, status, expires_at)
        VALUES ($1, $2, $3, $4, 1, 5000, 5000, 'ACTIVE', now() + interval '8 minutes')
      `,
        h.ids.v4(),
        vars.eventId,
        vars.sectorId,
        vars.buyerId,
      );
      break;
    case 'I4':
      break; // nothing projected
    default:
      throw new Error(`no provider state for ${id}`);
  }
  return vars;
}

async function readBody(response) {
  const text = await response.text();
  try {
    return text ? JSON.parse(text) : undefined;
  } catch {
    return text;
  }
}

/** POST /api/v1/orders as the gateway would forward it. */
async function createOrder(ordersUrl, vars, quantity) {
  const response = await fetch(`${ordersUrl}/api/v1/orders`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-User-Id': vars.buyerId,
      'Idempotency-Key': vars.idempotencyKey,
      'X-Correlation-Id': vars.correlationId,
    },
    body: JSON.stringify({ eventId: vars.eventId, sectorId: vars.sectorId, quantity }),
  });
  return { status: response.status, headers: response.headers, body: await readBody(response) };
}

const orderRows = (buyerId) =>
  env.pg.query('orders', 'SELECT * FROM "order" WHERE buyer_id = $1', buyerId);
const reservationRows = (buyerId) =>
  env.pg.query('inventory', 'SELECT * FROM reservation WHERE buyer_id = $1', buyerId);
async function available(vars) {
  const [row] = await env.pg.query(
    'inventory',
    'SELECT available FROM sector_availability WHERE event_id = $1 AND sector_id = $2',
    vars.eventId,
    vars.sectorId,
  );
  return row.available;
}

function assertProblem(response, status, code) {
  assert.equal(response.status, status, JSON.stringify(response.body));
  assert.match(response.headers.get('content-type') ?? '', /^application\/problem\+json/);
  assert.equal(response.body.code, code);
  assert.equal(response.body.status, status);
}

// ---- cases ----------------------------------------------------------------------------------------
test('TC-S3-01 orders reaches inventory over K13 and both databases record the reservation', async () => {
  for (const party of [env.inventory, env.orders]) {
    const ready = await fetch(`${party.url}/health/ready`);
    assert.equal(ready.status, 200, `${party.name} /health/ready`);
  }

  const vars = freshVars();
  await h.seed(env.pg, { eventId: vars.eventId, sectorId: vars.sectorId });
  const response = await createOrder(env.orders.url, vars, 2);
  assert.equal(response.status, 201, JSON.stringify(response.body));

  // Oracle on both sides of the connector: one row per DB, linked by the same reservationId.
  const [reservation, ...moreReservations] = await reservationRows(vars.buyerId);
  const [order, ...moreOrders] = await orderRows(vars.buyerId);
  assert.ok(reservation, 'reservation row in the inventory DB');
  assert.ok(order, 'order row in the orders DB');
  assert.equal(moreReservations.length + moreOrders.length, 0, 'exactly one row per DB');
  assert.equal(order.reservation_id, reservation.id);
  assert.equal(reservation.status, 'ACTIVE');
  assert.equal(response.body.reservationId, reservation.id);
});

test('TC-S3-02 provider: the real inventory honors every contract interaction', async (t) => {
  for (const interaction of k13.interactions) {
    await t.test(`${interaction.id} ${interaction.description}`, async () => {
      // The interaction may not drift from the published interface (one ajv check, DECISIONS #20).
      assert.deepEqual(
        k13.checkAgainstPublished(interaction),
        [],
        'interaction conforms to inventory.yaml',
      );

      const vars = await providerState(interaction.id);
      const request = k13.fill(interaction.request, vars);
      const response = await fetch(`${env.inventory.url}${request.path}`, {
        method: request.method,
        headers: { 'Content-Type': 'application/json', ...request.headers },
        body: JSON.stringify(request.body),
      });
      const actual = {
        status: response.status,
        headers: response.headers,
        body: await readBody(response),
      };
      const mismatches = k13.match(interaction, actual);
      assert.deepEqual(
        mismatches,
        [],
        `${interaction.id}: ${mismatches.join('; ')} :: ${JSON.stringify(actual.body)}`,
      );
    });
  }
});

test('TC-S3-03 consumer: orders maps each contract response as the contract implies', async (t) => {
  for (const interaction of k13.interactions) {
    await t.test(`${interaction.id} ${interaction.description}`, async () => {
      await env.wm.reset();
      const vars = freshVars();
      await env.wm.stub(k13.toStub(interaction, vars));
      const quantity = interaction.request.body.quantity;

      const response = await createOrder(env.ordersOnStub.url, vars, quantity);

      // The request that crossed K13 is the one in the contract (body, Idempotency-Key, X-Correlation-Id).
      const events = await env.wm.journal();
      assert.equal(events.length, 1, 'requests received by the stub');
      assert.equal(
        events[0].wasMatched,
        true,
        `request differs from ${interaction.id}: ${events[0].request.body}`,
      );

      const expected = interaction.response;
      const rows = await orderRows(vars.buyerId);
      if (expected.status === 201) {
        assert.equal(response.status, 201, JSON.stringify(response.body));
        assert.equal(response.body.status, 'PENDING_PAYMENT');
        assert.equal(response.body.reservationId, expected.body.reservationId);
        assert.equal(Date.parse(response.body.expiresAt), Date.parse(expected.body.expiresAt));
        assert.equal(response.body.unitPriceCents, expected.body.unitPriceCents);
        assert.equal(response.body.totalCents, expected.body.totalCents);
        assert.equal(rows.length, 1, 'order row');
        assert.equal(rows[0].reservation_id, expected.body.reservationId);
        assert.equal(rows[0].reservation_expires_at.getTime(), Date.parse(expected.body.expiresAt));
        assert.equal(Number(rows[0].unit_price_cents), expected.body.unitPriceCents);
        assert.equal(Number(rows[0].total_cents), expected.body.totalCents);
      } else {
        // orders.yaml:18-20: same status and code, and no order is created.
        assertProblem(response, expected.status, expected.body.code);
        assert.equal(rows.length, 0, 'no order row');
      }
    });
  }
});

test('TC-S3-04 real pair: data agrees in both databases and SOLD_OUT propagates unchanged', async (t) => {
  await t.test('valid order q=3: total_cents and expires_at equal in both DBs', async () => {
    const vars = freshVars();
    const sector = await h.seed(env.pg, {
      eventId: vars.eventId,
      sectorId: vars.sectorId,
      capacity: 10,
      priceCents: 5000,
    });
    const response = await createOrder(env.orders.url, vars, 3);
    assert.equal(response.status, 201, JSON.stringify(response.body));

    const [order] = await orderRows(vars.buyerId);
    const [reservation] = await reservationRows(vars.buyerId);
    assert.ok(order && reservation, 'order row and reservation row');
    assert.equal(order.reservation_id, reservation.id);
    assert.equal(Number(reservation.total_cents), 3 * sector.priceCents, 'inventory total_cents');
    assert.equal(
      Number(order.total_cents),
      Number(reservation.total_cents),
      'total_cents in both DBs',
    );
    assert.equal(
      Number(order.unit_price_cents),
      Number(reservation.unit_price_cents),
      'unit_price_cents in both DBs',
    );
    assert.equal(
      order.reservation_expires_at.getTime(),
      reservation.expires_at.getTime(),
      'expires_at in both DBs',
    );
    assert.equal(response.body.totalCents, 3 * sector.priceCents);
    assert.equal(Date.parse(response.body.expiresAt), reservation.expires_at.getTime());
    assert.equal(await available(vars), sector.capacity - 3, 'seats taken in inventory');
  });

  await t.test(
    'sold-out sector q=3: 409 SOLD_OUT reaches the buyer and nothing is written',
    async () => {
      const vars = freshVars();
      await h.seed(env.pg, { eventId: vars.eventId, sectorId: vars.sectorId, capacity: 2 });
      const response = await createOrder(env.orders.url, vars, 3);

      assertProblem(response, 409, 'SOLD_OUT');
      assert.equal((await orderRows(vars.buyerId)).length, 0, 'no order row');
      assert.equal((await reservationRows(vars.buyerId)).length, 0, 'no reservation row');
      assert.equal(await available(vars), 2, 'availability unchanged');
    },
  );
});
