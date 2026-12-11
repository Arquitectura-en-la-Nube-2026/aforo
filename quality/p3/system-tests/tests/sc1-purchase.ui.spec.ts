import { es } from '../../../../apps/web/src/lib/i18n/es';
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
import type { Page } from '@playwright/test';

// SC-1 Purchase workflow, UI. Owner: Juan Esteban.
// Workflow + cross-system scenario (L2 §6): login -> queue -> admission -> reserve -> pay at the
// external PSP (mock checkout) -> PAID, then the per-person limit across purchases (FR-09).
// The result of each step is the precondition of the next one (the PAID order is what makes the
// second purchase exceed the limit).

/** Catalog page 1 only lists the slot in the shared namespaces; in dev-* it is skipped (guide §2). */
const SHARED_NS = /^(rehearsal|official.*)$/;

/**
 * Enters the purchase from the event page in a NEW tab of the same buyer. The queue pass lives in
 * the tab's sessionStorage, so a new tab offers "Entrar a la fila" again (a new queue entry, FR-03).
 */
async function enterPurchase(page: Page, eventId: string): Promise<BuyPage> {
  const event = await new EventPage(page).open(eventId);
  const queue: QueuePage = await event.joinQueue();
  return queue.waitForAdmission();
}

test(
  'TC-SC1-01 a buyer joins the queue, buys and pays 3, is refused 2 more and buys the 4th',
  {
    tag: ['@SC', '@ui', '@psp', '@FR-01', '@FR-04', '@FR-06', '@FR-09', '@FR-14', '@FR-18'],
  },
  async ({ page, buyer, qa, api }, testInfo) => {
    // Three admissions (<= ADMISSION_MAX_MS each) and two payments can exceed the default 120 s.
    test.slow();
    requirePages(testInfo, EventPage, QueuePage, BuyPage, OrderPage, MockCheckoutPage, OrdersPage);
    const main = await qa.slot('MAIN', { payable: true });
    const sectorId = main.sectors.General;
    const price = main.event.sectors.find((s) => s.id === sectorId)!.priceCents;
    const max = main.rules.maxTicketsPerPerson; // 4 (qa-ids.mjs, MAIN rules)

    // Step 1: login -> catalog -> event -> queue.
    const catalog = await buyer.loginUi(page);
    if (SHARED_NS.test(qa.ns)) {
      // Navigation check only: the catalog chains login with the queue (not a selected feature).
      await expect(catalog.card(main.eventId)).toBeVisible();
    } else {
      testInfo.annotations.push({
        type: 'catalog-page-1',
        description: `skipped in dev namespace ${qa.ns}`,
      });
    }
    const event = await new EventPage(page).open(main.eventId);
    const queue = await event.joinQueue();
    // Oracle: FR-01 — joining an OPEN event puts the buyer in the waiting room (acceptance 3).
    await expect.poll(() => queue.isShown(), { message: 'the waiting room is shown' }).toBe(true);

    // Step 2: admission -> buy screen with the pass countdown.
    const buy = await queue.waitForAdmission();
    // Oracle: FR-04 — once admitted the UI moves to the purchase with a countdown (acceptance 4).
    await expect(buy.passCountdown()).toBeVisible();

    // Step 3: reserve 3 -> pay at the PSP -> PAID in the detail and in "Mis pedidos".
    await buy.select('General');
    await buy.setQuantity(3);
    const before3 = await api.availabilityOf(main.eventId, sectorId);
    const order = await buy.reserve();
    const orderId = new URL(page.url()).pathname.split('/')[2];
    // Oracle: FR-06 — a valid reservation creates a PENDING_PAYMENT order (orders.yaml; acceptance 5).
    expect(await order.status()).toBe('PENDING_PAYMENT');
    // Oracle: FR-06 — availability drops by q = 3, relative to the value read before reserving.
    expect(await api.availabilityOf(main.eventId, sectorId)).toBe(before3 - 3);
    const checkout = await order.pay();
    // Oracle: FR-14 — the checkout amount equals totalCents = 3 x priceCents (price from GET /events).
    expect(await checkout.amount()).toBe(3 * price);
    const paid = await checkout.pay();
    // Oracle: FR-18 — after Pay the order detail shows PAID (acceptance 7-9).
    await paid.waitForStatus('PAID');
    // Oracle: FR-18 — "Mis pedidos" shows the same order as PAID (acceptance 9).
    expect(await (await new OrdersPage(page).open()).statusOf(orderId)).toBe('PAID');

    // Step 4: a new queue entry -> 2 more -> refused by the limit (3 confirmed + 2 > 4).
    const tab2 = await page.context().newPage();
    const buy2 = await enterPurchase(tab2, main.eventId);
    await buy2.select('General');
    await buy2.setQuantity(max - 3 + 1);
    const beforeLimit = await api.availabilityOf(main.eventId, sectorId);
    await expect(buy2.reserve()).rejects.toThrow();
    // Oracle: FR-09 — confirmed + q > max is refused as LIMIT_EXCEEDED (inventory.yaml); text from es.ts.
    expect(await buy2.error()).toBe(es.errors.LIMIT_EXCEEDED.title);
    // Oracle: FR-09 — a refused reservation changes nothing: availability equals the value read before.
    expect(await api.availabilityOf(main.eventId, sectorId)).toBe(beforeLimit);

    // Step 5: boundary 3 + 1 = 4 is allowed and ends PAID.
    const tab3 = await page.context().newPage();
    const buy3 = await enterPurchase(tab3, main.eventId);
    await buy3.select('General');
    await buy3.setQuantity(max - 3);
    const order4 = await buy3.reserve();
    const checkout4 = await order4.pay();
    // Oracle: FR-14 — the checkout amount equals 1 x priceCents.
    expect(await checkout4.amount()).toBe((max - 3) * price);
    const paid4 = await checkout4.pay();
    // Oracle: FR-09/FR-18 — at the boundary (3 + 1 = max 4) the purchase is accepted and ends PAID.
    await paid4.waitForStatus('PAID');
  },
);
