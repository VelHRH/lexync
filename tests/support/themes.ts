import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { expect, type Page } from '@playwright/test';
import { grantThemeAccess } from './database';

const supabaseUrl = process.env.LEXYNC_SUPABASE_URL ?? 'http://127.0.0.1:54321';
const supabasePublishableKey = process.env.LEXYNC_SUPABASE_PUBLISHABLE_KEY;

export type ThemeLearner = {
  account: { email: string; password: string };
  client: SupabaseClient;
  learningLanguageId: string;
  userId: string;
};

export async function registerThemeLearner(prefix: string, { access }: { access: boolean }): Promise<ThemeLearner> {
  if (!supabasePublishableKey) throw new Error('LEXYNC_SUPABASE_PUBLISHABLE_KEY is required.');
  const account = { email: `${prefix}-${Date.now()}-${crypto.randomUUID()}@example.test`, password: `Lexync-${crypto.randomUUID()}-test` };
  const client = createClient(supabaseUrl, supabasePublishableKey, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signUp({ email: account.email, password: account.password });
  if (error || !data.session || !data.user) throw error ?? new Error('The local learner session is missing.');
  const { data: language, error: languageError } = await client.rpc('create_learning_language', { p_language_tag: 'es' });
  if (languageError) throw languageError;
  const learningLanguageId = (language as { id: string }).id;
  const { error: captureError } = await client.rpc('capture_learning_language_entry', {
    p_answer_language_tag: 'en',
    p_expression: 'casa',
    p_learning_language_id: learningLanguageId,
    p_translation: 'house',
  });
  if (captureError) throw captureError;
  if (access) grantThemeAccess(data.user.id);
  return { account, client, learningLanguageId, userId: data.user.id };
}

export async function signIn(page: Page, account: { email: string; password: string }) {
  await page.goto('/auth/sign-in');
  await page.getByLabel('Email').fill(account.email);
  await page.getByLabel('Password').fill(account.password);
  await page.getByLabel('Password').press('Enter');
  await expect(page).toHaveURL('/');
}

export function themeComposer(page: Page) {
  return page.locator('[data-ui="theme-composer"]');
}

export function themePlan(page: Page) {
  return page.getByRole('form', { name: 'Theme plan' });
}

export async function composeTheme(page: Page, description: string) {
  if (new URL(page.url()).pathname !== '/') await page.goto('/');
  await themeComposer(page).getByLabel('What do you want to practise?').fill(description);
  await themeComposer(page).getByRole('button', { name: 'Start Theme' }).click();
}

export async function themeState(client: SupabaseClient) {
  const [{ data: themes, error: themeError }, { data: libraries, error: libraryError }, { data: lessons, error: lessonError }] = await Promise.all([
    client.from('themes').select('id,name,library_id,source_kind,source_position'),
    client.from('libraries').select('id,name,answer_language_tag'),
    client.from('lessons').select('id,status,library_id'),
  ]);
  if (themeError || libraryError || lessonError) throw themeError ?? libraryError ?? lessonError;
  return { themes: themes ?? [], libraries: libraries ?? [], lessons: lessons ?? [] };
}

const themeEntries = [
  ['maleta', 'suitcase'],
  ['vuelo', 'flight'],
  ['billete', 'ticket'],
  ['frontera', 'border'],
  ['equipaje', 'luggage'],
  ['aduana', 'customs'],
  ['pasaporte', 'passport'],
  ['andén', 'platform'],
].map(([expression, translation]) => ({ expression, translation, example: `Busco ${expression} aquí.` }));

export async function createTheme(learner: ThemeLearner, name: string, subtopic: string) {
  const { data, error } = await learner.client.rpc('create_theme', {
    p_learning_language_id: learner.learningLanguageId,
    p_description: name,
    p_name: name,
    p_source_kind: 'general_topic',
    p_source_position: { subtopic, step: 1 },
    p_entries: themeEntries,
  });
  if (error) throw error;
  return data as { theme: { id: string; libraryId: string }; lesson: { id: string } };
}

export async function discardLesson(learner: ThemeLearner, lessonId: string) {
  const { error } = await learner.client.rpc('discard_lesson', { p_lesson_id: lessonId });
  if (error) throw error;
}

export type StoredPreparedTopUp = {
  id: string;
  status: string;
  source_position: Record<string, unknown> | null;
  senses: { expression: string; song: string | null; audio_clip_path: string | null }[];
  examples: { text: string; audio_clip_path: string | null }[];
};

export async function preparedTopUp(learner: ThemeLearner): Promise<StoredPreparedTopUp | null> {
  const { data, error } = await learner.client
    .from('theme_prepared_top_ups')
    .select('id,status,source_position,senses:theme_prepared_senses(expression,song,audio_clip_path),examples:theme_prepared_examples(text,audio_clip_path)')
    .order('ordinal', { referencedTable: 'theme_prepared_senses' })
    .order('ordinal', { referencedTable: 'theme_prepared_examples' })
    .maybeSingle();
  if (error) throw error;
  return data as StoredPreparedTopUp | null;
}

export async function spokenTopUp(learner: ThemeLearner): Promise<StoredPreparedTopUp> {
  let prepared: StoredPreparedTopUp | null = null;
  await expect.poll(async () => {
    prepared = await preparedTopUp(learner);
    return prepared?.status === 'ready' && [...prepared.senses, ...prepared.examples].every((item) => item.audio_clip_path);
  }, { timeout: 20_000 }).toBe(true);
  return prepared as unknown as StoredPreparedTopUp;
}
