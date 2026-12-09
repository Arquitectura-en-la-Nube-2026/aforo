import { expect, type Page } from '@playwright/test';
import { es } from '../../../../apps/web/src/lib/i18n/es';
import { CatalogPage } from './catalog.page';

/** /login: the simulated login (D-06). Locators validated in docs/evidence/happy-path/purchase.cjs. */
export class LoginPage {
  static readonly implemented: boolean = true;

  constructor(readonly page: Page) {}

  async open(): Promise<this> {
    await this.page.goto('/login');
    await expect(this.page.getByLabel(es.login.email)).toBeVisible();
    return this;
  }

  /** Submits the form and waits until the app leaves /login (observable condition). */
  async login(email: string, name: string): Promise<CatalogPage> {
    await this.page.getByLabel(es.login.email).fill(email);
    await this.page.getByLabel(es.login.name).fill(name);
    await this.page.getByRole('button', { name: es.login.submit }).click();
    await this.page.waitForURL((url) => !url.pathname.startsWith('/login'));
    return new CatalogPage(this.page);
  }
}
