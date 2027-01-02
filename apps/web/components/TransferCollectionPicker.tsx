'use client';

import { useEffect, useState } from 'react';
import { fetchCollectionChoices, type CollectionChoice, type TransferCollection } from '../lib/entryTransfers';
import { normalizeSearchText } from '../lib/searchText';
import { SearchablePicker, type SearchablePickerOption } from './SearchablePicker';

const NO_COLLECTION_ID = 'none';
const NEW_COLLECTION_PREFIX = 'new:';

function newCollectionOption(name: string): SearchablePickerOption {
  return { id: `${NEW_COLLECTION_PREFIX}${name}`, label: name, detail: 'New' };
}

export function TransferCollectionPicker({ libraryId, libraryName, suggestedName, value, disabled, describedBy, onChange }: {
  libraryId: string;
  libraryName: string;
  suggestedName: string;
  value: TransferCollection | null;
  disabled: boolean;
  describedBy: string | undefined;
  onChange: (collection: TransferCollection | null) => void;
}) {
  const [attempt, setAttempt] = useState(0);
  const [choices, setChoices] = useState<CollectionChoice[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let current = true;
    void fetchCollectionChoices(libraryId).then((result) => {
      if (!current) return;
      if ('error' in result) setFailed(true);
      else setChoices(result.collections);
    });
    return () => {
      current = false;
    };
  }, [attempt, libraryId]);

  if (failed) return <div className="transfer-collection-failure">
    <p className="form-notice error" role="alert">The Collections of “{libraryName}” could not be loaded.</p>
    <button className="secondary-button" type="button" disabled={disabled} aria-describedby={describedBy} onClick={() => { setFailed(false); setAttempt(attempt + 1); }}>Try again</button>
  </div>;

  const collections = choices ?? [];
  const isTaken = (name: string) => collections.some((collection) => normalizeSearchText(collection.name) === normalizeSearchText(name));
  const chosenName = value && !value.id ? value.name : '';
  const newNames = [...new Set([chosenName, suggestedName])].filter((name) => name && !isTaken(name));
  const options: SearchablePickerOption[] = [
    ...(value ? [{ id: NO_COLLECTION_ID, label: 'No Collection' }] : []),
    ...newNames.map(newCollectionOption),
    ...collections.map(({ id, name }) => ({ id, label: name })),
  ];

  function choose(id: string) {
    const collection = collections.find((item) => item.id === id);
    if (collection) onChange(collection);
    else onChange(id === NO_COLLECTION_ID ? null : { id: null, name: id.slice(NEW_COLLECTION_PREFIX.length) });
  }

  return <SearchablePicker
    id="transfer-collection"
    label="Collection (optional)"
    value={value ? value.id ?? newCollectionOption(value.name).id : ''}
    options={options}
    onChange={choose}
    onCreate={(name) => onChange({ id: null, name })}
    emptyMessage="No Collections yet. Type a name to create one."
    disabled={disabled || !choices}
    describedBy={describedBy}
  />;
}
