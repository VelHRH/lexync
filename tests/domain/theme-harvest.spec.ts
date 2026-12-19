import { expect, test } from '@playwright/test';
import { DeterministicGenerationProvider, type ThemeSenseCandidate } from '../../apps/web/lib/dynamic-lessons/generation';
import { prepareThemeTopUp, type ThemeAdvance, type ThemeTopUpPlan } from '../../apps/web/lib/themes/top-up';
import { validateHarvestedSenses, validateThemeExamples } from '../../apps/web/lib/themes/validation';

const languages = { learningLanguageTag: 'es', answerLanguageTag: 'en' };

function plan(overrides: Partial<ThemeTopUpPlan> = {}): ThemeTopUpPlan {
  return {
    name: 'Travel',
    description: 'Spanish for travelling',
    sourceKind: 'general_topic',
    sourcePosition: { subtopic: 'Airports', step: 1 },
    newSenseMinimum: 3,
    newSenseMaximum: 4,
    avoidExpressions: ['maleta', 'vuelo'],
    shownExamples: [],
    sensesNeedingExamples: [],
    ...overrides,
  };
}

function advanceTo(subtopic: string, expressions: string[]) {
  const calls: { minSenses: number; maxSenses: number; avoidExpressions: readonly string[] }[] = [];
  const advance: ThemeAdvance = async (need) => {
    calls.push(need);
    const senses: ThemeSenseCandidate[] = expressions.slice(0, need.maxSenses).map((expression) => ({
      expression,
      translation: `${expression} meaning`,
      example: `${subtopic}: ${expression}.`,
      exampleTranslation: `${subtopic}: ${expression} meaning.`,
    }));
    return { sourcePosition: { subtopic, step: 2 }, senses };
  };
  return { advance, calls };
}

test.describe('Theme top-up grows from Examples already shown', () => {
  test('takes new words from shown Examples and keeps the Source Position', async () => {
    const { advance, calls } = advanceTo('Hotels', ['hotel', 'cama', 'llave']);
    const topUp = await prepareThemeTopUp({
      provider: new DeterministicGenerationProvider(),
      plan: plan({ shownExamples: ['La maleta pesa mucho.', 'El vuelo sale tarde hoy.'] }),
      languages,
      advance,
    });

    expect(calls).toEqual([]);
    expect(topUp.sourcePosition).toEqual({ subtopic: 'Airports', step: 1 });
    const expressions = topUp.senses.map((sense) => sense.expression);
    expect(expressions.length).toBeGreaterThanOrEqual(3);
    expect(expressions.length).toBeLessThanOrEqual(4);
    for (const expression of expressions) {
      expect(['La maleta pesa mucho.', 'El vuelo sale tarde hoy.'].some((example) => example.toLocaleLowerCase().includes(expression.toLocaleLowerCase()))).toBe(true);
    }
    expect(expressions).not.toContain('maleta');
    expect(expressions).not.toContain('vuelo');
  });

  test('advances the Source Position when no shown word fits', async () => {
    const { advance, calls } = advanceTo('Hotels', ['hotel', 'cama', 'llave']);
    const topUp = await prepareThemeTopUp({
      provider: new DeterministicGenerationProvider(),
      plan: plan({ shownExamples: ['Maleta, vuelo.'] }),
      languages,
      advance,
    });

    expect(calls).toHaveLength(1);
    expect(topUp.sourcePosition).toEqual({ subtopic: 'Hotels', step: 2 });
    expect(topUp.senses.map((sense) => sense.expression)).toEqual(['hotel', 'cama', 'llave']);
  });

  test('advances for the remainder when too few shown words fit', async () => {
    const { advance, calls } = advanceTo('Hotels', ['hotel', 'cama', 'llave']);
    const topUp = await prepareThemeTopUp({
      provider: new DeterministicGenerationProvider(),
      plan: plan({ shownExamples: ['Maleta, vuelo, aduana.'] }),
      languages,
      advance,
    });

    expect(calls).toEqual([{ minSenses: 2, maxSenses: 3, avoidExpressions: ['maleta', 'vuelo', 'aduana'] }]);
    expect(topUp.sourcePosition).toEqual({ subtopic: 'Hotels', step: 2 });
    expect(topUp.senses.map((sense) => sense.expression)).toEqual(['aduana', 'hotel', 'cama', 'llave']);
  });
});

test.describe('Theme top-up gives paused Senses a new Example', () => {
  test('writes one new Example for each Sense whose Examples are all paused', async () => {
    const { advance } = advanceTo('Hotels', ['hotel', 'cama', 'llave']);
    const sensesNeedingExamples = [
      { senseId: 'sense-maleta', expression: 'maleta', translation: 'suitcase', examples: ['Busco maleta aquí.'] },
      { senseId: 'sense-vuelo', expression: 'vuelo', translation: 'flight', examples: ['Busco vuelo aquí.', 'El vuelo sale.'] },
    ];
    const topUp = await prepareThemeTopUp({
      provider: new DeterministicGenerationProvider(),
      plan: plan({ sensesNeedingExamples }),
      languages,
      advance,
    });

    expect(topUp.examples.map((example) => example.senseId)).toEqual(['sense-maleta', 'sense-vuelo']);
    for (const [index, example] of topUp.examples.entries()) {
      const sense = sensesNeedingExamples[index];
      expect(example.example).toContain(sense.expression);
      expect(sense.examples).not.toContain(example.example);
      expect(example.exampleTranslation.length).toBeGreaterThan(0);
    }
  });

  test('asks for no Examples when every due Sense has an unpaused one', async () => {
    const { advance } = advanceTo('Hotels', ['hotel', 'cama', 'llave']);
    const topUp = await prepareThemeTopUp({ provider: new DeterministicGenerationProvider(), plan: plan(), languages, advance });
    expect(topUp.examples).toEqual([]);
  });
});

test.describe('Theme harvest and Example validation', () => {
  test('drops harvested words that are not in a shown Example or already known', () => {
    const shownExamples = ['La maleta pesa mucho.'];
    const senses = validateHarvestedSenses(
      ['pesa', 'maleta', 'playa', 'mucho', 'Pesa'].map((expression) => ({ expression, translation: `${expression} meaning`, example: `Con ${expression}.`, exampleTranslation: 'With it.' })),
      { shownExamples, maxSenses: 4, avoidExpressions: ['maleta'] },
    );
    expect(senses.map((sense) => sense.expression)).toEqual(['pesa', 'mucho']);
  });

  test('drops new Examples that repeat a paused one, miss the Expression or name an unknown Sense', () => {
    const examples = validateThemeExamples(
      [
        { senseId: 'a', example: 'Busco maleta aquí.', exampleTranslation: 'x' },
        { senseId: 'a', example: 'Sin la palabra.', exampleTranslation: 'x' },
        { senseId: 'z', example: 'Una maleta nueva.', exampleTranslation: 'x' },
        { senseId: 'a', example: 'Una maleta nueva.', exampleTranslation: 'A new suitcase.' },
        { senseId: 'a', example: 'Otra maleta más.', exampleTranslation: 'x' },
      ],
      { senses: [{ senseId: 'a', expression: 'maleta', translation: 'suitcase', examples: ['Busco maleta aquí.'] }] },
    );
    expect(examples).toEqual([{ senseId: 'a', example: 'Una maleta nueva.', exampleTranslation: 'A new suitcase.' }]);
  });
});
