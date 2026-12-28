import { expect, test, type Page } from '@playwright/test';
import { grantThemeAccess, revokeThemeAccess, stallThemePreparation, useTodaysThemeGenerations } from './support/database';
import { composeTheme, createTheme, discardLesson, preparedTopUp, registerThemeLearner, signIn, spokenTopUp, themeState, type ThemeLearner } from './support/themes';

function continueCard(page: Page) {
  return page.locator('[data-ui="theme-continue"]');
}

async function libraryWords(learner: ThemeLearner, libraryId: string) {
  const { data, error } = await learner.client.from('learning_vocabulary_entries').select('expression,audio_clip_path').eq('library_id', libraryId);
  if (error) throw error;
  return data;
}

async function beginPreparation(learner: ThemeLearner, themeId: string) {
  const { data, error } = await learner.client.rpc('begin_prepared_top_up', { p_theme_id: themeId, p_generates: true });
  if (error || !data) throw error ?? new Error('The preparation did not begin.');
  return data as string;
}

async function themeWithDroppedWord(learner: ThemeLearner) {
  const { theme, lesson } = await createTheme(learner, 'Trains', 'Night trains');
  const preparation = await beginPreparation(learner, theme.id);
  const { error } = await learner.client.rpc('store_prepared_top_up', {
    p_prepared_top_up_id: preparation,
    p_source_position: { subtopic: 'Sleeper cars', step: 2 },
    p_entries: ['tren', 'vía', 'taquilla'].map((expression) => ({ expression, translation: `${expression} meaning`, example: `Aquí hay ${expression}.` })),
  });
  if (error) throw error;
  for (const expression of ['tren', 'revisor', 'vagón', 'asiento', 'litera', 'parada', 'horario']) {
    const { error: captureError } = await learner.client.rpc('capture_learning_language_entry', { p_answer_language_tag: 'en', p_expression: expression, p_learning_language_id: learner.learningLanguageId, p_library_id: theme.libraryId, p_translation: `${expression} own` });
    if (captureError) throw captureError;
  }
  await discardLesson(learner, lesson.id);
  const continueTheme = async (page: Page) => {
    await continueCard(page).getByRole('button', { name: 'Continue' }).click();
    await expect(page).toHaveURL(/\/lessons\/[0-9a-f-]{36}$/);
  };
  return { theme, continueTheme };
}

async function finishLesson(page: Page, learner: ThemeLearner, lessonId: string) {
  const { data: questions, error } = await learner.client.from('lesson_questions').select('id,correct_answer').eq('lesson_id', lessonId).order('ordinal');
  if (error) throw error;
  for (const question of ((questions ?? []) as Array<{ id: string; correct_answer: string }>).slice(0, -1)) {
    const { error: submitError } = await learner.client.rpc('submit_lesson_answer', { p_lesson_id: lessonId, p_question_id: question.id, p_selected_choice: question.correct_answer });
    if (submitError) throw submitError;
    const { error: continueError } = await learner.client.rpc('continue_lesson_question', { p_lesson_id: lessonId, p_question_id: question.id });
    if (continueError) throw continueError;
  }
  await page.goto(`/lessons/${lessonId}`);
  const question = page.getByRole('region', { name: 'Lesson question' });
  await question.getByRole('radio').first().check();
  await page.getByRole('main').getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Lesson complete', exact: true })).toBeVisible();
}

test.describe('web Theme continuation', () => {
  test('the home page offers to continue the Theme in the Active Learning Language', async ({ page }) => {
    const learner = await registerThemeLearner('theme-continue', { access: true });
    const created = await createTheme(learner, 'Trains', 'Night trains');
    await signIn(page, learner.account);

    await expect(continueCard(page)).toBeVisible();
    await expect(continueCard(page).getByRole('heading', { name: 'Continue: Trains' })).toBeVisible();
    await expect(continueCard(page)).toContainText('Next: Night trains');
    await expect(page.locator('[data-ui="theme-continue"] + [data-ui="theme-composer"]')).toBeVisible();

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

  test('a second Theme Lesson brings new words and shows where the Theme is', async ({ page }) => {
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

  test('finishing a Theme Lesson offers to continue the same Theme', async ({ page }) => {
    const learner = await registerThemeLearner('theme-complete-continue', { access: true });
    const created = await createTheme(learner, 'Trains', 'Night trains');
    await signIn(page, learner.account);
    await finishLesson(page, learner, created.lesson.id);

    const actions = page.locator('.lesson-complete-actions');
    await expect(actions.getByRole('button').first()).toHaveText('Continue Trains');
    await actions.getByRole('button', { name: 'Continue Trains' }).click();
    await expect(page).not.toHaveURL(new RegExp(created.lesson.id));
    await expect(page).toHaveURL(/\/lessons\/[0-9a-f-]{36}$/);
    await expect(page.getByRole('region', { name: 'Lesson question' })).toBeVisible();
    await expect(page.locator('.lesson-scope')).toHaveText(['Library · Trains', 'Subtopic · Trains: part 2']);
    await expect(page.locator('[data-ui="lesson-review-only"]')).toHaveCount(0);
    const { lessons } = await themeState(learner.client);
    expect(lessons.filter((lesson) => lesson.status === 'active')).toEqual([expect.objectContaining({ library_id: created.theme.libraryId })]);
  });

  test('without Theme Access continuing from the completion screen reviews and says why', async ({ page }) => {
    const learner = await registerThemeLearner('theme-complete-continue-unpaid', { access: true });
    const created = await createTheme(learner, 'Trains', 'Night trains');
    revokeThemeAccess(learner.userId);
    await signIn(page, learner.account);
    await finishLesson(page, learner, created.lesson.id);

    await page.locator('.lesson-complete-actions').getByRole('button', { name: 'Continue Trains' }).click();
    await expect(page).toHaveURL(/\/lessons\/[0-9a-f-]{36}\?notice=theme-access$/);
    await expect(page.getByRole('region', { name: 'Lesson question' })).toBeVisible();
    await expect(page.locator('[data-ui="lesson-review-only"]')).toHaveText('New words need Theme Access. This Lesson reviews words you already have.');
    const { themes } = await themeState(learner.client);
    expect(themes[0].source_position).toEqual({ subtopic: 'Night trains', step: 1 });
  });

  test('the home page shows no Continue card without a Theme', async ({ page }) => {
    const learner = await registerThemeLearner('theme-continue-none', { access: true });
    await signIn(page, learner.account);

    await expect(page.locator('[data-ui="theme-composer"]')).toBeVisible();
    await expect(continueCard(page)).toHaveCount(0);
  });

  test('with Theme Access but no Theme, Lessons shows no Theme tile and the home page offers the composer', async ({ page }) => {
    const paid = await registerThemeLearner('theme-tile-paid', { access: true });
    await signIn(page, paid.account);
    await expect(page.locator('[data-ui="theme-composer"]').getByLabel('What do you want to practise?')).toBeEnabled();
    await page.goto('/lessons');
    await expect(page.locator('[data-ui="lesson-tile-vocabulary"]')).toBeVisible();
    await expect(page.locator('[data-ui="lesson-tile-theme"]')).toHaveCount(0);
  });

  test('without Theme Access and without a Theme there is no Theme tile', async ({ page }) => {
    const unpaid = await registerThemeLearner('theme-tile-unpaid', { access: false });
    await signIn(page, unpaid.account);
    await expect(page.locator('[data-ui="theme-composer"]')).toBeVisible();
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

    test('over the daily generation limit a Theme Lesson reviews and says when new words return', async ({ page }) => {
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

    await composeTheme(page, 'travelling by train');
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

  test('a Theme Lesson opens with the words prepared during the one before it, after the daily limit too', async ({ page }) => {
    const learner = await registerThemeLearner('theme-prepared', { access: true });
    await signIn(page, learner.account);
    await composeTheme(page, 'travelling by train');
    await expect(page).toHaveURL(/\/lessons\/[0-9a-f-]{36}$/);
    const prepared = await spokenTopUp(learner);
    const before = await themeState(learner.client);
    const [theme] = before.themes;
    expect(theme.source_position).toMatchObject({ step: 1 });
    const wordsBefore = (await libraryWords(learner, theme.library_id)).map((word) => word.expression);
    expect(wordsBefore.filter((word) => prepared.senses.some((sense) => sense.expression === word))).toEqual([]);

    await finishLesson(page, learner, before.lessons[0].id);
    useTodaysThemeGenerations(learner.userId);
    await page.locator('.lesson-complete-actions').getByRole('button', { name: `Continue ${theme.name}` }).click();
    await expect(page).not.toHaveURL(new RegExp(before.lessons[0].id));
    await expect(page.getByRole('region', { name: 'Lesson question' })).toBeVisible();
    await expect(page.locator('[data-ui="lesson-review-only"]')).toHaveCount(0);

    const words = await libraryWords(learner, theme.library_id);
    for (const sense of prepared.senses) expect(words).toContainEqual({ expression: sense.expression, audio_clip_path: sense.audio_clip_path });
    expect(words).toHaveLength(wordsBefore.length + prepared.senses.length);
    expect((await themeState(learner.client)).themes[0].source_position).toEqual(prepared.source_position);
    expect(await preparedTopUp(learner)).toBeNull();
  });

  test('continuing while the next Theme Lesson is being prepared waits for it instead of generating twice', async ({ page }) => {
    const learner = await registerThemeLearner('theme-prepared-wait', { access: true });
    const created = await createTheme(learner, 'Trains', 'Night trains');
    const preparation = await beginPreparation(learner, created.theme.id);
    await discardLesson(learner, created.lesson.id);
    await signIn(page, learner.account);

    await continueCard(page).getByRole('button', { name: 'Continue' }).click();
    await page.waitForTimeout(1500);
    expect((await themeState(learner.client)).lessons.filter((lesson) => lesson.status === 'active')).toEqual([]);

    const waited = ['tren', 'vía', 'taquilla', 'revisor', 'vagón', 'asiento', 'litera', 'parada'];
    const { error } = await learner.client.rpc('store_prepared_top_up', {
      p_prepared_top_up_id: preparation,
      p_source_position: { subtopic: 'Sleeper cars', step: 2 },
      p_entries: waited.map((expression) => ({ expression, translation: `${expression} meaning`, example: `Aquí hay ${expression}.` })),
    });
    if (error) throw error;
    await expect(page).toHaveURL(/\/lessons\/[0-9a-f-]{36}$/);
    await expect(page.locator('[data-ui="lesson-source-position"]')).toHaveText('Subtopic · Sleeper cars');
    const words = (await libraryWords(learner, created.theme.libraryId)).map((word) => word.expression);
    expect(words).toHaveLength(16);
    expect(words).toEqual(expect.arrayContaining(waited));
  });

  test('a preparation that fails while the Learner waits falls back to generating new words', async ({ page }) => {
    const learner = await registerThemeLearner('theme-prepared-failed', { access: true });
    const created = await createTheme(learner, 'Trains', 'Night trains');
    const preparation = await beginPreparation(learner, created.theme.id);
    await discardLesson(learner, created.lesson.id);
    await signIn(page, learner.account);

    await continueCard(page).getByRole('button', { name: 'Continue' }).click();
    await page.waitForTimeout(1000);
    const { error } = await learner.client.rpc('discard_prepared_top_up', { p_prepared_top_up_id: preparation });
    if (error) throw error;
    await expect(page).toHaveURL(/\/lessons\/[0-9a-f-]{36}$/);
    await expect(page.locator('[data-ui="lesson-source-position"]')).toHaveText('Subtopic · Trains: part 2');
  });

  test('a stalled preparation never holds the Learner up', async ({ page }) => {
    const learner = await registerThemeLearner('theme-prepared-stalled', { access: true });
    const created = await createTheme(learner, 'Trains', 'Night trains');
    await beginPreparation(learner, created.theme.id);
    stallThemePreparation(learner.userId);
    await discardLesson(learner, created.lesson.id);
    await signIn(page, learner.account);

    await continueCard(page).getByRole('button', { name: 'Continue' }).click();
    await expect(page).toHaveURL(/\/lessons\/[0-9a-f-]{36}$/);
    await expect(page.locator('[data-ui="lesson-source-position"]')).toHaveText('Subtopic · Trains: part 2');
  });

  test('prepared words wait while Theme Access is gone and are used once it returns', async ({ page }) => {
    const learner = await registerThemeLearner('theme-prepared-access', { access: true });
    const created = await createTheme(learner, 'Trains', 'Night trains');
    await discardLesson(learner, created.lesson.id);
    await signIn(page, learner.account);
    await continueCard(page).getByRole('button', { name: 'Continue' }).click();
    await expect(page).toHaveURL(/\/lessons\/[0-9a-f-]{36}$/);
    const prepared = await spokenTopUp(learner);
    await discardLesson(learner, new URL(page.url()).pathname.split('/').pop() ?? '');
    revokeThemeAccess(learner.userId);

    await page.goto('/');
    await continueCard(page).getByRole('button', { name: 'Continue' }).click();
    await expect(page).toHaveURL(/\?notice=theme-access$/);
    expect((await preparedTopUp(learner))?.id).toBe(prepared.id);
    await discardLesson(learner, new URL(page.url()).pathname.split('/').pop() ?? '');

    grantThemeAccess(learner.userId);
    await page.goto('/');
    await continueCard(page).getByRole('button', { name: 'Continue' }).click();
    await expect(page).toHaveURL(/\/lessons\/[0-9a-f-]{36}$/);
    const words = (await libraryWords(learner, created.theme.libraryId)).map((word) => word.expression);
    expect(words).toEqual(expect.arrayContaining(prepared.senses.map((sense) => sense.expression)));
  });

  test('words the Theme must avoid by now are dropped from the prepared ones and the shortfall is generated', async ({ page }) => {
    const learner = await registerThemeLearner('theme-prepared-shortfall', { access: true });
    const { theme, continueTheme } = await themeWithDroppedWord(learner);
    await signIn(page, learner.account);
    await continueTheme(page);

    const words = (await libraryWords(learner, theme.libraryId)).map((word) => word.expression);
    expect(words).toEqual(expect.arrayContaining(['vía', 'taquilla']));
    expect(words.filter((word) => word === 'tren')).toHaveLength(1);
    expect(words.length).toBeGreaterThan(17);
    expect((await themeState(learner.client)).themes[0].source_position).toEqual({ subtopic: 'Sleeper cars', step: 2 });
  });

  test('over the daily limit the prepared words that are left still open a Theme Lesson with new words', async ({ page }) => {
    const learner = await registerThemeLearner('theme-prepared-left', { access: true });
    const { theme, continueTheme } = await themeWithDroppedWord(learner);
    useTodaysThemeGenerations(learner.userId);
    await signIn(page, learner.account);
    await continueTheme(page);

    await expect(page.locator('[data-ui="lesson-review-only"]')).toHaveCount(0);
    const words = (await libraryWords(learner, theme.libraryId)).map((word) => word.expression);
    expect(words).toEqual(expect.arrayContaining(['vía', 'taquilla']));
    expect(words).toHaveLength(17);
  });
});
