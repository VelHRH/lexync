import type { Collection, LibraryChange, LibraryData, LibraryEntry, LibraryFilter, LibrarySummary, Sense } from './libraryStore';
import { normalizeSearchText } from './searchText';

const OPTIMISTIC_PREFIX = 'optimistic-';

export function optimisticId() {
  return `${OPTIMISTIC_PREFIX}${crypto.randomUUID()}`;
}

export function isOptimisticId(id: string) {
  return id.startsWith(OPTIMISTIC_PREFIX);
}

export function combineChanges(...changes: LibraryChange[]): LibraryChange {
  return (data, filter) => changes.reduce((current, change) => change(current, filter), data);
}

function hasMembership(data: LibraryData, collectionId: string, learningVocabularyEntryId: string) {
  return data.memberships.some((membership) => membership.collection_id === collectionId && membership.learning_vocabulary_entry_id === learningVocabularyEntryId);
}

function isFiled(memberships: LibraryData['memberships'], learningVocabularyEntryId: string) {
  return memberships.some((membership) => membership.learning_vocabulary_entry_id === learningVocabularyEntryId);
}

function unfiledDelta(data: LibraryData, memberships: LibraryData['memberships'], learningVocabularyEntryId: string) {
  if (!data.entries.some((entry) => entry.learningVocabularyEntryId === learningVocabularyEntryId)) return 0;
  return Number(!isFiled(memberships, learningVocabularyEntryId)) - Number(!isFiled(data.memberships, learningVocabularyEntryId));
}

function adjustEntryCount(collections: Collection[], collectionId: string, delta: number) {
  return collections.map((collection) => collection.id === collectionId ? { ...collection, entryCount: Math.max(collection.entryCount + delta, 0) } : collection);
}

export function addMembership(collectionId: string, learningVocabularyEntryId: string): LibraryChange {
  return (data) => {
    if (hasMembership(data, collectionId, learningVocabularyEntryId)) return data;
    const memberships = [...data.memberships, { collection_id: collectionId, learning_vocabulary_entry_id: learningVocabularyEntryId }];
    return {
      ...data,
      memberships,
      collections: adjustEntryCount(data.collections, collectionId, 1),
      unfiledCount: Math.max(data.unfiledCount + unfiledDelta(data, memberships, learningVocabularyEntryId), 0),
    };
  };
}

export function removeMembership(collectionId: string, learningVocabularyEntryId: string): LibraryChange {
  return (data) => {
    if (!hasMembership(data, collectionId, learningVocabularyEntryId)) return data;
    const memberships = data.memberships.filter((membership) => !(membership.collection_id === collectionId && membership.learning_vocabulary_entry_id === learningVocabularyEntryId));
    return {
      ...data,
      memberships,
      collections: adjustEntryCount(data.collections, collectionId, -1),
      unfiledCount: data.unfiledCount + unfiledDelta(data, memberships, learningVocabularyEntryId),
    };
  };
}

export function addCollection(id: string, name: string): LibraryChange {
  return (data) => data.collections.some((collection) => collection.id === id) ? data : {
    ...data,
    collections: [...data.collections, { id, name, entryCount: 0, eligibleSenseCount: 0, canPractise: false }],
  };
}

export function renameCollection(id: string, name: string): LibraryChange {
  return (data) => ({ ...data, collections: data.collections.map((collection) => collection.id === id ? { ...collection, name } : collection) });
}

export function removeCollection(id: string): LibraryChange {
  return (data) => ({
    ...data,
    collections: data.collections.filter((collection) => collection.id !== id),
    memberships: data.memberships.filter((membership) => membership.collection_id !== id),
  });
}

export function changeLibraries(change: (libraries: LibrarySummary[]) => LibrarySummary[]): LibraryChange {
  return (data) => ({ ...data, libraries: change(data.libraries) });
}

export function captureLibraryId(libraries: LibrarySummary[], answerLanguageTag: string) {
  return (libraries.find((library) => library.isDefault && library.answerLanguageTag === answerLanguageTag) ?? libraries.find((library) => library.isPrimary))?.id ?? null;
}

function countCapturedEntry(libraries: LibrarySummary[], libraryId: string | null) {
  return libraries.map((library) => library.id === libraryId ? { ...library, entryCount: library.entryCount + 1 } : library);
}

export function replaceEntry(entry: LibraryEntry): LibraryChange {
  return (data) => ({ ...data, entries: data.entries.map((item) => item.id === entry.id ? entry : item) });
}

export function removeEntry(entryId: string): LibraryChange {
  return (data) => {
    const removed = data.entries.find((item) => item.id === entryId);
    if (!removed) return data;
    return {
      ...data,
      entries: data.entries.filter((item) => item.id !== entryId),
      totalCount: Math.max(data.totalCount - 1, 0),
      matchingCount: Math.max(data.matchingCount - 1, 0),
      unfiledCount: Math.max(data.unfiledCount - Number(!isFiled(data.memberships, removed.learningVocabularyEntryId)), 0),
    };
  };
}

export function moveEntry(entry: LibraryEntry, fromLibraryId: string, toLibraryId: string): LibraryChange {
  return (data, filter) => {
    const libraries = data.libraries.map((library) => {
      if (library.id === fromLibraryId) return { ...library, entryCount: Math.max(library.entryCount - 1, 0) };
      if (library.id === toLibraryId) return { ...library, entryCount: library.entryCount + 1 };
      return library;
    });
    if (data.libraryId !== fromLibraryId) return { ...data, libraries };
    const leftCollectionIds = new Set(data.memberships.filter((membership) => membership.learning_vocabulary_entry_id === entry.learningVocabularyEntryId).map((membership) => membership.collection_id));
    const removed = removeEntry(entry.id)(data, filter);
    return {
      ...removed,
      libraries,
      memberships: removed.memberships.filter((membership) => membership.learning_vocabulary_entry_id !== entry.learningVocabularyEntryId),
      collections: removed.collections.map((collection) => leftCollectionIds.has(collection.id) ? { ...collection, entryCount: Math.max(collection.entryCount - 1, 0) } : collection),
    };
  };
}

export function removeLibrary(libraryId: string): LibraryChange {
  return changeLibraries((libraries) => {
    const removed = libraries.find((library) => library.id === libraryId);
    const remaining = libraries.filter((library) => library.id !== libraryId);
    if (!removed?.isDefault) return remaining;
    const heirId = remaining.find((library) => library.answerLanguageTag === removed.answerLanguageTag)?.id;
    return remaining.map((library) => library.id === heirId ? { ...library, isDefault: true } : library);
  });
}

export function setEntryAudioClip(learningVocabularyEntryId: string, audioClipPath: string | null, audioClipDurationMs: number | null): LibraryChange {
  return (data) => ({
    ...data,
    entries: data.entries.map((item) => item.learningVocabularyEntryId === learningVocabularyEntryId ? { ...item, audioClipPath, audioClipDurationMs } : item),
  });
}

export function setExampleAudioClip(exampleId: string, audioClipPath: string | null, audioClipDurationMs: number | null): LibraryChange {
  return (data) => ({
    ...data,
    entries: data.entries.map((entry) => entry.senses.some((sense) => sense.examples.some((example) => example.id === exampleId))
      ? { ...entry, senses: entry.senses.map((sense) => ({ ...sense, examples: sense.examples.map((example) => example.id === exampleId ? { ...example, audioClipPath, audioClipDurationMs } : example) })) }
      : entry),
  });
}

function capturedEntryMatches(filter: LibraryFilter, texts: string[]) {
  if (filter.collectionId || filter.progress) return false;
  const query = normalizeSearchText(filter.query);
  return !query || texts.some((text) => normalizeSearchText(text).includes(query));
}

export function captureEntry({ expression, translation, answerLanguageTag, example, exampleTranslation, senseId, createNewSense, libraryId }: { expression: string; translation: string; answerLanguageTag: string; example: string; exampleTranslation: string; senseId: string | null; createNewSense: boolean; libraryId: string | null }): LibraryChange {
  const cleanExpression = expression.trim();
  const translationItem = { id: optimisticId(), text: translation.trim(), answer_language_tag: answerLanguageTag };
  const exampleItems = example.trim()
    ? [{ id: optimisticId(), text: example.trim(), translations: exampleTranslation.trim() ? [{ id: optimisticId(), text: exampleTranslation.trim(), answer_language_tag: answerLanguageTag }] : [], audioClipPath: null, audioClipDurationMs: null }]
    : [];
  const newSense: Sense = { id: optimisticId(), translations: [translationItem], examples: exampleItems };
  const entryId = optimisticId();
  return (data, filter) => {
    const key = normalizeSearchText(cleanExpression);
    const targetLibraryId = libraryId ?? captureLibraryId(data.libraries, answerLanguageTag);
    if (targetLibraryId && data.libraryId && targetLibraryId !== data.libraryId) return data;
    const existing = data.entries.find((item) => normalizeSearchText(item.expression) === key);
    const libraries = existing ? data.libraries : countCapturedEntry(data.libraries, targetLibraryId);
    if (!existing && !capturedEntryMatches(filter, [cleanExpression, translationItem.text])) {
      return { ...data, libraries, totalCount: data.totalCount + 1, unfiledCount: data.unfiledCount + 1 };
    }
    if (!existing) {
      return {
        ...data,
        libraries,
        entries: [{ id: entryId, learningVocabularyEntryId: optimisticId(), expression: cleanExpression, senses: [newSense], progressState: null, audioClipPath: null, audioClipDurationMs: null }, ...data.entries],
        totalCount: data.totalCount + 1,
        matchingCount: data.matchingCount + 1,
        unfiledCount: data.unfiledCount + 1,
      };
    }
    const targetSenseId = createNewSense ? null : senseId ?? (existing.senses.length === 1 ? existing.senses[0].id : null);
    const senses = targetSenseId
      ? existing.senses.map((sense) => {
        if (sense.id !== targetSenseId) return sense;
        const duplicate = sense.translations.some((item) => normalizeSearchText(item.text) === normalizeSearchText(translationItem.text));
        return { ...sense, translations: duplicate ? sense.translations : [...sense.translations, translationItem], examples: [...sense.examples, ...exampleItems] };
      })
      : [...existing.senses, newSense];
    return { ...data, entries: data.entries.map((item) => item.id === existing.id ? { ...existing, senses } : item) };
  };
}
