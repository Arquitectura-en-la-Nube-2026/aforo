import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Buyer } from '../fixtures';
import type { OrderCreatedDto, ProblemDto } from '../support/types';

// F3 Start payment, FR-16 (circuit breaker). Owner: Julián (harness owner, taken over from Daniel).
// Semi-automatic oracle: the test records each attempt (correlationId, status, times) in
// quality/reports/p3/f3-07-attempts.json; tools/psp-journal.mjs matches them against the exported
// request log of the mock PSP (the external substitute, like Lab 3's WireMock journal) and decides
// whether the calls to the PSP stop after N = 5. Nothing is read from orders, where the breaker lives.
// Integrates Daniel's TC-F3-07 (PR #72): every attempt is recorded (with its problem `code`) before
// any assertion; his attempts format (a single `at`) is also accepted by psp-journal.mjs.

/**
 * Size of the series. With retries an attempt makes 1..R calls; even counting one call per attempt,
 * N = 5 opens the breaker by attempt 5, so 8 leaves at least 3 attempts after it to show fail-fast.
 */
const SERIES = 8;
const ATTEMPTS_FILE =
  process.env.P3_F3_07_ATTEMPTS ||
  path.resolve(__dirname, '../../../reports/p3/f3-07-attempts.json');

interface Attempt {
  k: number;
  correlationId: string;
  orderId: string;
  status: number;
  code: string | null;
  problemCorrelationId: string | null;
  orderStatus: string;
  startedAt: string;
  finishedAt: string;
  latencyMs: number;
}

test(
  'TC-F3-07 with the PSP in error mode the calls to the PSP stop after N failures and attempts fail fast',
  { tag: ['@F3', '@FR-16', '@api', '@psp', '@F3-fault', '@F3-error'] },
  async ({ api, newBuyer, qa }, testInfo) => {
    const main = await qa.slot('MAIN', { payable: true });

    // Precondition: one PENDING_PAYMENT order per attempt, each from its own buyer (MAIN allows 4
    // tickets per person). Created before the series so the attempts run back to back.
    const orders: { buyer: Buyer; order: OrderCreatedDto }[] = [];
    for (let k = 1; k <= SERIES; k++) {
      const buyer = await newBuyer(`k${k}`);
      const res = await api.post('/api/v1/orders', {
        buyer,
        body: { eventId: main.eventId, sectorId: main.sectors.General, quantity: 1 },
      });
      expect(res.status(), `precondition: order ${k} created`).toBe(201);
      orders.push({ buyer, order: (await res.json()) as OrderCreatedDto });
    }

    const attempts: Attempt[] = [];
    try {
      for (const [i, { buyer, order }] of orders.entries()) {
        const correlationId = randomUUID();
        const started = Date.now();
        const res = await api.post(`/api/v1/orders/${order.orderId}/payment-intents`, {
          buyer,
          correlationId,
        });
        const finished = Date.now();
        let problem: Partial<ProblemDto> = {};
        try {
          problem = (await res.json()) as ProblemDto;
        } catch {
          /* not JSON: recorded as code null */
        }
        const after = await api.get(`/api/v1/orders/${order.orderId}`, { buyer });
        const orderStatus =
          after.status() === 200
            ? ((await after.json()) as { status: string }).status
            : `HTTP ${after.status()}`;
        attempts.push({
          k: i + 1,
          correlationId,
          orderId: order.orderId,
          status: res.status(),
          code: problem.code ?? null,
          problemCorrelationId: problem.correlationId ?? null,
          orderStatus,
          startedAt: new Date(started).toISOString(),
          finishedAt: new Date(finished).toISOString(),
          latencyMs: finished - started,
        });
      }
    } finally {
      // Evidence for tools/psp-journal.mjs, written even when an assertion below fails.
      const evidence = {
        tcId: 'TC-F3-07',
        ns: qa.ns,
        series: SERIES,
        writtenAt: new Date().toISOString(),
        attempts,
      };
      mkdirSync(path.dirname(ATTEMPTS_FILE), { recursive: true });
      writeFileSync(ATTEMPTS_FILE, `${JSON.stringify(evidence, null, 2)}\n`);
      await testInfo.attach('f3-07-attempts.json', {
        body: JSON.stringify(evidence, null, 2),
        contentType: 'application/json',
      });
      testInfo.annotations.push({
        type: 'fr16-series',
        description: attempts
          .map((a) => `k${a.k} ${a.status} ${a.latencyMs}ms ${a.correlationId}`)
          .join('; '),
      });
      testInfo.annotations.push({
        type: 'fr16-oracle',
        description: `semi-automatic: node quality/p3/tools/psp-journal.mjs --journal <psp-journal.json> --attempts ${path.basename(ATTEMPTS_FILE)}`,
      });
    }

    for (const a of attempts) {
      // Oracle: FR-16 — whether the breaker is closed or open, the buyer sees the PSP as unavailable:
      // orders.yaml createPaymentIntent 503 PAYMENT_UNAVAILABLE.
      expect.soft(a.status, `attempt ${a.k} status`).toBe(503);
      expect.soft(a.code, `attempt ${a.k} problem code`).toBe('PAYMENT_UNAVAILABLE');
      // Oracle: FR-15/FR-16 — the problem carries the X-Correlation-Id this attempt sent
      // (conventions.md: the correlation id is propagated), the key of the journal match.
      expect.soft(a.problemCorrelationId, `attempt ${a.k} correlationId`).toBe(a.correlationId);
      // Oracle: FR-16 — a failed or short-circuited attempt leaves the order PENDING_PAYMENT.
      expect.soft(a.orderStatus, `attempt ${a.k} order status`).toBe('PENDING_PAYMENT');
    }
    // The call count (calls stop after N = 5) is the journal's verdict, not this test's.
    expect(attempts).toHaveLength(SERIES);
  },
);
