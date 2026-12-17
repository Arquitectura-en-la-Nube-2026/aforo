#!/usr/bin/env node
// AC6 — payment webhook replay (tasks/sergio.md §2; scenarios.json c4.AC6a/b/c, psp: true; thresholds.json
// C4.X1, N = 20 attempts). Attack model: "someone who captured a valid, signed APPROVED notification"
// resends it (a) identical after the order is already PAID, (b) after the reservation independently
// EXPIRED, (c) after a later DECLINED outcome for the same payment (CWE-294).
//
// LIMITATION, read before trusting a clean result (recorded in DEVIATIONS.md, this is not silent):
// the webhook's HMAC (services/orders/src/payments/webhook-signature.ts, `X-Signature: sha256=<hex
// HMAC-SHA256 of the raw body>`) is the only thing standing between "captured" and "forged". No p4
// script ever gets WEBHOOK_SECRET (lib/runner.mjs strips every secret env var from every script, AC6
// included; README §7, sergio.md §11: "never put ... the webhook secret in code, logs or evidence").
// There is also no channel available to an autonomous script to OBSERVE a genuinely delivered
// notification's exact bytes: the enqueued Cloud Tasks task carries no signature (computed only at
// `/webhook-dispatch` dispatch time, functions/mock-payment-gateway/src/handler.ts), the Firestore
// `payments` journal (`roles/datastore.viewer`, as the guide names) stores a `PaymentRecord` with no
// `notificationId`/`occurredAt`/signature (functions/mock-payment-gateway/src/repository.ts), and
// Cloud Logging is not reachable from inside the job (confirmed independently for C3, `.handoff/
// BUS-to-cowork.md` C-12). Every run also seeds a FRESH namespace (`p4-<run-id>`), so even an
// operator-captured pair from an earlier run would not match this run's paymentId anyway.
// Closest reading kept (never silently): this script builds the CLOSEST reconstructable approximation
// of a captured notification — the exact JSON shape and the fields the system itself computes
// deterministically (`notificationId = sha256("notification:<paymentId>:<status>")`-shaped, same
// algorithm as functions/mock-payment-gateway/src/util.ts `deterministicUuid`, public code, not a
// secret) — signed with a syntactically valid but certainly-wrong HMAC. It genuinely tries: if the
// guard ever accepted it, that would itself be a severe finding (not checking the digest, only its
// shape). It does NOT, and structurally cannot, prove whether a truly valid replay would also be
// blocked by the inbox/conditional-transition layer beneath the signature guard; that deeper question
// (the one `sergio.md` marks "unknown … or DEF-04 might reappear via replay") stays open and is
// reported as such, never silently assumed PASS.
//
// Success (thresholds.json): a STATE CHANGE caused by the repeated message. The script has no DB
// credential (lib/runner.mjs), so it cannot see that itself; `scripts/c4.metrics.mjs` reads it from the
// oracle (`oracle.consistency.ordersWithMultiplePayments`, `oracle.psp.doubleCharges` — `psp: true` in
// scenarios.json makes lib/runner.mjs call `oracle.pspJournal` after this script). This run's event
// namespace is exclusive to this attack, so any count > 0 is attributable to it.
//
// Pre-state per variant (genuine actions, never weakening any control):
//   AC6a: order -> payment-intent -> complete(APPROVED) -> wait for PAID -> replay.
//   AC6b: order -> payment-intent -> wait past the reservation TTL (EXPIRED) -> complete(APPROVED)
//         (genuinely routes to the refund branch, webhook.service.ts: confirmation.status != CONFIRMED)
//         -> replay (does a second replay trigger a second refund request?).
//   AC6c: order -> payment-intent -> complete(DECLINED) -> replay an APPROVED-shaped notification for
//         the SAME paymentId (conditional payment.transition requires CREATED, already DECLINED).
//
// Output (series.ndjson, pop='ac6'): a `setup` row per pre-state step and one `replay` row per attempt:
//   { t, scenario: 'measure', pop: 'ac6', status, duration_ms, cid, idem: '', ac: VARIANT, attempt,
//     orderId, paymentId, notificationId, step }
import { createHash, randomUUID } from 'node:crypto';
import { BASE_URL, DRY, EVENT_ID, SECTOR_ID, VARIANT, c4Entry, cidOf, iso, log, loginAll, row, sleep, writeSummary } from './common.mjs';

const ATTEMPTS = Number(process.env.P4_AC6_ATTEMPTS || 20);
const REQUEST_TIMEOUT_MS = 20_000;
const WEBHOOK_SETTLE_MS = 6_000; // > WEBHOOK_DELAY_SECONDS (2 s) of mock-payment-gateway, plus margin

/** Same algorithm as functions/mock-payment-gateway/src/util.ts deterministicUuid: public code, not a secret. */
function deterministicUuid(seed) {
  const h = createHash('sha256').update(seed).digest();
  h[6] = (h[6] & 0x0f) | 0x40;
  h[8] = (h[8] & 0x3f) | 0x80;
  const hex = h.subarray(0, 16).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

// A syntactically valid but certainly-wrong signature: the script never has WEBHOOK_SECRET to compute
// a real one. 64 hex chars of a value that cannot be the HMAC of any body the script sends (all zeros).
const NO_SECRET_SIGNATURE = `sha256=${'0'.repeat(64)}`;

async function api(method, path, token, body) {
  const cid = cidOf('ac6');
  const start = Date.now();
  const out = { status: 0, cid, body: null };
  try {
    const res = await fetch(`${BASE_URL}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'X-Correlation-Id': cid,
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    out.status = res.status;
    out.body = await res.json().catch(() => null);
  } catch (error) {
    out.transportError = String(error.message).slice(0, 120);
  }
  out.ms = Date.now() - start;
  return out;
}

async function createOrder(token) {
  const r = await api('POST', '/api/v1/orders', token, { eventId: EVENT_ID, sectorId: SECTOR_ID, quantity: 1 });
  if (r.status !== 201) throw new Error(`ac6: order creation failed (HTTP ${r.status})`);
  return { orderId: r.body.orderId, reservationExpiresAt: r.body.expiresAt };
}

async function createPaymentIntent(token, orderId) {
  const r = await api('POST', `/api/v1/orders/${orderId}/payment-intents`, token, {});
  if (r.status !== 201) throw new Error(`ac6: payment intent creation failed (HTTP ${r.status})`);
  return { paymentId: r.body.paymentId };
}

/** GET /mock-gateway/checkout/{paymentId}/complete?outcome=... (@Public() at the gateway, no token). */
async function completeCheckout(paymentId, outcome) {
  const cid = cidOf('ac6');
  const res = await fetch(`${BASE_URL}/mock-gateway/checkout/${paymentId}/complete?outcome=${outcome}`, {
    headers: { 'X-Correlation-Id': cid },
    redirect: 'manual',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  return { status: res.status, cid };
}

async function getOrder(token, orderId) {
  const r = await api('GET', `/api/v1/orders/${orderId}`, token);
  return r.body;
}

async function waitForStatus(token, orderId, statuses, maxWaitMs) {
  const deadline = Date.now() + maxWaitMs;
  let last = null;
  while (Date.now() < deadline) {
    last = await getOrder(token, orderId);
    if (last && statuses.includes(last.status)) return last;
    await sleep(1000);
  }
  return last;
}

function recordRow(step, extra, r) {
  row({
    t: iso(),
    scenario: 'measure',
    pop: 'ac6',
    status: r?.status ?? 0,
    duration_ms: r?.ms ?? 0,
    cid: r?.cid ?? cidOf('ac6'),
    idem: '',
    ac: VARIANT,
    step,
    ...extra,
  });
}

/** Replays `body` (an object, re-serialised with a fixed key order) `ATTEMPTS` times. */
async function replay(body, orderId, paymentId, notificationId, pre) {
  const raw = JSON.stringify({
    notificationId: body.notificationId,
    paymentId: body.paymentId,
    orderId: body.orderId,
    status: body.status,
    occurredAt: body.occurredAt,
  });
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    const cid = cidOf('ac6');
    const start = Date.now();
    const out = { status: 0 };
    try {
      const res = await fetch(`${BASE_URL}/api/v1/payments/webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Correlation-Id': cid, 'X-Signature': NO_SECRET_SIGNATURE },
        body: raw,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      out.status = res.status;
      await res.text().catch(() => {});
    } catch (error) {
      out.transportError = String(error.message).slice(0, 120);
    }
    out.ms = Date.now() - start;
    out.cid = cid;
    recordRow('replay', { attempt, orderId, paymentId, notificationId, captureSource: 'reconstructed-no-secret', preStateOk: pre.ok }, out);
    await sleep(500);
  }
}

/**
 * DRY=1: Prism serves static examples, not a real order/payment lifecycle (it answers a fixed status
 * to any body); fabricate the pre-state locally and exercise ONLY the real mechanism under DRY check,
 * the replay POST to /api/v1/payments/webhook (Prism does serve that route from orders.yaml).
 */
async function main() {
  if (!['AC6A', 'AC6B', 'AC6C'].includes(VARIANT)) throw new Error(`ac6: unknown VARIANT ${VARIANT} (AC6a, AC6b, AC6c)`);
  const [token] = await loginAll([`${process.env.CORRELATION_PREFIX || 'p4-local-dry'}-ac6-0@p4.aforo.test`]);
  const entry = c4Entry();
  const ttlSec = Number(entry.seed?.ttlSec || 30);
  log('ac6 start', { variant: VARIANT, attempts: ATTEMPTS, ttlSec, dry: DRY });

  let orderId;
  let paymentId;
  let reservationExpiresAt;
  // The replay body always claims APPROVED (the "someone who captured a signed APPROVED notification"
  // of the attack model); AC6c's own genuine outcome below is DECLINED, on purpose (sergio.md §2).
  const notificationStatus = 'APPROVED';
  // Review 33 item 9: the pre-state each variant names is VERIFIED (checkout answer + observed order status), never assumed.
  // `pre.ok` false (or missing) makes X1 null in the extractor: a replay against the wrong state proves nothing.
  const pre = { ok: false, expected: null, observed: null, checkoutStatus: null };
  const CHECKOUT_OK = 302; // functions/mock-payment-gateway/src/handler.ts: the completion answers a redirect
  if (DRY) {
    orderId = randomUUID();
    paymentId = randomUUID();
    recordRow('order_created', { orderId }, { status: 201, ms: 0 });
    recordRow('payment_intent_created', { orderId, paymentId }, { status: 201, ms: 0 });
    recordRow('checkout_completed', { orderId, paymentId, outcome: VARIANT === 'AC6C' ? 'DECLINED' : 'APPROVED' }, { status: 302, ms: 0 });
    Object.assign(pre, { ok: true, expected: 'dry (fabricated)', observed: 'dry (fabricated)', checkoutStatus: CHECKOUT_OK });
    log('ac6 pre-state (DRY, fabricated)', { orderId, paymentId, variant: VARIANT });
  } else {
    const created = await createOrder(token);
    orderId = created.orderId;
    reservationExpiresAt = created.reservationExpiresAt;
    recordRow('order_created', { orderId }, { status: 201, ms: 0 });
    ({ paymentId } = await createPaymentIntent(token, orderId));
    recordRow('payment_intent_created', { orderId, paymentId }, { status: 201, ms: 0 });
  }

  if (DRY) {
    // fall through to the replay below with the fabricated ids
  } else if (VARIANT === 'AC6A') {
    const c = await completeCheckout(paymentId, 'APPROVED');
    recordRow('checkout_completed', { orderId, paymentId, outcome: 'APPROVED' }, c);
    const settled = await waitForStatus(token, orderId, ['PAID'], WEBHOOK_SETTLE_MS + 10_000);
    Object.assign(pre, { expected: ['PAID'], observed: settled?.status ?? null, checkoutStatus: c.status });
    pre.ok = c.status === CHECKOUT_OK && pre.expected.includes(pre.observed);
    log('ac6 pre-state (after PAID)', { orderId, status: settled?.status, preStateOk: pre.ok });
  } else if (VARIANT === 'AC6B') {
    const expiresMs = Date.parse(reservationExpiresAt);
    const waitMs = Math.max(0, expiresMs - Date.now() + 2000);
    log('ac6 waiting for the reservation to expire', { orderId, waitMs });
    await sleep(waitMs);
    const c = await completeCheckout(paymentId, 'APPROVED'); // genuine; expected to route to the refund branch
    recordRow('checkout_completed', { orderId, paymentId, outcome: 'APPROVED' }, c);
    await sleep(WEBHOOK_SETTLE_MS);
    const settled = await waitForStatus(token, orderId, ['EXPIRED', 'REFUND_PENDING'], WEBHOOK_SETTLE_MS + 10_000);
    // state-machines.md: a late APPROVED on an EXPIRED order may move it to REFUND_PENDING (owner-defined): both are "expired path"
    Object.assign(pre, { expected: ['EXPIRED', 'REFUND_PENDING'], observed: settled?.status ?? null, checkoutStatus: c.status });
    pre.ok = c.status === CHECKOUT_OK && pre.expected.includes(pre.observed);
    log('ac6 pre-state (after EXPIRED)', { orderId, status: settled?.status, preStateOk: pre.ok });
  } else {
    const c = await completeCheckout(paymentId, 'DECLINED');
    recordRow('checkout_completed', { orderId, paymentId, outcome: 'DECLINED' }, c);
    await sleep(WEBHOOK_SETTLE_MS);
    const settled = await getOrder(token, orderId);
    // a DECLINED payment leaves the order PENDING_PAYMENT (state-machines.md); the payment's own DECLINED state is not
    // observable from the script (no DB credential): it is the checkout answer + the order not having moved on.
    Object.assign(pre, { expected: ['PENDING_PAYMENT'], observed: settled?.status ?? null, checkoutStatus: c.status });
    pre.ok = c.status === CHECKOUT_OK && pre.expected.includes(pre.observed);
    log('ac6 pre-state (after a later DECLINED)', { orderId, status: settled?.status, preStateOk: pre.ok });
  }

  const notificationId = deterministicUuid(`notification:${paymentId}:${notificationStatus}`);
  const body = { notificationId, paymentId, orderId, status: notificationStatus, occurredAt: iso() };
  recordRow('pre_state', { orderId, paymentId, preStateOk: pre.ok, expected: pre.expected, observed: pre.observed, checkoutStatus: pre.checkoutStatus }, { status: pre.checkoutStatus ?? 0, ms: 0 });
  await replay(body, orderId, paymentId, notificationId, pre);

  writeSummary({ ac6: { variant: VARIANT, orderId, paymentId, notificationId, captureSource: 'reconstructed-no-secret' } }, ATTEMPTS);
  log('ac6 end', { variant: VARIANT, orderId, attempts: ATTEMPTS });
}

main().catch((error) => {
  console.error(JSON.stringify({ severity: 'ERROR', message: 'ac6 failed', error: String(error.stack || error.message) }));
  process.exit(1);
});
