import { expect, type Locator, type Page } from '@playwright/test';
import { es } from '../../../../apps/web/src/lib/i18n/es';
import type { OrderStatus } from '../support/types';
import { statusBadge, statusFromLabel } from './status-badge';

/** "Ver más" pages to open while looking for an order (10 orders per page). */
const MAX_PAGES = 10;

/** /orders: "Mis pedidos" (features/orders/orders-screen.tsx). */
export class OrdersPage {
  static readonly implemented: boolean = true;

  constructor(readonly page: Page) {}

  /** Opens the list and waits until it loaded (a list of orders or the empty state). */
  async open(): Promise<this> {
    await this.page.goto('/orders');
    await expect(
      this.page.getByRole('heading', { name: es.orders.title, exact: true, level: 1 }),
    ).toBeVisible();
    await expect(
      this.page
        .getByRole('main')
        .getByRole('list')
        .or(this.page.getByText(es.orders.empty, { exact: true }))
        .first(),
      'orders loaded',
    ).toBeVisible();
    return this;
  }

  /** The row (`article`) that links to /orders/<id>, as CatalogPage.card does for events. */
  private row(orderId: string): Locator {
    return this.page
      .locator('article')
      .filter({ has: this.page.locator(`a[href="/orders/${orderId}"]`) });
  }

  /** Status badge of the order's row; opens "Ver más pedidos" pages until the row shows. */
  async statusOf(orderId: string): Promise<OrderStatus> {
    const row = this.row(orderId);
    const more = this.page.getByRole('button', { name: es.orders.loadMore, exact: true });
    for (let i = 0; i < MAX_PAGES && (await row.count()) === 0 && (await more.isVisible()); i++) {
      const rows = await this.page.locator('article').count();
      await more.click();
      await expect.poll(() => this.page.locator('article').count()).toBeGreaterThan(rows);
    }
    const badge = statusBadge(row, this.page);
    await expect(badge, `order ${orderId} in My orders`).toBeVisible();
    return statusFromLabel(await badge.innerText());
  }
}
