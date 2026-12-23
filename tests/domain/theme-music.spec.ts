import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { DeterministicGenerationProvider, type ThemeSenseCandidate, type ThemeSensesRequest } from '../../apps/web/lib/dynamic-lessons/generation';
import { ThemeGenerationError, validateMusicSenses, validateThemePlan } from '../../apps/web/lib/themes/validation';
import { DeterministicMusicCatalog, kworbRanking, MUSIC_LINES_PER_TRACK, musicSourcePosition, nextMusicPoint, orderArtistTracks, type MusicAlbum } from '../../apps/web/lib/themes/music';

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

const kworbPage = readFileSync(join(__dirname, 'fixtures', 'kworb-artist-songs.html'), 'utf8');

function kworbFetch(response: () => Promise<Response>) {
  const requested: string[] = [];
  const fetchPage = async (input: string | URL | Request) => {
    requested.push(String(input));
    return await response();
  };
  return { fetchPage: fetchPage as typeof fetch, requested };
}

test.describe('music artist stream order', () => {
  test('reads the artist\'s songs from kworb most streamed first', async () => {
    const { fetchPage, requested } = kworbFetch(async () => new Response(kworbPage, { status: 200 }));
    expect(await kworbRanking('artist-1', fetchPage)).toEqual(['t-late-2', 't-feature', 't-debut-album', 't-late-bonus', 't-debut']);
    expect(requested).toEqual(['https://kworb.net/spotify/artist/artist-1_songs.html']);
  });

  test('takes ranked songs first, then the remaining songs in release order, each song once', async () => {
    const { fetchPage } = kworbFetch(async () => new Response(kworbPage, { status: 200 }));
    expect(orderArtistTracks(albums, await kworbRanking('artist-1', fetchPage)).map((track) => [track.name, track.album])).toEqual([
      ['Second Late', 'Late Album'],
      ['debut', 'Middle Album'],
      ['Bonus', 'Late Album'],
      ['Opening', 'Middle Album'],
      ['Closing', 'Middle Album'],
      ['First Late', 'Late Album'],
    ]);
  });

  test('falls back to release order when kworb has no page, fails or changes its layout', async () => {
    const failures = [
      async () => new Response('Not Found', { status: 404 }),
      async () => { throw new TypeError('fetch failed'); },
      async () => new Response('<html><body><table><tr><td>Streams</td></tr></table></body></html>', { status: 200 }),
    ];
    for (const failure of failures) {
      const ranking = await kworbRanking('artist-1', kworbFetch(failure).fetchPage);
      expect(ranking).toEqual([]);
      expect(orderArtistTracks(albums, ranking).map((track) => track.name)).toEqual(orderArtistTracks(albums).map((track) => track.name));
    }
  });

  test('ranks the deterministic catalog\'s most streamed song first', async () => {
    const catalog = new DeterministicMusicCatalog();
    const artist = await catalog.findArtist('Rosalía');
    expect((await catalog.artistTracks(artist!.id)).map((track) => track.name)).toEqual(['Marea', 'Ventana', 'Primera vez', 'Orilla', 'Camino de vuelta', 'Luz']);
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
