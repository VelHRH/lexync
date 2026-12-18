import { expect, test, type Page } from '@playwright/test';
import { createTheme, discardLesson, registerThemeLearner, signIn, themeState } from './support/themes';

function continueCard(page: Page) {
  return page.locator('[data-ui="theme-continue"]');
}

test.describe('web Theme continuation', () => {
  test('the home page offers to continue the Theme in the Active Learning Language', async ({ page }) => {
    const learner = await registerThemeLearner('theme-continue', { access: true });
    const created = await createTheme(learner, 'Trains', 'Night trains');
    await signIn(page, learner.account);

    await expect(continueCard(page)).toBeVisible();
    await expect(continueCard(page).getByRole('heading', { name: 'Continue: Trains' })).toBeVisible();
    await expect(continueCard(page)).toContainText('Next: Night trains');
    await expect(page.locator('[data-ui="theme-continue"] + [data-ui="dynamic-lesson-request"]')).toBeVisible();

    await continueCard(page).getByRole('button', { name: 'Resume Lesson' }).click();
    await expect(page).toHaveURL(`/lessons/${created.lesson.id}`);

    await discardLesson(learner, created.lesson.id);
    await page.goto('/');
    await continueCard(page).getByRole('button', { name: 'Continue' }).click();
    await expect(page).toHaveURL(/\/lessons\/[0-9a-f-]{36}$/);
    await expect(page.locator('.lesson-scope')).toHaveText(['Library · Trains', 'Subtopic · Trains: part 2']);
    const { lessons } = await themeState(learner.client);
    expect(lessons).toEqual([expect.objectContaining({ status: 'active', library_id: created.theme.libraryId })]);
  });

  test('a second Premium Lesson brings new words and shows where the Theme is', async ({ page }) => {
    const learner = await registerThemeLearner('theme-continue-top-up', { access: true });
    const created = await createTheme(learner, 'Trains', 'Night trains');
    await discardLesson(learner, created.lesson.id);
    await signIn(page, learner.account);

    await continueCard(page).getByRole('button', { name: 'Continue' }).click();
    await expect(page).toHaveURL(/\/lessons\/[0-9a-f-]{36}$/);
    await expect(page.getByRole('region', { name: 'Lesson question' })).toBeVisible();
    await expect(page.locator('[data-ui="lesson-source-position"]')).toHaveText('Subtopic · Trains: part 2');
    await expect(page.locator('[data-ui="lesson-review-only"]')).toHaveCount(0);

    const { themes, lessons } = await themeState(learner.client);
    expect(themes[0].source_position).toEqual({ subtopic: 'Trains: part 2', step: 2 });
    expect(lessons.filter((lesson) => lesson.status === 'active')).toEqual([expect.objectContaining({ library_id: created.theme.libraryId })]);
    const { count } = await learner.client.from('learning_vocabulary_entries').select('id', { count: 'exact', head: true }).eq('library_id', created.theme.libraryId);
    expect(count).toBeGreaterThan(8);
  });

  test('the home page shows no Continue card without a Theme', async ({ page }) => {
    const learner = await registerThemeLearner('theme-continue-none', { access: true });
    await signIn(page, learner.account);

    await expect(page.locator('[data-ui="dynamic-lesson-request"]')).toBeVisible();
    await expect(continueCard(page)).toHaveCount(0);
  });

  test('My library marks Theme Libraries and offers Continue on each', async ({ page }) => {
    const learner = await registerThemeLearner('theme-continue-library', { access: true });
    const trains = await createTheme(learner, 'Trains', 'Night trains');
    await discardLesson(learner, trains.lesson.id);
    const food = await createTheme(learner, 'Food', 'Markets');
    await discardLesson(learner, food.lesson.id);
    await signIn(page, learner.account);

    await page.goto('/library');
    await page.locator('[data-ui="library-switcher"] button').first().click();
    const options = page.getByRole('listbox', { name: 'Libraries' });
    await expect(options.getByRole('option', { name: /Trains/ })).toContainText('Theme');
    await expect(options.getByRole('option', { name: /Food/ })).toContainText('Theme');
    await expect(options.getByRole('option').first()).not.toContainText('Theme');
    await options.getByRole('option', { name: /Trains/ }).click();

    await expect(page.locator('[data-ui="library-meta"]')).toContainText('Theme');
    await page.getByRole('button', { name: 'Continue Theme' }).click();
    await expect(page).toHaveURL(/\/lessons\/[0-9a-f-]{36}$/);
    await expect(page.locator('.lesson-scope')).toHaveText(['Library · Trains', 'Subtopic · Trains: part 2']);
  });
});
