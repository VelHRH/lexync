import { expect, test } from '@playwright/test';
import { attachThemeAudioClips } from '../../apps/web/lib/themes/audio';
import { DeterministicSpeechProvider, wavDurationMs, type SpeechProvider } from '../../apps/web/lib/themes/speech';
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

function failingFor(failing: (text: string) => boolean): SpeechProvider {
  const inner = new DeterministicSpeechProvider();
  return {
    async synthesize(request) {
      if (failing(request.text)) throw new Error('The speech provider is unavailable.');
      return inner.synthesize(request);
    },
  };
}

test.describe('deterministic speech', () => {
  test('synthesises a playable WAV whose length follows the Expression', async () => {
    const provider = new DeterministicSpeechProvider();
    const short = await provider.synthesize({ text: 'sol', languageTag: 'es' });
    const long = await provider.synthesize({ text: 'ferrocarril', languageTag: 'es' });

    expect(short.mimeType).toBe('audio/wav');
    expect(new TextDecoder().decode(short.audio.slice(0, 4))).toBe('RIFF');
    expect(short.durationMs).toBe(wavDurationMs(short.audio));
    expect(short.durationMs).toBeGreaterThan(0);
    expect(long.durationMs).toBeGreaterThan(short.durationMs);
    expect(await provider.synthesize({ text: 'sol', languageTag: 'es' })).toEqual(short);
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
