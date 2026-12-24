export type MusicAlbumTrack = { id: string; name: string; discNumber: number; trackNumber: number };

export type MusicAlbum = { id: string; name: string; releaseDate: string; tracks: MusicAlbumTrack[] };

export type MusicTrack = { id: string; name: string; album: string; releaseDate: string };

function songKey(name: string) {
  return name.normalize('NFC').toLocaleLowerCase().replace(/\s+/g, ' ').trim();
}

export function orderArtistTracks(albums: readonly MusicAlbum[], ranking: readonly string[] = []): MusicTrack[] {
  const seen = new Set<string>();
  const ordered: MusicTrack[] = [];
  const byRelease = [...albums].sort((left, right) => left.releaseDate.localeCompare(right.releaseDate) || left.id.localeCompare(right.id));
  const releaseTracks = byRelease.flatMap((album) => [...album.tracks]
    .sort((left, right) => left.discNumber - right.discNumber || left.trackNumber - right.trackNumber)
    .map((track) => ({ id: track.id, name: track.name, album: album.name, releaseDate: album.releaseDate })));
  const byId = new Map(releaseTracks.map((track) => [track.id, track]));
  const ranked = ranking.flatMap((id) => byId.get(id) ?? []);
  for (const track of [...ranked, ...releaseTracks]) {
    const key = songKey(track.name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    ordered.push(track);
  }
  return ordered;
}

const KWORB_TRACK = /<tr><td class="text"><div>(?:\* )?<a href="https:\/\/open\.spotify\.com\/track\/([^"/?#]+)"/g;

export async function kworbRanking(spotifyArtistId: string, fetchPage: typeof fetch = fetch): Promise<string[]> {
  try {
    const response = await fetchPage(`https://kworb.net/spotify/artist/${encodeURIComponent(spotifyArtistId)}_songs.html`, { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) return [];
    const html = await response.text();
    const table = html.indexOf('Song Title');
    if (table < 0) return [];
    return [...html.slice(table).matchAll(KWORB_TRACK)].map((match) => match[1]);
  } catch {
    return [];
  }
}

export type MusicResume = { trackIndex: number; line: number };

export type MusicSourcePosition = MusicResume & { step: number; track: string; album: string; next: (MusicResume & { track: string }) | null };

export type MusicArtist = { id: string; name: string };

export type MusicCatalog = {
  findArtist(name: string): Promise<MusicArtist | null>;
  findArtists(name: string): Promise<MusicArtist[]>;
  artistTracks(artistId: string): Promise<MusicTrack[]>;
};

export const MAX_THEME_TRACKS = 200;

const DETERMINISTIC_RANKING = ['Marea', 'Ventana'];

const DETERMINISTIC_NAMESAKES: Record<string, string[]> = { nirvana: ['Nirvana', 'Nirvana (UK)'] };

function artistKey(name: string) {
  return name.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase().replace(/\s+/g, ' ').trim();
}

const DETERMINISTIC_ALBUMS = [
  { name: 'Ciudad', releaseDate: '2022-05-20', songs: ['Ventana', 'Camino de vuelta', 'Luz'] },
  { name: 'Primera', releaseDate: '2017-02-03', songs: ['Primera vez'] },
  { name: 'Mar', releaseDate: '2019-10', songs: ['Orilla', 'Primera vez', 'Marea'] },
];

export class DeterministicMusicCatalog implements MusicCatalog {
  async findArtist(name: string): Promise<MusicArtist | null> {
    return (await this.findArtists(name))[0] ?? null;
  }

  async findArtists(name: string): Promise<MusicArtist[]> {
    const clean = name.trim().replace(/\s+/g, ' ');
    if (!clean) return [];
    return (DETERMINISTIC_NAMESAKES[artistKey(clean)] ?? [clean]).map((artist) => ({ id: `deterministic-${encodeURIComponent(artist.toLocaleLowerCase())}`, name: artist }));
  }

  async artistTracks(artistId: string): Promise<MusicTrack[]> {
    const albums = DETERMINISTIC_ALBUMS.map((album, albumIndex) => ({
      id: `${artistId}-album-${albumIndex}`,
      name: album.name,
      releaseDate: album.releaseDate,
      tracks: album.songs.map((song, songIndex) => ({ id: `${artistId}-album-${albumIndex}-track-${songIndex}`, name: song, discNumber: 1, trackNumber: songIndex + 1 })),
    }));
    const tracks = albums.flatMap((album) => album.tracks);
    return orderArtistTracks(albums, DETERMINISTIC_RANKING.flatMap((song) => tracks.find((track) => track.name === song)?.id ?? []));
  }
}

const SPOTIFY_API = 'https://api.spotify.com/v1';
const SPOTIFY_ALBUM_PAGE = 10;
const SPOTIFY_MAX_ALBUMS = 40;
const SPOTIFY_TRACK_PAGE = 50;
const SPOTIFY_CONCURRENCY = 5;

type SpotifyPage<T> = { items?: T[]; next?: string | null };
type SpotifyAlbum = { id: string; name: string; release_date: string };
type SpotifyTrack = { id: string; name: string; disc_number: number; track_number: number };

export class SpotifyMusicCatalog implements MusicCatalog {
  private readonly clientId: string;
  private readonly clientSecret: string;
  private readonly market: string;
  private token: { value: string; expiresAt: number } | null = null;

  constructor(clientId: string, clientSecret: string, market: string) {
    this.clientId = clientId;
    this.clientSecret = clientSecret;
    this.market = market;
  }

  async findArtist(name: string): Promise<MusicArtist | null> {
    return (await this.findArtists(name))[0] ?? null;
  }

  async findArtists(name: string): Promise<MusicArtist[]> {
    const clean = name.trim();
    if (!clean) return [];
    const params = new URLSearchParams({ q: clean, type: 'artist', market: this.market, limit: '5' });
    const body = await this.get<{ artists?: SpotifyPage<{ id: string; name: string }> }>(`${SPOTIFY_API}/search?${params}`);
    const artists = (body.artists?.items ?? []).map((item) => ({ id: item.id, name: item.name }));
    const wanted = artistKey(clean);
    const namesakes = artists.filter((artist) => artistKey(artist.name) === wanted);
    return namesakes.length ? namesakes : artists;
  }

  async artistTracks(artistId: string): Promise<MusicTrack[]> {
    const pendingRanking = kworbRanking(artistId);
    const albums = await this.pages<SpotifyAlbum>(`${SPOTIFY_API}/artists/${encodeURIComponent(artistId)}/albums?${new URLSearchParams({ include_groups: 'album,single', market: this.market, limit: String(SPOTIFY_ALBUM_PAGE) })}`, SPOTIFY_MAX_ALBUMS);
    const ranking = await pendingRanking;
    const ordered = albums.slice(0, SPOTIFY_MAX_ALBUMS).sort((left, right) => left.release_date.localeCompare(right.release_date) || left.id.localeCompare(right.id));
    const withTracks: MusicAlbum[] = [];
    for (let start = 0; start < ordered.length; start += SPOTIFY_CONCURRENCY) {
      withTracks.push(...await Promise.all(ordered.slice(start, start + SPOTIFY_CONCURRENCY).map(async (album) => ({
        id: album.id,
        name: album.name,
        releaseDate: album.release_date,
        tracks: (await this.pages<SpotifyTrack>(`${SPOTIFY_API}/albums/${encodeURIComponent(album.id)}/tracks?${new URLSearchParams({ market: this.market, limit: String(SPOTIFY_TRACK_PAGE) })}`)).map((track) => ({ id: track.id, name: track.name, discNumber: track.disc_number, trackNumber: track.track_number })),
      }))));
      if (!ranking.length && orderArtistTracks(withTracks).length >= MAX_THEME_TRACKS) break;
    }
    return orderArtistTracks(withTracks, ranking).slice(0, MAX_THEME_TRACKS);
  }

  private async pages<T>(url: string, limit = Infinity): Promise<T[]> {
    const items: T[] = [];
    let next: string | null = url;
    while (next && items.length < limit) {
      const page: SpotifyPage<T> = await this.get<SpotifyPage<T>>(next);
      items.push(...(page.items ?? []));
      next = page.next ?? null;
    }
    return items;
  }

  private async get<T>(url: string): Promise<T> {
    const response = await fetch(url, { headers: { Authorization: `Bearer ${await this.accessToken()}` }, signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new Error(`The music catalog answered ${response.status}.`);
    return await response.json() as T;
  }

  private async accessToken(): Promise<string> {
    if (this.token && this.token.expiresAt > Date.now()) return this.token.value;
    const response = await fetch('https://accounts.spotify.com/api/token', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${this.clientId}:${this.clientSecret}`).toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ grant_type: 'client_credentials' }),
      signal: AbortSignal.timeout(10_000),
    });
    const body = await response.json() as { access_token?: string; expires_in?: number; error?: string };
    if (!response.ok || !body.access_token) throw new Error(`The music catalog refused a token: ${body.error ?? response.status}.`);
    this.token = { value: body.access_token, expiresAt: Date.now() + Math.max(0, (body.expires_in ?? 3600) - 60) * 1000 };
    return this.token.value;
  }
}

export function createMusicCatalog(): MusicCatalog | null {
  const provider = process.env.LEXYNC_GENERATION_PROVIDER;
  if (provider === 'deterministic') return new DeterministicMusicCatalog();
  const clientId = process.env.SPOTIFY_CLIENT_ID;
  const clientSecret = process.env.SPOTIFY_CLIENT_SECRET;
  if (provider !== 'gemini' || !clientId || !clientSecret) return null;
  return new SpotifyMusicCatalog(clientId, clientSecret, process.env.SPOTIFY_MARKET || 'US');
}

export type MusicThemeSource = {
  artist: MusicArtist;
  tracks: MusicTrack[];
  previousArtists: string[];
  proposal?: MusicArtist;
  declined?: boolean;
};

function isArtist(value: unknown): value is MusicArtist {
  return Boolean(value) && typeof (value as MusicArtist).id === 'string' && typeof (value as MusicArtist).name === 'string';
}

export function parseMusicThemeSource(value: unknown): MusicThemeSource | null {
  if (!value || typeof value !== 'object') return null;
  const source = value as Record<string, unknown>;
  if (!isArtist(source.artist) || !Array.isArray(source.tracks)) return null;
  const tracks = source.tracks.filter((track): track is MusicTrack => Boolean(track) && typeof track.name === 'string' && typeof track.album === 'string');
  if (!tracks.length) return null;
  return {
    artist: source.artist,
    tracks,
    previousArtists: Array.isArray(source.previousArtists) ? source.previousArtists.filter((name): name is string => typeof name === 'string') : [],
    ...(isArtist(source.proposal) ? { proposal: source.proposal } : {}),
    ...(source.declined === true ? { declined: true } : {}),
  };
}

export function musicResumePoint(tracks: readonly MusicTrack[], position: unknown): MusicResume | null {
  if (!tracks.length) return null;
  if (!position || typeof position !== 'object') return { trackIndex: 0, line: 1 };
  const { trackIndex, next } = position as Record<string, unknown>;
  if (typeof trackIndex !== 'number' || trackIndex < 0) return { trackIndex: 0, line: 1 };
  if (!next || typeof next !== 'object') return null;
  const point = next as Record<string, unknown>;
  if (typeof point.trackIndex === 'number' && typeof point.line === 'number') {
    return point.trackIndex >= 0 && point.trackIndex < tracks.length && point.line >= 1 ? { trackIndex: point.trackIndex, line: point.line } : null;
  }
  const legacy = tracks.findIndex((track, index) => index >= trackIndex && track.name === point.track);
  return legacy >= 0 ? { trackIndex: legacy, line: 1 } : null;
}

export function musicStartPosition(tracks: readonly MusicTrack[], step: number) {
  return { step, trackIndex: -1, track: '', album: '', line: 0, next: tracks.length ? { trackIndex: 0, track: tracks[0].name, line: 1 } : null };
}
