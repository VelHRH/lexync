import { expect, test } from '@playwright/test';
import { armGenerationFault, clearGenerationFault } from './support/generation-faults';
import { createTheme, discardLesson, planTheme, registerThemeLearner, signIn, themeCreator, themePlan, themeState } from './support/themes';

const FIRST_LESSON_RETRY_MESSAGE = 'Lexync could not build your first Premium Lesson just now. Please try again.';
const PLAN_RETRY_MESSAGE = 'Lexync could not plan that Theme just now. Please try again.';

function themeFailure(page: Parameters<typeof themeCreator>[0]) {
  return page.locator('[data-ui="theme-failure"]');
}

test.describe('web Theme recovery', () => {
  test.describe.configure({ mode: 'serial' });

  test.beforeEach(() => {
    clearGenerationFault();
  });

  test.afterEach(() => {
    clearGenerationFault();
  });

  test('a failed first generation leaves nothing behind and recovers on retry', async ({ page }) => {
    const learner = await registerThemeLearner('theme-recovery-generation', { access: true });
    await signIn(page, learner.account);
    await planTheme(page, 'travelling by train');
    await expect(themePlan(page)).toBeVisible();

    armGenerationFault({ kind: 'transport' });
    await themePlan(page).getByRole('button', { name: 'Start first Lesson' }).click();
    await expect(themeFailure(page).getByRole('alert')).toHaveText(FIRST_LESSON_RETRY_MESSAGE);
    await expect(themePlan(page)).toBeVisible();
    const failed = await themeState(learner.client);
    expect(failed.themes).toEqual([]);
    expect(failed.libraries.map((library) => library.name)).toEqual(['My Library']);
    expect(failed.lessons).toEqual([]);

    await themeFailure(page).getByRole('button', { name: 'Try again' }).click();
    await expect(page).toHaveURL(/\/lessons\/[0-9a-f-]{36}$/);
    await expect(page.getByRole('region', { name: 'Lesson question' })).toBeVisible();
    expect((await themeState(learner.client)).themes).toHaveLength(1);
  });

  test('rejects too few generated Senses without creating a Theme', async ({ page }) => {
    const learner = await registerThemeLearner('theme-recovery-invalid', { access: true });
    await signIn(page, learner.account);
    await planTheme(page, 'cooking at home');
    await expect(themePlan(page)).toBeVisible();

    armGenerationFault({ invalid: 'too-few-questions' });
    await themePlan(page).getByRole('button', { name: 'Start first Lesson' }).click();
    await expect(themeFailure(page).getByRole('alert')).toHaveText(FIRST_LESSON_RETRY_MESSAGE);
    expect((await themeState(learner.client)).themes).toEqual([]);
  });

  test('a failed top-up starts a review-only Premium Lesson and keeps the Source Position', async ({ page }) => {
    const learner = await registerThemeLearner('theme-recovery-top-up', { access: true });
    const created = await createTheme(learner, 'Trains', 'Night trains');
    await discardLesson(learner, created.lesson.id);
    await signIn(page, learner.account);

    armGenerationFault({ kind: 'transport' });
    await page.locator('[data-ui="theme-continue"]').getByRole('button', { name: 'Continue' }).click();
    await expect(page).toHaveURL(/\/lessons\/[0-9a-f-]{36}\?notice=review-only$/);
    await expect(page.getByRole('region', { name: 'Lesson question' })).toBeVisible();
    await expect(page.locator('[data-ui="lesson-review-only"]')).toHaveText('New words are unavailable right now. This Lesson reviews words you already have.');
    await expect(page.locator('[data-ui="lesson-source-position"]')).toHaveText('Subtopic · Night trains');

    const { themes, lessons } = await themeState(learner.client);
    expect(themes[0].source_position).toEqual({ subtopic: 'Night trains', step: 1 });
    expect(lessons.filter((lesson) => lesson.status === 'active')).toEqual([expect.objectContaining({ library_id: created.theme.libraryId })]);
  });

  test('a failed plan keeps the description and offers a retry', async ({ page }) => {
    const learner = await registerThemeLearner('theme-recovery-plan', { access: true });
    await signIn(page, learner.account);
    armGenerationFault({ kind: 'provider' });
    await planTheme(page, 'football in Dortmund');
    await expect(themeFailure(page).getByRole('alert')).toHaveText(PLAN_RETRY_MESSAGE);
    await expect(themeCreator(page).getByLabel('Describe your Theme')).toHaveValue('football in Dortmund');
    await themeFailure(page).getByRole('button', { name: 'Try again' }).click();
    await expect(themePlan(page)).toBeVisible();
  });
});
