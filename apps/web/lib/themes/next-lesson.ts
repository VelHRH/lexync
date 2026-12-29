import { runAfterResponse } from '../background';
import { createGenerationProvider } from '../dynamic-lessons/generation';
import { createMusicCatalog } from './music';
import { beginThemePreparation, runThemePreparation, type StartedThemeLesson } from './preparation';
import { logThemeFailure } from './server';
import { createSpeechProvider } from './speech';

export async function prepareNextThemeLesson(lesson: StartedThemeLesson): Promise<void> {
  try {
    const preparation = await beginThemePreparation(lesson);
    if (!preparation) return;
    runAfterResponse(
      () => runThemePreparation(lesson, preparation, { generation: createGenerationProvider, speech: createSpeechProvider, catalog: createMusicCatalog }),
      (error) => logThemeFailure('Theme Lesson preparation', error),
    );
  } catch (error) {
    logThemeFailure('Theme Lesson preparation', error);
  }
}
