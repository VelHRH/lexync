import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { expect, test, type Page } from '@playwright/test';

const supabaseUrl = process.env.LEXYNC_SUPABASE_URL ?? 'http://127.0.0.1:54321';
const supabasePublishableKey = process.env.LEXYNC_SUPABASE_PUBLISHABLE_KEY;

type Account = { email: string; password: string; username: string };

function credentials(): Account {
  return {
    email: `web-library-publishing-${Date.now()}-${crypto.randomUUID()}@example.test`,
    password: `Lexync-${crypto.randomUUID()}-test`,
    username: `fox_${crypto.randomUUID().slice(0, 8)}`,
  };
}

async function register(account: Account) {
  if (!supabasePublishableKey) throw new Error('LEXYNC_SUPABASE_PUBLISHABLE_KEY is required.');
  const client = createClient(supabaseUrl, supabasePublishableKey, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signUp({ email: account.email, password: account.password, options: { data: { username: account.username } } });
  if (error || !data.session) throw error ?? new Error('The local learner session is missing.');
  const created = await client.rpc('create_learning_language', { p_language_tag: 'es' });
  if (created.error) throw created.error;
  const { data: language, error: languageError } = await client.from('learning_languages').select('id').eq('language_tag', 'es').single();
  if (languageError || !language) throw languageError ?? new Error('The Learning Language fixture is missing.');
  return { client, learningLanguageId: language.id as string };
}

async function capture(client: SupabaseClient, learningLanguageId: string, expression: string, translation: string) {
  const { error } = await client.rpc('capture_learning_language_entry', {
    p_answer_language_tag: 'en',
    p_expression: expression,
    p_learning_language_id: learningLanguageId,
    p_translation: translation,
  });
  if (error) throw error;
}

async function rpc(client: SupabaseClient, name: string, parameters: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await client.rpc(name, parameters);
  if (error) throw error;
  return data;
}

async function onlyLibraryId(client: SupabaseClient) {
  const { data, error } = await client.from('libraries').select('id').single();
  if (error || !data) throw error ?? new Error('The Library fixture is missing.');
  return data.id as string;
}

async function moveWord(client: SupabaseClient, expression: string, libraryId: string) {
  const { data, error } = await client.from('learning_vocabulary_entries').select('id').eq('expression', expression).single();
  if (error || !data) throw error ?? new Error('The Vocabulary Entry fixture is missing.');
  await rpc(client, 'move_vocabulary_entry_to_library', { p_learning_vocabulary_entry_id: data.id, p_library_id: libraryId });
}

async function signIn(page: Page, account: Account) {
  await page.goto('/auth/sign-in');
  await page.getByLabel('Email').fill(account.email);
  await page.getByLabel('Password').fill(account.password);
  await page.getByLabel('Password').press('Enter');
  await expect(page).toHaveURL('/');
}

function libraryMeta(page: Page) {
  return page.locator('[data-ui="library-meta"]');
}

function librarySwitcher(page: Page) {
  return page.locator('[data-ui="library-switcher"]').getByRole('button', { name: /^Library / });
}

async function chooseLibraryAction(page: Page, action: string) {
  await page.getByRole('button', { name: 'Library actions' }).click();
  await page.getByRole('menuitem', { name: action }).click();
}

test('a Learner publishes a Library under their username and unpublishes it', async ({ page }) => {
  const account = credentials();
  const { client, learningLanguageId } = await register(account);
  for (let index = 1; index <= 9; index += 1) await capture(client, learningLanguageId, `palabra${index}`, `word ${index}`);

  await signIn(page, account);
  await page.goto('/library');
  await expect(librarySwitcher(page)).toContainText('My Library');

  await chooseLibraryAction(page, 'Publish Library');
  const dialog = page.getByRole('dialog', { name: 'Publish “My Library”' });
  await expect(dialog.getByRole('list', { name: 'Shared when published' })).toContainText('Senses with Translations in English');
  await expect(dialog.getByRole('list', { name: 'Shared when published' })).toContainText('Audio Clips');
  await expect(dialog.getByRole('list', { name: 'Never shared' })).not.toContainText('Audio Clips');
  await expect(dialog.getByRole('list', { name: 'Never shared' })).toContainText('Translations in other Answer Languages');
  await expect(dialog).toContainText('needs at least 10 Vocabulary Entries');
  await expect(dialog).toContainText('Add 1 more');
  await expect(dialog.getByRole('button', { name: 'Publish Library' })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();

  await capture(client, learningLanguageId, 'palabra10', 'word 10');
  await page.reload();
  await expect(libraryMeta(page)).toContainText('10 expressions');

  await chooseLibraryAction(page, 'Publish Library');
  await expect(dialog).not.toContainText('needs at least 10 Vocabulary Entries');
  await expect(dialog.getByRole('button', { name: 'Publish Library' })).toBeEnabled();
  await expect(dialog).not.toContainText('Not shared from this Library');
  await expect(dialog).not.toContainText(account.email);
  await expect(dialog).toContainText(`Published by @${account.username}`);
  await expect(dialog.getByRole('textbox')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Publish Library' }).click();

  await expect(dialog).toBeHidden();
  await expect(libraryMeta(page)).toContainText('Published');
  await page.reload();
  await expect(libraryMeta(page)).toContainText('Published');

  await chooseLibraryAction(page, 'Unpublish Library');
  await expect(libraryMeta(page)).not.toContainText('Published');
  await page.reload();
  await expect(libraryMeta(page)).not.toContainText('Published');

  await chooseLibraryAction(page, 'Publish Library');
  await expect(dialog).toContainText(`@${account.username}`);
  await dialog.getByRole('button', { name: 'Publish Library' }).click();
  await expect(dialog).toBeHidden();
  await expect(libraryMeta(page)).toContainText('Published');
});

test('the publish dialog fits a phone-sized screen', async ({ page }) => {
  const account = credentials();
  const { client, learningLanguageId } = await register(account);
  await capture(client, learningLanguageId, 'casa', 'house');

  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, account);
  await page.goto('/library');

  await chooseLibraryAction(page, 'Publish Library');
  await expect(page.getByRole('dialog', { name: 'Publish “My Library”' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
});

test('the publish dialog says what stays out, and another Learner sees neither lyric lines nor copied words', async ({ browser, page }) => {
  const source = await register(credentials());
  for (let index = 1; index <= 10; index += 1) await capture(source.client, source.learningLanguageId, `copia${index}`, `copy ${index}`);
  const sourceLibraryId = await onlyLibraryId(source.client);
  await rpc(source.client, 'publish_library', { p_library_id: sourceLibraryId });

  const account = credentials();
  const { client, learningLanguageId } = await register(account);
  const name = `Mixed ${crypto.randomUUID().slice(0, 8)}`;
  for (let index = 1; index <= 8; index += 1) await capture(client, learningLanguageId, `palabra${index}`, `word ${index}`);
  const libraryId = await onlyLibraryId(client);
  await rpc(client, 'update_library', { p_library_id: libraryId, p_name: name, p_description: null });
  await rpc(client, 'add_published_library', { p_library_id: sourceLibraryId });
  const theme = await rpc(client, 'create_theme', {
    p_learning_language_id: learningLanguageId,
    p_description: 'The songs of Primera',
    p_name: 'Primera',
    p_source_kind: 'music_artist',
    p_source: { artist: { id: 'primera', name: 'Primera' }, tracks: [{ id: '1', name: 'Marea', album: 'Mar' }], previousArtists: [] },
    p_source_position: { step: 1, trackIndex: 0, track: 'Marea', album: 'Mar', line: 8, next: null },
    p_entries: ['noche', 'luna', 'calle', 'fuego', 'viento', 'cielo', 'sombra', 'beso'].map((expression) => ({ expression, translation: `${expression} in English`, example: `La ${expression} suena.`, exampleTranslation: `The ${expression} sounds.`, song: 'Marea' })),
  }) as { lesson: { id: string } };
  await rpc(client, 'discard_lesson', { p_lesson_id: theme.lesson.id });
  for (const expression of ['copia1', 'copia2', 'noche']) await moveWord(client, expression, libraryId);

  await signIn(page, account);
  await page.goto('/library');
  await librarySwitcher(page).click();
  await page.getByRole('option', { name: new RegExp(name) }).click();
  await chooseLibraryAction(page, 'Publish Library');
  const dialog = page.getByRole('dialog', { name: `Publish “${name}”` });
  const withheld = dialog.getByRole('list', { name: 'Not shared from this Library' });
  await expect(withheld.getByRole('listitem')).toHaveText(['2 Vocabulary Entries that came from another Learner’s Library', '1 Example that quotes song lyrics']);
  await expect(dialog).toContainText(`“${name}” would share 9 of 11. Add 1 more to publish it.`);
  await expect(dialog.getByRole('button', { name: 'Publish Library' })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  await moveWord(client, 'luna', libraryId);
  await chooseLibraryAction(page, 'Publish Library');
  await expect(withheld).toContainText('2 Examples that quote song lyrics');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(withheld).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
  await dialog.getByRole('button', { name: 'Publish Library' }).click();
  await expect(dialog).toBeHidden();

  const reader = credentials();
  await register(reader);
  const readerPage = await (await browser.newContext()).newPage();
  await signIn(readerPage, reader);
  await readerPage.goto('/catalogue');
  await readerPage.getByRole('searchbox', { name: 'Search Library names' }).fill(name);
  const row = readerPage.getByRole('listitem').filter({ hasText: name });
  await expect(row).toContainText('10 entries');
  await row.getByRole('button', { name: `Preview ${name}` }).click();
  const entries = readerPage.getByRole('dialog', { name }).getByRole('list', { name: 'Vocabulary Entries' });
  await expect(entries.getByRole('listitem')).toHaveCount(10);
  await expect(entries).toContainText('noche in English');
  await expect(entries).not.toContainText('suena');
  await expect(entries).not.toContainText('sounds');
  await expect(entries).not.toContainText('copia');
});
