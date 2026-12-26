import { createGenerationProvider, type GenerationProvider, type ThemeSenseCandidate, type ThemeSourceKind } from '../../../lib/dynamic-lessons/generation';
import { createEmbeddingProvider } from '../../../lib/learning-materials/embeddings';
import { authenticatedClient } from '../../../lib/learning-materials/server';
import { attachThemeAudioClips, attachThemeExampleAudioClips } from '../../../lib/themes/audio';
import {
  themeGenerationRefusal,
  FIRST_THEME_LESSON_MAX_SENSES,
  FIRST_THEME_LESSON_MIN_SENSES,
  logThemeFailure,
  MAX_THEME_DESCRIPTION_LENGTH,
  MAX_THEME_NAME_LENGTH,
  newThemeRefusal,
  readThemeRequest,
  safeThemeAuthError,
  themeDescriptionError,
  themeFirstLessonRetryError,
  themeGenerationFailed,
  themeLanguageContext,
  themeLessonInProgressError,
  themePlanFieldsError,
  themePlanRetryError,
  themeRequestError,
  type ThemeLanguageContext,
} from '../../../lib/themes/server';
import { themeDailyNewThemeError } from '../../../lib/themes/notice';
import { walkLyricLines } from '../../../lib/themes/lyrics';
import { advanceMaterialTheme, type GeneralTopicPosition, type MaterialSourcePosition } from '../../../lib/themes/material';
import { findCoveringMaterial, type CoveringMaterial } from '../../../lib/themes/material-coverage';
import { createMusicCatalog, type MusicArtist, type MusicSourcePosition, type MusicThemeSource, type MusicTrack } from '../../../lib/themes/music';
import { createSpeechProvider } from '../../../lib/themes/speech';
import { trimmedText, validateThemePlan, validateThemeSenses } from '../../../lib/themes/validation';

type Authenticated = NonNullable<Awaited<ReturnType<typeof authenticatedClient>>>;

type ResolvedTheme = { sourceKind: ThemeSourceKind; name: string; firstSubtopic: string; source: MusicThemeSource | null; material: CoveringMaterial | null };

type Resolution = { theme: ResolvedTheme } | { response: Response };

async function resolveDescription(client: Authenticated['client'], description: string, context: ThemeLanguageContext, learningLanguageId: string): Promise<Resolution> {
  const refused = await themeGenerationRefusal(client);
  if (refused) return { response: refused };
  let plan;
  let material: CoveringMaterial | null;
  let provider: GenerationProvider;
  try {
    provider = createGenerationProvider();
    plan = validateThemePlan(await provider.planTheme({ description, ...context }));
  } catch (error) {
    return { response: themeGenerationFailed('Theme plan', error, themePlanRetryError) };
  }
  try {
    material = await findCoveringMaterial({ client, provider, embeddings: createEmbeddingProvider, learningLanguageId, learningLanguageTag: context.learningLanguageTag, description });
  } catch (error) {
    return { response: themeGenerationFailed('Learning Material coverage', error, themePlanRetryError) };
  }
  if (material) return { theme: { sourceKind: 'learning_material', name: plan.name, firstSubtopic: plan.firstSubtopic, source: null, material } };
  const generalTopic = { theme: { sourceKind: 'general_topic' as const, name: plan.name, firstSubtopic: plan.firstSubtopic, source: null, material: null } };
  const catalog = plan.sourceKind === 'music_artist' ? createMusicCatalog() : null;
  if (!catalog || !plan.artistName) return generalTopic;
  try {
    const artists = await catalog.findArtists(plan.artistName);
    if (artists.length > 1) {
      return { response: Response.json({ plan: { sourceKind: 'music_artist', name: plan.name, summary: plan.summary, artists } }) };
    }
    const [artist] = artists;
    const tracks = artist ? await catalog.artistTracks(artist.id) : [];
    if (!artist || !tracks.length) return generalTopic;
    return { theme: { sourceKind: 'music_artist', name: plan.name, firstSubtopic: tracks[0].name, source: musicSource(artist, tracks), material: null } };
  } catch (error) {
    logThemeFailure('music catalog', error);
    return { response: Response.json({ error: themePlanRetryError, retryable: true }, { status: 502 }) };
  }
}

function musicSource(artist: MusicArtist, tracks: MusicTrack[]): MusicThemeSource {
  return { artist, tracks, previousArtists: [] };
}

async function resolvePlan(plan: Record<string, unknown>): Promise<Resolution> {
  const name = trimmedText(plan.name);
  const sourceKind: ThemeSourceKind | null = plan.sourceKind === 'music_artist' ? 'music_artist' : plan.sourceKind === 'general_topic' ? 'general_topic' : null;
  const artist = plan.artist && typeof plan.artist === 'object' ? plan.artist as Record<string, unknown> : {};
  const artistId = trimmedText(artist.id);
  const artistName = trimmedText(artist.name);
  const firstSubtopic = trimmedText(plan.firstSubtopic);
  if (!sourceKind) return { response: Response.json({ error: themeRequestError }, { status: 400 }) };
  if (sourceKind === 'music_artist' && (!artistId || !artistName)) return { response: Response.json({ error: themeRequestError }, { status: 400 }) };
  if (!name || name.length > MAX_THEME_NAME_LENGTH || (sourceKind === 'general_topic' && (!firstSubtopic || firstSubtopic.length > MAX_THEME_DESCRIPTION_LENGTH))) {
    return { response: Response.json({ error: themePlanFieldsError }, { status: 400 }) };
  }
  if (sourceKind === 'general_topic') return { theme: { sourceKind, name, firstSubtopic, source: null, material: null } };
  const catalog = createMusicCatalog();
  if (!catalog) {
    logThemeFailure('music catalog', 'the music catalog is not configured');
    return { response: Response.json({ error: themeFirstLessonRetryError, retryable: true }, { status: 502 }) };
  }
  try {
    const tracks = await catalog.artistTracks(artistId);
    if (!tracks.length) throw new Error('the artist has no songs');
    return { theme: { sourceKind, name, firstSubtopic: tracks[0].name, source: musicSource({ id: artistId, name: artistName }, tracks), material: null } };
  } catch (error) {
    logThemeFailure('music catalog', error);
    return { response: Response.json({ error: themeFirstLessonRetryError, retryable: true }, { status: 502 }) };
  }
}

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
  const plan = payload.plan && typeof payload.plan === 'object' ? payload.plan as Record<string, unknown> : null;
  const learningLanguageId = trimmedText(payload.learningLanguageId);
  const description = trimmedText(payload.description);
  if (!learningLanguageId) return Response.json({ error: themeRequestError }, { status: 400 });
  if (!description || description.length > MAX_THEME_DESCRIPTION_LENGTH) return Response.json({ error: themeDescriptionError }, { status: 400 });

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
  const limited = await newThemeRefusal(client);
  if (limited) return limited;

  const resolution = plan ? await resolvePlan(plan) : await resolveDescription(client, description, context, learningLanguageId);
  if ('response' in resolution) return resolution.response;
  const { sourceKind, name, firstSubtopic, source, material } = resolution.theme;
  const refused = await themeGenerationRefusal(client);
  if (refused) return refused;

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
  let sourcePosition: MusicSourcePosition | MaterialSourcePosition | GeneralTopicPosition | null = null;
  try {
    const provider = createGenerationProvider();
    if (material) {
      const advanced = await advanceMaterialTheme({
        provider,
        passages: material.passages,
        resume: { passageIndex: 0, sentence: 1 },
        need: { minSenses: FIRST_THEME_LESSON_MIN_SENSES, maxSenses: FIRST_THEME_LESSON_MAX_SENSES, avoidExpressions: [] },
        languages: context,
        step: 1,
        generalTopic: async (need) => ({
          subtopic: firstSubtopic,
          senses: validateThemeSenses(await provider.generateThemeSenses({ ...sensesRequest, sourceKind: 'general_topic', ...need }), need),
        }),
      });
      senses = advanced.senses;
      sourcePosition = advanced.sourcePosition;
    } else if (source) {
      const walk = await walkLyricLines({ provider, source, resume: { trackIndex: 0, line: 1 }, need: { minSenses: FIRST_THEME_LESSON_MIN_SENSES, maxSenses: FIRST_THEME_LESSON_MAX_SENSES, avoidExpressions: [] }, languages: context, step: 1 });
      senses = walk.senses;
      sourcePosition = walk.sourcePosition;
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
    p_source_position: sourcePosition ?? { subtopic: firstSubtopic, step: 1 },
    p_entries: senses,
    ...(source ? { p_source: source } : material ? { p_source: material.source } : {}),
  });
  if (error || !data) {
    if (error?.message === themeDailyNewThemeError) return (await newThemeRefusal(client)) ?? Response.json({ error: themeFirstLessonRetryError, retryable: true }, { status: 500 });
    if (error?.message === themeLessonInProgressError) return Response.json({ error: themeLessonInProgressError, lessonInProgress: true }, { status: 409 });
    logThemeFailure('create_theme', error ?? 'no Theme returned');
    return Response.json({ error: themeFirstLessonRetryError, retryable: true }, { status: 500 });
  }

  const created = data as { theme: { id: string; name: string; libraryId: string }; lesson: { id: string; source: string; status: string } };
  try {
    const provider = createSpeechProvider();
    await Promise.all([
      attachThemeAudioClips({
        client,
        learnerId: user.id,
        learningLanguageId,
        learningLanguageTag: context.learningLanguageTag,
        themeId: created.theme.id,
        libraryId: created.theme.libraryId,
        provider,
      }),
      attachThemeExampleAudioClips({ client, learnerId: user.id, learningLanguageTag: context.learningLanguageTag, themeId: created.theme.id, provider }),
    ]);
  } catch (error) {
    logThemeFailure('Audio Clips', error);
  }
  return Response.json({ theme: { id: created.theme.id, name: created.theme.name, libraryId: created.theme.libraryId }, lesson: created.lesson });
}
