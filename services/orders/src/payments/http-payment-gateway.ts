import { BrokenCircuitError, CircuitState } from 'cockatiel';
import { DomainError, HttpTransportError } from '../common';
import { JsonHttp } from '../http/http.module';
import { CallContext, CreatePaymentRequest, GatewayPayment, PaymentGateway } from './payment-gateway';
import { GatewayRejectedError, GatewayUnavailableError, Resilience } from './resilience';

/** T1 settings plus a factory of an HTTP client with a given response timeout (HttpClient has no per-request timeout). */
export interface DeadlineOptions {
  minRemainingMs: number;
  safetyMarginMs: number;
  responseTimeoutMs: number;
  httpFor: (responseTimeoutMs: number) => JsonHttp;
  log?: (entry: Record<string, unknown>) => void;
  now?: () => number;
}

/** The request budget is spent: not a gateway failure, so it neither retries nor trips the breaker. */
class DeadlineExhaustedError extends Error {}

export type AuthHeaders = (audience: string) => Promise<Record<string, string>>;

/** ACL adapter to the mock payment gateway, wrapped in the E-06 resilience policy. */
export class HttpPaymentGateway implements PaymentGateway {
  constructor(
    private readonly baseUrl: string,
    private readonly http: JsonHttp,
    private readonly authHeaders: AuthHeaders,
    private readonly resilience: Resilience,
    private readonly deadline?: DeadlineOptions,
  ) {}

  createPayment(request: CreatePaymentRequest, ctx: CallContext): Promise<GatewayPayment> {
    return this.call('/payments', request, ctx);
  }

  refundPayment(paymentId: string, ctx: CallContext): Promise<GatewayPayment> {
    return this.call(`/payments/${paymentId}/refunds`, undefined, ctx);
  }

  private async call(path: string, body: unknown, ctx: CallContext): Promise<GatewayPayment> {
    if (this.deadline && ctx.deadlineAtMs !== undefined) this.failFastIfNeeded(ctx.deadlineAtMs);
    try {
      return await this.resilience.policy.execute(() => this.attempt(path, body, ctx));
    } catch (err) {
      if (err instanceof GatewayRejectedError) {
        const detail = (err.body as { detail?: string } | undefined)?.detail ?? err.message;
        const code = err.status === 404 ? 'NOT_FOUND' : err.status === 409 ? 'IDEMPOTENCY_CONFLICT' : 'VALIDATION_ERROR';
        throw new DomainError(code, detail);
      }
      if (
        err instanceof BrokenCircuitError ||
        err instanceof GatewayUnavailableError ||
        err instanceof DeadlineExhaustedError
      ) {
        throw new DomainError('PAYMENT_UNAVAILABLE', 'The payment gateway is unavailable, please retry');
      }
      throw err;
    }
  }

  /** T1: reject at once, with the same PAYMENT_UNAVAILABLE as the timeout path, before any gateway call. */
  private failFastIfNeeded(deadlineAtMs: number): void {
    const d = this.deadline!;
    const remainingMs = deadlineAtMs - (d.now?.() ?? Date.now());
    const circuitOpen = this.resilience.breaker.state === CircuitState.Open;
    if (circuitOpen || remainingMs < d.minRemainingMs) {
      d.log?.({ severity: 'WARNING', event: 'deadline_fail_fast', reason: circuitOpen ? 'circuit_open' : 'budget', remainingMs });
      throw new DomainError('PAYMENT_UNAVAILABLE', 'The payment gateway is unavailable, please retry');
    }
  }

  /** T1: response timeout = min(configured, remaining - margin), via a client built for that timeout. */
  private clientFor(ctx: CallContext): JsonHttp {
    const d = this.deadline;
    if (!d || ctx.deadlineAtMs === undefined) return this.http;
    const remainingMs = ctx.deadlineAtMs - (d.now?.() ?? Date.now());
    if (remainingMs < d.minRemainingMs) throw new DeadlineExhaustedError('request budget exhausted');
    // No deadline header is sent: conventions.md defines none (it would need a contract PR first).
    return d.httpFor(Math.max(1, Math.min(d.responseTimeoutMs, remainingMs - d.safetyMarginMs)));
  }

  private async attempt(path: string, body: unknown, ctx: CallContext): Promise<GatewayPayment> {
    let res;
    const http = this.clientFor(ctx);
    try {
      res = await http.request<GatewayPayment>({
        method: 'POST',
        url: `${this.baseUrl}${path}`,
        body,
        headers: {
          ...(await this.authHeaders(this.baseUrl)),
          'idempotency-key': ctx.idempotencyKey,
          'x-correlation-id': ctx.correlationId,
        },
      });
    } catch (err) {
      if (err instanceof HttpTransportError) throw new GatewayUnavailableError(`${err.kind}: ${err.message}`);
      throw err;
    }
    if (res.status >= 500) throw new GatewayUnavailableError(`gateway answered ${res.status}`);
    if (res.status >= 400) throw new GatewayRejectedError(res.status, res.body);
    if (!res.body) throw new GatewayUnavailableError('gateway answered without a body');
    return res.body;
  }
}
