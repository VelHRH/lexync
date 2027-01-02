'use client';

import { useState, type FormEvent } from 'react';
import { useModalDialog } from '../hooks/useModalDialog';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import type { EntryTransfer, TransferCollection } from '../lib/entryTransfers';
import type { Collection, LibraryEntry, LibrarySummary } from '../lib/libraryStore';
import { libraryCountsDetail } from './LibrarySwitcher';
import { TransferCollectionPicker } from './TransferCollectionPicker';

export function listNames(names: string[]) {
  if (names.length < 2) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

export function entriesNoun(count: number) {
  return `${count} Vocabulary ${count === 1 ? 'Entry' : 'Entries'}`;
}

export const TRANSFER_WORDS: Record<EntryTransfer, { verb: string; gerund: string; participle: string }> = {
  move: { verb: 'Move', gerund: 'Moving', participle: 'moved' },
  copy: { verb: 'Copy', gerund: 'Copying', participle: 'copied' },
};

export function skippedEntriesSentence(count: number, libraryName: string, auxiliary = count === 1 ? 'was' : 'were') {
  return `${count} ${auxiliary} skipped because “${libraryName}” already has the ${count === 1 ? 'Expression' : 'Expressions'}.`;
}

export function TransferTargetPicker({ transfer, libraries, targetId, disabled, describedBy, onChange }: {
  transfer: EntryTransfer;
  libraries: LibrarySummary[];
  targetId: string;
  disabled: boolean;
  describedBy: string | undefined;
  onChange: (libraryId: string) => void;
}) {
  return <fieldset className="library-move-options" disabled={disabled} aria-describedby={describedBy}>
    <legend>{TRANSFER_WORDS[transfer].verb} to</legend>
    <div className="library-move-list">
      {libraries.map((library) => <label className="library-move-option" key={library.id}>
        <input type="radio" name="transfer-entry-library" value={library.id} checked={targetId === library.id} onChange={() => onChange(library.id)} />
        <span className="library-move-option-text">
          <span className="library-move-option-name">{library.name}</span>
          <span className="library-move-option-detail">{libraryCountsDetail(library)}</span>
        </span>
      </label>)}
    </div>
  </fieldset>;
}

export function VocabularyEntryTransferDialog({ transfer, entry, libraries, memberCollections, suggestedCollectionName, onClose, onTransfer }: {
  transfer: EntryTransfer;
  entry: LibraryEntry;
  libraries: LibrarySummary[];
  memberCollections: Collection[];
  suggestedCollectionName: string;
  onClose: () => void;
  onTransfer: (library: LibrarySummary, collection: TransferCollection | null) => Promise<string | null>;
}) {
  const online = useOnlineStatus();
  const dialogRef = useModalDialog();
  const [targetId, setTargetId] = useState('');
  const [collection, setCollection] = useState<TransferCollection | null>(null);
  const [notice, setNotice] = useState('');
  const [transferring, setTransferring] = useState(false);
  const { verb, gerund } = TRANSFER_WORDS[transfer];
  const target = libraries.find((library) => library.id === targetId);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!target) {
      setNotice('Choose a Library.');
      return;
    }
    setNotice('');
    setTransferring(true);
    const error = await onTransfer(target, collection);
    setTransferring(false);
    if (error) setNotice(error);
    else onClose();
  }

  const offlineId = online ? undefined : 'transfer-entry-offline-notice';

  return <dialog className="collection-dialog library-move-dialog" data-ui="library-move-dialog" ref={dialogRef} aria-labelledby="transfer-entry-heading" aria-describedby="transfer-entry-description" onCancel={(event) => { event.preventDefault(); onClose(); }} onClose={onClose}>
    <form onSubmit={submit}>
      <h2 id="transfer-entry-heading">{verb} “{entry.expression}”</h2>
      <p id="transfer-entry-description">
        {transfer === 'copy'
          ? 'This creates a separate Vocabulary Entry with the same Senses, Examples and Audio Clip. Examples stay shared, so editing one changes it in both. The copy starts without progress, and in no Collection unless you choose one.'
          : <>
            It keeps its Senses, Examples, Audio Clip and learning progress.
            {memberCollections.length > 0 && <> Moving removes it from {listNames(memberCollections.map((collection) => collection.name))}.</>}
          </>}
      </p>
      <TransferTargetPicker transfer={transfer} libraries={libraries} targetId={targetId} disabled={!online || transferring} describedBy={offlineId} onChange={(id) => { setTargetId(id); setCollection(null); setNotice(''); }} />
      {target && <TransferCollectionPicker key={target.id} libraryId={target.id} libraryName={target.name} suggestedName={suggestedCollectionName} value={collection} disabled={!online || transferring} describedBy={offlineId} onChange={(choice) => { setCollection(choice); setNotice(''); }} />}
      <div className="collection-dialog-notice">
        {notice && <p className="form-notice error" role="alert" id="transfer-entry-error">{notice}</p>}
        {!online && <p className="form-notice" role="status" id="transfer-entry-offline-notice">You are offline. {gerund} a Vocabulary Entry requires a connection.</p>}
      </div>
      <div className="collection-dialog-actions">
        <button className="primary-button" type="submit" disabled={!online || transferring} aria-describedby={offlineId}>{transferring ? `${gerund}…` : `${verb} Vocabulary Entry`}</button>
        <button className="secondary-button" type="button" onClick={onClose}>Cancel</button>
      </div>
    </form>
  </dialog>;
}
