'use client';

import type { Translation } from '../components/VocabularyCaptureDialog';
import { progressStateContract, progressStateFromContract, type VocabularyProgressState } from './vocabularyProgress';
import { supabase } from './supabase';

export type ExampleTranslation = { id: string; text: string; answer_language_tag: string };
export type Example = { id: string; text: string; translations: ExampleTranslation[]; audioClipPath: string | null; audioClipDurationMs: number | null };
export type Sense = { id: string; translations: Translation[]; examples: Example[] };
export type LibraryEntry = { id: string; learningVocabularyEntryId: string; expression: string; senses: Sense[]; progressState: VocabularyProgressState | null; audioClipPath: string | null; audioClipDurationMs: number | null };
export type Collection = { id: string; name: string; entryCount: number; eligibleSenseCount: number; canPractise: boolean };
export type Membership = { collection_id: string; learning_vocabulary_entry_id: string };
export type LibrarySummary = { id: string; name: string; description: string | null; answerLanguageTag: string; isDefault: boolean; isPrimary: boolean; published: boolean; isCopy: boolean; isTheme: boolean; sourceAuthorUsername: string | null; addCount: number; entryCount: number; collectionCount: number };

export type LibraryFilter = { libraryId: string | null; query: string; collectionId: string | null; unfiled: boolean; progress: VocabularyProgressState | null };

export const ALL_LIBRARY_ENTRIES: LibraryFilter = Object.freeze({ libraryId: null, query: '', collectionId: null, unfiled: false, progress: null });

export type LibrarySnapshot = {
  libraryId: string | null;
  libraries: LibrarySummary[];
  entries: LibraryEntry[];
  collections: Collection[];
  memberships: Membership[];
  minimumEntries: number;
  requiredSenseCount: number;
  includesLearnedSenses: boolean;
  totalCount: number;
  matchingCount: number;
  unfiledCount: number;
  nextCursor: string | null;
  loadedAt: number | null;
  loading: boolean;
  refreshing: boolean;
  loadingMore: boolean;
  error: string;
};

export const LIBRARY_STALE_AFTER_MS = 60_000;
export const LIBRARY_PAGE_SIZE = 50;

export const EMPTY_LIBRARY_SNAPSHOT: LibrarySnapshot = Object.freeze({
  libraryId: null,
  libraries: [],
  entries: [],
  collections: [],
  memberships: [],
  minimumEntries: 8,
  requiredSenseCount: 2,
  includesLearnedSenses: true,
  totalCount: 0,
  matchingCount: 0,
  unfiledCount: 0,
  nextCursor: null,
  loadedAt: null,
  loading: false,
  refreshing: false,
  loadingMore: false,
  error: '',
});

export type LibraryData = Pick<LibrarySnapshot, 'libraryId' | 'libraries' | 'entries' | 'collections' | 'memberships' | 'totalCount' | 'matchingCount' | 'unfiledCount'>;
export type LibraryChange = (data: LibraryData, filter: LibraryFilter) => LibraryData;

type Layer = { change: LibraryChange; settledAt: number | null };
type View = { languageId: string; filter: LibraryFilter };

const library = new Map<string, LibrarySnapshot>();
const views = new Map<string, LibrarySnapshot>();
const viewFilters = new Map<string, View>();
const activeFilters = new Map<string, LibraryFilter>();
const layers = new Map<string, Layer[]>();
const listeners = new Set<() => void>();
const inflight = new Map<string, Promise<void>>();
const versions = new Map<string, number>();
const fetchVersions = new Map<string, number>();
const pendingSettles = new Map<string, Layer[]>();
const confirmedIds = new Map<string, string>();

export function confirmOptimisticId(optimisticId: string, id: string) {
  confirmedIds.set(optimisticId, id);
}

export function confirmedId(id: string) {
  return confirmedIds.get(id) ?? id;
}

function filterKey(filter: LibraryFilter) {
  return JSON.stringify([filter.libraryId, filter.query, filter.collectionId, filter.unfiled, filter.progress]);
}

function viewKey(languageId: string, filter: LibraryFilter) {
  return `${languageId}\u0000${filterKey(filter)}`;
}

function activeViewKey(languageId: string) {
  return viewKey(languageId, activeFilters.get(languageId) ?? ALL_LIBRARY_ENTRIES);
}

function languageViewKeys(languageId: string) {
  return [...viewFilters].filter(([, view]) => view.languageId === languageId).map(([key]) => key);
}

function notifyLibrary() {
  for (const listener of listeners) listener();
}

function publishView(languageId: string, key: string) {
  const base = library.get(key);
  const active = layers.get(languageId) ?? [];
  const filter = viewFilters.get(key)?.filter ?? ALL_LIBRARY_ENTRIES;
  if (!base) views.delete(key);
  else if (!active.length) views.set(key, base);
  else views.set(key, { ...base, ...active.reduce<LibraryData>((current, layer) => layer.change(current, filter), base) });
}

function publish(languageId: string) {
  for (const key of languageViewKeys(languageId)) publishView(languageId, key);
  notifyLibrary();
}

function setSnapshot(languageId: string, filter: LibraryFilter, snapshot: LibrarySnapshot) {
  const key = viewKey(languageId, filter);
  viewFilters.set(key, { languageId, filter });
  library.set(key, snapshot);
  publishView(languageId, key);
  notifyLibrary();
}

function removeLayer(languageId: string, layer: Layer) {
  const active = layers.get(languageId) ?? [];
  if (!active.includes(layer)) return;
  layers.set(languageId, active.filter((item) => item !== layer));
  publish(languageId);
}

function scheduleSettle(languageId: string, layer: Layer) {
  const queued = pendingSettles.get(languageId);
  if (queued) {
    queued.push(layer);
    return;
  }
  pendingSettles.set(languageId, [layer]);
  queueMicrotask(() => {
    const settling = pendingSettles.get(languageId) ?? [];
    pendingSettles.delete(languageId);
    void refreshLibrary(languageId);
    const version = versions.get(languageId) ?? 0;
    for (const item of settling) item.settledAt = version;
  });
}

function markOtherViewsStale(languageId: string) {
  const activeKey = activeViewKey(languageId);
  for (const key of languageViewKeys(languageId)) {
    const snapshot = library.get(key);
    if (key !== activeKey && snapshot?.loadedAt) library.set(key, { ...snapshot, loadedAt: 0 });
  }
}

export function refreshLibrary(languageId: string): Promise<void> {
  if (!library.has(activeViewKey(languageId))) return Promise.resolve();
  markOtherViewsStale(languageId);
  return loadLibrary(languageId, activeFilters.get(languageId) ?? ALL_LIBRARY_ENTRIES, { force: true });
}

export type LibraryChangeHandle = { replace: (change: LibraryChange) => void; rollback: () => void; settle: () => void };

export function changeLibrary(languageId: string, change: LibraryChange): LibraryChangeHandle {
  const layer: Layer = { change, settledAt: null };
  layers.set(languageId, [...(layers.get(languageId) ?? []), layer]);
  publish(languageId);
  return {
    replace(next) {
      if (!(layers.get(languageId) ?? []).includes(layer)) return;
      layer.change = next;
      publish(languageId);
    },
    rollback() {
      removeLayer(languageId, layer);
    },
    settle() {
      if (!(layers.get(languageId) ?? []).includes(layer) || !library.has(activeViewKey(languageId))) {
        removeLayer(languageId, layer);
        return;
      }
      scheduleSettle(languageId, layer);
    },
  };
}

export async function mutateLibrary<Result extends { error: { message: string } | null }>(languageId: string, change: LibraryChange, request: () => PromiseLike<Result>): Promise<Result> {
  const handle = changeLibrary(languageId, change);
  const result = await request();
  if (result.error) handle.rollback();
  else handle.settle();
  return result;
}

export function subscribeLibrary(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function librarySnapshot(languageId: string): LibrarySnapshot {
  return views.get(activeViewKey(languageId)) ?? EMPTY_LIBRARY_SNAPSHOT;
}

export function clearLibraryStore() {
  library.clear();
  views.clear();
  viewFilters.clear();
  activeFilters.clear();
  layers.clear();
  inflight.clear();
  versions.clear();
  fetchVersions.clear();
  pendingSettles.clear();
  confirmedIds.clear();
  notifyLibrary();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function records(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

function asText(value: unknown) {
  return typeof value === 'string' ? value : '';
}

function asCount(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function parseTranslations(value: unknown): ExampleTranslation[] {
  return records(value).map((item) => ({ id: asText(item.id), text: asText(item.text), answer_language_tag: asText(item.answer_language_tag) }));
}

function parseEntry(value: Record<string, unknown>): { entry: LibraryEntry; memberships: Membership[] } {
  const learningVocabularyEntryId = asText(value.learning_vocabulary_entry_id);
  return {
    entry: {
      id: asText(value.id),
      learningVocabularyEntryId,
      expression: asText(value.expression),
      progressState: progressStateFromContract(value.progress_state),
      audioClipPath: typeof value.audio_clip_path === 'string' ? value.audio_clip_path : null,
      audioClipDurationMs: typeof value.audio_clip_duration_ms === 'number' ? value.audio_clip_duration_ms : null,
      senses: records(value.senses).map((sense) => ({
        id: asText(sense.id),
        translations: parseTranslations(sense.translations),
        examples: records(sense.examples).map((example) => ({
          id: asText(example.id),
          text: asText(example.text),
          translations: parseTranslations(example.translations),
          audioClipPath: typeof example.audio_clip_path === 'string' ? example.audio_clip_path : null,
          audioClipDurationMs: typeof example.audio_clip_duration_ms === 'number' ? example.audio_clip_duration_ms : null,
        })),
      })),
    },
    memberships: (Array.isArray(value.collection_ids) ? value.collection_ids : [])
      .filter((id): id is string => typeof id === 'string')
      .map((id) => ({ collection_id: id, learning_vocabulary_entry_id: learningVocabularyEntryId })),
  };
}

type Page = Pick<LibrarySnapshot, 'libraryId' | 'entries' | 'memberships' | 'totalCount' | 'matchingCount' | 'unfiledCount' | 'nextCursor'>;

async function fetchPage(languageId: string, filter: LibraryFilter, cursor: string | null, limit: number): Promise<Page | { error: string }> {
  const { data, error } = await supabase.rpc('library_page', {
    p_learning_language_id: languageId,
    p_library_id: filter.libraryId,
    p_query: filter.query || null,
    p_collection_id: filter.collectionId,
    p_unfiled: filter.unfiled,
    p_progress_state: filter.progress ? progressStateContract(filter.progress) : null,
    p_cursor: cursor,
    p_limit: limit,
  });
  if (error) return { error: error.message };
  const page = isRecord(data) ? data : {};
  const parsed = records(page.entries).map(parseEntry);
  return {
    libraryId: typeof page.library_id === 'string' ? page.library_id : null,
    entries: parsed.map((item) => item.entry),
    memberships: parsed.flatMap((item) => item.memberships),
    totalCount: asCount(page.total_count),
    matchingCount: asCount(page.matching_count),
    unfiledCount: asCount(page.unfiled_count),
    nextCursor: typeof page.next_cursor === 'string' ? page.next_cursor : null,
  };
}

function parseReadiness(value: unknown): { minimumEntries: number; requiredSenseCount: number; includesLearnedSenses: boolean; byCollectionId: Map<string, { entryCount: number; eligibleSenseCount: number; canPractise: boolean }> } {
  const record = isRecord(value) ? value : {};
  const minimumEntries = typeof record.minimum_entries === 'number' ? record.minimum_entries : 8;
  const requiredSenseCount = typeof record.required_sense_count === 'number' ? record.required_sense_count : 2;
  const includesLearnedSenses = record.includes_learned_senses !== false;
  const byCollectionId = new Map<string, { entryCount: number; eligibleSenseCount: number; canPractise: boolean }>();
  for (const row of records(record.collections)) {
    if (typeof row.collection_id !== 'string') continue;
    byCollectionId.set(row.collection_id, {
      entryCount: asCount(row.entry_count),
      eligibleSenseCount: asCount(row.eligible_sense_count),
      canPractise: row.can_practise === true,
    });
  }
  return { minimumEntries, requiredSenseCount, includesLearnedSenses, byCollectionId };
}

type LibraryCollection = Collection & { libraryId: string };

function parseLibraries(value: unknown): LibrarySummary[] {
  return records(value).map((item) => ({
    id: asText(item.id),
    name: asText(item.name),
    description: typeof item.description === 'string' ? item.description : null,
    answerLanguageTag: asText(item.answer_language_tag),
    isDefault: item.is_default === true,
    isPrimary: item.is_primary === true,
    published: item.visibility === 'published',
    isCopy: item.is_copy === true,
    isTheme: item.is_theme === true,
    sourceAuthorUsername: typeof item.source_author_username === 'string' ? item.source_author_username : null,
    addCount: asCount(item.add_count),
    entryCount: asCount(item.entry_count),
    collectionCount: asCount(item.collection_count),
  }));
}

export async function fetchLibraries(languageId: string): Promise<{ libraries: LibrarySummary[] } | { error: string }> {
  const { data, error } = await supabase.rpc('library_overview', { p_learning_language_id: languageId });
  if (error) return { error: error.message };
  return { libraries: parseLibraries(data) };
}

async function fetchCollections(languageId: string): Promise<{ collections: LibraryCollection[]; minimumEntries: number; requiredSenseCount: number; includesLearnedSenses: boolean } | { error: string }> {
  const [{ data: collectionData, error: collectionError }, { data: readinessData, error: readinessError }] = await Promise.all([
    supabase.from('collections').select('id,name,library_id').eq('learning_language_id', languageId).order('created_at'),
    supabase.rpc('collection_practice_readiness', { p_learning_language_id: languageId }),
  ]);
  if (collectionError) return { error: collectionError.message };
  if (readinessError) return { error: readinessError.message };
  const { minimumEntries, requiredSenseCount, includesLearnedSenses, byCollectionId } = parseReadiness(readinessData);
  const collections = ((collectionData ?? []) as { id: string; name: string; library_id: string }[]).map((collection) => {
    const readiness = byCollectionId.get(collection.id);
    return {
      id: collection.id,
      libraryId: collection.library_id,
      name: collection.name,
      entryCount: readiness?.entryCount ?? 0,
      eligibleSenseCount: readiness?.eligibleSenseCount ?? 0,
      canPractise: readiness?.canPractise ?? false,
    };
  });
  return { collections, minimumEntries, requiredSenseCount, includesLearnedSenses };
}

function storedSnapshot(languageId: string, filter: LibraryFilter) {
  return library.get(viewKey(languageId, filter));
}

function placeholderSnapshot(languageId: string, filter: LibraryFilter): { snapshot: LibrarySnapshot; showsData: boolean } {
  const shown = library.get(activeViewKey(languageId));
  if (!shown || shown.loadedAt === null) return { snapshot: EMPTY_LIBRARY_SNAPSHOT, showsData: false };
  const shownFilter = activeFilters.get(languageId) ?? ALL_LIBRARY_ENTRIES;
  if (filter.libraryId !== shownFilter.libraryId && filter.libraryId !== shown.libraryId) return { snapshot: { ...EMPTY_LIBRARY_SNAPSHOT, libraryId: filter.libraryId, libraries: shown.libraries }, showsData: false };
  return { snapshot: { ...shown, loadedAt: null, nextCursor: null, loadingMore: false }, showsData: true };
}

async function fetchLibrary(languageId: string, filter: LibraryFilter, version: number, limit: number) {
  const key = viewKey(languageId, filter);
  const [page, collections, libraries] = await Promise.all([fetchPage(languageId, filter, null, limit), fetchCollections(languageId), fetchLibraries(languageId)]);
  if (fetchVersions.get(key) !== version) return;
  const current = storedSnapshot(languageId, filter) ?? EMPTY_LIBRARY_SNAPSHOT;
  const failure = 'error' in page ? page.error : 'error' in collections ? collections.error : 'error' in libraries ? libraries.error : '';
  if (failure || 'error' in page || 'error' in collections || 'error' in libraries) {
    setSnapshot(languageId, filter, { ...current, loading: false, refreshing: false, error: failure });
    return;
  }
  layers.set(languageId, (layers.get(languageId) ?? []).filter((layer) => layer.settledAt === null || layer.settledAt > version));
  const shownCollections = collections.collections.filter((collection) => collection.libraryId === page.libraryId).map(({ id, name, entryCount, eligibleSenseCount, canPractise }) => ({ id, name, entryCount, eligibleSenseCount, canPractise }));
  setSnapshot(languageId, filter, { ...page, ...libraries, minimumEntries: collections.minimumEntries, requiredSenseCount: collections.requiredSenseCount, includesLearnedSenses: collections.includesLearnedSenses, collections: shownCollections, loadedAt: Date.now(), loading: false, refreshing: false, loadingMore: false, error: '' });
}

export async function loadLibrary(languageId: string, filter: LibraryFilter = ALL_LIBRARY_ENTRIES, options: { force?: boolean } = {}): Promise<void> {
  const force = options.force ?? false;
  const key = viewKey(languageId, filter);
  const previousKey = activeViewKey(languageId);
  const placeholder = key === previousKey ? null : placeholderSnapshot(languageId, filter);
  activeFilters.set(languageId, filter);
  const current = library.get(key);
  if (key !== previousKey) notifyLibrary();
  const isFresh = current?.loadedAt != null && Date.now() - current.loadedAt < LIBRARY_STALE_AFTER_MS;
  if (!force && isFresh) return;
  const existingLoad = inflight.get(key);
  if (!force && existingLoad) return existingLoad;
  const version = (versions.get(languageId) ?? 0) + 1;
  versions.set(languageId, version);
  fetchVersions.set(key, version);
  const base = current ?? placeholder?.snapshot ?? EMPTY_LIBRARY_SNAPSHOT;
  const showsData = base.loadedAt !== null || (!current && Boolean(placeholder?.showsData));
  setSnapshot(languageId, filter, { ...base, loading: !showsData, refreshing: showsData, loadingMore: false, error: '' });
  const pendingPage = current?.loadingMore ? LIBRARY_PAGE_SIZE : 0;
  const limit = Math.min(Math.max(current?.loadedAt != null ? current.entries.length + pendingPage : 0, LIBRARY_PAGE_SIZE), 500);
  const promise = fetchLibrary(languageId, filter, version, limit);
  inflight.set(key, promise);
  try {
    await promise;
  } finally {
    if (inflight.get(key) === promise) inflight.delete(key);
  }
}

export function revalidateLibrary(languageId: string): Promise<void> {
  const existingLoad = inflight.get(activeViewKey(languageId));
  if (existingLoad) return existingLoad;
  markOtherViewsStale(languageId);
  return loadLibrary(languageId, activeFilters.get(languageId) ?? ALL_LIBRARY_ENTRIES, { force: true });
}

export async function loadMoreLibrary(languageId: string): Promise<void> {
  const filter = activeFilters.get(languageId) ?? ALL_LIBRARY_ENTRIES;
  const key = viewKey(languageId, filter);
  const current = library.get(key);
  if (!current?.nextCursor || current.loadingMore || current.loading || current.refreshing) return;
  const version = fetchVersions.get(key);
  setSnapshot(languageId, filter, { ...current, loadingMore: true, error: '' });
  const page = await fetchPage(languageId, filter, current.nextCursor, LIBRARY_PAGE_SIZE);
  const latest = library.get(key);
  if (!latest || fetchVersions.get(key) !== version) return;
  if ('error' in page) {
    setSnapshot(languageId, filter, { ...latest, loadingMore: false, error: page.error });
    return;
  }
  const knownIds = new Set(latest.entries.map((entry) => entry.learningVocabularyEntryId));
  const added = page.entries.filter((entry) => !knownIds.has(entry.learningVocabularyEntryId));
  const addedIds = new Set(added.map((entry) => entry.learningVocabularyEntryId));
  setSnapshot(languageId, filter, {
    ...latest,
    entries: [...latest.entries, ...added],
    memberships: [...latest.memberships, ...page.memberships.filter((membership) => addedIds.has(membership.learning_vocabulary_entry_id))],
    totalCount: page.totalCount,
    matchingCount: page.matchingCount,
    unfiledCount: page.unfiledCount,
    nextCursor: page.nextCursor,
    loadingMore: false,
  });
}
