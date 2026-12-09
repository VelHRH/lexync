import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { expect, test, type Browser, type Page } from '@playwright/test';

const supabaseUrl = process.env.LEXYNC_SUPABASE_URL ?? 'http://127.0.0.1:54321';
const supabasePublishableKey = process.env.LEXYNC_SUPABASE_PUBLISHABLE_KEY;

type Account = { email: string; password: string; username: string };

function credentials(role: string): Account {
  return {
    email: `web-reputation-${role}-${Date.now()}-${crypto.randomUUID()}@example.test`,
    password: `Lexync-${crypto.randomUUID()}-test`,
    username: `${role}_${crypto.randomUUID().slice(0, 8)}`,
  };
}

async function register(account: Account) {
  if (!supabasePublishableKey) throw new Error('LEXYNC_SUPABASE_PUBLISHABLE_KEY is required.');
  const client = createClient(supabaseUrl, supabasePublishableKey, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signUp({ email: account.email, password: account.password, options: { data: { username: account.username } } });
  if (error || !data.session) throw error ?? new Error('The local learner session is missing.');
  const { data: language, error: languageError } = await client.rpc('create_learning_language', { p_language_tag: 'es' });
  if (languageError) throw languageError;
  return { client, learningLanguageId: (language as { id: string }).id };
}

async function createLibrary(client: SupabaseClient, learningLanguageId: string, name: string, entryCount: number) {
  const { data, error } = await client.rpc('create_library', { p_learning_language_id: learningLanguageId, p_name: name, p_answer_language_tag: 'en' });
  if (error) throw error;
  const libraryId = (data as { id: string }).id;
  const prefix = name.toLowerCase().replace(/[^a-z]/g, '');
  for (let index = 1; index <= entryCount; index += 1) {
    const captured = await client.rpc('capture_learning_language_entry', {
      p_answer_language_tag: 'en',
      p_expression: `${prefix}${index}`,
      p_learning_language_id: learningLanguageId,
      p_translation: `word ${index}`,
      p_library_id: libraryId,
    });
    if (captured.error) throw captured.error;
  }
  return libraryId;
}

async function publish(client: SupabaseClient, libraryId: string) {
  const { error } = await client.rpc('publish_library', { p_library_id: libraryId });
  if (error) throw error;
}

async function signIn(page: Page, account: Account) {
  await page.goto('/auth/sign-in');
  await page.getByLabel('Email').fill(account.email);
  await page.getByLabel('Password').fill(account.password);
  await page.getByLabel('Password').press('Enter');
  await expect(page).toHaveURL('/');
}

async function learnerPage(browser: Browser, account: Account, viewport?: { width: number; height: number }) {
  const context = await browser.newContext(viewport ? { viewport } : {});
  const page = await context.newPage();
  await signIn(page, account);
  return page;
}

async function publishedAuthor() {
  const author = credentials('author');
  const { client, learningLanguageId } = await register(author);
  const suffix = crypto.randomUUID().slice(0, 6);
  const travel = `Travel ${suffix}`;
  const drafts = `Drafts ${suffix}`;
  await publish(client, await createLibrary(client, learningLanguageId, travel, 10));
  await createLibrary(client, learningLanguageId, drafts, 10);
  return { author, travel, drafts };
}

test('the profile shows Reputation and Rank, and the author page shows only published Libraries', async ({ browser }) => {
  const { author, travel, drafts } = await publishedAuthor();
  const reader = credentials('reader');
  const { client: readerClient } = await register(reader);
  const { data: page } = await readerClient.rpc('catalogue_libraries', { p_learning_language_tag: 'es', p_query: travel });
  const travelId = ((page as { libraries: { id: string }[] }).libraries)[0].id;
  const added = await readerClient.rpc('add_published_library', { p_library_id: travelId });
  if (added.error) throw added.error;

  const authorPage = await learnerPage(browser, author);
  await authorPage.goto('/profile');
  const reputation = authorPage.getByRole('region', { name: 'Reputation' });
  await expect(reputation.locator('[data-ui="profile-reputation-points"]')).toHaveText('20');
  await expect(reputation.locator('[data-ui="profile-rank"]')).toHaveText('Newcomer');
  await expect(reputation).toContainText('30 more to reach Collector');
  await expect(reputation.getByRole('progressbar', { name: 'Progress to Collector' })).toHaveAttribute('aria-valuenow', '20');

  await reputation.getByRole('link', { name: 'Open your author page' }).click();
  await expect(authorPage).toHaveURL(`/authors/${author.username}`);
  const authorSection = authorPage.locator('[data-ui="author-page"]');
  await expect(authorPage.getByRole('heading', { level: 1, name: `@${author.username}` })).toBeVisible();
  await expect(authorSection.locator('[data-ui="author-reputation"]')).toHaveText('20');
  await expect(authorSection.locator('[data-ui="author-rank"]')).toHaveText('Newcomer');
  const libraries = authorSection.getByRole('list', { name: 'Published Libraries', exact: true });
  await expect(libraries.getByRole('listitem')).toHaveCount(1);
  await expect(libraries).toContainText(travel);
  await expect(libraries).toContainText('1 added');
  await expect(libraries).toContainText('Yours');
  await expect(authorSection).not.toContainText(drafts);
  await expect(authorSection).not.toContainText(author.email);
});

test('a Learner opens an author page from the Catalogue and previews a Library there', async ({ browser }) => {
  const { author, travel, drafts } = await publishedAuthor();
  const reader = credentials('visitor');
  await register(reader);

  const page = await learnerPage(browser, reader);
  await page.goto('/catalogue');
  await page.getByRole('searchbox', { name: 'Search Library names' }).fill(travel);
  const row = page.getByRole('listitem').filter({ hasText: travel });
  await row.getByRole('link', { name: `@${author.username}` }).click();

  await expect(page).toHaveURL(`/authors/${author.username}`);
  await expect(page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Catalogue' })).toHaveAttribute('aria-current', 'page');
  const authorSection = page.locator('[data-ui="author-page"]');
  await expect(page.getByRole('heading', { level: 1, name: `@${author.username}` })).toBeVisible();
  await expect(authorSection.locator('[data-ui="author-reputation"]')).toHaveText('10');
  await expect(authorSection.locator('[data-ui="author-rank"]')).toHaveText('Newcomer');
  await expect(authorSection).not.toContainText(drafts);
  await expect(authorSection).not.toContainText(author.email);
  await expect(authorSection).not.toContainText('Daily Streak');

  await authorSection.getByRole('button', { name: `Preview ${travel}` }).click();
  const preview = page.getByRole('dialog', { name: travel });
  await expect(preview.getByRole('list', { name: 'Vocabulary Entries' }).getByRole('listitem')).toHaveCount(10);
  await preview.getByRole('button', { name: 'Add to My library' }).click();
  await expect(preview.getByRole('button', { name: 'Added' })).toBeDisabled();
  await preview.getByRole('button', { name: 'Close' }).click();
  await expect(authorSection.getByRole('listitem').filter({ hasText: travel })).toContainText('1 added');
});

test('an unknown Username has no author page', async ({ browser }) => {
  const reader = credentials('lost');
  await register(reader);
  const page = await learnerPage(browser, reader);
  await page.goto(`/authors/nobody_${crypto.randomUUID().slice(0, 8)}`);
  await expect(page.locator('[data-ui="author-page"]')).toContainText('No Learner has this username.');
  await expect(page.getByRole('link', { name: 'Back to the Catalogue' })).toBeVisible();
});

test('the author page and the Reputation card fit a phone-sized screen', async ({ browser }) => {
  const { author } = await publishedAuthor();
  const page = await learnerPage(browser, author, { width: 390, height: 844 });
  await page.goto('/profile');
  await expect(page.getByRole('region', { name: 'Reputation' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
  await page.goto(`/authors/${author.username}`);
  await expect(page.locator('[data-ui="author-page"]').getByRole('list', { name: 'Published Libraries', exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
});
