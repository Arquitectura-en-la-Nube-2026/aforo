import { expect, type Locator, type Page } from '@playwright/test';
import { es } from '../../../../apps/web/src/lib/i18n/es';
import { QueuePage } from './queue.page';

/** "Quedan 12 entradas" / "Queda 1 entrada" / "Agotado" (es.detail). */
const AVAILABILITY_TEXT = new RegExp(`^(Quedan? \\d+ entradas?|${es.detail.soldOut})$`);

/**
 * /events/<id>: detail, availability per sector and the "join the queue" entry
 * (components/event-detail-view.tsx, components/purchase-action.tsx).
 */
export class EventPage {
  static readonly implemented: boolean = true;

  constructor(readonly page: Page) {}

  /** The sectors panel (<aside aria-labelledby="sectors">, heading "Sectores"). */
  private sectors(): Locator {
    return this.page.getByRole('complementary', { name: es.detail.sectors });
  }

  /** Opens the detail and waits until the event and its sectors panel are rendered. */
  async open(id: string): Promise<this> {
    await this.page.goto(`/events/${id}`);
    await expect(this.page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(this.sectors()).toBeVisible();
    return this;
  }

  /**
   * Seats left in `sector` as the page shows them now ("Quedan N entradas", "Agotado" = 0). Waits
   * for the availability line; it is missing only while inventory has not projected the event.
   */
  async available(sector: string): Promise<number> {
    const item = this.sectors()
      .getByRole('listitem')
      .filter({ has: this.page.getByText(sector, { exact: true }) });
    const line = item.getByText(AVAILABILITY_TEXT);
    await expect(line, `availability of sector ${sector} on the event page`).toBeVisible();
    const text = (await line.innerText()).trim();
    if (text === es.detail.soldOut) return 0;
    return Number(/\d+/.exec(text)![0]);
  }

  /** The call to action once the page settled (it renders a placeholder until the session is read). */
  private settled(): Locator {
    const link = (name: string) => this.page.getByRole('link', { name, exact: true });
    return link(es.detail.joinQueue)
      .or(link(es.detail.continueBuying))
      .or(link(es.detail.loginToJoin))
      .or(this.page.getByText(es.detail.opensAt))
      .or(this.page.getByText(es.detail.closed, { exact: true }));
  }

  /**
   * Whether the page offers entering the purchase ("Entrar a la fila", or "Continuar con tu compra"
   * when this browser already holds a pass). False for SCHEDULED ("La venta abre el …") and CLOSED.
   */
  async canJoin(): Promise<boolean> {
    await expect(this.settled().first(), 'the purchase action settled').toBeVisible();
    const offer = this.page
      .getByRole('link', { name: es.detail.joinQueue, exact: true })
      .or(this.page.getByRole('link', { name: es.detail.continueBuying, exact: true }));
    return (await offer.count()) > 0;
  }

  /** Clicks "Entrar a la fila" and waits for the waiting room URL. */
  async joinQueue(): Promise<QueuePage> {
    await this.page.getByRole('link', { name: es.detail.joinQueue, exact: true }).click();
    await this.page.waitForURL((url) => /^\/events\/[^/]+\/queue$/.test(url.pathname));
    return new QueuePage(this.page);
  }
}
