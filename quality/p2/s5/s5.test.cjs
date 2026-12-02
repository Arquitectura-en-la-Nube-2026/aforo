'use strict';
// S5 — inventory → Pub/Sub → orders (K22 ReservationExpired). Guide: quality/p2/tasks/s5-david.md.
// Real: inventory (+PG, outbox), the Pub/Sub emulator (the broker IS the connector, DECISIONS.md #11),
// orders (+PG, inbox). Outside: gateway (the test calls orders with X-User-Id), Cloud Tasks (the test
// calls inventory /expire), Cloud Scheduler (the test calls /internal/v1/housekeeping). PSP unused.
// Oracles: the probe pull subscription on the topic (the broker side of K22), inventory's outbox
// and orders' order/inbox tables over independent pg connections, orders' request log (push deliveries).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const Ajv2020 = require('ajv/dist/2020');
const addFormats = require('ajv-formats');
const h = require('../harness/index.cjs');
const { startPubSubEmulator } = require('./pubsub-emulator.cjs');

const TOPIC = 'aforo.inventory.reservation-expired';
const PUSH_SUBSCRIPTION = 'orders-reservation-expired';
const PUSH_ROUTE = `/internal/v1/events/${PUSH_SUBSCRIPTION}`;
const PROBE_SUBSCRIPTION = 'p2-probe-reservation-expired';
const DELIVERY_MS = 10000; // A7: no limit in the contract; ≤10 s adopted for the test (§8)

// Contract K22: envelope + ReservationExpired v1 (contracts/events/).
const ajv = new Ajv2020({ allErrors: true, strict: false });
addFormats(ajv);
const EVENTS = path.join(h.ROOT, 'contracts', 'events');
const validateEnvelope = ajv.compile(require(path.join(EVENTS, 'envelope.schema.json')));
const validateData = ajv.compile(require(path.join(EVENTS, 'reservation-expired.v1.schema.json')));

const env = {};

test.before(async () => {
  env.pg = await h.startPostgres(['inventory', 'orders']);
  env.pubsub = await startPubSubEmulator({ projectId: h.GCP_PROJECT_ID });
  // Topic and probe exist before anything is published (Pub/Sub keeps nothing for later subscriptions).
  await env.pubsub.createTopic(TOPIC);
  await env.pubsub.createPullSubscription(PROBE_SUBSCRIPTION, TOPIC);

  const pubsubEnv = { PUBSUB_EMULATOR_HOST: env.pubsub.host, GCP_PROJECT_ID: h.GCP_PROJECT_ID };
  env.inventory = await h.startService(
    'inventory',
    h.baseEnv('inventory', { ...pubsubEnv, DATABASE_URL: env.pg.urlFor('inventory'), TOPIC_RESERVATION_EXPIRED: TOPIC }),
  );
  env.orders = await h.startService(
    'orders',
    h.baseEnv('orders', {
      ...pubsubEnv,
      DATABASE_URL: env.pg.urlFor('orders'),
      INVENTORY_URL: env.inventory.url,
      PAYMENT_GATEWAY_URL: h.CLOSED_URL, // PSP unused in S5
    }),
  );
  // Push subscription only after orders listens (its port is known now).
  await env.pubsub.createPushSubscription(
    PUSH_SUBSCRIPTION,
    TOPIC,
    `${env.pubsub.hostUrl(env.orders.port)}${PUSH_ROUTE}`,
  );
}, { timeout: 600000 });

test.after(async () => {
  for (const party of [env.orders, env.inventory, env.pubsub, env.pg]) {
    if (party) await party.stop().catch((error) => console.error(`stop failed: ${error.message}`));
  }
});

test.beforeEach(async () => {
  await env.pg.truncateAll('inventory');
  await env.pg.truncateAll('orders');
  await env.pubsub.drain(PROBE_SUBSCRIPTION);
});

// ---- helpers ------------------------------------------------------------------------------------

/**
 * 2xx push deliveries orders answered for one message (from its request log). The push handler
 * adopts the envelope's correlationId, so the log line carries it; it is unique per test.
 */
function pushAcks(correlationId) {
  return env.orders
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
    .filter(
      (entry) =>
        entry &&
        entry.message === 'http.request' &&
        entry.route === PUSH_ROUTE &&
        entry.correlationId === correlationId &&
        entry.status >= 200 &&
        entry.status < 300,
    ).length;
}

/** Time left until `deadline`: every wait of one delivery shares the same A7 budget. */
const remaining = (deadline) => Math.max(deadline - Date.now(), 0);

/** Pulls from the probe until `count` messages arrived (acking them) or `deadline`; returns them. */
async function probeReceive(count, deadline) {
  const received = [];
  await h.waitUntil(async () => {
    const batch = await env.pubsub.pull(PROBE_SUBSCRIPTION);
    received.push(...batch); // before the ack, so a failed ack never hides a received message
    await env.pubsub.ack(PROBE_SUBSCRIPTION, batch.map((m) => m.ackId));
    return received.length >= count;
  }, remaining(deadline), 200);
  return received;
}

/** Order through orders (the test acts as the gateway), then the reservation's expiry instant moved to the past. */
async function createOrderAndOverdue(quantity) {
  const fixture = await h.seed(env.pg, { capacity: 10, maxTicketsPerPerson: 4, priceCents: 5000 });
  const buyerId = h.ids.v4();
  const response = await fetch(`${env.orders.url}/api/v1/orders`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-User-Id': buyerId,
      'X-User-Email': `buyer-${buyerId}@p2.test`,
      'Idempotency-Key': h.ids.v4(),
      'X-Correlation-Id': h.ids.v4(),
    },
    body: JSON.stringify({ eventId: fixture.eventId, sectorId: fixture.sectorId, quantity }),
  });
  const body = await response.json();
  assert.equal(response.status, 201, `POST /api/v1/orders: ${JSON.stringify(body)}`);
  assert.equal(body.status, 'PENDING_PAYMENT');
  await env.pg.query(
    'inventory',
    "UPDATE reservation SET expires_at = now() - interval '1 second' WHERE id = $1",
    body.reservationId,
  );
  return { fixture, buyerId, orderId: body.orderId, reservationId: body.reservationId };
}

/** Cloud Tasks' call: POST /internal/v1/reservations/{id}/expire on inventory. */
async function expire(reservationId) {
  const response = await fetch(`${env.inventory.url}/internal/v1/reservations/${reservationId}/expire`, {
    method: 'POST',
    headers: { 'X-Correlation-Id': h.ids.v4() },
  });
  const body = await response.json();
  assert.equal(response.status, 200, `expire: ${JSON.stringify(body)}`);
  return body;
}

const orderStatus = async (orderId) =>
  (await env.pg.query('orders', 'SELECT status FROM "order" WHERE id = $1', orderId))[0]?.status;
const inboxRows = (messageId) => env.pg.query('orders', 'SELECT message_id FROM inbox WHERE message_id = $1', messageId);
// The inbox is truncated before each test, so the whole table belongs to this test.
const inboxCount = async () => Number((await env.pg.query('orders', 'SELECT count(*)::int AS n FROM inbox'))[0].n);
const outboxRows = (reservationId) =>
  env.pg.query(
    'inventory',
    "SELECT id, type, published_at FROM outbox WHERE type = 'ReservationExpired' AND payload->'data'->>'reservationId' = $1",
    reservationId,
  );

/** Asserts a probe message is a valid K22 message; returns its envelope. */
function assertK22Message(message) {
  assert.ok(message.json, `message body is not JSON: ${message.text.slice(0, 200)}`);
  const envelope = message.json;
  assert.ok(validateEnvelope(envelope), `envelope schema: ${ajv.errorsText(validateEnvelope.errors)}`);
  assert.equal(envelope.type, 'ReservationExpired');
  assert.equal(envelope.version, 1);
  assert.equal(envelope.producer, 'inventory');
  assert.ok(validateData(envelope.data), `reservation-expired.v1 schema: ${ajv.errorsText(validateData.errors)}`);
  // Attributes type and correlationId mirror the envelope (contracts/events/README.md).
  assert.equal(message.attributes.type, envelope.type, 'attribute type');
  assert.equal(message.attributes.correlationId, envelope.correlationId, 'attribute correlationId');
  return envelope;
}

// ---- cases ---------------------------------------------------------------------------------------

test('TC-S5-01 expire publishes ReservationExpired through the broker and orders expires the order once', async () => {
  const { fixture, buyerId, orderId, reservationId } = await createOrderAndOverdue(2);

  const transition = await expire(reservationId);
  const deadline = Date.now() + DELIVERY_MS; // A7: the whole delivery within 10 s of /expire
  assert.equal(transition.status, 'EXPIRED', `expire answered ${JSON.stringify(transition)}`);

  // Producer leg: one outbox row, published (flushed after commit).
  const [row, ...extra] = await h.waitUntil(async () => {
    const rows = await outboxRows(reservationId);
    return rows.length > 0 && rows.every((r) => r.published_at) && rows;
  }, remaining(deadline));
  assert.equal(extra.length, 0, 'exactly one ReservationExpired outbox row');

  // Broker side: the probe's first pull batch holds exactly one valid K22 message for this reservation.
  const [message, ...more] = await probeReceive(1, deadline);
  assert.equal(more.length, 0, 'exactly one message in the probe batch');
  const envelope = assertK22Message(message);
  assert.equal(envelope.messageId, row.id, 'envelope messageId = outbox row id');
  assert.equal(envelope.data.reservationId, reservationId);
  assert.equal(envelope.data.quantity, 2);
  assert.equal(envelope.data.eventId, fixture.eventId);
  assert.equal(envelope.data.sectorId, fixture.sectorId);
  assert.equal(envelope.data.buyerId, buyerId);

  // Consumer side (A7): orders acked the push, the order is EXPIRED, exactly one inbox row.
  await h.waitUntil(() => pushAcks(envelope.correlationId) >= 1, remaining(deadline));
  await h.waitUntil(async () => (await orderStatus(orderId)) === 'EXPIRED', remaining(deadline));
  assert.equal((await inboxRows(envelope.messageId)).length, 1, 'one inbox row for the messageId');
  assert.equal(await inboxCount(), 1, 'one inbox row in total');
});

test('TC-S5-02 a duplicated delivery (crash between publish and mark-published) has no second effect', async () => {
  // Arrange: S5-01's state (order EXPIRED through K22, the first copy acked by orders and the probe).
  const { orderId, reservationId } = await createOrderAndOverdue(2);
  await expire(reservationId);
  const arranged = Date.now() + DELIVERY_MS;
  const [first] = await probeReceive(1, arranged);
  const { messageId, correlationId } = first.json;
  await h.waitUntil(() => pushAcks(correlationId) >= 1, remaining(arranged));
  await h.waitUntil(async () => (await orderStatus(orderId)) === 'EXPIRED', remaining(arranged));
  assert.equal(pushAcks(correlationId), 1, 'precondition: one push acked so far');
  const [orderBefore] = await env.pg.query('orders', 'SELECT * FROM "order" WHERE id = $1', orderId);

  // Fault: the row looks unpublished, as after a crash between publish and markPublished.
  await env.pg.query('inventory', 'UPDATE outbox SET published_at = NULL WHERE id = $1', messageId);
  const housekeeping = await fetch(`${env.inventory.url}/internal/v1/housekeeping`, { method: 'POST' });
  const deadline = Date.now() + DELIVERY_MS; // A7 from the republish
  assert.equal(housekeeping.status, 204, `housekeeping answered ${housekeeping.status}`);
  const [republished] = await outboxRows(reservationId);
  assert.ok(republished?.published_at, 'housekeeping re-marked the outbox row as published');

  // Broker side: a new publish (not a broker redelivery) carrying the same envelope messageId.
  const [second, ...more] = await probeReceive(1, deadline);
  assert.equal(more.length, 0, 'exactly one message in the probe batch');
  const duplicate = assertK22Message(second);
  assert.notEqual(second.pubsubMessageId, first.pubsubMessageId, 'a new publish, not a broker redelivery');
  assert.equal(duplicate.messageId, messageId, 'the duplicate keeps the same messageId');

  // Consumer side: orders received and acked the duplicate, without a second effect.
  await h.waitUntil(() => pushAcks(correlationId) >= 2, remaining(deadline));
  assert.equal((await inboxRows(messageId)).length, 1, 'inbox still has one row for the messageId');
  assert.equal(await inboxCount(), 1, 'inbox still has one row in total');
  const [orderAfter] = await env.pg.query('orders', 'SELECT * FROM "order" WHERE id = $1', orderId);
  assert.deepEqual(orderAfter, orderBefore, 'order unchanged by the duplicate');
});
