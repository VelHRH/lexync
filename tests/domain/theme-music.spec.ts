import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { DeterministicGenerationProvider } from '../../apps/web/lib/dynamic-lessons/generation';
import { validateThemePlan } from '../../apps/web/lib/themes/validation';
import { DeterministicMusicCatalog, kworbRanking, musicResumePoint, musicStartPosition, orderArtistTracks, type MusicAlbum } from '../../apps/web/lib/themes/music';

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
    expect(musicResumePoint(tracks, null)).toEqual({ trackIndex: 0, line: 1 });
    expect(musicResumePoint(tracks, musicStartPosition(tracks, 4))).toEqual({ trackIndex: 0, line: 1 });
    expect(musicResumePoint([], null)).toBeNull();
  });

  test('resumes at the recorded next song and line', () => {
    expect(musicResumePoint(tracks, { step: 2, trackIndex: 0, track: 'Debut', album: 'Debut Single', line: 7, next: { trackIndex: 0, track: 'Debut', line: 8 } })).toEqual({ trackIndex: 0, line: 8 });
    expect(musicResumePoint(tracks, { step: 3, trackIndex: 0, track: 'Debut', album: 'Debut Single', line: 9, next: { trackIndex: 1, track: 'Opening', line: 1 } })).toEqual({ trackIndex: 1, line: 1 });
  });

  test('is exhausted once nothing is left to resume', () => {
    expect(musicResumePoint(tracks, { step: 9, trackIndex: 5, track: 'Bonus', album: 'Late Album', line: 12, next: null })).toBeNull();
  });

  test('restarts a song from its first lyric line when the position predates lyric lines', () => {
    expect(musicResumePoint(tracks, { step: 2, trackIndex: 0, track: 'Debut', album: 'Debut Single', line: 2, next: { track: 'Debut', line: 3 } })).toEqual({ trackIndex: 0, line: 1 });
    expect(musicResumePoint(tracks, { step: 3, trackIndex: 0, track: 'Debut', album: 'Debut Single', line: 3, next: { track: 'Opening', line: 1 } })).toEqual({ trackIndex: 1, line: 1 });
  });
});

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
});
