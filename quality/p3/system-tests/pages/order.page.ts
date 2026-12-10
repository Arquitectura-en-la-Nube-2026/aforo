import type { Page } from '@playwright/test';
import type { OrderStatus } from '../support/types';
import type { MockCheckoutPage } from './mock-checkout.page';
import { notImplemented } from './not-implemented';

/** /orders/<id> (and /orders/<id>/pay): status, pay button, generic error panel. STUB. */
export class OrderPage {
  static readonly implemented: boolean = false;

  constructor(readonly page: Page) {}

  async open(id: string): Promise<this> {
    return notImplemented('OrderPage', `open(${id})`);
  }

  async waitForStatus(s: OrderStatus, timeout?: number): Promise<void> {
    return notImplemented('OrderPage', `waitForStatus(${s}, ${timeout ?? 'default'})`);
  }

  /** The status the page shows right now (no waiting): for expectStays oracles of absence of change. */
  async status(): Promise<OrderStatus> {
    return notImplemented('OrderPage', 'status');
  }

  async pay(): Promise<MockCheckoutPage> {
    return notImplemented('OrderPage', 'pay');
  }

  async errorPanel(): Promise<{ message: string; correlationId: string }> {
    return notImplemented('OrderPage', 'errorPanel');
  }
}
