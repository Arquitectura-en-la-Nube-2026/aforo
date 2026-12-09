import type { Locator, Page } from '@playwright/test';
import { notImplemented } from './not-implemented';
import type { OrderPage } from './order.page';

/** The buy screen (sector, quantity, pass countdown, reserve). STUB. */
export class BuyPage {
  static readonly implemented: boolean = false;

  constructor(readonly page: Page) {}

  async select(sector: string): Promise<void> {
    return notImplemented('BuyPage', `select(${sector})`);
  }

  async setQuantity(n: number): Promise<void> {
    return notImplemented('BuyPage', `setQuantity(${n})`);
  }

  async quantity(): Promise<number> {
    return notImplemented('BuyPage', 'quantity');
  }

  async maxOffered(): Promise<number> {
    return notImplemented('BuyPage', 'maxOffered');
  }

  passCountdown(): Locator {
    return notImplemented('BuyPage', 'passCountdown');
  }

  /** waitForResponse of the next availability refresh. */
  async waitForAvailabilityRefresh(): Promise<void> {
    return notImplemented('BuyPage', 'waitForAvailabilityRefresh');
  }

  async reserve(): Promise<OrderPage> {
    return notImplemented('BuyPage', 'reserve');
  }

  async error(): Promise<string> {
    return notImplemented('BuyPage', 'error');
  }
}
