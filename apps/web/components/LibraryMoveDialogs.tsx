'use client';

import { useState, type FormEvent } from 'react';
import { useModalDialog } from '../hooks/useModalDialog';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import type { Collection, LibraryEntry, LibrarySummary } from '../lib/libraryStore';
import { libraryCountsDetail } from './LibrarySwitcher';

function listNames(names: string[]) {
  if (names.length < 2) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

export function entriesNoun(count: number) {
  return `${count} Vocabulary ${count === 1 ? 'Entry' : 'Entries'}`;
}

export function VocabularyEntryMoveDialog({ entry, libraries, memberCollections, onClose, onMove }: {
  entry: LibraryEntry;
  libraries: LibrarySummary[];
  memberCollections: Collection[];
  onClose: () => void;
  onMove: (library: LibrarySummary) => Promise<string | null>;
}) {
  const online = useOnlineStatus();
  const dialogRef = useModalDialog();
  const [targetId, setTargetId] = useState('');
  const [notice, setNotice] = useState('');
  const [moving, setMoving] = useState(false);

  async function move(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const target = libraries.find((library) => library.id === targetId);
    if (!target) {
      setNotice('Choose a Library.');
      return;
    }
    setNotice('');
    setMoving(true);
    const error = await onMove(target);
    setMoving(false);
    if (error) setNotice(error);
    else onClose();
  }

  const offlineId = online ? undefined : 'move-entry-offline-notice';

  return <dialog className="collection-dialog library-move-dialog" data-ui="library-move-dialog" ref={dialogRef} aria-labelledby="move-entry-heading" aria-describedby="move-entry-description" onCancel={(event) => { event.preventDefault(); onClose(); }} onClose={onClose}>
    <form onSubmit={move}>
      <h2 id="move-entry-heading">Move “{entry.expression}”</h2>
      <p id="move-entry-description">
        It keeps its Senses, Examples, Audio Clip and learning progress.
        {memberCollections.length > 0 && <> Moving removes it from {listNames(memberCollections.map((collection) => collection.name))}.</>}
      </p>
      <fieldset className="library-move-options" disabled={!online || moving} aria-describedby={offlineId}>
        <legend>Move to</legend>
        <div className="library-move-list">
          {libraries.map((library) => <label className="library-move-option" key={library.id}>
            <input type="radio" name="move-entry-library" value={library.id} checked={targetId === library.id} onChange={() => { setTargetId(library.id); setNotice(''); }} />
            <span className="library-move-option-text">
              <span className="library-move-option-name">{library.name}</span>
              <span className="library-move-option-detail">{libraryCountsDetail(library)}</span>
            </span>
          </label>)}
        </div>
      </fieldset>
      <div className="collection-dialog-notice">
        {notice && <p className="form-notice error" role="alert" id="move-entry-error">{notice}</p>}
        {!online && <p className="form-notice" role="status" id="move-entry-offline-notice">You are offline. Moving a Vocabulary Entry requires a connection.</p>}
      </div>
      <div className="collection-dialog-actions">
        <button className="primary-button" type="submit" disabled={!online || moving} aria-describedby={offlineId}>{moving ? 'Moving…' : 'Move Vocabulary Entry'}</button>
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
