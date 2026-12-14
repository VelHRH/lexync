import { createGenerationProvider, type ThemeSenseCandidate } from '../../../lib/dynamic-lessons/generation';
import { authenticatedClient } from '../../../lib/learning-materials/server';
import { attachThemeAudioClips } from '../../../lib/themes/audio';
import {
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
  if (!learningLanguageId || plan.sourceKind !== 'general_topic') return Response.json({ error: themeRequestError }, { status: 400 });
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

  const sensesRequest = {
    description,
    name,
    sourceKind: 'general_topic' as const,
    subtopic: firstSubtopic,
    ...context,
    minSenses: FIRST_THEME_LESSON_MIN_SENSES,
    maxSenses: FIRST_THEME_LESSON_MAX_SENSES,
  };
  let senses: ThemeSenseCandidate[];
  try {
    senses = validateThemeSenses(await createGenerationProvider().generateThemeSenses(sensesRequest), sensesRequest);
  } catch (error) {
    return themeGenerationFailed('Theme Sense generation', error, themeFirstLessonRetryError);
  }

  const { data, error } = await client.rpc('create_theme', {
    p_learning_language_id: learningLanguageId,
    p_description: description,
    p_name: name,
    p_source_kind: 'general_topic',
    p_source_position: { subtopic: firstSubtopic, step: 1 },
    p_entries: senses,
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
