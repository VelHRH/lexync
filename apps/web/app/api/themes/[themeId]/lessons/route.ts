import type { SupabaseClient } from '@supabase/supabase-js';
import { createGenerationProvider, type ThemeTopUpCandidate, type ThemeTopUpRequest } from '../../../../../lib/dynamic-lessons/generation';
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
import { createSpeechProvider } from '../../../../../lib/themes/speech';
import { validateThemeTopUp } from '../../../../../lib/themes/validation';

type RouteContext = { params: Promise<{ themeId: string }> };

type TopUpPlan = {
  id: string;
  name: string;
  description: string;
  learningLanguageId: string;
  libraryId: string;
  sourceKind: 'general_topic';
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

async function continueTheme(client: SupabaseClient, themeId: string, topUp: ThemeTopUpCandidate | null, step: number) {
  return client.rpc('continue_theme', {
    p_theme_id: themeId,
    p_source_position: topUp ? { subtopic: topUp.subtopic, step } : null,
    p_entries: topUp ? topUp.senses : null,
  });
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
  const topUpRequest: ThemeTopUpRequest = {
    description: plan.description,
    name: plan.name,
    sourceKind: plan.sourceKind,
    previousSubtopic: typeof plan.sourcePosition.subtopic === 'string' ? plan.sourcePosition.subtopic : '',
    step: previousStep + 1,
    ...languageContext,
    minSenses: plan.newSenseMinimum,
    maxSenses: plan.newSenseMaximum,
    avoidExpressions: plan.avoidExpressions,
  };

  let continued: ContinuedTheme | null = null;
  try {
    const topUp = validateThemeTopUp(await createGenerationProvider().generateThemeTopUp(topUpRequest), topUpRequest);
    const { data, error } = await continueTheme(client, themeId, topUp, topUpRequest.step);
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
    const { data, error } = await continueTheme(client, themeId, null, previousStep);
    if (error || !data) {
      const failure = continuationFailure(error);
      if (failure) return failure;
      logThemeFailure('review-only Premium Lesson', error ?? 'no Lesson returned');
      return Response.json({ error: themeNextLessonRetryError, retryable: true }, { status: 502 });
    }
    return Response.json({ lesson: (data as ContinuedTheme).lesson, reviewOnly: true });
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
