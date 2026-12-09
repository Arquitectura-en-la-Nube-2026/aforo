import { expect, type Locator, type Page } from '@playwright/test';
import { es } from '../../../../apps/web/src/lib/i18n/es';

/** / : the catalog (page 1 only, ordered by startsAt). */
export class CatalogPage {
  static readonly implemented: boolean = true;

  constructor(readonly page: Page) {}

  async open(): Promise<this> {
    await this.page.goto('/');
    await expect(this.page.getByRole('heading', { name: es.events.title })).toBeVisible();
    return this;
  }

  /** The card (`article`) that links to /events/<id>. Tests assert it is visible before clicking. */
  card(eventId: string): Locator {
    return this.page
      .locator('article')
      .filter({ has: this.page.locator(`a[href="/events/${eventId}"]`) });
  }
}
