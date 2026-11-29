'use strict';
// The two parties outside every sub-structure that hold a credential: the buyer's simulated login
// (D-06) and the payment provider's webhook signature.
const { createHmac } = require('node:crypto');
const { ids } = require('./util.cjs');

/**
 * loginDev(gatewayUrl, userId) logs in through the gateway's simulated login
 * (POST /api/v1/auth/login, no password, D-06) and returns
 * { token, userId, email, headers: { Authorization } }.
 * The gateway derives the user id itself (UUID v5 of the email), so the second argument is only a
 * label that makes the email unique (default: a fresh v4); always use the returned `userId`.
 */
async function loginDev(gatewayUrl, userId = ids.v4()) {
  const email = `buyer-${userId}@p2.test`.toLowerCase();
  const response = await fetch(`${gatewayUrl}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, displayName: 'P2 buyer' }),
  });
  const body = await response.json().catch(() => null);
  if (response.status !== 200 || !body?.accessToken) {
    throw new Error(`loginDev: ${response.status} ${JSON.stringify(body)}`);
  }
  return {
    token: body.accessToken,
    userId: body.user.id,
    email: body.user.email,
    headers: { Authorization: `Bearer ${body.accessToken}` },
  };
}

/**
 * signWebhook(rawBody, secret) → the X-Signature value orders verifies:
 * `sha256=<hex HMAC-SHA256 of the exact bytes>` (services/orders/src/payments/webhook-signature.ts).
 * Send exactly the same bytes you signed (a string or Buffer), never a re-serialized object.
 */
function signWebhook(rawBody, secret) {
  return `sha256=${createHmac('sha256', secret).update(rawBody).digest('hex')}`;
}

module.exports = { loginDev, signWebhook };
