import { expect, test } from '@playwright/test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  DeterministicGenerationProvider,
  FaultInjectingGenerationProvider,
  GenerationProviderError,
  type ThemeSenseCandidate,
  type ThemeTopUpRequest,
} from '../../apps/web/lib/dynamic-lessons/generation';
import { ThemeGenerationError, validateThemeTopUp } from '../../apps/web/lib/themes/validation';

const topUpRequest: ThemeTopUpRequest = {
  description: 'Spanish for travelling',
  name: 'Travel',
  sourceKind: 'general_topic',
  previousSubtopic: 'Airports',
  step: 2,
  learningLanguageTag: 'es',
  answerLanguageTag: 'en',
  minSenses: 3,
  maxSenses: 4,
  avoidExpressions: [],
};

function sense(expression: string): ThemeSenseCandidate {
  return { expression, translation: `${expression} meaning`, example: `Una frase con ${expression}.`, exampleTranslation: `A sentence with ${expression}.` };
}

test.describe('deterministic Theme top-up', () => {
  test('moves to a new subtopic with three to four new Senses', async () => {
    const topUp = validateThemeTopUp(await new DeterministicGenerationProvider().generateThemeTopUp(topUpRequest), topUpRequest);
    expect(topUp.subtopic).not.toBe('Airports');
    expect(topUp.subtopic.length).toBeGreaterThan(0);
    expect(topUp.senses.length).toBeGreaterThanOrEqual(3);
    expect(topUp.senses.length).toBeLessThanOrEqual(4);
    for (const candidate of topUp.senses) expect(candidate.example).toContain(candidate.expression);
  });

  test('never proposes an avoided Expression', async () => {
    const provider = new DeterministicGenerationProvider();
    const first = await provider.generateThemeTopUp(topUpRequest);
    const avoided = first.senses.map((candidate) => candidate.expression);
    const second = await provider.generateThemeTopUp({ ...topUpRequest, avoidExpressions: avoided });
    expect(second.senses.filter((candidate) => avoided.includes(candidate.expression))).toEqual([]);
    expect(second.senses.length).toBeGreaterThanOrEqual(3);
  });

  test('advances to a different subtopic on every step', async () => {
    const provider = new DeterministicGenerationProvider();
    const second = await provider.generateThemeTopUp(topUpRequest);
    const third = await provider.generateThemeTopUp({ ...topUpRequest, previousSubtopic: second.subtopic, step: 3 });
    expect(third.subtopic).not.toBe(second.subtopic);
  });
});

test.describe('Theme top-up validation', () => {
  test('drops avoided Expressions regardless of case and keeps the rest', () => {
    const topUp = validateThemeTopUp(
      { subtopic: 'Hotels', senses: ['Maleta', 'hotel', 'cama', 'llave'].map(sense) },
      { ...topUpRequest, avoidExpressions: ['maleta'] },
    );
    expect(topUp.senses.map((candidate) => candidate.expression)).toEqual(['hotel', 'cama', 'llave']);
  });

  test('rejects a top-up left with too few new Senses after avoidance', () => {
    expect(() => validateThemeTopUp(
      { subtopic: 'Hotels', senses: ['maleta', 'hotel', 'cama'].map(sense) },
      { ...topUpRequest, avoidExpressions: ['maleta'] },
    )).toThrow(ThemeGenerationError);
  });

  test('keeps no more Senses than the top-up allows', () => {
    const topUp = validateThemeTopUp({ subtopic: 'Hotels', senses: ['hotel', 'cama', 'llave', 'toalla', 'ducha', 'piscina'].map(sense) }, topUpRequest);
    expect(topUp.senses.length).toBe(4);
  });

  test('rejects a top-up without a subtopic', () => {
    expect(() => validateThemeTopUp({ subtopic: '  ', senses: ['hotel', 'cama', 'llave'].map(sense) }, topUpRequest)).toThrow(ThemeGenerationError);
  });
});

test.describe('fault injection for Theme top-up', () => {
  let tempDir: string;
  let faultFilePath: string;

  test.beforeEach(() => {
    tempDir = mkdtempSync(path.join(tmpdir(), 'lexync-theme-top-up-fault-'));
    faultFilePath = path.join(tempDir, 'fault.json');
  });

  test.afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  test('throws the armed provider failure once, then tops up normally', async () => {
    writeFileSync(faultFilePath, JSON.stringify({ kind: 'transport' }), 'utf8');
    const provider = new FaultInjectingGenerationProvider(new DeterministicGenerationProvider(), faultFilePath);
    await expect(provider.generateThemeTopUp(topUpRequest)).rejects.toBeInstanceOf(GenerationProviderError);
    expect(validateThemeTopUp(await provider.generateThemeTopUp(topUpRequest), topUpRequest).senses.length).toBeGreaterThanOrEqual(3);
  });
});
