import type { ThemePlanCandidate, ThemeSenseCandidate, ThemeSensesRequest } from '../dynamic-lessons/generation';

export class ThemeGenerationError extends Error {
  readonly reason: string;

  constructor(reason: string) {
    super(`Generated Theme content is invalid: ${reason}`);
    this.reason = reason;
  }
}

function fail(reason: string): never {
  throw new ThemeGenerationError(reason);
}

function text(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

export function validateThemePlan(candidate: ThemePlanCandidate): ThemePlanCandidate {
  if (!candidate || typeof candidate !== 'object') fail('the provider did not return a plan');
  if (candidate.sourceKind !== 'general_topic') fail(`the Theme Source kind ${JSON.stringify(candidate.sourceKind)} is unsupported`);
  const name = text(candidate.name);
  const firstSubtopic = text(candidate.firstSubtopic);
  const summary = text(candidate.summary);
  if (!name) fail('the plan has no Theme name');
  if (!firstSubtopic) fail('the plan has no first subtopic');
  if (!summary) fail('the plan has no summary');
  return { sourceKind: candidate.sourceKind, name, firstSubtopic, summary };
}

export function validateThemeSenses(candidates: readonly ThemeSenseCandidate[], request: Pick<ThemeSensesRequest, 'minSenses' | 'maxSenses'>): ThemeSenseCandidate[] {
  if (!Array.isArray(candidates)) fail('the provider did not return an array of Senses');
  if (candidates.length < request.minSenses || candidates.length > request.maxSenses) {
    fail(`Sense count ${candidates.length} is outside the allowed range ${request.minSenses}-${request.maxSenses}`);
  }
  const expressionKeys = new Set<string>();
  return candidates.map((candidate, index) => {
    const at = `Sense ${index}`;
    const expression = text(candidate?.expression);
    const translation = text(candidate?.translation);
    const example = text(candidate?.example);
    const exampleTranslation = text(candidate?.exampleTranslation);
    if (!expression) fail(`${at} has no Expression`);
    if (!translation) fail(`${at} has no Translation`);
    if (!example) fail(`${at} has no Example`);
    const key = expression.normalize('NFC').toLocaleLowerCase();
    if (expressionKeys.has(key)) fail(`${at} repeats an earlier Expression`);
    expressionKeys.add(key);
    return { expression, translation, example, exampleTranslation };
  });
}
