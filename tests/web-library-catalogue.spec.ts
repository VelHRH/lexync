import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { expect, test, type Browser, type Page } from '@playwright/test';

const supabaseUrl = process.env.LEXYNC_SUPABASE_URL ?? 'http://127.0.0.1:54321';
const supabasePublishableKey = process.env.LEXYNC_SUPABASE_PUBLISHABLE_KEY;

type Account = { email: string; password: string };

function credentials(role: string): Account {
  return {
    email: `web-library-catalogue-${role}-${Date.now()}-${crypto.randomUUID()}@example.test`,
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

async function capture(client: SupabaseClient, learningLanguageId: string, expression: string, translation: string, example?: string, exampleTranslation?: string) {
  const { error } = await client.rpc('capture_learning_language_entry', {
    p_answer_language_tag: 'en',
    p_expression: expression,
    p_learning_language_id: learningLanguageId,
    p_translation: translation,
    p_example: example ?? null,
    p_example_translation: exampleTranslation ?? null,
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

async function learnerPage(browser: Browser, account: Account) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await signIn(page, account);
  return page;
}

function libraryMeta(page: Page) {
  return page.locator('[data-ui="library-meta"]');
}

async function chooseLibraryAction(page: Page, action: string) {
  await page.getByRole('button', { name: 'Library actions' }).click();
  await page.getByRole('menuitem', { name: action }).click();
}

async function authorLibrary(name: string) {
  const author = credentials('author');
  const { client, learningLanguageId } = await register(author);
  await capture(client, learningLanguageId, 'viaje', 'trip', 'Un viaje largo.', 'A long trip.');
  for (let index = 2; index <= 10; index += 1) await capture(client, learningLanguageId, `palabra${index}`, `word ${index}`);
  const { data: libraries, error: overviewError } = await client.rpc('library_overview', { p_learning_language_id: learningLanguageId });
  if (overviewError) throw overviewError;
  const libraryId = (libraries as { id: string }[])[0].id;
  const renamed = await client.rpc('update_library', { p_library_id: libraryId, p_name: name, p_description: 'Words for the road' });
  if (renamed.error) throw renamed.error;
  const collection = await client.rpc('create_collection', { p_learning_language_id: learningLanguageId, p_name: 'Basics', p_library_id: libraryId });
  if (collection.error) throw collection.error;
  return author;
}

test('a Learner finds a Published Library in the Catalogue, previews it and adds it', async ({ browser }) => {
  const name = `Travel ${crypto.randomUUID().slice(0, 8)}`;
  const handle = `fox_${crypto.randomUUID().slice(0, 8)}`;
  const author = await authorLibrary(name);

  const authorPage = await learnerPage(browser, author);
  await authorPage.goto('/library');
  await chooseLibraryAction(authorPage, 'Publish Library');
  const publishDialog = authorPage.getByRole('dialog', { name: `Publish “${name}”` });
  await publishDialog.getByLabel('Public Handle').fill(handle);
  await publishDialog.getByRole('button', { name: 'Publish Library' }).click();
  await expect(publishDialog).toBeHidden();
  await expect(libraryMeta(authorPage)).toContainText('Published');

  await authorPage.goto('/catalogue');
  await authorPage.getByRole('searchbox', { name: 'Search Library names' }).fill(name);
  const ownRow = authorPage.getByRole('listitem').filter({ hasText: name });
  await expect(ownRow).toContainText('Yours');

  const reader = credentials('reader');
  await register(reader);
  const page = await learnerPage(browser, reader);
  await page.goto('/library');
  await page.getByRole('link', { name: 'Catalogue' }).click();
  await expect(page).toHaveURL('/catalogue');
  await expect(page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Library' })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('button', { name: /^Language Pair/ })).toContainText('Spanish');
  await page.getByRole('searchbox', { name: 'Search Library names' }).fill(name);

  const row = page.getByRole('listitem').filter({ hasText: name });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('Words for the road');
  await expect(row).toContainText(`@${handle}`);
  await expect(row).toContainText('10 entries');
  await expect(row).toContainText('1 collection');
  await expect(row).toContainText('0 added');
  await expect(row).not.toContainText(author.email);

  await row.getByRole('button', { name: `Preview ${name}` }).click();
  const preview = page.getByRole('dialog', { name });
  await expect(preview).toContainText(`@${handle}`);
  await expect(preview).toContainText('Spanish → English');
  await expect(preview.getByRole('list', { name: 'Collections' })).toContainText('Basics');
  const entries = preview.getByRole('list', { name: 'Vocabulary Entries' });
  await expect(entries.getByRole('listitem')).toHaveCount(10);
  await expect(entries).toContainText('viaje');
  await expect(entries).toContainText('trip');
  await expect(entries).toContainText('Un viaje largo.');
  await expect(entries).toContainText('A long trip.');

  await preview.getByRole('button', { name: 'Add to my Libraries' }).click();
  await expect(preview.getByRole('button', { name: 'Added' })).toBeDisabled();
  await preview.getByRole('button', { name: 'Close' }).click();
  await expect(row).toContainText('Added');
  await expect(row).toContainText('1 added');

  await page.reload();
  await page.getByRole('searchbox', { name: 'Search Library names' }).fill(name);
  await expect(row).toContainText('Added');

  await page.goto('/library');
  await page.locator('[data-ui="library-switcher"]').getByRole('button', { name: /^Library / }).click();
  await page.getByRole('option', { name: new RegExp(name) }).click();
  await expect(libraryMeta(page)).toContainText('10 expressions');
  await expect(libraryMeta(page)).toContainText(`Added from @${handle}`);
  await expect(page.getByText('viaje', { exact: true })).toBeVisible();

  await authorPage.goto('/library');
  await expect(libraryMeta(authorPage)).toContainText('1 Learner added');
});

test('the Catalogue fits a phone-sized screen', async ({ browser }) => {
  const name = `Phone ${crypto.randomUUID().slice(0, 8)}`;
  const author = await authorLibrary(name);
  const authorPage = await learnerPage(browser, author);
  await authorPage.goto('/library');
  await chooseLibraryAction(authorPage, 'Publish Library');
  const publishDialog = authorPage.getByRole('dialog', { name: `Publish “${name}”` });
  await publishDialog.getByLabel('Public Handle').fill(`phone_${crypto.randomUUID().slice(0, 8)}`);
  await publishDialog.getByRole('button', { name: 'Publish Library' }).click();
  await expect(publishDialog).toBeHidden();

  const reader = credentials('phone');
  await register(reader);
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  await signIn(page, reader);
  await page.goto('/catalogue');
  await page.getByRole('searchbox', { name: 'Search Library names' }).fill(name);
  const row = page.getByRole('listitem').filter({ hasText: name });
  await expect(row).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
  await row.getByRole('button', { name: `Preview ${name}` }).click();
  await expect(page.getByRole('dialog', { name })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
});
