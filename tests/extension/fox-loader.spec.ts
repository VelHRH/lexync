import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

function delay(milliseconds: number) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function foxLoader(page: Page) {
  return page.locator('[data-ui="fox-loader"]');
}

async function slowLearnerState(page: Page, milliseconds: number) {
  await page.route('**/rest/v1/rpc/account_learning_snapshot', async (route) => {
    await delay(milliseconds);
    await route.continue();
  });
}

function loopingAnimations(page: Page) {
  return foxLoader(page).evaluate((fox) => fox.getAnimations({ subtree: true })
    .filter((animation) => animation.effect?.getTiming().iterations === Infinity).length);
}

test.describe('Fox loader in the extension popup', () => {
  test('shows the fox while the Learner state loads slowly', async ({ extensionPage: page }) => {
    await slowLearnerState(page, 2_000);
    await page.reload();

    const popup = page.locator('main[aria-busy="true"]');
    await expect(popup.getByRole('status')).toHaveText('Opening your private library…');
    await expect(popup.locator('[data-ui="fox-loader"]')).toBeVisible();
    await expect(foxLoader(page)).toHaveAttribute('aria-hidden', 'true');
    await expect(page.locator('[data-ui="extension-popup"]')).toBeVisible({ timeout: 10_000 });
    await expect(foxLoader(page)).toHaveCount(0);
  });

  test('shows no fox when the Learner state loads within 300 ms', async ({ extensionPage: page }) => {
    await page.addInitScript(() => {
      const seen = () => { if (document.querySelector('[data-ui="fox-loader"]')) (window as unknown as { foxSeen: boolean }).foxSeen = true; };
      new MutationObserver(seen).observe(document, { childList: true, subtree: true });
    });
    await page.reload();

    await expect(page.locator('[data-ui="extension-popup"]')).toBeVisible();
    await delay(500);
    expect(await page.evaluate(() => Boolean((window as unknown as { foxSeen?: boolean }).foxSeen))).toBe(false);
  });

  test('keeps the fox still when reduced motion is requested', async ({ extensionPage: page }) => {
    await slowLearnerState(page, 3_000);

    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.reload();
    await expect(foxLoader(page)).toBeVisible();
    expect(await loopingAnimations(page)).toBeGreaterThan(0);

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.reload();
    await expect(foxLoader(page)).toBeVisible();
    expect(await loopingAnimations(page)).toBe(0);
  });
});
