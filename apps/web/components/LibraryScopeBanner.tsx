'use client';

import Link from 'next/link';
import type { Collection } from '../lib/libraryStore';
import { PractiseButton } from './PractiseButton';

export const PRACTICE_REASON_ID = 'library-collection-practice-reason';

export function LibraryScopeBanner({ collection, minimumEntries, requiredSenseCount, includesLearnedSenses, practiceReason, practiceDescribedBy, practiceStarting, activeLessonId, online, onPractise, onClear }: {
  collection: Collection;
  minimumEntries: number;
  requiredSenseCount: number;
  includesLearnedSenses: boolean;
  practiceReason: string;
  practiceDescribedBy: string | undefined;
  practiceStarting: boolean;
  activeLessonId: string | null;
  online: boolean;
  onPractise: () => void;
  onClear: () => void;
}) {
  return (
    <div className="library-scope">
      <div className="library-scope-identity">
        <span role="status">Filtered by {collection.name}</span>
        {practiceReason && <span className="library-scope-reason" role="status" id={PRACTICE_REASON_ID}>{practiceReason}</span>}
      </div>
      <div className="library-scope-actions">
        {activeLessonId ? <span className="library-scope-practise">
          <Link className="primary-button" data-ui="resume-lesson" href={`/lessons/${activeLessonId}`} aria-describedby={[PRACTICE_REASON_ID, practiceDescribedBy].filter(Boolean).join(' ')}>Resume Lesson</Link>
        </span> : <PractiseButton
          id="practise-collection"
          label="Practise"
          className="primary-button"
          locked={!collection.canPractise}
          lockMessage={collection.entryCount >= minimumEntries && !includesLearnedSenses && collection.eligibleSenseCount < requiredSenseCount
            ? `Not enough words for a Lesson of at least ${requiredSenseCount} questions. Learned words are excluded in Settings.`
            : `Practice unlocks at ${minimumEntries} entries`}
          disabled={!online}
          describedBy={practiceDescribedBy}
          starting={practiceStarting}
          onPractise={onPractise}
        />}
        <button className="library-scope-clear" type="button" aria-label={`Clear the ${collection.name} filter`} onClick={onClear}>
          <svg aria-hidden="true" focusable="false" height="20" viewBox="0 0 24 24" width="20"><path d="M6 6l12 12M18 6 6 18" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="1.8" /></svg>
        </button>
      </div>
    </div>
  );
}
