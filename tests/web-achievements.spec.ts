import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { expect, test, type Browser, type Page } from '@playwright/test';

const supabaseUrl = process.env.LEXYNC_SUPABASE_URL ?? 'http://127.0.0.1:54321';
const supabasePublishableKey = process.env.LEXYNC_SUPABASE_PUBLISHABLE_KEY;

type Account = { email: string; password: string; username: string };

function credentials(role: string): Account {
  return {
    email: `web-achievements-${role}-${Date.now()}-${crypto.randomUUID()}@example.test`,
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

async function capture(client: SupabaseClient, learningLanguageId: string, prefix: string, count: number) {
  for (let index = 1; index <= count; index += 1) {
    const captured = await client.rpc('capture_learning_language_entry', {
      p_answer_language_tag: 'en',
      p_expression: `${prefix}${index}`,
      p_learning_language_id: learningLanguageId,
      p_translation: `word ${index}`,
    });
    if (captured.error) throw captured.error;
  }
}

async function publishedLibrary(client: SupabaseClient, learningLanguageId: string) {
  const { data, error } = await client.rpc('create_library', { p_learning_language_id: learningLanguageId, p_name: `Travel ${crypto.randomUUID().slice(0, 6)}`, p_answer_language_tag: 'en' });
  if (error) throw error;
  const libraryId = (data as { id: string }).id;
  for (let index = 1; index <= 10; index += 1) {
    const captured = await client.rpc('capture_learning_language_entry', {
      p_answer_language_tag: 'en',
      p_expression: `viaje${index}`,
      p_learning_language_id: learningLanguageId,
      p_translation: `trip ${index}`,
      p_library_id: libraryId,
    });
    if (captured.error) throw captured.error;
  }
  const published = await client.rpc('publish_library', { p_library_id: libraryId });
  if (published.error) throw published.error;
  return libraryId;
}

async function profilePage(browser: Browser, account: Account, viewport?: { width: number; height: number }) {
  const context = await browser.newContext(viewport ? { viewport } : {});
  const page = await context.newPage();
  await page.goto('/auth/sign-in');
  await page.getByLabel('Email').fill(account.email);
  await page.getByLabel('Password').fill(account.password);
  await page.getByLabel('Password').press('Enter');
  await expect(page).toHaveURL('/');
  await page.goto('/profile');
  return page;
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

test('the profile shows earned Own words tiers with dates and progress toward the next tier', async ({ browser }) => {
  const learner = credentials('writer');
  const { client, learningLanguageId } = await register(learner);
  await capture(client, learningLanguageId, 'palabra', 12);

  const page = await profilePage(browser, learner);
  const achievements = page.getByRole('region', { name: 'Achievements' });
  await expect(achievements).toBeVisible();

  const families = achievements.getByRole('list', { name: 'Achievement families' }).getByRole('listitem').filter({ has: page.getByRole('heading') });
  await expect(families.getByRole('heading')).toHaveText(['Own words', 'Completed Lessons', 'Longest Daily Streak', 'Published Libraries', 'Library adds by other Learners']);

  const ownWords = families.filter({ has: page.getByRole('heading', { name: 'Own words' }) });
  await expect(ownWords.locator('[data-ui="achievement-progress"]')).toHaveText('12 / 100');
  await expect(ownWords.getByRole('progressbar', { name: 'Own words progress to 100' })).toHaveAttribute('aria-valuenow', '12');
  const tiers = ownWords.getByRole('list', { name: 'Own words tiers' });
  const earned = tiers.getByRole('listitem').filter({ hasText: '10' }).first();
  await expect(earned).toHaveAttribute('data-state', 'earned');
  const today = new Intl.DateTimeFormat('en-US', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date());
  await expect(earned.locator('time')).toHaveText(`Earned ${today}`);
  await expect(tiers.locator('[data-state="earned"]')).toHaveCount(1);
  await expect(tiers.locator('[data-state="locked"]')).toHaveCount(3);

  const lessons = families.filter({ has: page.getByRole('heading', { name: 'Completed Lessons' }) });
  await expect(lessons.locator('[data-ui="achievement-progress"]')).toHaveText('0 / 1');
  await expect(lessons.locator('[data-state="earned"]')).toHaveCount(0);
});

test('a Learner without Vocabulary Entries sees every family at zero', async ({ browser }) => {
  const learner = credentials('fresh');
  await register(learner);
  const page = await profilePage(browser, learner);
  const achievements = page.getByRole('region', { name: 'Achievements' });
  await expect(achievements.locator('[data-ui="achievement-progress"]')).toHaveText(['0 / 10', '0 / 1', '0 / 3', '0 / 1', '0 / 1']);
  await expect(achievements.locator('[data-state="earned"]')).toHaveCount(0);
});

test('the Achievements section fits a phone-sized screen', async ({ browser }) => {
  const learner = credentials('phone');
  const { client, learningLanguageId } = await register(learner);
  await capture(client, learningLanguageId, 'movil', 10);
  const page = await profilePage(browser, learner, { width: 390, height: 844 });
  await expect(page.getByRole('region', { name: 'Achievements' }).locator('[data-state="earned"]')).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
});

test('the profile shows Library Achievements that stay after unpublishing', async ({ browser }) => {
  const author = credentials('author');
  const { client, learningLanguageId } = await register(author);
  const libraryId = await publishedLibrary(client, learningLanguageId);
  const { client: readerClient } = await register(credentials('reader'));
  const added = await readerClient.rpc('add_published_library', { p_library_id: libraryId });
  if (added.error) throw added.error;

  const page = await profilePage(browser, author);
  const achievements = page.getByRole('region', { name: 'Achievements' });
  const published = achievements.locator('[data-family="published_libraries"]');
  const adds = achievements.locator('[data-family="library_adds"]');
  await expect(published.locator('[data-ui="achievement-progress"]')).toHaveText('1 / 5');
  await expect(published.getByRole('list', { name: 'Published Libraries tiers' }).locator('[data-state="earned"]')).toHaveText(/^1/);
  await expect(adds.locator('[data-ui="achievement-progress"]')).toHaveText('1 / 10');
  await expect(adds.getByRole('progressbar', { name: 'Library adds by other Learners progress to 10' })).toHaveAttribute('aria-valuenow', '1');
  await expect(adds.locator('[data-state="earned"]')).toHaveCount(1);
  await expect(achievements).toContainText('Published Libraries includes hidden ones');

  const unpublished = await client.rpc('unpublish_library', { p_library_id: libraryId });
  if (unpublished.error) throw unpublished.error;
  await page.reload();
  await expect(published.locator('[data-ui="achievement-progress"]')).toHaveText('0 / 5');
  await expect(published.locator('[data-state="earned"]')).toHaveCount(1);
  await expect(adds.locator('[data-state="earned"]')).toHaveCount(1);
});

test('the author page shows only earned Library Achievements to other Learners', async ({ browser }) => {
  const author = credentials('shown');
  const { client, learningLanguageId } = await register(author);
  const libraryId = await publishedLibrary(client, learningLanguageId);
  const reader = credentials('visitor');
  const { client: readerClient } = await register(reader);
  const added = await readerClient.rpc('add_published_library', { p_library_id: libraryId });
  if (added.error) throw added.error;

  for (const viewport of [undefined, { width: 390, height: 844 }]) {
    const page = await profilePage(browser, reader, viewport);
    await page.goto(`/authors/${author.username}`);
    const achievements = page.locator('[data-ui="author-page"]').getByRole('region', { name: 'Achievements' });
    const families = achievements.getByRole('list', { name: 'Library Achievements' }).getByRole('listitem').filter({ has: page.getByRole('heading') });
    await expect(families.getByRole('heading')).toHaveText(['Published Libraries', 'Library adds by other Learners']);
    await expect(families.first().getByRole('list', { name: 'Published Libraries tiers' }).getByRole('listitem')).toHaveText([/^1\s*Earned/]);
    await expect(families.last().getByRole('list', { name: 'Library adds by other Learners tiers' }).getByRole('listitem')).toHaveText([/^1\s*Earned/]);
    await expect(achievements).not.toContainText('Own words');
    await expect(achievements).not.toContainText('Completed Lessons');
    await expect(achievements).not.toContainText('Daily Streak');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
    await page.context().close();
  }
});

test('the author page explains when an author has no Library Achievements yet', async ({ browser }) => {
  const author = credentials('quiet');
  const { client, learningLanguageId } = await register(author);
  await capture(client, learningLanguageId, 'palabra', 10);
  const reader = credentials('caller');
  await register(reader);
  const page = await profilePage(browser, reader);
  await page.goto(`/authors/${author.username}`);
  const achievements = page.locator('[data-ui="author-page"]').getByRole('region', { name: 'Achievements' });
  await expect(achievements).toContainText(`@${author.username} has not earned a Library Achievement yet.`);
  await expect(achievements).not.toContainText('Own words');
});

test('completing a Lesson earns the first Completed Lessons tier and starts the Longest Daily Streak', async ({ browser }) => {
  const learner = credentials('lesson');
  const { client, learningLanguageId } = await register(learner);
  await capture(client, learningLanguageId, 'leccion', 4);

  const page = await profilePage(browser, learner);
  const achievements = page.getByRole('region', { name: 'Achievements' });
  const lessons = achievements.locator('[data-family="completed_lessons"]');
  const streak = achievements.locator('[data-family="longest_daily_streak"]');
  await expect(lessons.locator('[data-ui="achievement-progress"]')).toHaveText('0 / 1');
  await expect(streak.locator('[data-ui="achievement-progress"]')).toHaveText('0 / 3');

  await completeOneLesson(page);
  await page.goto('/profile');
  await expect(lessons.locator('[data-ui="achievement-progress"]')).toHaveText('1 / 10');
  await expect(lessons.getByRole('progressbar', { name: 'Completed Lessons progress to 10' })).toHaveAttribute('aria-valuenow', '1');
  await expect(lessons.getByRole('list', { name: 'Completed Lessons tiers' }).locator('[data-state="earned"]')).toHaveText(/^1\s*Earned/);
  await expect(lessons.locator('[data-state="locked"]')).toHaveCount(3);
  await expect(streak.locator('[data-ui="achievement-progress"]')).toHaveText('1 / 3');
  await expect(streak.getByRole('progressbar', { name: 'Longest Daily Streak progress to 3' })).toHaveAttribute('aria-valuenow', '1');
  await expect(streak.locator('[data-state="earned"]')).toHaveCount(0);
});
