import type { SupabaseClient } from '@supabase/supabase-js';
import type { GenerationProvider } from '../dynamic-lessons/generation';
import { attachPreparedAudioClips, type PreparedSpeech } from './audio';
import { generateLessonTopUp, themeLessonLanguages, type ThemeLessonPlan } from './lesson-top-up';
import { musicResumePoint, parseMusicThemeSource, type MusicCatalog, type MusicThemeSource } from './music';
import { findSimilarArtist, saveArtistProposal } from './proposal';
import { logThemeFailure, type ThemeLanguageContext } from './server';
import type { SpeechProvider } from './speech';

export type StartedThemeLesson = {
  client: SupabaseClient;
  learnerId: string;
  learningLanguageId: string;
  languages: ThemeLanguageContext;
  themeId: string;
  source: unknown;
  sourceKind: string;
  sourcePosition: unknown;
};

export type ThemePreparation = { id: string; exhausted: MusicThemeSource | null };

export type PreparationProviders = {
  generation: () => GenerationProvider;
  speech: () => SpeechProvider;
  catalog: () => MusicCatalog | null;
};

export async function beginThemePreparation({ client, themeId, source, sourceKind, sourcePosition }: StartedThemeLesson): Promise<ThemePreparation | null> {
  const music = sourceKind === 'music_artist' ? parseMusicThemeSource(source) : null;
  const exhausted = music && !musicResumePoint(music.tracks, sourcePosition) ? music : null;
  if (music?.declined || exhausted?.proposal) return null;
  const { data, error } = await client.rpc('begin_prepared_top_up', { p_theme_id: themeId, p_generates: !exhausted });
  if (error) throw error;
  return typeof data === 'string' ? { id: data, exhausted } : null;
}

async function discard(client: SupabaseClient, preparationId: string) {
  const { error } = await client.rpc('discard_prepared_top_up', { p_prepared_top_up_id: preparationId });
  if (error) logThemeFailure('Prepared Top-up discard', error);
}

async function prepareProposal({ client, themeId, languages }: StartedThemeLesson, preparationId: string, source: MusicThemeSource, providers: PreparationProviders) {
  const catalog = providers.catalog();
  if (!catalog) return;
  const artist = await findSimilarArtist({ provider: providers.generation(), catalog, source, learningLanguageTag: languages.learningLanguageTag });
  if (!artist) return;
  const { data: current, error } = await client.from('theme_prepared_top_ups').select('id').eq('id', preparationId).maybeSingle();
  if (error) throw error;
  if (current) await saveArtistProposal(client, themeId, source, artist);
}

async function prepareTopUp({ client, themeId, languages }: StartedThemeLesson, preparationId: string, providers: PreparationProviders): Promise<PreparedSpeech[]> {
  const { data: plan, error: planError } = await client.rpc('theme_top_up_plan', { p_theme_id: themeId });
  if (planError || !plan) throw planError ?? new Error('no plan returned');
  const lessonPlan = plan as ThemeLessonPlan;
  const topUp = await generateLessonTopUp({ client, provider: providers.generation(), plan: lessonPlan, languages: themeLessonLanguages(lessonPlan, languages) });
  const { data: speech, error } = await client.rpc('store_prepared_top_up', {
    p_prepared_top_up_id: preparationId,
    p_source_position: topUp.sourcePosition,
    p_entries: topUp.senses,
    p_examples: topUp.examples,
  });
  if (error) throw error;
  return Array.isArray(speech) ? speech as PreparedSpeech[] : [];
}

export async function runThemePreparation(lesson: StartedThemeLesson, { id, exhausted }: ThemePreparation, providers: PreparationProviders): Promise<void> {
  let speech: PreparedSpeech[] = [];
  try {
    if (exhausted) await prepareProposal(lesson, id, exhausted, providers);
    else speech = await prepareTopUp(lesson, id, providers);
  } catch (error) {
    logThemeFailure('Theme Lesson preparation', error);
  }
  if (!speech.length) return discard(lesson.client, id);
  await attachPreparedAudioClips({
    client: lesson.client,
    learnerId: lesson.learnerId,
    learningLanguageId: lesson.learningLanguageId,
    learningLanguageTag: lesson.languages.learningLanguageTag,
    provider: providers.speech(),
  }, speech);
}
