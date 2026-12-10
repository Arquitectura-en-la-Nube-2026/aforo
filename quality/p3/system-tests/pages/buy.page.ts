import { expect, type Locator, type Page } from '@playwright/test';
import { es } from '../../../../apps/web/src/lib/i18n/es';
import { errorPanelLocator } from './error-panel';
import { OrderPage } from './order.page';
import { QueuePage } from './queue.page';

/** Upper bound for one availability refresh: the buy screen refetches every 10 s (buy-screen.tsx). */
const AVAILABILITY_REFRESH_MAX_MS = 2 * 10_000 + 5_000;
/** The quantity never goes above maxTicketsPerPerson; this only bounds the loops. */
const MAX_STEPS = 50;

/**
 * /events/<id>/buy: sector, quantity, pass countdown, reserve (features/buy/buy-screen.tsx).
 * Reached through QueuePage.waitForAdmission() (the pass lives in this tab's sessionStorage).
 */
export class BuyPage {
  static readonly implemented: boolean = true;

  constructor(readonly page: Page) {}

  private eventId(): string {
    const match = /^\/events\/([^/]+)\/buy$/.exec(new URL(this.page.url()).pathname);
    if (!match) throw new Error(`BuyPage used outside the buy screen (${this.page.url()})`);
    return match[1];
  }

  private sectorRadio(sector: string): Locator {
    return this.page
      .getByRole('radio')
      .filter({ has: this.page.getByText(sector, { exact: true }) });
  }

  private quantityGroup(): Locator {
    return this.page.getByRole('group', { name: es.buy.quantity });
  }

  private stepper(name: string): Locator {
    return this.quantityGroup().getByRole('button', { name, exact: true });
  }

  /** Picks a sector by its name (e.g. "General") and waits until it is checked. */
  async select(sector: string): Promise<void> {
    const radio = this.sectorRadio(sector);
    await radio.click();
    await expect(radio, `sector ${sector} selected`).toBeChecked();
  }

  /**
   * Sets the quantity with the -/+ buttons, one step at a time, waiting for the displayed value
   * after each click. Fails when the screen does not offer `n` (button disabled before reaching it).
   */
  async setQuantity(n: number): Promise<void> {
    for (let step = 0; step < MAX_STEPS; step++) {
      const current = await this.quantity();
      if (current === n) return;
      const button = this.stepper(current < n ? es.buy.increase : es.buy.decrease);
      if (await button.isDisabled()) {
        throw new Error(`BuyPage.setQuantity(${n}): the screen stops at ${current}`);
      }
      await button.click();
      await expect(this.quantityValue()).toHaveText(
        String(current < n ? current + 1 : current - 1),
      );
    }
    throw new Error(`BuyPage.setQuantity(${n}): not reached in ${MAX_STEPS} steps`);
  }

  /** The <output> with the quantity (implicit role status) inside the "Cantidad" group. */
  private quantityValue(): Locator {
    return this.quantityGroup().getByRole('status');
  }

  async quantity(): Promise<number> {
    const value = this.quantityValue();
    await expect(value).toHaveText(/^\d+$/);
    return Number((await value.innerText()).trim());
  }

  /**
   * The highest quantity the screen offers for the selected sector: steps up until "+" is disabled,
   * reads the value and restores the previous quantity. Needs a selected sector.
   */
  async maxOffered(): Promise<number> {
    const start = await this.quantity();
    const increase = this.stepper(es.buy.increase);
    let current = start;
    for (let step = 0; step < MAX_STEPS && (await increase.isEnabled()); step++) {
      await increase.click();
      current += 1;
      await expect(this.quantityValue()).toHaveText(String(current));
    }
    await this.setQuantity(start);
    return current;
  }

  /** The pass countdown ("Tu turno vence en mm:ss"): the screen's only role=timer. */
  passCountdown(): Locator {
    return this.page.getByRole('timer');
  }

  /**
   * Waits for the next successful GET /events/<id>/availability of the screen's 10 s refresh and
   * for the next frame, so the refreshed numbers are on screen when it returns.
   */
  async waitForAvailabilityRefresh(): Promise<void> {
    const path = `/api/v1/events/${this.eventId()}/availability`;
    const response = await this.page.waitForResponse(
      (r) => r.request().method() === 'GET' && new URL(r.url()).pathname === path && r.ok(),
      { timeout: AVAILABILITY_REFRESH_MAX_MS },
    );
    await response.finished();
    await this.page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)));
  }

  /**
   * Clicks "Reservar entradas" and waits for the pay screen (/orders/<id>/pay, "Revisa y paga").
   * When the reservation is refused the screen shows the error panel instead: this method then
   * rejects with its title, and the test reads it with error().
   */
  async reserve(): Promise<OrderPage> {
    await this.page.getByRole('button', { name: es.buy.submit, exact: true }).click();
    const payTitle = this.page.getByRole('heading', { name: es.pay.title, exact: true });
    const alert = errorPanelLocator(this.page);
    await expect(payTitle.or(alert).first(), 'reservation answered').toBeVisible();
    if (await alert.isVisible()) {
      throw new Error(`BuyPage.reserve(): refused — ${await this.error()}`);
    }
    await this.page.waitForURL((url) => /^\/orders\/[0-9a-f-]{36}\/pay$/i.test(url.pathname));
    return new OrderPage(this.page);
  }

  /** Title of the error panel shown on the buy screen (e.g. "No quedan suficientes entradas"). */
  async error(): Promise<string> {
    const alert = errorPanelLocator(this.page);
    await expect(alert).toBeVisible();
    return (await alert.innerText()).split('\n')[0].trim();
  }

  /**
   * The notice the buy screen shows when the pass expired ("Tu turno venció. Vuelve a la fila…",
   * es.buy.passExpired). It is not the waiting room: FR-05 is checked with QueuePage.isShown().
   */
  passExpiredNotice(): Locator {
    return this.page.getByRole('heading', { name: es.buy.passExpired, exact: true });
  }

  /** Clicks "Ir a la fila" (shown with the pass-expired notice) and waits for the waiting room URL. */
  async goToQueue(): Promise<QueuePage> {
    await this.page.getByRole('link', { name: es.buy.goQueue, exact: true }).click();
    await this.page.waitForURL((url) => /^\/events\/[^/]+\/queue$/.test(url.pathname));
    return new QueuePage(this.page);
  }
}
