'use client';

import type { Translation } from '../components/VocabularyCaptureDialog';
import { normalizeSearchText } from './searchText';
import { parseVocabularyProgressStates, type VocabularyProgressState } from './vocabularyProgress';
import { supabase } from './supabase';

export type ExampleTranslation = { id: string; text: string; answer_language_tag: string };
export type Example = { id: string; text: string; translations: ExampleTranslation[] };
export type Sense = { id: string; translations: Translation[]; examples: Example[] };
export type LibraryEntry = { id: string; learningVocabularyEntryId: string; expression: string; senses: Sense[]; progressState: VocabularyProgressState | null; audioClipPath: string | null; audioClipDurationMs: number | null };
export type Collection = { id: string; name: string; entryCount: number; eligibleSenseCount: number; canPractise: boolean };
export type Membership = { collection_id: string; learning_vocabulary_entry_id: string };

export type LibrarySnapshot = {
  entries: LibraryEntry[];
  collections: Collection[];
  memberships: Membership[];
  minimumEntries: number;
  loadedAt: number | null;
  loading: boolean;
  refreshing: boolean;
  error: string;
};

export const LIBRARY_STALE_AFTER_MS = 60_000;

export const EMPTY_LIBRARY_SNAPSHOT: LibrarySnapshot = Object.freeze({
  entries: [],
  collections: [],
  memberships: [],
  minimumEntries: 8,
  loadedAt: null,
  loading: false,
  refreshing: false,
  error: '',
});

type InternalSnapshot = LibrarySnapshot & { pairIdsKey: string };

export type LibraryData = Pick<LibrarySnapshot, 'entries' | 'collections' | 'memberships'>;
export type LibraryChange = (data: LibraryData) => LibraryData;

type Layer = { change: LibraryChange; settledAt: number | null };

const library = new Map<string, InternalSnapshot>();
const views = new Map<string, LibrarySnapshot>();
const layers = new Map<string, Layer[]>();
const listeners = new Set<() => void>();
const inflight = new Map<string, { key: string; promise: Promise<void> }>();
const versions = new Map<string, number>();
const requestedPairIds = new Map<string, string[]>();
const pendingSettles = new Map<string, Layer[]>();
const confirmedIds = new Map<string, string>();

export function confirmOptimisticId(optimisticId: string, id: string) {
  confirmedIds.set(optimisticId, id);
}

export function confirmedId(id: string) {
  return confirmedIds.get(id) ?? id;
}

function notifyLibrary() {
  for (const listener of listeners) listener();
}

function publish(languageId: string) {
  const base = library.get(languageId);
  const active = layers.get(languageId) ?? [];
  if (!active.length) {
    if (base) views.set(languageId, base);
    else views.delete(languageId);
  } else {
    const start = base ?? EMPTY_LIBRARY_SNAPSHOT;
    const data = active.reduce<LibraryData>((current, layer) => layer.change(current), { entries: start.entries, collections: start.collections, memberships: start.memberships });
    views.set(languageId, { ...start, ...data });
  }
  notifyLibrary();
}

function setSnapshot(languageId: string, snapshot: InternalSnapshot) {
  library.set(languageId, snapshot);
  publish(languageId);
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

export function refreshLibrary(languageId: string): Promise<void> {
  if (!library.has(languageId)) return Promise.resolve();
  const pairIds = requestedPairIds.get(languageId) ?? library.get(languageId)?.pairIdsKey.split(',').filter(Boolean) ?? [];
  return loadLibrary(languageId, pairIds, { force: true });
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
      if (!(layers.get(languageId) ?? []).includes(layer) || !library.has(languageId)) {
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
  return views.get(languageId) ?? EMPTY_LIBRARY_SNAPSHOT;
}

export function clearLibraryStore() {
  library.clear();
  views.clear();
  layers.clear();
  inflight.clear();
  versions.clear();
  requestedPairIds.clear();
  pendingSettles.clear();
  confirmedIds.clear();
  notifyLibrary();
}

function pairIdsKey(pairIds: string[]) {
  return [...pairIds].sort().join(',');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function parseReadiness(value: unknown): { minimumEntries: number; byCollectionId: Map<string, { entryCount: number; eligibleSenseCount: number; canPractise: boolean }> } {
  const record = isRecord(value) ? value : {};
  const minimumEntries = typeof record.minimum_entries === 'number' ? record.minimum_entries : 8;
  const rows = Array.isArray(record.collections) ? record.collections : [];
  const byCollectionId = new Map<string, { entryCount: number; eligibleSenseCount: number; canPractise: boolean }>();
  for (const row of rows) {
    if (!isRecord(row) || typeof row.collection_id !== 'string') continue;
    byCollectionId.set(row.collection_id, {
      entryCount: typeof row.entry_count === 'number' ? row.entry_count : 0,
      eligibleSenseCount: typeof row.eligible_sense_count === 'number' ? row.eligible_sense_count : 0,
      canPractise: row.can_practise === true,
    });
  }
  return { minimumEntries, byCollectionId };
}

async function fetchEntries(pairIds: string[]): Promise<{ entries: LibraryEntry[] } | { error: string }> {
  if (!pairIds.length) return { entries: [] };
  const { data, error } = await supabase.from('vocabulary_entries').select('id,learning_vocabulary_entry_id,expression,study_pair_id').in('study_pair_id', pairIds).order('created_at').order('id');
  if (error) return { error: error.message };
  const entryIds = (data ?? []).map((entry) => entry.id);
  const learningEntryIds = [...new Set((data ?? []).map((entry) => entry.learning_vocabulary_entry_id))];
  const [{ data: senses, error: sensesError }, { data: learningEntries, error: learningEntriesError }] = await Promise.all([
    entryIds.length
      ? supabase.from('senses').select('id,vocabulary_entry_id').in('vocabulary_entry_id', entryIds).order('created_at')
      : Promise.resolve({ data: [], error: null }),
    learningEntryIds.length
      ? supabase.from('learning_vocabulary_entries').select('id,audio_clip_path,audio_clip_duration_ms').in('id', learningEntryIds)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (sensesError) return { error: sensesError.message };
  if (learningEntriesError) return { error: learningEntriesError.message };
  const senseIds = (senses ?? []).map((sense) => sense.id);
  const [{ data: translations, error: translationsError }, { data: exampleLinks, error: examplesError }] = senseIds.length
    ? await Promise.all([
      supabase.from('translations').select('id,sense_id,text,answer_language_tag').in('sense_id', senseIds).order('created_at'),
      supabase.from('sense_examples').select('sense_id,example:examples!inner(id,text,created_at)').in('sense_id', senseIds),
    ])
    : [{ data: [], error: null }, { data: [], error: null }];
  if (translationsError || examplesError) return { error: translationsError?.message ?? examplesError?.message ?? 'Vocabulary details could not be loaded.' };
  const examples = (exampleLinks ?? [])
    .map((link) => ({ sense_id: link.sense_id as string, ...(link.example as unknown as { id: string; text: string; created_at: string }) }))
    .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
  const exampleIds = [...new Set(examples.map((example) => example.id))];
  const { data: exampleTranslations, error: exampleTranslationsError } = exampleIds.length
    ? await supabase.from('example_translations').select('id,example_id,text,answer_language_tag').in('example_id', exampleIds).order('created_at')
    : { data: [], error: null };
  if (exampleTranslationsError) return { error: exampleTranslationsError.message };
  const audioClips = new Map((learningEntries ?? []).map((item) => [item.id as string, item]));
  const merged = new Map<string, LibraryEntry>();
  for (const entry of data ?? []) {
    const key = normalizeSearchText(entry.expression);
    const nextSenses = (senses ?? []).filter((sense) => sense.vocabulary_entry_id === entry.id).map((sense) => ({
      id: sense.id,
      translations: (translations ?? []).filter((item) => item.sense_id === sense.id),
      examples: examples.filter((item) => item.sense_id === sense.id).map(({ id, text }) => ({
        id,
        text,
        translations: (exampleTranslations ?? []).filter((item) => item.example_id === id),
      })),
    }));
    const existing = merged.get(key);
    if (existing) {
      existing.senses = [...existing.senses, ...nextSenses];
    } else {
      const clip = audioClips.get(entry.learning_vocabulary_entry_id);
      merged.set(key, {
        id: entry.id,
        learningVocabularyEntryId: entry.learning_vocabulary_entry_id,
        expression: entry.expression.trim(),
        progressState: null,
        senses: nextSenses,
        audioClipPath: typeof clip?.audio_clip_path === 'string' ? clip.audio_clip_path : null,
        audioClipDurationMs: typeof clip?.audio_clip_duration_ms === 'number' ? clip.audio_clip_duration_ms : null,
      });
    }
  }
  return { entries: [...merged.values()].reverse() };
}

async function fetchCollections(languageId: string): Promise<{ collections: Collection[]; memberships: Membership[]; minimumEntries: number } | { error: string }> {
  const [{ data: collectionData, error: collectionError }, { data: membershipData, error: membershipError }, { data: readinessData, error: readinessError }] = await Promise.all([
    supabase.from('collections').select('id,name').eq('learning_language_id', languageId).order('created_at'),
    supabase.from('collection_memberships').select('collection_id,learning_vocabulary_entry_id').eq('learning_language_id', languageId),
    supabase.rpc('collection_practice_readiness', { p_learning_language_id: languageId }),
  ]);
  if (collectionError) return { error: collectionError.message };
  if (membershipError) return { error: membershipError.message };
  if (readinessError) return { error: readinessError.message };
  const collectionRows = (collectionData ?? []) as { id: string; name: string }[];
  const { minimumEntries, byCollectionId } = parseReadiness(readinessData);
  const nextCollections: Collection[] = collectionRows.map((collection) => {
    const readiness = byCollectionId.get(collection.id);
    return {
      id: collection.id,
      name: collection.name,
      entryCount: readiness?.entryCount ?? 0,
      eligibleSenseCount: readiness?.eligibleSenseCount ?? 0,
      canPractise: readiness?.canPractise ?? false,
    };
  });
  return { collections: nextCollections, memberships: (membershipData ?? []) as Membership[], minimumEntries };
}

async function fetchProgressStates(languageId: string): Promise<{ states: Map<string, VocabularyProgressState> } | { error: string }> {
  const { data, error } = await supabase.rpc('vocabulary_progress_states', { p_learning_language_id: languageId });
  if (error) return { error: error.message };
  return { states: parseVocabularyProgressStates(data) };
}

function commitError(languageId: string, version: number, message: string) {
  if (versions.get(languageId) !== version) return;
  const current = library.get(languageId) ?? { ...EMPTY_LIBRARY_SNAPSHOT, pairIdsKey: '' };
  setSnapshot(languageId, { ...current, loading: false, refreshing: false, error: message });
}

function commitSuccess(languageId: string, version: number, key: string, entries: LibraryEntry[], collections: Collection[], memberships: Membership[], minimumEntries: number) {
  if (versions.get(languageId) !== version) return;
  layers.set(languageId, (layers.get(languageId) ?? []).filter((layer) => layer.settledAt === null || layer.settledAt > version));
  setSnapshot(languageId, { entries, collections, memberships, minimumEntries, loadedAt: Date.now(), loading: false, refreshing: false, error: '', pairIdsKey: key });
}

async function fetchLibrary(languageId: string, pairIds: string[], key: string, version: number) {
  const [entriesResult, collectionsResult, statesResult] = await Promise.all([fetchEntries(pairIds), fetchCollections(languageId), fetchProgressStates(languageId)]);
  if ('error' in entriesResult) {
    commitError(languageId, version, entriesResult.error);
    return;
  }
  if ('error' in collectionsResult) {
    commitError(languageId, version, collectionsResult.error);
    return;
  }
  if ('error' in statesResult) {
    commitError(languageId, version, statesResult.error);
    return;
  }
  const entries = entriesResult.entries.map((entry) => ({ ...entry, progressState: statesResult.states.get(entry.learningVocabularyEntryId) ?? null }));
  commitSuccess(languageId, version, key, entries, collectionsResult.collections, collectionsResult.memberships, collectionsResult.minimumEntries);
}

export async function loadLibrary(languageId: string, pairIds: string[], options: { force?: boolean } = {}): Promise<void> {
  const force = options.force ?? false;
  const key = pairIdsKey(pairIds);
  requestedPairIds.set(languageId, pairIds);
  const current = library.get(languageId);
  const hasCommittedData = Boolean(current) && current!.loadedAt !== null;
  const matchesCommittedPairIds = !pairIds.length || current?.pairIdsKey === key;
  const isFresh = hasCommittedData && matchesCommittedPairIds && Date.now() - current!.loadedAt! < LIBRARY_STALE_AFTER_MS;
  if (!force && isFresh) return;
  const existingLoad = inflight.get(languageId);
  if (!force && existingLoad && existingLoad.key === key) return existingLoad.promise;
  const version = (versions.get(languageId) ?? 0) + 1;
  versions.set(languageId, version);
  const base: InternalSnapshot = current ?? { ...EMPTY_LIBRARY_SNAPSHOT, pairIdsKey: '' };
  setSnapshot(languageId, { ...base, loading: base.loadedAt === null, refreshing: base.loadedAt !== null, error: '' });
  const promise = fetchLibrary(languageId, pairIds, key, version);
  inflight.set(languageId, { key, promise });
  try {
    await promise;
  } finally {
    const stored = inflight.get(languageId);
    if (stored && stored.promise === promise) inflight.delete(languageId);
  }
}

export function revalidateLibrary(languageId: string, pairIds: string[]): Promise<void> {
  const existingLoad = inflight.get(languageId);
  if (existingLoad && existingLoad.key === pairIdsKey(pairIds)) return existingLoad.promise;
  return loadLibrary(languageId, pairIds, { force: true });
}
