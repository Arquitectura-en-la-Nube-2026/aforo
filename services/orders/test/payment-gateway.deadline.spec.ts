import { HttpTransportError } from '../src/common';
import { AppConfig } from '../src/config/config';
import { HttpPaymentGateway } from '../src/payments/http-payment-gateway';
import { buildResilience } from '../src/payments/resilience';

const cfg: AppConfig['resilience'] = { failureThreshold: 2, resetTimeoutMs: 10000, retryMaxAttempts: 3, retryBaseDelayMs: 1, retryMaxDelayMs: 2 };
const request = { orderId: 'o', amountCents: 100, currency: 'COP' as const, returnUrl: 'http://x' };
const payment = { paymentId: 'p', orderId: 'o', status: 'CREATED', amountCents: 100, currency: 'COP', checkoutUrl: 'u', expiresAt: 'e' };
const NOW = 1_000_000;

function setup(handler: () => Promise<{ status: number; body?: unknown }>, withDeadline = true) {
  const plain = { request: jest.fn((..._a: any[]) => handler()) };
  const bounded = { request: jest.fn((..._a: any[]) => handler()) };
  const timeouts: number[] = [];
  const logs: Record<string, unknown>[] = [];
  const resilience = buildResilience(cfg, { log: () => undefined });
  const gateway = new HttpPaymentGateway(
    'http://gw',
    plain as any,
    async () => ({}),
    resilience,
    withDeadline
      ? {
          minRemainingMs: 300,
          safetyMarginMs: 100,
          responseTimeoutMs: 2000,
          httpFor: (t) => (timeouts.push(t), bounded as any),
          log: (e) => logs.push(e),
          now: () => NOW,
        }
      : undefined,
  );
  return { gateway, plain, bounded, timeouts, logs };
}
const ok = async () => ({ status: 201, body: payment });
const timeout = async () => {
  throw new HttpTransportError('response_timeout', 'slow');
};

describe('payment adapter T1 deadline', () => {
  it('off path: uses the configured client and ignores any deadline', async () => {
    const { gateway, plain, bounded } = setup(ok, false);
    await gateway.createPayment(request, { idempotencyKey: 'k', correlationId: 'c', deadlineAtMs: NOW + 1 });
    expect(plain.request).toHaveBeenCalledTimes(1);
    expect(bounded.request).not.toHaveBeenCalled();
  });

  it('no deadline in the context (flag off in the service): unchanged client', async () => {
    const { gateway, plain, timeouts } = setup(ok);
    await gateway.createPayment(request, { idempotencyKey: 'k', correlationId: 'c' });
    expect(plain.request).toHaveBeenCalledTimes(1);
    expect(timeouts).toEqual([]);
  });

  it('bounds the response timeout by the remaining budget minus the margin', async () => {
    const { gateway, timeouts } = setup(ok);
    await gateway.createPayment(request, { idempotencyKey: 'k', correlationId: 'c', deadlineAtMs: NOW + 1000 });
    expect(timeouts).toEqual([900]);
  });

  it('keeps the configured timeout when the budget is larger', async () => {
    const { gateway, timeouts } = setup(ok);
    await gateway.createPayment(request, { idempotencyKey: 'k', correlationId: 'c', deadlineAtMs: NOW + 4000 });
    expect(timeouts).toEqual([2000]);
  });

  it('fails fast with PAYMENT_UNAVAILABLE without calling the gateway when the budget is too small', async () => {
    const { gateway, plain, bounded, logs } = setup(ok);
    await expect(
      gateway.createPayment(request, { idempotencyKey: 'k', correlationId: 'c', deadlineAtMs: NOW + 299 }),
    ).rejects.toMatchObject({ code: 'PAYMENT_UNAVAILABLE' });
    expect(plain.request).not.toHaveBeenCalled();
    expect(bounded.request).not.toHaveBeenCalled();
    expect(logs).toContainEqual(expect.objectContaining({ event: 'deadline_fail_fast', reason: 'budget' }));
  });

  it('fails fast when the circuit is open', async () => {
    const { gateway, bounded, logs } = setup(timeout);
    const ctx = { idempotencyKey: 'k', correlationId: 'c', deadlineAtMs: NOW + 4000 };
    await expect(gateway.createPayment(request, ctx)).rejects.toMatchObject({ code: 'PAYMENT_UNAVAILABLE' });
    const calls = bounded.request.mock.calls.length;
    await expect(gateway.createPayment(request, ctx)).rejects.toMatchObject({ code: 'PAYMENT_UNAVAILABLE' });
    expect(bounded.request.mock.calls.length).toBe(calls);
    expect(logs).toContainEqual(expect.objectContaining({ event: 'deadline_fail_fast', reason: 'circuit_open' }));
  });
});
