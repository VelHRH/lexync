'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Collection, LibraryChange, LibraryChangeHandle, LibraryEntry } from '../lib/libraryStore';
import { isOptimisticId } from '../lib/libraryChanges';
import { PROGRESS_STATE_LABELS } from '../lib/vocabularyProgress';
import { SearchablePicker } from './SearchablePicker';
import { ExampleAudioClipPlayer, VocabularyAudioClipPlayer, VocabularyAudioClipRecorder } from './VocabularyAudioClip';

export function VocabularyEntryCard({ entry, selected, editor, memberCollections, otherCollections, online, offlineReason, onChangeMembership, onCreateCollection, onEdit, onMove, onCopy, onDelete, onClipChange, onSelectedChange }: {
  entry: LibraryEntry;
  selected: boolean;
  editor: ReactNode;
  memberCollections: Collection[];
  otherCollections: Collection[];
  online: boolean;
  offlineReason: string | undefined;
  onChangeMembership: (collection: Collection, member: boolean) => void;
  onCreateCollection: (name: string) => void;
  onEdit: () => void;
  onMove?: () => void;
  onCopy?: () => void;
  onDelete: () => void;
  onClipChange: (change: LibraryChange) => LibraryChangeHandle;
  onSelectedChange?: (selected: boolean) => void;
}) {
  const actionable = online && !isOptimisticId(entry.id) && !entry.senses.some((sense) => isOptimisticId(sense.id));
  const [picking, setPicking] = useState(false);
  const [restoreFocus, setRestoreFocus] = useState(false);
  const addButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (picking || !restoreFocus) return;
    addButton.current?.focus();
    queueMicrotask(() => setRestoreFocus(false));
  }, [picking, restoreFocus]);

  function closePicker(focusAdd: boolean) {
    setPicking(false);
    setRestoreFocus(focusAdd);
  }

  function renderMemberChip(collection: Collection) {
    return <span className="collection-chip member" key={collection.id} data-ui="entry-collection">
      <span className="collection-chip-name">{collection.name}</span>
      <button className="collection-chip-remove" type="button" aria-label={`Remove ${entry.expression} from ${collection.name}`} disabled={!actionable} aria-describedby={offlineReason} onClick={() => onChangeMembership(collection, true)}><span aria-hidden="true">×</span></button>
    </span>;
  }

  return (
    <article className="vocabulary-entry-item" data-has-clip={entry.audioClipPath ? 'true' : undefined} data-selecting={onSelectedChange ? 'true' : undefined} data-selected={onSelectedChange && selected ? 'true' : undefined}>
      {onSelectedChange && <label className="vocabulary-entry-select">
        <input type="checkbox" aria-label={`Select ${entry.expression}`} checked={selected} disabled={isOptimisticId(entry.learningVocabularyEntryId)} onChange={(event) => onSelectedChange(event.target.checked)} />
      </label>}
      {entry.audioClipPath && <span className="vocabulary-entry-audio" data-ui="vocabulary-row-audio"><VocabularyAudioClipPlayer entry={entry} /></span>}
      <details className="vocabulary-entry" open={editor ? true : undefined}>
        <summary>
          <span className="vocabulary-entry-identity">
            <h3 className="vocabulary-entry-expression">{entry.expression}</h3>
            <span className="vocabulary-entry-gloss">{entry.senses.flatMap((sense) => sense.translations.map((item) => item.text)).join(' · ') || 'No translation yet'}</span>
          </span>
          <span className="vocabulary-entry-marks">
            {entry.progressState && <span className="vocabulary-progress-badge" data-ui="entry-progress-state" data-state={entry.progressState}><span className="vocabulary-progress-meter" aria-hidden="true"><i /><i /><i /></span><span className="vocabulary-progress-label">{PROGRESS_STATE_LABELS[entry.progressState]}</span></span>}
            {entry.senses.length > 1 && <span className="surface-tally">{entry.senses.length}</span>}
          </span>
        </summary>
        <div>
        {editor ?? <div className="vocabulary-entry-body">
          {entry.senses.map((sense, index) => <section className="vocabulary-sense" key={sense.id} role="group" aria-labelledby={`sense-${sense.id}`}>
            <h4 className={entry.senses.length > 1 ? undefined : 'visually-hidden'} id={`sense-${sense.id}`}>Sense {index + 1}</h4>
            {sense.translations.map((item) => <p key={item.id}>{item.text} <span>{item.answer_language_tag}</span></p>)}
            {sense.examples.map((item) => <div className="vocabulary-sense-example" key={item.id}>
              <div className="vocabulary-example-line">
                <p className="vocabulary-example">{item.text}</p>
                <ExampleAudioClipPlayer example={item} />
              </div>
              {item.translations.map((translation) => <p className="vocabulary-example-translation" key={translation.id}>{translation.text} <span>{translation.answer_language_tag}</span></p>)}
            </div>)}
          </section>)}
          <VocabularyAudioClipRecorder entry={entry} online={actionable} onChange={onClipChange} />
          <div className="entry-collections" role="group" aria-labelledby={`entry-collections-${entry.id}`}>
            <h4 id={`entry-collections-${entry.id}`}>Collections</h4>
            <div className="entry-collections-member">
              {memberCollections.map(renderMemberChip)}
              {!picking && <button className="collection-chip add" type="button" ref={addButton} disabled={!actionable} aria-describedby={offlineReason} onClick={() => setPicking(true)}><span aria-hidden="true">+</span> Add to collection</button>}
            </div>
            {picking && <div className="entry-collections-picker">
              <SearchablePicker
                id={`entry-collection-picker-${entry.id}`}
                label={`Add ${entry.expression} to a collection`}
                value=""
                options={otherCollections.map((collection) => ({ id: collection.id, label: collection.name }))}
                emptyMessage={otherCollections.length ? 'No Collections match. Type a name to create one.' : 'Type a name to create a Collection.'}
                disabled={!actionable}
                describedBy={offlineReason}
                autoFocus
                onChange={(id) => {
                  const collection = otherCollections.find((item) => item.id === id);
                  closePicker(true);
                  if (collection) onChangeMembership(collection, false);
                }}
                onCreate={(name) => { closePicker(true); onCreateCollection(name); }}
                onDismiss={(reason) => closePicker(reason === 'escape')}
              />
            </div>}
          </div>
          <div className="vocabulary-entry-actions">
            <div className="vocabulary-entry-actions-main">
              <button className="secondary-button" type="button" aria-label={`Edit ${entry.expression}`} disabled={!actionable} aria-describedby={offlineReason} onClick={onEdit}>Edit</button>
              {onMove && <button className="secondary-button" type="button" aria-label={`Move ${entry.expression}`} disabled={!actionable} aria-describedby={offlineReason} onClick={onMove}>Move</button>}
              {onCopy && <button className="secondary-button" type="button" aria-label={`Copy ${entry.expression}`} disabled={!actionable} aria-describedby={offlineReason} onClick={onCopy}>Copy</button>}
            </div>
            <button className="inline-button danger" type="button" aria-label={`Delete ${entry.expression}`} disabled={!actionable} aria-describedby={offlineReason} onClick={onDelete}>Delete</button>
          </div>
        </div>}
        </div>
      </details>
    </article>
  );
}
