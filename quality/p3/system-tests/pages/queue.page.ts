import type { Locator, Page } from '@playwright/test';
import type { BuyPage } from './buy.page';
import { notImplemented } from './not-implemented';

/** The waiting room screen. STUB. */
export class QueuePage {
  static readonly implemented: boolean = false;

  constructor(readonly page: Page) {}

  async position(): Promise<number> {
    return notImplemented('QueuePage', 'position');
  }

  /** Waits (bounded by ADMISSION_MAX_MS) until admitted and the buy screen shows. */
  async waitForAdmission(): Promise<BuyPage> {
    return notImplemented('QueuePage', 'waitForAdmission');
  }

  async isShown(): Promise<boolean> {
    return notImplemented('QueuePage', 'isShown');
  }

  /** The notice the queue shows when the pass expired ("Tu turno venció", es.ts). */
  passExpiredNotice(): Locator {
    return notImplemented('QueuePage', 'passExpiredNotice');
  }
}
