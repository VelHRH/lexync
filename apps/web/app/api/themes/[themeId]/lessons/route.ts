import { setTimeout as delay } from 'node:timers/promises';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createGenerationProvider } from '../../../../../lib/dynamic-lessons/generation';
import { authenticatedClient } from '../../../../../lib/learning-materials/server';
import { followThemeLessonWithAudioClips } from '../../../../../lib/themes/lesson-audio';
import { generateLessonTopUp, generateShortfall, themeLessonLanguages, type PreparedTopUpPlan, type ThemeLessonPlan } from '../../../../../lib/themes/lesson-top-up';
import { createMusicCatalog, musicResumePoint, parseMusicThemeSource, type MusicArtist, type MusicThemeSource } from '../../../../../lib/themes/music';
import { prepareNextThemeLesson } from '../../../../../lib/themes/next-lesson';
import { findSimilarArtist, saveArtistProposal } from '../../../../../lib/themes/proposal';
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
import type { ThemeTopUp } from '../../../../../lib/themes/top-up';

export const maxDuration = 300;

const PREPARATION_POLL_MS = 500;

type RouteContext = { params: Promise<{ themeId: string }> };

type ContinuedTheme = { theme: { sourcePosition: unknown }; lesson: { id: string; source: string; status: string }; reviewOnly: boolean };

type ReviewNoticeFields = { sourceFinished?: boolean; themeAccessRequired?: boolean; newWordsReturnAt?: string };

function continuationFailure(error: { message?: string } | null) {
  if (error?.message === themeAccessRequiredError) return Response.json({ error: themeAccessRequiredError, themeAccessRequired: true }, { status: 403 });
  if (error?.message === themeLessonInProgressError) return Response.json({ error: themeLessonInProgressError, lessonInProgress: true }, { status: 409 });
  if (error?.message === themeUnavailableError) return Response.json({ error: themeUnavailableError }, { status: 404 });
  return null;
}

async function continueTheme(client: SupabaseClient, themeId: string, topUp: ThemeTopUp | null, prepared: PreparedTopUpPlan | null = null) {
  return client.rpc('continue_theme', {
    p_theme_id: themeId,
    p_source_position: topUp ? topUp.sourcePosition : null,
    p_entries: topUp ? topUp.senses : null,
    p_examples: topUp ? topUp.examples : null,
    ...(prepared ? { p_prepared_top_up_id: prepared.id } : {}),
  });
}

async function startReviewOnly(client: SupabaseClient, themeId: string): Promise<ContinuedTheme | Response> {
  const { data, error } = await continueTheme(client, themeId, null);
  if (!error && data) return data as ContinuedTheme;
  const failure = continuationFailure(error);
  if (failure) return failure;
  logThemeFailure('review-only Theme Lesson', error ?? 'no Lesson returned');
  return Response.json({ error: themeNextLessonRetryError, retryable: true }, { status: 502 });
}

async function loadPlan(client: SupabaseClient, themeId: string): Promise<ThemeLessonPlan | Response> {
  const { data, error } = await client.rpc('theme_top_up_plan', { p_theme_id: themeId });
  if (!error && data) {
    const plan = data as ThemeLessonPlan;
    if (!plan.activeLessonId) return plan;
    if (!plan.activeLessonInTheme) return Response.json({ error: themeLessonInProgressError, lessonInProgress: true }, { status: 409 });
    return Response.json({ lesson: { id: plan.activeLessonId }, reviewOnly: false });
  }
  const failure = continuationFailure(error);
  if (failure) return failure;
  logThemeFailure('Theme top-up plan', error ?? 'no plan returned');
  return Response.json({ error: themeContinueRequestError, retryable: true }, { status: 500 });
}

async function proposeSimilarArtist(client: SupabaseClient, themeId: string, source: MusicThemeSource, learningLanguageTag: string): Promise<MusicArtist | null> {
  if (source.proposal) return source.proposal;
  const catalog = createMusicCatalog();
  if (!catalog) return null;
  try {
    const artist = await findSimilarArtist({ provider: createGenerationProvider(), catalog, source, learningLanguageTag });
    if (artist) await saveArtistProposal(client, themeId, source, artist);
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

  let plan = await loadPlan(client, themeId);
  if (plan instanceof Response) return plan;

  const { data: access, error: accessError } = await client.rpc('has_theme_access');
  if (accessError) {
    logThemeFailure('Theme Access lookup', accessError);
    return Response.json({ error: themeContinueRequestError, retryable: true }, { status: 500 });
  }
  if (access !== true) {
    const review = await startReviewOnly(client, themeId);
    return review instanceof Response ? review : Response.json({ lesson: review.lesson, reviewOnly: true, themeAccessRequired: true });
  }

  while (plan.preparedTopUp?.status === 'preparing' && !plan.preparedTopUp.stalled) {
    await delay(PREPARATION_POLL_MS);
    plan = await loadPlan(client, themeId);
    if (plan instanceof Response) return plan;
  }

  const languageContext = await themeLanguageContext(client, user.id, plan.learningLanguageId);
  if (languageContext instanceof Response) return languageContext;
  const languages = themeLessonLanguages(plan, languageContext);

  const prepared = plan.preparedTopUp?.status === 'ready' ? plan.preparedTopUp : null;
  const music = plan.sourceKind === 'music_artist' ? parseMusicThemeSource(plan.source) : null;
  if (!prepared && music && !music.declined && !musicResumePoint(music.tracks, plan.sourcePosition)) {
    const proposal = await proposeSimilarArtist(client, themeId, music, languages.learningLanguageTag);
    if (proposal) return Response.json({ proposal: { artistName: proposal.name, previousArtistName: music.artist.name } });
  }

  let continued: ContinuedTheme | null = null;
  let newWordsReturnAt: string | undefined;

  if (prepared?.shortfallMinimum === 0) {
    const { data, error } = await continueTheme(client, themeId, null, prepared);
    if (data && !error) continued = data as ContinuedTheme;
    else {
      const failure = continuationFailure(error);
      if (failure) return failure;
      logThemeFailure('Prepared Top-up', error ?? 'no Lesson returned');
    }
  }

  if (!continued && !music?.declined) {
    const shortfallOf = prepared && prepared.shortfallMinimum > 0 ? prepared : null;
    let claim: ThemeGenerationClaim | null = null;
    try {
      claim = await claimThemeGeneration(client);
    } catch (error) {
      logThemeFailure('Theme generation claim', error);
    }
    if (claim && !claim.claimed) newWordsReturnAt = claim.newWordsReturnAt;
    if (claim?.claimed) try {
      const input = { client, provider: createGenerationProvider(), plan, languages };
      const topUp = shortfallOf ? await generateShortfall(input, shortfallOf) : await generateLessonTopUp(input);
      const { data, error } = await continueTheme(client, themeId, topUp, shortfallOf);
      if (error || !data) {
        const failure = continuationFailure(error);
        if (failure) return failure;
        throw error ?? new Error('no Lesson returned');
      }
      continued = data as ContinuedTheme;
    } catch (error) {
      logThemeFailure('Theme top-up', error);
    }
    if (!continued && shortfallOf?.fillsLesson) {
      const { data, error } = await continueTheme(client, themeId, null, shortfallOf);
      if (data && !error) continued = data as ContinuedTheme;
      else logThemeFailure('Prepared Top-up', error ?? 'no Lesson returned');
    }
  }

  const reviewNotice: ReviewNoticeFields | null = continued ? null : { sourceFinished: music?.declined === true, ...(newWordsReturnAt ? { newWordsReturnAt } : {}) };
  if (!continued) {
    const review = await startReviewOnly(client, themeId);
    if (review instanceof Response) return review;
    continued = review;
  } else {
    followThemeLessonWithAudioClips({
      client,
      learnerId: user.id,
      learningLanguageId: plan.learningLanguageId,
      learningLanguageTag: languages.learningLanguageTag,
      themeId,
      libraryId: plan.libraryId,
    });
  }

  await prepareNextThemeLesson({
    client,
    learnerId: user.id,
    learningLanguageId: plan.learningLanguageId,
    languages,
    themeId,
    source: plan.source,
    sourceKind: plan.sourceKind,
    sourcePosition: continued.theme.sourcePosition,
  });
  return Response.json({ lesson: continued.lesson, reviewOnly: reviewNotice !== null, ...reviewNotice });
}
