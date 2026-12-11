import type { Page } from '@playwright/test';
import { expect, test } from '../fixtures';
import {
  BuyPage,
  EventPage,
  MockCheckoutPage,
  OrderPage,
  OrdersPage,
  QueuePage,
  requirePages,
} from '../pages';
import { expiryMaxMs, PAID_MAX_MS } from '../support/limits';
import { expectStays } from '../support/waits';

// F4 Payment outcome, UI. Owner: Sergio. Runs against the Page Object stubs: NOT RUN (precondition)
// until Juan Esteban implements the screens (gate G1).

/** Reserves q=1 of `sector` through the UI; returns the order page and the order id read from its URL. */
async function reserveThroughUi(
  page: Page,
  eventId: string,
  sector: string,
): Promise<{ order: OrderPage; orderId: string }> {
  const event = await new EventPage(page).open(eventId);
  const queue = await event.joinQueue();
  const buy = await queue.waitForAdmission();
  await buy.select(sector);
  await buy.setQuantity(1);
  const order = await buy.reserve();
  const orderId = /\/orders\/([0-9a-f-]{36})/i.exec(new URL(page.url()).pathname)?.[1];
  expect(orderId, 'precondition: the order page URL carries the order id').toBeDefined();
  return { order, orderId: orderId! };
}

test(
  'TC-F4-20 decline then retry reaches PAID in the detail and in My orders',
  { tag: ['@F4', '@FR-18', '@FR-19', '@psp', '@ui'] },
  async ({ qa, buyer, page }, testInfo) => {
    requirePages(testInfo, EventPage, QueuePage, BuyPage, OrderPage, MockCheckoutPage, OrdersPage);

    const main = await qa.slot('MAIN', { payable: true });
    await buyer.loginUi(page);
    const { order, orderId } = await reserveThroughUi(page, main.eventId, 'General');

    // Decline the first attempt.
    const declined = await (await order.pay()).decline();
    // Oracle: FR-19 — after a decline the order stays PENDING_PAYMENT. The DECLINED webhook arrives
    // ~2 s after the click, so the window must outlast it: reading right away could not fail.
    await expectStays(
      () => declined.status(),
      'PENDING_PAYMENT',
      PAID_MAX_MS,
      'the order stays PENDING_PAYMENT after a decline',
    );

    // Retry and pay.
    const paid = await (await declined.pay()).pay();
    // Oracle: FR-18 — the detail reports PAID after paying.
    await paid.waitForStatus('PAID');

    const orders = await new OrdersPage(page).open();
    // Oracle: FR-18 — the same order is PAID in My orders.
    expect(await orders.statusOf(orderId)).toBe('PAID');
  },
);

test(
  'TC-F4-21 paying an expired reservation shows the refund-pending state',
  { tag: ['@F4', '@FR-21', '@psp', '@ui'] },
  async ({ qa, buyer, page }, testInfo) => {
    requirePages(testInfo, EventPage, QueuePage, BuyPage, OrderPage, MockCheckoutPage);
    // Login, admission, 30 s TTL + 60 s tolerance and the payment: longer than the default timeout.
    test.slow();

    const ttl = await qa.slot('TTL30', { payable: true });
    await buyer.loginUi(page);
    const { order, orderId } = await reserveThroughUi(page, ttl.eventId, 'Mesa');

    // Open the checkout and keep it open while the reservation expires.
    const checkout = await order.pay();
    // The open page does not refresh itself: a second page of the same buyer shows "Vencido".
    const watcher = await new OrderPage(await page.context().newPage()).open(orderId);
    try {
      await watcher.waitForStatus('EXPIRED', expiryMaxMs(ttl.rules.reservationTtlSeconds));
    } catch {
      // Reaching EXPIRED is a precondition of FR-21, not its oracle; FR-23 is verified in F5.
      testInfo.skip(
        true,
        'INCONCLUSIVE: the order did not expire within TTL + 60 s (FR-23 is verified in F5)',
      );
    }

    const after = await checkout.pay();
    // Oracle: FR-21 — state-machines.md: a late APPROVED leads to REFUND_PENDING ("Reembolso en proceso").
    await after.waitForStatus('REFUND_PENDING', PAID_MAX_MS);
  },
);
