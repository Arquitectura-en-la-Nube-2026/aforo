import type { APIResponse } from '@playwright/test';
import { expect, test, type Api, type Buyer } from '../fixtures';
import { ADMISSION_MAX_MS, POLL_INTERVALS } from '../support/limits';

// F1 Waiting room, API. Owner: Cristian.
// Techniques: EP over saleState (OPEN valid; SCHEDULED, CLOSED invalid) and ST over the queue entry
// (none -> WAITING -> ADMITTED, with a re-join in each state).

// Environment constants of dev (infra/envs/dev/services.tf:123-125), not contract values: the
// contract gives the formula and "a pass", the environment gives the numbers.
const ADMISSION_BATCH_SIZE = 500;
const ADMISSION_INTERVAL_SECONDS = 5;
const PASS_TTL_MS = 600_000;

/** QueueStatus (contracts/openapi/queue.yaml): only the fields these tests read. */
interface QueueStatus {
  state: 'WAITING' | 'ADMITTED';
  position: number;
  estimatedWaitSeconds: number;
  passToken: string | null;
  passExpiresAt: string | null;
}

const join = (api: Api, buyer: Buyer, eventId: string): Promise<APIResponse> =>
  api.post(`/api/v1/queue/${eventId}/join`, { buyer });

/** Server clock of a response (Date header, 1 s resolution) in ms: this machine's clock is never used. */
function serverMs(res: APIResponse): number {
  const date = res.headers()['date'];
  // Precondition (not an oracle): without the header there is no server clock to compare with.
  expect(date, 'precondition: the response carries a Date header').toBeTruthy();
  return Date.parse(date);
}

/**
 * Polls GET status until the entry is ADMITTED (<= ADMISSION_MAX_MS). Returns that response, its
 * body and the last response that still showed WAITING (none if the first poll was already ADMITTED).
 */
async function waitForAdmission(
  api: Api,
  buyer: Buyer,
  eventId: string,
): Promise<{ res: APIResponse; entry: QueueStatus; lastWaiting?: APIResponse }> {
  let last: { res: APIResponse; entry: QueueStatus } | undefined;
  let lastWaiting: APIResponse | undefined;
  await expect
    .poll(
      async () => {
        const res = await api.get(`/api/v1/queue/${eventId}/status`, { buyer });
        if (res.status() !== 200) return `HTTP ${res.status()}`;
        last = { res, entry: (await res.json()) as QueueStatus };
        if (last.entry.state === 'WAITING') lastWaiting = res;
        return last.entry.state;
      },
      {
        timeout: ADMISSION_MAX_MS,
        intervals: POLL_INTERVALS,
        message: 'the queue entry reaches ADMITTED',
      },
    )
    .toBe('ADMITTED');
  return { ...last!, lastWaiting };
}

test(
  'TC-F1-01 joining an OPEN event returns a position and its estimated wait',
  { tag: ['@F1', '@FR-01', '@api'] },
  async ({ api, buyer, qa }) => {
    const main = await qa.slot('MAIN');

    const res = await join(api, buyer, main.eventId);

    // Oracle: FR-01 — queue.yaml joinQueue answers 201 when the sale is OPEN.
    expect(res.status()).toBe(201);
    const entry = (await res.json()) as QueueStatus;
    // Oracle: FR-01 — acceptance step 3 (the buyer sees their position): a waiting entry is at 1 or
    // later; queue.yaml keeps position 0 for an admitted one.
    expect(entry.position).toBeGreaterThanOrEqual(1);
    // Oracle: FR-01 — services/queue/README.md: estimatedWaitSeconds = ceil(position / batch) x
    // interval, with the batch (500) and the interval (5 s) of dev.
    expect(entry.estimatedWaitSeconds).toBe(
      Math.ceil(entry.position / ADMISSION_BATCH_SIZE) * ADMISSION_INTERVAL_SECONDS,
    );
  },
);

test(
  'TC-F1-02 joining a SCHEDULED event is rejected with SALE_NOT_OPEN',
  { tag: ['@F1', '@FR-02', '@api'] },
  async ({ api, buyer, qa }) => {
    const sched = await qa.slot('SCHED');

    const res = await join(api, buyer, sched.eventId);

    // Oracle: FR-02 — queue.yaml joinQueue: 409 SALE_NOT_OPEN; the sale of SCHED has not opened yet.
    await api.expectProblem(res, 409, 'SALE_NOT_OPEN');
  },
);

test(
  'TC-F1-03 joining a CLOSED event is rejected with SALE_NOT_OPEN',
  { tag: ['@F1', '@FR-02', '@api'] },
  async ({ api, buyer, qa }) => {
    const closed = await qa.slot('CLOSED');

    const res = await join(api, buyer, closed.eventId);

    // Oracle: FR-02 — queue.yaml joinQueue: 409 SALE_NOT_OPEN; the sale of CLOSED already ended and
    // this buyer holds no place in its queue.
    await api.expectProblem(res, 409, 'SALE_NOT_OPEN');
  },
);

test(
  'TC-F1-04 re-join returns the same entry while waiting and after admission',
  { tag: ['@F1', '@FR-03', '@api'] },
  async ({ api, buyer, qa }, testInfo) => {
    const main = await qa.slot('MAIN');
    const firstRes = await join(api, buyer, main.eventId);
    // Precondition (not an oracle): the buyer is in the queue.
    expect(firstRes.status(), 'precondition: first join accepted').toBe(201);
    const first = (await firstRes.json()) as QueueStatus;

    const againRes = await join(api, buyer, main.eventId);

    // Oracle: FR-03 — queue.yaml:24: a repeated join answers 201 ("In the queue (or already admitted)").
    expect(againRes.status()).toBe(201);
    const again = (await againRes.json()) as QueueStatus;
    if (again.state === 'WAITING') {
      // Oracle: FR-03 — queue.yaml:20: re-joining returns the existing position.
      expect(again.position).toBe(first.position);
    } else {
      // Oracle: FR-03 — queue.yaml QueueStatus.state: an entry that is not WAITING is ADMITTED.
      expect(again.state).toBe('ADMITTED');
      // The admission tick (every 5 s) ran between the two calls, so this run could not observe the
      // WAITING branch. That is not a failure: the ADMITTED branch below is still checked.
      testInfo.annotations.push({
        type: 'note',
        description: 'admission tick won the race: WAITING branch of the re-join not observed',
      });
    }

    const { entry: admitted } = await waitForAdmission(api, buyer, main.eventId);
    // Precondition (not an oracle): there is a pass to compare against.
    expect(admitted.passToken, 'precondition: the admitted entry carries a pass').not.toBeNull();

    const afterRes = await join(api, buyer, main.eventId);

    // Oracle: FR-03 — queue.yaml:24: joining while already admitted answers 201.
    expect(afterRes.status()).toBe(201);
    const after = (await afterRes.json()) as QueueStatus;
    // Oracle: FR-03 — services/queue/README.md:63,79: an admitted buyer gets the same pass back, and
    // its expiry is stored, not recomputed, so passExpiresAt does not move between calls.
    expect({ passToken: after.passToken, passExpiresAt: after.passExpiresAt }).toEqual({
      passToken: admitted.passToken,
      passExpiresAt: admitted.passExpiresAt,
    });
  },
);

test(
  'TC-F1-05 admission issues a pass that expires 600 s later',
  { tag: ['@F1', '@FR-04', '@api'] },
  async ({ api, buyer, qa }) => {
    const main = await qa.slot('MAIN');
    const joined = await join(api, buyer, main.eventId);
    // Precondition (not an oracle): the buyer is in the queue.
    expect(joined.status(), 'precondition: join accepted').toBe(201);

    const admitted = await waitForAdmission(api, buyer, main.eventId);

    // Oracle: FR-04 — queue.yaml QueueStatus: an ADMITTED entry carries its pass.
    expect(admitted.entry.passToken).toBeTruthy();
    expect(admitted.entry.passExpiresAt).toBeTruthy();
    // Oracle: FR-04 — the pass lasts 600 s (PASS_TTL_SECONDS of dev) counted from the admission, so
    // passExpiresAt - 600 s is the admission instant, and that instant lies between the last
    // response that showed WAITING (the join itself, if no poll did) and the first that showed
    // ADMITTED. Both bounds are the server's clock (Date header of each response). Tolerance: 2 s on
    // each side: 1 s for the resolution of that header and 1 s for the time between the queue's
    // read and the response.
    const issuedAt = Date.parse(admitted.entry.passExpiresAt!) - PASS_TTL_MS;
    expect(issuedAt).toBeGreaterThanOrEqual(serverMs(admitted.lastWaiting ?? joined) - 2_000);
    expect(issuedAt).toBeLessThanOrEqual(serverMs(admitted.res) + 2_000);
  },
);
