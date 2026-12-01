'use client';

import type { RefObject } from 'react';
import type { Collection } from '../lib/libraryStore';

export const ALL_VOCABULARY_SCOPE = '';
export const NO_COLLECTION_SCOPE = 'none';
export const NO_COLLECTION_NAME = 'Not in a Collection';

export function entryCountDetail(count: number) {
  return `${count} ${count === 1 ? 'entry' : 'entries'}`;
}

export function byEntryCount(collections: Collection[]) {
  return [...collections].sort((left, right) => right.entryCount - left.entryCount || left.name.localeCompare(right.name));
}

export function LibraryCollectionPicker({ collections, selectedCollectionId, triggerRef, onOpen }: {
  collections: Collection[];
  selectedCollectionId: string;
  triggerRef: RefObject<HTMLButtonElement | null>;
  onOpen: () => void;
}) {
  const value = selectedCollectionId === ALL_VOCABULARY_SCOPE
    ? 'All'
    : selectedCollectionId === NO_COLLECTION_SCOPE
      ? NO_COLLECTION_NAME
      : collections.find((collection) => collection.id === selectedCollectionId)?.name ?? 'All';

  return <button
    className="collection-picker"
    data-ui="collection-picker"
    data-scoped={selectedCollectionId === ALL_VOCABULARY_SCOPE ? undefined : 'true'}
    type="button"
    ref={triggerRef}
    aria-haspopup="dialog"
    aria-label={`Collection: ${value}`}
    onClick={onOpen}
  >
    <span className="collection-picker-label" aria-hidden="true">Collection</span>
    <span className="collection-picker-value" aria-hidden="true">{value}</span>
    <span className="collection-picker-chevron" aria-hidden="true" />
  </button>;
}
