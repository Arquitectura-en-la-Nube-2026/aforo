import { expect, type Locator, type Page } from '@playwright/test';
import { es } from '../../../../apps/web/src/lib/i18n/es';
import { PAID_MAX_MS, POLL_INTERVALS } from '../support/limits';
import type { OrderStatus } from '../support/types';
import { errorPanelLocator } from './error-panel';
import { MockCheckoutPage } from './mock-checkout.page';
import { statusBadge, statusFromLabel } from './status-badge';

/** Opening the mock's checkout after the click: payment intent + a cold mock (purchase.cjs: 20 s). */
const CHECKOUT_MAX_MS = 20_000;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/**
 * /orders/<id> (detail, features/orders/order-screen.tsx) and /orders/<id>/pay (pay screen,
 * features/orders/pay-screen.tsx). BuyPage.reserve() lands on the pay screen; open() and the mock's
 * return land on the detail. Both show the status badge and poll the order every 2 s while it is
 * PENDING_PAYMENT.
 */
export class OrderPage {
  static readonly implemented: boolean = true;

  constructor(readonly page: Page) {}

  /**
   * The id of the order open right now, parsed from the URL (/orders/<id> or /orders/<id>/pay):
   * scenarios read it here instead of parsing page.url() themselves. Throws when the page is not
   * an order page.
   */
  id(): string {
    const match = /^\/orders\/([0-9a-f-]{36})(\/pay)?$/i.exec(new URL(this.page.url()).pathname);
    if (!match) throw new Error(`OrderPage.id(): not on an order page (${this.page.url()})`);
    return match[1];
  }

  private onPayScreen(): boolean {
    return new URL(this.page.url()).pathname.endsWith('/pay');
  }

  private badge(): Locator {
    return statusBadge(this.page, this.page);
  }

  /** Opens the detail /orders/<id> and waits until the order is loaded (status badge visible). */
  async open(id: string): Promise<this> {
    await this.page.goto(`/orders/${id}`);
    await expect(this.badge(), `order ${id} loaded`).toBeVisible();
    return this;
  }

  /**
   * The status the page shows right now (the badge; no waiting beyond the page being loaded): for
   * expectStays oracles of absence of change. The page refreshes it every 2 s while PENDING_PAYMENT.
   */
  async status(): Promise<OrderStatus> {
    const badge = this.badge();
    await expect(badge).toBeVisible();
    return statusFromLabel(await badge.innerText());
  }

  /**
   * Waits until the page shows `s` (default bound PAID_MAX_MS). The page stops polling once the
   * order leaves PENDING_PAYMENT, so when it shows another non-pending status (e.g. EXPIRED while a
   * late payment turns it into REFUND_PENDING) the page is reloaded before the next read, as the
   * buyer would.
   */
  async waitForStatus(s: OrderStatus, timeout: number = PAID_MAX_MS): Promise<void> {
    await expect
      .poll(
        async () => {
          const shown = await this.status();
          if (shown !== s && shown !== 'PENDING_PAYMENT') await this.page.reload();
          return shown;
        },
        { timeout, intervals: POLL_INTERVALS, message: `order page shows ${s}` },
      )
      .toBe(s);
  }

  /**
   * Starts a payment attempt and returns without waiting for the mock checkout: from the detail it
   * follows "Pagar ahora" / "Intentar pagar de nuevo" / "¿No se completó el pago?…" to the pay
   * screen, then clicks "Pagar ahora" and waits for the answer to POST /payment-intents (any
   * status). For a failing PSP (TC-F3-20) read the result with errorPanel().
   */
  async requestPayment(): Promise<void> {
    const orderId = this.id();
    if (!this.onPayScreen()) {
      const link = (name: string) => this.page.getByRole('link', { name, exact: true });
      await link(es.orders.payNow)
        .or(link(es.orders.tryPaymentAgain))
        .or(link(es.orders.payAgain))
        .first()
        .click();
      await this.page.waitForURL((url) => url.pathname === `/orders/${orderId}/pay`);
    }
    const intent = this.page.waitForResponse(
      (r) =>
        r.request().method() === 'POST' &&
        new URL(r.url()).pathname === `/api/v1/orders/${orderId}/payment-intents`,
      { timeout: CHECKOUT_MAX_MS },
    );
    await this.page.getByRole('button', { name: es.pay.submit, exact: true }).click();
    await intent;
  }

  /** requestPayment() and then waits for the mock's checkout page (/mock-gateway/checkout/<pid>). */
  async pay(): Promise<MockCheckoutPage> {
    await this.requestPayment();
    await this.page.waitForURL((url) => url.pathname.includes('/mock-gateway/checkout/'), {
      timeout: CHECKOUT_MAX_MS,
    });
    return new MockCheckoutPage(this.page);
  }

  /** The generic error panel (role=alert): its title and the correlationId it shows ('' if none). */
  async errorPanel(): Promise<{ message: string; correlationId: string }> {
    const alert = errorPanelLocator(this.page);
    await expect(alert).toBeVisible();
    const message = (await alert.innerText()).split('\n')[0].trim();
    const reference = alert.getByText(new RegExp(`^${UUID.source}$`, 'i'));
    const correlationId = (await reference.count()) > 0 ? (await reference.innerText()).trim() : '';
    return { message, correlationId };
  }
}
