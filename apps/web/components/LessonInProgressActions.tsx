'use client';

import { useCallback, useRef, useState } from 'react';
import Link from 'next/link';
import { useOnlineStatus } from '../hooks/useOnlineStatus';

export function LessonInProgressActions({ lessonId, onDiscard }: { lessonId: string; onDiscard: () => void }) {
  const online = useOnlineStatus();
  const [confirming, setConfirming] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);

  const setDialogRef = useCallback((dialog: HTMLDialogElement | null) => {
    dialogRef.current = dialog;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  function openConfirm() {
    returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setConfirming(true);
  }

  function closeConfirm(restoreFocus = true) {
    dialogRef.current?.close();
    setConfirming(false);
    if (restoreFocus) returnFocus.current?.focus();
  }

  function discardLesson() {
    closeConfirm(false);
    onDiscard();
  }

  return <div className="lesson-progress-actions">
    <Link className="primary-button" data-ui="resume-lesson" href={`/lessons/${lessonId}`}>Resume Lesson</Link>
    <button className="secondary-button danger" data-ui="discard-lesson" type="button" disabled={!online} onClick={openConfirm}>Discard Lesson</button>
    {confirming && <dialog className="pair-delete-dialog" ref={setDialogRef} aria-labelledby="discard-lesson-heading" aria-describedby="discard-lesson-description" onCancel={(event) => { event.preventDefault(); closeConfirm(); }}>
      <h2 id="discard-lesson-heading">Discard this Lesson?</h2>
      <p id="discard-lesson-description">The Lesson and the answers you have given in it are deleted, and it will not appear in your history. This cannot be undone.</p>
      <div>
        <button className="secondary-button danger" type="button" disabled={!online} onClick={discardLesson}>Discard Lesson</button>
        <button className="secondary-button" type="button" onClick={() => closeConfirm()}>Cancel</button>
      </div>
    </dialog>}
  </div>;
}
