import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { recordActiveDays } from './support/database';
import { captureEntry, seedCollection, fileEntry } from './support/vocabulary-progress';

const supabaseUrl = process.env.LEXYNC_SUPABASE_URL ?? 'http://127.0.0.1:54321';
const supabasePublishableKey = process.env.LEXYNC_SUPABASE_PUBLISHABLE_KEY;

test.use({ timezoneId: 'UTC' });

function credentials(prefix: string) {
  return { email: `${prefix}-${Date.now()}-${crypto.randomUUID()}@example.test`, password: `Lexync-${crypto.randomUUID()}-test` };
}

async function registerLearner(prefix: string, languageTags: string[]) {
  if (!supabasePublishableKey) throw new Error('LEXYNC_SUPABASE_PUBLISHABLE_KEY is required.');
  const account = credentials(prefix);
  const client = createClient(supabaseUrl, supabasePublishableKey, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signUp({ email: account.email, password: account.password });
  if (error || !data.session || !data.user) throw error ?? new Error('The local learner session is missing.');
  const languageIds: Record<string, string> = {};
  for (const tag of languageTags) {
    const { data: language, error: languageError } = await client.rpc('create_learning_language', { p_language_tag: tag });
    if (languageError) throw languageError;
    languageIds[tag] = (language as { id: string }).id;
  }
  return { account, client, learnerId: data.user.id, languageIds };
}

async function captureInAnswerLanguage(client: SupabaseClient, learningLanguageId: string, expression: string, translation: string, answerLanguageTag: string) {
  const { error } = await client.rpc('capture_learning_language_entry', {
    p_answer_language_tag: answerLanguageTag,
    p_create_new_sense: false,
    p_example: null,
    p_expression: expression,
    p_learning_language_id: learningLanguageId,
    p_sense_id: null,
    p_translation: translation,
  });
  if (error) throw error;
}

async function answerFirstQuestion(client: SupabaseClient, learningLanguageId: string) {
  const { data: lesson, error } = await client.rpc('start_or_resume_vocabulary_lesson', { p_learning_language_id: learningLanguageId });
  if (error) throw error;
  const lessonId = (lesson as { id: string }).id;
  const { data: questions, error: questionError } = await client.from('lesson_questions').select('id,correct_answer').eq('lesson_id', lessonId).order('ordinal').limit(1);
  if (questionError) throw questionError;
  const [question] = (questions ?? []) as Array<{ id: string; correct_answer: string }>;
  const { error: submitError } = await client.rpc('submit_lesson_answer', { p_lesson_id: lessonId, p_question_id: question.id, p_selected_choice: question.correct_answer });
  if (submitError) throw submitError;
}

function utcDate(daysAgo: number) {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() - daysAgo);
  return date.toISOString().slice(0, 10);
}

async function signIn(page: Page, account: ReturnType<typeof credentials>) {
  await page.goto('/auth/sign-in');
  await page.getByLabel('Email').fill(account.email);
  await page.getByLabel('Password').fill(account.password);
  await page.getByLabel('Password').press('Enter');
  await expect(page).toHaveURL('/');
}

function languageSummary(page: Page, name: string): Locator {
  return page.locator('[data-ui="profile-language"]').filter({ has: page.getByRole('heading', { name, exact: true }) });
}

async function expectTally(summary: Locator, label: string, count: number) {
  await expect(summary.locator('.progress-tallies > div').filter({ has: summary.page().getByText(label, { exact: true }) }).locator('dd')).toHaveText(String(count));
}

test.describe('Profile on web', () => {
  test('shows the Daily Streak, the Longest Daily Streak and the statistics of every Learning Language', async ({ page }) => {
    const fixture = await registerLearner('profile-statistics', ['es', 'it']);
    const spanish = fixture.languageIds.es;
    await captureEntry(fixture.client, spanish, 'casa', 'house');
    await captureEntry(fixture.client, spanish, 'perro', 'dog');
    await captureEntry(fixture.client, spanish, 'nube', 'cloud');
    await captureInAnswerLanguage(fixture.client, spanish, 'libro', 'livre', 'fr');
    const collectionId = await seedCollection(fixture.client, spanish, 'Home');
    const { data: entries } = await fixture.client.from('learning_vocabulary_entries').select('id').eq('learning_language_id', spanish).limit(1);
    await fileEntry(fixture.client, collectionId, (entries as Array<{ id: string }>)[0].id);
    await answerFirstQuestion(fixture.client, spanish);
    recordActiveDays(fixture.learnerId, [30, 29, 28, 27, 26, 1, 0].map(utcDate));

    await signIn(page, fixture.account);
    await page.goto('/profile');

    const streak = page.getByRole('region', { name: 'Daily Streak' });
    await expect(streak.locator('[data-ui="profile-current-streak"]')).toContainText('2 days');
    await expect(streak.locator('[data-ui="profile-current-streak"]')).toContainText('Extended today');
    await expect(streak.locator('[data-ui="profile-longest-streak"]')).toContainText('5 days');

    const spanishSummary = languageSummary(page, 'Spanish');
    await expect(spanishSummary).toContainText('Active');
    await expect(spanishSummary.locator('[data-ui="profile-answer-languages"]')).toHaveText('English, French');
    await expect(spanishSummary).toContainText('4 Vocabulary Entries');
    await expect(spanishSummary).toContainText('1 Collection');
    await expectTally(spanishSummary, 'Learned', 0);
    await expectTally(spanishSummary, 'In practice', 1);
    await expectTally(spanishSummary, 'New', 3);

    const italianSummary = languageSummary(page, 'Italian');
    await expect(italianSummary).toContainText('0 Vocabulary Entries');
    await expect(italianSummary).toContainText('0 Collections');
    await expect(italianSummary).toContainText('No vocabulary yet');
    await expect(italianSummary.locator('.progress-tallies')).toHaveCount(0);
  });

  test('offers sensible empty states to a Learner without vocabulary or Active Days', async ({ page }) => {
    const fixture = await registerLearner('profile-empty', ['es']);
    await signIn(page, fixture.account);
    await page.goto('/profile');

    const streak = page.getByRole('region', { name: 'Daily Streak' });
    await expect(streak.locator('[data-ui="profile-current-streak"]')).toContainText('0 days');
    await expect(streak).toContainText('Finish a Lesson');
    await expect(streak.locator('[data-ui="profile-longest-streak"]')).toContainText('0 days');

    const spanishSummary = languageSummary(page, 'Spanish');
    await expect(spanishSummary.locator('[data-ui="profile-answer-languages"]')).toHaveText('None yet');
    await expect(spanishSummary).toContainText('No vocabulary yet');
    await expect(spanishSummary.getByRole('link', { name: 'Open your Library' })).toBeVisible();
  });

  test('keeps account details and Appearance in Settings rather than on the profile', async ({ page }) => {
    const fixture = await registerLearner('profile-settings', ['es']);
    await signIn(page, fixture.account);
    await page.goto('/profile');

    const content = page.locator('.app-content');
    await expect(page.getByRole('region', { name: 'Daily Streak' })).toBeVisible();
    await expect(content).not.toContainText(fixture.account.email);
    await expect(content.getByRole('button', { name: 'Sign out' })).toHaveCount(0);
    await expect(content.getByRole('heading', { name: 'Appearance' })).toHaveCount(0);

    await content.getByRole('link', { name: 'Settings' }).click();
    await expect(page).toHaveURL('/settings');
    await expect(content.getByText(fixture.account.email)).toBeVisible();
    await expect(content.getByRole('heading', { name: 'Appearance' })).toBeVisible();
    await content.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL('/');
  });
});
