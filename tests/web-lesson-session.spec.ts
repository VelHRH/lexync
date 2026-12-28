import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { expect, test, type Browser, type Locator, type Page } from '@playwright/test';
import { seedDynamicLesson } from './support/database';
import { expectActiveLearningLanguage } from './support/language-switcher';

const supabaseUrl = process.env.LEXYNC_SUPABASE_URL ?? 'http://127.0.0.1:54321';
const supabasePublishableKey = process.env.LEXYNC_SUPABASE_PUBLISHABLE_KEY;

type Account = ReturnType<typeof credentials>;
type CapturedEntry = {
  answerLanguageTag: string;
  expression: string;
  senseId: string;
  translation: string;
  translationId: string;
  vocabularyEntryId: string;
};

type LessonQuestionType = 'cloze' | 'translation';
type LessonDirection = 'recognition' | 'recall' | null;
type PendingLessonQuestion = {
  continued_at: string | null;
  revealed_example: string | null;
  revealed_example_translation: string | null;
  revealed_example_translation_answer_language_tag: string | null;
  revealed_meaning: string | null;
  revealed_meaning_answer_language_tag: string | null;
  sense_id: string;
};

const vocabulary = [
  ['casa', 'house'],
  ['perro', 'dog'],
  ['nube', 'cloud'],
  ['libro', 'book'],
  ['mesa', 'table'],
  ['puerta', 'door'],
  ['agua', 'water'],
  ['camino', 'road'],
  ['árbol', 'tree'],
  ['luz', 'light'],
  ['mar', 'sea'],
  ['pan', 'bread'],
  ['reloj', 'clock'],
] as const;

function answerMap() {
  const answers = new Map<string, string>();
  for (const [expression, translation] of vocabulary) {
    answers.set(expression, translation);
    answers.set(translation, expression);
  }
  return answers;
}

function credentials(prefix: string) {
  return { email: `${prefix}-${Date.now()}-${crypto.randomUUID()}@example.test`, password: `Lexync-${crypto.randomUUID()}-test` };
}

async function registerLearner(prefix: string) {
  if (!supabasePublishableKey) throw new Error('LEXYNC_SUPABASE_PUBLISHABLE_KEY is required.');
  const account = credentials(prefix);
  const client = createClient(supabaseUrl, supabasePublishableKey, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signUp({ email: account.email, password: account.password });
  if (error || !data.session) throw error ?? new Error('The local learner session is missing.');
  const { data: language, error: languageError } = await client.rpc('create_learning_language', { p_language_tag: 'es' });
  if (languageError) throw languageError;
  return { account, client, learnerId: data.session.user.id, learningLanguageId: (language as { id: string }).id };
}

async function captureEntry(
  client: SupabaseClient,
  learningLanguageId: string,
  expression: string,
  translation: string,
  answerLanguageTag = 'en',
  options: { createNewSense?: boolean; example?: string; exampleTranslation?: string; senseId?: string } = {},
) {
  const { data, error } = await client.rpc('capture_learning_language_entry', {
    p_answer_language_tag: answerLanguageTag,
    p_create_new_sense: options.createNewSense ?? false,
    p_example: options.example ?? null,
    p_example_translation: options.exampleTranslation ?? null,
    p_expression: expression,
    p_learning_language_id: learningLanguageId,
    p_sense_id: options.senseId ?? null,
    p_translation: translation,
  });
  if (error) throw error;
  return data as CapturedEntry;
}

async function seedEntries(prefix: string, entries: ReadonlyArray<readonly [string, string]> = vocabulary.slice(0, 8)) {
  const fixture = await registerLearner(prefix);
  const captured: CapturedEntry[] = [];
  for (const [expression, translation] of entries) captured.push(await captureEntry(fixture.client, fixture.learningLanguageId, expression, translation));
  return { ...fixture, captured };
}

async function signIn(page: Page, account: Account) {
  await page.goto('/auth/sign-in');
  await page.getByLabel('Email').fill(account.email);
  await page.getByLabel('Password').fill(account.password);
  await page.getByLabel('Password').press('Enter');
  await expect(page).toHaveURL('/');
}

function lessonShell(page: Page) {
  return page.getByRole('main');
}

function lessonQuestion(page: Page) {
  return page.getByRole('region', { name: 'Lesson question' });
}

function answerChoices(page: Page) {
  return lessonQuestion(page).getByRole('radio');
}

function continueButton(page: Page) {
  return lessonShell(page).getByRole('button', { name: 'Continue' });
}

function choiceLabel(page: Page, value: string) {
  return lessonQuestion(page).locator('label.lesson-choice').filter({ has: page.getByRole('radio', { name: value, exact: true }) });
}

function choiceIcons(page: Page) {
  return lessonQuestion(page).locator('.lesson-choice-icon');
}

async function openLessons(page: Page) {
  if (new URL(page.url()).pathname !== '/lessons') await page.goto('/lessons');
}

const runnerUrl = /\/lessons\/[0-9a-f-]{36}$/;

function vocabularyTile(page: Page) {
  return page.locator('[data-ui="lesson-tile-vocabulary"]');
}

function lessonProgressBanner(page: Page) {
  return page.locator('[data-ui="lesson-in-progress"]');
}

async function resumeFromHome(page: Page) {
  await openLessons(page);
  await lessonProgressBanner(page).getByRole('link', { name: 'Resume Lesson' }).click();
  await expect(page).toHaveURL(runnerUrl);
  await expect(lessonQuestion(page)).toBeVisible();
}

async function startFromHome(page: Page) {
  await openLessons(page);
  await vocabularyTile(page).click();
  await expect(page).toHaveURL(runnerUrl);
  await expect(lessonQuestion(page)).toBeVisible();
}

async function questionSnapshot(page: Page) {
  const question = lessonQuestion(page);
  await expect.poll(async () => {
    const count = await answerChoices(page).count();
    return count >= 2 && count <= 4;
  }).toBe(true);
  const type: LessonQuestionType = await question.getByText('Cloze', { exact: true }).count() ? 'cloze' : 'translation';
  const direction: LessonDirection = type === 'cloze'
    ? null
    : (await question.getByText(/^(Recognition|Recall)(?: · .+)?$/).innerText()).split(' · ')[0] as Exclude<LessonDirection, null>;
  return {
    choices: await answerChoices(page).evaluateAll((elements) => elements.map((element) => element.closest('label')?.textContent?.replace(/\s+/g, ' ').trim() ?? element.getAttribute('aria-label') ?? '')),
    direction,
    prompt: (await question.getByRole('heading', { level: 1 }).innerText()).trim(),
    text: (await question.innerText()).replace(/\s+/g, ' ').trim(),
    type,
  };
}

async function selectAnswer(page: Page, choice: Locator) {
  const selectedValue = await choice.inputValue();
  await choice.check();
  await expect(lessonQuestion(page).getByRole('radio', { name: selectedValue, exact: true })).toBeChecked();
  await expect(answerChoices(page).first()).toBeDisabled();
  await expect(lessonShell(page).getByRole('status')).toContainText(/Correct|Not quite/);
  await expect(continueButton(page)).toBeEnabled();
}

async function expectChoiceMarks(correct: Locator, wrong: Locator, unmarked: Locator) {
  await expect(correct.locator('.lesson-choice-icon')).toHaveText('✓');
  await expect(correct.locator('.lesson-choice-icon')).toHaveAttribute('aria-hidden', 'true');
  await expect(wrong.locator('.lesson-choice-icon')).toHaveText('×');
  await expect(wrong.locator('.lesson-choice-icon')).toHaveAttribute('aria-hidden', 'true');
  await expect(unmarked.locator('.lesson-choice-icon')).toHaveCount(0);
}

async function answerCurrentQuestion(page: Page, preferredAnswer?: string) {
  const choices = answerChoices(page);
  const choice = preferredAnswer ? lessonQuestion(page).getByRole('radio', { name: preferredAnswer, exact: true }) : choices.first();
  await selectAnswer(page, choice);
}

async function progressValue(page: Page, property: 'max' | 'value') {
  return lessonShell(page).getByRole('progressbar').evaluateAll((elements, progressProperty) => {
    const progress = elements[0] as HTMLProgressElement | undefined;
    if (!progress) throw new Error('Lesson progress is unavailable.');
    return progressProperty === 'max' ? progress.max : progress.value;
  }, property);
}

async function continueToNextQuestion(page: Page) {
  const currentProgress = await progressValue(page, 'value');
  await continueButton(page).click();
  await expect.poll(async () => {
    if (await page.getByRole('heading', { name: 'Lesson complete', exact: true }).count()) return true;
    return (await progressValue(page, 'value').catch(() => currentProgress)) > currentProgress;
  }, { timeout: 20_000 }).toBe(true);
}

async function advance(page: Page) {
  const before = await progressValue(page, 'value');
  await continueToNextQuestion(page);
  await expect.poll(() => progressValue(page, 'value')).toBeGreaterThan(before);
}

async function completeLesson(page: Page, answers = new Map<string, string>()) {
  const prompts: string[] = [];
  const directions: LessonDirection[] = [];
  const types: LessonQuestionType[] = [];
  const choiceSets: string[][] = [];
  while (await lessonQuestion(page).count()) {
    const snapshot = await questionSnapshot(page);
    prompts.push(snapshot.prompt);
    directions.push(snapshot.direction);
    types.push(snapshot.type);
    choiceSets.push(snapshot.choices.map((choice) => choice.trim()));
    await answerCurrentQuestion(page, answers.get(snapshot.prompt));
    await continueToNextQuestion(page);
  }
  await expect(lessonShell(page).getByRole('heading', { name: 'Lesson complete' })).toBeVisible();
  return { choiceSets, directions, prompts, types };
}

async function newSignedInContext(browser: Browser, page: Page) {
  return browser.newContext({ storageState: await page.context().storageState() });
}

async function bridgeEntryId(client: SupabaseClient, learningVocabularyEntryId: string) {
  const { data, error } = await client.from('vocabulary_entries').select('id').eq('learning_vocabulary_entry_id', learningVocabularyEntryId).limit(1).single();
  if (error) throw error;
  return data.id as string;
}

async function pendingLessonQuestion(client: SupabaseClient, learningLanguageId: string) {
  const { data, error } = await client.rpc('lesson_overview', { p_learning_language_id: learningLanguageId });
  if (error) throw error;
  const lesson = data as { questions: PendingLessonQuestion[] };
  const pendingQuestion = lesson.questions.find((question) => !question.continued_at);
  if (!pendingQuestion) throw new Error('The Lesson fixture did not identify its pending question.');
  return pendingQuestion;
}

function askedEntry(captured: CapturedEntry[], pendingQuestion: PendingLessonQuestion) {
  const questionEntry = captured.find((entry) => entry.senseId === pendingQuestion.sense_id);
  if (!questionEntry) throw new Error('The Lesson fixture did not identify its question Sense.');
  return questionEntry;
}

async function driveToClozeQuestion(page: Page, client: SupabaseClient, learningLanguageId: string, captured: CapturedEntry[]) {
  while ((await questionSnapshot(page)).type !== 'cloze') {
    await answerCurrentQuestion(page);
    await continueToNextQuestion(page);
    if (!(await lessonQuestion(page).count())) throw new Error('The Lesson fixture did not produce a Cloze Question.');
  }
  const pendingQuestion = await pendingLessonQuestion(client, learningLanguageId);
  return { pendingQuestion, questionEntry: askedEntry(captured, pendingQuestion) };
}

async function driveToTranslationQuestion(page: Page, client: SupabaseClient, learningLanguageId: string, captured: CapturedEntry[]) {
  while ((await questionSnapshot(page)).type === 'cloze') {
    await answerCurrentQuestion(page);
    await continueToNextQuestion(page);
    if (!(await lessonQuestion(page).count())) throw new Error('The Lesson fixture did not produce a translation question.');
  }
  const pendingQuestion = await pendingLessonQuestion(client, learningLanguageId);
  return { pendingQuestion, questionEntry: askedEntry(captured, pendingQuestion) };
}

function revealedExample(page: Page) {
  return lessonQuestion(page).locator('.lesson-correction-example-sentence');
}

function revealedExampleTranslation(page: Page) {
  return lessonQuestion(page).locator('.lesson-correction-example-translation');
}

function pronunciationRegion(page: Page) {
  return lessonQuestion(page).locator('.lesson-correction-audio');
}

function pronunciationAudio(page: Page) {
  return lessonQuestion(page).locator('[data-ui="lesson-audio-clip"]');
}

function playPronunciation(page: Page, expression: string) {
  return lessonQuestion(page).getByRole('button', { name: `Play the pronunciation of ${expression}` });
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
    const buffer = await new Blob(chunks, { type: 'audio/webm' }).arrayBuffer();
    return [...new Uint8Array(buffer)];
  });
}

async function recordPronunciation(page: Page, fixture: { client: SupabaseClient; learnerId: string; learningLanguageId: string }, learningVocabularyEntryId: string) {
  const bytes = await recordedClip(page);
  const path = `${fixture.learnerId}/${fixture.learningLanguageId}/${learningVocabularyEntryId}/${crypto.randomUUID()}.webm`;
  const { error: uploadError } = await fixture.client.storage.from('vocabulary-audio-clips').upload(path, new Blob([new Uint8Array(bytes)], { type: 'audio/webm' }), { contentType: 'audio/webm' });
  if (uploadError) throw uploadError;
  const { error } = await fixture.client.rpc('set_vocabulary_entry_audio_clip', {
    p_audio_clip_duration_ms: 600,
    p_audio_clip_path: path,
    p_learning_vocabulary_entry_id: learningVocabularyEntryId,
  });
  if (error) throw error;
}

async function recordExamples(page: Page, fixture: { client: SupabaseClient; learnerId: string }, options: { upload?: boolean } = {}) {
  const { data: examples, error: examplesError } = await fixture.client.from('examples').select('id');
  if (examplesError) throw examplesError;
  const bytes = options.upload === false ? [] : await recordedClip(page);
  for (const example of examples) {
    const path = `${fixture.learnerId}/examples/${example.id}/${crypto.randomUUID()}.webm`;
    if (options.upload !== false) {
      const { error: uploadError } = await fixture.client.storage.from('vocabulary-audio-clips').upload(path, new Blob([new Uint8Array(bytes)], { type: 'audio/webm' }), { contentType: 'audio/webm' });
      if (uploadError) throw uploadError;
    }
    const { error } = await fixture.client.rpc('set_example_audio_clip', { p_audio_clip_duration_ms: 600, p_audio_clip_path: path, p_example_id: example.id });
    if (error) throw error;
  }
}

function exampleRecordingControl(page: Page, state: 'Play' | 'Stop' = 'Play') {
  return lessonQuestion(page).getByRole('button', { name: new RegExp(`^${state} the recording of `) });
}

async function seedExampleEntries(prefix: string, entries: ReadonlyArray<readonly [string, string]>, options: { translateExample?: boolean } = {}) {
  const fixture = await registerLearner(prefix);
  const captured: CapturedEntry[] = [];
  for (const [expression, translation] of entries) {
    captured.push(await captureEntry(fixture.client, fixture.learningLanguageId, expression, translation, 'en', {
      example: `Esta frase contiene ${expression}.`,
      exampleTranslation: options.translateExample ? `This sentence contains ${expression}.` : undefined,
    }));
  }
  return { ...fixture, captured };
}

test.describe('web Lesson', () => {
  test('starts and resumes Lesson from Home for the Active Learning Language without exposing it in navigation', async ({ page }) => {
    const fixture = await seedEntries('lesson-home', vocabulary.slice(0, 3));
    await signIn(page, fixture.account);
    const navigation = page.getByRole('navigation', { name: 'Main navigation' });
    await expect(navigation.getByRole('link', { name: 'Lesson', exact: true })).toHaveCount(0);
    await expect(page.getByLabel('Answer Language')).toHaveCount(0);
    await expectActiveLearningLanguage(page, fixture.learningLanguageId);
    await startFromHome(page);
    const initial = await questionSnapshot(page);
    await lessonShell(page).getByRole('button', { name: 'Exit' }).click();
    await expect(page).toHaveURL('/lessons');
    await openLessons(page);
    await expect(vocabularyTile(page)).toHaveAttribute('aria-disabled', 'true');
    await expect(lessonProgressBanner(page).getByText('Vocabulary Lesson · finish it before starting another one.')).toBeVisible();
    await resumeFromHome(page);
    expect(await questionSnapshot(page)).toEqual(initial);
  });

  test('discards the Lesson in progress and frees both Lesson surfaces', async ({ page }) => {
    const fixture = await seedEntries('lesson-discard', vocabulary.slice(0, 3));
    await signIn(page, fixture.account);
    await startFromHome(page);
    await lessonShell(page).getByRole('button', { name: 'Exit' }).click();
    await expect(page).toHaveURL('/lessons');
    await openLessons(page);
    const banner = lessonProgressBanner(page);
    await expect(banner).toBeVisible();
    await banner.getByRole('button', { name: 'Discard Lesson' }).click();
    const dialog = page.getByRole('dialog', { name: 'Discard this Lesson?' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Discard Lesson' }).click();
    await expect(banner).toHaveCount(0);
    await expect(vocabularyTile(page)).not.toHaveAttribute('aria-disabled', 'true');
    const { data: overview, error } = await fixture.client.rpc('lesson_overview', { p_learning_language_id: fixture.learningLanguageId });
    if (error) throw error;
    expect(overview).toBeNull();
  });

  test('keeps Lesson unavailable until the Active Learning Language has two eligible Senses', async ({ page }) => {
    const fixture = await seedEntries('lesson-unavailable', vocabulary.slice(0, 1));
    await signIn(page, fixture.account);
    await openLessons(page);
    await expect(vocabularyTile(page)).toHaveAttribute('aria-disabled', 'true');
    await expect(page.getByText(/at least two eligible Senses/i)).toBeVisible();
    await captureEntry(fixture.client, fixture.learningLanguageId, 'perro', 'dog');
    await page.reload();
    await expect(vocabularyTile(page)).not.toHaveAttribute('aria-disabled', 'true');
  });

  test('does not enable Lesson for sibling Senses with duplicate normalized translations', async ({ page }) => {
    const fixture = await registerLearner('lesson-duplicate-senses');
    await captureEntry(fixture.client, fixture.learningLanguageId, 'banco', 'bank');
    await captureEntry(fixture.client, fixture.learningLanguageId, 'banco', ' BANK ', 'en', { createNewSense: true });
    await signIn(page, fixture.account);
    await openLessons(page);
    await expect(vocabularyTile(page)).toHaveAttribute('aria-disabled', 'true');
    await expect(page.getByText(/at least two eligible Senses/i)).toBeVisible();
  });

  test('presents a responsive fullscreen exercise with stable actions and keyboard access', async ({ page }) => {
    const fixture = await seedEntries('lesson-shell');
    await signIn(page, fixture.account);
    await startFromHome(page);
    const shell = lessonShell(page);
    await expect(page.getByRole('navigation', { name: 'Main navigation' })).toHaveCount(0);
    await expect(shell.getByRole('button', { name: 'Exit' })).toBeVisible();
    await expect(shell.getByText('Spanish', { exact: true })).toBeVisible();
    await expect(shell.locator('img[src*="/brand/mark-"]')).toHaveCount(1);
    await expect(shell.getByRole('progressbar', { name: 'Lesson progress' })).toBeVisible();
    await expect(lessonQuestion(page).getByRole('heading', { level: 1 })).toBeVisible();
    await expect(continueButton(page)).toBeVisible();
    await expect(continueButton(page)).toBeDisabled();
    const continuePosition = await continueButton(page).boundingBox();
    const firstChoice = answerChoices(page).first();
    const firstChoiceValue = await firstChoice.inputValue();
    await firstChoice.focus();
    await expect(firstChoice).toBeFocused();
    await page.keyboard.press('Space');
    await expect(lessonQuestion(page).getByRole('radio', { name: firstChoiceValue, exact: true })).toBeChecked();
    await expect(continueButton(page)).toBeEnabled();
    const enabledContinuePosition = await continueButton(page).boundingBox();
    if (!continuePosition || !enabledContinuePosition) throw new Error('The stable Continue action is not measurable.');
    expect(enabledContinuePosition.y).toBe(continuePosition.y);
    await continueButton(page).focus();
    await page.keyboard.press('Enter');
    await expect(answerChoices(page).first()).toBeEnabled();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  });

  test('samples one stable unique-Sense queue, alternates directions, and prioritizes previously unpractised material', async ({ page }) => {
    const fixture = await seedEntries('lesson-generation', vocabulary);
    const answerByPrompt = answerMap();
    await signIn(page, fixture.account);
    await startFromHome(page);
    const progress = lessonShell(page).getByRole('progressbar', { name: 'Lesson progress' });
    const total = await progressValue(page, 'max');
    expect(total).toBeGreaterThanOrEqual(8);
    expect(total).toBeLessThanOrEqual(12);
    const initial = await questionSnapshot(page);
    await page.reload();
    expect(await questionSnapshot(page)).toEqual(initial);
    const first = await completeLesson(page, answerByPrompt);
    expect(first.prompts).toHaveLength(total);
    expect(new Set(first.prompts).size).toBe(total);
    const translationDirections = first.directions.filter((direction): direction is Exclude<LessonDirection, null> => direction !== null);
    for (let index = 1; index < translationDirections.length; index += 1) expect(translationDirections[index]).not.toBe(translationDirections[index - 1]);
    const practised = new Set(first.prompts.map((prompt) => vocabulary.find(([expression, translation]) => expression === prompt || translation === prompt)?.[0]));
    const unpractised = vocabulary.filter(([expression]) => !practised.has(expression));
    await lessonShell(page).getByRole('button', { name: 'Start another lesson' }).click();
    const nextPrompt = (await questionSnapshot(page)).prompt;
    expect(unpractised.some(([expression, translation]) => expression === nextPrompt || translation === nextPrompt)).toBe(true);
  });

  test('offers two to four credible multilingual choices without translations or sibling Senses from the prompted entry', async ({ page }) => {
    const fixture = await registerLearner('lesson-choices');
    const bank = await captureEntry(fixture.client, fixture.learningLanguageId, 'banco', 'bank');
    await captureEntry(fixture.client, fixture.learningLanguageId, 'banco', 'банк', 'uk', { senseId: bank.senseId });
    await captureEntry(fixture.client, fixture.learningLanguageId, 'banco', 'bench', 'en', { createNewSense: true });
    await captureEntry(fixture.client, fixture.learningLanguageId, 'río', 'river');
    await captureEntry(fixture.client, fixture.learningLanguageId, 'plaza', 'square');
    await captureEntry(fixture.client, fixture.learningLanguageId, 'cielo', 'sky');
    const { data: otherLanguage, error: otherLanguageError } = await fixture.client.rpc('create_learning_language', { p_language_tag: 'it' });
    if (otherLanguageError) throw otherLanguageError;
    await captureEntry(fixture.client, (otherLanguage as { id: string }).id, 'gatto', 'cat');
    await signIn(page, fixture.account);
    await startFromHome(page);
    let inspectedBanco = false;
    while (await lessonQuestion(page).count()) {
      const snapshot = await questionSnapshot(page);
      expect(snapshot.choices.length).toBeGreaterThanOrEqual(2);
      expect(snapshot.choices.length).toBeLessThanOrEqual(4);
      expect(new Set(snapshot.choices.map((choice) => choice.normalize().trim().toLocaleLowerCase())).size).toBe(snapshot.choices.length);
      expect(snapshot.choices).not.toContain('cat');
      expect(snapshot.choices).not.toContain('gatto');
      if (snapshot.prompt === 'banco' || ['bank', 'банк', 'bench'].includes(snapshot.prompt)) {
        inspectedBanco = true;
        if (snapshot.prompt === 'banco') expect(snapshot.choices.filter((choice) => ['bank', 'банк', 'bench'].includes(choice))).toHaveLength(1);
        else expect(snapshot.choices.filter((choice) => choice === 'banco')).toHaveLength(1);
      }
      await answerCurrentQuestion(page);
      await continueToNextQuestion(page);
    }
    expect(inspectedBanco).toBe(true);
  });

  test('mixes Cloze and translation Questions while alternating translation directions around Cloze Questions', async ({ page }) => {
    const fixture = await registerLearner('lesson-cloze-mixed');
    const entries = vocabulary.slice(0, 8);
    for (const [expression, translation] of entries) {
      await captureEntry(fixture.client, fixture.learningLanguageId, expression, translation, 'en', { example: `Aprendo la palabra ${expression} hoy.` });
    }
    await signIn(page, fixture.account);
    await startFromHome(page);
    const { data: overview, error: overviewError } = await fixture.client.rpc('lesson_overview', { p_learning_language_id: fixture.learningLanguageId });
    if (overviewError) throw overviewError;
    const lesson = overview as { questions: Array<{ question_type: string; sense_id: string }> };
    expect(lesson.questions.some((question) => question.question_type === 'cloze')).toBe(true);
    expect(lesson.questions.some((question) => question.question_type === 'translation')).toBe(true);
    expect(new Set(lesson.questions.map((question) => question.sense_id)).size).toBe(lesson.questions.length);

    const types: LessonQuestionType[] = [];
    const directions: Exclude<LessonDirection, null>[] = [];
    while (await lessonQuestion(page).count()) {
      const snapshot = await questionSnapshot(page);
      types.push(snapshot.type);
      if (snapshot.direction) directions.push(snapshot.direction);
      await answerCurrentQuestion(page);
      await continueToNextQuestion(page);
    }
    expect(types).toContain('cloze');
    expect(types).toContain('translation');
    for (let index = 1; index < directions.length; index += 1) expect(directions[index]).not.toBe(directions[index - 1]);
  });

  test('keeps invalid or insufficient Examples in translation-only Lesson', async ({ page }) => {
    const fixture = await registerLearner('lesson-cloze-fallback');
    await captureEntry(fixture.client, fixture.learningLanguageId, 'casa', 'house', 'en', { example: 'La casa casa necesita pintura.' });
    await captureEntry(fixture.client, fixture.learningLanguageId, 'perro', 'dog', 'en', { example: 'El perrito corre.' });
    await captureEntry(fixture.client, fixture.learningLanguageId, 'nube', 'cloud');
    await signIn(page, fixture.account);
    await startFromHome(page);
    while (await lessonQuestion(page).count()) {
      const snapshot = await questionSnapshot(page);
      expect(snapshot.type).toBe('translation');
      await answerCurrentQuestion(page);
      await continueToNextQuestion(page);
    }
  });

  test('keeps a Cloze Question snapshot stable and uses the existing answer feedback flow', async ({ page, browser }) => {
    const fixture = await registerLearner('lesson-cloze-snapshot');
    const entries = vocabulary.slice(0, 4);
    const captured: CapturedEntry[] = [];
    for (const [expression, translation] of entries) {
      captured.push(await captureEntry(fixture.client, fixture.learningLanguageId, expression, translation, 'en', { example: `Esta frase contiene ${expression}.` }));
    }
    await signIn(page, fixture.account);
    await startFromHome(page);
    while ((await questionSnapshot(page)).type !== 'cloze') {
      await answerCurrentQuestion(page);
      await continueToNextQuestion(page);
      if (!(await lessonQuestion(page).count())) throw new Error('The mixed Cloze fixture did not produce a Cloze Question.');
    }
    const initial = await questionSnapshot(page);
    expect(initial.prompt).toMatch(/_{3,}/);
    await expect(lessonQuestion(page).getByText('Choose the missing expression.', { exact: true })).toBeVisible();
    expect(initial.choices.length).toBeGreaterThanOrEqual(2);
    expect(initial.choices.length).toBeLessThanOrEqual(4);
    const normalizedChoices = initial.choices.map((choice) => choice.normalize('NFC').trim().replace(/\s+/gu, ' ').toLocaleLowerCase('und'));
    expect(new Set(normalizedChoices).size).toBe(initial.choices.length);
    expect(initial.choices.every((choice) => entries.some(([expression]) => expression === choice))).toBe(true);
    const { data: snapshotOverview, error: snapshotOverviewError } = await fixture.client.rpc('lesson_overview', { p_learning_language_id: fixture.learningLanguageId });
    if (snapshotOverviewError) throw snapshotOverviewError;
    const pendingQuestion = (snapshotOverview as { questions: Array<{ continued_at: string | null; sense_id: string }> }).questions.find((question) => !question.continued_at);
    const questionEntry = captured.find((entry) => entry.senseId === pendingQuestion?.sense_id);
    if (!questionEntry) throw new Error('The Cloze snapshot fixture did not identify its question Sense.');
    const normalizedQuestionExpression = questionEntry.expression.normalize('NFC').trim().replace(/\s+/gu, ' ').toLocaleLowerCase('und');
    expect(normalizedChoices.filter((choice) => choice === normalizedQuestionExpression)).toHaveLength(1);
    expect(normalizedChoices.filter((choice) => choice !== normalizedQuestionExpression)).toHaveLength(initial.choices.length - 1);
    const editedEntry = captured.find((entry) => entry.senseId !== questionEntry.senseId);
    if (!editedEntry) throw new Error('The Cloze snapshot fixture needs an independent editable Sense.');
    const editedBridgeId = await bridgeEntryId(fixture.client, editedEntry.vocabularyEntryId);
    const { error: editError } = await fixture.client.rpc('update_vocabulary_entry', {
      p_expression: `${editedEntry.expression}-edited`,
      p_senses: [{ examples: [], id: editedEntry.senseId, translations: [{ id: editedEntry.translationId, text: `${editedEntry.translation}-edited` }] }],
      p_vocabulary_entry_id: editedBridgeId,
    });
    if (editError) throw editError;
    await page.reload();
    expect(await questionSnapshot(page)).toEqual(initial);

    const concurrentPage = await page.context().newPage();
    const restartedContext = await newSignedInContext(browser, page);
    const restartedPage = await restartedContext.newPage();
    try {
      const openLessonUrl = page.url();
      await Promise.all([concurrentPage.goto(openLessonUrl), restartedPage.goto(openLessonUrl)]);
      expect(await questionSnapshot(concurrentPage)).toEqual(initial);
      expect(await questionSnapshot(restartedPage)).toEqual(initial);
      const firstChoice = answerChoices(page).first();
      await selectAnswer(page, firstChoice);
      await expect(firstChoice).toBeDisabled();
      await expect(lessonShell(page).getByRole('status')).toContainText(/Correct|Not quite/);
      await expect(continueButton(page)).toBeEnabled();
      await continueToNextQuestion(page);
      await lessonShell(page).getByRole('button', { name: 'Exit' }).click();
      await expect(page).toHaveURL('/lessons');
      await resumeFromHome(page);
      await expect(lessonShell(page).getByRole('button', { name: 'Exit' })).toBeVisible();
    } finally {
      await concurrentPage.close();
      await restartedContext.close();
    }
  });

  test('withholds the revealed meaning until a cloze answer is submitted and then shows every Translation in the Preferred Answer Language', async ({ page }) => {
    const fixture = await registerLearner('lesson-cloze-meaning');
    const entries = vocabulary.slice(0, 10);
    const captured: CapturedEntry[] = [];
    const secondTranslations = new Map<string, string>();
    for (const [expression, translation] of entries) {
      const entry = await captureEntry(fixture.client, fixture.learningLanguageId, expression, translation, 'en', { example: `Esta frase contiene ${expression}.` });
      captured.push(entry);
      const secondTranslation = `${translation} too`;
      await captureEntry(fixture.client, fixture.learningLanguageId, expression, secondTranslation, 'en', { senseId: entry.senseId });
      secondTranslations.set(entry.senseId, secondTranslation);
    }
    await signIn(page, fixture.account);
    await startFromHome(page);
    const { pendingQuestion, questionEntry } = await driveToClozeQuestion(page, fixture.client, fixture.learningLanguageId, captured);
    await expect(lessonQuestion(page).locator('.lesson-correction-meaning')).toHaveCount(0);
    expect(pendingQuestion.revealed_meaning).toBeNull();
    expect(pendingQuestion.revealed_meaning_answer_language_tag).toBeNull();
    const secondTranslation = secondTranslations.get(questionEntry.senseId);
    if (!secondTranslation) throw new Error('The Cloze meaning fixture lost its second Translation.');
    await answerCurrentQuestion(page, questionEntry.expression);
    await expect(lessonShell(page).getByRole('status')).toContainText('Correct');
    await expect(lessonQuestion(page).getByText('Meaning', { exact: true })).toBeVisible();
    const meaning = lessonQuestion(page).locator('.lesson-correction-meaning');
    await expect(meaning).toBeVisible();
    await expect(meaning).toContainText(questionEntry.translation);
    await expect(meaning).toContainText(secondTranslation);
    await expect(meaning).toHaveAttribute('lang', 'en');
    const { data: answeredOverview, error: answeredOverviewError } = await fixture.client.rpc('lesson_overview', { p_learning_language_id: fixture.learningLanguageId });
    if (answeredOverviewError) throw answeredOverviewError;
    const answeredLesson = answeredOverview as { questions: Array<{ revealed_meaning: string | null; sense_id: string }> };
    const answeredQuestion = answeredLesson.questions.find((question) => question.sense_id === pendingQuestion.sense_id);
    if (!answeredQuestion) throw new Error('The Cloze meaning fixture lost its answered question.');
    expect(answeredQuestion.revealed_meaning).not.toBeNull();
  });

  test('reveals the meaning beside the correct answer after an incorrect cloze answer', async ({ page }) => {
    const fixture = await registerLearner('lesson-cloze-meaning-incorrect');
    const entries = vocabulary.slice(0, 10);
    const captured: CapturedEntry[] = [];
    for (const [expression, translation] of entries) {
      captured.push(await captureEntry(fixture.client, fixture.learningLanguageId, expression, translation, 'en', { example: `Esta frase contiene ${expression}.` }));
    }
    await signIn(page, fixture.account);
    await startFromHome(page);
    const { questionEntry } = await driveToClozeQuestion(page, fixture.client, fixture.learningLanguageId, captured);
    const snapshot = await questionSnapshot(page);
    const wrongChoice = snapshot.choices.find((choice) => choice !== questionEntry.expression);
    if (!wrongChoice) throw new Error('The Cloze meaning fixture needs at least two choices.');
    await answerCurrentQuestion(page, wrongChoice);
    const status = lessonShell(page).getByRole('status');
    await expect(status).toContainText('Not quite');
    await expect(lessonQuestion(page).getByText('Correct answer', { exact: true })).toBeVisible();
    await expect(lessonQuestion(page).locator('.lesson-correction-answer')).toHaveText(questionEntry.expression);
    const meaning = lessonQuestion(page).locator('.lesson-correction-meaning');
    await expect(meaning).toBeVisible();
    await expect(meaning).toContainText(questionEntry.translation);
  });

  test('shows no meaning when the asked Sense has no Translation in the Preferred Answer Language', async ({ page }) => {
    const fixture = await registerLearner('lesson-cloze-meaning-fallback');
    const dominant = vocabulary.slice(0, 9);
    for (const [expression, translation] of dominant) {
      await captureEntry(fixture.client, fixture.learningLanguageId, expression, translation, 'en');
    }
    const clozeEligible = vocabulary.slice(9, 13);
    const captured: CapturedEntry[] = [];
    for (const [expression, translation] of clozeEligible) {
      captured.push(await captureEntry(fixture.client, fixture.learningLanguageId, expression, translation, 'uk', { example: `Esta frase contiene ${expression}.` }));
    }
    await signIn(page, fixture.account);
    await startFromHome(page);
    const { pendingQuestion, questionEntry } = await driveToClozeQuestion(page, fixture.client, fixture.learningLanguageId, captured);
    await answerCurrentQuestion(page, questionEntry.expression);
    await expect(lessonShell(page).getByRole('status')).toContainText('Correct');
    await expect(lessonQuestion(page).locator('.lesson-correction-meaning')).toHaveCount(0);
    await expect(lessonQuestion(page).getByText(questionEntry.translation, { exact: true })).toHaveCount(0);
    const { data: answeredOverview, error: answeredOverviewError } = await fixture.client.rpc('lesson_overview', { p_learning_language_id: fixture.learningLanguageId });
    if (answeredOverviewError) throw answeredOverviewError;
    const answeredLesson = answeredOverview as { questions: Array<{ revealed_meaning: string | null; sense_id: string }> };
    const answeredQuestion = answeredLesson.questions.find((question) => question.sense_id === pendingQuestion.sense_id);
    expect(answeredQuestion?.revealed_meaning).toBeNull();
  });

  test('keeps a revealed cloze meaning stable when the word is edited afterwards', async ({ page }) => {
    const fixture = await registerLearner('lesson-cloze-meaning-stable');
    const entries = vocabulary.slice(0, 10);
    const captured: CapturedEntry[] = [];
    for (const [expression, translation] of entries) {
      captured.push(await captureEntry(fixture.client, fixture.learningLanguageId, expression, translation, 'en', { example: `Esta frase contiene ${expression}.` }));
    }
    await signIn(page, fixture.account);
    await startFromHome(page);
    const { questionEntry } = await driveToClozeQuestion(page, fixture.client, fixture.learningLanguageId, captured);
    await answerCurrentQuestion(page, questionEntry.expression);
    await expect(lessonShell(page).getByRole('status')).toContainText('Correct');
    const meaning = lessonQuestion(page).locator('.lesson-correction-meaning');
    await expect(meaning).toBeVisible();
    await expect(meaning).toContainText(questionEntry.translation);
    const editedBridgeId = await bridgeEntryId(fixture.client, questionEntry.vocabularyEntryId);
    const { error: editError } = await fixture.client.rpc('update_vocabulary_entry', {
      p_expression: questionEntry.expression,
      p_senses: [{ examples: [], id: questionEntry.senseId, translations: [{ id: questionEntry.translationId, text: `${questionEntry.translation}-edited` }] }],
      p_vocabulary_entry_id: editedBridgeId,
    });
    if (editError) throw editError;
    await page.reload();
    await expect(continueButton(page)).toBeEnabled();
    await expect(meaning).toBeVisible();
    await expect(meaning).toContainText(questionEntry.translation);
    await expect(meaning).not.toContainText(`${questionEntry.translation}-edited`);
  });


  test('withholds the Example until an answer is submitted and then reveals it above its Example Translation', async ({ page }) => {
    const fixture = await seedExampleEntries('lesson-example', vocabulary.slice(0, 8), { translateExample: true });
    await signIn(page, fixture.account);
    await startFromHome(page);
    const { pendingQuestion, questionEntry } = await driveToTranslationQuestion(page, fixture.client, fixture.learningLanguageId, fixture.captured);
    await expect(revealedExample(page)).toHaveCount(0);
    expect(pendingQuestion.revealed_example).toBeNull();
    expect(pendingQuestion.revealed_example_translation).toBeNull();
    expect(pendingQuestion.revealed_example_translation_answer_language_tag).toBeNull();
    await answerCurrentQuestion(page);
    await expect(lessonQuestion(page).getByText('Example', { exact: true })).toBeVisible();
    await expect(revealedExample(page)).toHaveText(`Esta frase contiene ${questionEntry.expression}.`);
    await expect(revealedExampleTranslation(page)).toHaveText(`This sentence contains ${questionEntry.expression}.`);
    await expect(revealedExampleTranslation(page)).toHaveAttribute('lang', 'en');
    const answeredQuestion = await pendingLessonQuestion(fixture.client, fixture.learningLanguageId);
    expect(answeredQuestion.revealed_example).toBe(`Esta frase contiene ${questionEntry.expression}.`);
  });

  test('reveals an Example on a recognition question and on a recall question alike', async ({ page }) => {
    const fixture = await seedExampleEntries('lesson-example-directions', vocabulary.slice(0, 8), { translateExample: true });
    await signIn(page, fixture.account);
    await startFromHome(page);
    const seenDirections = new Set<string>();
    while (await lessonQuestion(page).count()) {
      const snapshot = await questionSnapshot(page);
      const questionEntry = askedEntry(fixture.captured, await pendingLessonQuestion(fixture.client, fixture.learningLanguageId));
      await answerCurrentQuestion(page);
      if (snapshot.type !== 'cloze') await expect(revealedExample(page)).toHaveText(`Esta frase contiene ${questionEntry.expression}.`);
      if (snapshot.direction) seenDirections.add(snapshot.direction.toLowerCase());
      await continueToNextQuestion(page);
    }
    expect([...seenDirections].sort()).toEqual(['recall', 'recognition']);
  });

  test('reveals the sentence translation and meaning without repeating the sentence after a cloze answer', async ({ page }) => {
    const fixture = await seedExampleEntries('lesson-example-cloze', vocabulary.slice(0, 10), { translateExample: true });
    await signIn(page, fixture.account);
    await startFromHome(page);
    const { questionEntry } = await driveToClozeQuestion(page, fixture.client, fixture.learningLanguageId, fixture.captured);
    const snapshot = await questionSnapshot(page);
    expect(snapshot.prompt).toContain('_____');
    await answerCurrentQuestion(page, questionEntry.expression);
    await expect(lessonShell(page).getByRole('status')).toContainText('Correct');
    await expect(revealedExampleTranslation(page)).toHaveText(`This sentence contains ${questionEntry.expression}.`);
    await expect(revealedExampleTranslation(page)).toHaveAttribute('lang', 'en');
    await expect(lessonQuestion(page).locator('.lesson-correction-meaning')).toContainText(questionEntry.translation);
    await expect(revealedExample(page)).toHaveCount(0);
    await expect(lessonQuestion(page).getByText('Example', { exact: true })).toHaveCount(0);
    await expect(lessonQuestion(page).getByText(snapshot.prompt.replace('_____', questionEntry.expression), { exact: true })).toHaveCount(0);
  });

  test('shows the Example sentence alone when it carries no Example Translation', async ({ page }) => {
    const fixture = await seedExampleEntries('lesson-example-untranslated', vocabulary.slice(0, 8));
    await signIn(page, fixture.account);
    await startFromHome(page);
    const { questionEntry } = await driveToTranslationQuestion(page, fixture.client, fixture.learningLanguageId, fixture.captured);
    await answerCurrentQuestion(page);
    await expect(revealedExample(page)).toHaveText(`Esta frase contiene ${questionEntry.expression}.`);
    await expect(revealedExampleTranslation(page)).toHaveCount(0);
  });

  test('shows no Example when the asked Sense has none', async ({ page }) => {
    const fixture = await seedEntries('lesson-example-absent');
    await signIn(page, fixture.account);
    await startFromHome(page);
    await answerCurrentQuestion(page);
    await expect(lessonShell(page).getByRole('status')).toContainText(/Correct|Not quite/);
    await expect(revealedExample(page)).toHaveCount(0);
    await expect(lessonQuestion(page).getByText('Example', { exact: true })).toHaveCount(0);
  });

  test('keeps a revealed Example stable when the Example is edited afterwards', async ({ page }) => {
    const fixture = await seedExampleEntries('lesson-example-stable', vocabulary.slice(0, 8), { translateExample: true });
    await signIn(page, fixture.account);
    await startFromHome(page);
    const { questionEntry } = await driveToTranslationQuestion(page, fixture.client, fixture.learningLanguageId, fixture.captured);
    await answerCurrentQuestion(page);
    await expect(revealedExample(page)).toHaveText(`Esta frase contiene ${questionEntry.expression}.`);
    const editedBridgeId = await bridgeEntryId(fixture.client, questionEntry.vocabularyEntryId);
    const { error: editError } = await fixture.client.rpc('update_vocabulary_entry', {
      p_expression: questionEntry.expression,
      p_senses: [{ examples: [{ text: 'Una frase completamente distinta.' }], id: questionEntry.senseId, translations: [{ id: questionEntry.translationId, text: questionEntry.translation }] }],
      p_vocabulary_entry_id: editedBridgeId,
    });
    if (editError) throw editError;
    await page.reload();
    await expect(continueButton(page)).toBeEnabled();
    await expect(revealedExample(page)).toHaveText(`Esta frase contiene ${questionEntry.expression}.`);
    await expect(revealedExample(page)).not.toHaveText('Una frase completamente distinta.');
  });

  test('withholds the pronunciation until an answer is submitted and then plays the recorded word on request', async ({ page }) => {
    const fixture = await seedEntries('lesson-audio');
    await signIn(page, fixture.account);
    await startFromHome(page);
    const questionEntry = askedEntry(fixture.captured, await pendingLessonQuestion(fixture.client, fixture.learningLanguageId));
    await recordPronunciation(page, fixture, questionEntry.vocabularyEntryId);
    await page.reload();
    await expect(lessonQuestion(page)).toBeVisible();
    await expect(pronunciationRegion(page)).toHaveCount(0);

    await answerCurrentQuestion(page);
    await expect(lessonQuestion(page).getByText('Pronunciation', { exact: true })).toBeVisible();
    const control = playPronunciation(page, questionEntry.expression);
    await expect(control).toBeVisible();
    expect(await pronunciationAudio(page).evaluate((element) => (element as HTMLAudioElement).paused)).toBe(true);
    expect(await pronunciationAudio(page).evaluate((element) => (element as HTMLAudioElement).hasAttribute('autoplay'))).toBe(false);

    await control.focus();
    await expect(control).toBeFocused();
    await control.press('Enter');
    await expect(lessonQuestion(page).getByRole('button', { name: `Stop the pronunciation of ${questionEntry.expression}` })).toBeVisible();
  });

  test('offers no pronunciation control, and leaves no gap, for a word with no recording', async ({ page }) => {
    const fixture = await seedEntries('lesson-audio-absent');
    await signIn(page, fixture.account);
    await startFromHome(page);
    const questionEntry = askedEntry(fixture.captured, await pendingLessonQuestion(fixture.client, fixture.learningLanguageId));
    await answerCurrentQuestion(page);
    await expect(lessonShell(page).getByRole('status')).toContainText(/Correct|Not quite/);
    await expect(pronunciationRegion(page)).toHaveCount(0);
    await expect(pronunciationAudio(page)).toHaveCount(0);
    await expect(playPronunciation(page, questionEntry.expression)).toHaveCount(0);
    await expect(lessonQuestion(page).getByText('Pronunciation', { exact: true })).toHaveCount(0);
  });

  test('plays the recorded word on a cloze question as well as a translation question', async ({ page }) => {
    const fixture = await seedExampleEntries('lesson-audio-cloze', vocabulary.slice(0, 10), { translateExample: true });
    await signIn(page, fixture.account);
    await startFromHome(page);
    const { questionEntry } = await driveToClozeQuestion(page, fixture.client, fixture.learningLanguageId, fixture.captured);
    await recordPronunciation(page, fixture, questionEntry.vocabularyEntryId);
    await page.reload();
    await expect(lessonQuestion(page)).toBeVisible();
    expect((await questionSnapshot(page)).type).toBe('cloze');
    await expect(pronunciationRegion(page)).toHaveCount(0);

    await answerCurrentQuestion(page, questionEntry.expression);
    const control = playPronunciation(page, questionEntry.expression);
    await expect(control).toBeVisible();
    await control.press('Enter');
    await expect(lessonQuestion(page).getByRole('button', { name: `Stop the pronunciation of ${questionEntry.expression}` })).toBeVisible();
  });

  test('withholds the revealed Example recording until a translation question is answered and then plays it on request', async ({ page }) => {
    const fixture = await seedExampleEntries('lesson-example-audio', vocabulary.slice(0, 10), { translateExample: true });
    await signIn(page, fixture.account);
    await recordExamples(page, fixture);
    await startFromHome(page);
    await driveToTranslationQuestion(page, fixture.client, fixture.learningLanguageId, fixture.captured);
    await expect(lessonQuestion(page)).toBeVisible();
    await expect(lessonQuestion(page).locator('[data-ui="example-audio-clip"]')).toHaveCount(0);
    await expect(exampleRecordingControl(page)).toHaveCount(0);

    await answerCurrentQuestion(page);
    const control = exampleRecordingControl(page);
    await expect(control).toBeVisible();
    await expect(control).toBeInViewport();
    expect(await lessonQuestion(page).locator('[data-ui="example-audio-clip"]').evaluate((element) => (element as HTMLAudioElement).paused)).toBe(true);
    await control.press('Enter');
    await expect(exampleRecordingControl(page, 'Stop')).toBeVisible();
  });

  test('keeps the sentence recording of a Cloze question hidden until it is answered', async ({ page }) => {
    const fixture = await seedExampleEntries('lesson-example-audio-cloze', vocabulary.slice(0, 10), { translateExample: true });
    await signIn(page, fixture.account);
    await recordExamples(page, fixture);
    await startFromHome(page);
    const { questionEntry } = await driveToClozeQuestion(page, fixture.client, fixture.learningLanguageId, fixture.captured);
    await page.reload();
    await expect(lessonQuestion(page)).toBeVisible();
    expect((await questionSnapshot(page)).type).toBe('cloze');
    await expect(lessonQuestion(page).locator('[data-ui="example-audio-clip"]')).toHaveCount(0);
    await expect(exampleRecordingControl(page)).toHaveCount(0);

    await answerCurrentQuestion(page, questionEntry.expression);
    const control = exampleRecordingControl(page);
    await expect(control).toBeVisible();
    await control.press('Enter');
    await expect(exampleRecordingControl(page, 'Stop')).toBeVisible();
  });

  test('lets the Learner continue past a revealed Example whose recording cannot play', async ({ page }) => {
    const fixture = await seedExampleEntries('lesson-example-audio-missing', vocabulary.slice(0, 10), { translateExample: true });
    await signIn(page, fixture.account);
    await recordExamples(page, fixture, { upload: false });
    await startFromHome(page);
    await answerCurrentQuestion(page);
    await expect(lessonShell(page).getByRole('status')).toContainText(/Correct|Not quite/);
    await exampleRecordingControl(page).click();
    await expect(lessonQuestion(page).getByText('Recording unavailable', { exact: true })).toBeVisible();
    await expect(continueButton(page)).toBeEnabled();
    await continueToNextQuestion(page);
    await answerCurrentQuestion(page);
    await expect(continueButton(page)).toBeEnabled();
  });

  test('offers no pronunciation control on a Dynamic Lesson question, which stands behind no recorded word', async ({ page }) => {
    const fixture = await registerLearner('lesson-audio-dynamic');
    const entry = await captureEntry(fixture.client, fixture.learningLanguageId, 'casa', 'house');
    await signIn(page, fixture.account);
    await recordPronunciation(page, fixture, entry.vocabularyEntryId);
    const lessonId = seedDynamicLesson(fixture.learnerId, fixture.learningLanguageId, Array.from({ length: 8 }, (_unused, index) => ({
      choices: ['casa', 'house'],
      correctAnswer: 'house',
      prompt: `dynamic pronunciation prompt ${index}`,
    })), 'active');
    await page.goto(`/lessons/${lessonId}`);
    await expect(lessonQuestion(page)).toBeVisible();

    await answerCurrentQuestion(page);
    await expect(lessonShell(page).getByRole('status')).toContainText(/Correct|Not quite/);
    await expect(pronunciationRegion(page)).toHaveCount(0);
    await expect(playPronunciation(page, 'casa')).toHaveCount(0);
  });

  test('records and locks one answer, announces semantic feedback, reveals the correction, and advances only on Continue', async ({ page }) => {
    const fixture = await seedEntries('lesson-feedback');
    await signIn(page, fixture.account);
    await startFromHome(page);
    const before = await questionSnapshot(page);
    const correct = answerMap().get(before.prompt);
    if (!correct) throw new Error('The feedback fixture prompt is unknown.');
    const wrongIndex = (await questionSnapshot(page)).choices.findIndex((choice) => choice !== correct);
    const wrong = answerChoices(page).nth(wrongIndex);
    const wrongValue = await wrong.inputValue();
    const colorBefore = await wrong.evaluate((element) => getComputedStyle(element.closest('label') ?? element).borderColor);
    await selectAnswer(page, wrong);
    expect(await questionSnapshot(page)).toEqual(expect.objectContaining({ prompt: before.prompt }));
    await expect(lessonShell(page).getByText('Not quite', { exact: true })).toBeVisible();
    await expect(lessonShell(page).getByText('Correct answer', { exact: true })).toBeVisible();
    const correction = lessonQuestion(page).locator('.lesson-correction-answer');
    await expect(correction).toHaveText(correct);
    expect(Number(await correction.evaluate((element) => getComputedStyle(element).fontWeight))).toBeGreaterThanOrEqual(700);
    await expect(lessonQuestion(page).locator('svg, img').first()).toBeVisible();
    const colorAfter = await lessonQuestion(page).getByRole('radio', { name: wrongValue, exact: true }).evaluate((element) => getComputedStyle(element.closest('label') ?? element).borderColor);
    expect(colorAfter).not.toBe(colorBefore);
    await advance(page);
    expect((await questionSnapshot(page)).prompt).not.toBe(before.prompt);
  });

  test('slides the feedback card in under the choices and skips the slide when reduced motion is preferred', async ({ page }) => {
    const fixture = await seedEntries('lesson-feedback-motion');
    await signIn(page, fixture.account);
    await startFromHome(page);
    await answerCurrentQuestion(page);
    const card = lessonQuestion(page).locator('[data-ui="lesson-feedback-card"]');
    await expect(card).toBeVisible();
    await expect(card).toContainText(/^(Correct|Not quite)/);
    await expect(card.locator('svg')).toBeVisible();
    expect(await card.evaluate((element) => getComputedStyle(element).animationName)).not.toBe('none');
    const [choicesBottom, cardTop] = await Promise.all([
      lessonQuestion(page).locator('.lesson-choices').evaluate((element) => element.getBoundingClientRect().bottom),
      card.evaluate((element) => element.getBoundingClientRect().top),
    ]);
    expect(cardTop).toBeGreaterThanOrEqual(choicesBottom);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.reload();
    await expect(card).toBeVisible();
    expect(await card.evaluate((element) => getComputedStyle(element).animationName)).toBe('none');
  });

  test('marks only the correct choice with a tick and the chosen wrong choice with a cross on an incorrect translation Question, then marks solely the chosen choice on a correct one', async ({ page }) => {
    const fixture = await seedEntries('lesson-feedback-icons');
    await signIn(page, fixture.account);
    await startFromHome(page);
    const answers = answerMap();

    const first = await questionSnapshot(page);
    const correctFirst = answers.get(first.prompt);
    if (!correctFirst) throw new Error('The icon fixture prompt is unknown.');
    const wrongFirst = first.choices.find((choice) => choice !== correctFirst);
    const unmarkedFirst = first.choices.find((choice) => choice !== correctFirst && choice !== wrongFirst);
    if (!wrongFirst || !unmarkedFirst) throw new Error('The icon fixture needs at least three choices.');
    await answerCurrentQuestion(page, wrongFirst);

    await expect(choiceIcons(page)).toHaveCount(2);
    const correctChoice = choiceLabel(page, correctFirst);
    const wrongChoice = choiceLabel(page, wrongFirst);
    const unmarkedChoice = choiceLabel(page, unmarkedFirst);
    await expectChoiceMarks(correctChoice, wrongChoice, unmarkedChoice);

    const [correctColor, wrongColor, unmarkedColor] = await Promise.all([
      correctChoice.evaluate((element) => getComputedStyle(element).borderColor),
      wrongChoice.evaluate((element) => getComputedStyle(element).borderColor),
      unmarkedChoice.evaluate((element) => getComputedStyle(element).borderColor),
    ]);
    expect(correctColor).not.toBe(wrongColor);
    expect(correctColor).not.toBe(unmarkedColor);
    expect(wrongColor).not.toBe(unmarkedColor);

    const status = lessonShell(page).getByRole('status');
    await expect(status).toContainText('Not quite');
    await expect(status).toContainText('Correct answer');
    await expect(status).toContainText(correctFirst);

    await advance(page);

    const second = await questionSnapshot(page);
    const correctSecond = answers.get(second.prompt);
    if (!correctSecond) throw new Error('The icon fixture prompt is unknown.');
    await answerCurrentQuestion(page, correctSecond);
    await expect(choiceIcons(page)).toHaveCount(1);
    await expect(choiceLabel(page, correctSecond).locator('.lesson-choice-icon')).toHaveText('✓');
    await expect(status).toContainText('Correct');
  });

  test('marks only the correct choice with a tick and the chosen wrong choice with a cross on an incorrect Cloze Question', async ({ page }) => {
    const fixture = await registerLearner('lesson-feedback-icons-cloze');
    const entries = vocabulary.slice(0, 8);
    for (const [index, [expression, translation]] of entries.entries()) await captureEntry(fixture.client, fixture.learningLanguageId, expression, translation, 'en', { example: `Oración ${index} contiene ${expression}.` });
    await signIn(page, fixture.account);
    await startFromHome(page);
    while ((await questionSnapshot(page)).type !== 'cloze') {
      await answerCurrentQuestion(page);
      await continueToNextQuestion(page);
      if (!(await lessonQuestion(page).count())) throw new Error('The Cloze fixture did not produce a Cloze Question.');
    }

    const snapshot = await questionSnapshot(page);
    const promptIndex = snapshot.prompt.match(/Oración (\d+) contiene/);
    if (!promptIndex) throw new Error('The Cloze icon fixture prompt does not carry its index marker.');
    const correctChoiceValue = entries[Number(promptIndex[1])]?.[0];
    if (!correctChoiceValue) throw new Error('The Cloze icon fixture could not resolve the correct Expression.');
    const wrongChoiceValue = snapshot.choices.find((choice) => choice !== correctChoiceValue);
    const unmarkedChoiceValue = snapshot.choices.find((choice) => choice !== correctChoiceValue && choice !== wrongChoiceValue);
    if (!wrongChoiceValue || !unmarkedChoiceValue) throw new Error('The Cloze icon fixture needs at least three choices.');
    await answerCurrentQuestion(page, wrongChoiceValue);

    await expect(choiceIcons(page)).toHaveCount(2);
    const correctChoice = choiceLabel(page, correctChoiceValue);
    const wrongChoice = choiceLabel(page, wrongChoiceValue);
    const unmarkedChoice = choiceLabel(page, unmarkedChoiceValue);
    await expectChoiceMarks(correctChoice, wrongChoice, unmarkedChoice);

    const status = lessonShell(page).getByRole('status');
    await expect(status).toContainText('Not quite');
    await expect(status).toContainText('Correct answer');
    await expect(status).toContainText(correctChoiceValue);
  });

  test('resumes stable server state after exit, reload, tabs, and a fresh browser context and converges concurrent answers', async ({ page, browser }) => {
    const fixture = await seedEntries('lesson-resume');
    await signIn(page, fixture.account);
    await startFromHome(page);
    const initial = await questionSnapshot(page);
    await page.reload();
    expect(await questionSnapshot(page)).toEqual(initial);
    const concurrentPage = await page.context().newPage();
    const restartedContext = await newSignedInContext(browser, page);
    const restartedPage = await restartedContext.newPage();
    try {
      const openLessonUrl = page.url();
      await Promise.all([concurrentPage.goto(openLessonUrl), restartedPage.goto(openLessonUrl)]);
      expect(await questionSnapshot(concurrentPage)).toEqual(initial);
      expect(await questionSnapshot(restartedPage)).toEqual(initial);
      await Promise.all([answerChoices(page).first().check(), answerChoices(concurrentPage).first().check()]);
      await Promise.all([
        expect(lessonShell(page).getByRole('status')).toContainText(/Correct|Not quite/),
        expect(lessonShell(concurrentPage).getByRole('status')).toContainText(/Correct|Not quite/),
      ]);
      const { data: lesson, error: lessonError } = await fixture.client.rpc('lesson_overview', { p_learning_language_id: fixture.learningLanguageId });
      if (lessonError) throw lessonError;
      const payload = lesson as { id: string; questions: Array<{ id: string }> };
      const { count, error: attemptsError } = await fixture.client.from('lesson_attempts').select('id', { count: 'exact', head: true }).eq('lesson_id', payload.id).eq('question_id', payload.questions[0].id);
      if (attemptsError) throw attemptsError;
      expect(count).toBe(1);
      await page.reload();
      await expect(continueButton(page)).toBeEnabled();
      await lessonShell(page).getByRole('button', { name: 'Exit' }).click();
      await expect(page).toHaveURL('/lessons');
      await openLessons(page);
      await expect(vocabularyTile(page)).toHaveAttribute('aria-disabled', 'true');
      await expect(lessonProgressBanner(page).getByRole('link', { name: 'Resume Lesson' })).toBeVisible();
    } finally {
      await concurrentPage.close();
      await restartedContext.close();
    }
  });

  test('keeps snapshots through edits and prunes deleted unanswered material', async ({ page }) => {
    const fixture = await seedEntries('lesson-material');
    await signIn(page, fixture.account);
    await startFromHome(page);
    const first = await questionSnapshot(page);
    const untouched = fixture.captured.filter((entry) => !first.text.includes(entry.expression) && !first.text.includes(entry.translation));
    const [edited, deleted] = untouched;
    if (!edited || !deleted) throw new Error('The Lesson material fixture is incomplete.');
    const editedBridgeId = await bridgeEntryId(fixture.client, edited.vocabularyEntryId);
    const deletedBridgeId = await bridgeEntryId(fixture.client, deleted.vocabularyEntryId);
    const { error: editError } = await fixture.client.rpc('update_vocabulary_entry', {
      p_expression: `${edited.expression}-edited`,
      p_senses: [{ examples: [], id: edited.senseId, translations: [{ id: edited.translationId, text: `${edited.translation}-edited` }] }],
      p_vocabulary_entry_id: editedBridgeId,
    });
    if (editError) throw editError;
    const { error: deletionError } = await fixture.client.rpc('delete_vocabulary_entry', { p_vocabulary_entry_id: deletedBridgeId });
    if (deletionError) throw deletionError;
    await page.reload();
    await expect(lessonQuestion(page)).toBeVisible();
    const visible: string[] = [];
    const positions: number[] = [];
    while (await lessonQuestion(page).count()) {
      const snapshot = await questionSnapshot(page);
      visible.push(snapshot.text);
      const position = await lessonShell(page).getByText(/^Lesson question \d+ of \d+$/).innerText();
      positions.push(Number(position.match(/^Lesson question (\d+) of/)?.[1]));
      await answerCurrentQuestion(page);
      await continueToNextQuestion(page);
    }
    expect(positions).toEqual(positions.map((_, index) => index + 1));
    expect(visible.some((text) => text.includes(edited.expression) || text.includes(edited.translation))).toBe(true);
    expect(visible.every((text) => !text.includes(`${edited.expression}-edited`) && !text.includes(`${edited.translation}-edited`))).toBe(true);
    expect(visible.every((text) => !text.includes(deleted.expression) && !text.includes(deleted.translation))).toBe(true);
  });

  test('shows a durable score and missed-answer details and allows unlimited repeated sessions', async ({ page }) => {
    const fixture = await seedEntries('lesson-result');
    await signIn(page, fixture.account);
    await startFromHome(page);
    await expect(lessonShell(page).getByText(/\bReview Sessions?\b/i)).toHaveCount(0);
    const total = await progressValue(page, 'max');
    const first = await questionSnapshot(page);
    const correct = answerMap().get(first.prompt);
    const wrong = (await questionSnapshot(page)).choices.find((choice) => choice !== correct);
    if (!wrong || !correct) throw new Error('The score fixture could not choose a wrong answer.');
    await answerCurrentQuestion(page, wrong);
    await continueToNextQuestion(page);
    while (await lessonQuestion(page).count()) {
      await answerCurrentQuestion(page);
      await continueToNextQuestion(page);
    }
    const result = lessonShell(page);
    await expect(result.getByRole('heading', { name: 'Lesson complete' })).toBeVisible();
    await expect(result.getByText(/\bReview Sessions?\b/i)).toHaveCount(0);
    await expect(result.getByText(new RegExp(`\\d+/${total}`))).toBeVisible();
    await expect(result.getByText(/\d+%/)).toBeVisible();
    const missed = result.getByRole('region', { name: 'Missed answers' });
    await expect(missed.getByText(wrong, { exact: true }).first()).toBeVisible();
    await expect(missed.getByText(correct, { exact: true }).first()).toBeVisible();
    await expect(result.getByText(/\b(?:due|schedule|rating|again|hard|good|easy)\b/i)).toHaveCount(0);
    await expect(lessonShell(page).getByRole('button', { name: 'Back to Lessons' })).toBeVisible();
    await page.reload();
    await expect(result.getByText(new RegExp(`\\d+/${total}`))).toBeVisible();
    await expect(missed.getByText(wrong, { exact: true }).first()).toBeVisible();
    await result.getByRole('button', { name: 'Start another lesson' }).click();
    await expect(lessonQuestion(page)).toBeVisible();
    await lessonShell(page).getByRole('button', { name: 'Exit' }).click();
    await resumeFromHome(page);
    await expect(lessonShell(page).getByText(/\bReview Sessions?\b/i)).toHaveCount(0);
    await lessonShell(page).getByRole('button', { name: 'Exit' }).click();
    await expect(page).toHaveURL('/lessons');
  });

  test('remains reachable on mobile, at 200 percent zoom, and with reduced motion', async ({ page }) => {
    const fixture = await seedEntries('lesson-responsive');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await signIn(page, fixture.account);
    await startFromHome(page);
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '200%';
    });
    await expect(lessonQuestion(page)).toBeVisible();
    await expect(answerChoices(page).last()).toBeVisible();
    await expect(continueButton(page)).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    const motion = await page.locator('body *').evaluateAll((elements) => elements.map((element) => {
      const style = getComputedStyle(element);
      return { animation: style.animationDuration, transition: style.transitionDuration };
    }));
    expect(motion.every(({ animation, transition }) => Number.parseFloat(animation) <= 0.01 && Number.parseFloat(transition) <= 0.01)).toBe(true);
  });
});
