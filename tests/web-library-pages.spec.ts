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

async function seedEntries(learner: Learner, count: number) {
  const ids = new Map<string, string>();
  for (let number = 1; number <= count; number += 1) {
    const expression = `palabra${String(number).padStart(2, '0')}`;
    ids.set(expression, await seedEntry(learner, expression, `word ${number}`));
  }
  return ids;
}

async function signIn(page: Page, account: ReturnType<typeof credentials>) {
  await page.goto('/auth/sign-in');
  await page.getByLabel('Email').fill(account.email);
  await page.getByLabel('Password').fill(account.password);
  await page.getByLabel('Password').press('Enter');
  await expect(page).toHaveURL('/');
}

function expressions(page: Page) {
  return page.locator('summary h3');
}

function loadMore(page: Page) {
  return page.locator('[data-ui="library-load-more"]');
}

function newest(from: number, to: number) {
  return Array.from({ length: from - to + 1 }, (_, index) => `palabra${String(from - index).padStart(2, '0')}`);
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

test.describe('Library pages', () => {
  test('loads 50 Vocabulary Entries at a time and loads more as the Learner scrolls', async ({ page }) => {
    const account = credentials('web-library-pages');
    const learner = await register(account);
    await seedEntries(learner, 55);

    await signIn(page, account);
    await page.goto('/library');
    await expect(expressions(page)).toHaveText(newest(55, 6));
    await expect(page.getByText('55 expressions', { exact: true })).toBeVisible();

    await expect(page.getByRole('button', { name: 'Show more' })).toHaveCount(0);

    await expressions(page).last().scrollIntoViewIfNeeded();
    await expect(expressions(page)).toHaveText(newest(55, 1));
    await expect(loadMore(page)).toHaveCount(0);
    await expect(page.getByText('55 expressions', { exact: true })).toBeVisible();
  });

  test('searches and filters every Vocabulary Entry on the server', async ({ page }) => {
    const account = credentials('web-library-pages-filters');
    const learner = await register(account);
    const ids = await seedEntries(learner, 55);
    await fileIntoNewCollection(learner, 'Travel', [ids.get('palabra01')!, ids.get('palabra02')!]);

    await signIn(page, account);
    await page.goto('/library');
    await expect(expressions(page)).toHaveCount(50);

    const search = page.getByRole('searchbox');
    await search.fill('palabra02');
    await expect(expressions(page)).toHaveText(['palabra02']);
    await expect(page.getByText('1 shown')).toBeVisible();

    await search.fill('word 3');
    await expect(expressions(page)).toHaveText([...newest(39, 30), 'palabra03']);
    await expect(page.getByText('11 shown')).toBeVisible();
    await expect(loadMore(page)).toHaveCount(0);

    await search.fill('');
    await expect(expressions(page)).toHaveCount(50);

    await chooseScope(page, /^Travel/);
    await expect(expressions(page)).toHaveText(['palabra02', 'palabra01']);

    await chooseScope(page, /^Not in a Collection/);
    await expect(page.getByText('53 shown')).toBeVisible();
    await expect(expressions(page)).toHaveText(newest(55, 6));
    await expressions(page).last().scrollIntoViewIfNeeded();
    await expect(expressions(page)).toHaveText(newest(55, 3));
    await expect(loadMore(page)).toHaveCount(0);
  });
});
