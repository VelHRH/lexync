import type { SupabaseClient } from '@supabase/supabase-js';
import { AUDIO_CLIP_BUCKET, audioClipPath } from '../audioClip';
import type { SpeechProvider } from './speech';

export type ThemeAudioClipsRequest = {
  client: SupabaseClient;
  learnerId: string;
  learningLanguageId: string;
  learningLanguageTag: string;
  themeId: string;
  libraryId: string;
  provider: SpeechProvider;
};

type StoredClip = { entryId: string; path: string; durationMs: number };

function logAudioFailure(step: string, cause: unknown) {
  console.error(`Theme Audio Clip failed at ${step}`, cause instanceof Error ? { message: cause.message, cause: cause.cause } : cause);
}

async function storeClip(request: ThemeAudioClipsRequest, entry: { id: string; expression: string }): Promise<StoredClip | null> {
  try {
    const speech = await request.provider.synthesize({ text: entry.expression, languageTag: request.learningLanguageTag });
    const path = audioClipPath({ clipId: crypto.randomUUID(), entryId: entry.id, languageId: request.learningLanguageId, learnerId: request.learnerId, mimeType: speech.mimeType });
    const { error } = await request.client.storage.from(AUDIO_CLIP_BUCKET).upload(path, new Blob([speech.audio], { type: speech.mimeType }), { contentType: speech.mimeType });
    if (error) throw error;
    return { entryId: entry.id, path, durationMs: speech.durationMs };
  } catch (error) {
    logAudioFailure('synthesis', error);
    return null;
  }
}

export async function attachThemeAudioClips(request: ThemeAudioClipsRequest): Promise<number> {
  try {
    const { data: entries, error } = await request.client
      .from('learning_vocabulary_entries')
      .select('id,expression')
      .eq('library_id', request.libraryId)
      .is('audio_clip_path', null);
    if (error) throw error;
    const clips = (await Promise.all((entries ?? []).map((entry) => storeClip(request, entry)))).filter((clip): clip is StoredClip => clip !== null);
    if (!clips.length) return 0;
    const { data: attached, error: attachError } = await request.client.rpc('attach_theme_audio_clips', { p_theme_id: request.themeId, p_clips: clips });
    if (attachError) {
      await request.client.storage.from(AUDIO_CLIP_BUCKET).remove(clips.map((clip) => clip.path));
      throw attachError;
    }
    return typeof attached === 'number' ? attached : 0;
  } catch (error) {
    logAudioFailure('attachment', error);
    return 0;
  }
}
