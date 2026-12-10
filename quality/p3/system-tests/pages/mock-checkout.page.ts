import { expect, type Page } from '@playwright/test';
import { OrderPage } from './order.page';

/** The mock's redirect back to the web after "Pay"/"Decline" (purchase.cjs: 20 s). */
const RETURN_MAX_MS = 20_000;

/**
 * /mock-gateway/checkout/<pid>: the mock PSP's page (functions/mock-payment-gateway/src/
 * checkout-html.ts; text in English, not from es.ts). Its links complete the payment and the mock
 * redirects (302) to the order detail.
 */
export class MockCheckoutPage {
  static readonly implemented: boolean = true;

  constructor(readonly page: Page) {}

  /** Amount shown ("COP 180,000", en-US format), returned in CENTS. */
  async amount(): Promise<number> {
    const text = this.page.getByText(/^COP [\d,]+(\.\d+)?$/);
    await expect(text, 'checkout amount').toBeVisible();
    const value = (await text.innerText()).trim().replace(/^COP /, '').replace(/,/g, '');
    return Math.round(Number(value) * 100);
  }

  /** Clicks "Pay" and waits for the return to the order detail. */
  async pay(): Promise<OrderPage> {
    return this.complete('Pay');
  }

  /** Clicks "Decline" and waits for the return to the order detail. */
  async decline(): Promise<OrderPage> {
    return this.complete('Decline');
  }

  private async complete(name: 'Pay' | 'Decline'): Promise<OrderPage> {
    await this.page.getByRole('link', { name, exact: true }).click();
    await this.page.waitForURL((url) => /^\/orders\/[0-9a-f-]{36}$/i.test(url.pathname), {
      timeout: RETURN_MAX_MS,
    });
    return new OrderPage(this.page);
  }
}
