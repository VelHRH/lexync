import { createClient } from '@supabase/supabase-js';
import { expect, test, type Page } from '@playwright/test';

const supabaseUrl = process.env.LEXYNC_SUPABASE_URL ?? 'http://127.0.0.1:54321';
const supabasePublishableKey = process.env.LEXYNC_SUPABASE_PUBLISHABLE_KEY;

const vocabulary = [
  ['casa', 'house'],
  ['perro', 'dog'],
  ['nube', 'cloud'],
  ['libro', 'book'],
] as const;

async function registerLearner() {
  if (!supabasePublishableKey) throw new Error('LEXYNC_SUPABASE_PUBLISHABLE_KEY is required.');
  const account = { email: `lesson-celebration-${Date.now()}-${crypto.randomUUID()}@example.test`, password: `Lexync-${crypto.randomUUID()}-test` };
  const client = createClient(supabaseUrl, supabasePublishableKey, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signUp(account);
  if (error || !data.session) throw error ?? new Error('The local learner session is missing.');
  const { data: language, error: languageError } = await client.rpc('create_learning_language', { p_language_tag: 'es' });
  if (languageError) throw languageError;
  for (const [expression, translation] of vocabulary) {
    const { error: captureError } = await client.rpc('capture_learning_language_entry', {
      p_answer_language_tag: 'en',
      p_create_new_sense: false,
      p_example: null,
      p_expression: expression,
      p_learning_language_id: (language as { id: string }).id,
      p_sense_id: null,
      p_translation: translation,
    });
    if (captureError) throw captureError;
  }
  const { error: equipError } = await client.rpc('equip_accessory', { p_accessory_id: 'knitted_scarf' });
  if (equipError) throw equipError;
  return account;
}

async function completeOneLesson(page: Page) {
  const account = await registerLearner();
  await page.goto('/auth/sign-in');
  await page.getByLabel('Email').fill(account.email);
  await page.getByLabel('Password').fill(account.password);
  await page.getByLabel('Password').press('Enter');
  await expect(page).toHaveURL('/');
  await page.goto('/lessons');
  await page.locator('[data-ui="lesson-tile-vocabulary"]').click();
  await expect(page).toHaveURL(/\/lessons\/[0-9a-f-]{36}$/);
  const question = page.getByRole('region', { name: 'Lesson question' });
  await expect(question).toBeVisible();
  const questionCount = await page.getByRole('main').getByRole('progressbar').first().evaluate((element) => (element as HTMLProgressElement).max);
  const complete = page.getByRole('heading', { name: 'Lesson complete', exact: true });
  for (let answered = 0; answered < questionCount && !(await complete.count()); answered += 1) {
    const choice = question.getByRole('radio').first();
    await expect(choice).toBeEnabled();
    await choice.check();
    await expect(page.getByRole('main').locator('.lesson-feedback')).toContainText(/Correct|Not quite/);
    const advance = page.getByRole('main').getByRole('button', { name: 'Continue' });
    await expect(advance).toBeEnabled();
    await advance.click();
    await expect(complete.or(question.getByRole('radio').first())).toBeVisible();
  }
  await expect(complete).toBeVisible();
}

function celebration(page: Page) {
  return page.locator('[data-ui="lesson-celebration"]');
}

function animationNames(page: Page) {
  return celebration(page).evaluate((element) => element.getAnimations({ subtree: true }).map((animation) => (animation as CSSAnimation).animationName));
}

test.describe('Lesson completion celebration', () => {
  test('the Companion jumps once while confetti keeps bursting, and the Daily Streak moment follows without blocking the actions', async ({ page }) => {
    await completeOneLesson(page);
    await expect(celebration(page)).toBeVisible();
    await expect(celebration(page)).toHaveAttribute('aria-hidden', 'true');
    await expect(celebration(page).locator('.companion-fox')).toHaveCount(1);
    await expect(celebration(page).locator('.companion-fox [data-accessory="knitted_scarf"]')).toHaveCount(1);
    const names = await animationNames(page);
    expect(names).toContain('lesson-fox-jump');
    expect(names).toContain('lesson-confetti-burst');
    await expect(page.getByRole('button', { name: 'Start another lesson' })).toBeEnabled();
    await expect(page.locator('[data-ui="daily-streak-extended"]')).toBeVisible();
    await expect.poll(() => celebration(page).evaluate((element) => element.getAnimations({ subtree: true }).filter((animation) => (animation as CSSAnimation).animationName === 'lesson-fox-jump' && animation.playState === 'running').length)).toBe(0);
    await page.waitForTimeout(3000);
    expect(await celebration(page).evaluate((element) => element.getAnimations({ subtree: true }).filter((animation) => (animation as CSSAnimation).animationName === 'lesson-confetti-burst' && animation.playState === 'running').length)).toBe(18);
  });

  test('reduced motion replaces the jump and confetti with a fade', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await completeOneLesson(page);
    await expect(celebration(page)).toBeVisible();
    await expect(celebration(page).locator('.lesson-celebration-confetti')).toBeHidden();
    const fox = celebration(page).locator('.lesson-celebration-fox');
    await expect.poll(() => fox.evaluate((element) => getComputedStyle(element).animationName)).toBe('lesson-fox-fade');
    await expect(page.locator('[data-ui="daily-streak-extended"]')).toBeVisible();
  });
});
