import { expect, test, type Page } from '@playwright/test';
import { grantThemeAccess } from './support/database';
import { composeTheme, discardLesson, registerThemeLearner, signIn, spokenTopUp, themeComposer, themePlan, themeState } from './support/themes';

function lessonQuestion(page: Page) {
  return page.getByRole('region', { name: 'Lesson question' });
}

async function completeLesson(page: Page) {
  let answered = 0;
  while (await lessonQuestion(page).count()) {
    await lessonQuestion(page).getByRole('radio').first().check();
    await expect(page.getByRole('main').getByRole('button', { name: 'Continue' })).toBeEnabled();
    await page.getByRole('main').getByRole('button', { name: 'Continue' }).click();
    answered += 1;
    await expect.poll(async () => await page.getByRole('heading', { name: 'Lesson complete', exact: true }).count() > 0
      || await lessonQuestion(page).getByRole('radio', { disabled: false }).count() > 0, { timeout: 20_000 }).toBe(true);
  }
  await expect(page.getByRole('heading', { name: 'Lesson complete' })).toBeVisible();
  return answered;
}

test.describe('web Theme', () => {
  test('creates a Theme from what the Learner writes and lands on its first Theme Lesson with no plan step', async ({ page }) => {
    test.setTimeout(90_000);
    const learner = await registerThemeLearner('theme-create', { access: true });
    await signIn(page, learner.account);
    await composeTheme(page, 'I want to practise ordering food in a café');

    await expect(page).toHaveURL(/\/lessons\/[0-9a-f-]{36}$/);
    await expect(themePlan(page)).toHaveCount(0);
    await expect(lessonQuestion(page)).toBeVisible();

    const state = await themeState(learner.client);
    expect(state.themes).toHaveLength(1);
    const [theme] = state.themes;
    expect(theme).toMatchObject({ source_kind: 'general_topic', source_position: { step: 1 } });
    expect(theme.name).toMatch(/^I want to practise/);
    expect(state.libraries.find((library) => library.id === theme.library_id)).toMatchObject({ name: theme.name, answer_language_tag: 'en' });
    expect(state.lessons).toEqual([expect.objectContaining({ status: 'active', library_id: theme.library_id })]);
    await expect(page.locator('.lesson-scope').first()).toHaveText(`Library · ${theme.name}`);

    const answered = await completeLesson(page);
    expect(answered).toBeGreaterThanOrEqual(8);
    expect(answered).toBeLessThanOrEqual(12);
    expect((await themeState(learner.client)).lessons).toEqual([expect.objectContaining({ status: 'completed', library_id: theme.library_id })]);
  });

  test('submitting the same description twice creates two Themes', async ({ page }) => {
    test.setTimeout(90_000);
    const learner = await registerThemeLearner('theme-twice', { access: true });
    await signIn(page, learner.account);
    await composeTheme(page, 'travelling by train');
    await expect(page).toHaveURL(/\/lessons\/[0-9a-f-]{36}$/);
    const [first] = (await themeState(learner.client)).lessons;
    await discardLesson(learner, first.id);

    await page.goto('/');
    await composeTheme(page, 'travelling by train');
    await expect(page).toHaveURL(/\/lessons\/[0-9a-f-]{36}$/);

    const { themes, libraries } = await themeState(learner.client);
    expect(themes).toHaveLength(2);
    expect(new Set(themes.map((theme) => theme.library_id)).size).toBe(2);
    expect(themes.map((theme) => theme.name)).toEqual(['Travelling by train', 'Travelling by train']);
    expect(libraries.filter((library) => library.name === 'Travelling by train')).toHaveLength(2);
  });

  test('walks the lyric lines of a music artist Theme, one new word per line, from its most streamed song on', async ({ page }) => {
    test.setTimeout(120_000);
    const learner = await registerThemeLearner('theme-music', { access: true });
    await signIn(page, learner.account);
    const themeLoaded = page.waitForResponse((response) => response.url().includes('/rest/v1/themes?') && response.url().includes('source_position') && response.url().includes('library_id=eq.'));
    await composeTheme(page, 'Spanish through the songs of Rosalía');

    await expect(page).toHaveURL(/\/lessons\/[0-9a-f-]{36}$/);
    await expect(lessonQuestion(page)).toBeVisible();
    await (await themeLoaded).finished();
    await expect(page.locator('.lesson-scope')).toHaveText(['Library · Rosalía']);

    const [theme] = (await themeState(learner.client)).themes;
    expect(theme).toMatchObject({ source_kind: 'music_artist', source_position: { trackIndex: 0, track: 'Marea', album: 'Mar', line: 15, next: { trackIndex: 0, track: 'Marea', line: 16 } } });
    const { data: entries, error } = await learner.client.from('learning_vocabulary_entries').select('expression').eq('library_id', theme.library_id);
    if (error) throw error;
    expect(entries).toHaveLength(12);

    const revealed = page.locator('[data-ui="lesson-feedback-card"] .lesson-correction-example:has(.lesson-correction-example-sentence)');
    let marked = false;
    for (let attempt = 0; attempt < 12 && !marked; attempt += 1) {
      await lessonQuestion(page).getByRole('radio').first().check();
      await expect(page.locator('[data-ui="lesson-feedback-card"]')).toBeVisible();
      if (await revealed.count()) {
        const word = (await revealed.locator('mark').textContent()) ?? '';
        const asked = entries.find((entry) => entry.expression.toLocaleLowerCase() === word.toLocaleLowerCase());
        expect(asked).toBeTruthy();
        await expect(revealed.locator('.lesson-correction-example-sentence')).toContainText(word);
        await expect(revealed.locator('.lesson-correction-example-translation')).toHaveText(/ \(en\)$/);
        await expect(lessonQuestion(page)).toContainText(`${asked?.expression} (en)`);
        marked = true;
      }
      await page.getByRole('main').getByRole('button', { name: 'Continue' }).click();
      await expect.poll(async () => await page.getByRole('heading', { name: 'Lesson complete', exact: true }).count() > 0
        || await lessonQuestion(page).getByRole('radio', { disabled: false }).count() > 0, { timeout: 20_000 }).toBe(true);
    }
    expect(marked).toBe(true);

    await completeLesson(page);
    const prepared = await spokenTopUp(learner);
    await page.goto('/');
    const card = page.locator('[data-ui="theme-continue"]');
    await expect(card.getByRole('heading', { name: 'Continue: Rosalía' })).toBeVisible();
    await expect(card.getByText('Next: Marea, line 16')).toBeVisible();
    await card.getByRole('button', { name: 'Continue' }).click();
    await expect(page).toHaveURL(/\/lessons\/[0-9a-f-]{36}$/);
    await expect(page.locator('.lesson-scope')).toHaveText(['Library · Rosalía']);
    const [continued] = (await themeState(learner.client)).themes;
    const { data: grown, error: grownError } = await learner.client.from('learning_vocabulary_entries').select('expression').eq('library_id', theme.library_id);
    if (grownError) throw grownError;
    expect(new Set(grown.map((entry) => entry.expression)).size).toBe(grown.length);
    expect(grown.map((entry) => entry.expression)).toEqual(expect.arrayContaining(prepared.senses.map((sense) => sense.expression)));
    expect(grown).toHaveLength(12 + prepared.senses.length);
    expect(continued.source_position).toMatchObject({ trackIndex: 1, track: 'Ventana' });

    const { data: songs, error: songsError } = await learner.client
      .from('collections')
      .select('id,name,collection_memberships(learning_vocabulary_entries(expression))')
      .eq('library_id', theme.library_id)
      .order('name');
    if (songsError) throw songsError;
    expect(songs.map((song) => song.name)).toEqual(['Marea', 'Ventana']);
    const [marea, ventana] = songs.map((song) => song.collection_memberships.map((membership) => (membership.learning_vocabulary_entries as unknown as { expression: string }).expression).sort());
    expect(marea).toEqual(expect.arrayContaining(entries.map((entry) => entry.expression)));
    expect(ventana.length).toBeGreaterThan(0);
    expect([...marea, ...ventana].sort()).toEqual(grown.map((entry) => entry.expression).sort());

    await completeLesson(page);
    await page.goto(`/library?library=${theme.library_id}&collection=${songs[0].id}`);
    await expect(page.locator('.library-scope').getByText('Filtered by Marea')).toBeVisible();
    await page.locator('.library-scope').getByRole('button', { name: 'Practise', exact: true }).click();
    await expect(page).toHaveURL(/\/lessons\/[0-9a-f-]{36}$/);
    await expect(lessonQuestion(page)).toBeVisible();
    const practiceId = new URL(page.url()).pathname.split('/').pop();
    const { data: practice, error: practiceError } = await learner.client.from('lessons').select('collection_id,source').eq('id', practiceId).single();
    if (practiceError) throw practiceError;
    expect(practice).toEqual({ collection_id: songs[0].id, source: 'vocabulary' });
  });

  test('gives every generated Vocabulary Entry a synthesised pronunciation that plays in Listening questions', async ({ page }) => {
    test.setTimeout(90_000);
    const learner = await registerThemeLearner('theme-audio', { access: true });
    await signIn(page, learner.account);
    await composeTheme(page, 'travelling by train');
    await expect(page).toHaveURL(/\/lessons\/[0-9a-f-]{36}$/);

    const [theme] = (await themeState(learner.client)).themes;
    const themeEntries = async () => {
      const { data, error } = await learner.client.from('learning_vocabulary_entries').select('audio_clip_path,audio_clip_duration_ms').eq('library_id', theme.library_id);
      if (error) throw error;
      return data;
    };
    await expect.poll(async () => (await themeEntries()).filter((entry) => !entry.audio_clip_path).length, { timeout: 20_000 }).toBe(0);
    const entries = await themeEntries();
    expect(entries.length).toBeGreaterThanOrEqual(8);
    for (const entry of entries) {
      expect(entry.audio_clip_path).toMatch(/\.wav$/);
      expect(entry.audio_clip_duration_ms).toBeGreaterThan(0);
    }

    let listening: { lessonId: string } | null = null;
    for (let attempt = 0; attempt < 60 && !listening; attempt += 1) {
      const [active] = (await themeState(learner.client)).lessons.filter((lesson) => lesson.status === 'active');
      if (active) {
        const { error: discardError } = await learner.client.rpc('discard_lesson', { p_lesson_id: active.id });
        if (discardError) throw discardError;
      }
      const { data, error: startError } = await learner.client.rpc('start_or_resume_vocabulary_lesson', { p_learning_language_id: learner.learningLanguageId, p_collection_id: null, p_library_id: theme.library_id });
      if (startError) throw startError;
      const lesson = data as { id: string; questions: { ordinal: number; question_type: string }[] };
      const first = [...lesson.questions].sort((left, right) => left.ordinal - right.ordinal)[0];
      if (first?.question_type === 'listening') listening = { lessonId: lesson.id };
    }
    if (!listening) throw new Error('No Theme Lesson opened with a Listening question.');

    await page.goto(`/lessons/${listening.lessonId}`);
    await expect(lessonQuestion(page).locator('.lesson-direction')).toHaveText('Listening · en');
    await lessonQuestion(page).getByRole('button', { name: /^(Play|Replay) the Expression$/ }).click();
    await expect(lessonQuestion(page).getByRole('button', { name: 'Replay the Expression' })).toBeVisible();
  });

  test('asks which artist is meant when several match, and creates the Theme for the chosen one', async ({ page }) => {
    test.setTimeout(90_000);
    const learner = await registerThemeLearner('theme-ambiguous', { access: true });
    await signIn(page, learner.account);
    await composeTheme(page, 'English through the songs of Nirvana');

    await expect(themePlan(page)).toBeVisible();
    await expect(themeComposer(page).getByRole('heading', { name: 'Which artist do you mean?' })).toBeVisible();
    await expect(themePlan(page).getByRole('radio')).toHaveCount(2);
    await expect(themePlan(page).getByRole('button', { name: 'Start first Lesson' })).toBeDisabled();
    expect((await themeState(learner.client)).themes).toEqual([]);

    await themePlan(page).getByRole('radio', { name: 'Nirvana (UK)' }).check();
    await themePlan(page).getByRole('button', { name: 'Start first Lesson' }).click();
    await expect(page).toHaveURL(/\/lessons\/[0-9a-f-]{36}$/);
    await expect(lessonQuestion(page)).toBeVisible();

    const { data: themes, error } = await learner.client.from('themes').select('source_kind,source');
    if (error) throw error;
    expect(themes).toEqual([expect.objectContaining({ source_kind: 'music_artist', source: expect.objectContaining({ artist: expect.objectContaining({ name: 'Nirvana (UK)' }) }) })]);
  });

  test('cancelling the artist choice creates nothing', async ({ page }) => {
    const learner = await registerThemeLearner('theme-cancel', { access: true });
    await signIn(page, learner.account);
    await composeTheme(page, 'English through the songs of Nirvana');
    await expect(themePlan(page)).toBeVisible();
    await themePlan(page).getByRole('button', { name: 'Cancel' }).click();
    await expect(themePlan(page)).toHaveCount(0);
    await expect(themeComposer(page).getByLabel('What do you want to practise?')).toHaveValue('');
    const state = await themeState(learner.client);
    expect(state.themes).toEqual([]);
    expect(state.libraries.map((library) => library.name)).toEqual(['My Library']);
    expect(state.lessons).toEqual([]);
  });

  test('changing the description from the artist choice keeps its text', async ({ page }) => {
    const learner = await registerThemeLearner('theme-edit', { access: true });
    await signIn(page, learner.account);
    await composeTheme(page, 'English through the songs of Nirvana');
    await themePlan(page).getByRole('button', { name: 'Change description' }).click();
    await expect(themeComposer(page).getByLabel('What do you want to practise?')).toHaveValue('English through the songs of Nirvana');
  });

  test('a Learner without Theme Access creates one Theme a day and continues it review-only until Theme Access is granted', async ({ page, request }) => {
    test.setTimeout(90_000);
    const learner = await registerThemeLearner('theme-free', { access: false });
    await signIn(page, learner.account);
    await composeTheme(page, 'travelling by train');

    await expect(page).toHaveURL(/\/lessons\/[0-9a-f-]{36}$/);
    await expect(lessonQuestion(page)).toBeVisible();
    const created = await themeState(learner.client);
    expect(created.themes).toHaveLength(1);
    const [theme] = created.themes;
    const { count: senses, error: sensesError } = await learner.client.from('learning_vocabulary_entries').select('id', { count: 'exact', head: true }).eq('library_id', theme.library_id);
    if (sensesError) throw sensesError;
    expect(senses).toBeGreaterThanOrEqual(8);
    expect(created.lessons).toEqual([expect.objectContaining({ status: 'active', library_id: theme.library_id })]);
    await discardLesson(learner, created.lessons[0].id);

    const { data: session } = await learner.client.auth.getSession();
    const continueTheme = () => request.post(`/api/themes/${theme.id}/lessons`, { headers: { Authorization: `Bearer ${session.session?.access_token}` } });
    const reviewing = await continueTheme();
    expect(await reviewing.json()).toMatchObject({ reviewOnly: true, themeAccessRequired: true });
    const reviewed = await themeState(learner.client);
    expect(reviewed.themes[0].source_position).toEqual(theme.source_position);
    await discardLesson(learner, reviewed.lessons.find((lesson) => lesson.status === 'active')!.id);

    await page.goto('/');
    await composeTheme(page, 'cooking at home');
    await expect(themeComposer(page).locator('[data-ui="theme-failure"]')).toContainText(/You reached today’s limit for new Themes\. Your next new Theme can start \w+ at /);
    await expect(themeComposer(page).locator('[data-ui="theme-retry"]')).toHaveCount(0);
    expect((await themeState(learner.client)).themes).toHaveLength(1);

    grantThemeAccess(learner.userId);
    const continued = await continueTheme();
    expect(await continued.json()).toMatchObject({ reviewOnly: false });
    expect((await themeState(learner.client)).themes[0].source_position).toMatchObject({ step: 2 });
  });

  test('asks to finish the Lesson in progress before starting a Theme', async ({ page }) => {
    const learner = await registerThemeLearner('theme-busy', { access: true });
    for (const [expression, translation] of [['perro', 'dog'], ['gato', 'cat']]) {
      const { error } = await learner.client.rpc('capture_learning_language_entry', { p_answer_language_tag: 'en', p_expression: expression, p_learning_language_id: learner.learningLanguageId, p_translation: translation });
      if (error) throw error;
    }
    const { error } = await learner.client.rpc('start_or_resume_vocabulary_lesson', { p_learning_language_id: learner.learningLanguageId });
    if (error) throw error;
    await signIn(page, learner.account);
    await expect(themeComposer(page).getByRole('heading', { name: 'Finish your Lesson first' })).toBeVisible();
    await expect(themeComposer(page).getByRole('link', { name: 'Resume Lesson' })).toBeVisible();
  });

  test('the standalone Theme creator is gone and nothing links to it', async ({ page }) => {
    const learner = await registerThemeLearner('theme-creator-gone', { access: true });
    await signIn(page, learner.account);
    await expect(themeComposer(page)).toBeVisible();
    await expect(page.locator('a[href="/lessons/theme"]')).toHaveCount(0);
    await page.goto('/lessons');
    await expect(page.locator('[data-ui="lesson-tile-vocabulary"]')).toBeVisible();
    await expect(page.locator('a[href="/lessons/theme"]')).toHaveCount(0);
    const response = await page.goto('/lessons/theme');
    expect(response?.status()).toBe(404);
  });

  test('keeps the artist choice free of horizontal overflow on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const learner = await registerThemeLearner('theme-mobile', { access: true });
    await signIn(page, learner.account);
    await composeTheme(page, 'learning English through the many wonderful songs of Nirvana');
    await expect(themePlan(page)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
  });
});
