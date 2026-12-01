export type VocabularyProgressStates = {
  newCount: number;
  inPracticeCount: number;
  learnedCount: number;
  totalCount: number;
  practiceProgress: number;
};

export type CollectionProgress = VocabularyProgressStates & { id: string; name: string };

export const VOCABULARY_PROGRESS_STATES = ['new', 'in-practice', 'learned'] as const;

export type VocabularyProgressState = (typeof VOCABULARY_PROGRESS_STATES)[number];

export const PROGRESS_STATE_LABELS: Record<VocabularyProgressState, string> = {
  'in-practice': 'In practice',
  learned: 'Learned',
  new: 'New',
};

export type VocabularyProgress = VocabularyProgressStates & { collections: CollectionProgress[] };

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function parseStates(record: Record<string, unknown>): VocabularyProgressStates | null {
  const newCount = Number(record.new_count);
  const inPracticeCount = Number(record.in_practice_count);
  const learnedCount = Number(record.learned_count);
  const totalCount = Number(record.total_count);
  const practiceProgress = Number(record.practice_progress ?? 0);
  if (![newCount, inPracticeCount, learnedCount, totalCount, practiceProgress].every((count) => Number.isFinite(count))) return null;
  return { inPracticeCount, learnedCount, newCount, practiceProgress, totalCount };
}

function parseCollection(value: unknown): CollectionProgress | null {
  if (!isRecord(value)) return null;
  const states = parseStates(value);
  if (!states || typeof value.id !== 'string' || typeof value.name !== 'string') return null;
  return { ...states, id: value.id, name: value.name };
}

export function parseVocabularyProgress(value: unknown): VocabularyProgress | null {
  if (!isRecord(value)) return null;
  const states = parseStates(value);
  if (!states) return null;
  const collections = (Array.isArray(value.collections) ? value.collections : [])
    .map(parseCollection)
    .filter((collection): collection is CollectionProgress => Boolean(collection));
  return { ...states, collections };
}

export function practicePercent(progress: VocabularyProgressStates): number {
  return Math.round(Math.min(Math.max(progress.practiceProgress, 0), 1) * 100);
}

export function learnedCount(progress: VocabularyProgressStates): string {
  return `${progress.learnedCount} of ${progress.totalCount} learned`;
}

export function progressHeadline(progress: VocabularyProgressStates): string {
  return `${practicePercent(progress)}% · ${learnedCount(progress)}`;
}

const PROGRESS_STATE_BY_CONTRACT: Record<string, VocabularyProgressState> = {
  in_practice: 'in-practice',
  learned: 'learned',
  new: 'new',
};

export function progressStateFromContract(value: unknown): VocabularyProgressState | null {
  return typeof value === 'string' && Object.hasOwn(PROGRESS_STATE_BY_CONTRACT, value) ? PROGRESS_STATE_BY_CONTRACT[value] : null;
}

export function progressStateContract(state: VocabularyProgressState): string {
  return state === 'in-practice' ? 'in_practice' : state;
}
