import { createClient } from '@supabase/supabase-js';
import { expect, test, type Page } from '@playwright/test';
import { predateAccessoryReveals, recordActiveDays } from './support/database';

const supabaseUrl = process.env.LEXYNC_SUPABASE_URL ?? 'http://127.0.0.1:54321';
const supabasePublishableKey = process.env.LEXYNC_SUPABASE_PUBLISHABLE_KEY;

async function registerLearner(wordCount: number) {
  if (!supabasePublishableKey) throw new Error('LEXYNC_SUPABASE_PUBLISHABLE_KEY is required.');
  const account = { email: `accessory-reveal-${Date.now()}-${crypto.randomUUID()}@example.test`, password: `Lexync-${crypto.randomUUID()}-test` };
  const client = createClient(supabaseUrl, supabasePublishableKey, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signUp(account);
  if (error || !data.session || !data.user) throw error ?? new Error('The local learner session is missing.');
  const { data: language, error: languageError } = await client.rpc('create_learning_language', { p_language_tag: 'es' });
  if (languageError) throw languageError;
  for (let index = 1; index <= wordCount; index += 1) {
    const { error: captureError } = await client.rpc('capture_learning_language_entry', {
      p_answer_language_tag: 'en',
      p_create_new_sense: false,
      p_example: null,
      p_expression: `palabra${index}`,
      p_learning_language_id: (language as { id: string }).id,
      p_sense_id: null,
      p_translation: `word ${index}`,
    });
    if (captureError) throw captureError;
  }
  return { ...account, learnerId: data.user.id };
}

async function signIn(page: Page, account: { email: string; password: string }) {
  await page.goto('/auth/sign-in');
  await page.getByLabel('Email').fill(account.email);
  await page.getByLabel('Password').fill(account.password);
  await page.getByLabel('Password').press('Enter');
  await expect(page).toHaveURL('/');
}

async function completeLesson(page: Page) {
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

async function startVocabularyLesson(page: Page) {
  await page.goto('/lessons');
  await page.locator('[data-ui="lesson-tile-vocabulary"]').click();
  await expect(page).toHaveURL(/\/lessons\/[0-9a-f-]{36}$/);
}

function reveal(page: Page) {
  return page.locator('[data-ui="accessory-reveal"]');
}

function catchUp(page: Page) {
  return page.getByRole('dialog', { name: 'Accessories you already earned' });
}

function isoDaysAgo(days: number) {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}

test.describe('Accessory reveal', () => {
  test('a Lesson that earns an Accessory reveals it after the Daily Streak moment, and Put on equips it once', async ({ page }) => {
    const account = await registerLearner(4);
    await signIn(page, account);
    await expect(catchUp(page)).toHaveCount(0);
    await startVocabularyLesson(page);
    await completeLesson(page);

    await expect(page.locator('[data-ui="daily-streak-extended"]')).toBeVisible();
    await expect(reveal(page)).toBeVisible();
    await expect(reveal(page).getByRole('heading', { name: 'New Accessory!' })).toBeVisible();
    await expect(reveal(page)).toContainText('Toothbrush moustache');
    await expect(reveal(page)).toContainText('1 Completed Lessons');
    await expect(reveal(page).locator('.companion-fox [data-accessory="toothbrush_moustache"]')).toHaveCount(1);
    expect(await reveal(page).locator('.accessory-try-on').evaluate((element) => element.getAnimations().map((animation) => (animation as CSSAnimation).animationName))).toContain('accessory-try-on');

    await reveal(page).getByRole('button', { name: 'Put on' }).click();
    await expect(reveal(page).getByText('Your Companion is wearing it.')).toBeVisible();
    await expect(reveal(page).getByRole('button', { name: 'Put on' })).toHaveCount(0);

    await page.getByRole('button', { name: 'Start another lesson' }).click();
    await completeLesson(page);
    await expect(page.locator('[data-ui="lesson-celebration"]')).toBeVisible();
    await page.waitForTimeout(2500);
    await expect(reveal(page)).toHaveCount(0);

    await page.goto('/profile');
    await expect(page.locator('[data-ui="wardrobe-accessory"][data-state="worn"]', { hasText: 'Toothbrush moustache' })).toBeVisible();
  });

  test('reduced motion reveals the Accessory with a fade', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const account = await registerLearner(4);
    await signIn(page, account);
    await startVocabularyLesson(page);
    await completeLesson(page);
    await expect(reveal(page)).toBeVisible();
    await expect.poll(() => reveal(page).evaluate((element) => getComputedStyle(element).animationName)).toBe('accessory-reveal-fade');
    await expect.poll(() => reveal(page).locator('.accessory-try-on').evaluate((element) => getComputedStyle(element).animationName)).toBe('none');
  });

  test('an existing Learner sees every retroactive Accessory together once on a catch-up screen', async ({ page }) => {
    const account = await registerLearner(10);
    recordActiveDays(account.learnerId, [isoDaysAgo(3), isoDaysAgo(2), isoDaysAgo(1)]);
    predateAccessoryReveals(account.learnerId);
    await signIn(page, account);

    const dialog = catchUp(page);
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('[data-ui="catch-up-accessory"]')).toHaveText([/Bow tie.*3 Longest Daily Streak/, /Round glasses.*10 Own words/]);
    await expect(dialog.locator('[data-accessory="bow_tie"]')).toHaveCount(1);
    await expect(dialog.locator('[data-accessory="round_glasses"]')).toHaveCount(1);
    await dialog.getByRole('button', { name: 'Done' }).click();
    await expect(dialog).toBeHidden();

    await page.reload();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await page.waitForTimeout(1500);
    await expect(catchUp(page)).toHaveCount(0);
  });

  test('the catch-up screen links to the wardrobe', async ({ page }) => {
    const account = await registerLearner(10);
    predateAccessoryReveals(account.learnerId);
    await signIn(page, account);
    await catchUp(page).getByRole('link', { name: 'Open wardrobe' }).click();
    await expect(page).toHaveURL('/profile');
    await expect(catchUp(page)).toHaveCount(0);
    await expect(page.locator('[data-ui="wardrobe-accessory"][data-state="owned"]', { hasText: 'Round glasses' })).toBeVisible();
  });
});
