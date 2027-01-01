'use client';

import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import { languageName } from '@lexync/domain';
import { useToast } from '@lexync/design-system/toast';
import { useModalDialog } from '../hooks/useModalDialog';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { changeLibraries } from '../lib/libraryChanges';
import { fetchLibrarySharing, type LibrarySharing } from '../lib/librarySharing';
import { changeLibrary, type LibrarySummary } from '../lib/libraryStore';
import { supabase } from '../lib/supabase';
import { fetchUsername } from '../lib/username';
import { entriesNoun } from './VocabularyEntryTransferDialog';

export const PUBLISH_MINIMUM_ENTRIES = 10;

function withheldMaterial(sharing: LibrarySharing, answerLanguage: string) {
  const { copiedEntryCount, untranslatedEntryCount, lyricExampleCount } = sharing;
  return [
    copiedEntryCount > 0 && `${entriesNoun(copiedEntryCount)} that came from another Learner’s Library`,
    untranslatedEntryCount > 0 && `${entriesNoun(untranslatedEntryCount)} without a Translation in ${answerLanguage}`,
    lyricExampleCount > 0 && (lyricExampleCount === 1 ? '1 Example that quotes song lyrics' : `${lyricExampleCount} Examples that quote song lyrics`),
  ].filter((item) => item !== false);
}

export function LibraryPublishDialog({ languageId, library, onClose }: { languageId: string; library: LibrarySummary; onClose: () => void }) {
  const online = useOnlineStatus();
  const dialogRef = useModalDialog();
  const toast = useToast();
  const [username, setUsername] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [publishing, setPublishing] = useState(false);
  const [sharing, setSharing] = useState<LibrarySharing | null>(null);
  const [sharingError, setSharingError] = useState('');
  const [sharingAttempt, setSharingAttempt] = useState(0);
  const answerLanguage = languageName(library.answerLanguageTag);
  const missingEntries = sharing ? Math.max(PUBLISH_MINIMUM_ENTRIES - sharing.sharedEntryCount, 0) : 0;
  const withheld = sharing ? withheldMaterial(sharing, answerLanguage) : [];

  useEffect(() => {
    let active = true;
    void fetchUsername().then((result) => {
      if (active) setUsername(result?.username ?? null);
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!online) return;
    let active = true;
    void fetchLibrarySharing(library.id).then((result) => {
      if (!active) return;
      if ('error' in result) setSharingError(result.error);
      else setSharing(result.sharing);
    });
    return () => { active = false; };
  }, [library.id, online, sharingAttempt]);

  async function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!sharing || missingEntries > 0) return;
    setNotice('');
    setPublishing(true);
    const { error } = await supabase.rpc('publish_library', { p_library_id: library.id });
    setPublishing(false);
    if (error) {
      setNotice(error.message);
      return;
    }
    changeLibrary(languageId, changeLibraries((libraries) => libraries.map((item) => item.id === library.id ? { ...item, published: true } : item))).settle();
    toast.success(`“${library.name}” is published.`);
    onClose();
  }

  const offlineId = online ? '' : 'library-publish-offline-notice';
  const thresholdId = missingEntries > 0 ? 'library-publish-threshold' : '';
  const blocked = !online || publishing || !sharing || missingEntries > 0;

  return <dialog className="collection-dialog library-publish-dialog" data-ui="library-publish-dialog" ref={dialogRef} aria-labelledby="library-publish-heading" aria-describedby="library-publish-lede" onCancel={(event) => { event.preventDefault(); onClose(); }} onClose={onClose}>
    <form onSubmit={publish}>
      <h2 id="library-publish-heading">Publish “{library.name}”</h2>
      <p id="library-publish-lede">Other Learners will find it in the Catalogue, preview it and add their own copy. You can unpublish it at any time.</p>
      <div className="library-publish-scope">
        <section aria-labelledby="library-publish-shared">
          <h3 id="library-publish-shared">Shared</h3>
          <ul aria-label="Shared when published">
            <li>Expressions</li>
            <li>Senses with Translations in {answerLanguage}</li>
            <li>Examples with Example Translations in {answerLanguage}</li>
            <li>Collections</li>
            <li>Audio Clips</li>
          </ul>
        </section>
        <section aria-labelledby="library-publish-private">
          <h3 id="library-publish-private">Stays private</h3>
          <ul aria-label="Never shared">
            <li>Your learning progress</li>
            <li>Learning Materials</li>
            <li>Translations in other Answer Languages</li>
            <li>Your email address</li>
          </ul>
        </section>
        {withheld.length > 0 && <section className="library-publish-withheld" aria-labelledby="library-publish-withheld">
          <h3 id="library-publish-withheld">Not shared from this Library</h3>
          <ul aria-label="Not shared from this Library">
            {withheld.map((item) => <li key={item}>{item}</li>)}
          </ul>
        </section>}
      </div>
      {sharing && missingEntries > 0 && <p className="form-notice" role="status" id="library-publish-threshold">
        A Library needs at least {PUBLISH_MINIMUM_ENTRIES} Vocabulary Entries to be published. “{library.name}” {sharing.sharedEntryCount < sharing.entryCount ? `would share ${sharing.sharedEntryCount} of ${sharing.entryCount}` : `has ${sharing.entryCount}`}. Add {missingEntries} more to publish it.
      </p>}
      {username && <p className="library-publish-author">Published by <strong>@{username}</strong>. Change your username in <Link className="text-link" href="/settings">Settings</Link>.</p>}
      {sharingError && !sharing && <p className="form-notice error" role="alert">Lexync could not check what this Library would share. {sharingError} <button className="text-button" type="button" onClick={() => { setSharingError(''); setSharingAttempt((attempt) => attempt + 1); }}>Try again</button></p>}
      {notice && <p className="form-notice error" role="alert">{notice}</p>}
      {!online && <p className="form-notice" role="status" id="library-publish-offline-notice">You are offline. Publishing requires a connection.</p>}
      <div className="collection-dialog-actions">
        <button className="primary-button" type="submit" disabled={blocked} aria-describedby={[thresholdId, offlineId].filter(Boolean).join(' ') || undefined}>{publishing ? 'Publishing…' : 'Publish Library'}</button>
        <button className="secondary-button" type="button" onClick={onClose}>Cancel</button>
      </div>
    </form>
  </dialog>;
}
