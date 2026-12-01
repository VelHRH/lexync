'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { languageName } from '@lexync/domain';
import { useToast } from '@lexync/design-system/toast';
import { useModalDialog } from '../hooks/useModalDialog';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { changeLibraries } from '../lib/libraryChanges';
import { changeLibrary, type LibrarySummary } from '../lib/libraryStore';
import { supabase } from '../lib/supabase';

export const PUBLISH_MINIMUM_ENTRIES = 10;

const HANDLE_PATTERN = /^[A-Za-z0-9_-]{3,30}$/;
const HANDLE_RULE = 'A Public Handle uses 3 to 30 letters, digits, underscores or hyphens.';

export function LibraryPublishDialog({ languageId, library, onClose }: { languageId: string; library: LibrarySummary; onClose: () => void }) {
  const online = useOnlineStatus();
  const dialogRef = useModalDialog();
  const toast = useToast();
  const [savedHandle, setSavedHandle] = useState<string | null | undefined>(undefined);
  const [handle, setHandle] = useState('');
  const [notice, setNotice] = useState<{ field: 'handle' | 'form'; message: string } | null>(null);
  const [publishing, setPublishing] = useState(false);
  const answerLanguage = languageName(library.answerLanguageTag);
  const missingEntries = Math.max(PUBLISH_MINIMUM_ENTRIES - library.entryCount, 0);

  useEffect(() => {
    let active = true;
    void supabase.rpc('public_handle').then(({ data, error }) => {
      if (!active) return;
      if (error) setNotice({ field: 'form', message: `Your Public Handle could not be loaded. ${error.message}` });
      setSavedHandle(typeof data === 'string' ? data : null);
    });
    return () => { active = false; };
  }, []);

  async function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (missingEntries > 0 || savedHandle === undefined) return;
    if (savedHandle === null) {
      const cleanHandle = handle.trim();
      if (!HANDLE_PATTERN.test(cleanHandle)) {
        setNotice({ field: 'handle', message: HANDLE_RULE });
        return;
      }
      setNotice(null);
      setPublishing(true);
      const { data, error } = await supabase.rpc('set_public_handle', { p_handle: cleanHandle });
      if (error) {
        setPublishing(false);
        setNotice({ field: 'handle', message: error.message });
        return;
      }
      setSavedHandle(typeof data === 'string' ? data : cleanHandle);
    }
    setNotice(null);
    setPublishing(true);
    const { error } = await supabase.rpc('publish_library', { p_library_id: library.id });
    setPublishing(false);
    if (error) {
      setNotice({ field: 'form', message: error.message });
      return;
    }
    changeLibrary(languageId, changeLibraries((libraries) => libraries.map((item) => item.id === library.id ? { ...item, published: true } : item))).settle();
    toast.success(`“${library.name}” is published.`);
    onClose();
  }

  const offlineId = online ? '' : 'library-publish-offline-notice';
  const thresholdId = missingEntries > 0 ? 'library-publish-threshold' : '';
  const handleDescribedBy = ['library-handle-hint', notice?.field === 'handle' ? 'library-handle-error' : '', offlineId].filter(Boolean).join(' ');
  const blocked = !online || publishing || missingEntries > 0 || savedHandle === undefined;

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
          </ul>
        </section>
        <section aria-labelledby="library-publish-private">
          <h3 id="library-publish-private">Stays private</h3>
          <ul aria-label="Never shared">
            <li>Audio Clips</li>
            <li>Your learning progress</li>
            <li>Learning Materials</li>
            <li>Translations in other Answer Languages</li>
            <li>Your email address</li>
          </ul>
        </section>
      </div>
      {missingEntries > 0 && <p className="form-notice" role="status" id="library-publish-threshold">
        A Library needs at least {PUBLISH_MINIMUM_ENTRIES} Vocabulary Entries to be published. “{library.name}” has {library.entryCount}. Add {missingEntries} more to publish it.
      </p>}
      {missingEntries === 0 && savedHandle === null && <>
        <label htmlFor="library-public-handle">Public Handle</label>
        <input id="library-public-handle" value={handle} autoFocus autoComplete="off" spellCheck={false} maxLength={30} aria-invalid={notice?.field === 'handle'} aria-describedby={handleDescribedBy} disabled={!online || publishing} onChange={(event) => setHandle(event.target.value)} />
        <p className="library-publish-hint" id="library-handle-hint">Other Learners see this name instead of your email. Use 3 to 30 letters, digits, underscores or hyphens.</p>
        {notice?.field === 'handle' && <p className="form-notice error" role="alert" id="library-handle-error">{notice.message}</p>}
      </>}
      {missingEntries === 0 && savedHandle && <p className="library-publish-author">Published as <strong>@{savedHandle}</strong></p>}
      {notice?.field === 'form' && <p className="form-notice error" role="alert">{notice.message}</p>}
      {!online && <p className="form-notice" role="status" id="library-publish-offline-notice">You are offline. Publishing requires a connection.</p>}
      <div className="collection-dialog-actions">
        <button className="primary-button" type="submit" disabled={blocked} aria-describedby={[thresholdId, offlineId].filter(Boolean).join(' ') || undefined}>{publishing ? 'Publishing…' : 'Publish Library'}</button>
        <button className="secondary-button" type="button" onClick={onClose}>Cancel</button>
      </div>
    </form>
  </dialog>;
}
