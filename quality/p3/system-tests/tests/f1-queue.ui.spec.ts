import { expect, test } from '../fixtures';
import { EventPage, requirePages } from '../pages';

// F1 Waiting room, UI. Owner: Cristian. TC-F1-21 is the exemplar of the UI conventions.

test(
  'TC-F1-21 a SCHEDULED event does not offer joining the queue',
  { tag: ['@F1', '@FR-02', '@ui'] },
  async ({ page, buyer, qa }, testInfo) => {
    requirePages(testInfo, EventPage);
    const sched = await qa.slot('SCHED');
    await buyer.loginUi(page);

    const event = await new EventPage(page).open(sched.eventId);

    // Oracle: FR-02 — apps/web/README.md: the UI does not offer joining while saleState is SCHEDULED.
    expect(await event.canJoin()).toBe(false);
  },
);
