'use strict';
// Fixed environment per service under test. Ports and URLs of real parties come from the harness
// (overrides); everything else is fixed here so no suite rediscovers it.
// Verified against services/<x>/src/config (inventory-config.ts, config.ts, gateway-config.ts).
const { CLOSED_PORT, CLOSED_URL } = require('./util.cjs');

const WEBHOOK_SECRET = 'p2-webhook-secret-not-a-real-one';
const AUTH_SECRET = 'p2-auth-secret-with-at-least-32-bytes-0123456789';
const AUTH_ISSUER = 'https://gateway.p2.test';
const FRONTEND_ORIGIN = 'http://localhost:4200';
const GCP_PROJECT_ID = 'test';

const COMMON = {
  AUTH_MODE: 'dev',
  LOG_LEVEL: 'info',
  // Outbox flushes go to a closed port and fail fast (never to pubsub.googleapis.com). S5 overrides it.
  PUBSUB_EMULATOR_HOST: `127.0.0.1:${CLOSED_PORT}`,
};

const FIXED = {
  inventory: {
    SERVICE_NAME: 'inventory',
    GCP_PROJECT_ID,
    TOPIC_RESERVATION_EXPIRED: 'aforo.inventory.reservation-expired',
    // local: a setTimeout at expiresAt calls /expire; tests move time with SQL and call /expire.
    EXPIRY_SCHEDULER: 'local',
    DB_POOL_MAX: '2',
  },
  orders: {
    SERVICE_NAME: 'orders',
    GCP_PROJECT_ID,
    TOPIC_ORDER_PAID: 'aforo.orders.order-paid',
    FRONTEND_ORIGIN,
    WEBHOOK_SECRET,
    INVENTORY_URL: CLOSED_URL,
    PAYMENT_GATEWAY_URL: CLOSED_URL,
    DB_POOL_MAX: '3',
    // Same values as infra/envs/dev/services.tf (A3).
    HTTP_CONNECT_TIMEOUT_MS: '500',
    HTTP_RESPONSE_TIMEOUT_MS: '2000',
    CB_FAILURE_THRESHOLD: '5',
    CB_RESET_TIMEOUT_MS: '30000',
    RETRY_MAX_ATTEMPTS: '3',
    RETRY_BASE_DELAY_MS: '200',
    RETRY_MAX_DELAY_MS: '5000',
  },
  gateway: {
    SERVICE_NAME: 'gateway',
    AUTH_SECRET,
    AUTH_ISSUER,
    FRONTEND_ORIGIN,
    // Upstreams not under test point at a closed port.
    CATALOG_URL: CLOSED_URL,
    QUEUE_URL: CLOSED_URL,
    ORDERS_URL: CLOSED_URL,
    INVENTORY_URL: CLOSED_URL,
    MOCK_PAYMENT_GATEWAY_URL: CLOSED_URL,
    REDIS_URL: '', // rate limit off (fails open), as with Memorystore down
  },
};

/** Fixed env for `service` merged with `overrides` (DATABASE_URL, upstream URLs, CB_FAILURE_THRESHOLD, ...). */
function baseEnv(service, overrides = {}) {
  if (!FIXED[service]) throw new Error(`baseEnv: unknown service ${service} (inventory, orders, gateway)`);
  const env = { ...COMMON, ...FIXED[service], ...overrides };
  if (service !== 'gateway' && !env.DATABASE_URL) throw new Error(`baseEnv(${service}): DATABASE_URL is required`);
  return env;
}

module.exports = { baseEnv, WEBHOOK_SECRET, AUTH_SECRET, AUTH_ISSUER, FRONTEND_ORIGIN, GCP_PROJECT_ID };
