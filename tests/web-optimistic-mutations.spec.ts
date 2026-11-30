import { createClient } from '@supabase/supabase-js';
import { expect, test, type Page } from '@playwright/test';
import { openEntryCollectionPicker, removeFromCollectionButton } from './support/entry-collections';
import { expectActiveLearningLanguage, learningLanguageSwitcher } from './support/language-switcher';

const supabaseUrl = process.env.LEXYNC_SUPABASE_URL ?? 'http://127.0.0.1:54321';
const supabasePublishableKey = process.env.LEXYNC_SUPABASE_PUBLISHABLE_KEY;

function credentials(prefix: string) {
  return {
    email: `${prefix}-${Date.now()}-${crypto.randomUUID()}@example.test`,
    password: `Lexync-${crypto.randomUUID()}-test`,
  };
}

async function register(account: ReturnType<typeof credentials>, pairs: Array<[string, string]> = [['es', 'en']]) {
  if (!supabasePublishableKey) throw new Error('LEXYNC_SUPABASE_PUBLISHABLE_KEY is required.');
  const client = createClient(supabaseUrl, supabasePublishableKey, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signUp({ email: account.email, password: account.password });
  if (error || !data.session) throw error ?? new Error('The local learner session is missing.');
  const pairIds: string[] = [];
  for (const [target, reference] of pairs) {
    const result = await client.rpc('create_study_pair', { p_reference_language_tag: reference, p_target_language_tag: target });
    if (result.error) throw result.error;
    pairIds.push((result.data as { id: string }).id);
  }
  const { data: languages, error: languageError } = await client.from('learning_languages').select('id,language_tag');
  if (languageError || !languages) throw languageError ?? new Error('The Learning Language fixture is missing.');
  return { client, pairIds, languages: languages as Array<{ id: string; language_tag: string }> };
}

type Learner = Awaited<ReturnType<typeof register>>;

function languageId(learner: Learner, tag: string) {
  const language = learner.languages.find((item) => item.language_tag === tag);
  if (!language) throw new Error(`The ${tag} Learning Language fixture is missing.`);
  return language.id;
}

async function seedEntry(learner: Learner, expression: string, translation: string) {
  const { error } = await learner.client.rpc('capture_manual_entry', { p_example: '', p_expression: expression, p_study_pair_id: learner.pairIds[0], p_translation: translation });
  if (error) throw error;
}

async function seedCollection(learner: Learner, name: string) {
  const { data, error } = await learner.client.rpc('create_collection', { p_learning_language_id: languageId(learner, 'es'), p_name: name });
  if (error) throw error;
  return (data as { id: string }).id;
}

async function signIn(page: Page, account: ReturnType<typeof credentials>) {
  await page.goto('/auth/sign-in');
  await page.getByLabel('Email').fill(account.email);
  await page.getByLabel('Password').fill(account.password);
  await page.getByLabel('Password').press('Enter');
  await expect(page).toHaveURL('/');
}

function holdRpc(page: Page, name: string) {
  let release: (outcome: 'continue' | 'fail') => void = () => {};
  const released = new Promise<'continue' | 'fail'>((resolve) => { release = resolve; });
  const requested = page.waitForRequest(`**/rest/v1/rpc/${name}`);
  const responded = page.waitForResponse(`**/rest/v1/rpc/${name}`);
  responded.catch(() => {});
  void page.route(`**/rest/v1/rpc/${name}`, async (route) => {
    const outcome = await released;
    if (outcome === 'continue') return route.continue();
    return route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ code: 'XX000', message: 'Forced failure', details: null, hint: null }),
    });
  }, { times: 1 });
  return {
    requested,
    succeed: async () => {
      release('continue');
      await responded;
    },
    fail: () => release('fail'),
  };
}

function toasts(page: Page) {
  return page.locator('[data-ui="toast"]');
}

function entryCard(page: Page, expression: string) {
  return page.locator('summary').filter({ hasText: expression }).locator('..');
}

function entrySummary(page: Page, expression: string) {
  return page.locator('summary').filter({ has: page.getByRole('heading', { name: expression, exact: true }) });
}

function audioClipControls(page: Page) {
  return page.getByRole('group', { name: 'Audio Clip' });
}

async function openEntry(page: Page, expression: string) {
  await page.locator('summary').filter({ hasText: expression }).getByRole('heading', { name: expression }).click();
}

test.describe('Optimistic web mutations', () => {
  test('files a word into a Collection before the RPC resolves and rolls back when it fails', async ({ page }) => {
    const account = credentials('web-optimistic-membership');
    const learner = await register(account);
    await seedEntry(learner, 'hola', 'hello');
    await seedCollection(learner, 'Travel');

    await signIn(page, account);
    await page.goto('/library');
    await openEntry(page, 'hola');
    const entry = entryCard(page, 'hola');

    const held = holdRpc(page, 'add_collection_membership');
    await openEntryCollectionPicker(entry, 'hola');
    await entry.getByRole('option', { name: 'Travel', exact: true }).click();
    await held.requested;
    await expect(removeFromCollectionButton(entry, 'hola', 'Travel')).toBeVisible();
    held.fail();
    await expect(removeFromCollectionButton(entry, 'hola', 'Travel')).toHaveCount(0);
    await expect(toasts(page).filter({ hasText: 'Collection membership could not be added.' })).toBeVisible();

    const retried = holdRpc(page, 'add_collection_membership');
    await openEntryCollectionPicker(entry, 'hola');
    await entry.getByRole('option', { name: 'Travel', exact: true }).click();
    await retried.requested;
    await expect(removeFromCollectionButton(entry, 'hola', 'Travel')).toBeVisible();
    await retried.succeed();
    await page.reload();
    await openEntry(page, 'hola');
    const filed = entryCard(page, 'hola');
    await expect(removeFromCollectionButton(filed, 'hola', 'Travel')).toBeVisible();

    const removed = holdRpc(page, 'remove_collection_membership');
    await removeFromCollectionButton(filed, 'hola', 'Travel').click();
    await removed.requested;
    await expect(removeFromCollectionButton(filed, 'hola', 'Travel')).toHaveCount(0);
    removed.fail();
    await expect(removeFromCollectionButton(filed, 'hola', 'Travel')).toBeVisible();
    await expect(toasts(page).filter({ hasText: 'Collection membership could not be removed.' })).toBeVisible();
  });

  test('creates, renames and deletes Collections before their RPCs resolve and rolls each back on failure', async ({ page }) => {
    const account = credentials('web-optimistic-collections');
    const learner = await register(account);
    await seedCollection(learner, 'Travel');

    await signIn(page, account);
    await page.goto('/library');
    await page.locator('[data-ui="collection-shelf"]').getByRole('button', { name: /^All collections/ }).click();
    const allDialog = page.getByRole('dialog', { name: 'All collections' });

    const created = holdRpc(page, 'create_collection');
    await allDialog.getByRole('button', { name: 'New Collection' }).click();
    await page.getByLabel('Collection name').fill('Kitchen');
    await page.getByRole('dialog', { name: 'Create Collection' }).getByRole('button', { name: 'Create Collection' }).click();
    await created.requested;
    await expect(page.getByRole('dialog', { name: 'Create Collection' })).toHaveCount(0);
    await expect(allDialog.getByRole('button', { name: /^Kitchen/ })).toBeVisible();
    created.fail();
    await expect(allDialog.getByRole('button', { name: /^Kitchen/ })).toHaveCount(0);
    await expect(toasts(page).filter({ hasText: 'The Collection could not be created.' })).toBeVisible();

    const renamed = holdRpc(page, 'rename_collection');
    await allDialog.getByRole('button', { name: 'More actions for Travel' }).click();
    await allDialog.getByRole('menuitem', { name: 'Rename' }).click();
    await page.getByLabel('Collection name').fill('Trips');
    await page.getByRole('dialog', { name: 'Rename Collection' }).getByRole('button', { name: 'Save Collection' }).click();
    await renamed.requested;
    await expect(allDialog.getByRole('button', { name: /^Trips/ })).toBeVisible();
    renamed.fail();
    await expect(allDialog.getByRole('button', { name: /^Travel/ })).toBeVisible();
    await expect(allDialog.getByRole('button', { name: /^Trips/ })).toHaveCount(0);
    await expect(toasts(page).filter({ hasText: 'The Collection could not be renamed.' })).toBeVisible();

    const deleted = holdRpc(page, 'delete_collection');
    await allDialog.getByRole('button', { name: 'More actions for Travel' }).click();
    await allDialog.getByRole('menuitem', { name: 'Delete' }).click();
    await page.getByRole('dialog', { name: 'Delete Collection' }).getByRole('button', { name: 'Delete Collection' }).click();
    await deleted.requested;
    await expect(allDialog.getByRole('button', { name: /^Travel/ })).toHaveCount(0);
    deleted.fail();
    await expect(allDialog.getByRole('button', { name: /^Travel/ })).toBeVisible();
    await expect(toasts(page).filter({ hasText: 'The Collection could not be deleted.' })).toBeVisible();

    const createdAgain = holdRpc(page, 'create_collection');
    await allDialog.getByRole('button', { name: 'New Collection' }).click();
    await page.getByLabel('Collection name').fill('Kitchen');
    await page.getByRole('dialog', { name: 'Create Collection' }).getByRole('button', { name: 'Create Collection' }).click();
    await createdAgain.requested;
    await expect(allDialog.getByRole('button', { name: /^Kitchen/ })).toBeVisible();
    const revalidated = page.waitForResponse('**/rest/v1/rpc/collection_practice_readiness');
    await createdAgain.succeed();
    await revalidated;
    await allDialog.getByRole('button', { name: /^Kitchen/ }).click();
    await expect(page).toHaveURL(/\/library\?collection=[0-9a-f-]{36}$/);
    await expect(page.locator('[data-ui="collection-shelf"]').getByRole('button', { name: /^Kitchen/ })).toHaveAttribute('aria-pressed', 'true');
    await page.reload();
    await page.locator('[data-ui="collection-shelf"]').getByRole('button', { name: /^All collections/ }).click();
    await expect(allDialog.getByRole('button', { name: /^Kitchen/ })).toBeVisible();
  });

  test('edits and deletes a Vocabulary Entry before the RPC resolves and rolls each back on failure', async ({ page }) => {
    const account = credentials('web-optimistic-entry');
    const learner = await register(account);
    await seedEntry(learner, 'casa', 'house');

    await signIn(page, account);
    await page.goto('/library');
    await openEntry(page, 'casa');

    const updated = holdRpc(page, 'update_vocabulary_entry');
    await page.getByRole('button', { name: 'Edit casa' }).click();
    await page.getByLabel('Expression').fill('casita');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await updated.requested;
    await expect(entrySummary(page, 'casita')).toBeVisible();
    await expect(entrySummary(page, 'casa')).toHaveCount(0);
    updated.fail();
    await expect(entrySummary(page, 'casa')).toBeVisible();
    await expect(toasts(page).filter({ hasText: 'Changes could not be saved.' })).toBeVisible();
    await expect(page.getByLabel('Expression')).toHaveValue('casita');
    await page.getByRole('button', { name: 'Cancel' }).click();
    if (!(await page.getByRole('button', { name: 'Delete casa' }).isVisible())) await openEntry(page, 'casa');

    const deleted = holdRpc(page, 'delete_vocabulary_entry');
    await page.getByRole('button', { name: 'Delete casa' }).click();
    await page.getByRole('dialog', { name: 'Delete Vocabulary Entry' }).getByRole('button', { name: 'Delete Vocabulary Entry' }).click();
    await deleted.requested;
    await expect(page.getByRole('dialog', { name: 'Delete Vocabulary Entry' })).toHaveCount(0);
    await expect(entrySummary(page, 'casa')).toHaveCount(0);
    deleted.fail();
    await expect(entrySummary(page, 'casa')).toBeVisible();
    await expect(toasts(page).filter({ hasText: 'Vocabulary Entry could not be deleted.' })).toBeVisible();
    if (!(await page.getByRole('button', { name: 'Delete casa' }).isVisible())) await openEntry(page, 'casa');

    const deletedAgain = holdRpc(page, 'delete_vocabulary_entry');
    await page.getByRole('button', { name: 'Delete casa' }).click();
    await page.getByRole('dialog', { name: 'Delete Vocabulary Entry' }).getByRole('button', { name: 'Delete Vocabulary Entry' }).click();
    await deletedAgain.requested;
    await expect(entrySummary(page, 'casa')).toHaveCount(0);
    await deletedAgain.succeed();
    await page.reload();
    await expect(page.getByText('No vocabulary entries yet. Add your first one.')).toBeVisible();
  });

  test('changes an Audio Clip before its RPC resolves and rolls the removal back on failure', async ({ page }) => {
    const account = credentials('web-optimistic-audio');
    const learner = await register(account);
    await seedEntry(learner, 'casa', 'house');

    await signIn(page, account);
    await page.goto('/library');
    await openEntry(page, 'casa');

    const kept = holdRpc(page, 'set_vocabulary_entry_audio_clip');
    await audioClipControls(page).getByRole('button', { name: 'Record pronunciation' }).click();
    const stop = audioClipControls(page).getByRole('button', { name: 'Stop recording' });
    await expect(stop).toBeEnabled();
    await stop.click();
    await audioClipControls(page).getByRole('button', { name: 'Keep recording' }).click();
    await kept.requested;
    await expect(page.locator('[data-ui="vocabulary-row-audio"]').getByRole('button', { name: 'Play the pronunciation of casa' })).toBeVisible();
    await kept.succeed();
    await expect(audioClipControls(page).getByRole('button', { name: 'Remove recording' })).toBeVisible();

    const removed = holdRpc(page, 'set_vocabulary_entry_audio_clip');
    await audioClipControls(page).getByRole('button', { name: 'Remove recording' }).click();
    await removed.requested;
    await expect(audioClipControls(page).getByText('No pronunciation yet')).toBeVisible();
    removed.fail();
    await expect(audioClipControls(page).getByRole('button', { name: 'Remove recording' })).toBeVisible();
    await expect(toasts(page).filter({ hasText: 'could not be removed' })).toBeVisible();
  });

  test('saves a word from the capture dialog before the RPC resolves and rolls it back on failure', async ({ page }) => {
    const account = credentials('web-optimistic-capture');
    await register(account);

    await signIn(page, account);
    await page.goto('/library');
    await expect(page.getByText('No vocabulary entries yet. Add your first one.')).toBeVisible();

    async function saveWord() {
      await page.getByRole('button', { name: 'Add vocabulary' }).click();
      await page.getByLabel('Expression').fill('descubrir');
      await page.getByLabel('Answer Language').fill('en');
      await page.getByLabel('Translation', { exact: true }).fill('to discover');
      await page.getByRole('button', { name: 'Save Vocabulary Entry' }).click();
    }

    const failed = holdRpc(page, 'capture_learning_language_entry');
    await saveWord();
    await failed.requested;
    await expect(page.getByLabel('Expression')).toHaveCount(0);
    await expect(entrySummary(page, 'descubrir')).toBeVisible();
    failed.fail();
    await expect(entrySummary(page, 'descubrir')).toHaveCount(0);
    await expect(toasts(page).filter({ hasText: '“descubrir” could not be saved.' })).toBeVisible();
    await expect(page.getByLabel('Expression')).toHaveValue('descubrir');
    await expect(page.getByLabel('Translation', { exact: true })).toHaveValue('to discover');

    const saved = holdRpc(page, 'capture_learning_language_entry');
    await page.getByRole('button', { name: 'Save Vocabulary Entry' }).click();
    await saved.requested;
    await expect(page.getByLabel('Expression')).toHaveCount(0);
    await expect(entrySummary(page, 'descubrir')).toBeVisible();
    await saved.succeed();
    await expect(toasts(page).filter({ hasText: 'Saved “descubrir” to your vocabulary.' })).toBeVisible();
    await page.reload();
    await expect(entrySummary(page, 'descubrir')).toBeVisible();
  });

  test('switches, adds and removes Learning Languages before their RPCs resolve and rolls each back on failure', async ({ page }) => {
    const account = credentials('web-optimistic-languages');
    const learner = await register(account, [['es', 'en'], ['fr', 'en']]);
    const spanish = languageId(learner, 'es');
    const french = languageId(learner, 'fr');

    await signIn(page, account);
    await page.goto('/settings');
    await expectActiveLearningLanguage(page, spanish);

    const switched = holdRpc(page, 'set_active_learning_language');
    await learningLanguageSwitcher(page).click();
    await page.locator(`.language-switcher-menu [role="option"][data-value="${french}"]`).click();
    await switched.requested;
    await expectActiveLearningLanguage(page, french);
    switched.fail();
    await expectActiveLearningLanguage(page, spanish);
    await expect(toasts(page).filter({ hasText: 'The Learning Language could not be switched.' })).toBeVisible();

    const languagesSection = page.getByRole('region', { name: 'Learning Languages' });
    const addForm = languagesSection.locator('form');
    const added = holdRpc(page, 'create_learning_language');
    await addForm.getByLabel('Learning Language', { exact: true }).fill('de');
    await addForm.getByRole('button', { name: 'Add Learning Language' }).click();
    await added.requested;
    await expect(languagesSection.getByText('de', { exact: true })).toBeVisible();
    added.fail();
    await expect(languagesSection.getByText('de', { exact: true })).toHaveCount(0);
    await expect(toasts(page).filter({ hasText: 'The Learning Language could not be added.' })).toBeVisible();
    await expect(addForm.getByLabel('Learning Language', { exact: true })).toHaveValue('de');

    const removed = holdRpc(page, 'remove_learning_language');
    await languagesSection.getByRole('button', { name: 'Remove fr' }).click();
    await removed.requested;
    await expect(languagesSection.getByRole('button', { name: 'Remove fr' })).toHaveCount(0);
    removed.fail();
    await expect(languagesSection.getByRole('button', { name: 'Remove fr' })).toBeVisible();
    await expect(toasts(page).filter({ hasText: 'The Learning Language could not be removed.' })).toBeVisible();

    const addedAgain = holdRpc(page, 'create_learning_language');
    await addForm.getByRole('button', { name: 'Add Learning Language' }).click();
    await addedAgain.requested;
    await expect(languagesSection.getByText('de', { exact: true })).toBeVisible();
    await addedAgain.succeed();
    await expect(languagesSection.getByRole('button', { name: 'Remove de' })).toBeEnabled();
    await page.reload();
    await expect(languagesSection.getByText('de', { exact: true })).toBeVisible();
  });

  test('discards a Lesson before the RPC resolves and restores it when the discard fails', async ({ page }) => {
    const account = credentials('web-optimistic-discard');
    const learner = await register(account);
    await seedEntry(learner, 'casa', 'house');
    await seedEntry(learner, 'perro', 'dog');
    const { error } = await learner.client.rpc('start_or_resume_vocabulary_lesson', { p_learning_language_id: languageId(learner, 'es') });
    if (error) throw error;

    await signIn(page, account);
    await page.goto('/lessons');
    const banner = page.locator('[data-ui="lesson-in-progress"]');
    await expect(banner).toBeVisible();

    const discarded = holdRpc(page, 'discard_lesson');
    await banner.getByRole('button', { name: 'Discard Lesson' }).click();
    await page.getByRole('dialog', { name: 'Discard this Lesson?' }).getByRole('button', { name: 'Discard Lesson' }).click();
    await discarded.requested;
    await expect(page.getByRole('dialog', { name: 'Discard this Lesson?' })).toHaveCount(0);
    await expect(banner).toHaveCount(0);
    discarded.fail();
    await expect(banner).toBeVisible();
    await expect(toasts(page).filter({ hasText: 'The Lesson could not be discarded.' })).toBeVisible();

    const discardedAgain = holdRpc(page, 'discard_lesson');
    await banner.getByRole('button', { name: 'Discard Lesson' }).click();
    await page.getByRole('dialog', { name: 'Discard this Lesson?' }).getByRole('button', { name: 'Discard Lesson' }).click();
    await discardedAgain.requested;
    await expect(banner).toHaveCount(0);
    await discardedAgain.succeed();
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Lessons', level: 1 })).toBeVisible();
    await expect(banner).toHaveCount(0);
  });
});
