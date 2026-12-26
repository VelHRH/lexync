import type { SupabaseClient } from '@supabase/supabase-js';
import { GenerationProviderError } from '../dynamic-lessons/generation';
import { safeGenerationBusyError } from '../dynamic-lessons/server';
import { themeDailyLimitError, themeDailyNewThemeError } from './notice';

export const safeThemeAuthError = 'Please sign in to create a Theme.';
export const themeAccessRequiredError = 'Themes are a paid feature. Theme Access is required.';
export const themeDescriptionError = 'Describe the Theme you want to learn through.';
export const themePlanFieldsError = 'Give the Theme a name and a first subtopic.';
export const themeLessonInProgressError = 'Finish the Lesson in progress before starting a Theme.';
export const themePlanRetryError = 'Lexync could not plan that Theme just now. Please try again.';
export const themeFirstLessonRetryError = 'Lexync could not build your first Theme Lesson just now. Please try again.';
export const themeRequestError = 'A Theme could not be created right now. Please try again.';
export const themeContinueAuthError = 'Please sign in to continue a Theme.';
export const themeUnavailableError = 'Theme is unavailable.';
export const themeContinueRequestError = 'This Theme could not be continued right now. Please try again.';
export const themeNextLessonRetryError = 'Lexync could not prepare your next Theme Lesson just now. Please try again.';

export const MAX_THEME_DESCRIPTION_LENGTH = 500;
export const MAX_THEME_NAME_LENGTH = 80;
export const FIRST_THEME_LESSON_MIN_SENSES = 8;
export const FIRST_THEME_LESSON_MAX_SENSES = 12;

export type ThemeLanguageContext = {
  learningLanguageTag: string;
  answerLanguageTag: string;
};

export function logThemeFailure(step: string, cause: unknown) {
  console.error(`theme creation failed at ${step}`, cause instanceof Error ? { message: cause.message, cause: cause.cause, stack: cause.stack } : cause);
}

export function themeGenerationFailed(step: string, error: unknown, retryMessage: string) {
  logThemeFailure(step, error);
  if (error instanceof GenerationProviderError && error.kind === 'quota') return Response.json({ error: safeGenerationBusyError, retryable: true }, { status: 429 });
  return Response.json({ error: retryMessage, retryable: true }, { status: 502 });
}

export type ThemeGenerationClaim = { claimed: true } | { claimed: false; newWordsReturnAt: string };

export async function claimThemeGeneration(client: SupabaseClient): Promise<ThemeGenerationClaim> {
  const { data, error } = await client.rpc('claim_theme_generation');
  if (error) throw error;
  const claim = data as { claimed?: unknown; newWordsReturnAt?: unknown } | null;
  if (claim?.claimed === true) return { claimed: true };
  if (claim?.claimed === false && typeof claim.newWordsReturnAt === 'string') return { claimed: false, newWordsReturnAt: claim.newWordsReturnAt };
  throw new Error('no Theme generation claim returned');
}

export async function themeGenerationRefusal(client: SupabaseClient): Promise<Response | null> {
  let claim: ThemeGenerationClaim;
  try {
    claim = await claimThemeGeneration(client);
  } catch (error) {
    logThemeFailure('Theme generation claim', error);
    return Response.json({ error: themeRequestError, retryable: true }, { status: 500 });
  }
  if (claim.claimed) return null;
  return Response.json({ error: themeDailyLimitError, dailyLimitReached: true, newWordsReturnAt: claim.newWordsReturnAt }, { status: 429 });
}

export async function newThemeRefusal(client: SupabaseClient): Promise<Response | null> {
  const { data, error } = await client.rpc('new_theme_allowance');
  const allowance = data as { allowed?: unknown; newThemeAllowedAt?: unknown } | null;
  if (!error && allowance?.allowed === true) return null;
  if (!error && allowance?.allowed === false && typeof allowance.newThemeAllowedAt === 'string') {
    return Response.json({ error: themeDailyNewThemeError, newThemeLimitReached: true, newThemeAllowedAt: allowance.newThemeAllowedAt }, { status: 429 });
  }
  logThemeFailure('new Theme allowance', error ?? 'no allowance returned');
  return Response.json({ error: themeRequestError, retryable: true }, { status: 500 });
}

export async function readThemeRequest(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const body: unknown = await request.json();
    return body && typeof body === 'object' ? body as Record<string, unknown> : {};
  } catch {
    return null;
  }
}

export async function themeLanguageContext(client: SupabaseClient, learnerId: string, learningLanguageId: string): Promise<ThemeLanguageContext | Response> {
  const { data: learningLanguage, error: learningLanguageError } = await client
    .from('learning_languages')
    .select('id,language_tag')
    .eq('id', learningLanguageId)
    .eq('learner_id', learnerId)
    .maybeSingle();
  if (learningLanguageError) {
    logThemeFailure('Learning Language lookup', learningLanguageError);
    return Response.json({ error: themeRequestError, retryable: true }, { status: 500 });
  }
  if (!learningLanguage) return Response.json({ error: themeRequestError }, { status: 400 });

  const { data: answerLanguageTag, error: answerLanguageError } = await client.rpc('theme_answer_language', { p_learning_language_id: learningLanguageId });
  if (answerLanguageError || typeof answerLanguageTag !== 'string' || !answerLanguageTag) {
    logThemeFailure('Preferred Answer Language lookup', answerLanguageError ?? 'no Preferred Answer Language');
    return Response.json({ error: themeRequestError, retryable: true }, { status: 500 });
  }

  return { learningLanguageTag: (learningLanguage as { language_tag: string }).language_tag, answerLanguageTag };
}
