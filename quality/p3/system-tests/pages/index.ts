import type { TestInfo } from '@playwright/test';

export { LoginPage } from './login.page';
export { CatalogPage } from './catalog.page';
export { EventPage } from './event.page';
export { QueuePage } from './queue.page';
export { BuyPage } from './buy.page';
export { OrderPage } from './order.page';
export { MockCheckoutPage } from './mock-checkout.page';
export { OrdersPage } from './orders.page';

interface PageObjectClass {
  readonly name: string;
  readonly implemented: boolean;
}

/**
 * Skips the test as NOT RUN (precondition) while any of the given Page Objects is still a stub.
 * Every PO is implemented today, so this never skips; keep calling it at the top of every UI test
 * with the POs it uses, so a future stub reports NOT RUN instead of failing.
 */
export function requirePages(testInfo: TestInfo, ...classes: PageObjectClass[]): void {
  const missing = classes.filter((c) => !c.implemented).map((c) => c.name);
  if (missing.length > 0) {
    testInfo.skip(
      true,
      `NOT RUN (precondition): Page Object ${missing.join(', ')} not implemented yet (owner: Julián, harness owner)`,
    );
  }
}
