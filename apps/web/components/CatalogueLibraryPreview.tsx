'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useToast } from '@lexync/design-system/toast';
import { useModalDialog } from '../hooks/useModalDialog';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { addCatalogueLibrary, fetchCataloguePreview, reportCatalogueLibrary, type AddedLibrary, type CatalogueLibrary, type CataloguePreview } from '../lib/catalogue';
import { CatalogueAuthor, catalogueMeta } from './LibraryCatalogue';
import { AudioClipPlayer, ExampleAudioClipPlayer } from './VocabularyAudioClip';

const reportReasonLimit = 1000;

export function CatalogueLibraryPreview({ library, onAdded, onReported, onClose }: { library: CatalogueLibrary; onAdded: (added: AddedLibrary) => void; onReported: () => void; onClose: () => void }) {
  const dialogRef = useModalDialog();
  const online = useOnlineStatus();
  const toast = useToast();
  const [preview, setPreview] = useState<CataloguePreview | null>(null);
  const [error, setError] = useState('');
  const [loadingMore, setLoadingMore] = useState(false);
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState('');
  const [reporting, setReporting] = useState(false);
  const [reportReason, setReportReason] = useState('');
  const [sendingReport, setSendingReport] = useState(false);
  const [reportError, setReportError] = useState('');
  const reportReasonRef = useRef<HTMLTextAreaElement>(null);
  const reportButtonRef = useRef<HTMLButtonElement>(null);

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

  function openReport() {
    setReportError('');
    setReporting(true);
    requestAnimationFrame(() => reportReasonRef.current?.focus());
  }

  function cancelReport() {
    setReporting(false);
    setReportReason('');
    setReportError('');
    requestAnimationFrame(() => reportButtonRef.current?.focus());
  }

  async function sendReport(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!reportReason.trim()) {
      setReportError('Give a reason for the report.');
      reportReasonRef.current?.focus();
      return;
    }
    setReportError('');
    setSendingReport(true);
    const result = await reportCatalogueLibrary(library.id, reportReason);
    setSendingReport(false);
    if (result) {
      setReportError(result.error);
      return;
    }
    setReporting(false);
    setReportReason('');
    toast.success(`Report about “${library.name}” sent.`);
    onReported();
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
                <div className="catalogue-preview-example-line">
                  <p>{example.text}</p>
                  <ExampleAudioClipPlayer example={example} />
                </div>
                {example.translations.map((translation) => <p className="catalogue-preview-example-translation" key={translation}>{translation}</p>)}
              </blockquote>)}
            </div>)}
          </li>)}
        </ul>
        {preview.nextCursor && <button className="text-button" type="button" disabled={loadingMore} onClick={() => void loadMore()}>{loadingMore ? 'Loading…' : 'Show more entries'}</button>}
      </section>}
    </div>
    {reporting && <form className="catalogue-report" data-ui="catalogue-report" aria-labelledby="catalogue-report-heading" noValidate onSubmit={(event) => void sendReport(event)}>
      <h3 id="catalogue-report-heading">Report this Library</h3>
      <div className="field">
        <label htmlFor="catalogue-report-reason">Why are you reporting it?</label>
        <textarea id="catalogue-report-reason" ref={reportReasonRef} rows={3} maxLength={reportReasonLimit} value={reportReason} disabled={sendingReport} aria-invalid={reportError ? true : undefined} aria-describedby={reportError ? 'catalogue-report-hint catalogue-report-error' : 'catalogue-report-hint'} onChange={(event) => setReportReason(event.target.value)} />
        <p className="field-hint" id="catalogue-report-hint">Only Lexync sees reports. The author is not told who reported.</p>
        {reportError && <p className="form-notice error" id="catalogue-report-error" role="alert">{reportError}</p>}
      </div>
      <div className="catalogue-report-actions">
        <button className="secondary-button" type="submit" disabled={sendingReport || !online}>{sendingReport ? 'Sending…' : 'Send report'}</button>
        <button className="text-button" type="button" disabled={sendingReport} onClick={cancelReport}>Cancel</button>
      </div>
    </form>}
    {addError && <p className="form-notice error" role="alert">{addError}</p>}
    {reason && <p className="catalogue-preview-reason" id="catalogue-preview-reason">{reason}</p>}
    <div className="collection-dialog-actions">
      <button className="primary-button" type="button" disabled={library.own || library.added || adding || !online} aria-describedby={reason ? 'catalogue-preview-reason' : undefined} onClick={() => void add()}>{addLabel}</button>
      <button className="secondary-button" type="button" onClick={onClose}>Close</button>
      {!library.own && (library.reported
        ? <p className="catalogue-report-status" data-ui="catalogue-report-status">You reported this Library.</p>
        : !reporting && <button className="text-button catalogue-report-open" ref={reportButtonRef} type="button" disabled={!online} onClick={openReport}>Report Library</button>)}
    </div>
  </dialog>;
}
