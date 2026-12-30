import { expect, test, type Page } from '@playwright/test';
import { createTheme, discardLesson, registerThemeLearner, signIn, themeState } from './support/themes';
import { fileEntry, practiseCollection } from './support/vocabulary-progress';

const explanation = 'Theme words are practised in their Themes and don’t count towards a Vocabulary Lesson.';

function vocabularyTile(page: Page) {
  return page.locator('[data-ui="lesson-tile-vocabulary"]');
}

async function learnerWithThemeWords(prefix: string) {
  const learner = await registerThemeLearner(prefix, { access: true });
  const older = await createTheme(learner, 'Cooking', 'Soups');
  await discardLesson(learner, older.lesson.id);
  const latest = await createTheme(learner, 'Travel', 'Airports');
  await discardLesson(learner, latest.lesson.id);
  return { learner, latest };
}

async function captureWord(learner: Awaited<ReturnType<typeof registerThemeLearner>>, expression: string, translation: string) {
  const { error } = await learner.client.rpc('capture_learning_language_entry', { p_answer_language_tag: 'en', p_expression: expression, p_learning_language_id: learner.learningLanguageId, p_translation: translation });
  if (error) throw error;
}

test.describe('web Theme words outside Vocabulary Lessons', () => {
  test('a Learner short of other words is told where Theme words are practised and continues the latest Theme', async ({ page }) => {
    const { learner, latest } = await learnerWithThemeWords('theme-words-short');
    await signIn(page, learner.account);

    const start = page.locator('[data-ui="front-door-vocabulary-lesson"]');
    await expect(page.getByText(explanation)).toBeVisible();
    await expect(start).toHaveAttribute('aria-disabled', 'true');
    await expect(start).toHaveAccessibleDescription(explanation);
    await expect(page.locator('[data-ui="theme-continue"]').getByRole('heading', { name: 'Continue: Travel' })).toBeVisible();

    await page.goto('/lessons');
    await expect(vocabularyTile(page)).toHaveAttribute('aria-disabled', 'true');
    await expect(vocabularyTile(page)).toContainText(explanation);
    await expect(page.locator('[data-ui="lesson-tile-theme"]')).toContainText('Continue: Travel');

    await page.goto('/lessons/vocabulary');
    await expect(page.locator('.lesson-error')).toContainText('At least two eligible Senses are required to start a Lesson.');
    const card = page.locator('[data-ui="theme-continue"]');
    await expect(card).toContainText(explanation);
    await card.getByRole('button', { name: 'Continue' }).click();
    await expect(page).toHaveURL(/\/lessons\/[0-9a-f-]{36}/);
    const active = (await themeState(learner.client)).lessons.filter((lesson) => lesson.status === 'active');
    expect(active).toEqual([expect.objectContaining({ library_id: latest.theme.libraryId })]);
  });

  test('starting another Lesson after practising a Theme Collection explains the missing words', async ({ page }) => {
    const { learner, latest } = await learnerWithThemeWords('theme-words-another');
    const { data: collection, error: collectionError } = await learner.client.rpc('create_collection', { p_learning_language_id: learner.learningLanguageId, p_name: 'Airport', p_library_id: latest.theme.libraryId });
    if (collectionError) throw collectionError;
    const collectionId = (collection as { id: string }).id;
    const { data: entries, error: entriesError } = await learner.client.from('learning_vocabulary_entries').select('id').eq('library_id', latest.theme.libraryId);
    if (entriesError) throw entriesError;
    for (const entry of entries) await fileEntry(learner.client, collectionId, entry.id);
    await practiseCollection(learner.client, learner.learningLanguageId, collectionId);
    const [practised] = (await themeState(learner.client)).lessons.filter((lesson) => lesson.status === 'completed');
    await signIn(page, learner.account);
    await page.goto(`/lessons/${practised.id}`);
    await page.getByRole('button', { name: 'Start another lesson' }).click();
    await expect(page).toHaveURL('/lessons/vocabulary');
    await expect(page.locator('[data-ui="theme-continue"]')).toContainText(explanation);
  });

  test('a Learner with enough other words starts a Vocabulary Lesson and sees no explanation', async ({ page }) => {
    const { learner } = await learnerWithThemeWords('theme-words-enough');
    await captureWord(learner, 'perro', 'dog');
    await signIn(page, learner.account);

    await page.goto('/lessons');
    await expect(vocabularyTile(page)).toContainText('2 Senses ready');
    await expect(page.getByText(explanation)).toHaveCount(0);
    await vocabularyTile(page).click();
    await expect(page).toHaveURL(/\/lessons\/[0-9a-f-]{36}$/);
    await expect(page.getByText('Lesson question 1 of 2')).toBeVisible();
  });

  test('a Learner without Themes sees no explanation', async ({ page }) => {
    const learner = await registerThemeLearner('theme-words-none', { access: false });
    await signIn(page, learner.account);
    await page.goto('/lessons');
    await expect(vocabularyTile(page)).toContainText('Needs at least two eligible Senses');
    await expect(page.getByText(explanation)).toHaveCount(0);
    await page.goto('/lessons/vocabulary');
    await expect(page.locator('.lesson-error')).toBeVisible();
    await expect(page.locator('[data-ui="theme-continue"]')).toHaveCount(0);
  });

  test('keeps the not-enough-words state free of horizontal overflow on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const { learner } = await learnerWithThemeWords('theme-words-mobile');
    await signIn(page, learner.account);
    for (const path of ['/', '/lessons', '/lessons/vocabulary']) {
      await page.goto(path);
      await expect(page.getByText(explanation)).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
    }
  });
});
