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
    const limit = main.rules.maxTicketsPerPerson; // 4 (qa-ids rules)

    await buyer.loginUi(page);
    const event = await new EventPage(page).open(main.eventId);
    const queue = await event.joinQueue();
    const buy = await queue.waitForAdmission();

    // General (capacity 200) and a boundary sector (B1, capacity 3): the offered max must follow the
    // availability read from the API, not a fixed value.
    for (const [sector, sectorId] of [
      ['General', main.sectors.General],
      ['B1', main.sectors.B1],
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
