import type { ThemePlanCandidate, ThemeSenseCandidate, ThemeSensesRequest, ThemeTopUpCandidate, ThemeTopUpRequest } from '../dynamic-lessons/generation';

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

function expressionKey(expression: string) {
  return expression.normalize('NFC').toLocaleLowerCase();
}

export function trimmedText(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

export function validateThemePlan(candidate: ThemePlanCandidate): ThemePlanCandidate {
  if (!candidate || typeof candidate !== 'object') fail('the provider did not return a plan');
  if (candidate.sourceKind !== 'general_topic' && candidate.sourceKind !== 'music_artist') fail(`the Theme Source kind ${JSON.stringify(candidate.sourceKind)} is unsupported`);
  const name = trimmedText(candidate.name);
  const firstSubtopic = trimmedText(candidate.firstSubtopic);
  const summary = trimmedText(candidate.summary);
  const artistName = trimmedText(candidate.artistName);
  if (!name) fail('the plan has no Theme name');
  if (!firstSubtopic) fail('the plan has no first subtopic');
  if (!summary) fail('the plan has no summary');
  if (candidate.sourceKind === 'music_artist') {
    if (!artistName) fail('the music artist plan names no artist');
    return { sourceKind: candidate.sourceKind, name, firstSubtopic, summary, artistName };
  }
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
    const expression = trimmedText(candidate?.expression);
    const translation = trimmedText(candidate?.translation);
    const example = trimmedText(candidate?.example);
    const exampleTranslation = trimmedText(candidate?.exampleTranslation);
    if (!expression) fail(`${at} has no Expression`);
    if (!translation) fail(`${at} has no Translation`);
    if (!example) fail(`${at} has no Example`);
    const key = expressionKey(expression);
    if (expressionKeys.has(key)) fail(`${at} repeats an earlier Expression`);
    expressionKeys.add(key);
    return { expression, translation, example, exampleTranslation };
  });
}

export function validateThemeTopUp(candidate: ThemeTopUpCandidate, request: Pick<ThemeTopUpRequest, 'minSenses' | 'maxSenses' | 'avoidExpressions'>): ThemeTopUpCandidate {
  if (!candidate || typeof candidate !== 'object') fail('the provider did not return a top-up');
  const subtopic = trimmedText(candidate.subtopic);
  if (!subtopic) fail('the top-up has no subtopic');
  if (!Array.isArray(candidate.senses)) fail('the provider did not return an array of Senses');
  const avoided = new Set(request.avoidExpressions.map(expressionKey));
  const fresh = candidate.senses.filter((sense) => !avoided.has(expressionKey(trimmedText(sense?.expression))));
  const senses = validateThemeSenses(fresh.slice(0, request.maxSenses), { minSenses: request.minSenses, maxSenses: request.maxSenses });
  return { subtopic, senses };
}

export function validateMusicSenses(candidates: readonly ThemeSenseCandidate[], request: Pick<ThemeSensesRequest, 'minSenses' | 'maxSenses' | 'avoidExpressions' | 'song'>): ThemeSenseCandidate[] {
  if (!Array.isArray(candidates)) fail('the provider did not return an array of Senses');
  if (!request.song) fail('the song is missing');
  const song = expressionKey(request.song.track);
  const avoided = new Set((request.avoidExpressions ?? []).map(expressionKey));
  const naming = candidates.filter((sense) => expressionKey(trimmedText(sense?.example)).includes(song) && !avoided.has(expressionKey(trimmedText(sense?.expression))));
  return validateThemeSenses(naming.slice(0, request.maxSenses), { minSenses: request.minSenses, maxSenses: request.maxSenses });
}
