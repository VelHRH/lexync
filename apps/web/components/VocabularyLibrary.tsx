'use client';

import type { StudyPair } from '@lexync/domain';
import type { FormEvent } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { supabase } from '../lib/supabase';
import { EMPTY_LIBRARY_SNAPSHOT, invalidateLibrary, loadLibrary, librarySnapshot, revalidateLibrary, subscribeLibrary, type Collection, type LibraryEntry } from '../lib/libraryStore';
import { normalizeSearchText } from '../lib/searchText';
import { AllCollectionsDialog } from './AllCollectionsDialog';
import { CollectionDialogs, type CollectionDialogRequest } from './CollectionDialogs';
import { SearchablePicker } from './SearchablePicker';
import { VocabularyCaptureDialog } from './VocabularyCaptureDialog';
import { VocabularyEntryDeleteDialog } from './VocabularyEntryDeleteDialog';
import { PROGRESS_STATE_LABELS } from '../lib/vocabularyProgress';
import { ALL_VOCABULARY_SCOPE, LibraryCollectionShelf, NO_COLLECTION_SCOPE } from './LibraryCollectionShelf';
import { LibraryFilterBar, type ProgressFilter } from './LibraryFilterBar';
import { LibraryScopeBanner, PRACTICE_REASON_ID } from './LibraryScopeBanner';
import { VocabularyProgressStatesInfo } from './VocabularyProgressStatesInfo';
import { VocabularyEntryCard, membershipChangeKey, newCollectionChangeKey } from './VocabularyEntryCard';
import { VocabularyEntryEditor, toDraft, type EntryDraft } from './VocabularyEntryEditor';

type LearningLanguage = { id: string; languageTag: string };

export function VocabularyLibrary({ lessonInProgress, onEntriesChanged, language, pairs }: { lessonInProgress: boolean; onEntriesChanged: () => Promise<void>; language: LearningLanguage; pairs: Array<StudyPair & { learningLanguageId: string }> }) {
  const searchParams = useSearchParams();
  const router = useRouter();
  const snapshot = useSyncExternalStore(subscribeLibrary, () => librarySnapshot(language.id), () => EMPTY_LIBRARY_SNAPSHOT);
  const { entries, collections, memberships, minimumEntries } = snapshot;
  const [showForm, setShowForm] = useState(false);
  const [notice, setNotice] = useState('');
  const [capturedNotice, setCapturedNotice] = useState('');
  const [capturedClipError, setCapturedClipError] = useState('');
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState<EntryDraft | null>(null);
  const [query, setQuery] = useState('');
  const [progress, setProgress] = useState<ProgressFilter>('all');
  const [changingMembership, setChangingMembership] = useState('');
  const [collectionRequest, setCollectionRequest] = useState<CollectionDialogRequest | null>(null);
  const [entryToDelete, setEntryToDelete] = useState<LibraryEntry | null>(null);
  const [collectionNotice, setCollectionNotice] = useState('');
  const [entryToAddId, setEntryToAddId] = useState('');
  const [filing, setFiling] = useState(false);
  const [fileNotice, setFileNotice] = useState('');
  const [fileError, setFileError] = useState('');
  const [practiceError, setPracticeError] = useState('');
  const [practiceStarting, setPracticeStarting] = useState(false);
  const [showAllCollections, setShowAllCollections] = useState(false);
  const online = useOnlineStatus();
  const allCollectionsRef = useRef<HTMLButtonElement>(null);
  const allCollectionsSearchRef = useRef<HTMLInputElement>(null);

  const pairIdsKey = useMemo(
    () => pairs.filter((pair) => pair.learningLanguageId === language.id).map((pair) => pair.id).sort().join(','),
    [pairs, language.id],
  );
  const pairIds = useMemo(() => (pairIdsKey ? pairIdsKey.split(',') : []), [pairIdsKey]);

  const reload = useCallback(() => {
    invalidateLibrary(language.id);
    return loadLibrary(language.id, pairIds, { force: true });
  }, [language.id, pairIds]);

  useEffect(() => {
    void loadLibrary(language.id, pairIds);
  }, [language.id, pairIds]);

  useEffect(() => {
    const revalidate = () => {
      if (document.visibilityState === 'visible' && online) void revalidateLibrary(language.id, pairIds);
    };
    window.addEventListener('focus', revalidate);
    document.addEventListener('visibilitychange', revalidate);
    return () => {
      window.removeEventListener('focus', revalidate);
      document.removeEventListener('visibilitychange', revalidate);
    };
  }, [language.id, online, pairIds]);

  useEffect(() => {
    queueMicrotask(() => setShowAllCollections(false));
  }, [language.id]);

  useEffect(() => {
    queueMicrotask(() => {
      if (new URLSearchParams(window.location.search).get('add') === '1') {
        setCapturedNotice('');
        setCapturedClipError('');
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
    setSaving(true);
    const { error } = await supabase.rpc('update_vocabulary_entry', {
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
    });
    setSaving(false);
    if (error) {
      setNotice(`Changes could not be saved. ${error.message}`);
      return;
    }
    setDraft(null);
    await reload();
  }

  async function deleteEntry(entry: LibraryEntry): Promise<string> {
    setNotice('');
    if (entry.audioClipPath) {
      const { count, error: countError } = await supabase.from('vocabulary_entries').select('id', { count: 'exact', head: true }).eq('learning_vocabulary_entry_id', entry.learningVocabularyEntryId);
      if (countError) return `Vocabulary Entry could not be deleted. ${countError.message}`;
      if ((count ?? 0) <= 1) {
        const { error: clipError } = await supabase.storage.from('vocabulary-audio-clips').remove([entry.audioClipPath]);
        if (clipError) return `Vocabulary Entry could not be deleted. ${clipError.message}`;
      }
    }
    const { error } = await supabase.rpc('delete_vocabulary_entry', { p_vocabulary_entry_id: entry.id });
    if (error) return `Vocabulary Entry could not be deleted. ${error.message}`;
    setDraft(null);
    await reload();
    await onEntriesChanged();
    return '';
  }

  async function changeMembership(entry: LibraryEntry, collection: Collection, member: boolean) {
    setChangingMembership(membershipChangeKey(member, collection, entry));
    setNotice('');
    const { error } = member
      ? await supabase.rpc('remove_collection_membership', {
        p_collection_id: collection.id,
        p_learning_vocabulary_entry_id: entry.learningVocabularyEntryId,
      })
      : await supabase.rpc('add_collection_membership', {
        p_collection_id: collection.id,
        p_learning_vocabulary_entry_id: entry.learningVocabularyEntryId,
      });
    setChangingMembership('');
    if (error) {
      setNotice(`Collection membership could not be ${member ? 'removed' : 'added'}. ${error.message}`);
      return;
    }
    await reload();
  }

  async function fileEntryIntoNewCollection(entry: LibraryEntry, name: string) {
    const existing = collections.find((collection) => normalizeSearchText(collection.name) === normalizeSearchText(name));
    if (existing) {
      if (!isMember(entry, existing)) await changeMembership(entry, existing, false);
      return;
    }
    setChangingMembership(newCollectionChangeKey(entry));
    setNotice('');
    const created = await supabase.rpc('create_collection', { p_learning_language_id: language.id, p_name: name });
    const collectionId = (created.data as { id: string } | null)?.id;
    if (created.error || !collectionId) {
      setChangingMembership('');
      setNotice(`The Collection could not be created. ${created.error?.message ?? ''}`.trim());
      return;
    }
    const { error } = await supabase.rpc('add_collection_membership', {
      p_collection_id: collectionId,
      p_learning_vocabulary_entry_id: entry.learningVocabularyEntryId,
    });
    setChangingMembership('');
    if (error) setNotice(`Collection membership could not be added. ${error.message}`);
    await reload();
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

  const normalizedQuery = normalizeSearchText(query);
  const scopeParam = searchParams.get('collection') ?? '';
  const scopeIsKnown = scopeParam === ALL_VOCABULARY_SCOPE || scopeParam === NO_COLLECTION_SCOPE || collections.some((collection) => collection.id === scopeParam);
  const staleScope = !scopeIsKnown && snapshot.loadedAt !== null && !snapshot.loading && !snapshot.error;
  const selectedCollectionId = scopeIsKnown ? scopeParam : ALL_VOCABULARY_SCOPE;
  const collectedEntryIds = useMemo(() => new Set(memberships.map((membership) => membership.learning_vocabulary_entry_id)), [memberships]);
  const unfiledCount = entries.filter((entry) => !collectedEntryIds.has(entry.learningVocabularyEntryId)).length;

  useEffect(() => {
    if (staleScope) router.replace('/library');
  }, [router, staleScope]);

  useEffect(() => {
    queueMicrotask(() => setPracticeError(''));
  }, [selectedCollectionId]);

  function selectCollectionScope(id: string) {
    setEntryToAddId('');
    setFileNotice('');
    setFileError('');
    router.replace(id === ALL_VOCABULARY_SCOPE ? '/library' : `/library?collection=${encodeURIComponent(id)}`);
  }

  const selectedCollection = collections.find((collection) => collection.id === selectedCollectionId);
  const selectedCollectionEntryIds = new Set(memberships.filter((membership) => membership.collection_id === selectedCollectionId).map((membership) => membership.learning_vocabulary_entry_id));
  const visibleEntries = entries.filter((entry) => {
    const matchesProgress = progress === 'all' || entry.progressState === progress;
    const matchesCollection = selectedCollectionId === ALL_VOCABULARY_SCOPE || (selectedCollectionId === NO_COLLECTION_SCOPE ? !collectedEntryIds.has(entry.learningVocabularyEntryId) : selectedCollectionEntryIds.has(entry.learningVocabularyEntryId));
    const haystacks = [entry.expression, ...entry.senses.flatMap((sense) => sense.translations.map((item) => item.text))].map(normalizeSearchText);
    return matchesProgress && matchesCollection && (!normalizedQuery || haystacks.some((text) => text.includes(normalizedQuery)));
  });
  const addableEntryOptions = entries
    .filter((entry) => !selectedCollectionEntryIds.has(entry.learningVocabularyEntryId))
    .map((entry) => ({ id: entry.learningVocabularyEntryId, label: entry.expression, keywords: entry.senses.flatMap((sense) => sense.translations.map((item) => item.text)) }));
  const offlineReason = online ? undefined : 'library-offline-notice';
  const practiceReason = lessonInProgress ? 'Finish the Lesson in progress first.' : '';
  const practiceDescribedBy = lessonInProgress && offlineReason ? `${PRACTICE_REASON_ID} ${offlineReason}` : lessonInProgress ? PRACTICE_REASON_ID : offlineReason;

  async function addEntryToScopedCollection(learningVocabularyEntryId: string) {
    setEntryToAddId(learningVocabularyEntryId);
    const entry = entries.find((item) => item.learningVocabularyEntryId === learningVocabularyEntryId);
    if (!entry || !selectedCollection) return;
    setFiling(true);
    setFileNotice('');
    setFileError('');
    const { error } = await supabase.rpc('add_collection_membership', {
      p_collection_id: selectedCollection.id,
      p_learning_vocabulary_entry_id: entry.learningVocabularyEntryId,
    });
    setFiling(false);
    if (error) {
      setFileError(`${entry.expression} could not be filed into ${selectedCollection.name}. ${error.message}`);
      return;
    }
    setEntryToAddId('');
    await reload();
    setFileNotice(`Added ${entry.expression} to ${selectedCollection.name}.`);
  }

  async function practiseCollection(collectionId: string) {
    setPracticeError('');
    setPracticeStarting(true);
    const { data, error } = await supabase.rpc('start_or_resume_vocabulary_lesson', {
      p_collection_id: collectionId,
      p_learning_language_id: language.id,
    });
    if (error) {
      setPracticeStarting(false);
      setPracticeError(`This Collection could not be practised. ${error.message}`);
      return;
    }
    const lessonId = data && typeof data === 'object' && 'id' in data && typeof (data as { id: unknown }).id === 'string' ? (data as { id: string }).id : '';
    if (!lessonId) {
      setPracticeStarting(false);
      setPracticeError('This Collection could not be practised. A Vocabulary Lesson could not be opened right now.');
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
    if (!narrowed && entries.length === 0) return { heading: 'Nothing filed under this language yet.', message: 'No vocabulary entries yet. Add your first one.' };
    return { heading: 'Nothing here right now.', message: `No ${described}Vocabulary Entries yet.` };
  }

  const { heading: emptyHeading, message: noResultsMessage } = emptyStateCopy();

  return (
    <section className="vocabulary-library" aria-labelledby="app-heading">
      <div className="library-toolbar">
        <p className="page-lede">{entries.length === 0 ? 'Nothing filed yet.' : <>{entries.length} {entries.length === 1 ? 'expression' : 'expressions'}{visibleEntries.length === entries.length ? '' : <> · <strong>{visibleEntries.length} shown</strong></>}</>}</p>
        <div className="library-toolbar-actions">
          <button className="primary-button" type="button" disabled={!online} aria-describedby={offlineReason} onClick={() => { setNotice(''); setCapturedNotice(''); setCapturedClipError(''); setDraft(null); setShowForm(true); }}>Add vocabulary</button>
          <VocabularyProgressStatesInfo />
        </div>
      </div>
      {!online && <p className="form-notice" role="status" id="library-offline-notice">You are offline. Vocabulary and Collection changes require a connection.</p>}

      <LibraryCollectionShelf
        collections={collections}
        unfiledCount={unfiledCount}
        selectedCollectionId={selectedCollectionId}
        allCollectionsRef={allCollectionsRef}
        onSelect={selectCollectionScope}
        onOpenAll={() => { setCollectionNotice(''); setShowAllCollections(true); }}
      />
      {showAllCollections && <AllCollectionsDialog
        collections={collections}
        unfiledCount={unfiledCount}
        selectedCollectionId={selectedCollectionId}
        online={online}
        notice={collectionNotice}
        searchRef={allCollectionsSearchRef}
        onSelect={(id) => { setShowAllCollections(false); selectCollectionScope(id); }}
        onCreate={() => { setCollectionNotice(''); setCollectionRequest({ kind: 'create' }); }}
        onRename={(collection) => { setCollectionNotice(''); setCollectionRequest({ kind: 'rename', collection }); }}
        onDelete={(collection) => { setCollectionNotice(''); setCollectionRequest({ kind: 'delete', collection }); }}
        onClose={() => setShowAllCollections(false)}
      />}

      {selectedCollection && <LibraryScopeBanner
        collection={selectedCollection}
        minimumEntries={minimumEntries}
        practiceReason={practiceReason}
        practiceDescribedBy={practiceDescribedBy}
        practiceError={practiceError}
        practiceStarting={practiceStarting}
        lessonInProgress={lessonInProgress}
        online={online}
        onPractise={() => void practiseCollection(selectedCollection.id)}
        onClear={() => { selectCollectionScope(ALL_VOCABULARY_SCOPE); allCollectionsRef.current?.focus(); }}
      />}

      <LibraryFilterBar
        query={query}
        progress={progress}
        onQueryChange={setQuery}
        onProgressChange={setProgress}
      />

      {selectedCollection && <div className="library-entry-add">
        <SearchablePicker id="library-entry-to-add" label="Vocabulary Entry to add" value={entryToAddId} options={addableEntryOptions} onChange={(id) => void addEntryToScopedCollection(id)} emptyMessage="No Vocabulary Entries match" disabled={!online || filing} describedBy={offlineReason} />
      </div>}
      <VocabularyCaptureDialog open={showForm} language={language} onCaptured={async (expression, clipNotice) => { setCapturedNotice(`Saved “${expression}” to your vocabulary.`); setCapturedClipError(clipNotice); await reload(); await onEntriesChanged(); }} onClose={() => setShowForm(false)} />
      {entryToDelete && <VocabularyEntryDeleteDialog entry={entryToDelete} onClose={() => setEntryToDelete(null)} onConfirm={deleteEntry} />}
      <CollectionDialogs
        languageId={language.id}
        request={collectionRequest}
        onClose={() => setCollectionRequest(null)}
        onSaved={async (name, kind) => {
          setCollectionRequest(null);
          if (kind === 'create') setCollectionNotice(`Created the Collection “${name}”.`);
          await reload();
        }}
        onDeleted={async (collectionId, name) => {
          setCollectionRequest(null);
          setCollectionNotice(`Deleted the Collection “${name}”. Its Vocabulary Entries are still in your Library.`);
          if (collectionId === selectedCollectionId) router.replace('/library');
          await reload();
          (allCollectionsSearchRef.current ?? allCollectionsRef.current)?.focus();
        }}
      />
      {snapshot.loading && <p className="collections-sr-only" role="status">Loading your vocabulary…</p>}
      {snapshot.refreshing && <p className="collections-sr-only" role="status">Refreshing your vocabulary…</p>}
      {snapshot.loading && <div className="library-skeleton" aria-hidden="true">
        <div className="skeleton library-skeleton-row" />
        <div className="skeleton library-skeleton-row" />
        <div className="skeleton library-skeleton-row" />
        <div className="skeleton library-skeleton-row" />
        <div className="skeleton library-skeleton-row" />
      </div>}
      {!snapshot.loading && visibleEntries.length === 0 && <div className="empty-state" data-ui="empty-state" role="status">
        <h3>{emptyHeading}</h3>
        <p>{noResultsMessage}</p>
      </div>}
      {capturedNotice && <p className="form-notice" role="status">{capturedNotice}</p>}
      {capturedClipError && <p className="form-notice error" role="alert">{capturedClipError}</p>}
      {collectionNotice && !showAllCollections && <p className="form-notice" role="status">{collectionNotice}</p>}
      {fileNotice && <p className="form-notice" role="status">{fileNotice}</p>}
      {fileError && <p className="form-notice error" role="alert">{fileError}</p>}
      {filing && <p className="collections-sr-only" role="status">Filing into your Collection…</p>}
      {notice && !draft && <p className="form-notice error" role="alert">{notice}</p>}
      {snapshot.error && <p className="form-notice error" role="alert">{snapshot.error}</p>}
      <div className="vocabulary-entry-list">
        {visibleEntries.map((entry) => <VocabularyEntryCard
          key={entry.id}
          entry={entry}
          editor={draft?.id === entry.id ? <VocabularyEntryEditor
            entry={entry}
            entries={entries}
            draft={draft}
            setDraft={setDraft}
            saving={saving}
            notice={notice}
            online={online}
            offlineReason={offlineReason}
            onSubmit={saveDraft}
            onCancel={() => { setDraft(null); setNotice(''); }}
            onClipChanged={() => void reload()}
          /> : null}
          memberCollections={filedIn(entry)}
          otherCollections={notFiledIn(entry)}
          changingMembership={changingMembership}
          online={online}
          offlineReason={offlineReason}
          onChangeMembership={(collection, member) => void changeMembership(entry, collection, member)}
          onCreateCollection={(name) => void fileEntryIntoNewCollection(entry, name)}
          onEdit={() => { setShowForm(false); setNotice(''); setDraft(toDraft(entry)); }}
          onDelete={() => { setNotice(''); setEntryToDelete(entry); }}
          onClipChanged={() => void reload()}
        />)}
      </div>
    </section>
  );
}
