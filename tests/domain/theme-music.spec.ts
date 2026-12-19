import { expect, test } from '@playwright/test';
import { DeterministicGenerationProvider, type ThemeSenseCandidate, type ThemeSensesRequest } from '../../apps/web/lib/dynamic-lessons/generation';
import { ThemeGenerationError, validateMusicSenses, validateThemePlan } from '../../apps/web/lib/themes/validation';
import { MUSIC_LINES_PER_TRACK, musicSourcePosition, nextMusicPoint, orderArtistTracks, type MusicAlbum } from '../../apps/web/lib/themes/music';

const albums: MusicAlbum[] = [
  {
    id: 'album-late',
    name: 'Late Album',
    releaseDate: '2021-09-10',
    tracks: [
      { id: 't-late-2', name: 'Second Late', discNumber: 1, trackNumber: 2 },
      { id: 't-late-1', name: 'First Late', discNumber: 1, trackNumber: 1 },
      { id: 't-late-bonus', name: 'Bonus', discNumber: 2, trackNumber: 1 },
    ],
  },
  {
    id: 'single-early',
    name: 'Debut Single',
    releaseDate: '2018',
    tracks: [{ id: 't-debut', name: 'Debut', discNumber: 1, trackNumber: 1 }],
  },
  {
    id: 'album-middle',
    name: 'Middle Album',
    releaseDate: '2019-03',
    tracks: [
      { id: 't-debut-album', name: 'debut', discNumber: 1, trackNumber: 3 },
      { id: 't-middle-1', name: 'Opening', discNumber: 1, trackNumber: 1 },
      { id: 't-middle-2', name: 'Closing', discNumber: 1, trackNumber: 2 },
    ],
  },
];

test.describe('music artist track order', () => {
  test('takes albums oldest first and each album in disc and track order, dropping repeated songs', () => {
    expect(orderArtistTracks(albums).map((track) => track.name)).toEqual([
      'Debut',
      'Opening',
      'Closing',
      'First Late',
      'Second Late',
      'Bonus',
    ]);
  });

  test('keeps the album each song first appeared on', () => {
    const [debut, opening] = orderArtistTracks(albums);
    expect(debut).toEqual({ id: 't-debut', name: 'Debut', album: 'Debut Single', releaseDate: '2018' });
    expect(opening.album).toBe('Middle Album');
  });
});

test.describe('music artist Source Position', () => {
  const tracks = orderArtistTracks(albums);

  test('starts at the first line of the first song', () => {
    expect(nextMusicPoint(tracks.length, null)).toEqual({ trackIndex: 0, line: 1 });
  });

  test('moves line by line through a song, then to the next song', () => {
    expect(MUSIC_LINES_PER_TRACK).toBe(3);
    expect(nextMusicPoint(tracks.length, { trackIndex: 0, line: 1 })).toEqual({ trackIndex: 0, line: 2 });
    expect(nextMusicPoint(tracks.length, { trackIndex: 0, line: 3 })).toEqual({ trackIndex: 1, line: 1 });
  });

  test('is exhausted after the last line of the last song', () => {
    expect(nextMusicPoint(tracks.length, { trackIndex: 5, line: 2 })).toEqual({ trackIndex: 5, line: 3 });
    expect(nextMusicPoint(tracks.length, { trackIndex: 5, line: 3 })).toBeNull();
    expect(nextMusicPoint(0, null)).toBeNull();
  });

  test('records the song and line with the next point to come', () => {
    expect(musicSourcePosition(tracks, { trackIndex: 0, line: 3 }, 2)).toEqual({
      step: 2,
      trackIndex: 0,
      track: 'Debut',
      album: 'Debut Single',
      line: 3,
      next: { track: 'Opening', line: 1 },
    });
    expect(musicSourcePosition(tracks, { trackIndex: 5, line: 3 }, 9).next).toBeNull();
  });
});

const songRequest: ThemeSensesRequest = {
  description: 'Spanish through the songs of Rosalía',
  name: 'Rosalía',
  sourceKind: 'music_artist',
  subtopic: 'Malamente',
  song: { artist: 'Rosalía', track: 'Malamente', album: 'El Mal Querer', line: 2 },
  learningLanguageTag: 'es',
  answerLanguageTag: 'en',
  minSenses: 3,
  maxSenses: 4,
  avoidExpressions: ['cuchillo'],
};

function songSense(expression: string, example: string): ThemeSenseCandidate {
  return { expression, translation: `${expression} meaning`, example, exampleTranslation: example };
}

test.describe('music artist generation', () => {
  test('resolves a request about an artist\'s songs to the music artist kind', async () => {
    const plan = validateThemePlan(await new DeterministicGenerationProvider().planTheme({ description: 'Spanish through the songs of Rosalía', learningLanguageTag: 'es', answerLanguageTag: 'en' }));
    expect(plan.sourceKind).toBe('music_artist');
    expect(plan.artistName).toBe('Rosalía');
  });

  test('keeps general topics as general topics', async () => {
    const plan = validateThemePlan(await new DeterministicGenerationProvider().planTheme({ description: 'travel around Spain', learningLanguageTag: 'es', answerLanguageTag: 'en' }));
    expect(plan.sourceKind).toBe('general_topic');
  });

  test('writes Examples that name the song', async () => {
    const senses = validateMusicSenses(await new DeterministicGenerationProvider().generateThemeSenses(songRequest), songRequest);
    expect(senses.length).toBeGreaterThanOrEqual(3);
    for (const candidate of senses) {
      expect(candidate.example).toContain('Malamente');
      expect(candidate.example).toContain(candidate.expression);
      expect(candidate.expression).not.toBe('cuchillo');
    }
  });

  test('drops Senses whose Example does not name the song, and avoided Expressions', () => {
    const senses = validateMusicSenses([
      songSense('noche', 'En «Malamente» la noche es larga.'),
      songSense('cuchillo', 'En malamente hay un cuchillo.'),
      songSense('luna', 'La luna brilla.'),
      songSense('calle', 'La calle de MALAMENTE.'),
      songSense('fuego', 'Malamente habla del fuego.'),
    ], songRequest);
    expect(senses.map((candidate) => candidate.expression)).toEqual(['noche', 'calle', 'fuego']);
  });

  test('rejects a song top-up left with too few Senses', () => {
    expect(() => validateMusicSenses([
      songSense('noche', 'En «Malamente» la noche es larga.'),
      songSense('luna', 'La luna brilla.'),
    ], songRequest)).toThrow(ThemeGenerationError);
  });
});
