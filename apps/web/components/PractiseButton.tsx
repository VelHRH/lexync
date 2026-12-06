'use client';

import { useState, type ReactNode } from 'react';

export function PractiseButton({ id, label, className, locked, minimumEntries, disabled, describedBy, starting, onPractise }: {
  id: string;
  label: ReactNode;
  className: string;
  locked: boolean;
  minimumEntries: number;
  disabled: boolean;
  describedBy: string | undefined;
  starting: boolean;
  onPractise: () => void;
}) {
  const [lockShown, setLockShown] = useState(false);
  const lockId = `${id}-lock`;
  const buttonDescribedBy = locked ? [lockId, describedBy].filter(Boolean).join(' ') : describedBy;

  return (
    <span className="library-scope-practise" onMouseEnter={() => locked && setLockShown(true)} onMouseLeave={() => setLockShown(false)}>
      <button
        className={className}
        data-ui={id}
        type="button"
        disabled={!locked && (disabled || starting)}
        aria-disabled={locked || undefined}
        aria-describedby={buttonDescribedBy}
        onFocus={() => locked && setLockShown(true)}
        onBlur={() => setLockShown(false)}
        onKeyDown={(event) => { if (event.key === 'Escape' && lockShown) { event.stopPropagation(); setLockShown(false); } }}
        onClick={() => { if (!locked) onPractise(); }}
      >{starting ? 'Opening Lesson…' : label}</button>
      {locked && <span className="library-scope-lock" role="tooltip" id={lockId} hidden={!lockShown}>Practice unlocks at {minimumEntries} entries</span>}
    </span>
  );
}
