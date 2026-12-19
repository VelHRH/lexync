import { createGenerationProvider } from '../../../../lib/dynamic-lessons/generation';
import { authenticatedClient } from '../../../../lib/learning-materials/server';
import {
  themeGenerationRefusal,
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
import { createMusicCatalog } from '../../../../lib/themes/music';
import { trimmedText, validateThemePlan } from '../../../../lib/themes/validation';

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
  const learningLanguageId = trimmedText(payload.learningLanguageId);
  const description = trimmedText(payload.description);
  if (!learningLanguageId) return Response.json({ error: themeRequestError }, { status: 400 });
  if (!description || description.length > MAX_THEME_DESCRIPTION_LENGTH) return Response.json({ error: themeDescriptionError }, { status: 400 });

  const { client, user } = authenticated;
  const context = await themeLanguageContext(client, user.id, learningLanguageId);
  if (context instanceof Response) return context;
  const refused = await themeGenerationRefusal(client);
  if (refused) return refused;

  let plan;
  try {
    plan = validateThemePlan(await createGenerationProvider().planTheme({ description, ...context }));
  } catch (error) {
    return themeGenerationFailed('Theme plan', error, themePlanRetryError);
  }

  const generalTopic = { sourceKind: 'general_topic' as const, name: plan.name, firstSubtopic: plan.firstSubtopic, summary: plan.summary };
  const catalog = plan.sourceKind === 'music_artist' ? createMusicCatalog() : null;
  if (!catalog || !plan.artistName) return Response.json({ plan: generalTopic });
  try {
    const artist = await catalog.findArtist(plan.artistName);
    const tracks = artist ? await catalog.artistTracks(artist.id) : [];
    if (!artist || !tracks.length) return Response.json({ plan: generalTopic });
    return Response.json({
      plan: {
        sourceKind: 'music_artist',
        name: plan.name,
        firstSubtopic: tracks[0].name,
        summary: plan.summary,
        artist,
        firstSong: { name: tracks[0].name, album: tracks[0].album },
      },
    });
  } catch (error) {
    logThemeFailure('music catalog', error);
    return Response.json({ error: themePlanRetryError, retryable: true }, { status: 502 });
  }
}
