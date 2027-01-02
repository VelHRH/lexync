'use client';

import type { FormEvent } from 'react';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useToast } from '@lexync/design-system/toast';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { supabase } from '../lib/supabase';
import { EMPTY_LIBRARY_SNAPSHOT, changeLibrary, confirmOptimisticId, confirmedId, loadLibrary, loadMoreLibrary, librarySnapshot, mutateLibrary, refreshLibrary, revalidateLibrary, subscribeLibrary, type Collection, type LibraryChange, type LibraryEntry, type LibraryFilter, type LibrarySummary } from '../lib/libraryStore';
import { addCollection, addMembership, changeLibraries, combineChanges, isOptimisticId, moveEntry, optimisticId, removeEntry, removeLibrary, removeMembership, replaceEntry } from '../lib/libraryChanges';
import { normalizeSearchText } from '../lib/searchText';
import { AllCollectionsDialog } from './AllCollectionsDialog';
import { CollectionDialogs, type CollectionDialogRequest } from './CollectionDialogs';
import { SearchablePicker, type SearchablePickerOption } from './SearchablePicker';
import { VocabularyCaptureDialog } from './VocabularyCaptureDialog';
import { VocabularyEntryDeleteDialog } from './VocabularyEntryDeleteDialog';
import { PROGRESS_STATE_LABELS } from '../lib/vocabularyProgress';
import { ALL_VOCABULARY_SCOPE, LibraryCollectionPicker, NO_COLLECTION_SCOPE } from './LibraryCollectionPicker';
import { LibraryFilterBar, type ProgressFilter } from './LibraryFilterBar';
import { LibraryScopeBanner } from './LibraryScopeBanner';
import { PractiseButton } from './PractiseButton';
import { VocabularyEntryCard } from './VocabularyEntryCard';
import { VocabularyEntryEditor, draftEntry, toDraft, type EntryDraft } from './VocabularyEntryEditor';
import { ActionsMenu } from './ActionsMenu';
import { LibraryDeleteDialog, LibraryDialog, type LibraryDialogRequest } from './LibraryDialogs';
import { LibraryPublishDialog } from './LibraryPublishDialog';
import { LibrarySwitcher } from './LibrarySwitcher';
import { continueThemeLesson, type ThemeArtistProposal } from '../lib/themes/continue';
import { ThemeProposal } from './ThemeProposal';
import { TRANSFER_WORDS, VocabularyEntryTransferDialog, entriesNoun, skippedEntriesSentence } from './VocabularyEntryTransferDialog';
import { VocabularySelectionBar } from './VocabularySelectionBar';
import { VocabularySelectionTransferDialog } from './VocabularySelectionTransferDialog';
import { fetchMatchingEntryIds, transferDestination, transferEntries, transferEntry, type EntryTransfer, type TransferCollection } from '../lib/entryTransfers';

type LearningLanguage = { id: string; languageTag: string };

const SEARCH_DELAY_MS = 250;
const NO_ENTRY_IDS: ReadonlySet<string> = new Set();

function libraryHref(libraryId: string | null, collectionId: string) {
  const params = new URLSearchParams();
  if (libraryId) params.set('library', libraryId);
  if (collectionId) params.set('collection', collectionId);
  const search = params.toString();
  return search ? `/library?${search}` : '/library';
}

function parseCandidates(value: unknown): SearchablePickerOption[] {
  return (Array.isArray(value) ? value : []).flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const candidate = item as { learning_vocabulary_entry_id?: unknown; expression?: unknown; translations?: unknown };
    if (typeof candidate.learning_vocabulary_entry_id !== 'string' || typeof candidate.expression !== 'string') return [];
    const keywords = Array.isArray(candidate.translations) ? candidate.translations.filter((text): text is string => typeof text === 'string') : [];
    return [{ id: candidate.learning_vocabulary_entry_id, label: candidate.expression, keywords }];
  });
}

export function VocabularyLibrary({ activeLessonId, onEntriesChanged, language, languageLabel }: { activeLessonId: string | null; onEntriesChanged: () => Promise<void>; language: LearningLanguage; languageLabel: string }) {
  const searchParams = useSearchParams();
  const router = useRouter();
  const snapshot = useSyncExternalStore(subscribeLibrary, () => librarySnapshot(language.id), () => EMPTY_LIBRARY_SNAPSHOT);
  const { entries, collections, memberships, minimumEntries, requiredSenseCount, includesLearnedSenses, totalCount, matchingCount, unfiledCount, libraries } = snapshot;
  const [showForm, setShowForm] = useState(false);
  const [notice, setNotice] = useState('');
  const [draft, setDraft] = useState<EntryDraft | null>(null);
  const [query, setQuery] = useState('');
  const [searchedQuery, setSearchedQuery] = useState('');
  const [candidates, setCandidates] = useState<{ collectionId: string; options: SearchablePickerOption[] }>({ collectionId: '', options: [] });
  const [progress, setProgress] = useState<ProgressFilter>('all');
  const [collectionRequest, setCollectionRequest] = useState<CollectionDialogRequest | null>(null);
  const [entryToDelete, setEntryToDelete] = useState<LibraryEntry | null>(null);
  const [entryToAddId, setEntryToAddId] = useState('');
  const [practiceStarting, setPracticeStarting] = useState(false);
  const [themeProposal, setThemeProposal] = useState<ThemeArtistProposal | null>(null);
  const [showAllCollections, setShowAllCollections] = useState(false);
  const [libraryRequest, setLibraryRequest] = useState<LibraryDialogRequest | null>(null);
  const [libraryMenuOpen, setLibraryMenuOpen] = useState(false);
  const [libraryToPublish, setLibraryToPublish] = useState<LibrarySummary | null>(null);
  const [libraryToDelete, setLibraryToDelete] = useState<LibrarySummary | null>(null);
  const [entryToTransfer, setEntryToTransfer] = useState<{ entry: LibraryEntry; transfer: EntryTransfer } | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [selectingAll, setSelectingAll] = useState(false);
  const [selection, setSelection] = useState({ view: '', ids: NO_ENTRY_IDS });
  const [selectionToTransfer, setSelectionToTransfer] = useState<{ entryIds: string[]; transfer: EntryTransfer } | null>(null);
  const online = useOnlineStatus();
  const toast = useToast();
  const allCollectionsRef = useRef<HTMLButtonElement>(null);
  const allCollectionsSearchRef = useRef<HTMLInputElement>(null);
  const loadMoreRef = useRef<HTMLDivElement>(null);
  const selectToggleRef = useRef<HTMLButtonElement>(null);

  const normalizedQuery = normalizeSearchText(query);
  const requestedLibraryId = searchParams.get('library') || null;
  const shownLibraryId = requestedLibraryId ?? snapshot.libraryId;
  const shownLibrary = libraries.find((library) => library.id === shownLibraryId) ?? null;
  const transferTargets = libraries.filter((library) => library.id !== shownLibrary?.id && !library.isTheme);
  const staleLibrary = Boolean(requestedLibraryId) && snapshot.loadedAt !== null && !snapshot.loading && !shownLibrary;
  const requestedScope = searchParams.get('collection') ?? '';
  const scopeParam = confirmedId(requestedScope);
  const scopeIsKnown = scopeParam === ALL_VOCABULARY_SCOPE || scopeParam === NO_COLLECTION_SCOPE || collections.some((collection) => collection.id === scopeParam);
  const staleScope = !scopeIsKnown && snapshot.loadedAt !== null && !snapshot.loading && !snapshot.error;
  const selectedCollectionId = scopeIsKnown ? scopeParam : ALL_VOCABULARY_SCOPE;
  const filteredCollectionId = selectedCollectionId === ALL_VOCABULARY_SCOPE || selectedCollectionId === NO_COLLECTION_SCOPE || isOptimisticId(selectedCollectionId) ? null : selectedCollectionId;
  const filter = useMemo<LibraryFilter>(() => ({
    libraryId: requestedLibraryId,
    query: searchedQuery,
    collectionId: filteredCollectionId,
    unfiled: selectedCollectionId === NO_COLLECTION_SCOPE,
    progress: progress === 'all' ? null : progress,
  }), [filteredCollectionId, progress, requestedLibraryId, searchedQuery, selectedCollectionId]);

  const selectionView = JSON.stringify([shownLibraryId, normalizedQuery, selectedCollectionId, progress]);
  if (selection.view !== selectionView) {
    setSelection({ view: selectionView, ids: NO_ENTRY_IDS });
    setSelectingAll(false);
  }

  useEffect(() => {
    const timer = window.setTimeout(() => setSearchedQuery(normalizedQuery), normalizedQuery ? SEARCH_DELAY_MS : 0);
    return () => window.clearTimeout(timer);
  }, [normalizedQuery]);

  useEffect(() => {
    void loadLibrary(language.id, filter);
  }, [language.id, filter]);

  useEffect(() => {
    if (!filteredCollectionId) return;
    let current = true;
    void supabase.rpc('collection_entry_candidates', { p_collection_id: filteredCollectionId }).then(({ data, error }) => {
      if (current && !error) setCandidates({ collectionId: filteredCollectionId, options: parseCandidates(data) });
    });
    return () => {
      current = false;
    };
  }, [filteredCollectionId, snapshot.loadedAt]);

  useEffect(() => {
    const revalidate = () => {
      if (document.visibilityState === 'visible' && online) void revalidateLibrary(language.id);
    };
    window.addEventListener('focus', revalidate);
    document.addEventListener('visibilitychange', revalidate);
    return () => {
      window.removeEventListener('focus', revalidate);
      document.removeEventListener('visibilitychange', revalidate);
    };
  }, [language.id, online]);

  useEffect(() => {
    queueMicrotask(() => setShowAllCollections(false));
  }, [language.id]);

  const awaitingFirstLoad = snapshot.loading || (snapshot.loadedAt === null && !snapshot.error);
  const canLoadMore = Boolean(snapshot.nextCursor) && !snapshot.loading && !snapshot.loadingMore && !snapshot.refreshing && !snapshot.error && normalizedQuery === searchedQuery;

  useEffect(() => {
    const sentinel = loadMoreRef.current;
    if (!canLoadMore || !sentinel) return;
    const observer = new IntersectionObserver((items) => {
      if (items.some((item) => item.isIntersecting)) void loadMoreLibrary(language.id);
    }, { rootMargin: '0px 0px 800px 0px' });
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [canLoadMore, language.id]);

  useEffect(() => {
    queueMicrotask(() => {
      if (new URLSearchParams(window.location.search).get('add') === '1') {
        setShowForm(true);
        const remaining = new URLSearchParams(window.location.search);
        remaining.delete('add');
        const remainingSearch = remaining.toString();
        window.history.replaceState(null, '', remainingSearch ? `/library?${remainingSearch}` : '/library');
      }
    });
  }, []);

  async function saveDraft(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft) return;
    setNotice('');
    if (!draft.expression.trim()) {
      setNotice('Expression is required.');
      return;
    }
    if (!draft.senses.length) {
      setNotice('A Vocabulary Entry needs at least one Sense.');
      return;
    }
    if (draft.senses.some((sense) => !sense.translations.length)) {
      setNotice('Each Sense needs at least one translation.');
      return;
    }
    if (draft.senses.some((sense) => sense.translations.some((item) => !item.text.trim()))) {
      setNotice('Translation is required.');
      return;
    }
    const hasDuplicateTranslation = draft.senses.some((sense) => {
      const identities = sense.translations.map((item) => normalizeSearchText(item.text));
      return new Set(identities).size !== identities.length;
    });
    if (hasDuplicateTranslation) {
      setNotice('Translations in a Sense must be distinct.');
      return;
    }
    if (draft.senses.some((sense) => sense.examples.some((item) => !item.text.trim()))) {
      setNotice('Example text is required.');
      return;
    }
    const original = entries.find((item) => item.id === draft.id);
    if (!original) return;
    const submitted = draft;
    setDraft(null);
    const saving = toast.pending(`Saving “${submitted.expression}”…`);
    const { error } = await mutateLibrary(language.id, replaceEntry(draftEntry(original, submitted)), () => supabase.rpc('update_vocabulary_entry', {
      p_expression: draft.expression,
      p_senses: draft.senses.map((sense) => ({
        id: sense.id,
        translations: sense.translations.map(({ id, text }) => ({ id, text })),
        examples: sense.examples.map(({ id, text, translations }) => ({
          id,
          text,
          translations: translations.filter((item) => item.text.trim()).map(({ id, text, answerLanguageTag }) => ({ id, text, answer_language_tag: answerLanguageTag })),
        })),
      })),
      p_vocabulary_entry_id: draft.id,
    }));
    if (error) {
      saving.error(`Changes could not be saved. ${error.message}`);
      setDraft((current) => current ?? submitted);
    } else saving.dismiss();
  }


  async function deleteEntry(entry: LibraryEntry) {
    setNotice('');
    setDraft(null);
    const deleting = toast.pending(`Deleting “${entry.expression}”…`);
    const { error } = await mutateLibrary(language.id, removeEntry(entry.id), () => supabase.rpc('delete_vocabulary_entry', { p_vocabulary_entry_id: entry.id }));
    if (error) deleting.error(`Vocabulary Entry could not be deleted. ${error.message}`);
    else {
      deleting.dismiss();
      deselectEntry(entry.learningVocabularyEntryId);
      await onEntriesChanged();
    }
  }

  async function changeMembership(entry: LibraryEntry, collection: Collection, member: boolean) {
    const saving = toast.pending(member ? `Removing “${entry.expression}” from “${collection.name}”…` : `Adding “${entry.expression}” to “${collection.name}”…`);
    const change = member ? removeMembership(collection.id, entry.learningVocabularyEntryId) : addMembership(collection.id, entry.learningVocabularyEntryId);
    const { error } = await mutateLibrary(language.id, change, () => member
      ? supabase.rpc('remove_collection_membership', {
        p_collection_id: collection.id,
        p_learning_vocabulary_entry_id: entry.learningVocabularyEntryId,
      })
      : supabase.rpc('add_collection_membership', {
        p_collection_id: collection.id,
        p_learning_vocabulary_entry_id: entry.learningVocabularyEntryId,
      }));
    if (error) saving.error(`Collection membership could not be ${member ? 'removed' : 'added'}. ${error.message}`);
    else saving.dismiss();
  }

  async function fileEntryIntoNewCollection(entry: LibraryEntry, name: string) {
    const existing = collections.find((collection) => normalizeSearchText(collection.name) === normalizeSearchText(name));
    if (existing) {
      if (!isMember(entry, existing)) await changeMembership(entry, existing, false);
      return;
    }
    const saving = toast.pending(`Creating “${name}”…`);
    const pendingId = optimisticId();
    const pending = changeLibrary(language.id, combineChanges(addCollection(pendingId, name), addMembership(pendingId, entry.learningVocabularyEntryId)));
    const created = await supabase.rpc('create_collection', { p_learning_language_id: language.id, p_name: name, p_library_id: shownLibraryId });
    const collectionId = (created.data as { id: string } | null)?.id;
    if (created.error || !collectionId) {
      pending.rollback();
      saving.error(`The Collection could not be created. ${created.error?.message ?? ''}`.trim());
      return;
    }
    confirmOptimisticId(pendingId, collectionId);
    pending.replace(combineChanges(addCollection(collectionId, name), addMembership(collectionId, entry.learningVocabularyEntryId)));
    const { error } = await supabase.rpc('add_collection_membership', {
      p_collection_id: collectionId,
      p_learning_vocabulary_entry_id: entry.learningVocabularyEntryId,
    });
    if (error) {
      pending.replace(addCollection(collectionId, name));
      saving.error(`Collection membership could not be added. ${error.message}`);
    } else saving.dismiss();
    pending.settle();
  }

  function changeClip(change: LibraryChange) {
    return changeLibrary(language.id, change);
  }

  function isMember(entry: LibraryEntry, collection: Collection) {
    return memberships.some((membership) => membership.collection_id === collection.id && membership.learning_vocabulary_entry_id === entry.learningVocabularyEntryId);
  }

  function filedIn(entry: LibraryEntry) {
    return collections.filter((collection) => isMember(entry, collection));
  }

  function notFiledIn(entry: LibraryEntry) {
    return collections.filter((collection) => !isMember(entry, collection));
  }

  const collectedEntryIds = useMemo(() => new Set(memberships.map((membership) => membership.learning_vocabulary_entry_id)), [memberships]);

  useEffect(() => {
    if (staleLibrary) router.replace('/library');
    else if (staleScope) router.replace(libraryHref(requestedLibraryId, ''));
    else if (scopeParam !== requestedScope) router.replace(libraryHref(requestedLibraryId, scopeParam));
  }, [requestedLibraryId, requestedScope, router, scopeParam, staleLibrary, staleScope]);

  function selectCollectionScope(id: string) {
    setEntryToAddId('');
    router.replace(libraryHref(requestedLibraryId, id));
  }

  async function unpublishLibrary(library: LibrarySummary) {
    const unpublishing = toast.pending(`Unpublishing “${library.name}”…`, { immediate: true });
    const { error } = await mutateLibrary(
      language.id,
      changeLibraries((items) => items.map((item) => item.id === library.id ? { ...item, published: false } : item)),
      () => supabase.rpc('unpublish_library', { p_library_id: library.id }),
    );
    if (error) unpublishing.error(`The Library could not be unpublished. ${error.message}`);
    else unpublishing.success(`“${library.name}” is private again.`);
  }

  function countNewCollection(target: LibrarySummary, collection: TransferCollection | null): LibraryChange {
    return changeLibraries((items) => items.map((item) => item.id === target.id && collection && !collection.id ? { ...item, collectionCount: item.collectionCount + 1 } : item));
  }

  async function moveEntryToLibrary(entry: LibraryEntry, target: LibrarySummary, collection: TransferCollection | null) {
    if (!shownLibrary) return 'The Library could not be found.';
    const error = await transferEntry('move', entry.learningVocabularyEntryId, target.id, collection);
    if (error) return error;
    if (draft?.id === entry.id) setDraft(null);
    deselectEntry(entry.learningVocabularyEntryId);
    changeLibrary(language.id, combineChanges(moveEntry(entry, shownLibrary.id, target.id), countNewCollection(target, collection))).settle();
    toast.success(`Moved “${entry.expression}” to ${transferDestination(target.name, collection)}.`);
    return null;
  }

  async function copyEntryToLibrary(entry: LibraryEntry, target: LibrarySummary, collection: TransferCollection | null) {
    const error = await transferEntry('copy', entry.learningVocabularyEntryId, target.id, collection);
    if (error) return error;
    const countCopy = changeLibraries((items) => items.map((item) => item.id === target.id ? { ...item, entryCount: item.entryCount + 1 } : item));
    changeLibrary(language.id, combineChanges(countCopy, countNewCollection(target, collection))).settle();
    toast.success(`Copied “${entry.expression}” to ${transferDestination(target.name, collection)}.`);
    void onEntriesChanged();
    return null;
  }

  function setEntrySelected(entryId: string, selected: boolean) {
    setSelection((current) => {
      const ids = new Set(current.ids);
      if (selected) ids.add(entryId);
      else ids.delete(entryId);
      return { ...current, ids };
    });
  }

  function deselectEntry(entryId: string) {
    setEntrySelected(entryId, false);
  }

  function clearSelection() {
    setSelection((current) => ({ ...current, ids: NO_ENTRY_IDS }));
  }

  function toggleSelecting() {
    clearSelection();
    setSelectingAll(false);
    setSelecting(!selecting);
  }

  async function selectAllMatching() {
    if (!shownLibrary) return;
    setSelectingAll(true);
    const result = await fetchMatchingEntryIds(shownLibrary.id, filter);
    setSelectingAll(false);
    if ('error' in result) toast.error(`The Vocabulary Entries could not be selected. ${result.error}`);
    else setSelection((current) => current.view === selectionView ? { ...current, ids: new Set(result.ids) } : current);
  }

  async function transferSelection(transfer: EntryTransfer, entryIds: string[], target: LibrarySummary, collection: TransferCollection | null) {
    const result = await transferEntries(transfer, entryIds, target.id, collection);
    if ('error' in result) return result.error;
    await refreshLibrary(language.id);
    const skippedIds = new Set(result.skippedEntryIds);
    if (!result.transferredCount) return `Nothing was ${TRANSFER_WORDS[transfer].participle}. “${target.name}” already has every selected Expression.`;
    const editedEntry = entries.find((item) => item.id === draft?.id);
    if (transfer === 'move' && editedEntry && entryIds.includes(editedEntry.learningVocabularyEntryId) && !skippedIds.has(editedEntry.learningVocabularyEntryId)) setDraft(null);
    setSelection((current) => ({ ...current, ids: skippedIds }));
    if (!skippedIds.size) {
      setSelecting(false);
      window.setTimeout(() => (selectToggleRef.current ?? allCollectionsRef.current)?.focus());
    }
    const transferred = `${transfer === 'move' ? 'Moved' : 'Copied'} ${entriesNoun(result.transferredCount)} to ${transferDestination(target.name, collection)}.`;
    toast.success(skippedIds.size ? `${transferred} ${skippedEntriesSentence(skippedIds.size, target.name)}` : transferred);
    void onEntriesChanged();
    return null;
  }

  async function deleteLibrary(library: LibrarySummary) {
    const { data, error } = await supabase.rpc('delete_library', { p_library_id: library.id });
    if (error) return `The Library could not be deleted. ${error.message}`;
    const result = data as { deleted_entry_count?: number } | null;
    changeLibrary(language.id, removeLibrary(library.id)).settle();
    router.replace('/library');
    const deletedCount = result?.deleted_entry_count ?? library.entryCount;
    toast.success(deletedCount ? `Deleted “${library.name}” and ${entriesNoun(deletedCount)}.` : `Deleted “${library.name}”.`);
    await onEntriesChanged();
    return null;
  }

  function selectLibrary(id: string) {
    setEntryToAddId('');
    setShowAllCollections(false);
    router.replace(libraryHref(id, ''));
  }

  const selectedCollection = collections.find((collection) => collection.id === selectedCollectionId);
  const selectedCollectionEntryIds = new Set(memberships.filter((membership) => membership.collection_id === selectedCollectionId).map((membership) => membership.learning_vocabulary_entry_id));
  const visibleEntries = entries.filter((entry) => {
    const matchesProgress = progress === 'all' || entry.progressState === progress;
    const matchesCollection = selectedCollectionId === ALL_VOCABULARY_SCOPE || (selectedCollectionId === NO_COLLECTION_SCOPE ? !collectedEntryIds.has(entry.learningVocabularyEntryId) : selectedCollectionEntryIds.has(entry.learningVocabularyEntryId));
    const haystacks = [entry.expression, ...entry.senses.flatMap((sense) => sense.translations.map((item) => item.text))].map(normalizeSearchText);
    return matchesProgress && matchesCollection && (!normalizedQuery || haystacks.some((text) => text.includes(normalizedQuery)));
  });
  const addableEntryOptions = (candidates.collectionId === filteredCollectionId ? candidates.options : [])
    .filter((option) => !selectedCollectionEntryIds.has(option.id));
  const offlineReason = online ? undefined : 'library-offline-notice';
  const lessonInProgress = activeLessonId !== null;
  const practiceReason = lessonInProgress ? 'A Lesson is already in progress.' : '';

  async function addEntryToScopedCollection(learningVocabularyEntryId: string) {
    setEntryToAddId(learningVocabularyEntryId);
    const option = addableEntryOptions.find((item) => item.id === learningVocabularyEntryId);
    if (!option || !selectedCollection) return;
    setEntryToAddId('');
    const saving = toast.pending(`Adding “${option.label}” to “${selectedCollection.name}”…`);
    const { error } = await mutateLibrary(language.id, addMembership(selectedCollection.id, option.id), () => supabase.rpc('add_collection_membership', {
      p_collection_id: selectedCollection.id,
      p_learning_vocabulary_entry_id: option.id,
    }));
    if (error) saving.error(`${option.label} could not be filed into ${selectedCollection.name}. ${error.message}`);
    else saving.dismiss();
  }

  async function practise(scope: { kind: 'Collection'; id: string } | { kind: 'Library'; id: string; isTheme?: boolean }) {
    setPracticeStarting(true);
    if (scope.kind === 'Library' && scope.isTheme) {
      const result = await continueThemeLesson({ libraryId: scope.id });
      if ('error' in result) {
        setPracticeStarting(false);
        toast.error(`This Theme could not be continued. ${result.error}`);
        return;
      }
      if ('proposal' in result) {
        setPracticeStarting(false);
        setThemeProposal(result.proposal);
        return;
      }
      router.push(result.path);
      return;
    }
    const { data, error } = await supabase.rpc('start_or_resume_vocabulary_lesson', {
      ...(scope.kind === 'Collection' ? { p_collection_id: scope.id } : { p_library_id: scope.id }),
      p_learning_language_id: language.id,
    });
    if (error) {
      setPracticeStarting(false);
      toast.error(`This ${scope.kind} could not be practised. ${error.message}`);
      return;
    }
    const lessonId = data && typeof data === 'object' && 'id' in data && typeof (data as { id: unknown }).id === 'string' ? (data as { id: string }).id : '';
    if (!lessonId) {
      setPracticeStarting(false);
      toast.error(`This ${scope.kind} could not be practised. A Vocabulary Lesson could not be opened right now.`);
      return;
    }
    router.push(`/lessons/${lessonId}`);
  }

  function emptyStateCopy() {
    const described = progress === 'all' ? '' : `${PROGRESS_STATE_LABELS[progress].toLowerCase()} `;
    const narrowed = progress !== 'all';
    if (normalizedQuery) return { heading: 'No match in this library.', message: `No ${described}Vocabulary Entries match “${query.trim()}”.` };
    if (selectedCollection) return narrowed
      ? { heading: 'Nothing here right now.', message: `No ${described}Vocabulary Entries in “${selectedCollection.name}”.` }
      : { heading: 'This Collection is empty.', message: `No vocabulary entries in “${selectedCollection.name}”.` };
    if (selectedCollectionId === NO_COLLECTION_SCOPE) return narrowed
      ? { heading: 'Nothing here right now.', message: `No ${described}Vocabulary Entries outside a Collection.` }
      : { heading: 'Nothing outside your Collections.', message: 'No Vocabulary Entries are outside a Collection.' };
    if (!narrowed && totalCount === 0 && shownLibrary && libraries.length > 1) return { heading: 'This Library is empty.', message: `No vocabulary entries in “${shownLibrary.name}” yet.` };
    if (!narrowed && totalCount === 0) return { heading: 'Nothing filed under this language yet.', message: 'No vocabulary entries yet. Add your first one.' };
    return { heading: 'Nothing here right now.', message: `No ${described}Vocabulary Entries yet.` };
  }

  const { heading: emptyHeading, message: noResultsMessage } = emptyStateCopy();

  return (
    <section className="vocabulary-library" aria-labelledby="app-heading">
      <div className="library-toolbar">
        <div className="library-identity">
          {shownLibrary ? <LibrarySwitcher libraries={libraries} value={shownLibrary.id} onChange={selectLibrary} /> : <div className="skeleton library-identity-skeleton" aria-hidden="true" />}
          <p className="library-meta" data-ui="library-meta">
            <span>{languageLabel}</span>
            {shownLibrary?.isTheme && <span>Theme</span>}
            {shownLibrary?.isTheme && !shownLibrary.published && <span data-ui="theme-library-private">Theme Libraries stay private</span>}
            {shownLibrary?.published && <span>Published</span>}
            {shownLibrary && shownLibrary.addCount > 0 && <span>{shownLibrary.addCount} {shownLibrary.addCount === 1 ? 'Learner' : 'Learners'} added</span>}
            {shownLibrary?.sourceAuthorUsername && <span>Added from @{shownLibrary.sourceAuthorUsername}</span>}
            <span>{totalCount === 0 ? 'Nothing filed yet' : `${totalCount} ${totalCount === 1 ? 'expression' : 'expressions'}`}</span>
            {matchingCount !== totalCount && <strong>{matchingCount} shown</strong>}
            <span>{collections.length} {collections.length === 1 ? 'collection' : 'collections'}</span>
          </p>
        </div>
        <div className="library-toolbar-actions">
          {shownLibrary && <ActionsMenu
            triggerLabel="Library actions"
            menuLabel="Library actions"
            actions={[
              { key: 'create', label: 'New Library', disabled: !online },
              { key: 'rename', label: 'Rename Library', disabled: !online },
              ...(shownLibrary.isCopy || (shownLibrary.isTheme && !shownLibrary.published) ? [] : [shownLibrary.published ? { key: 'unpublish', label: 'Unpublish Library', disabled: !online } : { key: 'publish', label: 'Publish Library', disabled: !online }]),
              { key: 'delete', label: 'Delete Library', danger: true },
            ]}
            open={libraryMenuOpen}
            disabled={false}
            describedBy={offlineReason}
            onOpenChange={setLibraryMenuOpen}
            onAction={(key) => {
              if (key === 'publish') setLibraryToPublish(shownLibrary);
              else if (key === 'delete') setLibraryToDelete(shownLibrary);
              else if (key === 'unpublish') void unpublishLibrary(shownLibrary);
              else setLibraryRequest(key === 'create' ? { kind: 'create', answerLanguageTag: shownLibrary.answerLanguageTag } : { kind: 'rename', library: shownLibrary });
            }}
          />}
          {shownLibrary && !selectedCollection && <PractiseButton
            id="practise-library"
            label={shownLibrary.isTheme ? <>Continue<span className="practise-library-noun"> Theme</span></> : <>Practise<span className="practise-library-noun"> Library</span></>}
            className="secondary-button"
            locked={shownLibrary.entryCount < minimumEntries}
            lockMessage={`Practice unlocks at ${minimumEntries} entries`}
            disabled={!online || lessonInProgress}
            describedBy={offlineReason}
            starting={practiceStarting}
            onPractise={() => void practise({ kind: 'Library', id: shownLibrary.id, isTheme: shownLibrary.isTheme })}
          />}
          <button className="primary-button" type="button" disabled={!online} aria-describedby={offlineReason} onClick={() => { setNotice(''); setDraft(null); setShowForm(true); }}>Add vocabulary</button>
        </div>
      </div>
      {themeProposal && shownLibrary?.isTheme && <ThemeProposal proposal={themeProposal} onProposal={setThemeProposal} />}
      {libraryRequest && <LibraryDialog
        key={libraryRequest.kind === 'rename' ? libraryRequest.library.id : 'create'}
        languageId={language.id}
        request={libraryRequest}
        onClose={() => setLibraryRequest(null)}
        onCreated={(libraryId) => { setLibraryRequest(null); selectLibrary(libraryId); }}
      />}
      {libraryToPublish && <LibraryPublishDialog
        key={libraryToPublish.id}
        languageId={language.id}
        library={libraryToPublish}
        onClose={() => setLibraryToPublish(null)}
      />}
      {libraryToDelete && <LibraryDeleteDialog
        key={libraryToDelete.id}
        library={libraryToDelete}
        onlyLibrary={libraries.length < 2}
        languageLabel={languageLabel}
        onClose={() => setLibraryToDelete(null)}
        onDelete={() => deleteLibrary(libraryToDelete)}
      />}
      {entryToTransfer && shownLibrary && <VocabularyEntryTransferDialog
        key={`${entryToTransfer.transfer}-${entryToTransfer.entry.id}`}
        transfer={entryToTransfer.transfer}
        entry={entryToTransfer.entry}
        libraries={transferTargets}
        memberCollections={filedIn(entryToTransfer.entry)}
        suggestedCollectionName={selectedCollection?.name ?? ''}
        onClose={() => setEntryToTransfer(null)}
        onTransfer={(target, collection) => entryToTransfer.transfer === 'copy' ? copyEntryToLibrary(entryToTransfer.entry, target, collection) : moveEntryToLibrary(entryToTransfer.entry, target, collection)}
      />}
      {selectionToTransfer && <VocabularySelectionTransferDialog
        transfer={selectionToTransfer.transfer}
        entryIds={selectionToTransfer.entryIds}
        libraries={transferTargets}
        suggestedCollectionName={selectedCollection?.name ?? ''}
        onClose={() => setSelectionToTransfer(null)}
        onTransfer={(target, collection) => transferSelection(selectionToTransfer.transfer, selectionToTransfer.entryIds, target, collection)}
      />}
      {!online && <p className="form-notice" role="status" id="library-offline-notice">You are offline. Vocabulary and Collection changes require a connection.</p>}

      <LibraryFilterBar
        query={query}
        progress={progress}
        onQueryChange={setQuery}
        onProgressChange={setProgress}
        collectionPicker={<LibraryCollectionPicker
          collections={collections}
          selectedCollectionId={selectedCollectionId}
          triggerRef={allCollectionsRef}
          onOpen={() => setShowAllCollections(true)}
        />}
      />
      {showAllCollections && <AllCollectionsDialog
        collections={collections}
        totalCount={totalCount}
        unfiledCount={unfiledCount}
        selectedCollectionId={selectedCollectionId}
        online={online}
        searchRef={allCollectionsSearchRef}
        onSelect={(id) => { setShowAllCollections(false); selectCollectionScope(id); }}
        onCreate={() => setCollectionRequest({ kind: 'create' })}
        onRename={(collection) => setCollectionRequest({ kind: 'rename', collection })}
        onDelete={(collection) => setCollectionRequest({ kind: 'delete', collection })}
        onClose={() => setShowAllCollections(false)}
      />}

      {selectedCollection && <LibraryScopeBanner
        collection={selectedCollection}
        minimumEntries={minimumEntries}
        requiredSenseCount={requiredSenseCount}
        includesLearnedSenses={includesLearnedSenses}
        practiceReason={practiceReason}
        practiceDescribedBy={offlineReason}
        practiceStarting={practiceStarting}
        activeLessonId={activeLessonId}
        online={online}
        onPractise={() => void practise({ kind: 'Collection', id: selectedCollection.id })}
        onClear={() => { selectCollectionScope(ALL_VOCABULARY_SCOPE); allCollectionsRef.current?.focus(); }}
      />}

      {selectedCollection && <div className="library-entry-add">
        <SearchablePicker id="library-entry-to-add" label="Vocabulary Entry to add" value={entryToAddId} options={addableEntryOptions} onChange={(id) => void addEntryToScopedCollection(id)} emptyMessage="No Vocabulary Entries match" disabled={!online} describedBy={offlineReason} />
      </div>}
      <VocabularyCaptureDialog open={showForm} language={language} onCaptured={onEntriesChanged} onClose={() => setShowForm(false)} onReopen={() => { setDraft(null); setShowForm(true); }} />
      {entryToDelete && <VocabularyEntryDeleteDialog entry={entryToDelete} onClose={() => setEntryToDelete(null)} onConfirm={(entry) => void deleteEntry(entry)} />}
      <CollectionDialogs
        languageId={language.id}
        libraryId={shownLibraryId}
        request={collectionRequest}
        onClose={() => setCollectionRequest(null)}
        onSaved={() => setCollectionRequest(null)}
        onDeleted={(collectionId) => {
          setCollectionRequest(null);
          if (collectionId === selectedCollectionId) router.replace(libraryHref(requestedLibraryId, ''));
          window.setTimeout(() => (allCollectionsSearchRef.current ?? allCollectionsRef.current)?.focus());
        }}
      />
      {snapshot.loading && <p className="collections-sr-only" role="status">Loading your vocabulary…</p>}
      {snapshot.refreshing && <p className="collections-sr-only" role="status">Refreshing your vocabulary…</p>}
      {snapshot.loadingMore && <p className="collections-sr-only" role="status">Loading more vocabulary…</p>}
      {awaitingFirstLoad && <div className="library-skeleton" aria-hidden="true">
        <div className="skeleton library-skeleton-row" />
        <div className="skeleton library-skeleton-row" />
        <div className="skeleton library-skeleton-row" />
        <div className="skeleton library-skeleton-row" />
        <div className="skeleton library-skeleton-row" />
      </div>}
      {!awaitingFirstLoad && visibleEntries.length === 0 && <div className="empty-state" data-ui="empty-state" role="status">
        <h3>{emptyHeading}</h3>
        <p>{noResultsMessage}</p>
      </div>}
      {snapshot.error && <p className="form-notice error" role="alert">{snapshot.error}</p>}
      {shownLibrary && transferTargets.length > 0 && (selecting || visibleEntries.length > 0) && <VocabularySelectionBar
        selecting={selecting}
        selectedCount={selection.ids.size}
        matchingCount={matchingCount}
        selectingAll={selectingAll}
        selectAllReady={!snapshot.loading && !snapshot.refreshing && normalizedQuery === searchedQuery}
        online={online}
        offlineReason={offlineReason}
        toggleRef={selectToggleRef}
        onToggle={toggleSelecting}
        onSelectAll={() => void selectAllMatching()}
        onClear={clearSelection}
        onTransfer={(transfer) => setSelectionToTransfer({ transfer, entryIds: [...selection.ids] })}
      />}
      <div className="vocabulary-entry-list" data-has-clips={visibleEntries.some((entry) => entry.audioClipPath) ? 'true' : undefined}>
        {visibleEntries.map((entry) => <VocabularyEntryCard
          key={normalizeSearchText(entry.expression)}
          entry={entry}
          selected={selection.ids.has(entry.learningVocabularyEntryId)}
          editor={draft?.id === entry.id ? <VocabularyEntryEditor
            entry={entry}
            entries={entries}
            learningLanguageTag={language.languageTag}
            draft={draft}
            setDraft={setDraft}
            notice={notice}
            online={online}
            offlineReason={offlineReason}
            onSubmit={saveDraft}
            onCancel={() => { setDraft(null); setNotice(''); }}
            onClipChange={changeClip}
          /> : null}
          memberCollections={filedIn(entry)}
          otherCollections={notFiledIn(entry)}
          online={online}
          offlineReason={offlineReason}
          onChangeMembership={(collection, member) => void changeMembership(entry, collection, member)}
          onCreateCollection={(name) => void fileEntryIntoNewCollection(entry, name)}
          onEdit={() => { setShowForm(false); setNotice(''); setDraft(toDraft(entry)); }}
          onMove={shownLibrary && transferTargets.length > 0 ? () => { setNotice(''); setEntryToTransfer({ entry, transfer: 'move' }); } : undefined}
          onCopy={shownLibrary && transferTargets.length > 0 ? () => { setNotice(''); setEntryToTransfer({ entry, transfer: 'copy' }); } : undefined}
          onDelete={() => { setNotice(''); setEntryToDelete(entry); }}
          onClipChange={changeClip}
          onSelectedChange={selecting ? (selected) => setEntrySelected(entry.learningVocabularyEntryId, selected) : undefined}
        />)}
      </div>
      {snapshot.nextCursor && !snapshot.loading && <div className="library-load-more" ref={loadMoreRef} data-ui="library-load-more">
        {snapshot.loadingMore && <div className="library-skeleton" aria-hidden="true">
          <div className="skeleton library-skeleton-row" />
          <div className="skeleton library-skeleton-row" />
          <div className="skeleton library-skeleton-row" />
        </div>}
        {snapshot.error && !snapshot.loadingMore && <button className="secondary-button" type="button" onClick={() => void loadMoreLibrary(language.id)}>Try again</button>}
      </div>}
    </section>
  );
}
