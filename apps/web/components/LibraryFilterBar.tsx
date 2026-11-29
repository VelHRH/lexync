'use client';

import { PROGRESS_STATE_LABELS, VOCABULARY_PROGRESS_STATES, type VocabularyProgressState } from '../lib/vocabularyProgress';

export type ProgressFilter = VocabularyProgressState | 'all';

const PROGRESS_OPTIONS: { value: ProgressFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  ...VOCABULARY_PROGRESS_STATES.map((state) => ({ value: state, label: PROGRESS_STATE_LABELS[state] })),
];

export function LibraryFilterBar({ query, progress, selecting, filing, onQueryChange, onProgressChange, onToggleSelecting }: {
  query: string;
  progress: ProgressFilter;
  selecting: boolean;
  filing: boolean;
  onQueryChange: (query: string) => void;
  onProgressChange: (progress: ProgressFilter) => void;
  onToggleSelecting: () => void;
}) {
  return (
    <div className="vocabulary-discovery-controls">
      <label className="visually-hidden" htmlFor="vocabulary-search">Search vocabulary</label>
      <input id="vocabulary-search" className="vocabulary-search" type="search" value={query} placeholder="Search expression or translation" onChange={(event) => onQueryChange(event.target.value)} />
      <div className="progress-filter-row">
        <div className="progress-filter" role="radiogroup" aria-label="Vocabulary Progress State">
          {PROGRESS_OPTIONS.map((option) => (
            <label key={option.value} className="progress-filter-chip">
              <input type="radio" name="vocabulary-progress-state" value={option.value} checked={progress === option.value} onChange={() => onProgressChange(option.value)} />
              <span>{option.label}</span>
            </label>
          ))}
        </div>
        <button aria-pressed={selecting} className="secondary-button library-select-toggle" type="button" disabled={filing} onClick={onToggleSelecting}>{selecting ? 'Done' : 'Select'}</button>
      </div>
    </div>
  );
}
