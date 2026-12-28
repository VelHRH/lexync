import { expect, test } from '@playwright/test';
import { attachThemeAudioClips, attachThemeExampleAudioClips, synthesiseThemeAudioClips } from '../../apps/web/lib/themes/audio';
import { DeterministicSpeechProvider, wavDurationMs, type SpeechProvider, type SpeechRequest } from '../../apps/web/lib/themes/speech';
import { registerThemeLearner } from '../support/themes';

const expressions = ['maleta', 'vuelo', 'billete', 'frontera', 'equipaje', 'aduana', 'pasaporte', 'andén'];

async function learnerWithTheme(prefix: string) {
  const learner = await registerThemeLearner(prefix, { access: true });
  const { data, error } = await learner.client.rpc('create_theme', {
    p_learning_language_id: learner.learningLanguageId,
    p_description: 'travel',
    p_name: 'Travel',
    p_source_kind: 'general_topic',
    p_source_position: { subtopic: 'Airports', step: 1 },
    p_entries: expressions.map((expression) => ({ expression, translation: `${expression} meaning`, example: `Una frase con ${expression}.`, exampleTranslation: `A sentence with ${expression}.` })),
  });
  if (error) throw error;
  const theme = (data as { theme: { id: string; libraryId: string } }).theme;
  return { learner, theme };
}

async function themeEntries(learner: Awaited<ReturnType<typeof registerThemeLearner>>, libraryId: string) {
  const { data, error } = await learner.client
    .from('learning_vocabulary_entries')
    .select('expression,audio_clip_path,audio_clip_duration_ms')
    .eq('library_id', libraryId);
  if (error) throw error;
  return data as { expression: string; audio_clip_path: string | null; audio_clip_duration_ms: number | null }[];
}

async function themeExamples(learner: Awaited<ReturnType<typeof registerThemeLearner>>) {
  const { data, error } = await learner.client
    .from('examples')
    .select('text,audio_clip_path,audio_clip_duration_ms');
  if (error) throw error;
  return data as { text: string; audio_clip_path: string | null; audio_clip_duration_ms: number | null }[];
}

async function themeGenerationCount(learner: Awaited<ReturnType<typeof registerThemeLearner>>) {
  const { count, error } = await learner.client.from('theme_generations').select('*', { count: 'exact', head: true });
  if (error) throw error;
  return count;
}

function recording(requests: SpeechRequest[]): SpeechProvider {
  const inner = new DeterministicSpeechProvider();
  return {
    async synthesize(request) {
      requests.push(request);
      return inner.synthesize(request);
    },
  };
}

function failingFor(failing: (text: string) => boolean): SpeechProvider {
  const inner = new DeterministicSpeechProvider();
  return {
    async synthesize(request) {
      if (failing(request.text)) throw new Error('The speech provider is unavailable.');
      return inner.synthesize(request);
    },
  };
}

function holding(held: (text: string) => boolean) {
  const inner = new DeterministicSpeechProvider();
  let release = () => {};
  const released = new Promise<void>((resolve) => { release = resolve; });
  const provider: SpeechProvider = {
    async synthesize(request) {
      if (held(request.text)) await released;
      return inner.synthesize(request);
    },
  };
  return { provider, release: () => release() };
}

async function storedFiles(learner: Awaited<ReturnType<typeof registerThemeLearner>>, folder: string) {
  const { data, error } = await learner.client.storage.from('vocabulary-audio-clips').list(folder);
  if (error) throw error;
  return data.map((file) => file.name);
}

test.describe('deterministic speech', () => {
  test('synthesises a playable WAV whose length follows the Expression', async () => {
    const provider = new DeterministicSpeechProvider();
    const short = await provider.synthesize({ text: 'sol', languageTag: 'es', style: 'expression' });
    const long = await provider.synthesize({ text: 'ferrocarril', languageTag: 'es', style: 'expression' });

    expect(short.mimeType).toBe('audio/wav');
    expect(new TextDecoder().decode(short.audio.slice(0, 4))).toBe('RIFF');
    expect(short.durationMs).toBe(wavDurationMs(short.audio));
    expect(short.durationMs).toBeGreaterThan(0);
    expect(long.durationMs).toBeGreaterThan(short.durationMs);
    expect(await provider.synthesize({ text: 'sol', languageTag: 'es', style: 'expression' })).toEqual(short);
  });

  test('refuses audio that is not a WAV', () => {
    expect(() => wavDurationMs(new TextEncoder().encode('not audio at all, just text'))).toThrow();
  });
});

test.describe('Theme Audio Clips', () => {
  test('every generated Vocabulary Entry receives a stored synthesised Audio Clip', async () => {
    const { learner, theme } = await learnerWithTheme('theme-audio');

    const attached = await attachThemeAudioClips({
      client: learner.client,
      learnerId: learner.userId,
      learningLanguageId: learner.learningLanguageId,
      learningLanguageTag: 'es',
      themeId: theme.id,
      libraryId: theme.libraryId,
      provider: new DeterministicSpeechProvider(),
    });

    expect(attached).toBe(expressions.length);
    const entries = await themeEntries(learner, theme.libraryId);
    expect(entries).toHaveLength(expressions.length);
    for (const entry of entries) {
      expect(entry.audio_clip_path).toMatch(new RegExp(`^${learner.userId}/${learner.learningLanguageId}/[0-9a-f-]{36}/[0-9a-f-]{36}\\.wav$`));
      expect(entry.audio_clip_duration_ms).toBeGreaterThan(0);
    }
    const { data: stored, error } = await learner.client.storage.from('vocabulary-audio-clips').download(entries[0].audio_clip_path!);
    if (error) throw error;
    expect(stored.type).toBe('audio/wav');
  });

  test('a clip that cannot be synthesised leaves only its Vocabulary Entry without one', async () => {
    const { learner, theme } = await learnerWithTheme('theme-audio-partial');

    const attached = await attachThemeAudioClips({
      client: learner.client,
      learnerId: learner.userId,
      learningLanguageId: learner.learningLanguageId,
      learningLanguageTag: 'es',
      themeId: theme.id,
      libraryId: theme.libraryId,
      provider: failingFor((text) => text === 'aduana'),
    });

    expect(attached).toBe(expressions.length - 1);
    const entries = await themeEntries(learner, theme.libraryId);
    expect(entries.filter((entry) => !entry.audio_clip_path).map((entry) => entry.expression)).toEqual(['aduana']);
  });

  test('a speech outage never throws and attaches nothing', async () => {
    const { learner, theme } = await learnerWithTheme('theme-audio-outage');

    const attached = await attachThemeAudioClips({
      client: learner.client,
      learnerId: learner.userId,
      learningLanguageId: learner.learningLanguageId,
      learningLanguageTag: 'es',
      themeId: theme.id,
      libraryId: theme.libraryId,
      provider: failingFor(() => true),
    });

    expect(attached).toBe(0);
    expect((await themeEntries(learner, theme.libraryId)).every((entry) => entry.audio_clip_path === null)).toBe(true);
  });
});

test.describe('Theme Audio Clips that arrive during a Lesson', () => {
  test('a slow synthesis never holds back the Audio Clips that are ready', async () => {
    const { learner, theme } = await learnerWithTheme('theme-audio-slow');
    const { provider, release } = holding((text) => text === 'aduana' || text === 'Una frase con aduana.');

    const synthesis = synthesiseThemeAudioClips({
      client: learner.client,
      learnerId: learner.userId,
      learningLanguageId: learner.learningLanguageId,
      learningLanguageTag: 'es',
      themeId: theme.id,
      libraryId: theme.libraryId,
      provider,
    });
    try {
      await expect.poll(async () => (await themeEntries(learner, theme.libraryId)).filter((entry) => !entry.audio_clip_path).map((entry) => entry.expression)).toEqual(['aduana']);
      await expect.poll(async () => (await themeExamples(learner)).filter((example) => !example.audio_clip_path).map((example) => example.text)).toEqual(['Una frase con aduana.']);
    } finally {
      release();
      await synthesis;
    }

    expect((await themeEntries(learner, theme.libraryId)).every((entry) => entry.audio_clip_path !== null)).toBe(true);
    expect((await themeExamples(learner)).every((example) => example.audio_clip_path !== null)).toBe(true);
  });

  test('a recording the Learner makes during synthesis stays, and the synthesised file is removed', async () => {
    const { learner, theme } = await learnerWithTheme('theme-audio-overtaken');
    const { data: entry, error } = await learner.client.from('learning_vocabulary_entries').select('id').eq('library_id', theme.libraryId).eq('expression', 'aduana').single();
    if (error) throw error;
    const folder = `${learner.userId}/${learner.learningLanguageId}/${entry.id}`;
    const { provider, release } = holding((text) => text === 'aduana');

    const synthesis = attachThemeAudioClips({
      client: learner.client,
      learnerId: learner.userId,
      learningLanguageId: learner.learningLanguageId,
      learningLanguageTag: 'es',
      themeId: theme.id,
      libraryId: theme.libraryId,
      provider,
    });
    let attached = 0;
    try {
      const { error: uploadError } = await learner.client.storage.from('vocabulary-audio-clips').upload(`${folder}/mine.webm`, new Blob(['recording'], { type: 'audio/webm' }), { contentType: 'audio/webm' });
      if (uploadError) throw uploadError;
      const { error: recordError } = await learner.client.rpc('set_vocabulary_entry_audio_clip', { p_learning_vocabulary_entry_id: entry.id, p_audio_clip_path: `${folder}/mine.webm`, p_audio_clip_duration_ms: 600 });
      if (recordError) throw recordError;
    } finally {
      release();
      attached = await synthesis;
    }

    expect(attached).toBe(expressions.length - 1);
    expect((await themeEntries(learner, theme.libraryId)).find((candidate) => candidate.expression === 'aduana')?.audio_clip_path).toBe(`${folder}/mine.webm`);
    expect(await storedFiles(learner, folder)).toEqual(['mine.webm']);
  });

  test('an Example edited during synthesis never receives speech of its old text', async () => {
    const { learner, theme } = await learnerWithTheme('theme-audio-edited');
    const { data: example, error } = await learner.client.from('examples').select('id').eq('text', 'Una frase con aduana.').single();
    if (error) throw error;
    const { provider, release } = holding((text) => text === 'Una frase con aduana.');

    const synthesis = attachThemeExampleAudioClips({ client: learner.client, learnerId: learner.userId, learningLanguageTag: 'es', themeId: theme.id, provider });
    try {
      const { data: library, error: libraryError } = await learner.client.rpc('library_page', { p_learning_language_id: learner.learningLanguageId, p_library_id: theme.libraryId });
      if (libraryError) throw libraryError;
      const entry = (library as { entries: { id: string; expression: string; senses: { examples: { id: string; text: string }[] }[] }[] }).entries.find((candidate) => candidate.expression === 'aduana');
      if (!entry) throw new Error('The Vocabulary Entry is missing from the Library.');
      const { error: editError } = await learner.client.rpc('update_vocabulary_entry', {
        p_vocabulary_entry_id: entry.id,
        p_expression: entry.expression,
        p_senses: entry.senses.map((sense) => ({ ...sense, examples: sense.examples.map((candidate) => ({ ...candidate, text: 'Pasamos la aduana.' })) })),
      });
      if (editError) throw editError;
    } finally {
      release();
      await synthesis;
    }

    expect((await themeExamples(learner)).find((candidate) => candidate.text === 'Pasamos la aduana.')).toMatchObject({ audio_clip_path: null });
    expect(await storedFiles(learner, `${learner.userId}/examples/${example.id}`)).toEqual([]);
  });
});

test.describe('Theme Example Audio Clips', () => {
  test('every Example a Theme generates receives a stored synthesised Audio Clip', async () => {
    const { learner, theme } = await learnerWithTheme('theme-example-audio');
    const requests: SpeechRequest[] = [];
    const generationsBefore = await themeGenerationCount(learner);

    const attached = await attachThemeExampleAudioClips({
      client: learner.client,
      learnerId: learner.userId,
      learningLanguageTag: 'es',
      themeId: theme.id,
      provider: recording(requests),
    });

    expect(attached).toBe(expressions.length);
    expect(await themeGenerationCount(learner)).toBe(generationsBefore);
    expect(requests.map((request) => request.text).sort()).toEqual(expressions.map((expression) => `Una frase con ${expression}.`).sort());
    expect(requests.every((request) => request.style === 'sentence' && request.languageTag === 'es')).toBe(true);
    const examples = await themeExamples(learner);
    for (const example of examples) {
      expect(example.audio_clip_path).toMatch(new RegExp(`^${learner.userId}/examples/[0-9a-f-]{36}/[0-9a-f-]{36}\\.wav$`));
      expect(example.audio_clip_duration_ms).toBeGreaterThan(0);
    }
    const { data: stored, error } = await learner.client.storage.from('vocabulary-audio-clips').download(examples[0].audio_clip_path!);
    if (error) throw error;
    expect(stored.type).toBe('audio/wav');
  });

  test('the lyric lines of a music artist Theme are spoken', async () => {
    const learner = await registerThemeLearner('theme-lyric-audio', { access: false });
    const lines = ['noche', 'luna', 'calle', 'fuego', 'viento', 'cielo', 'sombra', 'beso'].map((word) => ({ word, line: `Bajo la ${word} te esperé` }));
    const { data, error } = await learner.client.rpc('create_theme', {
      p_learning_language_id: learner.learningLanguageId,
      p_description: 'Spanish through the songs of Primera',
      p_name: 'Primera',
      p_source_kind: 'music_artist',
      p_source_position: { step: 1, trackIndex: 0, track: 'Primera vez', album: 'Primera', line: 1, next: { track: 'Primera vez', line: 2 } },
      p_entries: lines.map(({ word, line }) => ({ expression: word, translation: `${word} meaning`, example: line, exampleTranslation: `Under the ${word} I waited for you`, song: 'Primera vez' })),
      p_source: { artist: { id: 'artist-1', name: 'Primera' }, tracks: [{ id: 't1', name: 'Primera vez', album: 'Primera', releaseDate: '2017-02-03' }], previousArtists: [] },
    });
    if (error) throw error;
    const theme = (data as { theme: { id: string } }).theme;
    const requests: SpeechRequest[] = [];

    const attached = await attachThemeExampleAudioClips({ client: learner.client, learnerId: learner.userId, learningLanguageTag: 'es', themeId: theme.id, provider: recording(requests) });

    expect(attached).toBe(lines.length);
    expect(requests.map((request) => request.text).sort()).toEqual(lines.map(({ line }) => line).sort());
    expect(requests.every((request) => request.style === 'sentence')).toBe(true);
    expect((await themeExamples(learner)).every((example) => example.audio_clip_path !== null)).toBe(true);
  });

  test('a failed synthesis leaves only its Example without a clip and is never retried', async () => {
    const { learner, theme } = await learnerWithTheme('theme-example-audio-partial');
    const request = { client: learner.client, learnerId: learner.userId, learningLanguageTag: 'es', themeId: theme.id };

    const attached = await attachThemeExampleAudioClips({ ...request, provider: failingFor((text) => text === 'Una frase con aduana.') });
    const retried = await attachThemeExampleAudioClips({ ...request, provider: new DeterministicSpeechProvider() });

    expect(attached).toBe(expressions.length - 1);
    expect(retried).toBe(0);
    expect((await themeExamples(learner)).filter((example) => !example.audio_clip_path).map((example) => example.text)).toEqual(['Una frase con aduana.']);
  });

  test('a speech outage never throws and attaches nothing', async () => {
    const { learner, theme } = await learnerWithTheme('theme-example-audio-outage');

    const attached = await attachThemeExampleAudioClips({ client: learner.client, learnerId: learner.userId, learningLanguageTag: 'es', themeId: theme.id, provider: failingFor(() => true) });

    expect(attached).toBe(0);
    expect((await themeExamples(learner)).every((example) => example.audio_clip_path === null)).toBe(true);
  });
});
