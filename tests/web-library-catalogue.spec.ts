import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { expect, test, type Browser, type Page } from '@playwright/test';

const supabaseUrl = process.env.LEXYNC_SUPABASE_URL ?? 'http://127.0.0.1:54321';
const supabasePublishableKey = process.env.LEXYNC_SUPABASE_PUBLISHABLE_KEY;

type Account = { email: string; password: string; username: string };

function credentials(role: string): Account {
  return {
    email: `web-library-catalogue-${role}-${Date.now()}-${crypto.randomUUID()}@example.test`,
    password: `Lexync-${crypto.randomUUID()}-test`,
    username: `${role}_${crypto.randomUUID().slice(0, 8)}`,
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
  return { client, learnerId: data.session.user.id, learningLanguageId: language.id as string };
}

async function capture(client: SupabaseClient, learningLanguageId: string, expression: string, translation: string, example?: string, exampleTranslation?: string) {
  const { data, error } = await client.rpc('capture_learning_language_entry', {
    p_answer_language_tag: 'en',
    p_expression: expression,
    p_learning_language_id: learningLanguageId,
    p_translation: translation,
    p_example: example ?? null,
    p_example_translation: exampleTranslation ?? null,
  });
  if (error) throw error;
  return (data as { vocabularyEntryId: string }).vocabularyEntryId;
}

async function recordClip(client: SupabaseClient, learnerId: string, learningLanguageId: string, entryId: string) {
  const path = `${learnerId}/${learningLanguageId}/${entryId}/${crypto.randomUUID()}.webm`;
  const { error: uploadError } = await client.storage.from('vocabulary-audio-clips').upload(path, new Blob([new Uint8Array([26, 69, 223, 163])], { type: 'audio/webm' }), { contentType: 'audio/webm' });
  if (uploadError) throw uploadError;
  const { error } = await client.rpc('set_vocabulary_entry_audio_clip', { p_audio_clip_duration_ms: 600, p_audio_clip_path: path, p_learning_vocabulary_entry_id: entryId });
  if (error) throw error;
  return path;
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
  const { client, learnerId, learningLanguageId } = await register(author);
  const clipPath = await recordClip(client, learnerId, learningLanguageId, await capture(client, learningLanguageId, 'viaje', 'trip', 'Un viaje largo.', 'A long trip.'));
  for (let index = 2; index <= 10; index += 1) await capture(client, learningLanguageId, `palabra${index}`, `word ${index}`);
  const { data: libraries, error: overviewError } = await client.rpc('library_overview', { p_learning_language_id: learningLanguageId });
  if (overviewError) throw overviewError;
  const libraryId = (libraries as { id: string }[])[0].id;
  const renamed = await client.rpc('update_library', { p_library_id: libraryId, p_name: name, p_description: 'Words for the road' });
  if (renamed.error) throw renamed.error;
  const collection = await client.rpc('create_collection', { p_learning_language_id: learningLanguageId, p_name: 'Basics', p_library_id: libraryId });
  if (collection.error) throw collection.error;
  return { author, clipPath, client, libraryId };
}

test('a Learner finds a Published Library in the Catalogue, previews it and adds it', async ({ browser }) => {
  const name = `Travel ${crypto.randomUUID().slice(0, 8)}`;
  const { author, clipPath } = await authorLibrary(name);
  const handle = author.username;

  const authorPage = await learnerPage(browser, author);
  await authorPage.goto('/library');
  await chooseLibraryAction(authorPage, 'Publish Library');
  const publishDialog = authorPage.getByRole('dialog', { name: `Publish “${name}”` });
  await publishDialog.getByRole('button', { name: 'Publish Library' }).click();
  await expect(publishDialog).toBeHidden();
  await expect(libraryMeta(authorPage)).toContainText('Published');

  await authorPage.goto('/catalogue');
  await authorPage.getByRole('searchbox', { name: 'Search Library names' }).fill(name);
  const ownRow = authorPage.getByRole('listitem').filter({ hasText: name });
  await expect(ownRow).toContainText('Yours');

  const reader = credentials('reader');
  const { client: readerClient } = await register(reader);
  const { error: publishedClipError } = await readerClient.storage.from('vocabulary-audio-clips').createSignedUrl(clipPath, 60);
  expect(publishedClipError).toBeNull();
  const page = await learnerPage(browser, reader);
  const navigation = page.getByRole('navigation', { name: 'Main navigation' });
  await navigation.getByRole('link', { name: 'Catalogue' }).click();
  await expect(page).toHaveURL('/catalogue');
  await expect(navigation.getByRole('link', { name: 'Catalogue' })).toHaveAttribute('aria-current', 'page');
  await expect(navigation.getByRole('link', { name: 'My library' })).not.toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('button', { name: /Language Pair/ })).toHaveCount(0);
  await expect(page.locator('[data-ui="library-catalogue"]')).toContainText('Spanish Libraries other Learners published');
  await page.getByRole('searchbox', { name: 'Search Library names' }).fill(name);

  const row = page.getByRole('listitem').filter({ hasText: name });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('Words for the road');
  await expect(row.locator('[data-ui="catalogue-author"]')).toHaveText(`by @${handle}`);
  await expect(row).toContainText('Answers in English');
  await expect(row).toContainText('1 Audio Clip');
  await expect(row).toContainText('10 entries');
  await expect(row).toContainText('1 collection');
  await expect(row).toContainText('0 added');
  await expect(row).not.toContainText(author.email);

  await row.getByRole('button', { name: `Preview ${name}` }).click();
  const preview = page.getByRole('dialog', { name });
  await expect(preview.locator('[data-ui="catalogue-author"]')).toHaveText(`by @${handle}`);
  await expect(preview).toContainText('Answers in English');
  await expect(preview.getByRole('button', { name: 'Play the pronunciation of viaje' })).toBeVisible();
  await expect(preview.getByRole('list', { name: 'Collections' })).toContainText('Basics');
  const entries = preview.getByRole('list', { name: 'Vocabulary Entries' });
  await expect(entries.getByRole('listitem')).toHaveCount(10);
  await expect(entries).toContainText('viaje');
  await expect(entries).toContainText('trip');
  await expect(entries).toContainText('Un viaje largo.');
  await expect(entries).toContainText('A long trip.');

  await preview.getByRole('button', { name: 'Add to My library' }).click();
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
  await expect(page.getByRole('button', { name: 'Play the pronunciation of viaje' })).toBeVisible();

  await authorPage.goto('/library');
  await expect(libraryMeta(authorPage)).toContainText('1 Learner added');
});

test('a Library Copy plays the author\'s Example Audio Clip', async ({ browser }) => {
  const name = `Sentences ${crypto.randomUUID().slice(0, 8)}`;
  const { client, libraryId } = await authorLibrary(name);
  const { data: example, error: exampleError } = await client.from('examples').select('id,learner_id').eq('text', 'Un viaje largo.').single();
  if (exampleError || !example) throw exampleError ?? new Error('The Example fixture is missing.');
  const examplePath = `${example.learner_id}/examples/${example.id}/${crypto.randomUUID()}.webm`;
  const { error: uploadError } = await client.storage.from('vocabulary-audio-clips').upload(examplePath, new Blob([new Uint8Array([26, 69, 223, 163])], { type: 'audio/webm' }), { contentType: 'audio/webm' });
  if (uploadError) throw uploadError;
  const recorded = await client.rpc('set_example_audio_clip', { p_example_id: example.id, p_audio_clip_path: examplePath, p_audio_clip_duration_ms: 1400 });
  if (recorded.error) throw recorded.error;
  const published = await client.rpc('publish_library', { p_library_id: libraryId });
  if (published.error) throw published.error;

  const reader = credentials('example-reader');
  await register(reader);
  const page = await learnerPage(browser, reader);
  await page.goto('/catalogue');
  await page.getByRole('searchbox', { name: 'Search Library names' }).fill(name);
  await page.getByRole('listitem').filter({ hasText: name }).getByRole('button', { name: `Preview ${name}` }).click();
  const preview = page.getByRole('dialog', { name });
  await expect(preview.getByRole('button', { name: 'Play the recording of Un viaje largo.' })).toBeVisible();
  await preview.getByRole('button', { name: 'Add to My library' }).click();
  await expect(preview.getByRole('button', { name: 'Added' })).toBeDisabled();
  await preview.getByRole('button', { name: 'Close' }).click();

  await page.goto('/library');
  await page.locator('[data-ui="library-switcher"]').getByRole('button', { name: /^Library / }).click();
  await page.getByRole('option', { name: new RegExp(name) }).click();
  await page.locator('summary').filter({ hasText: 'viaje' }).click();
  const player = page.locator('.vocabulary-sense-example').getByRole('button', { name: 'Play the recording of Un viaje largo.' });
  await expect(player).toBeVisible();
  await player.click();
  await expect(page.locator('audio[data-ui="example-audio-clip"]')).toHaveAttribute('src', new RegExp(`/object/sign/vocabulary-audio-clips/${examplePath}\\?token=`));
});

test('the Catalogue fits a phone-sized screen', async ({ browser }) => {
  const name = `Phone ${crypto.randomUUID().slice(0, 8)}`;
  const { author } = await authorLibrary(name);
  const authorPage = await learnerPage(browser, author);
  await authorPage.goto('/library');
  await chooseLibraryAction(authorPage, 'Publish Library');
  const publishDialog = authorPage.getByRole('dialog', { name: `Publish “${name}”` });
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

test('a Learner reports a Published Library once with a reason', async ({ browser }) => {
  const name = `Report ${crypto.randomUUID().slice(0, 8)}`;
  const { client: authorClient, libraryId } = await authorLibrary(name);
  const published = await authorClient.rpc('publish_library', { p_library_id: libraryId });
  if (published.error) throw published.error;

  const reader = credentials('reporter');
  await register(reader);
  const page = await learnerPage(browser, reader);
  await page.goto('/catalogue');
  await page.getByRole('searchbox', { name: 'Search Library names' }).fill(name);
  const row = page.getByRole('listitem').filter({ hasText: name });
  await row.getByRole('button', { name: `Preview ${name}` }).click();
  const preview = page.getByRole('dialog', { name });

  await preview.getByRole('button', { name: 'Report Library' }).click();
  const report = preview.getByRole('form', { name: 'Report this Library' });
  const reason = report.getByRole('textbox', { name: 'Why are you reporting it?' });
  await expect(reason).toBeFocused();
  await report.getByRole('button', { name: 'Send report' }).click();
  await expect(report.getByRole('alert')).toHaveText('Give a reason for the report.');
  await reason.fill('The translations are offensive.');
  await report.getByRole('button', { name: 'Send report' }).click();
  await expect(report).toBeHidden();
  await expect(page.getByText(`Report about “${name}” sent.`)).toBeVisible();
  await expect(preview.locator('[data-ui="catalogue-report-status"]')).toHaveText('You reported this Library.');
  await expect(preview.getByRole('button', { name: 'Report Library' })).toHaveCount(0);

  await page.reload();
  await page.getByRole('searchbox', { name: 'Search Library names' }).fill(name);
  await row.getByRole('button', { name: `Preview ${name}` }).click();
  await expect(preview.locator('[data-ui="catalogue-report-status"]')).toHaveText('You reported this Library.');
  await expect(preview.getByRole('button', { name: 'Report Library' })).toHaveCount(0);
});
