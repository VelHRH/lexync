import { createClient } from '@supabase/supabase-js';
import { expect, test, type Page } from '@playwright/test';
import { openEntryCollectionPicker } from './support/entry-collections';
import { learningLanguageSwitcher } from './support/language-switcher';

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
  return { client, pairIds };
}

async function signIn(page: Page, account: ReturnType<typeof credentials>) {
  await page.goto('/auth/sign-in');
  await page.getByLabel('Email').fill(account.email);
  await page.getByLabel('Password').fill(account.password);
  await page.getByLabel('Password').press('Enter');
  await expect(page).toHaveURL('/');
}

async function seedEntryAndCollection(client: Awaited<ReturnType<typeof register>>['client'], pairId: string) {
  const { error } = await client.rpc('capture_manual_entry', { p_example: '', p_expression: 'hola', p_study_pair_id: pairId, p_translation: 'hello' });
  if (error) throw error;
  const { data: languages, error: languageError } = await client.from('learning_languages').select('id,language_tag');
  if (languageError || !languages) throw languageError ?? new Error('The Learning Language fixture is missing.');
  const spanish = languages.find((language) => language.language_tag === 'es');
  if (!spanish) throw new Error('The es Learning Language fixture is missing.');
  const { error: collectionError } = await client.rpc('create_collection', { p_learning_language_id: spanish.id, p_name: 'Travel' });
  if (collectionError) throw collectionError;
}

function toasts(page: Page) {
  return page.locator('[data-ui="toast"]');
}

async function failRpc(page: Page, name: string) {
  await page.route(`**/rest/v1/rpc/${name}`, (route) => route.fulfill({
    status: 500,
    contentType: 'application/json',
    body: JSON.stringify({ code: 'XX000', message: 'Forced failure', details: null, hint: null }),
  }));
}

async function failToFileHola(page: Page) {
  const entry = page.locator('summary').filter({ hasText: 'hola' }).locator('..');
  await openEntryCollectionPicker(entry, 'hola');
  await entry.getByRole('option', { name: 'Travel', exact: true }).click();
}

async function failToSwitchLanguage(page: Page) {
  await learningLanguageSwitcher(page).click();
  await page.locator('.language-switcher-menu [role="option"]').filter({ hasNotText: /Spanish/ }).click();
}

test.describe('Web mutation toasts', () => {
  test('shows no toast when a created Collection appears in the list', async ({ page }) => {
    const account = credentials('web-toast-visible-success');
    await register(account);

    await signIn(page, account);
    await page.goto('/library');
    await page.locator('[data-ui="collection-shelf"]').getByRole('button', { name: /^All collections/ }).click();
    const allDialog = page.getByRole('dialog', { name: 'All collections' });
    await allDialog.getByRole('button', { name: 'New Collection' }).click();
    await page.getByLabel('Collection name').fill('Kitchen');
    await page.getByRole('dialog', { name: 'Create Collection' }).getByRole('button', { name: 'Create Collection' }).click();

    await expect(allDialog.getByRole('button', { name: /^Kitchen/ })).toBeVisible();
    await expect(page.getByText('Created the Collection “Kitchen”.')).toHaveCount(0);
    await expect(toasts(page)).toHaveCount(0);
  });

  test('confirms a word saved from the closed capture dialog with a toast that leaves on its own', async ({ page }) => {
    const account = credentials('web-toast-offscreen-success');
    await register(account);

    await signIn(page, account);
    await page.goto('/library');
    await page.getByRole('button', { name: 'Add vocabulary' }).click();
    await page.getByLabel('Expression').fill('descubrir');
    await page.getByLabel('Answer Language').fill('en');
    await page.getByLabel('Translation', { exact: true }).fill('to discover');
    await page.getByRole('button', { name: 'Save Vocabulary Entry' }).click();
    await expect(page.getByLabel('Expression')).toHaveCount(0);

    const toast = toasts(page).filter({ hasText: 'Saved “descubrir” to your vocabulary.' });
    await expect(toast).toBeVisible();
    await expect(page.getByRole('status').filter({ has: toast })).toHaveAttribute('aria-live', 'polite');
    await expect(toast.getByRole('button', { name: 'Dismiss' })).toHaveCount(0);
    await expect(toast).toHaveCount(0, { timeout: 7_000 });
  });

  test('shows a saving toast as soon as the capture dialog closes and turns it into the confirmation', async ({ page }) => {
    const account = credentials('web-toast-capture-pending');
    await register(account);

    await signIn(page, account);
    await page.goto('/library');
    let release = () => {};
    const released = new Promise<void>((resolve) => { release = resolve; });
    await page.route('**/rest/v1/rpc/capture_learning_language_entry', async (route) => {
      await released;
      await route.continue();
    });
    await page.getByRole('button', { name: 'Add vocabulary' }).click();
    await page.getByLabel('Expression').fill('descubrir');
    await page.getByLabel('Answer Language').fill('en');
    await page.getByLabel('Translation', { exact: true }).fill('to discover');
    await page.getByRole('button', { name: 'Save Vocabulary Entry' }).click();
    await expect(page.getByLabel('Expression')).toHaveCount(0);

    const toast = toasts(page);
    await expect(toast).toHaveCount(1);
    await expect(toast).toHaveText('Saving “descubrir”…');
    await expect(toast).toHaveAttribute('data-tone', 'pending');

    release();
    await expect(toast).toHaveText('Saved “descubrir” to your vocabulary.');
    await expect(toast).toHaveAttribute('data-tone', 'success');
    await expect(toast).toHaveCount(1);
  });

  test('keeps an error toast while it is hovered and lets the Learner close it', async ({ page }) => {
    const account = credentials('web-toast-error');
    const { client, pairIds } = await register(account);
    await seedEntryAndCollection(client, pairIds[0]);

    await signIn(page, account);
    await page.goto('/library');
    await page.locator('summary').filter({ hasText: 'hola' }).getByRole('heading', { name: 'hola' }).click();
    await failRpc(page, 'add_collection_membership');
    await page.clock.install();
    await failToFileHola(page);

    const toast = toasts(page).filter({ hasText: 'Collection membership could not be added.' });
    await expect(toast).toBeVisible();
    await expect(page.getByRole('alert').filter({ has: toast })).toHaveAttribute('aria-live', 'assertive');
    await toast.hover();
    await page.clock.runFor(12_000);
    await expect(toast).toBeVisible();

    await page.mouse.move(0, 0);
    await page.clock.runFor(12_000);
    await expect(toast).toHaveCount(0);

    await failToFileHola(page);
    await expect(toast).toBeVisible();
    await toast.getByRole('button', { name: 'Dismiss' }).click();
    await expect(toast).toHaveCount(0);
  });

  test('shows a slow change as saving and turns that toast into its outcome', async ({ page }) => {
    const account = credentials('web-toast-pending');
    const { client, pairIds } = await register(account);
    await seedEntryAndCollection(client, pairIds[0]);

    await signIn(page, account);
    await page.goto('/library');
    await page.locator('summary').filter({ hasText: 'hola' }).getByRole('heading', { name: 'hola' }).click();
    let release = () => {};
    const released = new Promise<void>((resolve) => { release = resolve; });
    await page.route('**/rest/v1/rpc/add_collection_membership', async (route) => {
      await released;
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ code: 'XX000', message: 'Forced failure', details: null, hint: null }),
      });
    });
    await failToFileHola(page);

    const saving = toasts(page).filter({ hasText: 'Adding “hola” to “Travel”…' });
    await expect(saving).toBeVisible();
    await expect(saving).toHaveAttribute('data-tone', 'pending');
    await expect(page.getByRole('status').filter({ has: saving })).toHaveAttribute('aria-live', 'polite');
    await expect(saving.getByRole('button', { name: 'Dismiss' })).toHaveCount(0);

    release();
    await expect(saving).toHaveCount(0);
    await expect(toasts(page)).toHaveCount(1);
    await expect(toasts(page).filter({ hasText: 'Collection membership could not be added.' })).toHaveAttribute('data-tone', 'error');
  });

  test('stacks at most three toasts bottom-right on desktop and bottom-centre on a phone', async ({ page }) => {
    const account = credentials('web-toast-stack');
    await register(account, [['es', 'en'], ['fr', 'en']]);

    await signIn(page, account);
    await page.goto('/library');
    await failRpc(page, 'set_active_learning_language');
    for (let attempt = 0; attempt < 4; attempt += 1) await failToSwitchLanguage(page);

    await expect(toasts(page)).toHaveCount(3);
    const viewport = page.viewportSize();
    if (!viewport) throw new Error('The viewport size is unavailable.');
    const desktop = await toasts(page).last().boundingBox();
    if (!desktop) throw new Error('The toast is not rendered.');
    expect(viewport.width - (desktop.x + desktop.width)).toBeLessThan(40);
    expect(viewport.height - (desktop.y + desktop.height)).toBeLessThan(40);
    expect(desktop.x).toBeGreaterThan(viewport.width / 2);

    await page.setViewportSize({ width: 390, height: 844 });
    const phone = await toasts(page).last().boundingBox();
    if (!phone) throw new Error('The toast is not rendered.');
    expect(Math.abs(phone.x + phone.width / 2 - 195)).toBeLessThan(2);
    const navigation = await page.locator('[data-ui="product-sidebar"]').boundingBox();
    if (!navigation) throw new Error('The navigation bar is not rendered.');
    expect(phone.y + phone.height).toBeLessThanOrEqual(navigation.y);
    expect(navigation.y - (phone.y + phone.height)).toBeLessThan(40);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
  });
});
