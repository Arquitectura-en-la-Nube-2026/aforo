import path from 'node:path';
import { defineConfig } from '@playwright/test';
import { ENV, TIMEZONE } from './support/env';

// Determinism: one time zone for every process, and one run id shared by all workers.
process.env.TZ = TIMEZONE;
process.env.P3_RUN_ID = ENV.runId;

const REPORTS = path.resolve(__dirname, '../../reports/p3');

export default defineConfig({
  testDir: 'tests',
  outputDir: path.join(REPORTS, 'test-results'),
  // One worker: the gateway rate-limits per IP and the circuit breaker is global.
  workers: 1,
  fullyParallel: false,
  // No automatic retries: re-running failures is phase P3 of the protocol (a pass there = flaky).
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL: ENV.baseUrl,
    locale: 'es-CO',
    timezoneId: TIMEZONE,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    viewport: { width: 1280, height: 900 },
  },
  projects: [
    { name: 'main', grepInvert: /@slow/ },
    { name: 'slow', grep: /@slow/, timeout: 15 * 60_000 },
  ],
  reporter: [
    ['list'],
    ['html', { outputFolder: path.join(REPORTS, 'html'), open: 'never' }],
    ['blob', { outputDir: path.join(REPORTS, 'blob') }],
    ['json', { outputFile: path.join(REPORTS, 'results.json') }],
    ['./reporters/traceability.ts'],
  ],
});
