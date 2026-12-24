import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { expect, test, type Page } from '@playwright/test';
import { grantThemeAccess } from './support/database';
import { selectLearningLanguage } from './support/language-switcher';
import { fileEntry, practiceStreaks, practiseCollection, seedCollection, defaultVocabulary, seedEntries as seedCapturedEntries } from './support/vocabulary-progress';

const supabaseUrl = process.env.LEXYNC_SUPABASE_URL ?? 'http://127.0.0.1:54321';
const supabasePublishableKey = process.env.LEXYNC_SUPABASE_PUBLISHABLE_KEY;

const vocabulary = [
  ['casa', 'house'],
  ['perro', 'dog'],
  ['nube', 'cloud'],
  ['libro', 'book'],
  ['mesa', 'table'],
  ['puerta', 'door'],
  ['agua', 'water'],
  ['camino', 'road'],
] as const;

function credentials(prefix: string) {
  return { email: `${prefix}-${Date.now()}-${crypto.randomUUID()}@example.test`, password: `Lexync-${crypto.randomUUID()}-test` };
}

async function registerLearner(prefix: string, languageTag = 'es') {
  if (!supabasePublishableKey) throw new Error('LEXYNC_SUPABASE_PUBLISHABLE_KEY is required.');
  const account = credentials(prefix);
  const client = createClient(supabaseUrl, supabasePublishableKey, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signUp({ email: account.email, password: account.password });
  if (error || !data.session || !data.user) throw error ?? new Error('The local learner session is missing.');
  const { data: language, error: languageError } = await client.rpc('create_learning_language', { p_language_tag: languageTag });
  if (languageError) throw languageError;
  return { account, client, learningLanguageId: (language as { id: string }).id, userId: data.user.id };
}

async function addLearningLanguage(client: SupabaseClient, languageTag: string) {
  const { data, error } = await client.rpc('create_learning_language', { p_language_tag: languageTag });
  if (error) throw error;
  return (data as { id: string }).id;
}

async function captureEntry(client: SupabaseClient, learningLanguageId: string, expression: string, translation: string) {
  const { error } = await client.rpc('capture_learning_language_entry', {
    p_answer_language_tag: 'en',
    p_create_new_sense: false,
    p_example: null,
    p_expression: expression,
    p_learning_language_id: learningLanguageId,
    p_sense_id: null,
    p_translation: translation,
  });
  if (error) throw error;
}

async function seedEntries(client: SupabaseClient, learningLanguageId: string, entries: ReadonlyArray<readonly [string, string]> = vocabulary) {
  for (const [expression, translation] of entries) await captureEntry(client, learningLanguageId, expression, translation);
}

async function signIn(page: Page, account: ReturnType<typeof credentials>) {
  await page.goto('/auth/sign-in');
  await page.getByLabel('Email').fill(account.email);
  await page.getByLabel('Password').fill(account.password);
  await page.getByLabel('Password').press('Enter');
  await expect(page).toHaveURL('/');
}

function plaque(page: Page) {
  return page.getByRole('region', { name: 'Vocabulary Progress' });
}

async function openLessonsHub(page: Page) {
  await page.goto('/lessons');
  await expect(plaque(page)).toBeVisible();
}

async function completeOneLesson(page: Page) {
  await page.goto('/lessons');
  await page.locator('[data-ui="lesson-tile-vocabulary"]').click();
  await expect(page).toHaveURL(/\/lessons\/[0-9a-f-]{36}$/);
  const question = page.getByRole('region', { name: 'Lesson question' });
  await expect(question).toBeVisible();
  const questionCount = await page.getByRole('main').getByRole('progressbar').first().evaluate((element) => (element as HTMLProgressElement).max);
  const complete = page.getByRole('heading', { name: 'Lesson complete', exact: true });
  for (let answered = 0; answered < questionCount && !(await complete.count()); answered += 1) {
    const choice = question.getByRole('radio').first();
    await expect(choice).toBeEnabled();
    await choice.check();
    await expect(page.getByRole('main').getByRole('status')).toContainText(/Correct|Not quite/);
    const advance = page.getByRole('main').getByRole('button', { name: 'Continue' });
    await expect(advance).toBeEnabled();
    await advance.click();
    await expect(complete.or(question.getByRole('radio').first())).toBeVisible();
  }
  await expect(complete).toBeVisible();
  return questionCount;
}

test.describe('Vocabulary Progress plaque', () => {
  test('sits on the Lessons hub above the tiles and nowhere else, and explains the Vocabulary Progress States', async ({ page }) => {
    const fixture = await registerLearner('progress-placement');
    await seedEntries(fixture.client, fixture.learningLanguageId);
    await signIn(page, fixture.account);
    await expect(page.locator('[data-ui="theme-composer"]')).toBeVisible();
    await expect(plaque(page)).toHaveCount(0);
    await openLessonsHub(page);
    const plaqueBox = await plaque(page).boundingBox();
    const tileBox = await page.locator('[data-ui="lesson-tile-new-theme"]').boundingBox();
    expect(plaqueBox && tileBox && plaqueBox.y + plaqueBox.height <= tileBox.y, 'the plaque must sit above the Lesson tiles').toBe(true);
    const trigger = plaque(page).getByRole('button', { name: 'About Vocabulary Progress States' });
    await trigger.click();
    const popover = page.getByRole('dialog', { name: 'Vocabulary Progress States' });
    await expect(popover).toContainText('Learned: answered correctly 5 times in a row, for every meaning. A wrong answer starts that meaning over.');
    await page.keyboard.press('Escape');
    await expect(popover).toBeHidden();
    await expect(page).toHaveURL('/lessons');
    for (const path of ['/lessons/dynamic', '/library', '/materials', '/progress']) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toBeAttached();
      await expect(page.locator('[data-ui="vocabulary-progress-plaque"]')).toHaveCount(0);
    }
  });

  test('reports Practice Progress, the learned count against the total, the in-practice count and a bar, and leads to the progress surface', async ({ page }) => {
    const fixture = await registerLearner('progress-plaque');
    await seedEntries(fixture.client, fixture.learningLanguageId);
    await signIn(page, fixture.account);
    await openLessonsHub(page);
    await expect(plaque(page)).toContainText('0% · 0 of 8 learned · 0 in practice');
    await expect(plaque(page).getByRole('progressbar', { name: 'Practice Progress' })).toHaveAttribute('max', '100');
    await expect(plaque(page).getByRole('progressbar', { name: 'Practice Progress' })).toHaveAttribute('value', '0');
    await plaque(page).getByRole('link', { name: 'Vocabulary Progress' }).click();
    await expect(page).toHaveURL('/progress');
  });

  test('fills the bar with partial Practice Streaks before any Vocabulary Entry is learned', async ({ page }) => {
    const fixture = await registerLearner('progress-partial');
    const entries = await seedCapturedEntries(fixture.client, fixture.learningLanguageId, defaultVocabulary);
    const practised = await seedCollection(fixture.client, fixture.learningLanguageId, 'Practised');
    for (const entry of entries.slice(0, 8)) await fileEntry(fixture.client, practised, entry.vocabularyEntryId);
    await practiseCollection(fixture.client, fixture.learningLanguageId, practised);
    const streaks = await practiceStreaks(fixture.client);
    expect(entries.slice(0, 8).map((entry) => streaks.get(entry.senseId)), 'every practised Sense must have a Practice Streak of one').toEqual([1, 1, 1, 1, 1, 1, 1, 1]);
    await signIn(page, fixture.account);
    await openLessonsHub(page);
    await expect(plaque(page)).toContainText('16% · 0 of 10 learned · 8 in practice');
    const bar = plaque(page).getByRole('progressbar', { name: 'Practice Progress' });
    await expect(bar).toHaveAttribute('value', '16');
    await expect(bar).toHaveAttribute('aria-valuetext', '16%');
  });

  test('counts every Vocabulary Entry practised in one Lesson as in practice and none of them as learned', async ({ page }) => {
    const fixture = await registerLearner('progress-practised');
    await seedEntries(fixture.client, fixture.learningLanguageId);
    await signIn(page, fixture.account);
    const questionCount = await completeOneLesson(page);
    expect(questionCount).toBeGreaterThan(0);
    await openLessonsHub(page);
    await expect(plaque(page)).toContainText(`0 of 8 learned · ${questionCount} in practice`);
  });

  test('renders for a Learner who has captured no words at all', async ({ page }) => {
    const fixture = await registerLearner('progress-empty');
    await signIn(page, fixture.account);
    await openLessonsHub(page);
    await expect(plaque(page)).toContainText('No words yet');
    await expect(plaque(page).getByRole('progressbar')).toHaveCount(0);
  });

  test('reports the figures of the Active Learning Language and follows a switch', async ({ page }) => {
    const fixture = await registerLearner('progress-language');
    await seedEntries(fixture.client, fixture.learningLanguageId);
    const secondLanguageId = await addLearningLanguage(fixture.client, 'fr');
    await captureEntry(fixture.client, secondLanguageId, 'maison', 'house');
    await signIn(page, fixture.account);
    await openLessonsHub(page);
    await selectLearningLanguage(page, fixture.learningLanguageId);
    await expect(plaque(page)).toContainText('0 of 8 learned');
    await selectLearningLanguage(page, secondLanguageId);
    await expect(plaque(page)).toContainText('0 of 1 learned');
  });
});

test.describe('Lessons hub entry from the front door', () => {
  test('offers a Vocabulary Lesson under the composer on the front door', async ({ page }) => {
    const fixture = await registerLearner('progress-front-door');
    await seedEntries(fixture.client, fixture.learningLanguageId);
    grantThemeAccess(fixture.userId);
    await signIn(page, fixture.account);
    const composer = page.getByRole('textbox', { name: 'What do you want to practise?' });
    await expect(composer).toBeVisible();
    const vocabularyLesson = page.getByRole('main').getByRole('link', { name: 'Start a Vocabulary Lesson' });
    await expect(vocabularyLesson).not.toHaveAttribute('aria-disabled', 'true');
    const composerBox = await composer.boundingBox();
    const vocabularyLessonBox = await vocabularyLesson.boundingBox();
    expect(composerBox && vocabularyLessonBox && vocabularyLessonBox.y >= composerBox.y + composerBox.height, 'the Vocabulary Lesson button must sit under the composer').toBe(true);
    await vocabularyLesson.click();
    await expect(page).toHaveURL(/\/lessons\/[0-9a-f-]{36}$/);
  });

  test('marks Lessons in the sidebar only on the Lessons hub and its subpaths', async ({ page }) => {
    const fixture = await registerLearner('progress-sidebar');
    await seedEntries(fixture.client, fixture.learningLanguageId);
    await signIn(page, fixture.account);
    const lessons = page.locator('[data-ui="task-navigation"]').getByRole('link', { name: 'Lessons', exact: true });
    await expect(page.locator('[data-ui="theme-composer"]')).toBeVisible();
    await expect(lessons).not.toHaveAttribute('aria-current', 'page');
    for (const path of ['/lessons', '/lessons/dynamic', '/lessons/history']) {
      await page.goto(path);
      await expect(lessons).toHaveAttribute('aria-current', 'page');
    }
    await page.goto('/library');
    await expect(lessons).not.toHaveAttribute('aria-current', 'page');
  });
});

test.describe('Vocabulary Progress States info', () => {
  test('explains each Vocabulary Progress State from the Lessons hub and closes on Escape or an outside click', async ({ page }) => {
    const fixture = await registerLearner('progress-states-info');
    await seedEntries(fixture.client, fixture.learningLanguageId, vocabulary.slice(0, 1));
    await signIn(page, fixture.account);
    await page.goto('/lessons');
    const trigger = plaque(page).getByRole('button', { name: 'About Vocabulary Progress States' });
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
    await trigger.focus();
    await page.keyboard.press('Enter');
    const popover = page.getByRole('dialog', { name: 'Vocabulary Progress States' });
    await expect(popover).toBeVisible();
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');
    await expect(popover).toContainText('New: not practised yet.');
    await expect(popover).toContainText('In practice: answered at least once but not learned yet.');
    await expect(popover).toContainText('Learned: answered correctly 5 times in a row, for every meaning. A wrong answer starts that meaning over.');
    await page.keyboard.press('Escape');
    await expect(popover).toBeHidden();
    await expect(trigger).toBeFocused();
    await trigger.click();
    await expect(popover).toBeVisible();
    await page.locator('#app-heading').click();
    await expect(popover).toBeHidden();
  });
});
