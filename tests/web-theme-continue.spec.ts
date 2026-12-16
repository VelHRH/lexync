import { expect, test, type Page } from '@playwright/test';
import { registerThemeLearner, signIn, themeState, type ThemeLearner } from './support/themes';

const entries = [
  ['maleta', 'suitcase'],
  ['vuelo', 'flight'],
  ['billete', 'ticket'],
  ['frontera', 'border'],
  ['equipaje', 'luggage'],
  ['aduana', 'customs'],
  ['pasaporte', 'passport'],
  ['andén', 'platform'],
].map(([expression, translation]) => ({ expression, translation, example: `Busco ${expression} aquí.` }));

async function createTheme(learner: ThemeLearner, name: string, subtopic: string) {
  const { data, error } = await learner.client.rpc('create_theme', {
    p_learning_language_id: learner.learningLanguageId,
    p_description: name,
    p_name: name,
    p_source_kind: 'general_topic',
    p_source_position: { subtopic, step: 1 },
    p_entries: entries,
  });
  if (error) throw error;
  return data as { theme: { id: string; libraryId: string }; lesson: { id: string } };
}

async function discardLesson(learner: ThemeLearner, lessonId: string) {
  const { error } = await learner.client.rpc('discard_lesson', { p_lesson_id: lessonId });
  if (error) throw error;
}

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
    await expect(page.locator('.lesson-scope')).toHaveText('Library · Trains');
    const { lessons } = await themeState(learner.client);
    expect(lessons).toEqual([expect.objectContaining({ status: 'active', library_id: created.theme.libraryId })]);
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
    await expect(page.locator('.lesson-scope')).toHaveText('Library · Trains');
  });
});
