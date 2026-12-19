import type { SupabaseClient } from '@supabase/supabase-js';
import { createGenerationProvider, type ThemeSenseCandidate, type ThemeSensesRequest, type ThemeTopUpRequest } from '../../../../../lib/dynamic-lessons/generation';
import { authenticatedClient } from '../../../../../lib/learning-materials/server';
import { attachThemeAudioClips } from '../../../../../lib/themes/audio';
import {
  logThemeFailure,
  themeAccessRequiredError,
  themeContinueAuthError,
  themeContinueRequestError,
  themeLanguageContext,
  themeLessonInProgressError,
  themeNextLessonRetryError,
  themeUnavailableError,
} from '../../../../../lib/themes/server';
import {
  createMusicCatalog,
  musicPointFrom,
  musicSourcePosition,
  nextMusicPoint,
  parseMusicThemeSource,
  type MusicArtist,
  type MusicThemeSource,
} from '../../../../../lib/themes/music';
import { createSpeechProvider } from '../../../../../lib/themes/speech';
import { validateMusicSenses, validateThemeTopUp } from '../../../../../lib/themes/validation';

type RouteContext = { params: Promise<{ themeId: string }> };

type TopUpPlan = {
  id: string;
  name: string;
  description: string;
  learningLanguageId: string;
  libraryId: string;
  sourceKind: 'general_topic' | 'music_artist';
  source: unknown;
  sourcePosition: { subtopic?: unknown; step?: unknown };
  activeLessonId: string | null;
  activeLessonInTheme: boolean;
  newSenseMinimum: number;
  newSenseMaximum: number;
  avoidExpressions: string[];
};

type ContinuedTheme = { lesson: { id: string; source: string; status: string }; reviewOnly: boolean };

function continuationFailure(error: { message?: string } | null) {
  if (error?.message === themeAccessRequiredError) return Response.json({ error: themeAccessRequiredError, themeAccessRequired: true }, { status: 403 });
  if (error?.message === themeLessonInProgressError) return Response.json({ error: themeLessonInProgressError, lessonInProgress: true }, { status: 409 });
  if (error?.message === themeUnavailableError) return Response.json({ error: themeUnavailableError }, { status: 404 });
  return null;
}

type PreparedTopUp = { sourcePosition: Record<string, unknown>; senses: ThemeSenseCandidate[] };

async function continueTheme(client: SupabaseClient, themeId: string, topUp: PreparedTopUp | null) {
  return client.rpc('continue_theme', {
    p_theme_id: themeId,
    p_source_position: topUp ? topUp.sourcePosition : null,
    p_entries: topUp ? topUp.senses : null,
  });
}

async function proposeSimilarArtist(client: SupabaseClient, themeId: string, source: MusicThemeSource, learningLanguageTag: string): Promise<MusicArtist | null> {
  if (source.proposal) return source.proposal;
  const catalog = createMusicCatalog();
  if (!catalog) return null;
  try {
    const candidate = await createGenerationProvider().proposeSimilarArtist({ artistName: source.artist.name, excludeArtists: source.previousArtists, learningLanguageTag });
    const artist = await catalog.findArtist(typeof candidate?.artistName === 'string' ? candidate.artistName : '');
    const explored = new Set([source.artist.name, ...source.previousArtists].map((name) => name.toLocaleLowerCase()));
    if (!artist || artist.id === source.artist.id || explored.has(artist.name.toLocaleLowerCase())) return null;
    const { error } = await client.rpc('update_theme_source', { p_theme_id: themeId, p_source: { ...source, proposal: artist }, p_source_position: null });
    if (error) throw error;
    return artist;
  } catch (error) {
    logThemeFailure('similar artist proposal', error);
    return null;
  }
}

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
  const { client, user } = authenticated;

  const { data: planData, error: planError } = await client.rpc('theme_top_up_plan', { p_theme_id: themeId });
  if (planError || !planData) {
    const failure = continuationFailure(planError);
    if (failure) return failure;
    logThemeFailure('Theme top-up plan', planError ?? 'no plan returned');
    return Response.json({ error: themeContinueRequestError, retryable: true }, { status: 500 });
  }
  const plan = planData as TopUpPlan;

  const languageContext = await themeLanguageContext(client, user.id, plan.learningLanguageId);
  if (languageContext instanceof Response) return languageContext;

  if (plan.activeLessonId) {
    if (!plan.activeLessonInTheme) return Response.json({ error: themeLessonInProgressError, lessonInProgress: true }, { status: 409 });
    return Response.json({ lesson: { id: plan.activeLessonId }, reviewOnly: false });
  }

  const previousStep = typeof plan.sourcePosition.step === 'number' ? plan.sourcePosition.step : 1;
  const step = previousStep + 1;
  const music = plan.sourceKind === 'music_artist' ? parseMusicThemeSource(plan.source) : null;
  const musicPoint = music && !music.declined ? nextMusicPoint(music.tracks.length, musicPointFrom(plan.sourcePosition)) : null;
  if (music && !music.declined && !musicPoint) {
    const proposal = await proposeSimilarArtist(client, themeId, music, languageContext.learningLanguageTag);
    if (proposal) return Response.json({ proposal: { artistName: proposal.name, previousArtistName: music.artist.name } });
  }

  let continued: ContinuedTheme | null = null;
  if (!music?.declined) try {
    let topUp: PreparedTopUp;
    if (plan.sourceKind === 'music_artist') {
      if (!music || !musicPoint) throw new Error('the Theme Source has no next song');
      const track = music.tracks[musicPoint.trackIndex];
      const sensesRequest: ThemeSensesRequest = {
        description: plan.description,
        name: plan.name,
        sourceKind: plan.sourceKind,
        subtopic: track.name,
        song: { artist: music.artist.name, track: track.name, album: track.album, line: musicPoint.line },
        ...languageContext,
        minSenses: plan.newSenseMinimum,
        maxSenses: plan.newSenseMaximum,
        avoidExpressions: plan.avoidExpressions,
      };
      const senses = validateMusicSenses(await createGenerationProvider().generateThemeSenses(sensesRequest), sensesRequest);
      topUp = { sourcePosition: musicSourcePosition(music.tracks, musicPoint, step), senses };
    } else {
      const topUpRequest: ThemeTopUpRequest = {
        description: plan.description,
        name: plan.name,
        sourceKind: plan.sourceKind,
        previousSubtopic: typeof plan.sourcePosition.subtopic === 'string' ? plan.sourcePosition.subtopic : '',
        step,
        ...languageContext,
        minSenses: plan.newSenseMinimum,
        maxSenses: plan.newSenseMaximum,
        avoidExpressions: plan.avoidExpressions,
      };
      const candidate = validateThemeTopUp(await createGenerationProvider().generateThemeTopUp(topUpRequest), topUpRequest);
      topUp = { sourcePosition: { subtopic: candidate.subtopic, step }, senses: candidate.senses };
    }
    const { data, error } = await continueTheme(client, themeId, topUp);
    if (error || !data) {
      const failure = continuationFailure(error);
      if (failure) return failure;
      throw error ?? new Error('no Lesson returned');
    }
    continued = data as ContinuedTheme;
  } catch (error) {
    logThemeFailure('Theme top-up', error);
  }

  if (!continued) {
    const { data, error } = await continueTheme(client, themeId, null);
    if (error || !data) {
      const failure = continuationFailure(error);
      if (failure) return failure;
      logThemeFailure('review-only Premium Lesson', error ?? 'no Lesson returned');
      return Response.json({ error: themeNextLessonRetryError, retryable: true }, { status: 502 });
    }
    return Response.json({ lesson: (data as ContinuedTheme).lesson, reviewOnly: true, sourceFinished: music?.declined === true });
  }

  try {
    await attachThemeAudioClips({
      client,
      learnerId: user.id,
      learningLanguageId: plan.learningLanguageId,
      learningLanguageTag: languageContext.learningLanguageTag,
      themeId,
      libraryId: plan.libraryId,
      provider: createSpeechProvider(),
    });
  } catch (error) {
    logThemeFailure('Audio Clips', error);
  }
  return Response.json({ lesson: continued.lesson, reviewOnly: false });
}
