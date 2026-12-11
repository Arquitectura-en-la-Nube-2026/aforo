import { expect, test } from '../fixtures';
import { BuyPage, EventPage, QueuePage, requirePages } from '../pages';
import { ADMISSION_MAX_MS, POLL_INTERVALS } from '../support/limits';

// F1 Waiting room, UI. Owner: Cristian. TC-F1-21 is the exemplar of the UI conventions.

/** Grace after passExpiresAt for the server and the browser to observe the expiry. */
const EXPIRY_GRACE_MS = 30_000;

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

test(
  'TC-F1-22 an expired pass returns the buyer to the queue and a re-join issues a new pass',
  { tag: ['@F1', '@FR-05', '@ui', '@slow'] },
  async ({ page, api, buyer, qa }, testInfo) => {
    requirePages(testInfo, EventPage, QueuePage, BuyPage);
    const main = await qa.slot('MAIN');
    const statusPath = `/api/v1/queue/${main.eventId}/status`;
    /** The buyer's pass as the queue reports it; null while waiting or when status is not 200. */
    const currentPass = async (): Promise<string | null> => {
      const res = await api.get(statusPath, { buyer });
      if (res.status() !== 200) return null;
      const { passToken } = (await res.json()) as { passToken?: unknown };
      return typeof passToken === 'string' && passToken !== '' ? passToken : null;
    };
    await buyer.loginUi(page);
    const event = await new EventPage(page).open(main.eventId);
    const queue = await event.joinQueue();
    const buy = await queue.waitForAdmission();
    // Precondition (not an oracle; FR-04 is TC-F1-05): the buy screen runs the pass countdown.
    await expect(buy.passCountdown(), 'precondition: the pass countdown runs').toBeVisible();
    const admitted = await api.get(statusPath, { buyer });
    const { passToken, passExpiresAt } = (await admitted.json()) as {
      passToken?: string | null;
      passExpiresAt?: string | null;
    };
    const expiredToken = admitted.status() === 200 && passToken ? passToken : null;
    // Precondition (not an oracle): the pass that is about to expire, and its expiry, are known.
    expect(expiredToken, 'precondition: the admitted buyer holds a pass').not.toBeNull();
    expect(passExpiresAt, 'precondition: the pass has an expiry').toBeTruthy();

    // The stimulus is the real countdown (PASS_TTL_SECONDS = 600 s on dev,
    // infra/envs/dev/services.tf:125): the server keeps the pass until then, and moving
    // only the browser's clock would leave it alive.
    // Oracle: FR-05 — services/queue/README.md:77-78: status answers 404 to a buyer whose pass
    // expired. Polled until passExpiresAt + EXPIRY_GRACE_MS (no sleep: the poll is the wait).
    await expect
      .poll(async () => (await api.get(statusPath, { buyer })).status(), {
        timeout: Math.max(0, Date.parse(passExpiresAt!) - Date.now()) + EXPIRY_GRACE_MS,
        intervals: POLL_INTERVALS,
        message: 'status answers 404 once the pass expired',
      })
      .toBe(404);

    // Known defect: at zero the buy screen stays and shows "Tu turno venció. Vuelve a la fila para
    // seguir comprando." with the link "Ir a la fila"; FR-05 (apps/web/README.md rule 3) says the
    // screen returns to the queue. Failed the same way in two runs on dev-cristian (2026-12-10).
    // Declared here, after the server check, so a server-side failure above is reported as a real
    // FAIL instead of being masked by the known UI defect.
    test.fail(
      true,
      'FR-05: at zero the buy screen shows a notice with a link, without navigating to the queue',
    );
    // Oracle: FR-05 — apps/web/README.md rule 3: at zero the screen returns to the queue (by itself:
    // the test clicks nothing). The pass already expired on the server, so only the grace is left
    // (the slow project's 15 min timeout does not fit a second full TTL).
    await expect
      .poll(() => queue.isShown(), {
        timeout: EXPIRY_GRACE_MS,
        intervals: POLL_INTERVALS,
        message: 'the UI returns to the queue when the pass expires',
      })
      .toBe(true);

    const rejoin = await api.post(`/api/v1/queue/${main.eventId}/join`, { buyer });
    // Precondition (not an oracle; a re-join is TC-F1-04): the buyer is in the queue again.
    expect(rejoin.status(), 'precondition: re-join accepted').toBe(201);

    // Oracle: FR-05 — services/queue/README.md:77: the expired pass is not renewed, the buyer queues
    // again and the next admission (<= ADMISSION_MAX_MS) issues a pass with another passToken.
    let renewedToken: string | null = null;
    await expect
      .poll(async () => (renewedToken = await currentPass()), {
        timeout: ADMISSION_MAX_MS,
        intervals: POLL_INTERVALS,
        message: 're-joining ends in a new pass',
      })
      .not.toBeNull();
    expect(renewedToken).not.toBe(expiredToken);
  },
);
