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

// F4 Payment outcome, UI. Owner: Sergio. Runs against the Page Object stubs: NOT RUN (precondition)
// until Juan Esteban implements the screens (gate G1).

/** Reserves q=1 in MAIN/General through the UI and returns the order page and its id. */
async function reserveThroughUi(
  page: Page,
  eventId: string,
): Promise<{ order: OrderPage; orderId: string }> {
  const event = await new EventPage(page).open(eventId);
  const queue = await event.joinQueue();
  const buy = await queue.waitForAdmission();
  await buy.select('General');
  await buy.setQuantity(1);
  const order = await buy.reserve();
  const orderId = new URL(page.url()).pathname.split('/').filter(Boolean).pop()!;
  return { order, orderId };
}

test(
  'TC-F4-20 decline then retry reaches PAID in the detail and in My orders',
  { tag: ['@F4', '@FR-18', '@FR-19', '@psp', '@ui'] },
  async ({ qa, buyer, page }, testInfo) => {
    requirePages(testInfo, EventPage, QueuePage, BuyPage, OrderPage, MockCheckoutPage, OrdersPage);

    const main = await qa.slot('MAIN');
    await buyer.loginUi(page);
    const { order, orderId } = await reserveThroughUi(page, main.eventId);

    // Decline the first attempt.
    const declined = await (await order.pay()).decline();
    // Oracle: FR-19 — after a decline the order stays PENDING_PAYMENT in the detail.
    await declined.waitForStatus('PENDING_PAYMENT');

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
  { tag: ['@F4', '@FR-21', '@psp', '@ui', '@slow'] },
  async ({ qa, buyer, page }, testInfo) => {
    requirePages(testInfo, EventPage, QueuePage, BuyPage, OrderPage, MockCheckoutPage);

    const ttl = await qa.slot('TTL30');
    await buyer.loginUi(page);

    const event = await new EventPage(page).open(ttl.eventId);
    const queue = await event.joinQueue();
    const buy = await queue.waitForAdmission();
    await buy.select('Mesa');
    await buy.setQuantity(1);
    const order = await buy.reserve();

    // Open the checkout and wait until the reservation expires (TTL30 + tolerance).
    const checkout = await order.pay();
    // Oracle: FR-21 — once expired, paying leads to REFUND_PENDING in the detail.
    await checkout.pay();
    await order.waitForStatus('REFUND_PENDING');
  },
);
