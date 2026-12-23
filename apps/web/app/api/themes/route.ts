import { createGenerationProvider, type ThemeSenseCandidate, type ThemeSourceKind } from '../../../lib/dynamic-lessons/generation';
import { authenticatedClient } from '../../../lib/learning-materials/server';
import { attachThemeAudioClips } from '../../../lib/themes/audio';
import {
  themeGenerationRefusal,
  FIRST_THEME_LESSON_MAX_SENSES,
  FIRST_THEME_LESSON_MIN_SENSES,
  logThemeFailure,
  MAX_THEME_DESCRIPTION_LENGTH,
  MAX_THEME_NAME_LENGTH,
  readThemeRequest,
  safeThemeAuthError,
  themeAccessRequiredError,
  themeDescriptionError,
  themeFirstLessonRetryError,
  themeGenerationFailed,
  themeLanguageContext,
  themeLessonInProgressError,
  themePlanFieldsError,
  themeRequestError,
} from '../../../lib/themes/server';
import { walkLyricLines } from '../../../lib/themes/lyrics';
import { createMusicCatalog, type MusicSourcePosition, type MusicThemeSource } from '../../../lib/themes/music';
import { createSpeechProvider } from '../../../lib/themes/speech';
import { trimmedText, validateThemeSenses } from '../../../lib/themes/validation';

export async function POST(request: Request) {
  let authenticated: Awaited<ReturnType<typeof authenticatedClient>> = null;
  try {
    authenticated = await authenticatedClient(request);
  } catch (error) {
    logThemeFailure('authentication', error);
    return Response.json({ error: themeRequestError, retryable: true }, { status: 500 });
  }
  if (!authenticated) return Response.json({ error: safeThemeAuthError }, { status: 401 });

  const payload = await readThemeRequest(request);
  if (!payload) return Response.json({ error: themeRequestError }, { status: 400 });
  const plan = payload.plan && typeof payload.plan === 'object' ? payload.plan as Record<string, unknown> : {};
  const learningLanguageId = trimmedText(payload.learningLanguageId);
  const description = trimmedText(payload.description);
  const name = trimmedText(plan.name);
  const firstSubtopic = trimmedText(plan.firstSubtopic);
  const sourceKind: ThemeSourceKind | null = plan.sourceKind === 'music_artist' ? 'music_artist' : plan.sourceKind === 'general_topic' ? 'general_topic' : null;
  const artist = plan.artist && typeof plan.artist === 'object' ? plan.artist as Record<string, unknown> : {};
  const artistId = trimmedText(artist.id);
  const artistName = trimmedText(artist.name);
  if (!learningLanguageId || !sourceKind) return Response.json({ error: themeRequestError }, { status: 400 });
  if (sourceKind === 'music_artist' && (!artistId || !artistName)) return Response.json({ error: themeRequestError }, { status: 400 });
  if (!description || description.length > MAX_THEME_DESCRIPTION_LENGTH) return Response.json({ error: themeDescriptionError }, { status: 400 });
  if (!name || name.length > MAX_THEME_NAME_LENGTH || !firstSubtopic || firstSubtopic.length > MAX_THEME_DESCRIPTION_LENGTH) {
    return Response.json({ error: themePlanFieldsError }, { status: 400 });
  }

  const { client, user } = authenticated;
  const context = await themeLanguageContext(client, user.id, learningLanguageId);
  if (context instanceof Response) return context;

  const { count: activeLessonCount, error: activeLessonError } = await client
    .from('lessons')
    .select('id', { count: 'exact', head: true })
    .eq('learning_language_id', learningLanguageId)
    .eq('status', 'active');
  if (activeLessonError) {
    logThemeFailure('active Lesson lookup', activeLessonError);
    return Response.json({ error: themeRequestError, retryable: true }, { status: 500 });
  }
  if (activeLessonCount) return Response.json({ error: themeLessonInProgressError, lessonInProgress: true }, { status: 409 });
  const refused = await themeGenerationRefusal(client);
  if (refused) return refused;

  let source: MusicThemeSource | null = null;
  if (sourceKind === 'music_artist') {
    const catalog = createMusicCatalog();
    if (!catalog) {
      logThemeFailure('music catalog', 'the music catalog is not configured');
      return Response.json({ error: themeFirstLessonRetryError, retryable: true }, { status: 502 });
    }
    try {
      const tracks = await catalog.artistTracks(artistId);
      if (!tracks.length) throw new Error('the artist has no songs');
      source = { artist: { id: artistId, name: artistName }, tracks, previousArtists: [] };
    } catch (error) {
      logThemeFailure('music catalog', error);
      return Response.json({ error: themeFirstLessonRetryError, retryable: true }, { status: 502 });
    }
  }

  const sensesRequest = {
    description,
    name,
    sourceKind,
    subtopic: firstSubtopic,
    ...context,
    minSenses: FIRST_THEME_LESSON_MIN_SENSES,
    maxSenses: FIRST_THEME_LESSON_MAX_SENSES,
  };
  let senses: ThemeSenseCandidate[];
  let musicPosition: MusicSourcePosition | null = null;
  try {
    const provider = createGenerationProvider();
    if (source) {
      const walk = await walkLyricLines({ provider, source, resume: { trackIndex: 0, line: 1 }, need: { minSenses: FIRST_THEME_LESSON_MIN_SENSES, maxSenses: FIRST_THEME_LESSON_MAX_SENSES, avoidExpressions: [] }, languages: context, step: 1 });
      senses = walk.senses;
      musicPosition = walk.sourcePosition;
    } else {
      senses = validateThemeSenses(await provider.generateThemeSenses(sensesRequest), sensesRequest);
    }
  } catch (error) {
    return themeGenerationFailed('Theme Sense generation', error, themeFirstLessonRetryError);
  }

  const { data, error } = await client.rpc('create_theme', {
    p_learning_language_id: learningLanguageId,
    p_description: description,
    p_name: name,
    p_source_kind: sourceKind,
    p_source_position: musicPosition ?? { subtopic: firstSubtopic, step: 1 },
    p_entries: senses,
    ...(source ? { p_source: source } : {}),
  });
  if (error || !data) {
    if (error?.message === themeAccessRequiredError) return Response.json({ error: themeAccessRequiredError, themeAccessRequired: true }, { status: 403 });
    if (error?.message === themeLessonInProgressError) return Response.json({ error: themeLessonInProgressError, lessonInProgress: true }, { status: 409 });
    logThemeFailure('create_theme', error ?? 'no Theme returned');
    return Response.json({ error: themeFirstLessonRetryError, retryable: true }, { status: 500 });
  }

  const created = data as { theme: { id: string; name: string; libraryId: string }; lesson: { id: string; source: string; status: string } };
  try {
    await attachThemeAudioClips({
      client,
      learnerId: user.id,
      learningLanguageId,
      learningLanguageTag: context.learningLanguageTag,
      themeId: created.theme.id,
      libraryId: created.theme.libraryId,
      provider: createSpeechProvider(),
    });
  } catch (error) {
    logThemeFailure('Audio Clips', error);
  }
  return Response.json({ theme: { id: created.theme.id, name: created.theme.name, libraryId: created.theme.libraryId }, lesson: created.lesson });
}
