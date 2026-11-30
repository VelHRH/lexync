'use client';

import { useModalDialog } from '../hooks/useModalDialog';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import type { LibraryEntry } from '../lib/libraryStore';

export function VocabularyEntryDeleteDialog({ entry, onClose, onConfirm }: { entry: LibraryEntry; onClose: () => void; onConfirm: (entry: LibraryEntry) => void }) {
  const online = useOnlineStatus();
  const dialogRef = useModalDialog();

  function confirmDeletion() {
    onConfirm(entry);
    onClose();
  }

  return <dialog
    className="pair-delete-dialog vocabulary-delete-dialog"
    data-ui="vocabulary-delete-dialog"
    ref={dialogRef}
    aria-labelledby="delete-entry-heading"
    aria-describedby="delete-entry-description"
    onCancel={(event) => { event.preventDefault(); onClose(); }}
    onClose={onClose}
  >
    <h2 id="delete-entry-heading">Delete Vocabulary Entry</h2>
    <p id="delete-entry-description">Delete “{entry.expression}”? Senses, translations, Examples, and learning progress owned by this Vocabulary Entry will also be removed. This cannot be undone.</p>
    {!online && <p className="form-notice" role="status" id="delete-entry-offline-notice">You are offline. Deleting a Vocabulary Entry requires a connection.</p>}
    <div>
      <button
        className="secondary-button danger"
        type="button"
        disabled={!online}
        aria-describedby={online ? undefined : 'delete-entry-offline-notice'}
        onClick={confirmDeletion}
      >Delete Vocabulary Entry</button>
      <button className="secondary-button" type="button" onClick={onClose}>Cancel</button>
    </div>
  </dialog>;
}
