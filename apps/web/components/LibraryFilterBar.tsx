'use client';

import type { ReactNode } from 'react';
import { PROGRESS_STATE_LABELS, VOCABULARY_PROGRESS_STATES, type VocabularyProgressState } from '../lib/vocabularyProgress';

export type ProgressFilter = VocabularyProgressState | 'all';

const PROGRESS_OPTIONS: { value: ProgressFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  ...VOCABULARY_PROGRESS_STATES.map((state) => ({ value: state, label: PROGRESS_STATE_LABELS[state] })),
];

export function LibraryFilterBar({ query, progress, onQueryChange, onProgressChange, collectionPicker, info }: {
  query: string;
  progress: ProgressFilter;
  onQueryChange: (query: string) => void;
  onProgressChange: (progress: ProgressFilter) => void;
  collectionPicker: ReactNode;
  info: ReactNode;
}) {
  return (
    <div className="vocabulary-discovery-controls">
      <label className="visually-hidden" htmlFor="vocabulary-search">Search vocabulary</label>
      <input id="vocabulary-search" className="vocabulary-search" type="search" value={query} placeholder="Search expression or translation" onChange={(event) => onQueryChange(event.target.value)} />
      {collectionPicker}
      <div className="progress-filter" role="radiogroup" aria-label="Vocabulary Progress State">
        {PROGRESS_OPTIONS.map((option) => (
          <label key={option.value} className="progress-filter-chip">
            <input type="radio" name="vocabulary-progress-state" value={option.value} checked={progress === option.value} onChange={() => onProgressChange(option.value)} />
            <span>{option.label}</span>
          </label>
        ))}
      </div>
      {info}
    </div>
  );
}
