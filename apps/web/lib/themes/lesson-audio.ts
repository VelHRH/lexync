import { runAfterResponse } from '../background';
import { synthesiseThemeAudioClips, type ThemeAudioClipsRequest } from './audio';
import { logThemeFailure } from './server';
import { createSpeechProvider } from './speech';

export function followThemeLessonWithAudioClips(request: Omit<ThemeAudioClipsRequest, 'provider'>) {
  runAfterResponse(
    () => synthesiseThemeAudioClips({ ...request, provider: createSpeechProvider() }),
    (error) => logThemeFailure('Audio Clips', error),
  );
}
