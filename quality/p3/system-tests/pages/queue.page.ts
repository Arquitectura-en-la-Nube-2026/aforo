import { expect, type Page } from '@playwright/test';
import { es } from '../../../../apps/web/src/lib/i18n/es';
import { ADMISSION_MAX_MS } from '../support/limits';
import { BuyPage } from './buy.page';

/** /events/<id>/queue: the waiting room (features/queue/queue-screen.tsx). */
export class QueuePage {
  static readonly implemented: boolean = true;

  constructor(readonly page: Page) {}

  /** Position while waiting (the large number under "Tu posición"); waits for the waiting view. */
  async position(): Promise<number> {
    const waiting = this.page.getByRole('region', { name: es.queue.title });
    const value = waiting.getByText(/^\d+$/);
    await expect(value, 'the waiting room shows a position').toBeVisible();
    return Number((await value.innerText()).trim());
  }

  /**
   * Waits (bounded by ADMISSION_MAX_MS) until "Es tu turno" shows, clicks "Elegir mis entradas" and
   * waits for the buy screen ("Elige tus entradas").
   */
  async waitForAdmission(): Promise<BuyPage> {
    await expect(
      this.page.getByRole('heading', { name: es.queue.admittedTitle, exact: true }),
      'admitted from the waiting room',
    ).toBeVisible({ timeout: ADMISSION_MAX_MS });
    await this.page.getByRole('link', { name: es.queue.goBuy }).click();
    await this.page.waitForURL((url) => /^\/events\/[^/]+\/buy$/.test(url.pathname));
    await expect(this.page.getByRole('heading', { name: es.buy.title, exact: true })).toBeVisible();
    return new BuyPage(this.page);
  }

  /**
   * Whether the waiting room screen is shown right now (no waiting; poll it): the URL is
   * /events/<id>/queue and the screen's "Sala de espera" label is visible.
   */
  async isShown(): Promise<boolean> {
    if (!/^\/events\/[^/]+\/queue$/.test(new URL(this.page.url()).pathname)) return false;
    return this.page.getByText(es.queue.title, { exact: true }).isVisible();
  }
}
