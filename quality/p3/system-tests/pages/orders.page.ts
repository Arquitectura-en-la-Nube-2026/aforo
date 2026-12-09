import type { Page } from '@playwright/test';
import type { OrderStatus } from '../support/types';
import { notImplemented } from './not-implemented';

/** /orders: "Mis pedidos". STUB. */
export class OrdersPage {
  static readonly implemented: boolean = false;

  constructor(readonly page: Page) {}

  async open(): Promise<this> {
    return notImplemented('OrdersPage', 'open');
  }

  async statusOf(orderId: string): Promise<OrderStatus> {
    return notImplemented('OrdersPage', `statusOf(${orderId})`);
  }
}
