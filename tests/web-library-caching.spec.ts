import { createClient } from '@supabase/supabase-js';
import { expect, test, type Page } from '@playwright/test';
import { expectActiveLearningLanguage, selectLearningLanguage } from './support/language-switcher';
import { materialsLinkName } from './support/navigation';
import { chooseProgressState } from './support/library-filter';
import { addEntryToCollection, removeFromCollectionButton } from './support/entry-collections';

const supabaseUrl = process.env.LEXYNC_SUPABASE_URL ?? 'http://127.0.0.1:54321';
const supabasePublishableKey = process.env.LEXYNC_SUPABASE_PUBLISHABLE_KEY;

function credentials(prefix = 'web-library-caching') {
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
  return { client, pairIds };
}

async function signIn(page: Page, account: ReturnType<typeof credentials>) {
  await page.goto('/auth/sign-in');
  await page.getByLabel('Email').fill(account.email);
  await page.getByLabel('Password').fill(account.password);
  await page.getByLabel('Password').press('Enter');
  await expect(page).toHaveURL('/');
}

async function createEntry(client: Awaited<ReturnType<typeof register>>['client'], pairId: string, expression: string, translation: string) {
  const { data, error } = await client.rpc('capture_manual_entry', {
    p_example: '',
    p_expression: expression,
    p_study_pair_id: pairId,
    p_translation: translation,
  });
  if (error) throw error;
  return data as { vocabularyEntryId: string };
}

async function learningLanguages(client: Awaited<ReturnType<typeof register>>['client']) {
  const { data, error } = await client.from('learning_languages').select('id,language_tag').order('created_at');
  if (error || !data) throw error ?? new Error('The Learning Language fixtures are missing.');
  return data;
}

async function createCollection(page: Page, name: string) {
  await page.locator('[data-ui="collection-shelf"]').getByRole('button', { name: /^All collections/ }).click();
  const allCollections = page.getByRole('dialog', { name: 'All collections' });
  await allCollections.getByRole('button', { name: 'New Collection' }).click();
  const dialog = page.getByRole('dialog', { name: 'Create Collection' });
  await page.getByLabel('Collection name').fill(name);
  await dialog.getByRole('button', { name: 'Create Collection' }).click();
  await expect(dialog).toBeHidden();
  await allCollections.getByRole('button', { name: 'Close' }).click();
  await expect(allCollections).toBeHidden();
}

async function selectCollectionScope(page: Page, name: string | RegExp) {
  const shelf = page.locator('[data-ui="collection-shelf"]');
  const card = shelf.getByRole('button', { name });
  if (await card.count() === 0) {
    await shelf.getByRole('button', { name: /^All collections/ }).click();
    await page.getByRole('dialog', { name: 'All collections' }).getByRole('button', { name }).first().click();
  } else {
    await card.click();
  }
  await expect(card).toHaveAttribute('aria-pressed', 'true');
}

async function chooseCollectionAction(page: Page, name: string, action: 'Rename' | 'Delete') {
  await page.locator('[data-ui="collection-shelf"]').getByRole('button', { name: /^All collections/ }).click();
  const allCollections = page.getByRole('dialog', { name: 'All collections' });
  await allCollections.getByRole('button', { name: `More actions for ${name}` }).click();
  await allCollections.getByRole('menuitem', { name: action }).click();
  return allCollections;
}

async function ensureEntryExpanded(page: Page, expression: string) {
  const summary = page.locator('summary').filter({ hasText: expression });
  const entry = summary.locator('..');
  if (!(await entry.evaluate((element) => (element as HTMLDetailsElement).open))) await summary.click();
  return entry;
}

function trackRequests(page: Page, pattern: RegExp) {
  let urls: string[] = [];
  page.on('request', (request) => {
    if (pattern.test(request.url())) urls.push(request.url());
  });
  return {
    count: () => urls.length,
    reset: () => { urls = []; },
  };
}

function trackLibraryRequests(page: Page) {
  return trackRequests(page, /\/rest\/v1\/(rpc\/library_page|collections)(?:[?/]|$)/);
}

async function clickNavLink(page: Page, name: string | RegExp) {
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.getByRole('link', { name, exact: true }).click();
}

async function regainFocus(page: Page) {
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
}

async function becomeVisibleAgain(page: Page) {
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
}

async function assertNoHorizontalOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
}

test.describe('web Library data lifetime', () => {
  test('does not refetch Library data on a navigation round trip, while unrelated surfaces still load their own data (AC1, AC11)', async ({ page }) => {
    const account = credentials('web-library-roundtrip');
    const { client, pairIds } = await register(account);
    await createEntry(client, pairIds[0], 'casa', 'house');
    await createEntry(client, pairIds[0], 'perro', 'dog');
    await signIn(page, account);
    await page.goto('/library');
    await expect(page.locator('summary').filter({ hasText: 'casa' })).toBeVisible();
    await expect(page.locator('summary').filter({ hasText: 'perro' })).toBeVisible();

    const libraryRequests = trackLibraryRequests(page);
    const lessonOverviewRequests = trackRequests(page, /\/rest\/v1\/rpc\/lesson_overview(?:[?/]|$)/);
    libraryRequests.reset();

    await clickNavLink(page, 'Lessons');
    await expect(page).toHaveURL('/lessons');
    await clickNavLink(page, materialsLinkName);
    await expect(page).toHaveURL('/materials');
    await clickNavLink(page, 'Library');
    await expect(page).toHaveURL('/library');

    await expect(page.locator('summary').filter({ hasText: 'casa' })).toBeVisible();
    await expect(page.locator('summary').filter({ hasText: 'perro' })).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: 'Loading your vocabulary…' })).toHaveCount(0);
    expect(libraryRequests.count()).toBe(0);
    expect(lessonOverviewRequests.count()).toBeGreaterThan(0);

    if (test.info().project.name === 'web-library-caching-mobile') await assertNoHorizontalOverflow(page);
  });

  test('announces a cold load and keeps the Entry list visible during a non-blocking warm refresh (AC2)', async ({ page }) => {
    const account = credentials('web-library-cold-warm');
    const { client, pairIds } = await register(account);
    await createEntry(client, pairIds[0], 'casa', 'house');
    await signIn(page, account);
    await page.route('**/rest/v1/rpc/library_page*', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      await route.continue();
    });

    await page.goto('/library');
    await expect(page.getByRole('status').filter({ hasText: 'Loading your vocabulary…' })).toBeVisible();
    await expect(page.locator('summary').filter({ hasText: 'casa' })).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: 'Loading your vocabulary…' })).toHaveCount(0);

    await regainFocus(page);
    await expect(page.getByRole('status').filter({ hasText: 'Refreshing your vocabulary…' })).toBeVisible();
    await expect(page.locator('summary').filter({ hasText: 'casa' })).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: 'Loading your vocabulary…' })).toHaveCount(0);
    await expect(page.getByRole('status').filter({ hasText: 'Refreshing your vocabulary…' })).toHaveCount(0);
  });

  test('loads Library data once per Learning Language when switching the Active Learning Language (AC3)', async ({ page }) => {
    const account = credentials('web-library-language-switch');
    const { client, pairIds } = await register(account, [['es', 'en'], ['it', 'en']]);
    await createEntry(client, pairIds[0], 'casa', 'house');
    await createEntry(client, pairIds[1], 'cane', 'dog');
    const languages = await learningLanguages(client);
    const spanish = languages.find((language) => language.language_tag === 'es');
    const italian = languages.find((language) => language.language_tag === 'it');
    if (!spanish || !italian) throw new Error('The Learning Language fixtures are missing.');

    await signIn(page, account);
    await page.goto('/library');
    await expect(page.locator('summary').filter({ hasText: 'casa' })).toBeVisible();

    const libraryRequests = trackLibraryRequests(page);
    libraryRequests.reset();
    await selectLearningLanguage(page, italian.id);
    await expectActiveLearningLanguage(page, italian.id);
    await expect(page.locator('summary').filter({ hasText: 'cane' })).toBeVisible();
    await expect(page.locator('summary').filter({ hasText: 'casa' })).toHaveCount(0);
    expect(libraryRequests.count()).toBeGreaterThan(0);

    libraryRequests.reset();
    await selectLearningLanguage(page, spanish.id);
    await expectActiveLearningLanguage(page, spanish.id);
    await expect(page.locator('summary').filter({ hasText: 'casa' })).toBeVisible();
    await expect(page.locator('summary').filter({ hasText: 'cane' })).toHaveCount(0);
    expect(libraryRequests.count()).toBe(0);
  });

  test('reflects Add, Edit, and Delete immediately without a page reload (AC4)', async ({ page }) => {
    const account = credentials('web-library-own-mutations');
    const { client, pairIds } = await register(account);
    await createEntry(client, pairIds[0], 'casa', 'house');
    await signIn(page, account);
    await page.goto('/library');
    await expect(page.locator('summary').filter({ hasText: 'casa' })).toBeVisible();

    await page.getByRole('button', { name: 'Add vocabulary' }).click();
    await page.getByLabel('Expression').fill('perro');
    await page.getByLabel('Answer Language').fill('en');
    await page.getByLabel('Translation', { exact: true }).fill('dog');
    await page.getByRole('button', { name: 'Save Vocabulary Entry' }).click();
    await expect(page.locator('summary').filter({ hasText: 'perro' })).toBeVisible();

    await page.locator('summary').filter({ hasText: 'perro' }).click();
    await page.getByRole('button', { name: 'Edit perro' }).click();
    await page.getByLabel('Expression').fill('perrito');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.locator('summary').filter({ hasText: 'perrito' })).toBeVisible();

    await page.locator('summary').filter({ hasText: 'perrito' }).click();
    await page.getByRole('button', { name: 'Delete perrito' }).click();
    await page.getByRole('dialog', { name: 'Delete Vocabulary Entry' }).getByRole('button', { name: 'Delete Vocabulary Entry' }).click();
    await expect(page.getByText('perrito', { exact: true })).toHaveCount(0);
  });

  test('reflects Collection creation, membership, rename, and deletion in the Library without reload (AC5)', async ({ page }) => {
    const account = credentials('web-library-collection-mutations');
    const { client, pairIds } = await register(account);
    await createEntry(client, pairIds[0], 'casa', 'house');
    await signIn(page, account);
    await page.goto('/library');
    await expect(page.locator('summary').filter({ hasText: 'casa' })).toBeVisible();
    await createCollection(page, 'Travel');

    let entry = await ensureEntryExpanded(page, 'casa');
    await addEntryToCollection(entry, 'casa', 'Travel');
    await removeFromCollectionButton(entry, 'casa', 'Travel').click();
    await expect(removeFromCollectionButton(entry, 'casa', 'Travel')).toHaveCount(0);
    const filed = page.waitForResponse('**/rest/v1/rpc/add_collection_membership');
    await addEntryToCollection(entry, 'casa', 'Travel');
    await filed;
    await expect(page.getByRole('status').filter({ hasText: 'Refreshing your vocabulary…' })).toHaveCount(0);

    const libraryRequests = trackLibraryRequests(page);
    libraryRequests.reset();

    await clickNavLink(page, materialsLinkName);
    await expect(page).toHaveURL('/materials');
    await clickNavLink(page, 'Library');
    await expect(page).toHaveURL('/library');
    entry = await ensureEntryExpanded(page, 'casa');
    await expect(entry.getByRole('button', { name: 'Remove casa from Travel' })).toBeVisible();
    expect(libraryRequests.count()).toBe(0);

    await selectCollectionScope(page, /Travel/);
    await expect(page).toHaveURL(/\/library\?collection=/);
    let allCollections = await chooseCollectionAction(page, 'Travel', 'Rename');
    await page.getByLabel('Collection name').fill('Trips');
    await page.getByRole('dialog', { name: 'Rename Collection' }).getByRole('button', { name: 'Save Collection' }).click();
    await allCollections.getByRole('button', { name: 'Close' }).click();
    await expect(page.getByText('Filtered by Trips')).toBeVisible();
    entry = await ensureEntryExpanded(page, 'casa');
    await expect(entry.getByRole('button', { name: 'Remove casa from Trips' })).toBeVisible();
    await expect(entry.getByRole('button', { name: /Travel/ })).toHaveCount(0);

    allCollections = await chooseCollectionAction(page, 'Trips', 'Delete');
    await expect(page.getByRole('dialog', { name: 'Delete Collection' })).toBeVisible();
    await page.getByRole('dialog', { name: 'Delete Collection' }).getByRole('button', { name: 'Delete Collection' }).click();
    await expect(page).toHaveURL('/library');
    await allCollections.getByRole('button', { name: 'Close' }).click();
    entry = await ensureEntryExpanded(page, 'casa');
    await expect(entry.locator('[data-ui="entry-collection"]')).toHaveCount(0);
    await expect(entry.getByRole('button', { name: 'Add to collection' })).toBeVisible();

    if (test.info().project.name === 'web-library-caching-mobile') await assertNoHorizontalOverflow(page);
  });

  test('picks up an out-of-band capture when the page regains focus, and has no Refresh library button (AC6)', async ({ page }) => {
    const account = credentials('web-library-focus-out-of-band');
    const { client, pairIds } = await register(account);
    await createEntry(client, pairIds[0], 'casa', 'house');
    await signIn(page, account);
    await page.goto('/library');
    await expect(page.locator('summary').filter({ hasText: 'casa' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Refresh library' })).toHaveCount(0);

    await createEntry(client, pairIds[0], 'perro', 'dog');
    await expect(page.locator('summary').filter({ hasText: 'perro' })).toHaveCount(0);

    await regainFocus(page);
    await expect(page.locator('summary').filter({ hasText: 'perro' })).toBeVisible();
  });

  test('picks up an out-of-band capture when the page becomes visible again (AC6)', async ({ page }) => {
    const account = credentials('web-library-visible-out-of-band');
    const { client, pairIds } = await register(account);
    await createEntry(client, pairIds[0], 'casa', 'house');
    await signIn(page, account);
    await page.goto('/library');
    await expect(page.locator('summary').filter({ hasText: 'casa' })).toBeVisible();

    await createEntry(client, pairIds[0], 'perro', 'dog');
    await expect(page.locator('summary').filter({ hasText: 'perro' })).toHaveCount(0);

    await becomeVisibleAgain(page);
    await expect(page.locator('summary').filter({ hasText: 'perro' })).toBeVisible();
  });

  test('does not start a second reload while one is already in flight', async ({ page }) => {
    const account = credentials('web-library-focus-inflight');
    const { client, pairIds } = await register(account);
    await createEntry(client, pairIds[0], 'casa', 'house');
    await signIn(page, account);
    await page.goto('/library');
    await expect(page.locator('summary').filter({ hasText: 'casa' })).toBeVisible();

    await page.route('**/rest/v1/rpc/library_page*', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      await route.continue();
    });
    const entryRequests = trackRequests(page, /\/rest\/v1\/rpc\/library_page(?:[?/]|$)/);
    entryRequests.reset();

    await regainFocus(page);
    await becomeVisibleAgain(page);
    await regainFocus(page);
    await expect(page.getByRole('status').filter({ hasText: 'Refreshing your vocabulary…' })).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: 'Refreshing your vocabulary…' })).toHaveCount(0);
    expect(entryRequests.count()).toBe(1);

    await regainFocus(page);
    await expect.poll(() => entryRequests.count()).toBe(2);
  });

  test('reloads Library data only after the 60-second staleness bound elapses on the next mount (AC7)', async ({ page }) => {
    const account = credentials('web-library-staleness');
    const { client, pairIds } = await register(account);
    await createEntry(client, pairIds[0], 'casa', 'house');
    await signIn(page, account);
    await page.goto('/library');
    await expect(page.locator('summary').filter({ hasText: 'casa' })).toBeVisible();

    await page.clock.install();

    await createEntry(client, pairIds[0], 'perro', 'dog');

    const libraryRequests = trackLibraryRequests(page);
    libraryRequests.reset();
    await clickNavLink(page, 'Lessons');
    await expect(page).toHaveURL('/lessons');
    await clickNavLink(page, 'Library');
    await expect(page).toHaveURL('/library');
    await expect(page.locator('summary').filter({ hasText: 'casa' })).toBeVisible();
    await expect(page.locator('summary').filter({ hasText: 'perro' })).toHaveCount(0);
    expect(libraryRequests.count()).toBe(0);

    await page.clock.fastForward('01:30');

    libraryRequests.reset();
    await clickNavLink(page, 'Lessons');
    await expect(page).toHaveURL('/lessons');
    await clickNavLink(page, 'Library');
    await expect(page).toHaveURL('/library');
    await expect(page.locator('summary').filter({ hasText: 'perro' })).toBeVisible();
    expect(libraryRequests.count()).toBeGreaterThan(0);
  });

  test('keeps the existing Entry list and reports an error when a reload fails (AC8)', async ({ page }) => {
    const account = credentials('web-library-reload-failure');
    const { client, pairIds } = await register(account);
    await createEntry(client, pairIds[0], 'casa', 'house');
    await signIn(page, account);
    await page.goto('/library');
    await expect(page.locator('summary').filter({ hasText: 'casa' })).toBeVisible();

    await page.route('**/rest/v1/rpc/library_page*', (route) => route.abort());
    await regainFocus(page);
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(page.locator('summary').filter({ hasText: 'casa' })).toBeVisible();
  });

  test('never shows another learner\'s Vocabulary after switching accounts (AC9)', async ({ page }) => {
    const learnerA = credentials('web-library-learner-a');
    const { client: clientA, pairIds: pairIdsA } = await register(learnerA);
    await createEntry(clientA, pairIdsA[0], 'casa', 'house');
    const learnerB = credentials('web-library-learner-b');
    const { client: clientB, pairIds: pairIdsB } = await register(learnerB);
    await createEntry(clientB, pairIdsB[0], 'otro', 'other');

    await signIn(page, learnerA);
    await page.goto('/library');
    await expect(page.locator('summary').filter({ hasText: 'casa' })).toBeVisible();

    await page.goto('/settings');
    await page.getByRole('button', { name: 'Sign out' }).click();
    await signIn(page, learnerB);
    await page.goto('/library');
    await expect(page.locator('summary').filter({ hasText: 'otro' })).toBeVisible();
    await expect(page.locator('summary').filter({ hasText: 'casa' })).toHaveCount(0);
  });

  test('reads the Vocabulary Progress State of every row with the Library page and filters by it on the server', async ({ page }) => {
    const account = credentials('web-library-progress-budget');
    const { client, pairIds } = await register(account);
    const expressions = Array.from({ length: 12 }, (_, index) => `palabra${index}`);
    for (const expression of expressions) await createEntry(client, pairIds[0], expression, `word ${expression}`);
    await signIn(page, account);

    const progressRequests = trackRequests(page, /\/rest\/v1\/rpc\/vocabulary_progress_states(?:[?/]|$)/);
    const pageRequests = trackRequests(page, /\/rest\/v1\/rpc\/library_page(?:[?/]|$)/);
    await page.goto('/library');
    await expect(page.locator('[data-ui="entry-progress-state"]')).toHaveCount(expressions.length);

    pageRequests.reset();
    const pageResponse = page.waitForResponse(/\/rest\/v1\/rpc\/library_page(?:[?/]|$)/);
    await regainFocus(page);
    await pageResponse;
    await expect(page.locator('[data-ui="entry-progress-state"]')).toHaveCount(expressions.length);
    expect(pageRequests.count(), 'one request reads every row state with its page').toBe(1);
    expect(progressRequests.count(), 'the row states ride the Library page rather than a read path of their own').toBe(0);

    pageRequests.reset();
    await clickNavLink(page, 'Lessons');
    await expect(page).toHaveURL('/lessons');
    await clickNavLink(page, 'Library');
    await expect(page.locator('[data-ui="entry-progress-state"]')).toHaveCount(expressions.length);
    expect(pageRequests.count(), 'a fresh Library page is reused when returning to the Library').toBe(0);

    await chooseProgressState(page, 'new');
    await expect(page.locator('[data-ui="entry-progress-state"]')).toHaveCount(expressions.length);
    await chooseProgressState(page, 'learned');
    await expect(page.getByRole('heading', { name: 'Nothing here right now.' })).toBeVisible();
    expect(pageRequests.count(), 'the progress filter asks the server for matching rows').toBeGreaterThan(0);
    expect(progressRequests.count()).toBe(0);

    if (test.info().project.name === 'web-library-caching-mobile') await assertNoHorizontalOverflow(page);
  });

  test('filters the Library through an in-app query change without requesting more Library data (AC10); opening the capture dialog from add=1 is exercised via a direct navigation because no in-app control reaches that URL', async ({ page }) => {
    const account = credentials('web-library-query-params');
    const { client, pairIds } = await register(account);
    const casa = await createEntry(client, pairIds[0], 'casa', 'house');
    await createEntry(client, pairIds[0], 'perro', 'dog');
    const languages = await learningLanguages(client);
    const spanish = languages.find((language) => language.language_tag === 'es');
    if (!spanish) throw new Error('The Learning Language fixtures are missing.');

    const { data: collection, error: collectionError } = await client.rpc('create_collection', {
      p_learning_language_id: spanish.id,
      p_name: 'Travel',
    });
    if (collectionError) throw collectionError;
    const collectionId = (collection as { id: string }).id;

    const { data: casaEntry, error: casaEntryError } = await client
      .from('vocabulary_entries')
      .select('learning_vocabulary_entry_id')
      .eq('id', casa.vocabularyEntryId)
      .single();
    if (casaEntryError || !casaEntry?.learning_vocabulary_entry_id) {
      throw casaEntryError ?? new Error('The canonical Vocabulary Entry fixture is missing.');
    }

    const { error: membershipError } = await client.rpc('add_collection_membership', {
      p_collection_id: collectionId,
      p_learning_vocabulary_entry_id: casaEntry.learning_vocabulary_entry_id,
    });
    if (membershipError) throw membershipError;

    await signIn(page, account);
    await page.goto(`/library?collection=${collectionId}`);
    await expect(page.locator('summary').filter({ hasText: 'casa' })).toBeVisible();
    await expect(page.locator('summary').filter({ hasText: 'perro' })).toHaveCount(0);

    const libraryRequests = trackLibraryRequests(page);
    libraryRequests.reset();

    await page.locator('[data-ui="collection-shelf"]').getByRole('button', { pressed: true }).click();
    await expect(page).toHaveURL('/library');
    await expect(page.locator('summary').filter({ hasText: 'casa' })).toBeVisible();
    await expect(page.locator('summary').filter({ hasText: 'perro' })).toBeVisible();
    expect(libraryRequests.count()).toBe(0);

    await page.goto('/library?add=1');
    await expect(page.getByLabel('Expression')).toBeVisible();

    if (test.info().project.name === 'web-library-caching-mobile') await assertNoHorizontalOverflow(page);
  });
});
