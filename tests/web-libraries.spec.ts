import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { expect, test, type Page } from '@playwright/test';

const supabaseUrl = process.env.LEXYNC_SUPABASE_URL ?? 'http://127.0.0.1:54321';
const supabasePublishableKey = process.env.LEXYNC_SUPABASE_PUBLISHABLE_KEY;

type Account = { email: string; password: string };
type LibrarySummary = { id: string; name: string };

function credentials(): Account {
  return {
    email: `web-libraries-${Date.now()}-${crypto.randomUUID()}@example.test`,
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

async function chooseLibraryAction(page: Page, action: string) {
  await page.getByRole('button', { name: 'Library actions' }).click();
  await page.getByRole('menuitem', { name: action }).click();
}

test('a Learner creates, switches between and renames Libraries', async ({ page }) => {
  const account = credentials();
  const { client, learningLanguageId } = await register(account);
  await capture(client, learningLanguageId, 'casa', 'house');

  await signIn(page, account);
  await page.goto('/library');

  await expect(librarySwitcher(page)).toContainText('My Library');
  await expect(entryList(page).getByText('casa', { exact: true })).toBeVisible();

  await chooseLibraryAction(page, 'New Library');
  const createDialog = page.getByRole('dialog', { name: 'Create Library' });
  await expect(createDialog.getByLabel('Answer Language')).toHaveValue('en');
  await createDialog.getByLabel('Library name').fill('  Travel  ');
  await createDialog.getByLabel('Description').fill('Words for the road');
  await createDialog.getByRole('button', { name: 'Create Library' }).click();

  await expect(createDialog).toBeHidden();
  await expect(librarySwitcher(page)).toContainText('Travel');
  await expect(page).toHaveURL(/\/library\?library=/);
  await expect(page.getByRole('heading', { name: 'This Library is empty.' })).toBeVisible();
  await expect(entryList(page).getByText('casa', { exact: true })).toHaveCount(0);

  const travel = (await libraries(client, learningLanguageId)).find((library) => library.name === 'Travel');
  if (!travel) throw new Error('The created Library is missing.');
  await capture(client, learningLanguageId, 'viaje', 'trip', travel.id);
  const { error: collectionError } = await client.rpc('create_collection', { p_learning_language_id: learningLanguageId, p_library_id: travel.id, p_name: 'Beach' });
  if (collectionError) throw collectionError;
  await page.reload();

  await expect(entryList(page).getByText('viaje', { exact: true })).toBeVisible();
  await expect(entryList(page).getByText('casa', { exact: true })).toHaveCount(0);
  await expect(page.locator('[data-ui="library-meta"]')).toContainText('1 collection');

  await librarySwitcher(page).click();
  const options = page.getByRole('listbox', { name: 'Libraries' });
  await expect(options.getByRole('option', { name: /My Library/ })).toContainText('1 entry · 0 collections');
  await expect(options.getByRole('option', { name: /Travel/ })).toContainText('1 entry · 1 collection');
  await options.getByRole('option', { name: /My Library/ }).click();

  await expect(librarySwitcher(page)).toContainText('My Library');
  await expect(entryList(page).getByText('casa', { exact: true })).toBeVisible();
  await expect(entryList(page).getByText('viaje', { exact: true })).toHaveCount(0);
  await expect(page.locator('[data-ui="library-meta"]')).toContainText('0 collections');

  await chooseLibraryAction(page, 'Rename Library');
  const renameDialog = page.getByRole('dialog', { name: 'Rename Library' });
  await expect(renameDialog.getByLabel('Library name')).toHaveValue('My Library');
  await renameDialog.getByLabel('Library name').fill('   ');
  await renameDialog.getByRole('button', { name: 'Save Library' }).click();
  await expect(renameDialog.getByRole('alert')).toHaveText('Library name is required.');
  await renameDialog.getByLabel('Library name').fill('Home basics');
  await renameDialog.getByRole('button', { name: 'Save Library' }).click();

  await expect(renameDialog).toBeHidden();
  await expect(librarySwitcher(page)).toContainText('Home basics');
  await page.reload();
  await expect(librarySwitcher(page)).toContainText('Home basics');
  await expect(entryList(page).getByText('casa', { exact: true })).toBeVisible();
});

test('the Library switcher fits a phone-sized screen', async ({ page }) => {
  const account = credentials();
  const { client, learningLanguageId } = await register(account);
  await capture(client, learningLanguageId, 'casa', 'house');
  const { error } = await client.rpc('create_library', { p_answer_language_tag: 'en', p_learning_language_id: learningLanguageId, p_name: 'A considerably long Library name for small screens' });
  if (error) throw error;

  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, account);
  await page.goto('/library');

  await librarySwitcher(page).click();
  await page.getByRole('listbox', { name: 'Libraries' }).getByRole('option', { name: /A considerably long Library name/ }).click();
  await expect(librarySwitcher(page)).toContainText('A considerably long Library name');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
});

test('the Library actions menu stays on a phone-sized screen', async ({ page }) => {
  const account = credentials();
  const { client, learningLanguageId } = await register(account);
  await capture(client, learningLanguageId, 'casa', 'house');

  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, account);
  await page.goto('/library');

  await page.getByRole('button', { name: 'Library actions' }).click();
  const menu = page.getByRole('menu', { name: 'Library actions' });
  await expect(menu.getByRole('menuitem', { name: 'New Library' })).toBeFocused();
  const box = await menu.boundingBox();
  if (!box) throw new Error('The Library actions menu is not laid out.');
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
});
