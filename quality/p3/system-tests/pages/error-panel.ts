import type { Locator, Page } from '@playwright/test';

/**
 * The app's error panel (components/error-panel.tsx, role=alert) inside <main>. Never a page-wide
 * getByRole('alert'): Next.js renders an always-present, empty route announcer with role=alert
 * outside <main> (found in the first live run, brief 47).
 */
export function errorPanelLocator(page: Page): Locator {
  return page.getByRole('main').getByRole('alert');
}
