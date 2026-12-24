import { expect, test } from '@playwright/test';
import { GenerationProviderError, type SongLyricLineCandidate, type SongLyricsCandidate, type SongLyricsRequest } from '../../apps/web/lib/dynamic-lessons/generation';
import { walkLyricLines } from '../../apps/web/lib/themes/lyrics';
import type { MusicThemeSource } from '../../apps/web/lib/themes/music';

const source: MusicThemeSource = {
  artist: { id: 'artist-1', name: 'Rosalía' },
  tracks: [
    { id: 't-1', name: 'Malamente', album: 'El Mal Querer', releaseDate: '2018' },
    { id: 't-2', name: 'Pienso en tu mirá', album: 'El Mal Querer', releaseDate: '2018' },
    { id: 't-3', name: 'Di mi nombre', album: 'El Mal Querer', releaseDate: '2018' },
  ],
  previousArtists: [],
};

const languages = { learningLanguageTag: 'es', answerLanguageTag: 'en' };

function line(text: string, expression: string): SongLyricLineCandidate {
  return { text, translation: `${text} (en)`, expression, expressionTranslation: `${expression} (en)` };
}

function lyricsProvider(songs: Record<string, SongLyricsCandidate | Error>) {
  const requests: SongLyricsRequest[] = [];
  return {
    requests,
    provider: {
      async findSongLyrics(request: SongLyricsRequest) {
        requests.push(request);
        const song = songs[request.track];
        if (song instanceof Error) throw song;
        return song ?? { sources: [], lines: [] };
      },
    },
  };
}

const cited = ['https://lyrics.example/song'];

test.describe('walking the lyric lines of a music artist Theme', () => {
  test('takes one new word per line, with the line as its Example and its translation as the Example Translation', async () => {
    const { provider, requests } = lyricsProvider({
      Malamente: { sources: cited, lines: [
        line('Me miró malamente', 'miró'),
        line('Ya sé que tienes cuchillo', 'cuchillo'),
        line('Mira cómo la noche cae', 'noche'),
        line('Mira cómo la noche cae', 'noche'),
        line('Un sueño de cristal', 'brillo'),
      ] },
    });
    const walk = await walkLyricLines({ provider, source, resume: { trackIndex: 0, line: 1 }, need: { minSenses: 2, maxSenses: 12, avoidExpressions: ['Cuchillo'] }, languages, step: 1 });
    expect(walk.senses).toEqual([
      { expression: 'miró', translation: 'miró (en)', example: 'Me miró malamente', exampleTranslation: 'Me miró malamente (en)', song: 'Malamente' },
      { expression: 'noche', translation: 'noche (en)', example: 'Mira cómo la noche cae', exampleTranslation: 'Mira cómo la noche cae (en)', song: 'Malamente' },
    ]);
    expect(requests[0]).toEqual({ artist: 'Rosalía', track: 'Malamente', album: 'El Mal Querer', ...languages, avoidExpressions: ['Cuchillo'] });
  });

  const malamente = { sources: cited, lines: [line('Me miró malamente', 'miró'), line('La noche cae', 'noche'), line('Un sueño de cristal', 'sueño'), line('Ya no hay luna', 'luna')] };
  const mirada = { sources: cited, lines: [line('Pienso en tu mirá', 'mirá'), line('Tu mirá es un fuego', 'fuego')] };

  test('stops at the maximum and records the line to resume from', async () => {
    const { provider } = lyricsProvider({ Malamente: malamente });
    const walk = await walkLyricLines({ provider, source, resume: { trackIndex: 0, line: 1 }, need: { minSenses: 1, maxSenses: 2, avoidExpressions: [] }, languages, step: 2 });
    expect(walk.senses.map((sense) => sense.expression)).toEqual(['miró', 'noche']);
    expect(walk.sourcePosition).toEqual({ step: 2, trackIndex: 0, track: 'Malamente', album: 'El Mal Querer', line: 2, next: { trackIndex: 0, track: 'Malamente', line: 3 } });
  });

  test('resumes after the lines already walked and moves to the next song once a song has no line left', async () => {
    const { provider, requests } = lyricsProvider({ Malamente: malamente, 'Pienso en tu mirá': mirada });
    const walk = await walkLyricLines({ provider, source, resume: { trackIndex: 0, line: 3 }, need: { minSenses: 3, maxSenses: 3, avoidExpressions: ['miró', 'noche'] }, languages, step: 3 });
    expect(walk.senses.map((sense) => sense.example)).toEqual(['Un sueño de cristal', 'Ya no hay luna', 'Pienso en tu mirá']);
    expect(requests.map((request) => request.track)).toEqual(['Malamente', 'Pienso en tu mirá']);
    expect(walk.sourcePosition).toEqual({ step: 3, trackIndex: 1, track: 'Pienso en tu mirá', album: 'El Mal Querer', line: 1, next: { trackIndex: 1, track: 'Pienso en tu mirá', line: 2 } });
  });

  test('names the song each new word was taken from', async () => {
    const { provider } = lyricsProvider({ Malamente: malamente, 'Pienso en tu mirá': mirada });
    const walk = await walkLyricLines({ provider, source, resume: { trackIndex: 0, line: 4 }, need: { minSenses: 3, maxSenses: 3, avoidExpressions: [] }, languages, step: 3 });
    expect(walk.senses.map((sense) => [sense.expression, sense.song])).toEqual([['luna', 'Malamente'], ['mirá', 'Pienso en tu mirá'], ['fuego', 'Pienso en tu mirá']]);
  });

  test('points at the next song when the maximum is reached on a song\'s last line', async () => {
    const { provider } = lyricsProvider({ 'Pienso en tu mirá': mirada });
    const walk = await walkLyricLines({ provider, source, resume: { trackIndex: 1, line: 1 }, need: { minSenses: 2, maxSenses: 2, avoidExpressions: [] }, languages, step: 4 });
    expect(walk.sourcePosition.next).toEqual({ trackIndex: 2, track: 'Di mi nombre', line: 1 });
  });

  test('skips a song whose lyrics come without a cited source', async () => {
    const { provider } = lyricsProvider({ Malamente: { sources: [], lines: malamente.lines }, 'Pienso en tu mirá': mirada });
    const walk = await walkLyricLines({ provider, source, resume: { trackIndex: 0, line: 1 }, need: { minSenses: 2, maxSenses: 2, avoidExpressions: [] }, languages, step: 2 });
    expect(walk.senses.map((sense) => sense.example)).toEqual(['Pienso en tu mirá', 'Tu mirá es un fuego']);
    expect(walk.sourcePosition).toMatchObject({ trackIndex: 1, line: 2 });
  });

  test('takes no lyrics when grounding is over quota', async () => {
    const { provider } = lyricsProvider({ Malamente: malamente, 'Pienso en tu mirá': new GenerationProviderError('quota', 'over quota') });
    await expect(walkLyricLines({ provider, source, resume: { trackIndex: 0, line: 1 }, need: { minSenses: 6, maxSenses: 6, avoidExpressions: [] }, languages, step: 2 })).rejects.toMatchObject({ kind: 'quota' });
  });

  test('refuses too few new words while songs remain', async () => {
    const { provider } = lyricsProvider({});
    await expect(walkLyricLines({ provider, source, resume: { trackIndex: 0, line: 1 }, need: { minSenses: 1, maxSenses: 2, avoidExpressions: [] }, languages, step: 2 })).rejects.toThrow('too few');
  });

  test('keeps the words found when the artist\'s songs run out, with nothing left to resume', async () => {
    const { provider } = lyricsProvider({ 'Di mi nombre': { sources: cited, lines: [line('Di mi nombre', 'nombre')] } });
    const walk = await walkLyricLines({ provider, source, resume: { trackIndex: 2, line: 1 }, need: { minSenses: 3, maxSenses: 4, avoidExpressions: [] }, languages, step: 9 });
    expect(walk.senses.map((sense) => sense.expression)).toEqual(['nombre']);
    expect(walk.sourcePosition).toMatchObject({ trackIndex: 2, line: 1, next: null });
  });
});
