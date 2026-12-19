import { authenticatedClient } from '../../../../../lib/learning-materials/server';
import { createMusicCatalog, musicStartPosition, parseMusicThemeSource } from '../../../../../lib/themes/music';
import {
  logThemeFailure,
  readThemeRequest,
  themeAccessRequiredError,
  themeContinueAuthError,
  themeContinueRequestError,
  themeUnavailableError,
} from '../../../../../lib/themes/server';

type RouteContext = { params: Promise<{ themeId: string }> };

type ThemeRow = { source_kind: string; source: unknown; source_position: { step?: unknown } | null };

export async function POST(request: Request, context: RouteContext) {
  const { themeId } = await context.params;
  let authenticated: Awaited<ReturnType<typeof authenticatedClient>> = null;
  try {
    authenticated = await authenticatedClient(request);
  } catch (error) {
    logThemeFailure('authentication', error);
    return Response.json({ error: themeContinueRequestError, retryable: true }, { status: 500 });
  }
  if (!authenticated) return Response.json({ error: themeContinueAuthError }, { status: 401 });
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(themeId)) return Response.json({ error: themeUnavailableError }, { status: 404 });
  const payload = await readThemeRequest(request);
  if (!payload || typeof payload.accept !== 'boolean') return Response.json({ error: themeContinueRequestError }, { status: 400 });
  const { client } = authenticated;

  const { data: theme, error: themeError } = await client.from('themes').select('source_kind,source,source_position').eq('id', themeId).maybeSingle();
  if (themeError) {
    logThemeFailure('Theme lookup', themeError);
    return Response.json({ error: themeContinueRequestError, retryable: true }, { status: 500 });
  }
  const row = theme as ThemeRow | null;
  const source = row?.source_kind === 'music_artist' ? parseMusicThemeSource(row.source) : null;
  if (!row || !source) return Response.json({ error: themeUnavailableError }, { status: 404 });
  if (!source.proposal) return Response.json({ error: themeContinueRequestError }, { status: 409 });

  let update: { p_source: Record<string, unknown>; p_source_position: Record<string, unknown> | null };
  if (payload.accept) {
    const catalog = createMusicCatalog();
    try {
      if (!catalog) throw new Error('the music catalog is not configured');
      const tracks = await catalog.artistTracks(source.proposal.id);
      if (!tracks.length) throw new Error('the similar artist has no songs');
      const step = typeof row.source_position?.step === 'number' ? row.source_position.step : 1;
      update = {
        p_source: { artist: source.proposal, tracks, previousArtists: [...source.previousArtists, source.artist.name] },
        p_source_position: musicStartPosition(tracks, step),
      };
    } catch (error) {
      logThemeFailure('music catalog', error);
      return Response.json({ error: themeContinueRequestError, retryable: true }, { status: 502 });
    }
  } else {
    update = { p_source: { artist: source.artist, tracks: source.tracks, previousArtists: source.previousArtists, declined: true }, p_source_position: null };
  }

  const { error } = await client.rpc('update_theme_source', { p_theme_id: themeId, ...update });
  if (error) {
    if (error.message === themeAccessRequiredError) return Response.json({ error: themeAccessRequiredError, themeAccessRequired: true }, { status: 403 });
    if (error.message === themeUnavailableError) return Response.json({ error: themeUnavailableError }, { status: 404 });
    logThemeFailure('Theme Source update', error);
    return Response.json({ error: themeContinueRequestError, retryable: true }, { status: 500 });
  }
  return Response.json({ accepted: payload.accept });
}
