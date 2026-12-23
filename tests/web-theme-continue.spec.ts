import { expect, test, type Page } from '@playwright/test';
import { revokeThemeAccess, useTodaysThemeGenerations } from './support/database';
import { createTheme, discardLesson, planTheme, registerThemeLearner, signIn, themeState } from './support/themes';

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

  test('with Theme Access but no Theme, Lessons shows no Theme tile and the home page offers Start a Theme', async ({ page }) => {
    const paid = await registerThemeLearner('theme-tile-paid', { access: true });
    await signIn(page, paid.account);
    await expect(page.locator('[data-ui="theme-start-link"]').getByRole('link', { name: 'Start a Theme' })).toHaveAttribute('href', '/lessons/theme');
    await page.goto('/lessons');
    await expect(page.locator('[data-ui="lesson-tile-vocabulary"]')).toBeVisible();
    await expect(page.locator('[data-ui="lesson-tile-theme"]')).toHaveCount(0);
  });

  test('without Theme Access and without a Theme there is neither a Theme tile nor Start a Theme', async ({ page }) => {
    const unpaid = await registerThemeLearner('theme-tile-unpaid', { access: false });
    await signIn(page, unpaid.account);
    await expect(page.locator('[data-ui="dynamic-lesson-request"]')).toBeVisible();
    await page.waitForLoadState('networkidle');
    await expect(page.locator('[data-ui="theme-start-link"]')).toHaveCount(0);
    await page.goto('/lessons');
    await expect(page.locator('[data-ui="lesson-tile-vocabulary"]')).toBeVisible();
    await page.waitForLoadState('networkidle');
    await expect(page.locator('[data-ui="lesson-tile-theme"]')).toHaveCount(0);
  });

  test('Lessons offers to continue an existing Theme from its tile, also after Theme Access is lost', async ({ page }) => {
    const learner = await registerThemeLearner('theme-tile-continue', { access: true });
    const created = await createTheme(learner, 'Trains', 'Night trains');
    await discardLesson(learner, created.lesson.id);
    revokeThemeAccess(learner.userId);
    await signIn(page, learner.account);
    await page.goto('/lessons');

    const tile = page.locator('[data-ui="lesson-tile-theme"]');
    await expect(tile).toHaveRole('button');
    await expect(tile.getByRole('heading', { name: 'Continue: Trains' })).toBeVisible();
    await expect(tile).toContainText('Keep learning Spanish with Trains.');
    await tile.click();
    await expect(page).toHaveURL(/\/lessons\/[0-9a-f-]{36}\?notice=theme-access$/);
    await expect(page.locator('.lesson-scope').first()).toHaveText('Library · Trains');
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

    await expect(page.locator('[data-ui="library-meta"]')).toContainText('Theme Libraries stay private');
    await page.getByRole('button', { name: 'Library actions' }).click();
    await expect(page.getByRole('menuitem', { name: 'Rename Library' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: /Publish Library/ })).toHaveCount(0);
    await page.keyboard.press('Escape');

    await page.locator('[data-ui="library-switcher"] button').first().click();
    await options.getByRole('option').first().click();
    await expect(page.locator('[data-ui="library-meta"]')).not.toContainText('stay private');
    await page.getByRole('button', { name: 'Library actions' }).click();
    await expect(page.getByRole('menuitem', { name: 'Publish Library' })).toBeVisible();
    await page.keyboard.press('Escape');

    await page.locator('[data-ui="library-switcher"] button').first().click();
    await options.getByRole('option', { name: /Trains/ }).click();
    await page.getByRole('button', { name: 'Continue Theme' }).click();
    await expect(page).toHaveURL(/\/lessons\/[0-9a-f-]{36}$/);
    await expect(page.locator('.lesson-scope')).toHaveText(['Library · Trains', 'Subtopic · Trains: part 2']);
  });

  test.describe('in UTC', () => {
    test.use({ timezoneId: 'UTC' });

    test('over the daily generation limit a Premium Lesson reviews and says when new words return', async ({ page }) => {
      const learner = await registerThemeLearner('theme-continue-limit', { access: true });
      const created = await createTheme(learner, 'Trains', 'Night trains');
      await discardLesson(learner, created.lesson.id);
      useTodaysThemeGenerations(learner.userId);
      await signIn(page, learner.account);

      await continueCard(page).getByRole('button', { name: 'Continue' }).click();
      await expect(page.getByRole('region', { name: 'Lesson question' })).toBeVisible();
      const returnsAt = new URL(page.url()).searchParams.get('returns');
      const nextUtcMidnight = new Date();
      nextUtcMidnight.setUTCHours(24, 0, 0, 0);
      expect(new Date(returnsAt ?? '').getTime()).toBe(nextUtcMidnight.getTime());
      await expect(page.locator('[data-ui="lesson-review-only"]')).toHaveText(/^You reached today’s limit for new Theme words\. New words return .+\. This Lesson reviews words you already have\.$/);
      const { themes } = await themeState(learner.client);
      expect(themes[0].source_position).toEqual({ subtopic: 'Night trains', step: 1 });
    });
  });

  test('over the daily generation limit a new Theme is not planned and says when new words return', async ({ page }) => {
    const learner = await registerThemeLearner('theme-plan-limit', { access: true });
    useTodaysThemeGenerations(learner.userId);
    await signIn(page, learner.account);

    await planTheme(page, 'travelling by train');
    await expect(page.locator('[data-ui="theme-failure"]').getByRole('alert')).toHaveText(/^You reached today’s limit for new Theme words\. New words return .+\.$/);
    await expect(page.locator('[data-ui="theme-failure"]').getByRole('button', { name: 'Try again' })).toHaveCount(0);
    expect((await themeState(learner.client)).themes).toEqual([]);
  });

  test('without Theme Access a Theme Library is practised without new words', async ({ page }) => {
    const learner = await registerThemeLearner('theme-continue-access-lost', { access: true });
    const created = await createTheme(learner, 'Trains', 'Night trains');
    await discardLesson(learner, created.lesson.id);
    revokeThemeAccess(learner.userId);
    await signIn(page, learner.account);

    await continueCard(page).getByRole('button', { name: 'Continue' }).click();
    await expect(page).toHaveURL(/\/lessons\/[0-9a-f-]{36}\?notice=theme-access$/);
    await expect(page.getByRole('region', { name: 'Lesson question' })).toBeVisible();
    await expect(page.locator('[data-ui="lesson-review-only"]')).toHaveText('New words need Theme Access. This Lesson reviews words you already have.');
    const { lessons } = await themeState(learner.client);
    expect(lessons.filter((lesson) => lesson.status === 'active')).toEqual([expect.objectContaining({ library_id: created.theme.libraryId })]);
  });
});
