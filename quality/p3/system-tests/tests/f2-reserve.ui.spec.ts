import { expect, test } from '../fixtures';
import { BuyPage, EventPage, QueuePage, requirePages } from '../pages';

// F2 Reservation, UI. Owner: Sergio. Runs against the Page Object stubs: NOT RUN (precondition)
// until Juan Esteban implements EventPage, QueuePage and BuyPage (gate G1).

test(
  'TC-F2-20 the buy screen never offers more than the server would accept',
  { tag: ['@F2', '@FR-12', '@ui'] },
  async ({ api, qa, buyer, page }, testInfo) => {
    requirePages(testInfo, EventPage, QueuePage, BuyPage);

    const main = await qa.slot('MAIN');
    // The per-person limit as observed in GET /events (qa-ids only as a fallback).
    const limit = main.event.salesRules?.maxTicketsPerPerson ?? main.rules.maxTicketsPerPerson;

    await buyer.loginUi(page);
    const event = await new EventPage(page).open(main.eventId);
    const queue = await event.joinQueue();
    const buy = await queue.waitForAdmission();

    // General (capacity 200) and a boundary sector. B2 and not B1: TC-F2-05 empties B1 earlier in
    // the same run, while F2-06 and F2-11 never consume B2, so it keeps availability (3) < limit (4).
    for (const [sector, sectorId] of [
      ['General', main.sectors.General],
      ['B2', main.sectors.B2],
    ] as const) {
      // Read availability at the boundary, independently of the UI.
      const available = await api.availabilityOf(main.eventId, sectorId);
      await buy.select(sector);
      const offered = await buy.maxOffered();
      // Oracle: FR-12 — the UI offers at most min(maxTicketsPerPerson, availability read before).
      expect(offered).toBe(Math.min(limit, available));
    }
  },
);
