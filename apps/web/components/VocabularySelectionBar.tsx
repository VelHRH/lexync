'use client';

import type { Ref } from 'react';
import { MAX_TRANSFERRED_ENTRIES, type EntryTransfer } from '../lib/entryTransfers';

export function VocabularySelectionBar({ selecting, selectedCount, matchingCount, selectingAll, selectAllReady, online, offlineReason, toggleRef, onToggle, onSelectAll, onClear, onTransfer }: {
  selecting: boolean;
  selectedCount: number;
  matchingCount: number;
  selectingAll: boolean;
  selectAllReady: boolean;
  online: boolean;
  offlineReason: string | undefined;
  toggleRef: Ref<HTMLButtonElement>;
  onToggle: () => void;
  onSelectAll: () => void;
  onClear: () => void;
  onTransfer: (transfer: EntryTransfer) => void;
}) {
  const allSelected = selectedCount > 0 && selectedCount >= matchingCount;
  const overLimit = selectedCount > MAX_TRANSFERRED_ENTRIES;
  const transferable = online && selectedCount > 0 && !overLimit;
  const transferReason = offlineReason ?? (overLimit ? 'vocabulary-selection-limit' : undefined);

  return <div className="vocabulary-selection-bar" role="group" aria-label="Vocabulary Entry selection" data-selecting={selecting ? 'true' : undefined}>
    {selecting && <>
      <span className="vocabulary-selection-count" role="status">{selectedCount} selected</span>
      {allSelected
        ? <button className="inline-button" type="button" key="select-all" onClick={onClear}>Clear selection</button>
        : <button className="inline-button" type="button" key="select-all" disabled={!online || !selectAllReady || matchingCount === 0} aria-disabled={selectingAll || undefined} aria-describedby={offlineReason} onClick={selectingAll ? undefined : onSelectAll}>{selectingAll ? 'Selecting…' : `Select all ${matchingCount}`}</button>}
      <span className="vocabulary-selection-actions">
        <button className="secondary-button" type="button" disabled={!transferable} aria-describedby={transferReason} onClick={() => onTransfer('move')}>Move</button>
        <button className="secondary-button" type="button" disabled={!transferable} aria-describedby={transferReason} onClick={() => onTransfer('copy')}>Copy</button>
      </span>
    </>}
    <button className={selecting ? 'inline-button' : 'secondary-button'} type="button" key="toggle" ref={toggleRef} onClick={onToggle}>{selecting ? 'Done' : 'Select'}</button>
    {selecting && overLimit && <p className="vocabulary-selection-limit" role="status" id="vocabulary-selection-limit">You can move or copy at most {MAX_TRANSFERRED_ENTRIES} Vocabulary Entries at a time. Select fewer, or narrow the search.</p>}
  </div>;
}
