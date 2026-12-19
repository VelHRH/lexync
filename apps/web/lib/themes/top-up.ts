import type {
  GenerationProvider,
  ThemeExampleCandidate,
  ThemeExampleSense,
  ThemeSenseCandidate,
  ThemeSourceKind,
} from '../dynamic-lessons/generation';
import { validateHarvestedSenses, validateThemeExamples } from './validation';

export type ThemeTopUpPlan = {
  name: string;
  description: string;
  sourceKind: ThemeSourceKind;
  sourcePosition: Record<string, unknown>;
  newSenseMinimum: number;
  newSenseMaximum: number;
  avoidExpressions: string[];
  shownExamples: string[];
  sensesNeedingExamples: ThemeExampleSense[];
};

export type ThemeAdvanceNeed = { minSenses: number; maxSenses: number; avoidExpressions: readonly string[] };

export type ThemeAdvance = (need: ThemeAdvanceNeed) => Promise<{ sourcePosition: Record<string, unknown>; senses: ThemeSenseCandidate[] }>;

export type PreparedThemeTopUp = {
  sourcePosition: Record<string, unknown>;
  senses: ThemeSenseCandidate[];
  examples: ThemeExampleCandidate[];
};

type ThemeTopUpInput = {
  provider: GenerationProvider;
  plan: ThemeTopUpPlan;
  languages: { learningLanguageTag: string; answerLanguageTag: string };
  advance: ThemeAdvance;
};

export async function prepareThemeTopUp({ provider, plan, languages, advance }: ThemeTopUpInput): Promise<PreparedThemeTopUp> {
  const theme = { description: plan.description, name: plan.name, sourceKind: plan.sourceKind, ...languages };
  let harvested: ThemeSenseCandidate[] = [];
  if (plan.shownExamples.length > 0) {
    const request = { ...theme, shownExamples: plan.shownExamples, maxSenses: plan.newSenseMaximum, avoidExpressions: plan.avoidExpressions };
    harvested = validateHarvestedSenses(await provider.harvestThemeSenses(request), request);
  }

  let sourcePosition = plan.sourcePosition;
  let senses = harvested;
  if (harvested.length < plan.newSenseMinimum) {
    const advanced = await advance({
      minSenses: plan.newSenseMinimum - harvested.length,
      maxSenses: plan.newSenseMaximum - harvested.length,
      avoidExpressions: [...plan.avoidExpressions, ...harvested.map((sense) => sense.expression)],
    });
    sourcePosition = advanced.sourcePosition;
    senses = [...harvested, ...advanced.senses];
  }

  let examples: ThemeExampleCandidate[] = [];
  if (plan.sensesNeedingExamples.length > 0) {
    const request = { ...theme, senses: plan.sensesNeedingExamples };
    examples = validateThemeExamples(await provider.generateThemeExamples(request), request);
  }

  return { sourcePosition, senses, examples };
}
