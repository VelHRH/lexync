import { createClient } from '@supabase/supabase-js';
import { expect, test, type Page } from '@playwright/test';

const supabaseUrl = process.env.LEXYNC_SUPABASE_URL ?? 'http://127.0.0.1:54321';
const supabasePublishableKey = process.env.LEXYNC_SUPABASE_PUBLISHABLE_KEY;

async function registerLearner() {
  if (!supabasePublishableKey) throw new Error('LEXYNC_SUPABASE_PUBLISHABLE_KEY is required.');
  const account = { email: `drifting-ground-${Date.now()}-${crypto.randomUUID()}@example.test`, password: `Lexync-${crypto.randomUUID()}-test` };
  const client = createClient(supabaseUrl, supabasePublishableKey, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signUp({ email: account.email, password: account.password });
  if (error || !data.session) throw error ?? new Error('The local learner session is missing.');
  const { data: language, error: languageError } = await client.rpc('create_learning_language', { p_language_tag: 'es' });
  if (languageError) throw languageError;
  for (const [expression, translation] of [['casa', 'house'], ['perro', 'dog'], ['nube', 'cloud'], ['libro', 'book']]) {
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
  return account;
}

async function signIn(page: Page, account: Awaited<ReturnType<typeof registerLearner>>) {
  await page.goto('/auth/sign-in');
  await page.getByLabel('Email').fill(account.email);
  await page.getByLabel('Password').fill(account.password);
  await page.getByLabel('Password').press('Enter');
  await expect(page).toHaveURL('/');
}

function driftingGround(page: Page) {
  return page.locator('[data-ui="drifting-ground"]');
}

function driftCycles(page: Page) {
  return driftingGround(page).evaluate((ground) => ground.getAnimations({ subtree: true })
    .filter((animation) => animation.playState === 'running')
    .map((animation) => Number(animation.effect?.getTiming().duration) / 1000));
}

test.describe('Drifting glass ground on web', () => {
  test('drifts behind the landing, sign-in and sign-up screens only', async ({ page }) => {
    for (const path of ['/', '/auth/sign-in', '/auth/sign-up']) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(driftingGround(page), path).toHaveCount(1);
    }

    for (const path of ['/auth/forgot-password', '/privacy']) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(driftingGround(page), path).toHaveCount(0);
    }
  });

  test('drifts behind the profile and a completed Lesson while task screens stay still', async ({ page }) => {
    await signIn(page, await registerLearner());

    await page.goto('/profile');
    await expect(page.getByRole('heading', { level: 1, name: 'Profile' })).toBeVisible();
    await expect(driftingGround(page)).toHaveCount(1);

    for (const path of ['/library', '/settings', '/lessons']) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(driftingGround(page), path).toHaveCount(0);
    }

    await page.locator('[data-ui="lesson-tile-vocabulary"]').click();
    await expect(page).toHaveURL(/\/lessons\/[0-9a-f-]{36}$/);
    const question = page.getByRole('region', { name: 'Lesson question' });
    await expect(question).toBeVisible();
    await expect(driftingGround(page)).toHaveCount(0);

    const questionCount = await page.getByRole('main').getByRole('progressbar').first().evaluate((element) => (element as HTMLProgressElement).max);
    const complete = page.getByRole('heading', { name: 'Lesson complete', exact: true });
    for (let answered = 0; answered < questionCount && !(await complete.count()); answered += 1) {
      const choice = question.getByRole('radio').first();
      await expect(choice).toBeEnabled();
      await choice.check();
      await expect(page.getByRole('main').locator('.lesson-feedback')).toContainText(/Correct|Not quite/);
      await expect(driftingGround(page)).toHaveCount(0);
      const advance = page.getByRole('main').getByRole('button', { name: 'Continue' });
      await expect(advance).toBeEnabled();
      await advance.click();
      await expect(complete.or(question.getByRole('radio').first())).toBeVisible();
    }
    await expect(complete).toBeVisible();
    await expect(driftingGround(page)).toHaveCount(1);
  });

  test('drifts on a 20 to 40 second cycle and freezes under reduced motion', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto('/');
    await expect(driftingGround(page)).toHaveCount(1);
    const cycles = await driftCycles(page);
    expect(cycles.length).toBeGreaterThan(0);
    for (const seconds of cycles) {
      expect(seconds).toBeGreaterThanOrEqual(20);
      expect(seconds).toBeLessThanOrEqual(40);
    }

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.reload();
    await expect(driftingGround(page)).toHaveCount(1);
    expect(await driftCycles(page)).toEqual([]);
  });
});
