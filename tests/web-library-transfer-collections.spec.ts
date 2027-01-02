import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { expect, test, type Locator, type Page } from '@playwright/test';

const supabaseUrl = process.env.LEXYNC_SUPABASE_URL ?? 'http://127.0.0.1:54321';
const supabasePublishableKey = process.env.LEXYNC_SUPABASE_PUBLISHABLE_KEY;

type Learner = { account: { email: string; password: string }; client: SupabaseClient; learningLanguageId: string; homeId: string; travelId: string };

async function rpc<Result>(client: SupabaseClient, name: string, parameters: Record<string, unknown>) {
  const { data, error } = await client.rpc(name, parameters);
  if (error) throw error;
  return data as Result;
}

async function register(): Promise<Learner> {
  if (!supabasePublishableKey) throw new Error('LEXYNC_SUPABASE_PUBLISHABLE_KEY is required.');
  const account = {
    email: `web-transfer-collections-${Date.now()}-${crypto.randomUUID()}@example.test`,
    password: `Lexync-${crypto.randomUUID()}-test`,
  };
  const client = createClient(supabaseUrl, supabasePublishableKey, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signUp(account);
  if (error || !data.session) throw error ?? new Error('The local learner session is missing.');
  await rpc(client, 'create_learning_language', { p_language_tag: 'es' });
  const { data: language, error: languageError } = await client.from('learning_languages').select('id').eq('language_tag', 'es').single();
  if (languageError || !language) throw languageError ?? new Error('The Learning Language fixture is missing.');
  const learningLanguageId = language.id as string;
  const [homeId, travelId] = [await createLibrary(client, learningLanguageId, 'Home'), await createLibrary(client, learningLanguageId, 'Travel')];
  return { account, client, learningLanguageId, homeId, travelId };
}

async function createLibrary(client: SupabaseClient, learningLanguageId: string, name: string) {
  return (await rpc<{ id: string }>(client, 'create_library', { p_answer_language_tag: 'en', p_learning_language_id: learningLanguageId, p_name: name })).id;
}

async function createCollection({ client, learningLanguageId }: Learner, libraryId: string, name: string) {
  return (await rpc<{ id: string }>(client, 'create_collection', { p_learning_language_id: learningLanguageId, p_library_id: libraryId, p_name: name })).id;
}

async function capture({ client, learningLanguageId }: Learner, libraryId: string, words: string[]) {
  for (const word of words) {
    await rpc(client, 'capture_learning_language_entry', {
      p_answer_language_tag: 'en',
      p_expression: word,
      p_learning_language_id: learningLanguageId,
      p_library_id: libraryId,
      p_translation: `${word} meaning`,
    });
  }
}

async function file({ client }: Learner, libraryId: string, collectionId: string, words: string[]) {
  const { data, error } = await client.from('learning_vocabulary_entries').select('id').eq('library_id', libraryId).in('expression', words);
  if (error) throw error;
  for (const entry of data) await rpc(client, 'add_collection_membership', { p_collection_id: collectionId, p_learning_vocabulary_entry_id: entry.id });
}

async function wordsIn({ client }: Learner, libraryId: string) {
  const { data, error } = await client.from('learning_vocabulary_entries').select('expression').eq('library_id', libraryId).order('expression');
  if (error) throw error;
  return data.map((item) => item.expression as string);
}

async function collectionsIn({ client }: Learner, libraryId: string) {
  const { data, error } = await client.from('collections').select('name').eq('library_id', libraryId).order('name');
  if (error) throw error;
  return data.map((item) => item.name as string);
}

async function openLibrary(page: Page, learner: Learner, collectionId = '') {
  await page.goto('/auth/sign-in');
  await page.getByLabel('Email').fill(learner.account.email);
  await page.getByLabel('Password').fill(learner.account.password);
  await page.getByLabel('Password').press('Enter');
  await expect(page).toHaveURL('/');
  await page.goto(`/library?library=${learner.homeId}${collectionId && `&collection=${collectionId}`}`);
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

function entry(page: Page, expression: string) {
  return page.locator('.vocabulary-entry-list .vocabulary-entry').filter({ has: page.locator('summary').filter({ hasText: expression }) });
}

async function openTransfer(page: Page, verb: 'Move' | 'Copy', expression: string) {
  await entry(page, expression).locator('summary').click();
  await entry(page, expression).getByRole('button', { name: `${verb} ${expression}`, exact: true }).click();
  return page.getByRole('dialog', { name: `${verb} “${expression}”` });
}

async function openSelectionTransfer(page: Page, verb: 'Move' | 'Copy', words: string[]) {
  const bar = page.getByRole('group', { name: 'Vocabulary Entry selection' });
  await bar.getByRole('button', { name: 'Select', exact: true }).click();
  for (const word of words) await page.getByRole('checkbox', { name: `Select ${word}`, exact: true }).check();
  await bar.getByRole('button', { name: verb, exact: true }).click();
  return page.getByRole('dialog', { name: `${verb} ${words.length} Vocabulary Entries` });
}

function collectionField(dialog: Locator) {
  return dialog.getByRole('combobox', { name: 'Collection (optional)' });
}

async function expectCollectionCount(page: Page, name: string, count: number) {
  await page.locator('[data-ui="collection-picker"]').click();
  await expect(page.getByRole('dialog').getByRole('button', { name: new RegExp(`^${name}.*\\b${count}\\b`) })).toBeVisible();
  await page.keyboard.press('Escape');
}

test('a Learner files one Vocabulary Entry into an existing and into a new Collection', async ({ page }) => {
  const learner = await register();
  await createLibrary(learner.client, learner.learningLanguageId, 'Work');
  await capture(learner, learner.homeId, ['casa', 'perro', 'gato']);
  const petsId = await createCollection(learner, learner.homeId, 'Pets');
  await file(learner, learner.homeId, petsId, ['casa', 'perro', 'gato']);
  await createCollection(learner, learner.travelId, 'Trips');

  await openLibrary(page, learner);
  await switchLibrary(page, 'Travel');
  await switchLibrary(page, 'Home');
  const copyDialog = await openTransfer(page, 'Copy', 'casa');
  await expect(collectionField(copyDialog)).toHaveCount(0);
  await copyDialog.getByRole('radio', { name: /Travel/ }).check();
  await expect(collectionField(copyDialog)).toHaveValue('');
  await collectionField(copyDialog).click();
  await expect(copyDialog.getByRole('option')).toHaveText(['Trips']);
  await copyDialog.getByRole('option', { name: 'Trips' }).click();
  await expect(collectionField(copyDialog)).toHaveValue('Trips');
  await copyDialog.getByRole('radio', { name: /Work/ }).check();
  await expect(collectionField(copyDialog)).toHaveValue('');
  await copyDialog.getByRole('radio', { name: /Travel/ }).check();
  await expect(collectionField(copyDialog)).toHaveValue('');
  await collectionField(copyDialog).click();
  await copyDialog.getByRole('option', { name: 'Trips' }).click();
  await copyDialog.getByRole('button', { name: 'Copy Vocabulary Entry' }).click();
  await expect(copyDialog).toBeHidden();
  await expect(page.getByText('Copied “casa” to “Trips” in “Travel”.')).toBeVisible();

  const moveDialog = await openTransfer(page, 'Move', 'perro');
  await moveDialog.getByRole('radio', { name: /Travel/ }).check();
  await collectionField(moveDialog).fill('Animals');
  await moveDialog.getByRole('option', { name: 'Create “Animals”' }).click();
  await expect(collectionField(moveDialog)).toHaveValue('Animals');
  await moveDialog.getByRole('button', { name: 'Move Vocabulary Entry' }).click();
  await expect(moveDialog).toBeHidden();
  await expect(page.getByText('Moved “perro” to “Animals” in “Travel”.')).toBeVisible();

  const plainDialog = await openTransfer(page, 'Copy', 'gato');
  await expect(plainDialog.getByRole('radio', { name: /Travel/ })).toHaveAccessibleName(/2 entries.*2 collections/i);
  await plainDialog.getByRole('radio', { name: /Travel/ }).check();
  await collectionField(plainDialog).click();
  await plainDialog.getByRole('option', { name: 'Trips' }).click();
  await collectionField(plainDialog).press('Tab');
  await collectionField(plainDialog).click();
  await plainDialog.getByRole('option', { name: 'No Collection' }).click();
  await expect(collectionField(plainDialog)).toHaveValue('');
  await plainDialog.getByRole('button', { name: 'Copy Vocabulary Entry' }).click();
  await expect(page.getByText('Copied “gato” to “Travel”.')).toBeVisible();

  await switchLibrary(page, 'Travel');
  await expect(page.locator('[data-ui="library-meta"]')).toContainText('3 expressions');
  await expect(page.locator('[data-ui="library-meta"]')).toContainText('2 collections');
  await expectCollectionCount(page, 'Trips', 1);
  await expectCollectionCount(page, 'Animals', 1);
  await entry(page, 'perro').locator('summary').click();
  await expect(entry(page, 'perro').locator('[data-ui="entry-collection"]')).toHaveText(/Animals/);
});

test('a Learner files a selection into an existing and into a new Collection', async ({ page }) => {
  const learner = await register();
  await capture(learner, learner.homeId, ['casa', 'perro', 'gato', 'mesa', 'sol']);
  await capture(learner, learner.travelId, ['perro']);
  const petsId = await createCollection(learner, learner.homeId, 'Pets');
  await file(learner, learner.homeId, petsId, ['casa', 'perro', 'gato', 'mesa']);
  await createCollection(learner, learner.travelId, 'Trips');

  await openLibrary(page, learner, petsId);
  await expect(entry(page, 'sol')).toHaveCount(0);
  const copyDialog = await openSelectionTransfer(page, 'Copy', ['casa', 'perro']);
  await copyDialog.getByRole('radio', { name: /Travel/ }).check();
  await expect(collectionField(copyDialog)).toHaveValue('');
  await collectionField(copyDialog).click();
  await expect(copyDialog.getByRole('option')).toHaveText([/^Pets.*New/, 'Trips']);
  await copyDialog.getByRole('option', { name: /^Pets/ }).click();
  await expect(collectionField(copyDialog)).toHaveValue('Pets');
  await copyDialog.getByRole('button', { name: 'Copy 1 Vocabulary Entry' }).click();
  await expect(copyDialog).toBeHidden();
  await expect(page.getByText('Copied 1 Vocabulary Entry to “Pets” in “Travel”. 1 was skipped because “Travel” already has the Expression.')).toBeVisible();
  await page.getByRole('group', { name: 'Vocabulary Entry selection' }).getByRole('button', { name: 'Done' }).click();

  const moveDialog = await openSelectionTransfer(page, 'Move', ['gato', 'mesa']);
  await moveDialog.getByRole('radio', { name: /Travel/ }).check();
  await collectionField(moveDialog).fill('pets');
  await expect(moveDialog.getByRole('option')).toHaveText(['Pets']);
  await collectionField(moveDialog).fill('Tri');
  await moveDialog.getByRole('option', { name: 'Trips' }).click();
  await moveDialog.getByRole('button', { name: 'Move 2 Vocabulary Entries' }).click();
  await expect(moveDialog).toBeHidden();
  await expect(page.getByText('Moved 2 Vocabulary Entries to “Trips” in “Travel”.')).toBeVisible();

  await switchLibrary(page, 'Travel');
  await expect(page.locator('[data-ui="library-meta"]')).toContainText('4 expressions');
  await expectCollectionCount(page, 'Trips', 2);
  await expectCollectionCount(page, 'Pets', 1);
  await entry(page, 'perro').locator('summary').click();
  await expect(entry(page, 'perro').locator('[data-ui="entry-collection"]')).toHaveCount(0);
});

test('a Collection that cannot be used leaves everything as it was', async ({ page }) => {
  const learner = await register();
  await capture(learner, learner.homeId, ['casa', 'perro']);
  const tripsId = await createCollection(learner, learner.travelId, 'Trips');

  await openLibrary(page, learner);
  const moveDialog = await openTransfer(page, 'Move', 'casa');
  await moveDialog.getByRole('radio', { name: /Travel/ }).check();
  await collectionField(moveDialog).click();
  await moveDialog.getByRole('option', { name: 'Trips' }).click();
  await rpc(learner.client, 'delete_collection', { p_collection_id: tripsId });
  await moveDialog.getByRole('button', { name: 'Move Vocabulary Entry' }).click();
  await expect(moveDialog.getByRole('alert')).toHaveText('Collection is unavailable.');
  await collectionField(moveDialog).fill('Later');
  await moveDialog.getByRole('option', { name: 'Create “Later”' }).click();
  await expect(moveDialog.getByRole('alert')).toHaveCount(0);
  await capture(learner, learner.travelId, ['casa', 'perro']);
  await moveDialog.getByRole('button', { name: 'Move Vocabulary Entry' }).click();
  await expect(moveDialog.getByRole('alert')).toHaveText('“Travel” already has “casa”. Edit or delete that Vocabulary Entry first.');
  await moveDialog.getByRole('button', { name: 'Cancel' }).click();

  expect(await wordsIn(learner, learner.homeId)).toEqual(['casa', 'perro']);
  expect(await collectionsIn(learner, learner.travelId)).toEqual([]);
});

test('Collections that could not be loaded can be tried again', async ({ page }) => {
  const learner = await register();
  await capture(learner, learner.homeId, ['casa']);
  await createCollection(learner, learner.travelId, 'Trips');
  await openLibrary(page, learner);
  const dialog = await openTransfer(page, 'Copy', 'casa');

  await page.route('**/rest/v1/collections?*', (route) => route.fulfill({ status: 400, json: { message: 'The request failed.' } }));
  await dialog.getByRole('radio', { name: /Travel/ }).check();
  await expect(dialog.getByRole('alert')).toContainText('The Collections of “Travel” could not be loaded.');
  await page.unroute('**/rest/v1/collections?*');
  await dialog.getByRole('button', { name: 'Try again' }).click();
  await collectionField(dialog).click();
  await expect(dialog.getByRole('option')).toHaveText(['Trips']);
});

test('the Collection field works by keyboard and fits a phone-sized screen', async ({ page }) => {
  const learner = await register();
  await capture(learner, learner.homeId, ['casa']);
  for (const name of ['Airports', 'Beaches', 'Cities', 'Deserts', 'Forests', 'A considerably long Collection name for small screens']) await createCollection(learner, learner.travelId, name);

  await page.setViewportSize({ width: 390, height: 844 });
  await openLibrary(page, learner);
  const dialog = await openTransfer(page, 'Move', 'casa');
  await dialog.getByRole('radio', { name: /Travel/ }).focus();
  await page.keyboard.press('Space');
  await expect(collectionField(dialog)).toBeEnabled();
  await page.keyboard.press('Tab');
  await expect(collectionField(dialog)).toBeFocused();
  const panel = dialog.getByRole('listbox', { name: 'Collection (optional)' });
  await expect(panel).toBeVisible();
  const [dialogBox, panelBox] = [await dialog.boundingBox(), await panel.boundingBox()];
  if (!dialogBox || !panelBox) throw new Error('The Collection field is not laid out.');
  expect(panelBox.y).toBeGreaterThanOrEqual(dialogBox.y);
  expect(panelBox.y + panelBox.height).toBeLessThanOrEqual(dialogBox.y + dialogBox.height);
  expect(await dialog.evaluate((element) => element.scrollHeight <= element.clientHeight && element.scrollWidth <= element.clientWidth)).toBeTruthy();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(dialog).toBeVisible();
  await page.keyboard.type('cit');
  await page.keyboard.press('Enter');
  await expect(collectionField(dialog)).toHaveValue('Cities');
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.getByText('Moved “casa” to “Cities” in “Travel”.')).toBeVisible();
});
