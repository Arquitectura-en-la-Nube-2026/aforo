import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from '../fixtures';
import type { OrderCreatedDto, OrderStatus, ProblemDto } from '../support/types';

// F3 Payment start, circuit breaker (FR-16), API. Owner: Daniel.
// The test is the stimulus half of a semi-automatic oracle: it records every payment attempt with
// a known X-Correlation-Id in fr16-attempts.json. The observation half (calls that reached the
// PSP substitute) is counted from the mock's request journal by quality/p3/tools/psp-journal.mjs.

/** Payment attempts in the series: more than N = 5 (FR-16) so the open circuit is observable. */
const ATTEMPTS = 8;
const ATTEMPTS_FILE = path.resolve(__dirname, '../../../reports/p3/fr16-attempts.json');

interface Attempt {
  k: number;
  correlationId: string;
  status: number;
  code: string | null;
  at: string;
}

test(
  'TC-F3-07 with the PSP failing, a series of payment attempts all return 503 and the order stays PENDING_PAYMENT',
  { tag: ['@F3', '@FR-16', '@api', '@psp', '@F3-fault', '@F3-error'] },
  async ({ api, buyer, qa }, testInfo) => {
    const main = await qa.slot('MAIN', { payable: true });
    const sectorId = main.sectors.General;

    const created = await api.post('/api/v1/orders', {
      buyer,
      body: { eventId: main.eventId, sectorId, quantity: 1 },
    });
    // Oracle: FR-16 — precondition: one PENDING_PAYMENT order of MAIN (orders.yaml createOrder 201).
    expect(created.status(), 'order created').toBe(201);
    const order = (await created.json()) as OrderCreatedDto;

    // Stimulus: M sequential attempts, a new Idempotency-Key (fixture default) and a known
    // correlationId each. Everything is recorded before asserting, so the journal analysis always
    // gets the full series even when an attempt deviates.
    const attempts: Attempt[] = [];
    for (let k = 1; k <= ATTEMPTS; k++) {
      const correlationId = randomUUID();
      const at = new Date().toISOString();
      const res = await api.post(`/api/v1/orders/${order.orderId}/payment-intents`, {
        buyer,
        correlationId,
      });
      let code: string | null = null;
      try {
        code = ((await res.json()) as Partial<ProblemDto>).code ?? null;
      } catch {
        /* not JSON: recorded as null */
      }
      attempts.push({ k, correlationId, status: res.status(), code, at });
    }

    mkdirSync(path.dirname(ATTEMPTS_FILE), { recursive: true });
    writeFileSync(
      ATTEMPTS_FILE,
      `${JSON.stringify(
        {
          tcId: 'TC-F3-07',
          ns: qa.ns,
          eventId: main.eventId,
          orderId: order.orderId,
          attempts,
        },
        null,
        2,
      )}\n`,
    );
    await testInfo.attach('fr16-attempts.json', {
      path: ATTEMPTS_FILE,
      contentType: 'application/json',
    });

    for (const a of attempts) {
      // Oracle: FR-16 — with the PSP failing, every attempt (before and after the circuit opens)
      // answers 503 (orders.yaml createPaymentIntent 503: PSP timed out or circuit breaker open).
      expect(a.status, `attempt ${a.k} (${a.correlationId}) HTTP status`).toBe(503);
      // Oracle: FR-16 — the problem code is PAYMENT_UNAVAILABLE (orders.yaml createPaymentIntent 503).
      expect(a.code, `attempt ${a.k} (${a.correlationId}) problem code`).toBe('PAYMENT_UNAVAILABLE');
    }

    const after = await api.get(`/api/v1/orders/${order.orderId}`, { buyer });
    // Oracle: FR-16 — the order is still readable by its buyer (orders.yaml getOrder 200).
    expect(after.status(), 'order detail').toBe(200);
    // Oracle: FR-16 — failed payment attempts do not change the order: it stays PENDING_PAYMENT
    // (FR-15 text; state-machines.md, no Order transition on a PSP failure).
    expect(((await after.json()) as { status: OrderStatus }).status).toBe('PENDING_PAYMENT');

    testInfo.annotations.push({
      type: 'fr16-journal',
      description: `semi-automatic: run tools/psp-journal.mjs on the mock journal for ${ATTEMPTS} attempts of order ${order.orderId}`,
    });
  },
);
