import type { SupabaseClient } from '@supabase/supabase-js';
import type { GenerationProvider, ThemeTopUpRequest } from '../dynamic-lessons/generation';
import { walkLyricLines } from './lyrics';
import { advanceMaterialTheme, materialResumePoint, parseMaterialThemeSource, type MaterialPassage } from './material';
import { musicResumePoint, parseMusicThemeSource } from './music';
import type { ThemeLanguageContext } from './server';
import { prepareThemeTopUp, type ThemeAdvance, type ThemeAdvanceNeed, type ThemeTopUp, type ThemeTopUpPlan } from './top-up';
import { validateThemeTopUp } from './validation';

export type PreparedTopUpPlan = {
  id: string;
  status: 'preparing' | 'ready';
  stalled: boolean;
  sourcePosition: Record<string, unknown> | null;
  expressions: string[];
  shortfallMinimum: number;
  shortfallMaximum: number;
  fillsLesson: boolean;
};

export type ThemeLessonPlan = ThemeTopUpPlan & {
  id: string;
  learningLanguageId: string;
  libraryId: string;
  source: unknown;
  activeLessonId: string | null;
  activeLessonInTheme: boolean;
  answerLanguageTag?: string;
  preparedTopUp?: PreparedTopUpPlan | null;
};

type LessonTopUpInput = {
  client: SupabaseClient;
  provider: GenerationProvider;
  plan: ThemeLessonPlan;
  languages: ThemeLanguageContext;
};

function positionStep(position: Record<string, unknown>) {
  return typeof position.step === 'number' ? position.step : 1;
}

async function themePassages(client: SupabaseClient, themeId: string): Promise<MaterialPassage[]> {
  const { data, error } = await client.rpc('learning_material_theme_passages', { p_theme_id: themeId });
  if (error) throw error;
  return Array.isArray(data) ? (data as MaterialPassage[]) : [];
}

async function topUpToStep({ client, provider, plan, languages }: LessonTopUpInput, step: number): Promise<ThemeTopUp> {
  const music = plan.sourceKind === 'music_artist' ? parseMusicThemeSource(plan.source) : null;
  const musicResume = music && !music.declined ? musicResumePoint(music.tracks, plan.sourcePosition) : null;
  const material = plan.sourceKind === 'learning_material' ? parseMaterialThemeSource(plan.source) : null;
  const materialResume = material ? materialResumePoint(material.passages, plan.sourcePosition) : null;
  const generalTopUp = async (need: ThemeAdvanceNeed) => {
    const topUpRequest: ThemeTopUpRequest = {
      description: plan.description,
      name: plan.name,
      sourceKind: plan.sourceKind === 'learning_material' ? 'general_topic' : plan.sourceKind,
      previousSubtopic: typeof plan.sourcePosition.subtopic === 'string' ? plan.sourcePosition.subtopic : plan.name,
      step,
      ...languages,
      ...need,
    };
    return validateThemeTopUp(await provider.generateThemeTopUp(topUpRequest), topUpRequest);
  };
  const advance: ThemeAdvance = async (need) => {
    if (plan.sourceKind === 'music_artist') {
      if (!music || !musicResume) throw new Error('the Theme Source has no next song');
      return walkLyricLines({ provider, source: music, resume: musicResume, need: { ...need, minSenses: 1 }, languages, step });
    }
    if (plan.sourceKind === 'learning_material') {
      const passages = materialResume ? await themePassages(client, plan.id) : [];
      return advanceMaterialTheme({ provider, passages, resume: materialResume, need, languages, step, generalTopic: generalTopUp });
    }
    const candidate = await generalTopUp(need);
    return { sourcePosition: { subtopic: candidate.subtopic, step }, senses: candidate.senses };
  };
  return prepareThemeTopUp({ provider, plan: music || materialResume ? { ...plan, shownExamples: [] } : plan, languages, advance });
}

export function themeLessonLanguages(plan: ThemeLessonPlan, languages: ThemeLanguageContext): ThemeLanguageContext {
  return { ...languages, answerLanguageTag: plan.answerLanguageTag ?? languages.answerLanguageTag };
}

export async function generateLessonTopUp(input: LessonTopUpInput): Promise<ThemeTopUp> {
  return topUpToStep(input, positionStep(input.plan.sourcePosition) + 1);
}

export async function generateShortfall(input: LessonTopUpInput, prepared: PreparedTopUpPlan): Promise<ThemeTopUp> {
  const sourcePosition = prepared.sourcePosition ?? input.plan.sourcePosition;
  const plan = {
    ...input.plan,
    sourcePosition,
    newSenseMinimum: prepared.shortfallMinimum,
    newSenseMaximum: prepared.shortfallMaximum,
    avoidExpressions: [...input.plan.avoidExpressions, ...prepared.expressions],
    sensesNeedingExamples: [],
  };
  return topUpToStep({ ...input, plan }, positionStep(sourcePosition));
}
