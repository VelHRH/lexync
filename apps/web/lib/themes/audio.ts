import type { SupabaseClient } from '@supabase/supabase-js';
import { AUDIO_CLIP_BUCKET, audioClipPath, exampleAudioClipPath } from '../audioClip';
import { logThemeFailure } from './server';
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

async function storeClip(request: ThemeAudioClipsRequest, entry: { id: string; expression: string }): Promise<StoredClip | null> {
  try {
    const speech = await request.provider.synthesize({ text: entry.expression, languageTag: request.learningLanguageTag, style: 'expression' });
    const path = audioClipPath({ clipId: crypto.randomUUID(), entryId: entry.id, languageId: request.learningLanguageId, learnerId: request.learnerId, mimeType: speech.mimeType });
    const { error } = await request.client.storage.from(AUDIO_CLIP_BUCKET).upload(path, new Blob([speech.audio], { type: speech.mimeType }), { contentType: speech.mimeType });
    if (error) throw error;
    return { entryId: entry.id, path, durationMs: speech.durationMs };
  } catch (error) {
    logThemeFailure('Audio Clip synthesis', error);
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
    logThemeFailure('Audio Clip attachment', error);
    return 0;
  }
}

export type ThemeExampleAudioClipsRequest = Pick<ThemeAudioClipsRequest, 'client' | 'learnerId' | 'learningLanguageTag' | 'themeId' | 'provider'>;

type ExampleClip = { exampleId: string; path?: string; durationMs?: number };

async function storeExampleClip(request: ThemeExampleAudioClipsRequest, example: { exampleId: string; text: string }): Promise<ExampleClip> {
  try {
    const speech = await request.provider.synthesize({ text: example.text, languageTag: request.learningLanguageTag, style: 'sentence' });
    const path = exampleAudioClipPath({ clipId: crypto.randomUUID(), exampleId: example.exampleId, learnerId: request.learnerId, mimeType: speech.mimeType });
    const { error } = await request.client.storage.from(AUDIO_CLIP_BUCKET).upload(path, new Blob([speech.audio], { type: speech.mimeType }), { contentType: speech.mimeType });
    if (error) throw error;
    return { exampleId: example.exampleId, path, durationMs: speech.durationMs };
  } catch (error) {
    logThemeFailure('Example Audio Clip synthesis', error);
    return { exampleId: example.exampleId };
  }
}

export async function attachThemeExampleAudioClips(request: ThemeExampleAudioClipsRequest): Promise<number> {
  try {
    const { data: pending, error } = await request.client.rpc('pending_theme_example_audio_clips', { p_theme_id: request.themeId });
    if (error) throw error;
    const examples = (pending ?? []) as { exampleId: string; text: string }[];
    if (!examples.length) return 0;
    const clips = await Promise.all(examples.map((example) => storeExampleClip(request, example)));
    const { data: attached, error: attachError } = await request.client.rpc('attach_theme_example_audio_clips', { p_theme_id: request.themeId, p_clips: clips });
    if (attachError) {
      const stored = clips.flatMap((clip) => (clip.path ? [clip.path] : []));
      if (stored.length) await request.client.storage.from(AUDIO_CLIP_BUCKET).remove(stored);
      throw attachError;
    }
    return typeof attached === 'number' ? attached : 0;
  } catch (error) {
    logThemeFailure('Example Audio Clip attachment', error);
    return 0;
  }
}

export async function synthesiseThemeAudioClips(request: ThemeAudioClipsRequest): Promise<void> {
  await Promise.all([attachThemeAudioClips(request), attachThemeExampleAudioClips(request)]);
}
