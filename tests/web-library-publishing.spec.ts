import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { expect, test, type Page } from '@playwright/test';

const supabaseUrl = process.env.LEXYNC_SUPABASE_URL ?? 'http://127.0.0.1:54321';
const supabasePublishableKey = process.env.LEXYNC_SUPABASE_PUBLISHABLE_KEY;

type Account = { email: string; password: string };

function credentials(): Account {
  return {
    email: `web-library-publishing-${Date.now()}-${crypto.randomUUID()}@example.test`,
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

test('a Learner publishes a Library under a Public Handle and unpublishes it', async ({ page }) => {
  const other = await register(credentials());
  const takenHandle = `taken_${crypto.randomUUID().slice(0, 8)}`;
  const { error: handleError } = await other.client.rpc('set_public_handle', { p_handle: takenHandle });
  if (handleError) throw handleError;

  const account = credentials();
  const { client, learningLanguageId } = await register(account);
  for (let index = 1; index <= 9; index += 1) await capture(client, learningLanguageId, `palabra${index}`, `word ${index}`);

  await signIn(page, account);
  await page.goto('/library');
  await expect(librarySwitcher(page)).toContainText('My Library');

  await chooseLibraryAction(page, 'Publish Library');
  const dialog = page.getByRole('dialog', { name: 'Publish “My Library”' });
  await expect(dialog.getByRole('list', { name: 'Shared when published' })).toContainText('Senses with Translations in English');
  await expect(dialog.getByRole('list', { name: 'Never shared' })).toContainText('Audio Clips');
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
  await expect(dialog).not.toContainText(account.email);
  const handle = dialog.getByLabel('Public Handle');
  await handle.fill('a b');
  await dialog.getByRole('button', { name: 'Publish Library' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('A Public Handle uses 3 to 30 letters, digits, underscores or hyphens.');
  await handle.fill(takenHandle.toUpperCase());
  await dialog.getByRole('button', { name: 'Publish Library' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('That Public Handle is taken.');
  const ownHandle = `fox_${crypto.randomUUID().slice(0, 8)}`;
  await handle.fill(ownHandle);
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
  await expect(dialog).toContainText(`@${ownHandle}`);
  await expect(dialog.getByLabel('Public Handle')).toHaveCount(0);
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
