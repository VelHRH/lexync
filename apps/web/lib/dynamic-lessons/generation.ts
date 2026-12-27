import { GoogleGenAI } from '@google/genai';
import { ChatGoogleGenerativeAI } from '@langchain/google-genai';
import { buildClozePrompt, languageName } from '@lexync/domain';
import { readFileSync, rmSync } from 'node:fs';

export const GEMINI_GENERATION_MODEL = 'gemini-3.5-flash-lite';

export type DynamicLessonQuestionCandidate = {
  questionType: 'translation' | 'cloze';
  direction: 'recognition' | 'recall' | null;
  answerLanguageTag: string | null;
  prompt: string;
  choices: string[];
  correctAnswer: string;
  supportingPassageIds: string[];
};

export type DynamicLessonGenerationRequest = {
  practiceRequest: string;
  learningLanguageTag: string;
  answerLanguageTag: string;
  minQuestions: number;
  maxQuestions: number;
  passages: readonly { id: string; text: string }[];
};

export type WebDynamicLessonGenerationRequest = Omit<DynamicLessonGenerationRequest, 'passages'>;

export type ThemeSourceKind = 'general_topic' | 'music_artist' | 'learning_material';

export type ThemePlanRequest = {
  description: string;
  learningLanguageTag: string;
  answerLanguageTag: string;
};

export type ThemePlanCandidate = {
  sourceKind: ThemeSourceKind;
  name: string;
  firstSubtopic: string;
  summary: string;
  artistName?: string;
};

export type ThemeSensesRequest = {
  description: string;
  name: string;
  sourceKind: ThemeSourceKind;
  subtopic: string;
  learningLanguageTag: string;
  answerLanguageTag: string;
  minSenses: number;
  maxSenses: number;
  avoidExpressions?: readonly string[];
};

export type ThemeSenseCandidate = {
  expression: string;
  translation: string;
  example: string;
  exampleTranslation: string;
  song?: string;
};

export type ThemeTopUpRequest = {
  description: string;
  name: string;
  sourceKind: ThemeSourceKind;
  previousSubtopic: string;
  step: number;
  learningLanguageTag: string;
  answerLanguageTag: string;
  minSenses: number;
  maxSenses: number;
  avoidExpressions: readonly string[];
};

export type ThemeTopUpCandidate = {
  subtopic: string;
  senses: ThemeSenseCandidate[];
};

export type SimilarArtistRequest = {
  artistName: string;
  excludeArtists: readonly string[];
  learningLanguageTag: string;
};

export type SimilarArtistCandidate = {
  artistName: string;
};

export type SongLyricsRequest = {
  artist: string;
  track: string;
  album: string;
  learningLanguageTag: string;
  answerLanguageTag: string;
  avoidExpressions: readonly string[];
};

export type SongLyricLineCandidate = {
  text: string;
  translation: string;
  expression: string;
  expressionTranslation: string;
};

export type SongLyricsCandidate = {
  sources: string[];
  lines: SongLyricLineCandidate[];
};

export type MaterialCoverageRequest = {
  description: string;
  learningLanguageTag: string;
  passages: readonly { id: string; text: string }[];
};

export type MaterialCoverageCandidate = {
  coveringPassageIds: string[];
};

export type MaterialSentencesRequest = {
  sentences: readonly string[];
  learningLanguageTag: string;
  answerLanguageTag: string;
  avoidExpressions: readonly string[];
};

export type MaterialSentenceCandidate = {
  sentence: number;
  translation: string;
  expression: string;
  expressionTranslation: string;
};

export type ThemeHarvestRequest = {
  description: string;
  name: string;
  sourceKind: ThemeSourceKind;
  shownExamples: readonly string[];
  learningLanguageTag: string;
  answerLanguageTag: string;
  maxSenses: number;
  avoidExpressions: readonly string[];
};

export type ThemeExampleSense = {
  senseId: string;
  expression: string;
  translation: string;
  examples: readonly string[];
};

export type ThemeExamplesRequest = {
  description: string;
  name: string;
  sourceKind: ThemeSourceKind;
  learningLanguageTag: string;
  answerLanguageTag: string;
  senses: readonly ThemeExampleSense[];
};

export type ThemeExampleCandidate = {
  senseId: string;
  example: string;
  exampleTranslation: string;
};

export type GenerationProvider = {
  readonly model: string;
  generateLessonQuestions(request: DynamicLessonGenerationRequest): Promise<DynamicLessonQuestionCandidate[]>;
  generateWebLessonQuestions(request: WebDynamicLessonGenerationRequest): Promise<DynamicLessonQuestionCandidate[]>;
  planTheme(request: ThemePlanRequest): Promise<ThemePlanCandidate>;
  generateThemeSenses(request: ThemeSensesRequest): Promise<ThemeSenseCandidate[]>;
  generateThemeTopUp(request: ThemeTopUpRequest): Promise<ThemeTopUpCandidate>;
  harvestThemeSenses(request: ThemeHarvestRequest): Promise<ThemeSenseCandidate[]>;
  generateThemeExamples(request: ThemeExamplesRequest): Promise<ThemeExampleCandidate[]>;
  proposeSimilarArtist(request: SimilarArtistRequest): Promise<SimilarArtistCandidate>;
  findSongLyrics(request: SongLyricsRequest): Promise<SongLyricsCandidate>;
  findCoveringPassages(request: MaterialCoverageRequest): Promise<MaterialCoverageCandidate>;
  readMaterialSentences(request: MaterialSentencesRequest): Promise<MaterialSentenceCandidate[]>;
};

export type GenerationFailureKind = 'timeout' | 'quota' | 'transport' | 'provider' | 'invalid_output';

export class GenerationProviderError extends Error {
  readonly kind: GenerationFailureKind;

  constructor(kind: GenerationFailureKind, message: string, options?: ErrorOptions) {
    super(message, options);
    this.kind = kind;
  }
}

function matchFailureSignals(error: unknown): GenerationFailureKind | null {
  if (!error || typeof error !== 'object') return null;
  const err = error as { name?: unknown; message?: unknown; code?: unknown; status?: unknown; statusCode?: unknown };
  const name = typeof err.name === 'string' ? err.name : '';
  const message = typeof err.message === 'string' ? err.message : '';
  const code = typeof err.code === 'string' ? err.code : '';
  const status = typeof err.status === 'number' ? err.status : (typeof err.statusCode === 'number' ? err.statusCode : null);

  if (name === 'AbortError' || name === 'TimeoutError' || code === 'ETIMEDOUT' || code === 'ESOCKETTIMEDOUT' || status === 504 || /timed?\s?out|deadline exceeded/i.test(message)) return 'timeout';
  if (status === 429 || /quota|rate ?limit|resource[_ ]exhausted|too many requests/i.test(message)) return 'quota';
  if (['ECONNRESET', 'ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EPIPE'].includes(code) || /fetch failed|socket hang up|network|unavailable|connection/i.test(message) || (typeof status === 'number' && status >= 500)) return 'transport';
  return null;
}

export function classifyGenerationFailure(error: unknown): GenerationFailureKind {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current; depth += 1) {
    if (current instanceof GenerationProviderError) return current.kind;
    const matched = matchFailureSignals(current);
    if (matched) return matched;
    current = current instanceof Error ? current.cause : undefined;
  }
  return 'provider';
}

type TokenCandidate = {
  token: string;
  passageId: string;
};

const TOKEN_MIN_LENGTH = 3;
const COVERAGE_WORD_MIN_LENGTH = 5;

function splitSentences(text: string): string[] {
  return text.split(/(?<=[.!?])\s+/).map((sentence) => sentence.trim()).filter((sentence) => sentence.length > 0);
}

function collectTokenCandidates(passages: readonly { id: string; text: string }[]): TokenCandidate[] {
  const seen = new Set<string>();
  const candidates: TokenCandidate[] = [];
  for (const passage of passages) {
    const words = passage.text.split(/[^\p{L}\p{N}]+/u).filter((word) => word.length >= TOKEN_MIN_LENGTH);
    for (const word of words) {
      const key = word.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      candidates.push({ token: word, passageId: passage.id });
    }
  }
  return candidates;
}

function requestWords(text: string): string[] {
  return text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((word) => word.length >= COVERAGE_WORD_MIN_LENGTH);
}

function passagesCoverRequest(request: DynamicLessonGenerationRequest): boolean {
  const passageWords = new Set(request.passages.flatMap((passage) => requestWords(passage.text)));
  return requestWords(request.practiceRequest).some((word) => passageWords.has(word));
}

function findClozeSentence(token: string, passage: { id: string; text: string } | undefined): string | null {
  if (!passage) return null;
  for (const sentence of splitSentences(passage.text)) {
    if (buildClozePrompt(sentence, token)) return sentence;
  }
  return null;
}

function pickDistractors(tokens: TokenCandidate[], correctIndex: number): [string, string] {
  if (tokens.length < 3) throw new Error('Learning Materials do not contain enough distinct vocabulary to build a Lesson.');
  const first = tokens[(correctIndex + 1) % tokens.length].token;
  const second = tokens[(correctIndex + 2) % tokens.length].token;
  return [first, second];
}

const THEME_PLAN_NAME_TARGET_LENGTH = 60;
const DETERMINISTIC_THEME_SENSE_COUNT = 10;
const DETERMINISTIC_SYLLABLES = ['ba', 'ce', 'di', 'fo', 'gu', 'la', 'me', 'ni', 'po', 'ru', 'sa', 'te', 'vi', 'zo'];

function deterministicThemeName(description: string): string {
  const collapsed = description.trim().replace(/\s+/g, ' ');
  const words = collapsed.split(' ');
  let name = words[0].slice(0, THEME_PLAN_NAME_TARGET_LENGTH);
  for (const word of words.slice(1)) {
    if (name.length + 1 + word.length > THEME_PLAN_NAME_TARGET_LENGTH) break;
    name = `${name} ${word}`;
  }
  return name.charAt(0).toLocaleUpperCase() + name.slice(1);
}

const DETERMINISTIC_MUSIC_REQUEST = /\bsongs?\s+(?:of|by)\s+(.+)$/i;

function seedFrom(value: string): number {
  let hash = 2166136261;
  for (const character of value) {
    hash ^= character.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash;
}

function deterministicThemeWords(seedText: string, count: number): string[] {
  const words = new Set<string>();
  let state = seedFrom(seedText);
  while (words.size < count) {
    let word = '';
    for (let syllable = 0; syllable < 4; syllable += 1) {
      state = Math.imul(state ^ (state >>> 15), 2246822519) >>> 0;
      word += DETERMINISTIC_SYLLABLES[state % DETERMINISTIC_SYLLABLES.length];
    }
    words.add(word);
  }
  return [...words];
}

const DETERMINISTIC_LYRIC_LINES = 16;
const DETERMINISTIC_LYRIC_REPEAT = 4;

export class DeterministicGenerationProvider implements GenerationProvider {
  readonly model = 'lexync-deterministic-generation-v1';

  async generateLessonQuestions(request: DynamicLessonGenerationRequest): Promise<DynamicLessonQuestionCandidate[]> {
    if (!passagesCoverRequest(request)) return [];
    const tokens = collectTokenCandidates(request.passages);
    const passagesById = new Map(request.passages.map((passage) => [passage.id, passage]));
    const usedTokenKeys = new Set<string>();
    const usedPrompts = new Set<string>();
    const questions: DynamicLessonQuestionCandidate[] = [];
    let translationCount = 0;

    for (let ordinal = 0; ordinal < request.minQuestions; ordinal += 1) {
      const wantsCloze = ordinal % 2 === 0;
      let placed = false;

      for (let index = 0; index < tokens.length && !placed; index += 1) {
        const candidate = tokens[index];
        const tokenKey = candidate.token.toLowerCase();
        if (usedTokenKeys.has(tokenKey)) continue;

        if (wantsCloze) {
          const sentence = findClozeSentence(candidate.token, passagesById.get(candidate.passageId));
          if (!sentence) continue;
          const prompt = buildClozePrompt(sentence, candidate.token);
          if (!prompt || usedPrompts.has(prompt)) continue;
          const [firstDistractor, secondDistractor] = pickDistractors(tokens, index);
          usedTokenKeys.add(tokenKey);
          usedPrompts.add(prompt);
          questions.push({
            questionType: 'cloze',
            direction: null,
            answerLanguageTag: null,
            prompt,
            choices: [candidate.token, firstDistractor, secondDistractor],
            correctAnswer: candidate.token,
            supportingPassageIds: [candidate.passageId],
          });
          placed = true;
        } else {
          const prompt = `Translate "${candidate.token}".`;
          if (usedPrompts.has(prompt)) continue;
          const [firstDistractor, secondDistractor] = pickDistractors(tokens, index);
          usedTokenKeys.add(tokenKey);
          usedPrompts.add(prompt);
          questions.push({
            questionType: 'translation',
            direction: translationCount % 2 === 0 ? 'recognition' : 'recall',
            answerLanguageTag: request.answerLanguageTag,
            prompt,
            choices: [candidate.token, firstDistractor, secondDistractor],
            correctAnswer: candidate.token,
            supportingPassageIds: [candidate.passageId],
          });
          translationCount += 1;
          placed = true;
        }
      }

      if (!placed) throw new Error('Learning Materials do not contain enough distinct material to build a Lesson.');
    }

    return questions;
  }

  async generateWebLessonQuestions(request: WebDynamicLessonGenerationRequest): Promise<DynamicLessonQuestionCandidate[]> {
    const words = deterministicThemeWords(request.practiceRequest, request.minQuestions + 2);
    return Array.from({ length: request.minQuestions }, (_, index) => ({
      questionType: 'translation' as const,
      direction: 'recognition' as const,
      answerLanguageTag: request.answerLanguageTag,
      prompt: `Translate "${words[index]}".`,
      choices: [words[index], words[index + 1], words[index + 2]],
      correctAnswer: words[index],
      supportingPassageIds: [],
    }));
  }

  async planTheme(request: ThemePlanRequest): Promise<ThemePlanCandidate> {
    const artistName = DETERMINISTIC_MUSIC_REQUEST.exec(request.description.trim())?.[1]?.trim();
    if (artistName) {
      return { sourceKind: 'music_artist', name: artistName, artistName, firstSubtopic: `${artistName}: first songs`, summary: `A Theme through the songs of ${artistName}, from the oldest release on.` };
    }
    const name = deterministicThemeName(request.description);
    const firstSubtopic = `${name}: first steps`;
    return { sourceKind: 'general_topic', name, firstSubtopic, summary: `A general topic Theme about ${name}, starting with ${firstSubtopic}.` };
  }

  async generateThemeSenses(request: ThemeSensesRequest): Promise<ThemeSenseCandidate[]> {
    const count = Math.max(request.minSenses, Math.min(request.maxSenses, DETERMINISTIC_THEME_SENSE_COUNT));
    const avoided = new Set((request.avoidExpressions ?? []).map((expression) => expression.normalize('NFC').toLocaleLowerCase()));
    const label = request.subtopic;
    return deterministicThemeWords(`${request.name}|${label}`, count + avoided.size)
      .filter((expression) => !avoided.has(expression))
      .slice(0, count)
      .map((expression) => ({
        expression,
        translation: `${expression} (${request.answerLanguageTag})`,
        example: `${label}: ${expression}.`,
        exampleTranslation: `${label}: ${expression} (${request.answerLanguageTag}).`,
      }));
  }

  async generateThemeTopUp(request: ThemeTopUpRequest): Promise<ThemeTopUpCandidate> {
    const subtopic = `${request.name}: part ${request.step}`;
    const avoided = new Set(request.avoidExpressions.map((expression) => expression.normalize('NFC').toLocaleLowerCase()));
    const expressions = deterministicThemeWords(`${request.name}|${subtopic}`, request.maxSenses + avoided.size)
      .filter((expression) => !avoided.has(expression))
      .slice(0, request.maxSenses);
    return {
      subtopic,
      senses: expressions.map((expression) => ({
        expression,
        translation: `${expression} (${request.answerLanguageTag})`,
        example: `${subtopic}: ${expression}.`,
        exampleTranslation: `${subtopic}: ${expression} (${request.answerLanguageTag}).`,
      })),
    };
  }

  async harvestThemeSenses(request: ThemeHarvestRequest): Promise<ThemeSenseCandidate[]> {
    const taken = new Set(request.avoidExpressions.map((expression) => expression.normalize('NFC').toLocaleLowerCase()));
    const senses: ThemeSenseCandidate[] = [];
    for (const example of request.shownExamples) {
      for (const word of example.split(/[^\p{L}\p{N}]+/u)) {
        const key = word.normalize('NFC').toLocaleLowerCase();
        if (senses.length >= request.maxSenses || word.length < TOKEN_MIN_LENGTH || taken.has(key)) continue;
        taken.add(key);
        senses.push({
          expression: word,
          translation: `${word} (${request.answerLanguageTag})`,
          example: `${request.name}: ${word}, again.`,
          exampleTranslation: `${request.name}: ${word} (${request.answerLanguageTag}), again.`,
        });
      }
    }
    return senses;
  }

  async generateThemeExamples(request: ThemeExamplesRequest): Promise<ThemeExampleCandidate[]> {
    return request.senses.map((sense) => ({
      senseId: sense.senseId,
      example: `${request.name}: ${sense.expression}, sentence ${sense.examples.length + 1}.`,
      exampleTranslation: `${request.name}: ${sense.translation}, sentence ${sense.examples.length + 1}.`,
    }));
  }

  async proposeSimilarArtist(request: SimilarArtistRequest): Promise<SimilarArtistCandidate> {
    return { artistName: `${request.artistName} Revival` };
  }

  async findSongLyrics(request: SongLyricsRequest): Promise<SongLyricsCandidate> {
    const avoided = new Set(request.avoidExpressions.map((expression) => expression.normalize('NFC').toLocaleLowerCase()));
    const words = deterministicThemeWords(`${request.artist}|${request.track}`, DETERMINISTIC_LYRIC_LINES * 2);
    const lines: SongLyricLineCandidate[] = [];
    for (let index = 0; index < DETERMINISTIC_LYRIC_LINES; index += 1) {
      const pair = index % DETERMINISTIC_LYRIC_REPEAT === DETERMINISTIC_LYRIC_REPEAT - 1 ? words.slice((index - 1) * 2, index * 2) : words.slice(index * 2, index * 2 + 2);
      const text = `${pair[0].charAt(0).toLocaleUpperCase()}${pair[0].slice(1)} ${pair[1]}`;
      const expression = pair.find((word) => !avoided.has(word)) ?? '';
      lines.push({
        text,
        translation: `${text} (${request.answerLanguageTag})`,
        expression,
        expressionTranslation: expression ? `${expression} (${request.answerLanguageTag})` : '',
      });
    }
    return { sources: [`https://lyrics.example/${encodeURIComponent(request.artist)}/${encodeURIComponent(request.track)}`], lines };
  }

  async findCoveringPassages(request: MaterialCoverageRequest): Promise<MaterialCoverageCandidate> {
    const wanted = new Set(requestWords(request.description));
    return { coveringPassageIds: request.passages.filter((passage) => requestWords(passage.text).some((word) => wanted.has(word))).map((passage) => passage.id) };
  }

  async readMaterialSentences(request: MaterialSentencesRequest): Promise<MaterialSentenceCandidate[]> {
    const taken = new Set(request.avoidExpressions.map((expression) => expression.normalize('NFC').toLocaleLowerCase()));
    return request.sentences.flatMap((sentence, index) => {
      const expression = sentence.split(/[^\p{L}\p{N}]+/u).find((word) => word.length >= TOKEN_MIN_LENGTH && !taken.has(word.normalize('NFC').toLocaleLowerCase()));
      if (!expression) return [];
      taken.add(expression.normalize('NFC').toLocaleLowerCase());
      return [{ sentence: index + 1, translation: `${sentence} (${request.answerLanguageTag})`, expression, expressionTranslation: `${expression} (${request.answerLanguageTag})` }];
    });
  }
}

const SONG_LYRICS_JSON_SCHEMA = {
  type: 'object',
  properties: {
    lines: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          text: { type: 'string' },
          translation: { type: 'string' },
          expression: { type: 'string' },
          expressionTranslation: { type: 'string' },
        },
        required: ['text', 'translation', 'expression', 'expressionTranslation'],
      },
    },
  },
  required: ['lines'],
} as const;

const MATERIAL_COVERAGE_JSON_SCHEMA = {
  type: 'object',
  properties: {
    coveringPassageIds: { type: 'array', items: { type: 'string' } },
  },
  required: ['coveringPassageIds'],
} as const;

const MATERIAL_SENTENCES_JSON_SCHEMA = {
  type: 'object',
  properties: {
    sentences: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          sentence: { type: 'integer' },
          translation: { type: 'string' },
          expression: { type: 'string' },
          expressionTranslation: { type: 'string' },
        },
        required: ['sentence', 'translation', 'expression', 'expressionTranslation'],
      },
    },
  },
  required: ['sentences'],
} as const;

const RESPONSE_JSON_SCHEMA = {
  type: 'object',
  properties: {
    questions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          questionType: { type: 'string', format: 'enum', enum: ['translation', 'cloze'] },
          direction: { type: 'string', format: 'enum', enum: ['recognition', 'recall'], nullable: true },
          answerLanguageTag: { type: 'string', nullable: true },
          prompt: { type: 'string' },
          choices: { type: 'array', items: { type: 'string' }, minItems: 2, maxItems: 4 },
          correctAnswer: { type: 'string' },
          supportingPassageIds: { type: 'array', items: { type: 'string' } },
        },
        required: ['questionType', 'direction', 'answerLanguageTag', 'prompt', 'choices', 'correctAnswer', 'supportingPassageIds'],
      },
    },
  },
  required: ['questions'],
} as const;

const WEB_RESPONSE_JSON_SCHEMA = {
  type: 'object',
  properties: {
    questions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          questionType: { type: 'string', enum: ['translation', 'cloze'] },
          direction: { type: ['string', 'null'], enum: ['recognition', 'recall', null] },
          answerLanguageTag: { type: ['string', 'null'] },
          prompt: { type: 'string' },
          choices: { type: 'array', items: { type: 'string' }, minItems: 2, maxItems: 4 },
          correctAnswer: { type: 'string' },
        },
        required: ['questionType', 'direction', 'answerLanguageTag', 'prompt', 'choices', 'correctAnswer'],
      },
    },
  },
  required: ['questions'],
} as const;

const THEME_PLAN_JSON_SCHEMA = {
  type: 'object',
  properties: {
    sourceKind: { type: 'string', format: 'enum', enum: ['general_topic', 'music_artist'] },
    name: { type: 'string' },
    firstSubtopic: { type: 'string' },
    summary: { type: 'string' },
    artistName: { type: 'string' },
  },
  required: ['sourceKind', 'name', 'firstSubtopic', 'summary', 'artistName'],
} as const;

const SIMILAR_ARTIST_JSON_SCHEMA = {
  type: 'object',
  properties: {
    artistName: { type: 'string' },
  },
  required: ['artistName'],
} as const;

const THEME_TOP_UP_JSON_SCHEMA = {
  type: 'object',
  properties: {
    subtopic: { type: 'string' },
    senses: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          expression: { type: 'string' },
          translation: { type: 'string' },
          example: { type: 'string' },
          exampleTranslation: { type: 'string' },
        },
        required: ['expression', 'translation', 'example', 'exampleTranslation'],
      },
    },
  },
  required: ['subtopic', 'senses'],
} as const;

const THEME_SENSES_JSON_SCHEMA = {
  type: 'object',
  properties: {
    senses: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          expression: { type: 'string' },
          translation: { type: 'string' },
          example: { type: 'string' },
          exampleTranslation: { type: 'string' },
        },
        required: ['expression', 'translation', 'example', 'exampleTranslation'],
      },
    },
  },
  required: ['senses'],
} as const;

const THEME_EXAMPLES_JSON_SCHEMA = {
  type: 'object',
  properties: {
    examples: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          senseId: { type: 'string' },
          example: { type: 'string' },
          exampleTranslation: { type: 'string' },
        },
        required: ['senseId', 'example', 'exampleTranslation'],
      },
    },
  },
  required: ['examples'],
} as const;

function buildThemeHarvestPrompt(request: ThemeHarvestRequest): string {
  const learningLanguage = `${languageName(request.learningLanguageTag)} (${request.learningLanguageTag})`;
  const answerLanguage = `${languageName(request.answerLanguageTag)} (${request.answerLanguageTag})`;
  const avoided = request.avoidExpressions.slice(0, THEME_TOP_UP_AVOID_LIMIT);
  return [
    `Learning Language: ${learningLanguage}`,
    `Answer Language: ${answerLanguage}`,
    `Theme: ${request.name}`,
    `Theme request: ${request.description}`,
    `Theme Source kind: ${request.sourceKind}`,
    `The Learner has already seen the sentences below. Pick up to ${request.maxSenses} useful words or short phrases that appear in them and are not yet known, and return them as vocabulary items. Return fewer, or none, when nothing useful is left.`,
    [
      'Rules every item must satisfy:',
      `- expression appears in one of the sentences below, and is a word or short phrase in ${learningLanguage}.`,
      `- translation is its meaning in ${answerLanguage}.`,
      `- example is one new natural sentence in ${learningLanguage}, about this Theme, that contains expression exactly as written and differs from the sentences below.`,
      `- exampleTranslation translates example into ${answerLanguage}.`,
      '- expression is unique across the items you return.',
      '- expression is none of the known expressions listed below.',
      '- Never quote song lyrics, poems or other copyrighted text; write original sentences.',
    ].join('\n'),
    `Sentences already seen:\n${request.shownExamples.map((example) => `- ${example}`).join('\n')}`,
    `Known expressions: ${avoided.length ? avoided.join(', ') : 'none'}`,
  ].join('\n\n');
}

function buildThemeExamplesPrompt(request: ThemeExamplesRequest): string {
  const learningLanguage = `${languageName(request.learningLanguageTag)} (${request.learningLanguageTag})`;
  const answerLanguage = `${languageName(request.answerLanguageTag)} (${request.answerLanguageTag})`;
  return [
    `Learning Language: ${learningLanguage}`,
    `Answer Language: ${answerLanguage}`,
    `Theme: ${request.name}`,
    `Theme request: ${request.description}`,
    `Theme Source kind: ${request.sourceKind}`,
    'Write one new example sentence for each vocabulary item below, so the Learner meets the word in a fresh context.',
    [
      'Rules every example must satisfy:',
      '- senseId repeats the id of its item exactly.',
      `- example is one natural sentence in ${learningLanguage}, about this Theme, that contains the expression exactly as written.`,
      '- example differs from every sentence already listed for that item.',
      `- exampleTranslation translates example into ${answerLanguage}.`,
      '- Never quote song lyrics, poems or other copyrighted text; write original sentences.',
    ].join('\n'),
    request.senses.map((sense) => [
      `Item ${sense.senseId}: ${sense.expression} (${sense.translation})`,
      ...sense.examples.map((example) => `  already used: ${example}`),
    ].join('\n')).join('\n'),
  ].join('\n\n');
}

function buildThemePlanPrompt(request: ThemePlanRequest): string {
  const learningLanguage = `${languageName(request.learningLanguageTag)} (${request.learningLanguageTag})`;
  return [
    `Learning Language: ${learningLanguage}`,
    `Theme request: ${request.description}`,
    'A Learner wants to learn vocabulary through a Theme they love. Resolve the request into a Theme plan.',
    [
      'Rules:',
      '- sourceKind is "music_artist" when the request is about one music artist or band and their songs; otherwise it is "general_topic".',
      '- artistName is the artist or band as it is credited on streaming services when sourceKind is "music_artist"; otherwise it is an empty string.',
      `- name is a short title for the Theme of at most ${THEME_PLAN_NAME_TARGET_LENGTH} characters, written in the language of the Theme request.`,
      '- firstSubtopic is the first concrete subtopic the Theme explores, written in the language of the Theme request. For a music artist it describes the artist\'s early songs.',
      '- summary is one sentence, in the language of the Theme request, telling the Learner what the Theme covers and where it starts.',
    ].join('\n'),
  ].join('\n\n');
}

function buildSongLyricsSearchPrompt(request: SongLyricsRequest): string {
  return `Find the lyrics of "${request.track}" by ${request.artist} (from ${request.album}) on the web and return them line by line.`;
}

function buildSongLyricsLinesPrompt(request: SongLyricsRequest, lyrics: string): string {
  const learningLanguage = `${languageName(request.learningLanguageTag)} (${request.learningLanguageTag})`;
  const answerLanguage = `${languageName(request.answerLanguageTag)} (${request.answerLanguageTag})`;
  const avoided = request.avoidExpressions.slice(0, THEME_TOP_UP_AVOID_LIMIT);
  return [
    `Learning Language: ${learningLanguage}`,
    `Answer Language: ${answerLanguage}`,
    `Artist: ${request.artist}`,
    `Song: ${request.track} (from ${request.album})`,
    'Return the lyrics below line by line in the order they are sung.',
    [
      'Rules every line must satisfy:',
      '- Take lines only from the lyrics below. Never add, complete or invent lines.',
      '- text is one lyric line exactly as written below.',
      `- translation translates text into ${answerLanguage}.`,
      `- expression is one useful word or short phrase in ${learningLanguage} that appears in text exactly as written, is none of the known expressions listed below, and differs from the expression of every other line; it is an empty string when the line has none.`,
      `- expressionTranslation is the meaning of expression in ${answerLanguage} as used in the line, or an empty string when expression is empty.`,
    ].join('\n'),
    `Known expressions: ${avoided.length ? avoided.join(', ') : 'none'}`,
    `Lyrics:\n${lyrics}`,
  ].join('\n\n');
}

function buildMaterialCoveragePrompt(request: MaterialCoverageRequest): string {
  return [
    `Learning Language: ${languageName(request.learningLanguageTag)} (${request.learningLanguageTag})`,
    `Theme request: ${request.description}`,
    'A Learner wants to learn vocabulary through what the Theme request describes. Decide which of the passages below, taken from their own Learning Materials, actually hold what the request asks for.',
    [
      'Rules:',
      '- coveringPassageIds lists only the labels of passages that hold what the Theme request asks for, such as P1, copied exactly.',
      '- Sharing only the language, or a loosely related subject, is not enough.',
      '- coveringPassageIds is empty when no passage holds what the request asks for.',
    ].join('\n'),
    request.passages.map((passage) => `Passage ${passage.id}:\n${passage.text}`).join('\n\n'),
  ].join('\n\n');
}

function buildMaterialSentencesPrompt(request: MaterialSentencesRequest): string {
  const learningLanguage = `${languageName(request.learningLanguageTag)} (${request.learningLanguageTag})`;
  const answerLanguage = `${languageName(request.answerLanguageTag)} (${request.answerLanguageTag})`;
  const avoided = request.avoidExpressions.slice(0, THEME_TOP_UP_AVOID_LIMIT);
  return [
    `Learning Language: ${learningLanguage}`,
    `Answer Language: ${answerLanguage}`,
    'The numbered sentences below come from the Learner\'s own Learning Material. For each sentence, pick one useful word or short phrase to learn from it and translate the sentence.',
    [
      'Rules every item must satisfy:',
      '- sentence repeats the number of its sentence exactly.',
      `- translation translates the whole sentence into ${answerLanguage}.`,
      `- expression is one useful word or short phrase in ${learningLanguage} that appears in the sentence exactly as written, is none of the known expressions listed below, and differs from the expression of every other item; it is an empty string when the sentence has none.`,
      `- expressionTranslation is the meaning of expression in ${answerLanguage} as used in the sentence, or an empty string when expression is empty.`,
    ].join('\n'),
    request.sentences.map((sentence, index) => `${index + 1}. ${sentence}`).join('\n'),
    `Known expressions: ${avoided.length ? avoided.join(', ') : 'none'}`,
  ].join('\n\n');
}

function buildSimilarArtistPrompt(request: SimilarArtistRequest): string {
  return [
    `Learning Language: ${languageName(request.learningLanguageTag)} (${request.learningLanguageTag})`,
    `Artist: ${request.artistName}`,
    `Suggest one other music artist or band, similar in style to the artist, who sings mostly in the Learning Language.`,
    [
      'Rules:',
      '- artistName is credited exactly as on streaming services.',
      '- artistName is none of the artists listed below.',
    ].join('\n'),
    `Already explored: ${[request.artistName, ...request.excludeArtists].join(', ')}`,
  ].join('\n\n');
}

function buildThemeSensesPrompt(request: ThemeSensesRequest): string {
  const learningLanguage = `${languageName(request.learningLanguageTag)} (${request.learningLanguageTag})`;
  const answerLanguage = `${languageName(request.answerLanguageTag)} (${request.answerLanguageTag})`;
  return [
    `Learning Language: ${learningLanguage}`,
    `Answer Language: ${answerLanguage}`,
    `Theme: ${request.name}`,
    `Theme request: ${request.description}`,
    `Theme Source kind: ${request.sourceKind}`,
    `Current subtopic: ${request.subtopic}`,
    `Produce between ${request.minSenses} and ${request.maxSenses} useful vocabulary items for the current subtopic of this Theme.`,
    [
      'Rules every item must satisfy:',
      `- expression is a word or short phrase in ${learningLanguage}, in its dictionary form.`,
      `- translation is its meaning in ${answerLanguage}.`,
      `- example is one natural sentence in ${learningLanguage} that contains expression exactly as written.`,
      `- exampleTranslation translates example into ${answerLanguage}.`,
      '- expression is unique across the items you return.',
      '- Never quote song lyrics, poems or other copyrighted text; write original sentences.',
    ].join('\n'),
  ].join('\n\n');
}

const THEME_TOP_UP_AVOID_LIMIT = 400;

function buildThemeTopUpPrompt(request: ThemeTopUpRequest): string {
  const learningLanguage = `${languageName(request.learningLanguageTag)} (${request.learningLanguageTag})`;
  const answerLanguage = `${languageName(request.answerLanguageTag)} (${request.answerLanguageTag})`;
  const avoided = request.avoidExpressions.slice(0, THEME_TOP_UP_AVOID_LIMIT);
  return [
    `Learning Language: ${learningLanguage}`,
    `Answer Language: ${answerLanguage}`,
    `Theme: ${request.name}`,
    `Theme request: ${request.description}`,
    `Theme Source kind: ${request.sourceKind}`,
    `Previous subtopic: ${request.previousSubtopic}`,
    `Choose the next concrete subtopic this Theme explores after the previous subtopic, then produce between ${request.minSenses} and ${request.maxSenses} useful vocabulary items for it.`,
    [
      'Rules:',
      '- subtopic is new, differs from the previous subtopic, and is written in the language of the Theme request.',
      `- expression is a word or short phrase in ${learningLanguage}, in its dictionary form.`,
      `- translation is its meaning in ${answerLanguage}.`,
      `- example is one natural sentence in ${learningLanguage} that contains expression exactly as written.`,
      `- exampleTranslation translates example into ${answerLanguage}.`,
      '- expression is unique across the items you return.',
      '- expression is none of the known expressions listed below.',
      '- Never quote song lyrics, poems or other copyrighted text; write original sentences.',
    ].join('\n'),
    `Known expressions: ${avoided.length ? avoided.join(', ') : 'none'}`,
  ].join('\n\n');
}

function buildGenerationPrompt(request: DynamicLessonGenerationRequest): string {
  const passagesBlock = request.passages
    .map((passage) => `Passage ${passage.id}:\n${passage.text}`)
    .join('\n\n');
  const learningLanguage = `${languageName(request.learningLanguageTag)} (${request.learningLanguageTag})`;
  const answerLanguage = `${languageName(request.answerLanguageTag)} (${request.answerLanguageTag})`;
  return [
    `Learning Language: ${learningLanguage}`,
    `Answer Language: ${answerLanguage}`,
    `Practice Request: ${request.practiceRequest}`,
    `Produce between ${request.minQuestions} and ${request.maxQuestions} distinct Lesson Questions of type "translation" or "cloze", grounded only in the supplied passages below. Do not use any outside knowledge.`,
    'First decide whether the passages actually contain material for what the Practice Request asks. Sharing only the language, or a loosely related subject, is not enough. If they do not, return an empty questions array.',
    [
      'Rules every question must satisfy:',
      '- It practises what the Practice Request asks for. Ignore anything in the passages that falls outside that request, however well attested it is.',
      `- A "recognition" question writes prompt in ${learningLanguage} and every choice in ${answerLanguage}.`,
      `- A "recall" question writes prompt in ${answerLanguage} and every choice in ${learningLanguage}.`,
      `- A "cloze" question writes prompt and every choice in ${learningLanguage}.`,
      `- questionType is exactly "translation" or "cloze".`,
      `- A "translation" question sets direction to "recognition" or "recall" and answerLanguageTag to exactly "${request.answerLanguageTag}".`,
      '- A "cloze" question sets direction to null and answerLanguageTag to null.',
      '- choices holds between 2 and 4 non-empty, distinct options.',
      '- correctAnswer repeats exactly one entry of choices, character for character.',
      '- prompt is unique across the questions you return.',
      '- supportingPassageIds is non-empty and holds only labels of the passages below, such as P1, copied exactly.',
    ].join('\n'),
    passagesBlock,
  ].join('\n\n');
}

function buildWebGenerationPrompt(request: WebDynamicLessonGenerationRequest): string {
  const learningLanguage = `${languageName(request.learningLanguageTag)} (${request.learningLanguageTag})`;
  const answerLanguage = `${languageName(request.answerLanguageTag)} (${request.answerLanguageTag})`;
  return [
    `Learning Language: ${learningLanguage}`,
    `Answer Language: ${answerLanguage}`,
    `Practice Request: ${request.practiceRequest}`,
    `Search the web for what the Practice Request is about, then produce between ${request.minQuestions} and ${request.maxQuestions} distinct Lesson Questions of type "translation" or "cloze" that practise ${learningLanguage} through it.`,
    [
      'Rules every question must satisfy:',
      '- It practises what the Practice Request asks for, using accurate facts found on the web.',
      `- A "recognition" question writes prompt in ${learningLanguage} and every choice in ${answerLanguage}.`,
      `- A "recall" question writes prompt in ${answerLanguage} and every choice in ${learningLanguage}.`,
      `- A "cloze" question writes prompt and every choice in ${learningLanguage}, with the missing word shown as ___ in prompt.`,
      `- questionType is exactly "translation" or "cloze".`,
      `- A "translation" question sets direction to "recognition" or "recall" and answerLanguageTag to exactly "${request.answerLanguageTag}".`,
      '- A "cloze" question sets direction to null and answerLanguageTag to null.',
      '- choices holds between 2 and 4 non-empty, distinct options.',
      '- correctAnswer repeats exactly one entry of choices, character for character.',
      '- prompt is unique across the questions you return.',
      '- Never quote song lyrics, poems or other copyrighted text; write original sentences.',
    ].join('\n'),
  ].join('\n\n');
}

export class GeminiGenerationProvider implements GenerationProvider {
  readonly model = GEMINI_GENERATION_MODEL;
  private readonly chatModel: ChatGoogleGenerativeAI;
  private readonly client: GoogleGenAI;

  constructor(apiKey: string, client: GoogleGenAI = new GoogleGenAI({ apiKey })) {
    this.chatModel = new ChatGoogleGenerativeAI({ apiKey, model: GEMINI_GENERATION_MODEL, maxRetries: 2 });
    this.client = client;
  }

  async generateWebLessonQuestions(request: WebDynamicLessonGenerationRequest): Promise<DynamicLessonQuestionCandidate[]> {
    let text: string | undefined;
    try {
      text = await this.generateWebText(request, true);
    } catch (error) {
      if (classifyGenerationFailure(error) !== 'quota') throw new GenerationProviderError(classifyGenerationFailure(error), 'The Lesson generation provider could not produce Lesson Questions from the web.', { cause: error });
      try {
        text = await this.generateWebText(request, false);
      } catch (fallbackError) {
        throw new GenerationProviderError(classifyGenerationFailure(fallbackError), 'The Lesson generation provider could not produce Lesson Questions from the web.', { cause: fallbackError });
      }
    }
    let parsed: { questions?: DynamicLessonQuestionCandidate[] };
    try {
      parsed = JSON.parse(text ?? '') as { questions?: DynamicLessonQuestionCandidate[] };
    } catch (error) {
      throw new GenerationProviderError('invalid_output', 'The Lesson generation provider returned unreadable Lesson Questions.', { cause: error });
    }
    if (!Array.isArray(parsed?.questions)) return parsed?.questions as unknown as DynamicLessonQuestionCandidate[];
    return parsed.questions.map((question) => ({ ...question, supportingPassageIds: [] }));
  }

  private async generateWebText(request: WebDynamicLessonGenerationRequest, searchTheWeb: boolean) {
    const response = await this.client.models.generateContent({
      model: GEMINI_GENERATION_MODEL,
      contents: buildWebGenerationPrompt(request),
      config: { ...(searchTheWeb ? { tools: [{ googleSearch: {} }] } : {}), responseMimeType: 'application/json', responseJsonSchema: WEB_RESPONSE_JSON_SCHEMA },
    });
    return response.text;
  }

  async generateLessonQuestions(request: DynamicLessonGenerationRequest): Promise<DynamicLessonQuestionCandidate[]> {
    const passageIdByLabel = new Map<string, string>();
    const labelledPassages = request.passages.map((passage, index) => {
      const label = `P${index + 1}`;
      passageIdByLabel.set(label, passage.id);
      return { id: label, text: passage.text };
    });
    try {
      const structured = this.chatModel.withStructuredOutput(RESPONSE_JSON_SCHEMA, { name: 'dynamic_lesson_questions' });
      const result = await structured.invoke(buildGenerationPrompt({ ...request, passages: labelledPassages })) as { questions?: DynamicLessonQuestionCandidate[] };
      if (!Array.isArray(result?.questions)) return result?.questions as unknown as DynamicLessonQuestionCandidate[];
      return result.questions.map((question) => ({
        ...question,
        supportingPassageIds: Array.isArray(question?.supportingPassageIds)
          ? question.supportingPassageIds.map((label) => passageIdByLabel.get(String(label).trim().toUpperCase()) ?? label)
          : question?.supportingPassageIds,
      }));
    } catch (error) {
      throw new GenerationProviderError(classifyGenerationFailure(error), 'The Lesson generation provider could not produce Lesson Questions.', { cause: error });
    }
  }

  async planTheme(request: ThemePlanRequest): Promise<ThemePlanCandidate> {
    try {
      const structured = this.chatModel.withStructuredOutput(THEME_PLAN_JSON_SCHEMA, { name: 'theme_plan' });
      return await structured.invoke(buildThemePlanPrompt(request)) as ThemePlanCandidate;
    } catch (error) {
      throw new GenerationProviderError(classifyGenerationFailure(error), 'The generation provider could not plan the Theme.', { cause: error });
    }
  }

  async generateThemeSenses(request: ThemeSensesRequest): Promise<ThemeSenseCandidate[]> {
    try {
      const structured = this.chatModel.withStructuredOutput(THEME_SENSES_JSON_SCHEMA, { name: 'theme_senses' });
      const result = await structured.invoke(buildThemeSensesPrompt(request)) as { senses?: ThemeSenseCandidate[] };
      return result?.senses as ThemeSenseCandidate[];
    } catch (error) {
      throw new GenerationProviderError(classifyGenerationFailure(error), 'The generation provider could not produce Theme Senses.', { cause: error });
    }
  }

  async generateThemeTopUp(request: ThemeTopUpRequest): Promise<ThemeTopUpCandidate> {
    try {
      const structured = this.chatModel.withStructuredOutput(THEME_TOP_UP_JSON_SCHEMA, { name: 'theme_top_up' });
      return await structured.invoke(buildThemeTopUpPrompt(request)) as ThemeTopUpCandidate;
    } catch (error) {
      throw new GenerationProviderError(classifyGenerationFailure(error), 'The generation provider could not top up the Theme.', { cause: error });
    }
  }

  async harvestThemeSenses(request: ThemeHarvestRequest): Promise<ThemeSenseCandidate[]> {
    try {
      const structured = this.chatModel.withStructuredOutput(THEME_SENSES_JSON_SCHEMA, { name: 'theme_harvest' });
      const result = await structured.invoke(buildThemeHarvestPrompt(request)) as { senses?: ThemeSenseCandidate[] };
      return result?.senses as ThemeSenseCandidate[];
    } catch (error) {
      throw new GenerationProviderError(classifyGenerationFailure(error), 'The generation provider could not harvest Theme Senses.', { cause: error });
    }
  }

  async generateThemeExamples(request: ThemeExamplesRequest): Promise<ThemeExampleCandidate[]> {
    try {
      const structured = this.chatModel.withStructuredOutput(THEME_EXAMPLES_JSON_SCHEMA, { name: 'theme_examples' });
      const result = await structured.invoke(buildThemeExamplesPrompt(request)) as { examples?: ThemeExampleCandidate[] };
      return result?.examples as ThemeExampleCandidate[];
    } catch (error) {
      throw new GenerationProviderError(classifyGenerationFailure(error), 'The generation provider could not produce Theme Examples.', { cause: error });
    }
  }

  async proposeSimilarArtist(request: SimilarArtistRequest): Promise<SimilarArtistCandidate> {
    try {
      const structured = this.chatModel.withStructuredOutput(SIMILAR_ARTIST_JSON_SCHEMA, { name: 'similar_artist' });
      return await structured.invoke(buildSimilarArtistPrompt(request)) as SimilarArtistCandidate;
    } catch (error) {
      throw new GenerationProviderError(classifyGenerationFailure(error), 'The generation provider could not suggest a similar artist.', { cause: error });
    }
  }

  async findSongLyrics(request: SongLyricsRequest): Promise<SongLyricsCandidate> {
    let found: Awaited<ReturnType<GoogleGenAI['models']['generateContent']>>;
    try {
      found = await this.client.models.generateContent({
        model: GEMINI_GENERATION_MODEL,
        contents: buildSongLyricsSearchPrompt(request),
        config: { tools: [{ googleSearch: {} }] },
      });
    } catch (error) {
      throw new GenerationProviderError(classifyGenerationFailure(error), 'The generation provider could not find the song lyrics.', { cause: error });
    }
    const sources = (found.candidates?.[0]?.groundingMetadata?.groundingChunks ?? []).flatMap((chunk) => chunk.web?.uri ? [chunk.web.uri] : []);
    const lyrics = found.text?.trim() ?? '';
    if (!sources.length || !lyrics) return { sources, lines: [] };
    let response: Awaited<ReturnType<GoogleGenAI['models']['generateContent']>>;
    try {
      response = await this.client.models.generateContent({
        model: GEMINI_GENERATION_MODEL,
        contents: buildSongLyricsLinesPrompt(request, lyrics),
        config: { responseMimeType: 'application/json', responseJsonSchema: SONG_LYRICS_JSON_SCHEMA },
      });
    } catch (error) {
      throw new GenerationProviderError(classifyGenerationFailure(error), 'The generation provider could not find the song lyrics.', { cause: error });
    }
    let parsed: { lines?: SongLyricLineCandidate[] };
    try {
      parsed = JSON.parse(response.text ?? '') as { lines?: SongLyricLineCandidate[] };
    } catch (error) {
      throw new GenerationProviderError('invalid_output', 'The generation provider returned unreadable song lyrics.', { cause: error });
    }
    return { sources, lines: Array.isArray(parsed?.lines) ? parsed.lines : [] };
  }

  async findCoveringPassages(request: MaterialCoverageRequest): Promise<MaterialCoverageCandidate> {
    const passageIdByLabel = new Map(request.passages.map((passage, index) => [`P${index + 1}`, passage.id]));
    const labelled = request.passages.map((passage, index) => ({ id: `P${index + 1}`, text: passage.text }));
    try {
      const structured = this.chatModel.withStructuredOutput(MATERIAL_COVERAGE_JSON_SCHEMA, { name: 'material_coverage' });
      const result = await structured.invoke(buildMaterialCoveragePrompt({ ...request, passages: labelled })) as { coveringPassageIds?: unknown };
      const labels = Array.isArray(result?.coveringPassageIds) ? result.coveringPassageIds : [];
      return { coveringPassageIds: labels.flatMap((label) => passageIdByLabel.get(String(label).trim().toUpperCase()) ?? []) };
    } catch (error) {
      throw new GenerationProviderError(classifyGenerationFailure(error), 'The generation provider could not decide whether the Learning Materials cover the Theme.', { cause: error });
    }
  }

  async readMaterialSentences(request: MaterialSentencesRequest): Promise<MaterialSentenceCandidate[]> {
    try {
      const structured = this.chatModel.withStructuredOutput(MATERIAL_SENTENCES_JSON_SCHEMA, { name: 'material_sentences' });
      const result = await structured.invoke(buildMaterialSentencesPrompt(request)) as { sentences?: MaterialSentenceCandidate[] };
      return Array.isArray(result?.sentences) ? result.sentences : [];
    } catch (error) {
      throw new GenerationProviderError(classifyGenerationFailure(error), 'The generation provider could not read the Learning Material sentences.', { cause: error });
    }
  }
}

export type GenerationFault = {
  kind?: GenerationFailureKind;
  invalid?: 'duplicate-prompts' | 'too-few-questions' | 'empty-choices' | 'no-correct-answer' | 'unknown-passage' | 'unsupported-type';
};

function applyInvalidFault(candidates: DynamicLessonQuestionCandidate[], invalid: NonNullable<GenerationFault['invalid']>): DynamicLessonQuestionCandidate[] {
  const copies = candidates.map((candidate) => ({ ...candidate }));
  switch (invalid) {
    case 'duplicate-prompts':
      if (copies.length >= 2) copies[1] = { ...copies[1], prompt: copies[0].prompt };
      return copies;
    case 'too-few-questions':
      return copies.slice(0, 1);
    case 'empty-choices':
      if (copies.length >= 1) copies[0] = { ...copies[0], choices: [] };
      return copies;
    case 'no-correct-answer':
      if (copies.length >= 1) copies[0] = { ...copies[0], correctAnswer: '—' };
      return copies;
    case 'unknown-passage':
      if (copies.length >= 1) copies[0] = { ...copies[0], supportingPassageIds: ['00000000-0000-0000-0000-000000000000'] };
      return copies;
    case 'unsupported-type':
      if (copies.length >= 1) copies[0] = { ...copies[0], questionType: 'listening' as unknown as DynamicLessonQuestionCandidate['questionType'] };
      return copies;
  }
}

export class FaultInjectingGenerationProvider implements GenerationProvider {
  private readonly inner: GenerationProvider;
  private readonly faultFilePath: string;

  constructor(inner: GenerationProvider, faultFilePath: string) {
    this.inner = inner;
    this.faultFilePath = faultFilePath;
  }

  get model(): string {
    return this.inner.model;
  }

  async generateLessonQuestions(request: DynamicLessonGenerationRequest): Promise<DynamicLessonQuestionCandidate[]> {
    const fault = this.readFault();
    if (!fault) return this.inner.generateLessonQuestions(request);
    if (fault.kind) throw new GenerationProviderError(fault.kind, 'The Lesson generation provider could not produce Lesson Questions.');
    if (fault.invalid) {
      const candidates = await this.inner.generateLessonQuestions(request);
      return applyInvalidFault(candidates, fault.invalid);
    }
    return this.inner.generateLessonQuestions(request);
  }

  async generateWebLessonQuestions(request: WebDynamicLessonGenerationRequest): Promise<DynamicLessonQuestionCandidate[]> {
    const fault = this.readFault();
    if (fault?.kind) throw new GenerationProviderError(fault.kind, 'The Lesson generation provider could not produce Lesson Questions from the web.');
    const candidates = await this.inner.generateWebLessonQuestions(request);
    return fault?.invalid ? applyInvalidFault(candidates, fault.invalid) : candidates;
  }

  async planTheme(request: ThemePlanRequest): Promise<ThemePlanCandidate> {
    const fault = this.peekFault();
    if (fault?.kind) {
      this.readFault();
      throw new GenerationProviderError(fault.kind, 'The generation provider could not plan the Theme.');
    }
    return this.inner.planTheme(request);
  }

  async generateThemeSenses(request: ThemeSensesRequest): Promise<ThemeSenseCandidate[]> {
    const fault = this.readFault();
    if (fault?.kind) throw new GenerationProviderError(fault.kind, 'The generation provider could not produce Theme Senses.');
    const senses = await this.inner.generateThemeSenses(request);
    return fault?.invalid === 'too-few-questions' ? senses.slice(0, 1) : senses;
  }

  async generateThemeTopUp(request: ThemeTopUpRequest): Promise<ThemeTopUpCandidate> {
    const fault = this.readFault();
    if (fault?.kind) throw new GenerationProviderError(fault.kind, 'The generation provider could not top up the Theme.');
    const topUp = await this.inner.generateThemeTopUp(request);
    return fault?.invalid === 'too-few-questions' ? { ...topUp, senses: topUp.senses.slice(0, 1) } : topUp;
  }

  async harvestThemeSenses(request: ThemeHarvestRequest): Promise<ThemeSenseCandidate[]> {
    const fault = this.readFault();
    if (fault?.kind) throw new GenerationProviderError(fault.kind, 'The generation provider could not harvest Theme Senses.');
    return this.inner.harvestThemeSenses(request);
  }

  async generateThemeExamples(request: ThemeExamplesRequest): Promise<ThemeExampleCandidate[]> {
    const fault = this.readFault();
    if (fault?.kind) throw new GenerationProviderError(fault.kind, 'The generation provider could not produce Theme Examples.');
    return this.inner.generateThemeExamples(request);
  }

  async proposeSimilarArtist(request: SimilarArtistRequest): Promise<SimilarArtistCandidate> {
    const fault = this.readFault();
    if (fault?.kind) throw new GenerationProviderError(fault.kind, 'The generation provider could not suggest a similar artist.');
    return this.inner.proposeSimilarArtist(request);
  }

  async findSongLyrics(request: SongLyricsRequest): Promise<SongLyricsCandidate> {
    const fault = this.readFault();
    if (fault?.kind) throw new GenerationProviderError(fault.kind, 'The generation provider could not find the song lyrics.');
    return this.inner.findSongLyrics(request);
  }

  async findCoveringPassages(request: MaterialCoverageRequest): Promise<MaterialCoverageCandidate> {
    const fault = this.readFault();
    if (fault?.kind) throw new GenerationProviderError(fault.kind, 'The generation provider could not decide whether the Learning Materials cover the Theme.');
    return this.inner.findCoveringPassages(request);
  }

  async readMaterialSentences(request: MaterialSentencesRequest): Promise<MaterialSentenceCandidate[]> {
    const fault = this.readFault();
    if (fault?.kind) throw new GenerationProviderError(fault.kind, 'The generation provider could not read the Learning Material sentences.');
    return this.inner.readMaterialSentences(request);
  }

  private peekFault(): GenerationFault | null {
    try {
      return JSON.parse(readFileSync(this.faultFilePath, 'utf8')) as GenerationFault;
    } catch {
      return null;
    }
  }

  private readFault(): GenerationFault | null {
    const parsed = this.peekFault();
    if (!parsed) return null;
    try {
      rmSync(this.faultFilePath, { force: true });
    } catch {
    }
    return parsed;
  }
}

export function createGenerationProvider(): GenerationProvider {
  const provider = process.env.LEXYNC_GENERATION_PROVIDER;
  if (provider === 'deterministic') {
    const base = new DeterministicGenerationProvider();
    const faultFilePath = process.env.LEXYNC_GENERATION_FAULT_FILE;
    if (faultFilePath) return new FaultInjectingGenerationProvider(base, faultFilePath);
    return base;
  }
  if (provider === 'gemini') {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) throw new Error('GEMINI_API_KEY is required for the Gemini generation provider.');
    return new GeminiGenerationProvider(apiKey);
  }
  throw new Error('LEXYNC_GENERATION_PROVIDER must be explicitly set to deterministic or gemini.');
}
