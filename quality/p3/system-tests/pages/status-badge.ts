import type { Locator, Page } from '@playwright/test';
import { es } from '../../../../apps/web/src/lib/i18n/es';
import type { OrderStatus } from '../support/types';

const STATUSES = Object.keys(es.status) as OrderStatus[];
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Exactly one of the status labels of es.ts ("Pago pendiente", "Pagado", ...). */
export const STATUS_LABEL = new RegExp(
  `^(${STATUSES.map((s) => escape(es.status[s])).join('|')})$`,
);

/**
 * The order status badge (OrderStatusBadge renders es.status[status] in a <span>). The span filter
 * keeps out the banner heading of the order detail, whose PENDING_PAYMENT and REFUND_PENDING titles
 * repeat the same words.
 */
export function statusBadge(scope: Page | Locator, page: Page): Locator {
  return scope.getByText(STATUS_LABEL).and(page.locator('span'));
}

/** Maps a badge text back to the OrderStatus it shows. */
export function statusFromLabel(label: string): OrderStatus {
  const status = STATUSES.find((s) => es.status[s] === label.trim());
  if (!status) throw new Error(`Unknown order status label "${label}"`);
  return status;
}
