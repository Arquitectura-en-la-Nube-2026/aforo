import type { Page } from '@playwright/test';
import { notImplemented } from './not-implemented';
import type { QueuePage } from './queue.page';

/** /events/<id>: detail, availability per sector and the "join the queue" entry. STUB. */
export class EventPage {
  static readonly implemented: boolean = false;

  constructor(readonly page: Page) {}

  async open(id: string): Promise<this> {
    return notImplemented('EventPage', `open(${id})`);
  }

  async available(sector: string): Promise<number> {
    return notImplemented('EventPage', `available(${sector})`);
  }

  async canJoin(): Promise<boolean> {
    return notImplemented('EventPage', 'canJoin');
  }

  async joinQueue(): Promise<QueuePage> {
    return notImplemented('EventPage', 'joinQueue');
  }
}
