import { createClient } from '@supabase/supabase-js';
import { expect, test, type Page } from '@playwright/test';
import { requireUsernameChoice } from './support/database';

const supabaseUrl = process.env.LEXYNC_SUPABASE_URL ?? 'http://127.0.0.1:54321';
const supabasePublishableKey = process.env.LEXYNC_SUPABASE_PUBLISHABLE_KEY;

type Account = { email: string; password: string };

function credentials(): Account {
  return {
    email: `web-username-${Date.now()}-${crypto.randomUUID()}@example.test`,
    password: `Lexync-${crypto.randomUUID()}-test`,
  };
}

function freshUsername(prefix = 'fox') {
  return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
}

async function register(account: Account, username?: string) {
  if (!supabasePublishableKey) throw new Error('LEXYNC_SUPABASE_PUBLISHABLE_KEY is required.');
  const client = createClient(supabaseUrl, supabasePublishableKey, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signUp({ email: account.email, password: account.password, options: username ? { data: { username } } : undefined });
  if (error || !data.session) throw error ?? new Error('The local learner session is missing.');
  const created = await client.rpc('create_learning_language', { p_language_tag: 'es' });
  if (created.error) throw created.error;
  return { client, learnerId: data.session.user.id };
}

async function signIn(page: Page, account: Account) {
  await page.goto('/auth/sign-in');
  await page.getByLabel('Email').fill(account.email);
  await page.getByLabel('Password').fill(account.password);
  await page.getByLabel('Password').press('Enter');
}

test('a Learner chooses a username when signing up', async ({ page }) => {
  const taken = freshUsername('taken');
  await register(credentials(), taken);
  const account = credentials();
  const chosen = freshUsername();

  await page.goto('/auth/sign-up');
  await page.getByLabel('Email').fill(account.email);
  await page.getByLabel('Password', { exact: true }).fill(account.password);
  await page.getByLabel('Confirm password').fill(account.password);
  const username = page.getByLabel('Username');
  await username.fill('a b');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('alert')).toHaveText('A username uses 3 to 30 letters, digits, underscores or hyphens.');
  await username.fill(taken.toUpperCase());
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('alert')).toHaveText('That username is taken.');
  await username.fill(chosen);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL('/onboarding/learning-language');

  await page.getByLabel('Learning Language', { exact: true }).fill('es');
  await page.getByRole('button', { name: 'Create Learning Language' }).click();
  await expect(page).toHaveURL('/');
  await page.goto('/settings');
  await expect(page.getByLabel('Username')).toHaveValue(chosen);
});

test('a Learner without a chosen username is asked once and can change it in Settings', async ({ page }) => {
  const other = freshUsername('other');
  await register(credentials(), other);
  const account = credentials();
  const { learnerId } = await register(account);
  requireUsernameChoice(learnerId);

  await signIn(page, account);
  await expect(page.getByRole('heading', { name: 'Choose your username' })).toBeVisible();
  const username = page.getByLabel('Username');
  await expect(username).toHaveValue(/^learner-/);
  await username.fill(other);
  await page.getByRole('button', { name: 'Save username' }).click();
  await expect(page.getByRole('alert')).toHaveText('That username is taken.');
  const chosen = freshUsername();
  await username.fill(chosen);
  await page.getByRole('button', { name: 'Save username' }).click();
  await expect(page.getByRole('heading', { name: 'Dynamic Lesson' })).toBeVisible();

  await page.reload();
  await expect(page.getByRole('heading', { name: 'Dynamic Lesson' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Choose your username' })).toHaveCount(0);

  await page.goto('/settings');
  const settingsUsername = page.getByLabel('Username');
  await expect(settingsUsername).toHaveValue(chosen);
  const renamed = freshUsername('owl');
  await settingsUsername.fill(renamed);
  await page.getByRole('button', { name: 'Save username' }).click();
  await expect(page.getByText(`Your username is now @${renamed}.`)).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Username')).toHaveValue(renamed);
});
