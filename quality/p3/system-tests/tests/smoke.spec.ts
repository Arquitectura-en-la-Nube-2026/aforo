import { expect, test } from '../fixtures';

test(
  'TC-SMOKE-01 the public API answers and a buyer can log in',
  { tag: ['@smoke', '@api'] },
  async ({ api, buyer }) => {
    const res = await api.get('/api/v1/events?status=PUBLISHED&page=0&size=20');
    // Oracle: smoke — catalog.yaml listEvents answers 200 with a JSON page, not a problem.
    expect(res.status()).toBe(200);
    expect(res.headers()['content-type'] ?? '').not.toContain('application/problem+json');
    // Oracle: smoke — gateway.yaml login returns a bearer token for the buyer (fixture `buyer`).
    expect(buyer.token).toMatch(/^[\w-]+\.[\w-]+\.[\w-]+$/);
  },
);

test(
  'TC-SMOKE-02 the QA namespace is seeded and MAIN/General has seats',
  { tag: ['@smoke', '@api', '@FR-06'] },
  async ({ api, qa }) => {
    // Entry criterion example: without a seeded namespace, qa.slot() makes this INCONCLUSIVE.
    const main = await qa.slot('MAIN');
    const available = await api.availabilityOf(main.eventId, main.sectors.General);
    // Oracle: FR-06 — a reservable sector needs availability >= 1 (inventory.yaml availability).
    expect(available).toBeGreaterThanOrEqual(1);
  },
);
