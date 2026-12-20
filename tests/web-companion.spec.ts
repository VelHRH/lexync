import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { expect, test, type Browser, type Page } from '@playwright/test';

const supabaseUrl = process.env.LEXYNC_SUPABASE_URL ?? 'http://127.0.0.1:54321';
const supabasePublishableKey = process.env.LEXYNC_SUPABASE_PUBLISHABLE_KEY;

type Account = { email: string; password: string; username: string };

function credentials(role: string): Account {
  return {
    email: `web-companion-${role}-${Date.now()}-${crypto.randomUUID()}@example.test`,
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

async function capture(client: SupabaseClient, learningLanguageId: string, count: number) {
  for (let index = 1; index <= count; index += 1) {
    const captured = await client.rpc('capture_learning_language_entry', {
      p_answer_language_tag: 'en',
      p_expression: `palabra${index}`,
      p_learning_language_id: learningLanguageId,
      p_translation: `word ${index}`,
    });
    if (captured.error) throw captured.error;
  }
}

function phone() {
  return test.info().project.name.endsWith('-mobile');
}

async function expectSidebarWears(page: Page, accessoryId: string, count: number) {
  const sidebarCompanion = page.locator('[data-ui="sidebar-companion"]');
  if (phone()) {
    await expect(sidebarCompanion).toBeHidden();
    return;
  }
  await expect(sidebarCompanion).toBeVisible();
  await expect(sidebarCompanion.locator(`[data-accessory="${accessoryId}"]`)).toHaveCount(count);
}

async function completeOneLesson(page: Page) {
  await page.goto('/lessons');
  await page.locator('[data-ui="lesson-tile-vocabulary"]').click();
  await expect(page).toHaveURL(/\/lessons\/[0-9a-f-]{36}$/);
  const question = page.getByRole('region', { name: 'Lesson question' });
  await expect(question).toBeVisible();
  const questionCount = await page.getByRole('main').getByRole('progressbar').first().evaluate((element) => (element as HTMLProgressElement).max);
  const complete = page.getByRole('heading', { name: 'Lesson complete', exact: true });
  for (let answered = 0; answered < questionCount && !(await complete.count()); answered += 1) {
    const choice = question.getByRole('radio').first();
    await expect(choice).toBeEnabled();
    await choice.check();
    await expect(page.getByRole('main').locator('.lesson-feedback')).toContainText(/Correct|Not quite/);
    const advance = page.getByRole('main').getByRole('button', { name: 'Continue' });
    await expect(advance).toBeEnabled();
    await advance.click();
    await expect(complete.or(question.getByRole('radio').first())).toBeVisible();
  }
  await expect(complete).toBeVisible();
}

async function profilePage(browser: Browser, account: Account) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto('/auth/sign-in');
  await page.getByLabel('Email').fill(account.email);
  await page.getByLabel('Password').fill(account.password);
  await page.getByLabel('Password').press('Enter');
  await expect(page).toHaveURL('/');
  await page.goto('/profile');
  return page;
}

test('a new Learner meets a Companion wearing the starter scarf and sees the locked eyes Accessories', async ({ browser }) => {
  const learner = credentials('newcomer');
  await register(learner);
  const page = await profilePage(browser, learner);

  await expectSidebarWears(page, 'knitted_scarf', 1);

  const wardrobe = page.getByRole('region', { name: 'Companion' });
  await expect(wardrobe).toBeVisible();
  await expect(wardrobe.locator('[data-ui="companion-preview"] [data-accessory="knitted_scarf"]')).toHaveCount(1);

  const scarf = wardrobe.getByRole('button', { name: /Knitted scarf/ });
  await expect(scarf).toHaveAttribute('aria-pressed', 'true');
  await expect(scarf).toContainText('Starter');

  const locked = wardrobe.getByRole('list', { name: 'Eyes' }).locator('[data-ui="wardrobe-accessory"][data-state="locked"]');
  await expect(locked).toHaveCount(4);
  await expect(locked.first()).toContainText('Round glasses');
  await expect(locked.first()).toContainText('Unlocks at 10 Own words');
  await expect(wardrobe.getByRole('button', { name: /Round glasses/ })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();

  await scarf.click();
  await expect(scarf).toHaveAttribute('aria-pressed', 'false');
  await expect(wardrobe.locator('[data-ui="companion-preview"] [data-accessory="knitted_scarf"]')).toHaveCount(0);
  await expectSidebarWears(page, 'knitted_scarf', 0);
  await page.reload();
  await expect(page.getByRole('region', { name: 'Companion' }).getByRole('button', { name: /Knitted scarf/ })).toHaveAttribute('aria-pressed', 'false');
});

test('earned Own words tiers own the matching glasses, and one pair is worn at a time', async ({ browser }) => {
  const learner = credentials('reader');
  const { client, learningLanguageId } = await register(learner);
  await capture(client, learningLanguageId, 10);
  const page = await profilePage(browser, learner);

  const wardrobe = page.getByRole('region', { name: 'Companion' });
  const glasses = wardrobe.getByRole('button', { name: /Round glasses/ });
  await expect(glasses).toHaveAttribute('aria-pressed', 'false');
  await expect(glasses).toContainText('From 10 Own words');
  await expect(wardrobe.getByRole('list', { name: 'Eyes' }).locator('[data-ui="wardrobe-accessory"][data-state="locked"]').first()).toContainText('Half-moon glasses');

  await glasses.click();
  await expect(glasses).toHaveAttribute('aria-pressed', 'true');
  await expect(wardrobe.locator('[data-ui="companion-preview"] [data-accessory="round_glasses"]')).toHaveCount(1);
  await expectSidebarWears(page, 'round_glasses', 1);
  await expectSidebarWears(page, 'knitted_scarf', 1);

  await page.reload();
  await expect(page.getByRole('region', { name: 'Companion' }).locator('[data-ui="companion-preview"] [data-accessory="round_glasses"]')).toHaveCount(1);
  await expectSidebarWears(page, 'round_glasses', 1);
});

test('Library Achievements own the matching hats, and an earned hat can be put on', async ({ browser }) => {
  const author = credentials('milliner');
  const { client, learningLanguageId } = await register(author);
  const { data, error } = await client.rpc('create_library', { p_learning_language_id: learningLanguageId, p_name: `Hats ${crypto.randomUUID().slice(0, 6)}`, p_answer_language_tag: 'en' });
  if (error) throw error;
  const libraryId = (data as { id: string }).id;
  for (let index = 1; index <= 10; index += 1) {
    const captured = await client.rpc('capture_learning_language_entry', {
      p_answer_language_tag: 'en',
      p_expression: `sombrero${index}`,
      p_learning_language_id: learningLanguageId,
      p_translation: `hat ${index}`,
      p_library_id: libraryId,
    });
    if (captured.error) throw captured.error;
  }
  const published = await client.rpc('publish_library', { p_library_id: libraryId });
  if (published.error) throw published.error;
  const { client: readerClient } = await register(credentials('wearer'));
  const added = await readerClient.rpc('add_published_library', { p_library_id: libraryId });
  if (added.error) throw added.error;

  const page = await profilePage(browser, author);
  const wardrobe = page.getByRole('region', { name: 'Companion' });
  const hats = wardrobe.getByRole('list', { name: 'Head' });
  for (const hat of ['beret', 'knit_beanie', 'top_hat', 'cap', 'mortarboard', 'crown']) {
    await expect(hats.locator(`[data-accessory="${hat}"]`)).toHaveCount(1);
  }
  await expect(hats.locator('[data-ui="wardrobe-accessory"][data-state="owned"]')).toHaveText([/Beret.*From 1 Published Libraries/, /Cap.*From 1 Library adds by other Learners/]);
  const locked = hats.locator('[data-ui="wardrobe-accessory"][data-state="locked"]');
  await expect(locked).toHaveText([/Knit beanie.*Unlocks at 5 Published Libraries/, /Top hat/, /Mortarboard.*Unlocks at 10 Library adds/, /Crown.*Unlocks at 100 Library adds/]);

  const cap = wardrobe.getByRole('button', { name: /Cap/ });
  await cap.click();
  await expect(cap).toHaveAttribute('aria-pressed', 'true');
  await expect(wardrobe.locator('[data-ui="companion-preview"] [data-accessory="cap"]')).toHaveCount(1);
  await expectSidebarWears(page, 'cap', 1);

  await wardrobe.getByRole('button', { name: /Beret/ }).click();
  await expect(wardrobe.getByRole('button', { name: /Beret/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(cap).toHaveAttribute('aria-pressed', 'false');
  await expect(wardrobe.locator('[data-ui="companion-preview"] [data-accessory="beret"]')).toHaveCount(1);
  await expect(wardrobe.locator('[data-ui="companion-preview"] [data-accessory="cap"]')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
});

test('a completed Lesson owns the first moustache, the streak Accessories stay locked, and the moustache is worn with the scarf', async ({ browser }) => {
  const learner = credentials('moustache');
  const { client, learningLanguageId } = await register(learner);
  await capture(client, learningLanguageId, 4);
  const page = await profilePage(browser, learner);
  await completeOneLesson(page);
  await page.goto('/profile');

  const wardrobe = page.getByRole('region', { name: 'Companion' });
  const neck = wardrobe.getByRole('list', { name: 'Neck' });
  const face = wardrobe.getByRole('list', { name: 'Face' });
  for (const accessory of ['knitted_scarf', 'bow_tie', 'tie', 'bandana', 'striped_scarf', 'jabot', 'bolo_tie', 'silver_medal', 'gold_medal']) {
    await expect(neck.locator(`[data-accessory="${accessory}"]`)).toHaveCount(1);
  }
  for (const accessory of ['toothbrush_moustache', 'horseshoe_moustache', 'curled_moustache', 'sideburns']) {
    await expect(face.locator(`[data-accessory="${accessory}"]`)).toHaveCount(1);
  }
  await expect(neck.locator('[data-ui="wardrobe-accessory"][data-state="locked"]')).toHaveText([/Bow tie.*Unlocks at 3 Longest Daily Streak/, /Tie/, /Bandana/, /Striped scarf/, /Jabot/, /Bolo tie/, /Silver medal/, /Gold medal.*Unlocks at 365 Longest Daily Streak/]);
  await expect(face.locator('[data-ui="wardrobe-accessory"][data-state="owned"]')).toHaveText([/Toothbrush moustache.*From 1 Completed Lessons/]);
  await expect(face.locator('[data-ui="wardrobe-accessory"][data-state="locked"]')).toHaveText([/Horseshoe moustache.*Unlocks at 10 Completed Lessons/, /Curled moustache/, /Sideburns.*Unlocks at 500 Completed Lessons/]);

  const moustache = wardrobe.getByRole('button', { name: /Toothbrush moustache/ });
  await moustache.click();
  await expect(moustache).toHaveAttribute('aria-pressed', 'true');
  await expect(wardrobe.getByRole('button', { name: /Knitted scarf/ })).toHaveAttribute('aria-pressed', 'true');
  const preview = wardrobe.locator('[data-ui="companion-preview"]');
  await expect(preview.locator('[data-fox-anchor="face"] [data-accessory="toothbrush_moustache"]')).toHaveCount(1);
  await expect(preview.locator('[data-fox-anchor="neck"] [data-accessory="knitted_scarf"]')).toHaveCount(1);
  await expectSidebarWears(page, 'toothbrush_moustache', 1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
});

test('the Companion name is optional and editable', async ({ browser }) => {
  const learner = credentials('namer');
  await register(learner);
  const page = await profilePage(browser, learner);

  const wardrobe = page.getByRole('region', { name: 'Companion' });
  const name = wardrobe.getByLabel('Companion name');
  await expect(name).toHaveValue('');
  await name.fill('Ember');
  await wardrobe.getByRole('button', { name: 'Save name' }).click();
  await expect(page.getByText('Your Companion is now called Ember.')).toBeVisible();
  await expect(wardrobe.locator('[data-ui="companion-preview"]')).toHaveAttribute('aria-label', 'Ember, your Companion');
  await expect(page.locator('[data-ui="sidebar-companion"]')).toHaveAttribute('aria-label', 'Ember, your Companion');

  await page.reload();
  const reloaded = page.getByRole('region', { name: 'Companion' }).getByLabel('Companion name');
  await expect(reloaded).toHaveValue('Ember');
  await reloaded.fill('');
  await page.getByRole('region', { name: 'Companion' }).getByRole('button', { name: 'Save name' }).click();
  await expect(page.getByText('Your Companion no longer has a name.')).toBeVisible();
  await expect(page.locator('[data-ui="companion-preview"]')).toHaveAttribute('aria-label', 'Your Companion');
  await expect(page.locator('[data-ui="sidebar-companion"]')).toHaveAttribute('aria-label', 'Your Companion');
});

test('the author page shows the author\'s dressed Companion without the Achievements behind it', async ({ browser }) => {
  const author = credentials('dresser');
  const { client, learningLanguageId } = await register(author);
  await capture(client, learningLanguageId, 10);
  const equipped = await client.rpc('equip_accessory', { p_accessory_id: 'round_glasses' });
  if (equipped.error) throw equipped.error;
  const named = await client.rpc('set_companion_name', { p_name: 'Ember' });
  if (named.error) throw named.error;
  const reader = credentials('visitor');
  await register(reader);

  const page = await profilePage(browser, reader);
  await page.goto(`/authors/${author.username}`);
  const companion = page.locator('[data-ui="author-page"] [data-ui="author-companion"]');
  await expect(companion).toBeVisible();
  await expect(companion.getByRole('img', { name: `Ember, @${author.username}'s Companion` })).toBeVisible();
  await expect(companion).toContainText('Ember');
  await expect(companion.locator('[data-accessory="round_glasses"]')).toHaveCount(1);
  await expect(companion.locator('[data-accessory="knitted_scarf"]')).toHaveCount(1);
  await expect(page.locator('[data-ui="author-page"]')).not.toContainText('Own words');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
});

test('the author page shows an unnamed Companion as the author\'s Companion', async ({ browser }) => {
  const author = credentials('plain');
  await register(author);
  const reader = credentials('guest');
  await register(reader);

  const page = await profilePage(browser, reader);
  await page.goto(`/authors/${author.username}`);
  const companion = page.locator('[data-ui="author-page"] [data-ui="author-companion"]');
  await expect(companion.getByRole('img', { name: `@${author.username}'s Companion` })).toBeVisible();
  await expect(companion.locator('[data-accessory="knitted_scarf"]')).toHaveCount(1);
});
