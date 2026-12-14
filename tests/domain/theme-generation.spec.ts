import { expect, test } from '@playwright/test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  DeterministicGenerationProvider,
  FaultInjectingGenerationProvider,
  GenerationProviderError,
  type ThemeSenseCandidate,
  type ThemeSensesRequest,
} from '../../apps/web/lib/dynamic-lessons/generation';
import { ThemeGenerationError, validateThemePlan, validateThemeSenses } from '../../apps/web/lib/themes/validation';

const sensesRequest: ThemeSensesRequest = {
  description: 'Spanish for travelling',
  name: 'Travel',
  sourceKind: 'general_topic',
  subtopic: 'Airports',
  learningLanguageTag: 'es',
  answerLanguageTag: 'en',
  minSenses: 8,
  maxSenses: 12,
};

function sense(expression: string): ThemeSenseCandidate {
  return { expression, translation: `${expression} meaning`, example: `Una frase con ${expression}.`, exampleTranslation: `A sentence with ${expression}.` };
}

test.describe('deterministic Theme generation', () => {
  test('resolves free text to a general topic plan named after the Theme', async () => {
    const plan = validateThemePlan(await new DeterministicGenerationProvider().planTheme({ description: '  travel around Spain  ', learningLanguageTag: 'es', answerLanguageTag: 'en' }));
    expect(plan.sourceKind).toBe('general_topic');
    expect(plan.name).toBe('Travel around Spain');
    expect(plan.firstSubtopic.length).toBeGreaterThan(0);
    expect(plan.summary.length).toBeGreaterThan(0);
  });

  test('shortens a long description to whole words', async () => {
    const plan = await new DeterministicGenerationProvider().planTheme({ description: 'learning Spanish through the football clubs of the Ruhr valley', learningLanguageTag: 'es', answerLanguageTag: 'en' });
    expect(plan.name).toBe('Learning Spanish through the football clubs of the Ruhr');
  });

  test('generates a valid first Premium Lesson of distinct Senses with Examples that use them', async () => {
    const senses = validateThemeSenses(await new DeterministicGenerationProvider().generateThemeSenses(sensesRequest), sensesRequest);
    expect(senses.length).toBeGreaterThanOrEqual(8);
    expect(senses.length).toBeLessThanOrEqual(12);
    expect(new Set(senses.map((candidate) => candidate.expression.toLowerCase())).size).toBe(senses.length);
    for (const candidate of senses) expect(candidate.example).toContain(candidate.expression);
  });

  test('gives different Themes different words', async () => {
    const provider = new DeterministicGenerationProvider();
    const travel = await provider.generateThemeSenses(sensesRequest);
    const food = await provider.generateThemeSenses({ ...sensesRequest, name: 'Food', subtopic: 'Markets' });
    const travelExpressions = new Set(travel.map((candidate) => candidate.expression));
    expect(food.filter((candidate) => travelExpressions.has(candidate.expression))).toEqual([]);
  });
});

test.describe('Theme generation validation', () => {
  test('rejects fewer Senses than the first Lesson needs', () => {
    expect(() => validateThemeSenses(['uno', 'dos', 'tres'].map(sense), sensesRequest)).toThrow(ThemeGenerationError);
  });

  test('rejects more Senses than the first Lesson allows', () => {
    expect(() => validateThemeSenses(Array.from({ length: 13 }, (_, index) => sense(`palabra${index}`)), sensesRequest)).toThrow(ThemeGenerationError);
  });

  test('rejects a repeated Expression regardless of case', () => {
    const candidates = Array.from({ length: 8 }, (_, index) => sense(`palabra${index}`));
    candidates[7] = sense('PALABRA0');
    expect(() => validateThemeSenses(candidates, sensesRequest)).toThrow(ThemeGenerationError);
  });

  test('rejects a Sense without a Translation or Example', () => {
    const missingTranslation = Array.from({ length: 8 }, (_, index) => sense(`palabra${index}`));
    missingTranslation[0] = { ...missingTranslation[0], translation: '  ' };
    expect(() => validateThemeSenses(missingTranslation, sensesRequest)).toThrow(ThemeGenerationError);
    const missingExample = Array.from({ length: 8 }, (_, index) => sense(`palabra${index}`));
    missingExample[0] = { ...missingExample[0], example: '' };
    expect(() => validateThemeSenses(missingExample, sensesRequest)).toThrow(ThemeGenerationError);
  });

  test('trims every field it accepts', () => {
    const candidates = Array.from({ length: 8 }, (_, index) => ({ ...sense(`palabra${index}`), expression: `  palabra${index} ` }));
    expect(validateThemeSenses(candidates, sensesRequest)[0].expression).toBe('palabra0');
  });

  test('rejects a plan with an unsupported Theme Source kind or no name', () => {
    expect(() => validateThemePlan({ sourceKind: 'music_artist' as 'general_topic', name: 'MADAME', firstSubtopic: 'Voce', summary: 'Songs' })).toThrow(ThemeGenerationError);
    expect(() => validateThemePlan({ sourceKind: 'general_topic', name: ' ', firstSubtopic: 'Airports', summary: 'Travel' })).toThrow(ThemeGenerationError);
  });
});

test.describe('fault injection for Theme generation', () => {
  let tempDir: string;
  let faultFilePath: string;

  test.beforeEach(() => {
    tempDir = mkdtempSync(path.join(tmpdir(), 'lexync-theme-fault-'));
    faultFilePath = path.join(tempDir, 'fault.json');
  });

  test.afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  test('throws the armed provider failure once, then generates normally', async () => {
    writeFileSync(faultFilePath, JSON.stringify({ kind: 'transport' }), 'utf8');
    const provider = new FaultInjectingGenerationProvider(new DeterministicGenerationProvider(), faultFilePath);
    await expect(provider.generateThemeSenses(sensesRequest)).rejects.toBeInstanceOf(GenerationProviderError);
    expect(validateThemeSenses(await provider.generateThemeSenses(sensesRequest), sensesRequest).length).toBeGreaterThanOrEqual(8);
  });

  test('returns too few Senses for an armed too-few fault', async () => {
    writeFileSync(faultFilePath, JSON.stringify({ invalid: 'too-few-questions' }), 'utf8');
    const provider = new FaultInjectingGenerationProvider(new DeterministicGenerationProvider(), faultFilePath);
    const senses = await provider.generateThemeSenses(sensesRequest);
    expect(senses.length).toBe(1);
    expect(() => validateThemeSenses(senses, sensesRequest)).toThrow(ThemeGenerationError);
  });
});
