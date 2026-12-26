import type { SupabaseClient } from '@supabase/supabase-js';
import { createGenerationProvider, type ThemeTopUpRequest } from '../../../../../lib/dynamic-lessons/generation';
import { authenticatedClient } from '../../../../../lib/learning-materials/server';
import { attachThemeAudioClips, attachThemeExampleAudioClips } from '../../../../../lib/themes/audio';
import {
  claimThemeGeneration,
  logThemeFailure,
  themeAccessRequiredError,
  themeContinueAuthError,
  themeContinueRequestError,
  themeLanguageContext,
  themeLessonInProgressError,
  themeNextLessonRetryError,
  themeUnavailableError,
  type ThemeGenerationClaim,
} from '../../../../../lib/themes/server';
import {
  createMusicCatalog,
  musicResumePoint,
  parseMusicThemeSource,
  type MusicArtist,
  type MusicThemeSource,
} from '../../../../../lib/themes/music';
import { walkLyricLines } from '../../../../../lib/themes/lyrics';
import { advanceMaterialTheme, materialResumePoint, parseMaterialThemeSource, type MaterialPassage } from '../../../../../lib/themes/material';
import { createSpeechProvider } from '../../../../../lib/themes/speech';
import { prepareThemeTopUp, type PreparedThemeTopUp, type ThemeAdvance, type ThemeAdvanceNeed, type ThemeTopUpPlan } from '../../../../../lib/themes/top-up';
import { validateThemeTopUp } from '../../../../../lib/themes/validation';

type RouteContext = { params: Promise<{ themeId: string }> };

type TopUpPlan = ThemeTopUpPlan & {
  id: string;
  learningLanguageId: string;
  libraryId: string;
  source: unknown;
  activeLessonId: string | null;
  activeLessonInTheme: boolean;
};

type ContinuedTheme = { lesson: { id: string; source: string; status: string }; reviewOnly: boolean };

function continuationFailure(error: { message?: string } | null) {
  if (error?.message === themeAccessRequiredError) return Response.json({ error: themeAccessRequiredError, themeAccessRequired: true }, { status: 403 });
  if (error?.message === themeLessonInProgressError) return Response.json({ error: themeLessonInProgressError, lessonInProgress: true }, { status: 409 });
  if (error?.message === themeUnavailableError) return Response.json({ error: themeUnavailableError }, { status: 404 });
  return null;
}

async function continueTheme(client: SupabaseClient, themeId: string, topUp: PreparedThemeTopUp | null) {
  return client.rpc('continue_theme', {
    p_theme_id: themeId,
    p_source_position: topUp ? topUp.sourcePosition : null,
    p_entries: topUp ? topUp.senses : null,
    p_examples: topUp ? topUp.examples : null,
  });
}

async function reviewOnlyLesson(client: SupabaseClient, themeId: string, notice: { sourceFinished?: boolean; themeAccessRequired?: boolean; newWordsReturnAt?: string }) {
  const { data, error } = await continueTheme(client, themeId, null);
  if (error || !data) {
    const failure = continuationFailure(error);
    if (failure) return failure;
    logThemeFailure('review-only Theme Lesson', error ?? 'no Lesson returned');
    return Response.json({ error: themeNextLessonRetryError, retryable: true }, { status: 502 });
  }
  return Response.json({ lesson: (data as ContinuedTheme).lesson, reviewOnly: true, ...notice });
}

async function themePassages(client: SupabaseClient, themeId: string): Promise<MaterialPassage[]> {
  const { data, error } = await client.rpc('learning_material_theme_passages', { p_theme_id: themeId });
  if (error) throw error;
  return Array.isArray(data) ? (data as MaterialPassage[]) : [];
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

  if (plan.activeLessonId) {
    if (!plan.activeLessonInTheme) return Response.json({ error: themeLessonInProgressError, lessonInProgress: true }, { status: 409 });
    return Response.json({ lesson: { id: plan.activeLessonId }, reviewOnly: false });
  }

  const { data: access, error: accessError } = await client.rpc('has_theme_access');
  if (accessError) {
    logThemeFailure('Theme Access lookup', accessError);
    return Response.json({ error: themeContinueRequestError, retryable: true }, { status: 500 });
  }
  if (access !== true) return reviewOnlyLesson(client, themeId, { themeAccessRequired: true });

  const languageContext = await themeLanguageContext(client, user.id, plan.learningLanguageId);
  if (languageContext instanceof Response) return languageContext;

  const previousStep = typeof plan.sourcePosition.step === 'number' ? plan.sourcePosition.step : 1;
  const step = previousStep + 1;
  const music = plan.sourceKind === 'music_artist' ? parseMusicThemeSource(plan.source) : null;
  const musicResume = music && !music.declined ? musicResumePoint(music.tracks, plan.sourcePosition) : null;
  const material = plan.sourceKind === 'learning_material' ? parseMaterialThemeSource(plan.source) : null;
  const materialResume = material ? materialResumePoint(material.passages, plan.sourcePosition) : null;
  if (music && !music.declined && !musicResume) {
    const proposal = await proposeSimilarArtist(client, themeId, music, languageContext.learningLanguageTag);
    if (proposal) return Response.json({ proposal: { artistName: proposal.name, previousArtistName: music.artist.name } });
  }

  let claim: ThemeGenerationClaim | null = null;
  if (!music?.declined) try {
    claim = await claimThemeGeneration(client);
  } catch (error) {
    logThemeFailure('Theme generation claim', error);
  }

  let continued: ContinuedTheme | null = null;
  if (claim?.claimed) try {
    const provider = createGenerationProvider();
    const generalTopUp = async (need: ThemeAdvanceNeed) => {
      const topUpRequest: ThemeTopUpRequest = {
        description: plan.description,
        name: plan.name,
        sourceKind: plan.sourceKind === 'learning_material' ? 'general_topic' : plan.sourceKind,
        previousSubtopic: typeof plan.sourcePosition.subtopic === 'string' ? plan.sourcePosition.subtopic : plan.name,
        step,
        ...languageContext,
        ...need,
      };
      return validateThemeTopUp(await provider.generateThemeTopUp(topUpRequest), topUpRequest);
    };
    const advance: ThemeAdvance = async (need) => {
      if (plan.sourceKind === 'music_artist') {
        if (!music || !musicResume) throw new Error('the Theme Source has no next song');
        return walkLyricLines({ provider, source: music, resume: musicResume, need: { ...need, minSenses: 1 }, languages: languageContext, step });
      }
      if (plan.sourceKind === 'learning_material') {
        const passages = materialResume ? await themePassages(client, themeId) : [];
        return advanceMaterialTheme({ provider, passages, resume: materialResume, need, languages: languageContext, step, generalTopic: generalTopUp });
      }
      const candidate = await generalTopUp(need);
      return { sourcePosition: { subtopic: candidate.subtopic, step }, senses: candidate.senses };
    };
    const topUpPlan = music || materialResume ? { ...plan, shownExamples: [] } : plan;
    const topUp = await prepareThemeTopUp({ provider, plan: topUpPlan, languages: languageContext, advance });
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
    return reviewOnlyLesson(client, themeId, {
      sourceFinished: music?.declined === true,
      ...(claim && !claim.claimed ? { newWordsReturnAt: claim.newWordsReturnAt } : {}),
    });
  }

  try {
    const provider = createSpeechProvider();
    await Promise.all([
      attachThemeAudioClips({
        client,
        learnerId: user.id,
        learningLanguageId: plan.learningLanguageId,
        learningLanguageTag: languageContext.learningLanguageTag,
        themeId,
        libraryId: plan.libraryId,
        provider,
      }),
      attachThemeExampleAudioClips({ client, learnerId: user.id, learningLanguageTag: languageContext.learningLanguageTag, themeId, provider }),
    ]);
  } catch (error) {
    logThemeFailure('Audio Clips', error);
  }
  return Response.json({ lesson: continued.lesson, reviewOnly: false });
}
