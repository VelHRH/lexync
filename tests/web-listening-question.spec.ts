import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { expect, test, type Page } from '@playwright/test';

const supabaseUrl = process.env.LEXYNC_SUPABASE_URL ?? 'http://127.0.0.1:54321';
const supabasePublishableKey = process.env.LEXYNC_SUPABASE_PUBLISHABLE_KEY;

const vocabulary = [
  ['casa', 'house'],
  ['perro', 'dog'],
  ['nube', 'cloud'],
  ['libro', 'book'],
  ['mesa', 'table'],
  ['puerta', 'door'],
  ['agua', 'water'],
  ['camino', 'road'],
] as const;

type Fixture = { account: { email: string; password: string }; client: SupabaseClient; learnerId: string; learningLanguageId: string; entryIds: Map<string, string> };
type PayloadQuestion = { id: string; ordinal: number; prompt: string; question_type: string; sense_id: string; vocabulary_entry_id: string };

async function seedLearner(prefix: string): Promise<Fixture> {
  if (!supabasePublishableKey) throw new Error('LEXYNC_SUPABASE_PUBLISHABLE_KEY is required.');
  const account = { email: `${prefix}-${Date.now()}-${crypto.randomUUID()}@example.test`, password: `Lexync-${crypto.randomUUID()}-test` };
  const client = createClient(supabaseUrl, supabasePublishableKey, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signUp(account);
  if (error || !data.session) throw error ?? new Error('The local learner session is missing.');
  const { data: language, error: languageError } = await client.rpc('create_learning_language', { p_language_tag: 'es' });
  if (languageError) throw languageError;
  const learningLanguageId = (language as { id: string }).id;
  const entryIds = new Map<string, string>();
  for (const [expression, translation] of vocabulary) {
    const { data: captured, error: captureError } = await client.rpc('capture_learning_language_entry', {
      p_answer_language_tag: 'en',
      p_create_new_sense: false,
      p_example: null,
      p_example_translation: null,
      p_expression: expression,
      p_learning_language_id: learningLanguageId,
      p_sense_id: null,
      p_translation: translation,
    });
    if (captureError) throw captureError;
    entryIds.set(expression, (captured as { vocabularyEntryId: string }).vocabularyEntryId);
  }
  return { account, client, learnerId: data.session.user.id, learningLanguageId, entryIds };
}

async function recordedClip(page: Page) {
  return page.evaluate(async () => {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const recorder = new MediaRecorder(stream, { mimeType: 'audio/webm' });
    const chunks: Blob[] = [];
    recorder.ondataavailable = (event) => {
      if (event.data.size) chunks.push(event.data);
    };
    const stopped = new Promise<void>((resolve) => {
      recorder.onstop = () => resolve();
    });
    recorder.start();
    await new Promise((resolve) => setTimeout(resolve, 600));
    recorder.stop();
    await stopped;
    for (const track of stream.getTracks()) track.stop();
    return [...new Uint8Array(await new Blob(chunks, { type: 'audio/webm' }).arrayBuffer())];
  });
}

async function recordEveryEntry(page: Page, fixture: Fixture) {
  const bytes = new Uint8Array(await recordedClip(page));
  for (const entryId of fixture.entryIds.values()) {
    const path = `${fixture.learnerId}/${fixture.learningLanguageId}/${entryId}/${crypto.randomUUID()}.webm`;
    const { error: uploadError } = await fixture.client.storage.from('vocabulary-audio-clips').upload(path, new Blob([bytes], { type: 'audio/webm' }), { contentType: 'audio/webm' });
    if (uploadError) throw uploadError;
    const { error } = await fixture.client.rpc('set_vocabulary_entry_audio_clip', { p_audio_clip_duration_ms: 600, p_audio_clip_path: path, p_learning_vocabulary_entry_id: entryId });
    if (error) throw error;
  }
}

async function startLessonOpeningWithListening(fixture: Fixture) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const { data, error } = await fixture.client.rpc('start_or_resume_vocabulary_lesson', { p_learning_language_id: fixture.learningLanguageId });
    if (error) throw error;
    const lesson = data as { id: string; questions: PayloadQuestion[] };
    const first = [...lesson.questions].sort((left, right) => left.ordinal - right.ordinal)[0];
    if (first?.question_type === 'listening') return { lessonId: lesson.id, question: first };
    const { error: discardError } = await fixture.client.rpc('discard_lesson', { p_lesson_id: lesson.id });
    if (discardError) throw discardError;
  }
  throw new Error('No Lesson opened with a Listening question.');
}

async function signIn(page: Page, account: Fixture['account']) {
  await page.goto('/auth/sign-in');
  await page.getByLabel('Email').fill(account.email);
  await page.getByLabel('Password').fill(account.password);
  await page.getByLabel('Password').press('Enter');
  await expect(page).toHaveURL('/');
}

function lessonQuestion(page: Page) {
  return page.getByRole('region', { name: 'Lesson question' });
}

function translationOf(expression: string) {
  const pair = vocabulary.find(([candidate]) => candidate === expression);
  if (!pair) throw new Error(`No translation is known for ${expression}.`);
  return pair[1];
}

async function attemptOf(fixture: Fixture, questionId: string) {
  const { data, error } = await fixture.client.from('lesson_attempts').select('question_type, direction, is_correct').eq('question_id', questionId);
  if (error) throw error;
  return data;
}

test.describe('Listening questions', () => {
  test('plays the Expression without showing it, accepts the translation, then reveals the Expression and counts as recognition', async ({ page }) => {
    const fixture = await seedLearner('listening');
    await signIn(page, fixture.account);
    await recordEveryEntry(page, fixture);
    const { lessonId, question } = await startLessonOpeningWithListening(fixture);

    await page.goto(`/lessons/${lessonId}`);
    await expect(lessonQuestion(page).locator('.lesson-direction')).toHaveText('Listening · en');
    const replay = lessonQuestion(page).getByRole('button', { name: /^(Play|Replay) the Expression$/ });
    await expect(replay).toBeEnabled();
    await expect(lessonQuestion(page).getByRole('heading', { name: 'Listen to the Expression' })).toBeAttached();
    await expect(lessonQuestion(page)).not.toContainText(question.prompt);
    await expect(lessonQuestion(page).getByRole('group', { name: 'Choose the meaning of what you hear.' })).toBeVisible();
    expect(await lessonQuestion(page).locator('[data-ui="lesson-listening-clip"]').evaluate((element) => Boolean((element as HTMLAudioElement).src))).toBe(true);

    await replay.click();
    await expect(lessonQuestion(page).getByRole('button', { name: 'Replay the Expression' })).toBeVisible();

    await lessonQuestion(page).getByRole('radio', { name: translationOf(question.prompt), exact: true }).check();
    await expect(page.getByRole('main').getByRole('status')).toContainText('Correct');
    await expect(lessonQuestion(page).getByRole('heading', { name: question.prompt, exact: true })).toBeVisible();
    await expect(lessonQuestion(page).getByRole('button', { name: `Play the pronunciation of ${question.prompt}` })).toBeVisible();
    await expect(lessonQuestion(page).locator('[data-ui="lesson-listening-clip"]')).toHaveCount(0);

    expect(await attemptOf(fixture, question.id)).toEqual([{ question_type: 'listening', direction: 'recognition', is_correct: true }]);
  });

  test('shows the question as recognition when its Audio Clip was removed mid-Lesson, and it stays answerable', async ({ page }) => {
    const fixture = await seedLearner('listening-removed');
    await signIn(page, fixture.account);
    await recordEveryEntry(page, fixture);
    const { lessonId, question } = await startLessonOpeningWithListening(fixture);
    const { error } = await fixture.client.rpc('set_vocabulary_entry_audio_clip', { p_audio_clip_duration_ms: null, p_audio_clip_path: null, p_learning_vocabulary_entry_id: fixture.entryIds.get(question.prompt) });
    if (error) throw error;

    await page.goto(`/lessons/${lessonId}`);
    await expect(lessonQuestion(page).locator('.lesson-direction')).toHaveText('Recognition · en');
    await expect(lessonQuestion(page).getByRole('heading', { name: question.prompt, exact: true })).toBeVisible();
    await expect(lessonQuestion(page).getByRole('button', { name: /the Expression$/ })).toHaveCount(0);

    await lessonQuestion(page).getByRole('radio', { name: translationOf(question.prompt), exact: true }).check();
    await expect(page.getByRole('main').getByRole('status')).toContainText('Correct');
    expect(await attemptOf(fixture, question.id)).toEqual([{ question_type: 'listening', direction: 'recognition', is_correct: true }]);
  });

  test('shows the question as recognition when its Audio Clip fails to load', async ({ page }) => {
    const fixture = await seedLearner('listening-failed');
    await signIn(page, fixture.account);
    await recordEveryEntry(page, fixture);
    const { lessonId, question } = await startLessonOpeningWithListening(fixture);
    await page.route('**/storage/v1/object/**', (route) => route.abort());

    await page.goto(`/lessons/${lessonId}`);
    await expect(lessonQuestion(page).locator('.lesson-direction')).toHaveText('Recognition · en');
    await expect(lessonQuestion(page).getByRole('heading', { name: question.prompt, exact: true })).toBeVisible();
    await expect(lessonQuestion(page)).not.toContainText('Pronunciation unavailable');

    await lessonQuestion(page).getByRole('radio', { name: translationOf(question.prompt), exact: true }).check();
    await expect(page.getByRole('main').getByRole('status')).toContainText('Correct');
  });
});
