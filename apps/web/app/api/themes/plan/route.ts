import { createGenerationProvider } from '../../../../lib/dynamic-lessons/generation';
import { authenticatedClient } from '../../../../lib/learning-materials/server';
import {
  logThemeFailure,
  MAX_THEME_DESCRIPTION_LENGTH,
  readThemeRequest,
  safeThemeAuthError,
  themeDescriptionError,
  themeGenerationFailed,
  themeLanguageContext,
  themePlanRetryError,
  themeRequestError,
} from '../../../../lib/themes/server';
import { validateThemePlan } from '../../../../lib/themes/validation';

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
  const learningLanguageId = typeof payload.learningLanguageId === 'string' ? payload.learningLanguageId : '';
  const description = typeof payload.description === 'string' ? payload.description.trim() : '';
  if (!learningLanguageId) return Response.json({ error: themeRequestError }, { status: 400 });
  if (!description || description.length > MAX_THEME_DESCRIPTION_LENGTH) return Response.json({ error: themeDescriptionError }, { status: 400 });

  const { client, user } = authenticated;
  const context = await themeLanguageContext(client, user.id, learningLanguageId);
  if (context instanceof Response) return context;

  try {
    const plan = validateThemePlan(await createGenerationProvider().planTheme({ description, ...context }));
    return Response.json({ plan });
  } catch (error) {
    return themeGenerationFailed('Theme plan', error, themePlanRetryError);
  }
}
