import type { GenerationProvider, ThemeSenseCandidate } from '../dynamic-lessons/generation';
import type { ThemeAdvanceNeed } from './top-up';
import { ThemeGenerationError, trimmedText } from './validation';

export const MAX_MATERIAL_PASSAGES_PER_LESSON = 4;
export const MAX_MATERIAL_THEME_PASSAGES = 100;

export type MaterialPassage = { id: string; text: string | null };

export type MaterialThemeSource = { passages: { id: string }[] };

export type MaterialResume = { passageIndex: number; sentence: number };

export type MaterialSourcePosition = MaterialResume & { step: number; passageId: string; next: (MaterialResume & { passageId: string }) | null };

type MaterialWalkInput = {
  provider: Pick<GenerationProvider, 'readMaterialSentences'>;
  passages: readonly MaterialPassage[];
  resume: MaterialResume;
  need: ThemeAdvanceNeed;
  languages: { learningLanguageTag: string; answerLanguageTag: string };
  step: number;
};

export type GeneralTopicPosition = { step: number; subtopic: string };

export type MaterialGeneralTopic = (need: ThemeAdvanceNeed) => Promise<{ subtopic: string; senses: ThemeSenseCandidate[] }>;

type MaterialAdvanceInput = Omit<MaterialWalkInput, 'resume'> & { resume: MaterialResume | null; generalTopic: MaterialGeneralTopic };

export type MaterialWalk = { senses: ThemeSenseCandidate[]; sourcePosition: MaterialSourcePosition; finished: boolean };

function expressionKey(expression: string) {
  return expression.normalize('NFC').toLocaleLowerCase();
}

export function materialSentences(text: string | null): string[] {
  if (!text) return [];
  return text.split(/(?<=[.!?…])\s+|\n+/u).map((sentence) => sentence.trim()).filter((sentence) => sentence.length > 0);
}

export function parseMaterialThemeSource(source: unknown): MaterialThemeSource | null {
  if (!source || typeof source !== 'object') return null;
  const passages = (source as Record<string, unknown>).passages;
  if (!Array.isArray(passages) || !passages.length) return null;
  const ids = passages.map((passage) => (passage && typeof passage === 'object' ? trimmedText((passage as Record<string, unknown>).id) : ''));
  return ids.every(Boolean) ? { passages: ids.map((id) => ({ id })) } : null;
}

export function materialResumePoint(passages: readonly { id: string }[], position: unknown): MaterialResume | null {
  if (!position || typeof position !== 'object') return null;
  const { passageIndex, next } = position as Record<string, unknown>;
  if (typeof passageIndex !== 'number' || !next || typeof next !== 'object') return null;
  const point = next as Record<string, unknown>;
  if (typeof point.passageIndex !== 'number' || typeof point.sentence !== 'number') return null;
  return point.passageIndex >= 0 && point.passageIndex < passages.length && point.sentence >= 1 ? { passageIndex: point.passageIndex, sentence: point.sentence } : null;
}

export async function walkMaterialSentences({ provider, passages, resume, need, languages, step }: MaterialWalkInput): Promise<MaterialWalk> {
  const taken = new Set(need.avoidExpressions.map(expressionKey));
  const senses: ThemeSenseCandidate[] = [];
  let reached = { passageIndex: resume.passageIndex, sentence: Math.max(resume.sentence - 1, 1) };
  let next: MaterialResume | null = resume;
  for (let walked = 0; next && walked < MAX_MATERIAL_PASSAGES_PER_LESSON && senses.length < need.maxSenses; walked += 1) {
    const passageIndex: number = next.passageIndex;
    const passage: MaterialPassage | undefined = passages[passageIndex];
    if (!passage) {
      next = null;
      break;
    }
    const sentences: string[] = materialSentences(passage.text).slice(next.sentence - 1);
    const offset: number = next.sentence - 1;
    const candidates = sentences.length
      ? await provider.readMaterialSentences({ sentences, ...languages, avoidExpressions: [...need.avoidExpressions, ...senses.map((sense) => sense.expression)] })
      : [];
    const bySentence = new Map((Array.isArray(candidates) ? candidates : []).map((candidate) => [candidate?.sentence, candidate]));
    const previous = passages[passageIndex - 1]?.text ?? '';
    let index = 0;
    for (; index < sentences.length && senses.length < need.maxSenses; index += 1) {
      const text = sentences[index];
      const candidate = bySentence.get(index + 1);
      reached = { passageIndex, sentence: offset + index + 1 };
      const expression = trimmedText(candidate?.expression);
      const expressionTranslation = trimmedText(candidate?.expressionTranslation);
      const translation = trimmedText(candidate?.translation);
      const key = expressionKey(expression);
      if (previous.includes(text) || !expression || !expressionTranslation || !translation || taken.has(key) || !expressionKey(text).includes(key)) continue;
      taken.add(key);
      senses.push({ expression, translation: expressionTranslation, example: text, exampleTranslation: translation });
    }
    next = index < sentences.length ? { passageIndex, sentence: offset + index + 1 } : passageIndex + 1 < passages.length ? { passageIndex: passageIndex + 1, sentence: 1 } : null;
  }
  const reachedPassage = passages[reached.passageIndex] ?? passages[0];
  return {
    senses,
    finished: next === null,
    sourcePosition: {
      step,
      passageIndex: reached.passageIndex,
      passageId: reachedPassage.id,
      sentence: reached.sentence,
      next: next ? { ...next, passageId: passages[next.passageIndex].id } : null,
    },
  };
}

export async function advanceMaterialTheme({ resume, generalTopic, ...walkInput }: MaterialAdvanceInput): Promise<{ senses: ThemeSenseCandidate[]; sourcePosition: MaterialSourcePosition | GeneralTopicPosition }> {
  const { need, step } = walkInput;
  if (!resume) {
    const general = await generalTopic(need);
    return { senses: general.senses, sourcePosition: { step, subtopic: general.subtopic } };
  }
  const walk = await walkMaterialSentences({ ...walkInput, resume });
  if (walk.senses.length >= need.minSenses) return { senses: walk.senses, sourcePosition: walk.sourcePosition };
  if (!walk.finished) throw new ThemeGenerationError(`the covering passages gave too few new words (${walk.senses.length} of ${need.minSenses})`);
  const general = await generalTopic({
    minSenses: need.minSenses - walk.senses.length,
    maxSenses: need.maxSenses - walk.senses.length,
    avoidExpressions: [...need.avoidExpressions, ...walk.senses.map((sense) => sense.expression)],
  });
  return { senses: [...walk.senses, ...general.senses], sourcePosition: { step, subtopic: general.subtopic } };
}
