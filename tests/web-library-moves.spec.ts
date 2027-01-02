import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { expect, test, type Page } from '@playwright/test';
import { createTheme, discardLesson, registerThemeLearner } from './support/themes';

const supabaseUrl = process.env.LEXYNC_SUPABASE_URL ?? 'http://127.0.0.1:54321';
const supabasePublishableKey = process.env.LEXYNC_SUPABASE_PUBLISHABLE_KEY;

type Account = { email: string; password: string };
type LibrarySummary = { id: string; name: string; is_default: boolean };

function credentials(): Account {
  return {
    email: `web-library-moves-${Date.now()}-${crypto.randomUUID()}@example.test`,
    password: `Lexync-${crypto.randomUUID()}-test`,
  };
}

async function register(account: Account) {
  if (!supabasePublishableKey) throw new Error('LEXYNC_SUPABASE_PUBLISHABLE_KEY is required.');
  const client = createClient(supabaseUrl, supabasePublishableKey, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signUp({ email: account.email, password: account.password });
  if (error || !data.session) throw error ?? new Error('The local learner session is missing.');
  const created = await client.rpc('create_learning_language', { p_language_tag: 'es' });
  if (created.error) throw created.error;
  const { data: language, error: languageError } = await client.from('learning_languages').select('id').eq('language_tag', 'es').single();
  if (languageError || !language) throw languageError ?? new Error('The Learning Language fixture is missing.');
  return { client, learningLanguageId: language.id as string };
}

async function capture(client: SupabaseClient, learningLanguageId: string, expression: string, translation: string, libraryId: string | null = null) {
  const { error } = await client.rpc('capture_learning_language_entry', {
    p_answer_language_tag: 'en',
    p_expression: expression,
    p_learning_language_id: learningLanguageId,
    p_library_id: libraryId,
    p_translation: translation,
  });
  if (error) throw error;
}

async function libraries(client: SupabaseClient, learningLanguageId: string) {
  const { data, error } = await client.rpc('library_overview', { p_learning_language_id: learningLanguageId });
  if (error) throw error;
  return data as LibrarySummary[];
}

async function createLibrary(client: SupabaseClient, learningLanguageId: string, name: string) {
  const { data, error } = await client.rpc('create_library', { p_answer_language_tag: 'en', p_learning_language_id: learningLanguageId, p_name: name });
  if (error) throw error;
  return (data as { id: string }).id;
}

async function signIn(page: Page, account: Account) {
  await page.goto('/auth/sign-in');
  await page.getByLabel('Email').fill(account.email);
  await page.getByLabel('Password').fill(account.password);
  await page.getByLabel('Password').press('Enter');
  await expect(page).toHaveURL('/');
}

function librarySwitcher(page: Page) {
  return page.locator('[data-ui="library-switcher"]').getByRole('button', { name: /^Library / });
}

function entryList(page: Page) {
  return page.locator('.vocabulary-entry-list');
}

function entry(page: Page, expression: string) {
  return entryList(page).locator('.vocabulary-entry').filter({ has: page.locator('summary').filter({ hasText: expression }) });
}

async function chooseLibraryAction(page: Page, action: string) {
  await page.getByRole('button', { name: 'Library actions' }).click();
  await page.getByRole('menuitem', { name: action }).click();
}

async function switchLibrary(page: Page, name: string) {
  await librarySwitcher(page).click();
  await page.getByRole('listbox', { name: 'Libraries' }).getByRole('option', { name: new RegExp(name) }).click();
  await expect(librarySwitcher(page)).toContainText(name);
}

test('a Learner moves a Vocabulary Entry to another Library and a duplicate move is refused', async ({ page }) => {
  const account = credentials();
  const { client, learningLanguageId } = await register(account);
  await capture(client, learningLanguageId, 'casa', 'house');
  await capture(client, learningLanguageId, 'perro', 'dog');
  const travelId = await createLibrary(client, learningLanguageId, 'Travel');
  await capture(client, learningLanguageId, 'perro', 'hound', travelId);
  const myLibrary = (await libraries(client, learningLanguageId)).find((library) => library.name === 'My Library');
  if (!myLibrary) throw new Error('The default Library is missing.');
  const { data: collection, error: collectionError } = await client.rpc('create_collection', { p_learning_language_id: learningLanguageId, p_library_id: myLibrary.id, p_name: 'Home' });
  if (collectionError) throw collectionError;
  const { data: casa } = await client.from('learning_vocabulary_entries').select('id').eq('expression', 'casa').single();
  const { error: membershipError } = await client.rpc('add_collection_membership', { p_collection_id: (collection as { id: string }).id, p_learning_vocabulary_entry_id: casa?.id });
  if (membershipError) throw membershipError;

  await signIn(page, account);
  await page.goto('/library');
  await expect(librarySwitcher(page)).toContainText('My Library');

  await entry(page, 'casa').locator('summary').click();
  await entry(page, 'casa').getByRole('button', { name: 'Move casa', exact: true }).click();
  const moveDialog = page.getByRole('dialog', { name: 'Move “casa”' });
  await expect(moveDialog).toContainText('It keeps its Senses, Examples, Audio Clip and learning progress.');
  await expect(moveDialog).toContainText('Moving removes it from Home.');
  await expect(moveDialog.getByRole('radio', { name: /My Library/ })).toHaveCount(0);
  await moveDialog.getByRole('radio', { name: /Travel/ }).check();
  await moveDialog.getByRole('button', { name: 'Move Vocabulary Entry' }).click();

  await expect(moveDialog).toBeHidden();
  await expect(page.getByText('Moved “casa” to “Travel”.')).toBeVisible();
  await expect(entryList(page).getByText('casa', { exact: true })).toHaveCount(0);

  await switchLibrary(page, 'Travel');
  await expect(entryList(page).getByText('casa', { exact: true })).toBeVisible();
  await entry(page, 'casa').locator('summary').click();
  await expect(entry(page, 'casa').locator('[data-ui="entry-collection"]')).toHaveCount(0);
  await expect(entry(page, 'casa').locator('.vocabulary-sense')).toContainText('house');

  await switchLibrary(page, 'My Library');
  await entry(page, 'perro').locator('summary').click();
  await entry(page, 'perro').getByRole('button', { name: 'Move perro', exact: true }).click();
  const refusedDialog = page.getByRole('dialog', { name: 'Move “perro”' });
  await expect(refusedDialog).not.toContainText('Moving removes it from');
  await refusedDialog.getByRole('radio', { name: /Travel/ }).check();
  await refusedDialog.getByRole('button', { name: 'Move Vocabulary Entry' }).click();
  await expect(refusedDialog.getByRole('alert')).toHaveText('“Travel” already has “perro”. Edit or delete that Vocabulary Entry first.');
  await refusedDialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(entryList(page).getByText('perro', { exact: true })).toBeVisible();
});

test('a Learner deletes a Library after confirming its entry count and cannot delete the last one', async ({ page }) => {
  const account = credentials();
  const { client, learningLanguageId } = await register(account);
  await capture(client, learningLanguageId, 'casa', 'house');
  await capture(client, learningLanguageId, 'perro', 'dog');
  const travelId = await createLibrary(client, learningLanguageId, 'Travel');
  await capture(client, learningLanguageId, 'viaje', 'trip', travelId);

  await signIn(page, account);
  await page.goto('/library');
  await expect(librarySwitcher(page)).toContainText('My Library');

  await chooseLibraryAction(page, 'Delete Library');
  const deleteDialog = page.getByRole('dialog', { name: 'Delete Library' });
  await expect(deleteDialog).toContainText('Delete “My Library” and its 2 Vocabulary Entries?');
  await deleteDialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(deleteDialog).toBeHidden();
  await expect(entryList(page).getByText('casa', { exact: true })).toBeVisible();

  await chooseLibraryAction(page, 'Delete Library');
  await page.getByRole('dialog', { name: 'Delete Library' }).getByRole('button', { name: 'Delete Library' }).click();

  await expect(page.getByRole('dialog', { name: 'Delete Library' })).toBeHidden();
  await expect(page.getByText('Deleted “My Library” and 2 Vocabulary Entries.')).toBeVisible();
  await expect(librarySwitcher(page)).toContainText('Travel');
  await expect(entryList(page).getByText('viaje', { exact: true })).toBeVisible();
  await expect(entryList(page).getByText('casa', { exact: true })).toHaveCount(0);
  expect((await libraries(client, learningLanguageId)).map(({ name, is_default }) => ({ name, is_default }))).toEqual([{ name: 'Travel', is_default: true }]);

  await page.reload();
  await expect(librarySwitcher(page)).toContainText('Travel');
  await chooseLibraryAction(page, 'Delete Library');
  const lastDialog = page.getByRole('dialog', { name: 'Delete Library' });
  await expect(lastDialog).toContainText('“Travel” is your only Library in Spanish. Create another Library before deleting this one.');
  await expect(lastDialog.getByRole('button', { name: 'Delete Library' })).toHaveCount(0);
  await lastDialog.getByRole('button', { name: 'Close' }).click();
  await expect(lastDialog).toBeHidden();
  await expect(entryList(page).getByText('viaje', { exact: true })).toBeVisible();
});

test('the Move dialog fits a phone-sized screen', async ({ page }) => {
  const account = credentials();
  const { client, learningLanguageId } = await register(account);
  await capture(client, learningLanguageId, 'casa', 'house');
  await createLibrary(client, learningLanguageId, 'A considerably long Library name for small screens');

  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, account);
  await page.goto('/library');

  await entry(page, 'casa').locator('summary').click();
  await entry(page, 'casa').getByRole('button', { name: 'Move casa', exact: true }).click();
  const moveDialog = page.getByRole('dialog', { name: 'Move “casa”' });
  await expect(moveDialog.getByRole('radio', { name: /A considerably long Library name/ })).toBeVisible();
  const box = await moveDialog.boundingBox();
  if (!box) throw new Error('The Move dialog is not laid out.');
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
});

test('a Theme word moves only to an ordinary Library, and nothing moves into a Theme', async ({ page }) => {
  const learner = await registerThemeLearner('web-theme-moves', { access: true });
  const travel = await createTheme(learner, 'Travel Theme', 'Airports');
  await discardLesson(learner, travel.lesson.id);
  const food = await createTheme(learner, 'Food Theme', 'Kitchens');
  await discardLesson(learner, food.lesson.id);

  await signIn(page, learner.account);
  await page.goto('/library');
  await expect(librarySwitcher(page)).toContainText('My Library');
  await entry(page, 'casa').locator('summary').click();
  await expect(entry(page, 'casa').getByRole('button', { name: 'Edit casa', exact: true })).toBeVisible();
  await expect(entry(page, 'casa').getByRole('button', { name: 'Move casa', exact: true })).toHaveCount(0);

  await switchLibrary(page, 'Travel Theme');
  await entry(page, 'maleta').locator('summary').click();
  await entry(page, 'maleta').getByRole('button', { name: 'Move maleta', exact: true }).click();
  const moveDialog = page.getByRole('dialog', { name: 'Move “maleta”' });
  await expect(moveDialog.getByRole('radio')).toHaveCount(1);
  await moveDialog.getByRole('radio', { name: /My Library/ }).check();
  await moveDialog.getByRole('button', { name: 'Move Vocabulary Entry' }).click();
  await expect(moveDialog).toBeHidden();
  await expect(page.getByText('Moved “maleta” to “My Library”.')).toBeVisible();
  await expect(entryList(page).getByText('maleta', { exact: true })).toHaveCount(0);

  await switchLibrary(page, 'My Library');
  await entry(page, 'maleta').locator('summary').click();
  await expect(entry(page, 'maleta').getByRole('button', { name: 'Edit maleta', exact: true })).toBeVisible();
  await expect(entry(page, 'maleta').getByRole('button', { name: 'Move maleta', exact: true })).toHaveCount(0);

  await createLibrary(learner.client, learner.learningLanguageId, 'Work');
  await page.reload();
  await entry(page, 'casa').locator('summary').click();
  await entry(page, 'casa').getByRole('button', { name: 'Move casa', exact: true }).click();
  const ordinaryDialog = page.getByRole('dialog', { name: 'Move “casa”' });
  await expect(ordinaryDialog.getByRole('radio', { name: /Work/ })).toBeVisible();
  await expect(ordinaryDialog.getByRole('radio')).toHaveCount(1);
});

test('a Learner copies a Theme word to an ordinary Library and a duplicate copy is refused', async ({ page }) => {
  const learner = await registerThemeLearner('web-theme-copies', { access: true });
  const travel = await createTheme(learner, 'Travel Theme', 'Airports');
  await discardLesson(learner, travel.lesson.id);
  const food = await createTheme(learner, 'Food Theme', 'Kitchens');
  await discardLesson(learner, food.lesson.id);

  await signIn(page, learner.account);
  await page.goto('/library');
  await expect(librarySwitcher(page)).toContainText('My Library');
  await entry(page, 'casa').locator('summary').click();
  await expect(entry(page, 'casa').getByRole('button', { name: 'Edit casa', exact: true })).toBeVisible();
  await expect(entry(page, 'casa').getByRole('button', { name: 'Copy casa', exact: true })).toHaveCount(0);

  await switchLibrary(page, 'Travel Theme');
  await entry(page, 'maleta').locator('summary').click();
  await entry(page, 'maleta').getByRole('button', { name: 'Copy maleta', exact: true }).click();
  const copyDialog = page.getByRole('dialog', { name: 'Copy “maleta”' });
  await expect(copyDialog).toContainText('The copy starts without progress, and in no Collection unless you choose one.');
  await expect(copyDialog).toContainText('Examples stay shared');
  await expect(copyDialog.getByRole('radio')).toHaveCount(1);
  await copyDialog.getByRole('button', { name: 'Copy Vocabulary Entry' }).click();
  await expect(copyDialog.getByRole('alert')).toHaveText('Choose a Library.');
  await copyDialog.getByRole('radio', { name: /My Library/ }).check();
  await copyDialog.getByRole('button', { name: 'Copy Vocabulary Entry' }).click();

  await expect(copyDialog).toBeHidden();
  await expect(page.getByText('Copied “maleta” to “My Library”.')).toBeVisible();
  await expect(entryList(page).getByText('maleta', { exact: true })).toBeVisible();
  await expect(page.locator('[data-ui="library-meta"]')).toContainText('8 expressions');

  await entry(page, 'maleta').getByRole('button', { name: 'Copy maleta', exact: true }).click();
  await expect(copyDialog.getByRole('radio', { name: /My Library/ })).toHaveAccessibleName(/2 entries/);
  await copyDialog.getByRole('radio', { name: /My Library/ }).check();
  await copyDialog.getByRole('button', { name: 'Copy Vocabulary Entry' }).click();
  await expect(copyDialog.getByRole('alert')).toHaveText('“My Library” already has “maleta”. Edit or delete that Vocabulary Entry first.');
  await copyDialog.getByRole('button', { name: 'Cancel' }).click();

  await switchLibrary(page, 'My Library');
  await entry(page, 'maleta').locator('summary').click();
  await expect(entry(page, 'maleta').locator('.vocabulary-sense')).toContainText('suitcase');
  await expect(entry(page, 'maleta').locator('.vocabulary-sense')).toContainText('Busco maleta aquí.');
  await expect(entry(page, 'maleta').locator('[data-ui="entry-collection"]')).toHaveCount(0);
  await expect(page.locator('[data-ui="library-meta"]')).toContainText('2 expressions');
});

test('the Copy dialog works by keyboard on a phone-sized screen and explains being offline', async ({ page }) => {
  const account = credentials();
  const { client, learningLanguageId } = await register(account);
  await capture(client, learningLanguageId, 'casa', 'house');
  await createLibrary(client, learningLanguageId, 'A considerably long Library name for small screens');

  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, account);
  await page.goto('/library');
  await entry(page, 'casa').locator('summary').click();
  const copyButton = entry(page, 'casa').getByRole('button', { name: 'Copy casa', exact: true });
  await copyButton.focus();
  await page.keyboard.press('Enter');

  const copyDialog = page.getByRole('dialog', { name: 'Copy “casa”' });
  const target = copyDialog.getByRole('radio', { name: /A considerably long Library name/ });
  await expect(target).toBeVisible();
  const box = await copyDialog.boundingBox();
  if (!box) throw new Error('The Copy dialog is not laid out.');
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();

  await page.context().setOffline(true);
  await expect(copyDialog.getByRole('status')).toHaveText('You are offline. Copying a Vocabulary Entry requires a connection.');
  await expect(copyDialog.getByRole('button', { name: 'Copy Vocabulary Entry' })).toBeDisabled();
  await page.context().setOffline(false);
  await expect(copyDialog.getByRole('button', { name: 'Copy Vocabulary Entry' })).toBeEnabled();

  await page.keyboard.press('Escape');
  await expect(copyDialog).toBeHidden();
  await expect(copyButton).toBeFocused();
  await page.keyboard.press('Enter');
  await target.focus();
  await page.keyboard.press('Space');
  await expect(target).toBeChecked();
  await page.keyboard.press('Enter');
  await expect(copyDialog).toBeHidden();
  await expect(page.getByText('Copied “casa” to “A considerably long Library name for small screens”.')).toBeVisible();
  await expect(entryList(page).getByText('casa', { exact: true })).toBeVisible();
});
