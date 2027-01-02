'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useModalDialog } from '../hooks/useModalDialog';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { previewEntriesTransfer, type EntryTransfer, type TransferCollection, type TransferPreview } from '../lib/entryTransfers';
import type { LibrarySummary } from '../lib/libraryStore';
import { TransferCollectionPicker } from './TransferCollectionPicker';
import { TRANSFER_WORDS, TransferTargetPicker, entriesNoun, skippedEntriesSentence } from './VocabularyEntryTransferDialog';

function previewSentence(transfer: EntryTransfer, target: LibrarySummary, { transferCount, skippedCount }: TransferPreview) {
  if (!transferCount) return `“${target.name}” already has every selected Expression, so there is nothing to ${transfer}.`;
  const transferred = `${entriesNoun(transferCount)} will be ${TRANSFER_WORDS[transfer].participle}.`;
  return skippedCount ? `${transferred} ${skippedEntriesSentence(skippedCount, target.name, 'will be')}` : transferred;
}

export function VocabularySelectionTransferDialog({ transfer, entryIds, libraries, suggestedCollectionName, onClose, onTransfer }: {
  transfer: EntryTransfer;
  entryIds: string[];
  libraries: LibrarySummary[];
  suggestedCollectionName: string;
  onClose: () => void;
  onTransfer: (library: LibrarySummary, collection: TransferCollection | null) => Promise<string | null>;
}) {
  const online = useOnlineStatus();
  const dialogRef = useModalDialog();
  const [targetId, setTargetId] = useState('');
  const [collection, setCollection] = useState<TransferCollection | null>(null);
  const [preview, setPreview] = useState<TransferPreview | null>(null);
  const [notice, setNotice] = useState('');
  const [transferring, setTransferring] = useState(false);
  const { verb, gerund } = TRANSFER_WORDS[transfer];
  const target = libraries.find((library) => library.id === targetId);

  useEffect(() => {
    if (!targetId || !online) return;
    let current = true;
    void previewEntriesTransfer(entryIds, targetId).then((result) => {
      if (!current) return;
      if ('error' in result) {
        setNotice(result.error);
        setTargetId('');
      } else setPreview(result);
    });
    return () => {
      current = false;
    };
  }, [entryIds, online, targetId]);

  function chooseTarget(id: string) {
    setTargetId(id);
    setCollection(null);
    setPreview(null);
    setNotice('');
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!target) {
      setNotice('Choose a Library.');
      return;
    }
    if (!preview?.transferCount || transferring) return;
    setNotice('');
    setTransferring(true);
    const error = await onTransfer(target, collection);
    setTransferring(false);
    if (error) setNotice(error);
    else onClose();
  }

  const offlineId = online ? undefined : 'transfer-selection-offline-notice';
  const checking = Boolean(target) && !preview;

  return <dialog className="collection-dialog library-move-dialog" data-ui="library-move-dialog" ref={dialogRef} aria-labelledby="transfer-selection-heading" aria-describedby="transfer-selection-description" onCancel={(event) => { event.preventDefault(); onClose(); }} onClose={onClose}>
    <form onSubmit={submit}>
      <h2 id="transfer-selection-heading">{verb} {entriesNoun(entryIds.length)}</h2>
      <p id="transfer-selection-description">
        {transfer === 'copy'
          ? 'Each copy is a separate Vocabulary Entry with the same Senses, Examples and Audio Clip. Examples stay shared, so editing one changes it in both. Copies start without progress, and in no Collection unless you choose one.'
          : 'They keep their Senses, Examples, Audio Clips and learning progress, and leave their Collections.'}
      </p>
      <TransferTargetPicker transfer={transfer} libraries={libraries} targetId={targetId} disabled={!online || transferring} describedBy={offlineId} onChange={chooseTarget} />
      {target && <TransferCollectionPicker key={target.id} libraryId={target.id} libraryName={target.name} suggestedName={suggestedCollectionName} value={collection} disabled={!online || transferring} describedBy={offlineId} onChange={(choice) => { setCollection(choice); setNotice(''); }} />}
      <div className="collection-dialog-notice">
        {notice && <p className="form-notice error" role="alert">{notice}</p>}
        {online && !notice && <p className="transfer-preview" role="status">{target && (preview ? previewSentence(transfer, target, preview) : 'Checking for Expressions it already has…')}</p>}
        {!online && <p className="form-notice" role="status" id="transfer-selection-offline-notice">You are offline. {gerund} Vocabulary Entries requires a connection.</p>}
      </div>
      <div className="collection-dialog-actions">
        {preview?.transferCount !== 0 && <button className="primary-button" type="submit" disabled={!online || transferring || checking} aria-describedby={offlineId}>{transferring ? `${gerund}…` : preview ? `${verb} ${entriesNoun(preview.transferCount)}` : `${verb} Vocabulary Entries`}</button>}
        <button className="secondary-button" type="button" onClick={onClose}>Cancel</button>
      </div>
    </form>
  </dialog>;
}
