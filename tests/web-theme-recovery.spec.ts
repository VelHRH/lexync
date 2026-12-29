import { expect, test, type Page } from '@playwright/test';
import { armGenerationFault, clearGenerationFault } from './support/generation-faults';
import { holdSpeech, releaseSpeech } from './support/speech-hold';
import { composeTheme, createTheme, discardLesson, registerThemeLearner, signIn, spokenTopUp, themeComposer, themeState, type ThemeLearner } from './support/themes';

const FIRST_LESSON_RETRY_MESSAGE = 'Lexync could not build your first Theme Lesson just now. Please try again.';
const PLAN_RETRY_MESSAGE = 'Lexync could not plan that Theme just now. Please try again.';

function themeFailure(page: Parameters<typeof themeComposer>[0]) {
  return page.locator('[data-ui="theme-failure"]');
}

async function clipCounts(learner: ThemeLearner, libraryId: string) {
  const [{ data: entries, error: entryError }, { data: examples, error: exampleError }] = await Promise.all([
    learner.client.from('learning_vocabulary_entries').select('audio_clip_path').eq('library_id', libraryId),
    learner.client.from('examples').select('audio_clip_path'),
  ]);
  if (entryError || exampleError) throw entryError ?? exampleError;
  const clips = [...entries, ...examples];
  return { attached: clips.filter((clip) => clip.audio_clip_path).length, missing: clips.filter((clip) => !clip.audio_clip_path).length };
}

async function answerQuestion(page: Page) {
  await page.getByRole('region', { name: 'Lesson question' }).getByRole('radio').first().check();
  await expect(page.locator('[data-ui="lesson-feedback-card"]')).toBeVisible();
}

test.describe('web Theme recovery', () => {
  test.describe.configure({ mode: 'serial' });

  test.beforeEach(() => {
    clearGenerationFault();
    releaseSpeech();
  });

  test.afterEach(() => {
    clearGenerationFault();
    releaseSpeech();
  });

  test('a failed first Theme Lesson generation leaves nothing behind and recovers on retry', async ({ page }) => {
    const learner = await registerThemeLearner('theme-recovery-generation', { access: true });
    await signIn(page, learner.account);

    armGenerationFault({ invalid: 'too-few-questions' });
    await composeTheme(page, 'travelling by train');
    await expect(themeFailure(page).getByRole('alert')).toHaveText(FIRST_LESSON_RETRY_MESSAGE);
    await expect(themeComposer(page).getByLabel('What do you want to practise?')).toHaveValue('travelling by train');
    const failed = await themeState(learner.client);
    expect(failed.themes).toEqual([]);
    expect(failed.libraries.map((library) => library.name)).toEqual(['My Library']);
    expect(failed.lessons).toEqual([]);

    clearGenerationFault();
    await themeFailure(page).getByRole('button', { name: 'Try again' }).click();
    await expect(page).toHaveURL(/\/lessons\/[0-9a-f-]{36}$/);
    await expect(page.getByRole('region', { name: 'Lesson question' })).toBeVisible();
    expect((await themeState(learner.client)).themes).toHaveLength(1);
  });

  test('a failed top-up starts a review-only Theme Lesson and keeps the Source Position', async ({ page }) => {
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

  test('a new Theme opens its Lesson before speech is ready and offers Audio Clips once they arrive', async ({ page }) => {
    const learner = await registerThemeLearner('theme-speech-create', { access: true });
    await signIn(page, learner.account);

    holdSpeech();
    await composeTheme(page, 'travelling by train');
    await expect(page).toHaveURL(/\/lessons\/[0-9a-f-]{36}$/);
    const [theme] = (await themeState(learner.client)).themes;
    expect((await clipCounts(learner, theme.library_id)).attached).toBe(0);
    await answerQuestion(page);
    await expect(page.getByText('Pronunciation', { exact: true })).toHaveCount(0);
    await page.evaluate(() => { document.documentElement.dataset.sameDocument = 'true'; });

    releaseSpeech();
    await expect.poll(async () => (await clipCounts(learner, theme.library_id)).missing, { timeout: 20_000 }).toBe(0);
    await page.getByRole('main').getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByText('Lesson question 2 of')).toBeVisible();
    await answerQuestion(page);
    await expect(page.getByText('Pronunciation', { exact: true })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-same-document', 'true');
  });

  test('a continued Theme opens before speech is ready and still receives its Audio Clips after the Learner leaves', async ({ page }) => {
    const learner = await registerThemeLearner('theme-speech-continue', { access: true });
    const created = await createTheme(learner, 'Trains', 'Night trains');
    await discardLesson(learner, created.lesson.id);
    await signIn(page, learner.account);

    holdSpeech();
    await page.locator('[data-ui="theme-continue"]').getByRole('button', { name: 'Continue' }).click();
    await expect(page).toHaveURL(/\/lessons\/[0-9a-f-]{36}$/);
    await expect(page.getByRole('region', { name: 'Lesson question' })).toBeVisible();
    expect((await clipCounts(learner, created.theme.libraryId)).attached).toBe(0);
    await page.close();

    releaseSpeech();
    await expect.poll(async () => (await clipCounts(learner, created.theme.libraryId)).missing, { timeout: 20_000 }).toBe(0);
  });

  test('a prepared Theme Lesson opens with every Audio Clip and asks for no speech', async ({ page }) => {
    const learner = await registerThemeLearner('theme-speech-prepared', { access: true });
    await signIn(page, learner.account);
    await composeTheme(page, 'travelling by train');
    await expect(page).toHaveURL(/\/lessons\/[0-9a-f-]{36}$/);
    const prepared = await spokenTopUp(learner);
    const { themes: [theme], lessons: [lesson] } = await themeState(learner.client);
    await expect.poll(async () => (await clipCounts(learner, theme.library_id)).missing, { timeout: 20_000 }).toBe(0);
    await discardLesson(learner, lesson.id);

    holdSpeech();
    await page.goto('/');
    await page.locator('[data-ui="theme-continue"]').getByRole('button', { name: 'Continue' }).click();
    await expect(page).toHaveURL(/\/lessons\/[0-9a-f-]{36}$/);
    expect((await themeState(learner.client)).themes[0].source_position).toEqual(prepared.source_position);
    expect((await clipCounts(learner, theme.library_id)).missing).toBe(0);
  });

  test('a failed plan keeps the description, creates nothing, and offers a retry', async ({ page }) => {
    const learner = await registerThemeLearner('theme-recovery-plan', { access: true });
    await signIn(page, learner.account);
    armGenerationFault({ kind: 'provider' });
    await composeTheme(page, 'football in Dortmund');
    await expect(themeFailure(page).getByRole('alert')).toHaveText(PLAN_RETRY_MESSAGE);
    await expect(themeComposer(page).getByLabel('What do you want to practise?')).toHaveValue('football in Dortmund');
    expect((await themeState(learner.client)).themes).toEqual([]);

    clearGenerationFault();
    await themeFailure(page).getByRole('button', { name: 'Try again' }).click();
    await expect(page).toHaveURL(/\/lessons\/[0-9a-f-]{36}$/);
    expect((await themeState(learner.client)).themes).toHaveLength(1);
  });
});
