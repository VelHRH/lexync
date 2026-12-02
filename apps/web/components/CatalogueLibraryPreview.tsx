'use client';

import { useEffect, useState } from 'react';
import { useToast } from '@lexync/design-system/toast';
import { useModalDialog } from '../hooks/useModalDialog';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { addCatalogueLibrary, fetchCataloguePreview, type AddedLibrary, type CatalogueLibrary, type CataloguePreview } from '../lib/catalogue';
import { CatalogueAuthor, catalogueMeta } from './LibraryCatalogue';
import { AudioClipPlayer } from './VocabularyAudioClip';

export function CatalogueLibraryPreview({ library, onAdded, onClose }: { library: CatalogueLibrary; onAdded: (added: AddedLibrary) => void; onClose: () => void }) {
  const dialogRef = useModalDialog();
  const online = useOnlineStatus();
  const toast = useToast();
  const [preview, setPreview] = useState<CataloguePreview | null>(null);
  const [error, setError] = useState('');
  const [loadingMore, setLoadingMore] = useState(false);
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState('');

  useEffect(() => {
    let active = true;
    void fetchCataloguePreview(library.id, null).then((result) => {
      if (!active) return;
      if ('error' in result) setError(`The preview could not be loaded. ${result.error}`);
      else setPreview(result);
    });
    return () => { active = false; };
  }, [library.id]);

  async function loadMore() {
    if (!preview?.nextCursor) return;
    setLoadingMore(true);
    const result = await fetchCataloguePreview(library.id, preview.nextCursor);
    setLoadingMore(false);
    if ('error' in result) {
      setError(`More entries could not be loaded. ${result.error}`);
      return;
    }
    setPreview({ ...preview, entries: [...preview.entries, ...result.entries], nextCursor: result.nextCursor });
  }

  async function add() {
    setAddError('');
    setAdding(true);
    const pending = toast.pending(`Adding “${library.name}”…`);
    const result = await addCatalogueLibrary(library.id);
    setAdding(false);
    if ('error' in result) {
      pending.dismiss();
      setAddError(result.error);
      return;
    }
    pending.success(`“${library.name}” is in My library.`);
    onAdded(result);
  }

  const addLabel = library.added ? 'Added' : adding ? 'Adding…' : 'Add to My library';
  const reason = library.own ? 'This is your own Library.' : library.added ? 'You already added this Library. Find it in My library.' : !online ? 'You are offline. Adding requires a connection.' : '';

  return <dialog className="collection-dialog catalogue-preview" data-ui="catalogue-preview" ref={dialogRef} aria-labelledby="catalogue-preview-heading" onCancel={(event) => { event.preventDefault(); onClose(); }} onClose={onClose}>
    <header className="catalogue-preview-header">
      <h2 id="catalogue-preview-heading">{library.name}</h2>
      <CatalogueAuthor library={library} />
      <p className="library-meta">
        {catalogueMeta(library).map((part) => <span key={part}>{part}</span>)}
      </p>
      {library.description && <p className="catalogue-preview-description">{library.description}</p>}
    </header>
    <div className="catalogue-preview-body">
      {error && <p className="form-notice error" role="alert">{error}</p>}
      {!preview && !error && <div className="library-skeleton" aria-hidden="true"><div className="skeleton library-skeleton-row" /><div className="skeleton library-skeleton-row" /></div>}
      {preview && preview.collections.length > 0 && <section aria-labelledby="catalogue-preview-collections">
        <h3 id="catalogue-preview-collections">Collections</h3>
        <ul className="catalogue-preview-collections" aria-label="Collections">
          {preview.collections.map((collection) => <li key={collection.name}>{collection.name} <span>{collection.entryCount}</span></li>)}
        </ul>
      </section>}
      {preview && <section aria-labelledby="catalogue-preview-entries">
        <h3 id="catalogue-preview-entries">Vocabulary Entries</h3>
        <ul className="catalogue-preview-entries" aria-label="Vocabulary Entries">
          {preview.entries.map((entry, entryIndex) => <li key={`${entry.expression}-${entryIndex}`}>
            <div className="catalogue-preview-entry-head">
              <p className="catalogue-preview-expression">{entry.expression}</p>
              {entry.audioClipPath && <AudioClipPlayer dataUi="catalogue-preview-audio-clip" durationMs={entry.audioClipDurationMs} expression={entry.expression} path={entry.audioClipPath} />}
            </div>
            {entry.senses.map((sense, senseIndex) => <div className="catalogue-preview-sense" key={senseIndex}>
              <p>{sense.translations.join(', ')}</p>
              {sense.examples.map((example) => <blockquote key={example.text}>
                <p>{example.text}</p>
                {example.translations.map((translation) => <p className="catalogue-preview-example-translation" key={translation}>{translation}</p>)}
              </blockquote>)}
            </div>)}
          </li>)}
        </ul>
        {preview.nextCursor && <button className="text-button" type="button" disabled={loadingMore} onClick={() => void loadMore()}>{loadingMore ? 'Loading…' : 'Show more entries'}</button>}
      </section>}
    </div>
    {addError && <p className="form-notice error" role="alert">{addError}</p>}
    {reason && <p className="catalogue-preview-reason" id="catalogue-preview-reason">{reason}</p>}
    <div className="collection-dialog-actions">
      <button className="primary-button" type="button" disabled={library.own || library.added || adding || !online} aria-describedby={reason ? 'catalogue-preview-reason' : undefined} onClick={() => void add()}>{addLabel}</button>
      <button className="secondary-button" type="button" onClick={onClose}>Close</button>
    </div>
  </dialog>;
}
