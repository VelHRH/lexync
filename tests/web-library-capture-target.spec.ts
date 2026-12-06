import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { expect, test, type Page } from '@playwright/test';

const supabaseUrl = process.env.LEXYNC_SUPABASE_URL ?? 'http://127.0.0.1:54321';
const supabasePublishableKey = process.env.LEXYNC_SUPABASE_PUBLISHABLE_KEY;

type Account = { email: string; password: string };
type LibrarySummary = { id: string; name: string; is_default: boolean };

function credentials(): Account {
  return {
    email: `web-library-capture-target-${Date.now()}-${crypto.randomUUID()}@example.test`,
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

async function capture(client: SupabaseClient, learningLanguageId: string, expression: string, translation: string) {
  const { error } = await client.rpc('capture_learning_language_entry', {
    p_answer_language_tag: 'en',
    p_expression: expression,
    p_learning_language_id: learningLanguageId,
    p_translation: translation,
  });
  if (error) throw error;
}

async function createLibrary(client: SupabaseClient, learningLanguageId: string, name: string) {
  const { data, error } = await client.rpc('create_library', { p_answer_language_tag: 'en', p_learning_language_id: learningLanguageId, p_name: name });
  if (error) throw error;
  return (data as { id: string }).id;
}

async function libraries(client: SupabaseClient, learningLanguageId: string) {
  const { data, error } = await client.rpc('library_overview', { p_learning_language_id: learningLanguageId });
  if (error) throw error;
  return data as LibrarySummary[];
}

async function libraryOf(client: SupabaseClient, expression: string) {
  const { data, error } = await client.from('learning_vocabulary_entries').select('library_id').eq('expression', expression);
  if (error) throw error;
  return (data ?? []).map((row) => row.library_id as string).sort();
}

async function signIn(page: Page, account: Account) {
  await page.goto('/auth/sign-in');
  await page.getByLabel('Email').fill(account.email);
  await page.getByLabel('Password').fill(account.password);
  await page.getByLabel('Password').press('Enter');
  await expect(page).toHaveURL('/');
}

function captureDialog(page: Page) {
  return page.locator('[data-ui="vocabulary-capture-dialog"]');
}

async function chooseOption(page: Page, label: string, option: string) {
  const picker = page.getByRole('combobox', { name: label });
  await picker.click();
  await page.getByRole('listbox', { name: label }).getByRole('option', { name: new RegExp(`^${option}`) }).click();
  await expect(picker).toHaveValue(option);
}

test.describe('web capture into a chosen Library', () => {
  test('a Learner changes the Default Library of a Language Pair in Settings', async ({ page }) => {
    const account = credentials();
    const { client, learningLanguageId } = await register(account);
    await capture(client, learningLanguageId, 'casa', 'house');
    await createLibrary(client, learningLanguageId, 'Travel');
    await signIn(page, account);

    await page.goto('/settings');
    const defaults = page.getByRole('region', { name: 'Default Libraries' });
    const picker = defaults.getByRole('combobox', { name: 'Default Library for answers in English' });
    await expect(picker).toHaveValue('My Library');

    await chooseOption(page, 'Default Library for answers in English', 'Travel');
    await expect(page.getByText('Travel is now the Default Library for answers in English.')).toBeVisible();
    await expect.poll(async () => (await libraries(client, learningLanguageId)).filter((library) => library.is_default).map((library) => library.name)).toEqual(['Travel']);

    await page.reload();
    await expect(page.getByRole('region', { name: 'Default Libraries' }).getByRole('combobox', { name: 'Default Library for answers in English' })).toHaveValue('Travel');
  });

  test('the capture dialog preselects the Default Library and captures into the chosen Library', async ({ page }) => {
    const account = credentials();
    const { client, learningLanguageId } = await register(account);
    await capture(client, learningLanguageId, 'casa', 'house');
    const travelId = await createLibrary(client, learningLanguageId, 'Travel');
    const myLibraryId = (await libraries(client, learningLanguageId)).find((library) => library.name === 'My Library')!.id;
    await signIn(page, account);

    await page.goto('/library');
    await page.getByRole('button', { name: 'Add vocabulary' }).click();
    const dialog = captureDialog(page);
    await expect(dialog.getByRole('combobox', { name: 'Library' })).toHaveValue('My Library');

    await chooseOption(page, 'Library', 'Travel');
    await dialog.getByLabel('Expression', { exact: true }).fill('playa');
    await dialog.getByLabel('Answer Language', { exact: true }).fill('en');
    await dialog.getByLabel('Translation', { exact: true }).fill('beach');
    await dialog.getByRole('button', { name: 'Save Vocabulary Entry' }).click();
    await expect(page.getByText('Saved “playa” to Travel.')).toBeVisible();
    await expect.poll(() => libraryOf(client, 'playa')).toEqual([travelId]);

    await page.getByRole('button', { name: 'Add vocabulary' }).click();
    await expect(dialog.getByRole('combobox', { name: 'Library' })).toHaveValue('My Library');
    await dialog.getByLabel('Expression', { exact: true }).fill('casa');
    await dialog.getByLabel('Answer Language', { exact: true }).fill('en');
    await dialog.getByLabel('Translation', { exact: true }).fill('home');
    await expect(dialog.getByText('“casa” is already in Travel')).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Save Vocabulary Entry' }).click();
    await expect(page.getByText('Saved “casa” to My Library.')).toBeVisible();
    await expect.poll(() => libraryOf(client, 'casa')).toEqual([myLibraryId]);
  });

  test('the capture dialog names the other Library that has the Expression and lets the Learner proceed', async ({ page }) => {
    const account = credentials();
    const { client, learningLanguageId } = await register(account);
    await capture(client, learningLanguageId, 'casa', 'house');
    const travelId = await createLibrary(client, learningLanguageId, 'Travel');
    await signIn(page, account);

    await page.goto('/library');
    await page.getByRole('button', { name: 'Add vocabulary' }).click();
    const dialog = captureDialog(page);
    await chooseOption(page, 'Library', 'Travel');
    await dialog.getByLabel('Expression', { exact: true }).fill('Casa');
    await expect(dialog.getByRole('status').filter({ hasText: '“Casa” is already in My Library. Saving adds a separate Vocabulary Entry to Travel.' })).toBeVisible();

    await chooseOption(page, 'Library', 'My Library');
    await expect(dialog.getByText('is already in My Library')).toHaveCount(0);
    await chooseOption(page, 'Library', 'Travel');
    await expect(dialog.getByText('“Casa” is already in My Library.', { exact: false })).toBeVisible();

    await dialog.getByLabel('Answer Language', { exact: true }).fill('en');
    await dialog.getByLabel('Translation', { exact: true }).fill('home');
    await dialog.getByRole('button', { name: 'Save Vocabulary Entry' }).click();
    await expect(page.getByText('Saved “Casa” to Travel.')).toBeVisible();
    await expect.poll(async () => (await libraryOf(client, 'Casa')).concat(await libraryOf(client, 'casa')).length).toBe(2);
    await expect.poll(() => libraryOf(client, 'Casa')).toEqual([travelId]);
  });
});
