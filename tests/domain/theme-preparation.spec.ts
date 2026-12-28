import { expect, test } from '@playwright/test';
import { DeterministicGenerationProvider, type GenerationProvider } from '../../apps/web/lib/dynamic-lessons/generation';
import { generateShortfall, type ThemeLessonPlan } from '../../apps/web/lib/themes/lesson-top-up';
import { DeterministicMusicCatalog } from '../../apps/web/lib/themes/music';
import { beginThemePreparation, runThemePreparation, type PreparationProviders, type StartedThemeLesson } from '../../apps/web/lib/themes/preparation';
import { DeterministicSpeechProvider } from '../../apps/web/lib/themes/speech';
import { revokeThemeAccess, seedReadyMaterial, useTodaysThemeGenerations } from '../support/database';
import { preparedTopUp, registerThemeLearner, type ThemeLearner } from '../support/themes';

const words = ['maleta', 'vuelo', 'billete', 'frontera', 'equipaje', 'aduana', 'pasaporte', 'andén'];
const tracks = [
  { id: 't1', name: 'Marea', album: 'Mar', releaseDate: '2019-10' },
  { id: 't2', name: 'Ventana', album: 'Ciudad', releaseDate: '2022-05-20' },
];
const artist = { id: 'artist-1', name: 'Primera' };

const providers: PreparationProviders = {
  generation: () => new DeterministicGenerationProvider(),
  speech: () => new DeterministicSpeechProvider(),
  catalog: () => new DeterministicMusicCatalog(),
};

function generationThat(overrides: Partial<GenerationProvider>): () => GenerationProvider {
  return () => Object.assign(new DeterministicGenerationProvider(), overrides);
}

type SourceInput = { sourceKind: 'general_topic' | 'music_artist' | 'learning_material'; source?: unknown; sourcePosition: Record<string, unknown> };

async function startedLesson(learner: ThemeLearner, { sourceKind, source, sourcePosition }: SourceInput): Promise<StartedThemeLesson & { libraryId: string }> {
  const { data, error } = await learner.client.rpc('create_theme', {
    p_learning_language_id: learner.learningLanguageId,
    p_description: 'travel',
    p_name: 'Travel',
    p_source_kind: sourceKind,
    p_source_position: sourcePosition,
    p_entries: words.map((expression) => ({ expression, translation: `${expression} meaning`, example: `Una frase con ${expression}.` })),
    ...(source ? { p_source: source } : {}),
  });
  if (error) throw error;
  const { theme } = data as { theme: { id: string; libraryId: string } };
  return {
    client: learner.client,
    learnerId: learner.userId,
    learningLanguageId: learner.learningLanguageId,
    languages: { learningLanguageTag: 'es', answerLanguageTag: 'en' },
    themeId: theme.id,
    libraryId: theme.libraryId,
    source: source ?? {},
    sourceKind,
    sourcePosition,
  };
}

async function prepare(lesson: StartedThemeLesson, using: PreparationProviders = providers) {
  const preparation = await beginThemePreparation(lesson);
  if (preparation) await runThemePreparation(lesson, preparation, using);
  return preparation;
}

async function storedTheme(learner: ThemeLearner) {
  const { data, error } = await learner.client.from('themes').select('source,source_position').single();
  if (error) throw error;
  return data as { source: { proposal?: { name: string }; tracks?: unknown }; source_position: unknown };
}

const general: SourceInput = { sourceKind: 'general_topic', sourcePosition: { subtopic: 'Airports', step: 1 } };

test.describe('preparing the next Theme Lesson', () => {
  test('a general topic Theme prepares spoken words without changing its Source Position', async () => {
    const learner = await registerThemeLearner('prepare-general', { access: true });
    const lesson = await startedLesson(learner, general);
    await prepare(lesson);

    const prepared = await preparedTopUp(learner);
    expect(prepared?.status).toBe('ready');
    expect(prepared?.senses.length).toBeGreaterThanOrEqual(8);
    expect(prepared?.senses.every((sense) => sense.audio_clip_path)).toBe(true);
    expect(prepared?.examples).toHaveLength(prepared?.senses.length ?? 0);
    expect(prepared?.examples.every((example) => example.audio_clip_path)).toBe(true);
    expect((await storedTheme(learner)).source_position).toEqual({ subtopic: 'Airports', step: 1 });

    const [sense] = prepared?.senses ?? [];
    const { data: file, error } = await learner.client.storage.from('vocabulary-audio-clips').download(sense.audio_clip_path ?? '');
    if (error) throw error;
    expect(file.type).toBe('audio/wav');
  });

  test('a music artist Theme prepares the next lyric lines with their song', async () => {
    const learner = await registerThemeLearner('prepare-music', { access: true });
    const lesson = await startedLesson(learner, {
      sourceKind: 'music_artist',
      source: { artist, tracks, previousArtists: [] },
      sourcePosition: { step: 1, trackIndex: 0, track: 'Marea', album: 'Mar', line: 2, next: { trackIndex: 0, track: 'Marea', line: 3 } },
    });
    await prepare(lesson);

    const prepared = await preparedTopUp(learner);
    expect(prepared?.source_position).toMatchObject({ step: 2, trackIndex: 0, track: 'Marea' });
    expect(new Set(prepared?.senses.map((sense) => sense.song))).toEqual(new Set(['Marea']));
  });

  test('a Learning Material Theme prepares the sentences that come next', async () => {
    const learner = await registerThemeLearner('prepare-material', { access: true });
    const sentences = Array.from({ length: 12 }, (_, index) => `Palabra${index} viaja lejos.`);
    const passageId = seedReadyMaterial(learner.userId, learner.learningLanguageId, sentences.join(' '));
    const lesson = await startedLesson(learner, {
      sourceKind: 'learning_material',
      source: { passages: [{ id: passageId }] },
      sourcePosition: { step: 1, passageIndex: 0, passageId, sentence: 1, next: { passageIndex: 0, passageId, sentence: 2 } },
    });
    await prepare(lesson);

    const prepared = await preparedTopUp(learner);
    expect(prepared?.source_position).toMatchObject({ step: 2, passageIndex: 0, sentence: 9 });
    expect(prepared?.examples.map((example) => example.text)).toEqual(sentences.slice(1, 9));
  });

  test('a music artist whose songs have run out gets a proposal, none of the new artist’s songs, and no generation claim', async () => {
    const learner = await registerThemeLearner('prepare-exhausted', { access: true });
    const lesson = await startedLesson(learner, {
      sourceKind: 'music_artist',
      source: { artist, tracks, previousArtists: [] },
      sourcePosition: { step: 4, trackIndex: 1, track: 'Ventana', album: 'Ciudad', line: 16, next: null },
    });
    await prepare(lesson);

    expect((await storedTheme(learner)).source).toMatchObject({ proposal: { name: 'Primera Revival' }, tracks });
    expect(await preparedTopUp(learner)).toBeNull();
    const { count } = await learner.client.from('theme_generations').select('id', { count: 'exact', head: true });
    expect(count).toBe(0);
  });

  test('nothing is prepared once the Learner has declined a similar artist', async () => {
    const learner = await registerThemeLearner('prepare-declined', { access: true });
    const lesson = await startedLesson(learner, {
      sourceKind: 'music_artist',
      source: { artist, tracks, previousArtists: [], declined: true },
      sourcePosition: { step: 4, trackIndex: 1, track: 'Ventana', album: 'Ciudad', line: 16, next: null },
    });
    expect(await beginThemePreparation(lesson)).toBeNull();
  });

  test('concurrent requests prepare a Theme once', async () => {
    const learner = await registerThemeLearner('prepare-concurrent', { access: true });
    const lesson = await startedLesson(learner, general);
    const started = await Promise.all(Array.from({ length: 5 }, () => beginThemePreparation(lesson)));
    expect(started.filter(Boolean)).toHaveLength(1);
    const { count } = await learner.client.from('theme_generations').select('id', { count: 'exact', head: true });
    expect(count).toBe(1);
  });

  test('nothing is prepared without Theme Access or over the Theme Generation Limit', async () => {
    const learner = await registerThemeLearner('prepare-refused', { access: true });
    const lesson = await startedLesson(learner, general);
    useTodaysThemeGenerations(learner.userId);
    expect(await beginThemePreparation(lesson)).toBeNull();
    revokeThemeAccess(learner.userId);
    expect(await beginThemePreparation(lesson)).toBeNull();
  });

  test('a failed generation leaves nothing prepared, so the Theme can be prepared again', async () => {
    const learner = await registerThemeLearner('prepare-failed', { access: true });
    const lesson = await startedLesson(learner, general);
    await prepare(lesson, { ...providers, generation: generationThat({ harvestThemeSenses: async () => { throw new Error('no provider'); } }) });
    expect(await preparedTopUp(learner)).toBeNull();
    await prepare(lesson);
    expect((await preparedTopUp(learner))?.status).toBe('ready');
  });

  test('a speech outage keeps the prepared words', async () => {
    const learner = await registerThemeLearner('prepare-silent', { access: true });
    const lesson = await startedLesson(learner, general);
    await prepare(lesson, { ...providers, speech: () => ({ synthesize: async () => { throw new Error('no speech'); } }) });
    const prepared = await preparedTopUp(learner);
    expect(prepared?.status).toBe('ready');
    expect(prepared?.senses.every((sense) => sense.audio_clip_path === null)).toBe(true);
  });
});

test.describe('the shortfall of a Prepared Top-up', () => {
  test('continues from the prepared Source Position and avoids the prepared words', async () => {
    const learner = await registerThemeLearner('prepare-shortfall', { access: false });
    const plan: ThemeLessonPlan = {
      id: 'theme', name: 'Travel', description: 'travel', sourceKind: 'general_topic', source: {}, sourcePosition: { subtopic: 'Airports', step: 1 },
      learningLanguageId: learner.learningLanguageId, libraryId: 'library', activeLessonId: null, activeLessonInTheme: false,
      newSenseMinimum: 3, newSenseMaximum: 4, avoidExpressions: ['maleta'], shownExamples: [],
      sensesNeedingExamples: [{ senseId: 'sense', expression: 'maleta', translation: 'suitcase', examples: [] }],
    };
    const requests: unknown[] = [];
    const generation = new DeterministicGenerationProvider();
    const provider = Object.assign(new DeterministicGenerationProvider(), {
      generateThemeTopUp: async (request: Parameters<GenerationProvider['generateThemeTopUp']>[0]) => {
        requests.push(request);
        return generation.generateThemeTopUp(request);
      },
    });

    const topUp = await generateShortfall({ client: learner.client, provider, plan, languages: { learningLanguageTag: 'es', answerLanguageTag: 'en' } }, {
      id: 'prepared', status: 'ready', stalled: false, sourcePosition: { subtopic: 'Hotels', step: 2 }, expressions: ['hotel', 'cama'], shortfallMinimum: 1, shortfallMaximum: 2, fillsLesson: true,
    });

    expect(requests).toEqual([expect.objectContaining({ previousSubtopic: 'Hotels', step: 2, minSenses: 1, maxSenses: 2, avoidExpressions: ['maleta', 'hotel', 'cama'] })]);
    expect(topUp.senses.length).toBeGreaterThanOrEqual(1);
    expect(topUp.senses.length).toBeLessThanOrEqual(2);
    expect(topUp.examples).toEqual([]);
  });
});
