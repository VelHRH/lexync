import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { expect, test, type Locator, type Page } from '@playwright/test';

const supabaseUrl = process.env.LEXYNC_SUPABASE_URL ?? 'http://127.0.0.1:54321';
const supabasePublishableKey = process.env.LEXYNC_SUPABASE_PUBLISHABLE_KEY;

type Learner = { account: { email: string; password: string }; client: SupabaseClient; learningLanguageId: string; homeId: string };

async function register(): Promise<Learner> {
  if (!supabasePublishableKey) throw new Error('LEXYNC_SUPABASE_PUBLISHABLE_KEY is required.');
  const account = {
    email: `web-library-selection-${Date.now()}-${crypto.randomUUID()}@example.test`,
    password: `Lexync-${crypto.randomUUID()}-test`,
  };
  const client = createClient(supabaseUrl, supabasePublishableKey, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signUp(account);
  if (error || !data.session) throw error ?? new Error('The local learner session is missing.');
  const created = await client.rpc('create_learning_language', { p_language_tag: 'es' });
  if (created.error) throw created.error;
  const { data: language, error: languageError } = await client.from('learning_languages').select('id').eq('language_tag', 'es').single();
  if (languageError || !language) throw languageError ?? new Error('The Learning Language fixture is missing.');
  const learningLanguageId = language.id as string;
  return { account, client, learningLanguageId, homeId: await createLibrary(client, learningLanguageId, 'Home') };
}

async function createLibrary(client: SupabaseClient, learningLanguageId: string, name: string) {
  const { data, error } = await client.rpc('create_library', { p_answer_language_tag: 'en', p_learning_language_id: learningLanguageId, p_name: name });
  if (error) throw error;
  return (data as { id: string }).id;
}

async function capture({ client, learningLanguageId }: Learner, libraryId: string, words: string[]) {
  for (const word of words) {
    const { error } = await client.rpc('capture_learning_language_entry', {
      p_answer_language_tag: 'en',
      p_expression: word,
      p_learning_language_id: learningLanguageId,
      p_library_id: libraryId,
      p_translation: `${word} meaning`,
    });
    if (error) throw error;
  }
}

async function captureMany(learner: Learner, libraryId: string, words: string[]) {
  const lanes = Array.from({ length: 12 }, (_, lane) => words.filter((_, index) => index % 12 === lane));
  await Promise.all(lanes.map((lane) => capture(learner, libraryId, lane)));
}

async function wordsIn({ client }: Learner, libraryId: string) {
  const { data, error } = await client.from('learning_vocabulary_entries').select('expression').eq('library_id', libraryId).order('expression');
  if (error) throw error;
  return data.map((item) => item.expression as string);
}

async function openLibrary(page: Page, learner: Learner) {
  await page.goto('/auth/sign-in');
  await page.getByLabel('Email').fill(learner.account.email);
  await page.getByLabel('Password').fill(learner.account.password);
  await page.getByLabel('Password').press('Enter');
  await expect(page).toHaveURL('/');
  await page.goto(`/library?library=${learner.homeId}`);
  await expect(librarySwitcher(page)).toContainText('Home');
}

function librarySwitcher(page: Page) {
  return page.locator('[data-ui="library-switcher"]').getByRole('button', { name: /^Library / });
}

async function switchLibrary(page: Page, name: string) {
  await librarySwitcher(page).click();
  await page.getByRole('listbox', { name: 'Libraries' }).getByRole('option', { name: new RegExp(name) }).click();
  await expect(librarySwitcher(page)).toContainText(name);
}

function selectionBar(page: Page) {
  return page.getByRole('group', { name: 'Vocabulary Entry selection' });
}

function preview(dialog: Locator) {
  return dialog.locator('.transfer-preview');
}

function checkbox(page: Page, expression: string) {
  return page.getByRole('checkbox', { name: `Select ${expression}`, exact: true });
}

function word(page: Page, expression: string) {
  return page.locator('.vocabulary-entry-list').getByRole('heading', { name: expression, exact: true });
}

test('a Learner moves selected Vocabulary Entries, and skipped ones stay selected', async ({ page }) => {
  const learner = await register();
  const travelId = await createLibrary(learner.client, learner.learningLanguageId, 'Travel');
  await capture(learner, learner.homeId, ['casa', 'perro', 'gato', 'mesa']);
  await capture(learner, travelId, ['perro']);
  const { data: collection, error: collectionError } = await learner.client.rpc('create_collection', { p_learning_language_id: learner.learningLanguageId, p_library_id: learner.homeId, p_name: 'Pets' });
  if (collectionError) throw collectionError;
  const { data: pets } = await learner.client.from('learning_vocabulary_entries').select('id').eq('library_id', learner.homeId).in('expression', ['perro', 'gato']);
  for (const pet of pets ?? []) {
    const { error } = await learner.client.rpc('add_collection_membership', { p_collection_id: (collection as { id: string }).id, p_learning_vocabulary_entry_id: pet.id });
    if (error) throw error;
  }

  await openLibrary(page, learner);
  await expect(page.getByRole('checkbox')).toHaveCount(0);
  await selectionBar(page).getByRole('button', { name: 'Select', exact: true }).click();
  await expect(selectionBar(page).getByRole('status')).toHaveText('0 selected');
  await expect(selectionBar(page).getByRole('button', { name: 'Move', exact: true })).toBeDisabled();
  await checkbox(page, 'casa').check();
  await checkbox(page, 'perro').check();
  await checkbox(page, 'gato').check();
  await expect(selectionBar(page).getByRole('status')).toHaveText('3 selected');

  await selectionBar(page).getByRole('button', { name: 'Move', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Move 3 Vocabulary Entries' });
  await expect(dialog).toContainText('leave their Collections');
  await expect(dialog.getByRole('radio', { name: /Home/ })).toHaveCount(0);
  await dialog.getByRole('radio', { name: /Travel/ }).check();
  await expect(preview(dialog)).toHaveText('2 Vocabulary Entries will be moved. 1 will be skipped because “Travel” already has the Expression.');

  await capture(learner, travelId, ['gato']);
  await dialog.getByRole('button', { name: 'Move 2 Vocabulary Entries' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('Moved 1 Vocabulary Entry to “Travel”. 2 were skipped because “Travel” already has the Expressions.')).toBeVisible();
  await expect(word(page, 'casa')).toHaveCount(0);
  await expect(page.locator('[data-ui="library-meta"]')).toContainText('3 expressions');
  await expect(selectionBar(page).getByRole('status')).toHaveText('2 selected');
  await expect(checkbox(page, 'perro')).toBeChecked();
  await expect(checkbox(page, 'gato')).toBeChecked();
  await expect(checkbox(page, 'mesa')).not.toBeChecked();

  await selectionBar(page).getByRole('button', { name: 'Move', exact: true }).click();
  const skippedDialog = page.getByRole('dialog', { name: 'Move 2 Vocabulary Entries' });
  await skippedDialog.getByRole('radio', { name: /Travel/ }).check();
  await expect(preview(skippedDialog)).toHaveText('“Travel” already has every selected Expression, so there is nothing to move.');
  await expect(skippedDialog.getByRole('button', { name: /^Move/ })).toHaveCount(0);
  await skippedDialog.getByRole('button', { name: 'Cancel' }).click();

  await selectionBar(page).getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('checkbox')).toHaveCount(0);
  await switchLibrary(page, 'Travel');
  await expect(word(page, 'casa')).toBeVisible();
  await expect(page.locator('[data-ui="library-meta"]')).toContainText('3 expressions');
  expect(await wordsIn(learner, learner.homeId)).toEqual(['gato', 'mesa', 'perro']);
});

test('selecting all covers entries that are not loaded, and changing the view clears the selection', async ({ page }) => {
  const learner = await register();
  await createLibrary(learner.client, learner.learningLanguageId, 'Travel');
  await captureMany(learner, learner.homeId, Array.from({ length: 70 }, (_, index) => `palabra${index}`));
  await capture(learner, learner.homeId, ['zorro', 'zumo']);

  await openLibrary(page, learner);
  await selectionBar(page).getByRole('button', { name: 'Select', exact: true }).click();
  await selectionBar(page).getByRole('button', { name: 'Select all 72' }).click();
  await expect(selectionBar(page).getByRole('status')).toHaveText('72 selected');
  await expect(checkbox(page, 'zorro')).toBeChecked();
  await selectionBar(page).getByRole('button', { name: 'Clear selection' }).click();
  await expect(selectionBar(page).getByRole('status')).toHaveText('0 selected');

  await checkbox(page, 'zorro').check();
  await page.getByLabel('Search vocabulary').fill('palabra');
  await expect(selectionBar(page).getByRole('status')).toHaveText('0 selected');
  await selectionBar(page).getByRole('button', { name: 'Select all 70' }).click();
  await expect(selectionBar(page).getByRole('status')).toHaveText('70 selected');
  await page.getByRole('radio', { name: 'New' }).check();
  await expect(selectionBar(page).getByRole('status')).toHaveText('0 selected');
  await selectionBar(page).getByRole('button', { name: 'Select all 70' }).click();
  await expect(selectionBar(page).getByRole('status')).toHaveText('70 selected');

  await selectionBar(page).getByRole('button', { name: 'Copy', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Copy 70 Vocabulary Entries' });
  await expect(dialog).toContainText('start without progress');
  await dialog.getByRole('radio', { name: /Travel/ }).check();
  await expect(preview(dialog)).toHaveText('70 Vocabulary Entries will be copied.');
  await dialog.getByRole('button', { name: 'Copy 70 Vocabulary Entries' }).click();
  await expect(page.getByText('Copied 70 Vocabulary Entries to “Travel”.')).toBeVisible();
  await expect(page.getByRole('checkbox')).toHaveCount(0);
  await expect(selectionBar(page).getByRole('button', { name: 'Select', exact: true })).toBeFocused();
  await expect(page.locator('[data-ui="library-meta"]')).toContainText('72 expressions');

  await switchLibrary(page, 'Travel');
  await expect(page.locator('[data-ui="library-meta"]')).toContainText('70 expressions');
});

test('a selection above 500 Vocabulary Entries must be narrowed', async ({ page }) => {
  test.setTimeout(120_000);
  const learner = await register();
  await createLibrary(learner.client, learner.learningLanguageId, 'Travel');
  await captureMany(learner, learner.homeId, Array.from({ length: 501 }, (_, index) => `palabra${index}`));

  await openLibrary(page, learner);
  await selectionBar(page).getByRole('button', { name: 'Select', exact: true }).click();
  await selectionBar(page).getByRole('button', { name: 'Select all 501' }).click();
  await expect(selectionBar(page).getByRole('status').first()).toHaveText('501 selected');
  await expect(selectionBar(page)).toContainText('You can move or copy at most 500 Vocabulary Entries at a time. Select fewer, or narrow the search.');
  await expect(selectionBar(page).getByRole('button', { name: 'Move', exact: true })).toBeDisabled();
  await expect(selectionBar(page).getByRole('button', { name: 'Copy', exact: true })).toBeDisabled();

  await page.locator('.vocabulary-entry-item').first().getByRole('checkbox').uncheck();
  await expect(selectionBar(page)).not.toContainText('at most 500');
  await selectionBar(page).getByRole('button', { name: 'Move', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Move 500 Vocabulary Entries' });
  await dialog.getByRole('radio', { name: /Travel/ }).check();
  await dialog.getByRole('button', { name: 'Move 500 Vocabulary Entries' }).click();
  await expect(page.getByText('Moved 500 Vocabulary Entries to “Travel”.')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('[data-ui="library-meta"]')).toContainText('1 expression');
});

test('selecting works by keyboard on a phone-sized screen and explains being offline', async ({ page }) => {
  const learner = await register();
  await createLibrary(learner.client, learner.learningLanguageId, 'A considerably long Library name for small screens');
  await capture(learner, learner.homeId, Array.from({ length: 20 }, (_, index) => `palabra${index}`));

  await page.setViewportSize({ width: 390, height: 844 });
  await openLibrary(page, learner);
  const toggle = selectionBar(page).getByRole('button', { name: 'Select', exact: true });
  await toggle.focus();
  await page.keyboard.press('Enter');
  await expect(selectionBar(page).getByRole('button', { name: 'Done' })).toBeFocused();
  await checkbox(page, 'palabra0').focus();
  await page.keyboard.press('Space');
  await expect(checkbox(page, 'palabra0')).toBeChecked();
  await expect(selectionBar(page).getByRole('status')).toBeInViewport();
  await expect(selectionBar(page).getByRole('status')).toHaveText('1 selected');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();

  const move = selectionBar(page).getByRole('button', { name: 'Move', exact: true });
  await page.context().setOffline(true);
  await expect(move).toBeDisabled();
  await expect(move).toHaveAccessibleDescription('You are offline. Vocabulary and Collection changes require a connection.');
  await expect(selectionBar(page).getByRole('button', { name: 'Select all 20' })).toBeDisabled();
  await page.context().setOffline(false);

  await move.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Move 1 Vocabulary Entry' });
  const box = await dialog.boundingBox();
  if (!box) throw new Error('The Move dialog is not laid out.');
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  await page.context().setOffline(true);
  await expect(dialog.getByText('You are offline. Moving Vocabulary Entries requires a connection.')).toBeVisible();
  await page.context().setOffline(false);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(move).toBeFocused();

  await page.keyboard.press('Enter');
  await dialog.getByRole('radio', { name: /A considerably long Library name/ }).focus();
  await page.keyboard.press('Space');
  await expect(dialog.getByRole('button', { name: 'Move 1 Vocabulary Entry' })).toBeEnabled();
  await page.keyboard.press('Enter');
  await expect(page.getByText('Moved 1 Vocabulary Entry to “A considerably long Library name for small screens”.')).toBeVisible();
  await expect(word(page, 'palabra0')).toHaveCount(0);
});
