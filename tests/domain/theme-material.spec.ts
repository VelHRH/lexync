import { expect, test } from '@playwright/test';
import type { MaterialSentenceCandidate, MaterialSentencesRequest } from '../../apps/web/lib/dynamic-lessons/generation';
import { advanceMaterialTheme, materialResumePoint, walkMaterialSentences, type MaterialPassage } from '../../apps/web/lib/themes/material';

const languages = { learningLanguageTag: 'es', answerLanguageTag: 'en' };

const passages: MaterialPassage[] = [
  { id: 'p-1', text: 'El ciclo del agua empieza en el mar. El sol calienta el agua. La lluvia cae en la montaña.' },
  { id: 'p-2', text: 'Los ríos llevan el agua al valle. Las plantas beben del suelo.' },
];

function word(sentence: number, expression: string): MaterialSentenceCandidate {
  return { sentence, translation: `sentence ${sentence} (en)`, expression, expressionTranslation: `${expression} (en)` };
}

function sentencesProvider(words: Record<string, MaterialSentenceCandidate[]>) {
  const requests: MaterialSentencesRequest[] = [];
  return {
    requests,
    provider: {
      async readMaterialSentences(request: MaterialSentencesRequest) {
        requests.push(request);
        return words[request.sentences[0]] ?? [];
      },
    },
  };
}

const firstWords = {
  'El ciclo del agua empieza en el mar.': [word(1, 'ciclo'), word(2, 'calienta'), word(3, 'lluvia')],
  'Los ríos llevan el agua al valle.': [word(1, 'ríos'), word(2, 'plantas')],
};

test.describe('walking the sentences of a Learning Material Theme', () => {
  test('takes one new word from each sentence in source order, with the sentence as its Example and its translation as the Example Translation', async () => {
    const { provider, requests } = sentencesProvider(firstWords);
    const walk = await walkMaterialSentences({ provider, passages, resume: { passageIndex: 0, sentence: 1 }, need: { minSenses: 1, maxSenses: 12, avoidExpressions: [] }, languages, step: 1 });
    expect(walk.senses.map((sense) => [sense.expression, sense.example])).toEqual([
      ['ciclo', 'El ciclo del agua empieza en el mar.'],
      ['calienta', 'El sol calienta el agua.'],
      ['lluvia', 'La lluvia cae en la montaña.'],
      ['ríos', 'Los ríos llevan el agua al valle.'],
      ['plantas', 'Las plantas beben del suelo.'],
    ]);
    expect(walk.senses[0]).toEqual({ expression: 'ciclo', translation: 'ciclo (en)', example: 'El ciclo del agua empieza en el mar.', exampleTranslation: 'sentence 1 (en)' });
    expect(requests[0].sentences).toEqual(['El ciclo del agua empieza en el mar.', 'El sol calienta el agua.', 'La lluvia cae en la montaña.']);
    expect(walk.finished).toBe(true);
    expect(walk.sourcePosition).toEqual({ step: 1, passageIndex: 1, passageId: 'p-2', sentence: 2, next: null });
  });

  test('skips a sentence whose word is already known or does not appear in it', async () => {
    const { provider } = sentencesProvider({ 'El ciclo del agua empieza en el mar.': [word(1, 'Ciclo'), word(2, 'nube'), word(3, 'lluvia')] });
    const walk = await walkMaterialSentences({ provider, passages: [passages[0]], resume: { passageIndex: 0, sentence: 1 }, need: { minSenses: 1, maxSenses: 12, avoidExpressions: ['ciclo'] }, languages, step: 1 });
    expect(walk.senses.map((sense) => sense.expression)).toEqual(['lluvia']);
  });

  test('stops at the maximum and records the sentence reached and the one to resume from', async () => {
    const { provider } = sentencesProvider(firstWords);
    const walk = await walkMaterialSentences({ provider, passages, resume: { passageIndex: 0, sentence: 1 }, need: { minSenses: 1, maxSenses: 2, avoidExpressions: [] }, languages, step: 2 });
    expect(walk.senses.map((sense) => sense.expression)).toEqual(['ciclo', 'calienta']);
    expect(walk.finished).toBe(false);
    expect(walk.sourcePosition).toEqual({ step: 2, passageIndex: 0, passageId: 'p-1', sentence: 2, next: { passageIndex: 0, passageId: 'p-1', sentence: 3 } });
  });

  test('resumes from the next sentence and never asks for a sentence already walked', async () => {
    const { provider, requests } = sentencesProvider({ 'La lluvia cae en la montaña.': [word(1, 'lluvia')], ...firstWords });
    const walk = await walkMaterialSentences({ provider, passages, resume: { passageIndex: 0, sentence: 3 }, need: { minSenses: 1, maxSenses: 2, avoidExpressions: [] }, languages, step: 3 });
    expect(requests[0].sentences).toEqual(['La lluvia cae en la montaña.']);
    expect(walk.senses.map((sense) => sense.example)).toEqual(['La lluvia cae en la montaña.', 'Los ríos llevan el agua al valle.']);
  });

  test('never walks a sentence again where a passage overlaps the one before it', async () => {
    const overlapping = [passages[0], { id: 'p-3', text: 'La lluvia cae en la montaña. Los ríos llevan el agua al valle.' }];
    const { provider } = sentencesProvider({ ...firstWords, 'La lluvia cae en la montaña.': [word(1, 'montaña'), word(2, 'ríos')] });
    const walk = await walkMaterialSentences({ provider, passages: overlapping, resume: { passageIndex: 0, sentence: 1 }, need: { minSenses: 1, maxSenses: 12, avoidExpressions: [] }, languages, step: 1 });
    expect(walk.senses.map((sense) => sense.example)).toEqual(['El ciclo del agua empieza en el mar.', 'El sol calienta el agua.', 'La lluvia cae en la montaña.', 'Los ríos llevan el agua al valle.']);
  });

  test('passes over a passage that is no longer available', async () => {
    const { provider } = sentencesProvider(firstWords);
    const walk = await walkMaterialSentences({ provider, passages: [{ id: 'gone', text: null }, passages[1]], resume: { passageIndex: 0, sentence: 1 }, need: { minSenses: 1, maxSenses: 12, avoidExpressions: [] }, languages, step: 1 });
    expect(walk.senses.map((sense) => sense.expression)).toEqual(['ríos', 'plantas']);
  });

  test('resumes from the recorded next sentence, or reports that the passages ran out', () => {
    expect(materialResumePoint(passages, { step: 1, passageIndex: 0, passageId: 'p-1', sentence: 2, next: { passageIndex: 0, passageId: 'p-1', sentence: 3 } })).toEqual({ passageIndex: 0, sentence: 3 });
    expect(materialResumePoint(passages, { step: 1, passageIndex: 1, passageId: 'p-2', sentence: 2, next: null })).toBeNull();
    expect(materialResumePoint(passages, { step: 4, subtopic: 'Water: part 4' })).toBeNull();
  });

  const generalTopic = (subtopic: string) => {
    const needs: { minSenses: number; maxSenses: number; avoidExpressions: readonly string[] }[] = [];
    return {
      needs,
      generalTopic: async (need: { minSenses: number; maxSenses: number; avoidExpressions: readonly string[] }) => {
        needs.push(need);
        return { subtopic, senses: Array.from({ length: need.minSenses }, (_, index) => ({ expression: `palabra${index}`, translation: `word ${index}`, example: `Una palabra${index}.`, exampleTranslation: `A word ${index}.` })) };
      },
    };
  };

  test('keeps to the covering passages while they give enough new words', async () => {
    const { provider } = sentencesProvider(firstWords);
    const general = generalTopic('El agua en casa');
    const advanced = await advanceMaterialTheme({ provider, passages, resume: { passageIndex: 0, sentence: 1 }, need: { minSenses: 2, maxSenses: 3, avoidExpressions: [] }, languages, step: 1, generalTopic: general.generalTopic });
    expect(advanced.senses.map((sense) => sense.expression)).toEqual(['ciclo', 'calienta', 'lluvia']);
    expect(advanced.sourcePosition).toEqual({ step: 1, passageIndex: 0, passageId: 'p-1', sentence: 3, next: { passageIndex: 1, passageId: 'p-2', sentence: 1 } });
    expect(general.needs).toEqual([]);
  });

  test('continues as a general topic for the words still missing once the covering passages run out', async () => {
    const { provider } = sentencesProvider(firstWords);
    const general = generalTopic('El agua en casa');
    const advanced = await advanceMaterialTheme({ provider, passages, resume: { passageIndex: 0, sentence: 1 }, need: { minSenses: 8, maxSenses: 12, avoidExpressions: ['casa'] }, languages, step: 1, generalTopic: general.generalTopic });
    expect(advanced.senses.map((sense) => sense.expression)).toEqual(['ciclo', 'calienta', 'lluvia', 'ríos', 'plantas', 'palabra0', 'palabra1', 'palabra2']);
    expect(general.needs).toEqual([{ minSenses: 3, maxSenses: 7, avoidExpressions: ['casa', 'ciclo', 'calienta', 'lluvia', 'ríos', 'plantas'] }]);
    expect(advanced.sourcePosition).toEqual({ step: 1, subtopic: 'El agua en casa' });
  });

  test('takes every new word from the general topic after the covering passages ran out', async () => {
    const { provider, requests } = sentencesProvider(firstWords);
    const general = generalTopic('El agua en el campo');
    const advanced = await advanceMaterialTheme({ provider, passages, resume: null, need: { minSenses: 3, maxSenses: 4, avoidExpressions: [] }, languages, step: 5, generalTopic: general.generalTopic });
    expect(requests).toEqual([]);
    expect(advanced.senses).toHaveLength(3);
    expect(advanced.sourcePosition).toEqual({ step: 5, subtopic: 'El agua en el campo' });
  });

  test('fails rather than skip ahead when passages remain but gave too few new words', async () => {
    const { provider } = sentencesProvider({});
    const general = generalTopic('El agua en casa');
    const many = Array.from({ length: 6 }, (_, index) => ({ id: `p-${index}`, text: 'Sin palabras.' }));
    await expect(advanceMaterialTheme({ provider, passages: many, resume: { passageIndex: 0, sentence: 1 }, need: { minSenses: 1, maxSenses: 4, avoidExpressions: [] }, languages, step: 2, generalTopic: general.generalTopic })).rejects.toThrow('too few new words');
    expect(general.needs).toEqual([]);
  });
});
