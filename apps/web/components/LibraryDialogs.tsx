'use client';

import { useState, type FormEvent } from 'react';
import { canonicalLanguageTag } from '@lexync/domain';
import { useToast } from '@lexync/design-system/toast';
import { useModalDialog } from '../hooks/useModalDialog';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { changeLibraries } from '../lib/libraryChanges';
import { changeLibrary, mutateLibrary, type LibrarySummary } from '../lib/libraryStore';
import { supabase } from '../lib/supabase';
import { entriesNoun } from './VocabularyEntryTransferDialog';

export type LibraryDialogRequest = { kind: 'create'; answerLanguageTag: string } | { kind: 'rename'; library: LibrarySummary };

export function LibraryDialog({ languageId, request, onClose, onCreated }: { languageId: string; request: LibraryDialogRequest; onClose: () => void; onCreated: (libraryId: string) => void }) {
  const library = request.kind === 'rename' ? request.library : null;
  const online = useOnlineStatus();
  const dialogRef = useModalDialog();
  const toast = useToast();
  const [name, setName] = useState(library?.name ?? '');
  const [description, setDescription] = useState(library?.description ?? '');
  const [answerLanguage, setAnswerLanguage] = useState(request.kind === 'create' ? request.answerLanguageTag : '');
  const [notice, setNotice] = useState<{ field: 'name' | 'answer'; message: string } | null>(null);
  const [saving, setSaving] = useState(false);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cleanName = name.trim();
    if (!cleanName) {
      setNotice({ field: 'name', message: 'Library name is required.' });
      return;
    }
    if (library) {
      setNotice(null);
      onClose();
      const renaming = toast.pending(`Renaming “${library.name}”…`);
      const { error } = await mutateLibrary(
        languageId,
        changeLibraries((libraries) => libraries.map((item) => item.id === library.id ? { ...item, name: cleanName, description: description.trim() || null } : item)),
        () => supabase.rpc('update_library', { p_library_id: library.id, p_name: cleanName, p_description: description }),
      );
      if (error) renaming.error(`The Library could not be renamed. ${error.message}`);
      else renaming.dismiss();
      return;
    }
    const answerTag = canonicalLanguageTag(answerLanguage);
    if (!answerTag) {
      setNotice({ field: 'answer', message: 'Enter an Answer Language such as en or pt-BR.' });
      return;
    }
    setNotice(null);
    setSaving(true);
    const { data, error } = await supabase.rpc('create_library', { p_learning_language_id: languageId, p_name: cleanName, p_answer_language_tag: answerTag, p_description: description });
    setSaving(false);
    const created = data as { id?: string; is_default?: boolean } | null;
    if (error || !created?.id) {
      toast.error(`The Library could not be created. ${error?.message ?? ''}`.trim());
      return;
    }
    const summary: LibrarySummary = { id: created.id, name: cleanName, description: description.trim() || null, answerLanguageTag: answerTag, isDefault: created.is_default === true, isPrimary: false, published: false, isCopy: false, isTheme: false, sourceAuthorUsername: null, addCount: 0, entryCount: 0, collectionCount: 0 };
    changeLibrary(languageId, changeLibraries((libraries) => libraries.some((item) => item.id === summary.id) ? libraries : [...libraries, summary])).settle();
    onCreated(created.id);
  }

  const heading = library ? 'Rename Library' : 'Create Library';
  const offlineId = online ? '' : 'library-dialog-offline-notice';
  const describedBy = (field: 'name' | 'answer') => [notice?.field === field ? `library-${field}-error` : '', offlineId].filter(Boolean).join(' ') || undefined;

  return <dialog className="collection-dialog library-dialog" ref={dialogRef} aria-labelledby="library-dialog-heading" onCancel={(event) => { event.preventDefault(); onClose(); }} onClose={onClose}>
    <form onSubmit={save}>
      <h2 id="library-dialog-heading">{heading}</h2>
      <label htmlFor="library-name">Library name</label>
      <input id="library-name" value={name} autoFocus maxLength={80} aria-invalid={notice?.field === 'name'} aria-describedby={describedBy('name')} disabled={!online || saving} onChange={(event) => setName(event.target.value)} />
      {notice?.field === 'name' && <p className="form-notice error" role="alert" id="library-name-error">{notice.message}</p>}
      <label htmlFor="library-description">Description (optional)</label>
      <textarea id="library-description" value={description} rows={2} maxLength={280} disabled={!online || saving} onChange={(event) => setDescription(event.target.value)} />
      {!library && <>
        <label htmlFor="library-answer-language">Answer Language</label>
        <input id="library-answer-language" value={answerLanguage} placeholder="en or pt-BR" aria-invalid={notice?.field === 'answer'} aria-describedby={describedBy('answer')} disabled={!online || saving} onChange={(event) => setAnswerLanguage(event.target.value)} />
        {notice?.field === 'answer' && <p className="form-notice error" role="alert" id="library-answer-error">{notice.message}</p>}
      </>}
      <div className="collection-dialog-notice">
        {!online && <p className="form-notice" role="status" id="library-dialog-offline-notice">You are offline. Library changes require a connection.</p>}
      </div>
      <div className="collection-dialog-actions">
        <button className="primary-button" type="submit" disabled={!online || saving} aria-describedby={offlineId || undefined}>{library ? 'Save Library' : saving ? 'Creating…' : 'Create Library'}</button>
        <button className="secondary-button" type="button" onClick={onClose}>Cancel</button>
      </div>
    </form>
  </dialog>;
}

export function LibraryDeleteDialog({ library, onlyLibrary, languageLabel, onClose, onDelete }: {
  library: LibrarySummary;
  onlyLibrary: boolean;
  languageLabel: string;
  onClose: () => void;
  onDelete: () => Promise<string | null>;
}) {
  const online = useOnlineStatus();
  const dialogRef = useModalDialog();
  const [notice, setNotice] = useState('');
  const [deleting, setDeleting] = useState(false);

  async function confirmDeletion() {
    setNotice('');
    setDeleting(true);
    const error = await onDelete();
    setDeleting(false);
    if (error) setNotice(error);
    else onClose();
  }

  const offlineId = online ? undefined : 'delete-library-offline-notice';
  const contents = library.entryCount === 0
    ? `Delete “${library.name}”? It has no Vocabulary Entries. Its Collections will also be removed.`
    : `Delete “${library.name}” and its ${entriesNoun(library.entryCount)}? Their Senses, Examples, Audio Clips, Collections and learning progress will also be removed.`;

  return <dialog className="collection-dialog library-delete-dialog" data-ui="library-delete-dialog" ref={dialogRef} aria-labelledby="delete-library-heading" aria-describedby="delete-library-description" onCancel={(event) => { event.preventDefault(); onClose(); }} onClose={onClose}>
    <form onSubmit={(event) => { event.preventDefault(); if (!onlyLibrary) void confirmDeletion(); }}>
      <h2 id="delete-library-heading">Delete Library</h2>
      {onlyLibrary
        ? <p id="delete-library-description">“{library.name}” is your only Library in {languageLabel}. Create another Library before deleting this one.</p>
        : <p id="delete-library-description">{contents} This cannot be undone.</p>}
      <div className="collection-dialog-notice">
        {notice && <p className="form-notice error" role="alert">{notice}</p>}
        {!online && !onlyLibrary && <p className="form-notice" role="status" id="delete-library-offline-notice">You are offline. Deleting a Library requires a connection.</p>}
      </div>
      <div className="collection-dialog-actions">
        {onlyLibrary
          ? <button className="secondary-button" type="button" autoFocus onClick={onClose}>Close</button>
          : <>
            <button className="secondary-button danger" type="submit" disabled={!online || deleting} aria-describedby={offlineId}>{deleting ? 'Deleting…' : 'Delete Library'}</button>
            <button className="secondary-button" type="button" autoFocus onClick={onClose}>Cancel</button>
          </>}
      </div>
    </form>
  </dialog>;
}
