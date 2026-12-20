import { createClient } from '@supabase/supabase-js';
import { expect, test, type Page, type Route } from '@playwright/test';

const supabaseUrl = process.env.LEXYNC_SUPABASE_URL ?? 'http://127.0.0.1:54321';
const supabasePublishableKey = process.env.LEXYNC_SUPABASE_PUBLISHABLE_KEY;

async function registerLearner({ ambiguousExpression, wearing }: { ambiguousExpression?: string; wearing?: string } = {}) {
  if (!supabasePublishableKey) throw new Error('LEXYNC_SUPABASE_PUBLISHABLE_KEY is required.');
  const account = { email: `fox-loader-${Date.now()}-${crypto.randomUUID()}@example.test`, password: `Lexync-${crypto.randomUUID()}-test` };
  const client = createClient(supabaseUrl, supabasePublishableKey, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signUp({ email: account.email, password: account.password });
  if (error || !data.session) throw error ?? new Error('The local learner session is missing.');
  const { data: language, error: languageError } = await client.rpc('create_learning_language', { p_language_tag: 'es' });
  if (languageError) throw languageError;
  if (ambiguousExpression) {
    for (const [translation, createNewSense] of [['bank', false], ['bench', true]] as const) {
      const { error: captureError } = await client.rpc('capture_learning_language_entry', {
        p_answer_language_tag: 'en',
        p_create_new_sense: createNewSense,
        p_example: null,
        p_expression: ambiguousExpression,
        p_learning_language_id: (language as { id: string }).id,
        p_sense_id: null,
        p_translation: translation,
      });
      if (captureError) throw captureError;
    }
  }
  if (wearing) {
    const { error: equipError } = await client.rpc('equip_accessory', { p_accessory_id: wearing });
    if (equipError) throw equipError;
  }
  return account;
}

async function signIn(page: Page, options?: Parameters<typeof registerLearner>[0]) {
  const account = await registerLearner(options);
  await page.goto('/auth/sign-in');
  await page.getByLabel('Email').fill(account.email);
  await page.getByLabel('Password').fill(account.password);
  await page.getByLabel('Password').press('Enter');
  await expect(page).toHaveURL('/');
}

async function captureVocabulary(page: Page, expression: string) {
  await page.getByRole('button', { name: 'Add vocabulary' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add vocabulary' });
  await dialog.getByLabel('Expression').fill(expression);
  await dialog.getByLabel('Answer Language').fill('en');
  await dialog.getByLabel('Translation', { exact: true }).fill('shore');
  await dialog.getByRole('button', { name: 'Save Vocabulary Entry' }).click();
  return dialog;
}

function foxLoader(page: Page) {
  return page.locator('[data-ui="fox-loader"]');
}

function recordFox() {
  const seen = () => { if (document.querySelector('[data-ui="fox-loader"]')) (window as unknown as { foxSeen: boolean }).foxSeen = true; };
  new MutationObserver(seen).observe(document, { childList: true, subtree: true });
}

async function watchForFox(page: Page) {
  await page.addInitScript(recordFox);
}

function foxWasSeen(page: Page) {
  return page.evaluate(() => Boolean((window as unknown as { foxSeen?: boolean }).foxSeen));
}

function loopingAnimations(page: Page) {
  return foxLoader(page).evaluate((fox) => fox.getAnimations({ subtree: true })
    .filter((animation) => animation.effect?.getTiming().iterations === Infinity).length);
}

function delay(milliseconds: number) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function withReadyMaterial(page: Page) {
  await page.route('**/rest/v1/learning_materials*', (route) => route.request().method() === 'HEAD'
    ? route.fulfill({ status: 200, headers: { 'content-range': '*/1', 'access-control-expose-headers': 'content-range' } })
    : route.continue());
}

async function failDynamicLesson(page: Page, afterMilliseconds: number) {
  await page.route('**/api/dynamic-lessons', async (route: Route) => {
    await delay(afterMilliseconds);
    await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'A Lesson could not be created right now. Please try again.', retryable: true }) });
  });
}

async function requestDynamicLesson(page: Page) {
  const region = page.locator('[data-ui="dynamic-lesson-request"]');
  await region.getByLabel('What do you want to practise?').fill('Ordering food');
  await region.getByRole('button', { name: 'Create lesson' }).click();
  return region;
}

test.describe('Fox loader on web', () => {
  test('shows the fox while a slow dynamic Lesson is being built', async ({ page }) => {
    await signIn(page);
    await withReadyMaterial(page);
    await page.reload();
    await failDynamicLesson(page, 2_000);

    const region = await requestDynamicLesson(page);
    await expect(region.getByRole('status').filter({ hasText: 'Building your Lesson from your Learning Materials…' })).toBeVisible();
    await expect(foxLoader(page)).toBeVisible();
    await expect(foxLoader(page)).toHaveAttribute('aria-hidden', 'true');
    await expect(region.locator('[data-ui="dynamic-lesson-failure"]')).toBeVisible({ timeout: 5_000 });
    await expect(foxLoader(page)).toHaveCount(0);
  });

  test('shows no fox when the dynamic Lesson answers within 300 ms', async ({ page }) => {
    await watchForFox(page);
    await signIn(page);
    await withReadyMaterial(page);
    await page.reload();
    await failDynamicLesson(page, 0);

    const region = await requestDynamicLesson(page);
    await expect(region.locator('[data-ui="dynamic-lesson-failure"]')).toBeVisible();
    await delay(500);
    expect(await foxWasSeen(page)).toBe(false);
  });

  test('shows the fox on a slow first app load', async ({ page }) => {
    await signIn(page);
    await page.route('**/rest/v1/learning_languages*', async (route) => {
      await delay(2_000);
      await route.continue();
    });

    await page.goto('/library');
    const shell = page.locator('[data-ui="product-shell"][aria-busy="true"]');
    await expect(shell.locator('[data-ui="fox-loader"]')).toBeVisible();
    await expect(page.getByRole('heading', { level: 1, name: 'Library' })).toBeVisible({ timeout: 10_000 });
    await expect(foxLoader(page)).toHaveCount(0);
  });

  test('dresses the fox in the Learner’s Companion Accessories on a slow app load', async ({ page }) => {
    await signIn(page, { wearing: 'knitted_scarf' });
    await page.route('**/rest/v1/learning_languages*', async (route) => {
      await delay(2_000);
      await route.continue();
    });

    await page.goto('/library');
    const shell = page.locator('[data-ui="product-shell"][aria-busy="true"]');
    await expect(shell.locator('[data-ui="fox-loader"] [data-accessory="knitted_scarf"]')).toHaveCount(1);
    await expect(page.getByRole('heading', { level: 1, name: 'Library' })).toBeVisible({ timeout: 10_000 });
  });

  test('dresses the fox in the Learner’s Companion Accessories while a slow dynamic Lesson is being built', async ({ page }) => {
    await signIn(page, { wearing: 'knitted_scarf' });
    await withReadyMaterial(page);
    await page.reload();
    await failDynamicLesson(page, 2_000);
    const region = await requestDynamicLesson(page);
    await expect(region.locator('[data-ui="fox-loader"] [data-accessory="knitted_scarf"]')).toHaveCount(1);
    await expect(region.locator('[data-ui="dynamic-lesson-failure"]')).toBeVisible({ timeout: 5_000 });
  });

  test('shows no fox on a fast first app load', async ({ page }) => {
    await signIn(page);
    await watchForFox(page);

    await page.goto('/library');
    await expect(page.getByRole('heading', { level: 1, name: 'Library' })).toBeVisible();
    expect(await foxWasSeen(page)).toBe(false);
  });

  test('shows the fox in the capture dialog while a slow save is waiting', async ({ page }) => {
    await signIn(page, { ambiguousExpression: 'banco' });
    await page.goto('/library');
    await page.route('**/rest/v1/rpc/capture_learning_language_entry', async (route) => {
      await delay(2_000);
      await route.continue();
    });

    const dialog = await captureVocabulary(page, 'banco');
    await expect(dialog.getByRole('status').filter({ hasText: 'Saving “banco”…' })).toBeVisible();
    await expect(dialog.locator('[data-ui="fox-loader"]')).toBeVisible();
    await expect(dialog.getByRole('group', { name: /Choose/ })).toBeVisible({ timeout: 10_000 });
    await expect(foxLoader(page)).toHaveCount(0);
  });

  test('shows no fox in the capture dialog when the save answers within 300 ms', async ({ page }) => {
    await signIn(page, { ambiguousExpression: 'banco' });
    await page.goto('/library');
    await page.evaluate(recordFox);

    const dialog = await captureVocabulary(page, 'banco');
    await expect(dialog.getByRole('group', { name: /Choose/ })).toBeVisible();
    expect(await foxWasSeen(page)).toBe(false);
  });

  test('loops the fox only while motion is allowed', async ({ page }) => {
    await signIn(page);
    await withReadyMaterial(page);
    await failDynamicLesson(page, 3_000);

    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.reload();
    await requestDynamicLesson(page);
    await expect(foxLoader(page)).toBeVisible();
    expect(await loopingAnimations(page)).toBeGreaterThan(0);

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.reload();
    await requestDynamicLesson(page);
    await expect(foxLoader(page)).toBeVisible();
    expect(await loopingAnimations(page)).toBe(0);
  });
});
