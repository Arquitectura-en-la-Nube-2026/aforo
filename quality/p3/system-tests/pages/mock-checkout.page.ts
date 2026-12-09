import type { Page } from '@playwright/test';
import { notImplemented } from './not-implemented';
import type { OrderPage } from './order.page';

/** /mock-gateway/checkout/<pid>: the mock PSP's page (text in English, not from es.ts). STUB. */
export class MockCheckoutPage {
  static readonly implemented: boolean = false;

  constructor(readonly page: Page) {}

  /** Amount shown ("COP 180,000", en-US format), returned in CENTS. */
  async amount(): Promise<number> {
    return notImplemented('MockCheckoutPage', 'amount');
  }

  async pay(): Promise<OrderPage> {
    return notImplemented('MockCheckoutPage', 'pay');
  }

  async decline(): Promise<OrderPage> {
    return notImplemented('MockCheckoutPage', 'decline');
  }
}
