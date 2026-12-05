import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { expect, test, type Page } from '@playwright/test';

const supabaseUrl = process.env.LEXYNC_SUPABASE_URL ?? 'http://127.0.0.1:54321';
const supabasePublishableKey = process.env.LEXYNC_SUPABASE_PUBLISHABLE_KEY;

const homeVocabulary = [
  ['casa', 'house'],
  ['perro', 'dog'],
  ['gato', 'cat'],
  ['mesa', 'table'],
] as const;

const travelVocabulary = [
  ['maleta', 'suitcase'],
  ['vuelo', 'flight'],
  ['billete', 'ticket'],
  ['frontera', 'border'],
  ['equipaje', 'luggage'],
  ['aduana', 'customs'],
  ['pasaporte', 'passport'],
  ['andén', 'platform'],
] as const;

const homeTexts = new Set<string>(homeVocabulary.flat());

function credentials(prefix: string) {
  return { email: `${prefix}-${Date.now()}-${crypto.randomUUID()}@example.test`, password: `Lexync-${crypto.randomUUID()}-test` };
}

async function captureEntry(client: SupabaseClient, learningLanguageId: string, expression: string, translation: string, libraryId: string | null = null) {
  const { error } = await client.rpc('capture_learning_language_entry', {
    p_answer_language_tag: 'en',
    p_expression: expression,
    p_learning_language_id: learningLanguageId,
    p_library_id: libraryId,
    p_translation: translation,
  });
  if (error) throw error;
}

async function seedTravelLibrary(prefix: string, travelWords: ReadonlyArray<readonly [string, string]> = travelVocabulary) {
  if (!supabasePublishableKey) throw new Error('LEXYNC_SUPABASE_PUBLISHABLE_KEY is required.');
  const account = credentials(prefix);
  const client = createClient(supabaseUrl, supabasePublishableKey, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signUp({ email: account.email, password: account.password });
  if (error || !data.session) throw error ?? new Error('The local learner session is missing.');
  const { data: language, error: languageError } = await client.rpc('create_learning_language', { p_language_tag: 'es' });
  if (languageError) throw languageError;
  const learningLanguageId = (language as { id: string }).id;
  for (const [expression, translation] of homeVocabulary) await captureEntry(client, learningLanguageId, expression, translation);
  const { data: library, error: libraryError } = await client.rpc('create_library', { p_answer_language_tag: 'en', p_learning_language_id: learningLanguageId, p_name: 'Travel' });
  if (libraryError) throw libraryError;
  const libraryId = (library as { id: string }).id;
  for (const [expression, translation] of travelWords) await captureEntry(client, learningLanguageId, expression, translation, libraryId);
  return { account, client, learningLanguageId, libraryId };
}

async function signIn(page: Page, account: { email: string; password: string }) {
  await page.goto('/auth/sign-in');
  await page.getByLabel('Email').fill(account.email);
  await page.getByLabel('Password').fill(account.password);
  await page.getByLabel('Password').press('Enter');
  await expect(page).toHaveURL('/');
}

function practiseLibrary(page: Page) {
  return page.getByRole('button', { name: 'Practise Library' });
}

function lessonQuestion(page: Page) {
  return page.getByRole('region', { name: 'Lesson question' });
}

function lessonIdFromUrl(page: Page) {
  const lessonId = new URL(page.url()).pathname.match(/\/lessons\/([0-9a-f-]{36})$/)?.[1];
  if (!lessonId) throw new Error('The Lesson runner URL is unavailable.');
  return lessonId;
}

async function openLibrary(page: Page, libraryId: string) {
  await page.goto(`/library?library=${libraryId}`);
  await expect(page.locator('summary').filter({ hasText: 'maleta' })).toBeVisible();
}

test.describe('web Library Lesson', () => {
  test('starts a Lesson drawn only from the practised Library and labels it', async ({ page }) => {
    const fixture = await seedTravelLibrary('library-lesson-start');
    await signIn(page, fixture.account);
    await openLibrary(page, fixture.libraryId);
    await expect(practiseLibrary(page)).toBeEnabled();
    await practiseLibrary(page).click();
    await expect(page).toHaveURL(/\/lessons\/[0-9a-f-]{36}$/);
    await expect(lessonQuestion(page)).toBeVisible();
    await expect(page.locator('.lesson-scope')).toHaveText('Library · Travel');

    const lessonId = lessonIdFromUrl(page);
    const { data: lesson, error: lessonError } = await fixture.client.from('lessons').select('library_id, collection_id').eq('id', lessonId).single();
    if (lessonError) throw lessonError;
    expect(lesson).toEqual({ library_id: fixture.libraryId, collection_id: null });

    const { data: questions, error: questionsError } = await fixture.client.from('lesson_questions').select('prompt, correct_answer, choices').eq('lesson_id', lessonId);
    if (questionsError) throw questionsError;
    const texts = (questions as Array<{ prompt: string; correct_answer: string; choices: string[] }>).flatMap((question) => [question.prompt, question.correct_answer, ...question.choices]);
    expect(texts.length).toBeGreaterThan(0);
    expect(texts.filter((text) => homeTexts.has(text))).toEqual([]);
  });

  test('keeps the Lesson in progress unchanged when the Library is renamed', async ({ page }) => {
    const fixture = await seedTravelLibrary('library-lesson-rename');
    await signIn(page, fixture.account);
    await openLibrary(page, fixture.libraryId);
    await practiseLibrary(page).click();
    await expect(lessonQuestion(page)).toBeVisible();
    const lessonId = lessonIdFromUrl(page);
    const prompt = await lessonQuestion(page).getByRole('heading', { level: 1 }).innerText();

    const { error } = await fixture.client.rpc('update_library', { p_library_id: fixture.libraryId, p_name: 'Holidays' });
    if (error) throw error;

    await page.reload();
    await expect(page).toHaveURL(`/lessons/${lessonId}`);
    await expect(lessonQuestion(page).getByRole('heading', { level: 1 })).toHaveText(prompt);
    await expect(page.locator('.lesson-scope')).toHaveText('Library · Holidays');
  });

  test('locks practice for a Library below the threshold', async ({ page }) => {
    const fixture = await seedTravelLibrary('library-lesson-locked', travelVocabulary.slice(0, 7));
    await signIn(page, fixture.account);
    await openLibrary(page, fixture.libraryId);
    await expect(practiseLibrary(page)).toHaveAttribute('aria-disabled', 'true');
    await practiseLibrary(page).focus();
    await expect(page.getByRole('tooltip')).toHaveText('Practice unlocks at 8 entries');
    await practiseLibrary(page).click({ force: true });
    await expect(page).toHaveURL(/\/library\?library=/);
  });

  test('disables Library practice while a Lesson is in progress', async ({ page }) => {
    const fixture = await seedTravelLibrary('library-lesson-busy');
    const { error } = await fixture.client.rpc('start_or_resume_vocabulary_lesson', { p_learning_language_id: fixture.learningLanguageId });
    if (error) throw error;
    await signIn(page, fixture.account);
    await openLibrary(page, fixture.libraryId);
    await expect(practiseLibrary(page)).toBeDisabled();
  });

  test('records a completed Library Lesson in History with its Library', async ({ page }) => {
    const fixture = await seedTravelLibrary('library-lesson-history');
    const { data, error } = await fixture.client.rpc('start_or_resume_vocabulary_lesson', { p_learning_language_id: fixture.learningLanguageId, p_library_id: fixture.libraryId });
    if (error) throw error;
    const lesson = data as { id: string; questions: Array<{ id: string; choices: string[] }> };
    for (const question of lesson.questions) {
      const { error: answerError } = await fixture.client.rpc('submit_lesson_answer', { p_lesson_id: lesson.id, p_question_id: question.id, p_selected_choice: question.choices[0] });
      if (answerError) throw answerError;
      const { error: continueError } = await fixture.client.rpc('continue_lesson_question', { p_lesson_id: lesson.id, p_question_id: question.id });
      if (continueError) throw continueError;
    }
    await signIn(page, fixture.account);
    await page.goto('/lessons/history');
    await expect(page.getByText('From the Library “Travel”')).toBeVisible();
  });

  test('keeps the Library toolbar free of horizontal overflow on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const fixture = await seedTravelLibrary('library-lesson-mobile');
    await signIn(page, fixture.account);
    await openLibrary(page, fixture.libraryId);
    await expect(practiseLibrary(page)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
  });
});
