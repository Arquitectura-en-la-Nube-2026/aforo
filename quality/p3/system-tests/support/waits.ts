import { isDeepStrictEqual } from 'node:util';
import { expect } from '@playwright/test';
import { POLL_INTERVALS } from './limits';

/**
 * Oracle of ABSENCE of change: `probe()` keeps returning `expected` for the whole window
 * (e.g. a duplicate webhook: the order does not stop being PAID during PAID_MAX_MS).
 * Built on expect.poll (no sleeps): the predicate records every different value and returns true
 * as soon as there is a violation or the window is over; then we assert there was no violation.
 */
export async function expectStays<T>(
  probe: () => Promise<T>,
  expected: T,
  windowMs: number,
  message?: string,
): Promise<void> {
  const started = Date.now();
  const violations: T[] = [];
  await expect
    .poll(
      async () => {
        const value = await probe();
        if (!isDeepStrictEqual(value, expected)) {
          violations.push(value);
          return true;
        }
        return Date.now() - started >= windowMs;
      },
      {
        timeout: windowMs + 30_000,
        intervals: POLL_INTERVALS,
        message: message ?? `value stays ${JSON.stringify(expected)}`,
      },
    )
    .toBe(true);
  expect(violations, message ?? `value changed during the ${windowMs} ms window`).toEqual([]);
}
