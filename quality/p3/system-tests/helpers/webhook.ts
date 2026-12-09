import { createHmac } from 'node:crypto';
import type { TestInfo } from '@playwright/test';
import { ENV } from '../support/env';

/** Value of X-Signature for a raw body: `sha256=<hex HMAC-SHA256(rawBody, secret)>` (common.yaml). */
export function signWebhook(rawBody: string, secret: string): string {
  return `sha256=${createHmac('sha256', secret).update(rawBody).digest('hex')}`;
}

/**
 * The test acts as the PSP (the external actor) only with P3_WEBHOOK_SECRET. Without it the test is
 * NOT RUN (precondition): the system is available, an input of the harness is missing.
 */
export function requireWebhookSecret(testInfo: TestInfo): string {
  if (!ENV.webhookSecret) testInfo.skip(true, 'NOT RUN (precondition): P3_WEBHOOK_SECRET not set');
  return ENV.webhookSecret!;
}
