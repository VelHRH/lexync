import { createClient } from '@supabase/supabase-js';
import { expect, test, type Page } from '@playwright/test';
import { defaultVocabulary, fileEntry, LEARNED_PRACTICE_STREAK, practiseCollection, seedCollection, seedEntries } from './support/vocabulary-progress';

const supabaseUrl = process.env.LEXYNC_SUPABASE_URL ?? 'http://127.0.0.1:54321';
const supabasePublishableKey = process.env.LEXYNC_SUPABASE_PUBLISHABLE_KEY;

const notEnoughWords = 'There are not enough words for a Lesson of at least 8 questions. Add more words, or include Learned words in Settings.';

function credentials(prefix: string) {
  return { email: `${prefix}-${Date.now()}-${crypto.randomUUID()}@example.test`, password: `Lexync-${crypto.randomUUID()}-test` };
}

async function seedMostlyLearnedLearner(prefix: string) {
  if (!supabasePublishableKey) throw new Error('LEXYNC_SUPABASE_PUBLISHABLE_KEY is required.');
  const account = credentials(prefix);
  const client = createClient(supabaseUrl, supabasePublishableKey, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signUp({ email: account.email, password: account.password });
  if (error || !data.session) throw error ?? new Error('The local learner session is missing.');
  const { data: language, error: languageError } = await client.rpc('create_learning_language', { p_language_tag: 'es' });
  if (languageError) throw languageError;
  const learningLanguageId = (language as { id: string }).id;
  const entries = await seedEntries(client, learningLanguageId, defaultVocabulary.slice(0, 8));
  const collectionId = await seedCollection(client, learningLanguageId, 'Mastered');
  for (const entry of entries) await fileEntry(client, collectionId, entry.vocabularyEntryId);
  for (let round = 0; round < LEARNED_PRACTICE_STREAK; round += 1) await practiseCollection(client, learningLanguageId, collectionId);
  await seedEntries(client, learningLanguageId, defaultVocabulary.slice(8));
  return { account };
}

async function signIn(page: Page, account: { email: string; password: string }) {
  await page.goto('/auth/sign-in');
  await page.getByLabel('Email').fill(account.email);
  await page.getByLabel('Password').fill(account.password);
  await page.getByLabel('Password').press('Enter');
  await expect(page).toHaveURL('/');
}

function vocabularyTile(page: Page) {
  return page.locator('[data-ui="lesson-tile-vocabulary"]');
}

function learnedSwitch(page: Page) {
  return page.getByRole('switch', { name: 'Include Learned words in Lessons' });
}

test.describe('web Include Learned words setting', () => {
  test('excluding Learned words refuses a Lesson without enough other words and says why', async ({ page }) => {
    const fixture = await seedMostlyLearnedLearner('include-learned-words');
    await signIn(page, fixture.account);

    await page.goto('/lessons');
    await expect(vocabularyTile(page)).toContainText('10 Senses ready');

    await page.goto('/settings');
    await expect(learnedSwitch(page)).toHaveAttribute('aria-checked', 'true');
    await learnedSwitch(page).click();
    await expect(learnedSwitch(page)).toHaveAttribute('aria-checked', 'false');
    await expect(page.locator('[data-ui="toast"]').filter({ hasText: 'Lessons now skip Learned words.' })).toBeVisible();

    await page.reload();
    await expect(learnedSwitch(page)).toHaveAttribute('aria-checked', 'false');

    await page.goto('/lessons');
    await expect(vocabularyTile(page)).toContainText('Not enough words for a Lesson of at least 8 questions');
    await expect(vocabularyTile(page)).toHaveAttribute('aria-disabled', 'true');

    await page.goto('/lessons/vocabulary');
    await expect(page.locator('.lesson-error')).toContainText(notEnoughWords);

    await page.goto('/settings');
    await learnedSwitch(page).click();
    await expect(learnedSwitch(page)).toHaveAttribute('aria-checked', 'true');

    await page.goto('/lessons');
    await expect(vocabularyTile(page)).toContainText('10 Senses ready');
  });
});
