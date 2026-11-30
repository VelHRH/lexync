import { createClient } from '@supabase/supabase-js';
import { expect, test, type Page } from '@playwright/test';

const supabaseUrl = process.env.LEXYNC_SUPABASE_URL ?? 'http://127.0.0.1:54321';
const supabasePublishableKey = process.env.LEXYNC_SUPABASE_PUBLISHABLE_KEY;

function credentials(prefix: string) {
  return {
    email: `${prefix}-${Date.now()}-${crypto.randomUUID()}@example.test`,
    password: `Lexync-${crypto.randomUUID()}-test`,
  };
}

async function register(account: ReturnType<typeof credentials>) {
  if (!supabasePublishableKey) throw new Error('LEXYNC_SUPABASE_PUBLISHABLE_KEY is required.');
  const client = createClient(supabaseUrl, supabasePublishableKey, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signUp({ email: account.email, password: account.password });
  if (error || !data.session) throw error ?? new Error('The local learner session is missing.');
  const pair = await client.rpc('create_study_pair', { p_reference_language_tag: 'en', p_target_language_tag: 'es' });
  if (pair.error) throw pair.error;
  const { data: languages, error: languageError } = await client.from('learning_languages').select('id,language_tag');
  if (languageError || !languages) throw languageError ?? new Error('The Learning Language fixture is missing.');
  const spanish = languages.find((language) => language.language_tag === 'es');
  if (!spanish) throw new Error('The es Learning Language fixture is missing.');
  return { client, pairId: (pair.data as { id: string }).id, languageId: spanish.id as string };
}

type Learner = Awaited<ReturnType<typeof register>>;

async function seedEntry(learner: Learner, expression: string, translation: string) {
  const { error } = await learner.client.rpc('capture_manual_entry', { p_example: '', p_expression: expression, p_study_pair_id: learner.pairId, p_translation: translation });
  if (error) throw error;
  const { data, error: readError } = await learner.client.from('vocabulary_entries').select('learning_vocabulary_entry_id').eq('expression', expression).single();
  if (readError || !data) throw readError ?? new Error(`The ${expression} fixture is missing.`);
  return data.learning_vocabulary_entry_id as string;
}

async function fileIntoNewCollection(learner: Learner, name: string, learningVocabularyEntryIds: string[]) {
  const { data, error } = await learner.client.rpc('create_collection', { p_learning_language_id: learner.languageId, p_name: name });
  if (error) throw error;
  for (const learningVocabularyEntryId of learningVocabularyEntryIds) {
    const membership = await learner.client.rpc('add_collection_membership', { p_collection_id: (data as { id: string }).id, p_learning_vocabulary_entry_id: learningVocabularyEntryId });
    if (membership.error) throw membership.error;
  }
}

async function signIn(page: Page, account: ReturnType<typeof credentials>) {
  await page.goto('/auth/sign-in');
  await page.getByLabel('Email').fill(account.email);
  await page.getByLabel('Password').fill(account.password);
  await page.getByLabel('Password').press('Enter');
  await expect(page).toHaveURL('/');
}

function holdRpc(page: Page, name: string) {
  let release: () => void = () => {};
  const released = new Promise<void>((resolve) => { release = resolve; });
  const requested = page.waitForRequest(`**/rest/v1/rpc/${name}`);
  const responded = page.waitForResponse(`**/rest/v1/rpc/${name}`);
  responded.catch(() => {});
  void page.route(`**/rest/v1/rpc/${name}`, async (route) => {
    await released;
    return route.continue();
  }, { times: 1 });
  return {
    requested,
    succeed: async () => {
      release();
      await responded;
    },
  };
}

function expressions(page: Page) {
  return page.locator('summary h3');
}

async function chooseScope(page: Page, name: string | RegExp) {
  const shelf = page.locator('[data-ui="collection-shelf"]');
  const card = shelf.getByRole('button', { name });
  if (await card.count() === 0) {
    await shelf.getByRole('button', { name: /^All collections \(\d+\)$/ }).click();
    const dialog = page.getByRole('dialog', { name: 'All collections' });
    await dialog.getByRole('button', { name }).first().click();
    await expect(dialog).toBeHidden();
  } else {
    await card.click();
  }
  await expect(shelf.getByRole('button', { name })).toHaveAttribute('aria-pressed', 'true');
}

test.describe('Library order', () => {
  test('lists Vocabulary Entries newest first in every view', async ({ page }) => {
    const account = credentials('web-library-order');
    const learner = await register(account);
    const hola = await seedEntry(learner, 'hola', 'hello');
    await seedEntry(learner, 'gato', 'cat');
    const casa = await seedEntry(learner, 'casa', 'house');
    await seedEntry(learner, 'perro', 'dog');
    await fileIntoNewCollection(learner, 'Travel', [hola, casa]);

    await signIn(page, account);
    await page.goto('/library');
    await expect(expressions(page)).toHaveText(['perro', 'casa', 'gato', 'hola']);

    await chooseScope(page, /^Travel/);
    await expect(expressions(page)).toHaveText(['casa', 'hola']);

    await chooseScope(page, /^Not in a Collection/);
    await expect(expressions(page)).toHaveText(['perro', 'gato']);
  });

  test('shows a word captured from the capture dialog at the top before and after the server confirms it', async ({ page }) => {
    const account = credentials('web-library-order-capture');
    const learner = await register(account);
    await seedEntry(learner, 'hola', 'hello');
    await seedEntry(learner, 'gato', 'cat');

    await signIn(page, account);
    await page.goto('/library');
    await expect(expressions(page)).toHaveText(['gato', 'hola']);

    const saved = holdRpc(page, 'capture_learning_language_entry');
    await page.getByRole('button', { name: 'Add vocabulary' }).click();
    await page.getByLabel('Expression').fill('descubrir');
    await page.getByLabel('Answer Language').fill('en');
    await page.getByLabel('Translation', { exact: true }).fill('to discover');
    await page.getByRole('button', { name: 'Save Vocabulary Entry' }).click();
    await saved.requested;
    await expect(page.getByLabel('Expression')).toHaveCount(0);
    await expect(expressions(page)).toHaveText(['descubrir', 'gato', 'hola']);

    await saved.succeed();
    await expect(page.locator('[data-ui="toast"]').filter({ hasText: 'Saved “descubrir” to your vocabulary.' })).toBeVisible();
    await expect(expressions(page)).toHaveText(['descubrir', 'gato', 'hola']);

    await page.reload();
    await expect(expressions(page)).toHaveText(['descubrir', 'gato', 'hola']);
  });
});
