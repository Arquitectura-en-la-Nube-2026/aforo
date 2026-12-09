import { test } from '@playwright/test';
import { expect, type Api, type Buyer } from '../fixtures';
import { PAID_MAX_MS, POLL_INTERVALS } from '../support/limits';
import type { PaymentIntentDto } from '../support/types';

export interface PayOrderResult {
  paymentId: string;
  checkoutUrl: string;
  /** From the "complete" click to PAID observed (APPROVED only; 0 for DECLINED). Recorded, never asserted. */
  elapsedMs: number;
}

/**
 * Pays (or declines) an order through the API only, as the buyer would through the mock checkout:
 * POST /orders/{id}/payment-intents (new Idempotency-Key) -> checkoutUrl ->
 * GET <checkoutUrl>/complete?outcome=... (the link the mock's page renders, checkout-html.ts;
 * redirects are not followed) -> for APPROVED, polls GET /orders/{id} until PAID (<= PAID_MAX_MS).
 *
 * NEVER use it as a warm-up: a cold mock (~2.8 s) exceeds orders' 2 s timeout and reopens the
 * circuit breaker (E-06). Warm up with p3-check instead.
 */
export async function payOrder(
  api: Api,
  buyer: Buyer,
  orderId: string,
  outcome: 'APPROVED' | 'DECLINED' = 'APPROVED',
): Promise<PayOrderResult> {
  return test.step(`payOrder ${orderId} ${outcome}`, async () => {
    const intentRes = await api.post(`/api/v1/orders/${orderId}/payment-intents`, { buyer });
    expect(intentRes.status(), 'payment intent created').toBe(201);
    const intent = (await intentRes.json()) as PaymentIntentDto;

    const started = Date.now();
    const complete = await api.get(`${intent.checkoutUrl}/complete?outcome=${outcome}`, {
      maxRedirects: 0,
    });
    expect(complete.status(), 'checkout complete accepted (2xx/3xx)').toBeGreaterThanOrEqual(200);
    expect(complete.status(), 'checkout complete accepted (2xx/3xx)').toBeLessThan(400);

    let elapsedMs = 0;
    if (outcome === 'APPROVED') {
      await expect
        .poll(
          async () => {
            const res = await api.get(`/api/v1/orders/${orderId}`, { buyer });
            return res.status() === 200
              ? ((await res.json()) as { status: string }).status
              : `HTTP ${res.status()}`;
          },
          {
            timeout: PAID_MAX_MS,
            intervals: POLL_INTERVALS,
            message: `order ${orderId} reaches PAID`,
          },
        )
        .toBe('PAID');
      elapsedMs = Date.now() - started;
      test
        .info()
        .annotations.push({
          type: 'paid-ms',
          description: `${orderId}: ${elapsedMs} ms from complete to PAID observed`,
        });
    }
    return { paymentId: intent.paymentId, checkoutUrl: intent.checkoutUrl, elapsedMs };
  });
}
