import type { SupabaseClient } from '@supabase/supabase-js';
import { AUDIO_CLIP_BUCKET, audioClipPath, exampleAudioClipPath } from '../audioClip';
import { logThemeFailure } from './server';
import type { SpeechProvider, SpeechRequest } from './speech';

export type ThemeAudioClipsRequest = {
  client: SupabaseClient;
  learnerId: string;
  learningLanguageId: string;
  learningLanguageTag: string;
  themeId: string;
  libraryId: string;
  provider: SpeechProvider;
};

type UploadedClip = { path: string; durationMs: number };

async function uploadSpeech(client: SupabaseClient, provider: SpeechProvider, speechRequest: SpeechRequest, pathFor: (mimeType: string) => string): Promise<UploadedClip> {
  const speech = await provider.synthesize(speechRequest);
  const path = pathFor(speech.mimeType);
  const { error } = await client.storage.from(AUDIO_CLIP_BUCKET).upload(path, new Blob([speech.audio], { type: speech.mimeType }), { contentType: speech.mimeType });
  if (error) throw error;
  return { path, durationMs: speech.durationMs };
}

async function attachUploadedClip(client: SupabaseClient, clip: UploadedClip, attach: () => PromiseLike<{ data: unknown; error: unknown }>): Promise<number> {
  const { data, error } = await attach();
  const attached = !error && typeof data === 'number' ? data : 0;
  if (!attached) await client.storage.from(AUDIO_CLIP_BUCKET).remove([clip.path]);
  if (error) throw error;
  return attached;
}

async function attachEntryClip(request: ThemeAudioClipsRequest, entry: { id: string; expression: string }): Promise<number> {
  try {
    const clip = await uploadSpeech(
      request.client,
      request.provider,
      { text: entry.expression, languageTag: request.learningLanguageTag, style: 'expression' },
      (mimeType) => audioClipPath({ clipId: crypto.randomUUID(), entryId: entry.id, languageId: request.learningLanguageId, learnerId: request.learnerId, mimeType }),
    );
    return await attachUploadedClip(request.client, clip, () => request.client.rpc('attach_theme_audio_clips', { p_theme_id: request.themeId, p_clips: [{ entryId: entry.id, ...clip }] }));
  } catch (error) {
    logThemeFailure('Audio Clip synthesis', error);
    return 0;
  }
}

function total(counts: number[]) {
  return counts.reduce((sum, count) => sum + count, 0);
}

export async function attachThemeAudioClips(request: ThemeAudioClipsRequest): Promise<number> {
  try {
    const { data: entries, error } = await request.client
      .from('learning_vocabulary_entries')
      .select('id,expression')
      .eq('library_id', request.libraryId)
      .is('audio_clip_path', null);
    if (error) throw error;
    return total(await Promise.all((entries ?? []).map((entry) => attachEntryClip(request, entry))));
  } catch (error) {
    logThemeFailure('Audio Clip attachment', error);
    return 0;
  }
}

export type ThemeExampleAudioClipsRequest = Pick<ThemeAudioClipsRequest, 'client' | 'learnerId' | 'learningLanguageTag' | 'themeId' | 'provider'>;

async function attachExampleClip(request: ThemeExampleAudioClipsRequest, example: { exampleId: string; text: string }): Promise<number> {
  const attach = (clip: Partial<UploadedClip>) => request.client.rpc('attach_theme_example_audio_clips', { p_theme_id: request.themeId, p_clips: [{ exampleId: example.exampleId, ...clip }] });
  let clip: UploadedClip;
  try {
    clip = await uploadSpeech(
      request.client,
      request.provider,
      { text: example.text, languageTag: request.learningLanguageTag, style: 'sentence' },
      (mimeType) => exampleAudioClipPath({ clipId: crypto.randomUUID(), exampleId: example.exampleId, learnerId: request.learnerId, mimeType }),
    );
  } catch (error) {
    logThemeFailure('Example Audio Clip synthesis', error);
    const { error: settleError } = await attach({});
    if (settleError) logThemeFailure('Example Audio Clip attachment', settleError);
    return 0;
  }
  try {
    return await attachUploadedClip(request.client, clip, () => attach(clip));
  } catch (error) {
    logThemeFailure('Example Audio Clip attachment', error);
    return 0;
  }
}

export async function attachThemeExampleAudioClips(request: ThemeExampleAudioClipsRequest): Promise<number> {
  try {
    const { data: pending, error } = await request.client.rpc('pending_theme_example_audio_clips', { p_theme_id: request.themeId });
    if (error) throw error;
    const examples = (pending ?? []) as { exampleId: string; text: string }[];
    return total(await Promise.all(examples.map((example) => attachExampleClip(request, example))));
  } catch (error) {
    logThemeFailure('Example Audio Clip attachment', error);
    return 0;
  }
}

export async function synthesiseThemeAudioClips(request: ThemeAudioClipsRequest): Promise<void> {
  await Promise.all([attachThemeAudioClips(request), attachThemeExampleAudioClips(request)]);
}

export type PreparedSpeech = { id: string; style: SpeechRequest['style']; text: string };

export type PreparedAudioClipsRequest = Pick<ThemeAudioClipsRequest, 'client' | 'learnerId' | 'learningLanguageId' | 'learningLanguageTag' | 'provider'>;

async function attachPreparedClip(request: PreparedAudioClipsRequest, { id, style, text }: PreparedSpeech): Promise<void> {
  try {
    const clip = await uploadSpeech(request.client, request.provider, { text, languageTag: request.learningLanguageTag, style }, (mimeType) => (
      style === 'expression'
        ? audioClipPath({ clipId: crypto.randomUUID(), entryId: id, languageId: request.learningLanguageId, learnerId: request.learnerId, mimeType })
        : exampleAudioClipPath({ clipId: crypto.randomUUID(), exampleId: id, learnerId: request.learnerId, mimeType })
    ));
    const { error } = await request.client.rpc('attach_prepared_audio_clip', { p_id: id, p_path: clip.path, p_duration_ms: clip.durationMs });
    if (error) throw error;
  } catch (error) {
    logThemeFailure('Prepared Audio Clip synthesis', error);
  }
}

export async function attachPreparedAudioClips(request: PreparedAudioClipsRequest, speech: readonly PreparedSpeech[]): Promise<void> {
  await Promise.all(speech.map((item) => attachPreparedClip(request, item)));
}
