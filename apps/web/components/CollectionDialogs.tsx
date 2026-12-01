'use client';

import { useState, type FormEvent } from 'react';
import { useToast } from '@lexync/design-system/toast';
import { useModalDialog } from '../hooks/useModalDialog';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { addCollection, optimisticId, removeCollection, renameCollection } from '../lib/libraryChanges';
import { changeLibrary, confirmOptimisticId, mutateLibrary, type Collection } from '../lib/libraryStore';
import { supabase } from '../lib/supabase';

export type CollectionDialogRequest =
  | { kind: 'create' }
  | { kind: 'rename'; collection: Collection }
  | { kind: 'delete'; collection: Collection };

type CollectionDialogProps = { languageId: string; libraryId: string | null; request: CollectionDialogRequest | null; onClose: () => void; onSaved: (name: string, kind: 'create' | 'rename') => void; onDeleted: (collectionId: string, name: string) => void };

function CollectionFormDialog({ languageId, libraryId, collection, onClose, onSaved }: { languageId: string; libraryId: string | null; collection: Collection | null; onClose: () => void; onSaved: CollectionDialogProps['onSaved'] }) {
  const online = useOnlineStatus();
  const [collectionName, setCollectionName] = useState(collection?.name ?? '');
  const [notice, setNotice] = useState('');
  const dialogRef = useModalDialog();
  const toast = useToast();

  async function saveCollection(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = collectionName.trim();
    if (!name) {
      setNotice('Collection name is required.');
      return;
    }
    setNotice('');
    onSaved(name, collection ? 'rename' : 'create');
    if (collection) {
      const saving = toast.pending(`Renaming “${collection.name}”…`);
      const { error } = await mutateLibrary(languageId, renameCollection(collection.id, name), () => supabase.rpc('rename_collection', { p_collection_id: collection.id, p_name: name }));
      if (error) saving.error(`The Collection could not be renamed. ${error.message}`);
      else saving.dismiss();
      return;
    }
    const saving = toast.pending(`Creating “${name}”…`);
    const pendingId = optimisticId();
    const pending = changeLibrary(languageId, addCollection(pendingId, name));
    const { data, error } = await supabase.rpc('create_collection', { p_learning_language_id: languageId, p_name: name, p_library_id: libraryId });
    const collectionId = (data as { id: string } | null)?.id;
    if (error || !collectionId) {
      pending.rollback();
      saving.error(`The Collection could not be created. ${error?.message ?? ''}`.trim());
      return;
    }
    saving.dismiss();
    confirmOptimisticId(pendingId, collectionId);
    pending.replace(addCollection(collectionId, name));
    pending.settle();
  }

  const nameDescribedBy = [notice ? 'collection-name-error' : '', online ? '' : 'collection-dialog-offline-notice'].filter(Boolean).join(' ');

  return <dialog className="collection-dialog" ref={dialogRef} aria-labelledby="collection-dialog-heading" onCancel={(event) => { event.preventDefault(); onClose(); }} onClose={onClose}>
    <form onSubmit={saveCollection}>
      <h2 id="collection-dialog-heading">{collection ? 'Rename Collection' : 'Create Collection'}</h2>
      <label htmlFor="collection-name">Collection name</label>
      <input id="collection-name" value={collectionName} autoFocus aria-invalid={Boolean(notice)} aria-describedby={nameDescribedBy || undefined} onChange={(event) => setCollectionName(event.target.value)} disabled={!online} />
      <div className="collection-dialog-notice">
        {notice && <p className="form-notice error" role="alert" id="collection-name-error">{notice}</p>}
        {!online && <p className="form-notice" role="status" id="collection-dialog-offline-notice">You are offline. Collection changes require a connection.</p>}
      </div>
      <div className="collection-dialog-actions">
        <button className="primary-button" type="submit" disabled={!online} aria-describedby={online ? undefined : 'collection-dialog-offline-notice'}>{collection ? 'Save Collection' : 'Create Collection'}</button>
        <button className="secondary-button" type="button" onClick={onClose}>Cancel</button>
      </div>
    </form>
  </dialog>;
}

function DeleteCollectionDialog({ languageId, collection, onClose, onDeleted }: { languageId: string; collection: Collection; onClose: () => void; onDeleted: CollectionDialogProps['onDeleted'] }) {
  const online = useOnlineStatus();
  const dialogRef = useModalDialog();
  const toast = useToast();

  async function deleteCollection() {
    onDeleted(collection.id, collection.name);
    const deleting = toast.pending(`Deleting “${collection.name}”…`);
    const { error } = await mutateLibrary(languageId, removeCollection(collection.id), () => supabase.rpc('delete_collection', { p_collection_id: collection.id }));
    if (error) deleting.error(`The Collection could not be deleted. ${error.message}`);
    else deleting.dismiss();
  }

  return <dialog className="pair-delete-dialog collection-dialog" ref={dialogRef} aria-labelledby="delete-collection-heading" aria-describedby="delete-collection-description" onCancel={(event) => { event.preventDefault(); onClose(); }} onClose={onClose}>
    <h2 id="delete-collection-heading">Delete Collection</h2>
    <p id="delete-collection-description">Delete “{collection.name}”? Vocabulary Entries will stay in your Library.</p>
    {!online && <p className="form-notice" role="status" id="collection-dialog-offline-notice">You are offline. Collection changes require a connection.</p>}
    <div>
      <button className="secondary-button danger" type="button" disabled={!online} aria-describedby={online ? undefined : 'collection-dialog-offline-notice'} onClick={() => void deleteCollection()}>Delete Collection</button>
      <button className="secondary-button" type="button" onClick={onClose}>Cancel</button>
    </div>
  </dialog>;
}

export function CollectionDialogs({ languageId, libraryId, request, onClose, onSaved, onDeleted }: CollectionDialogProps) {
  if (!request) return null;
  const dialogKey = `${request.kind}:${request.kind === 'create' ? '' : request.collection.id}`;
  if (request.kind === 'delete') return <DeleteCollectionDialog key={dialogKey} languageId={languageId} collection={request.collection} onClose={onClose} onDeleted={onDeleted} />;
  return <CollectionFormDialog key={dialogKey} languageId={languageId} libraryId={libraryId} collection={request.kind === 'rename' ? request.collection : null} onClose={onClose} onSaved={onSaved} />;
}
