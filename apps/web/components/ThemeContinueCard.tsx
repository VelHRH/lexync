'use client';

import { useEffect, useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import { supabase } from '../lib/supabase';
import { useOnlineStatus } from '../hooks/useOnlineStatus';

type ThemeContinuation = { name: string; libraryId: string; nextPosition: string; activeLessonId: string | null };

function parseContinuation(value: unknown): ThemeContinuation | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const item = value as Record<string, unknown>;
  if (typeof item.name !== 'string' || typeof item.libraryId !== 'string') return null;
  const position = item.sourcePosition && typeof item.sourcePosition === 'object' ? item.sourcePosition as Record<string, unknown> : {};
  return {
    name: item.name,
    libraryId: item.libraryId,
    nextPosition: typeof position.subtopic === 'string' ? position.subtopic : '',
    activeLessonId: typeof item.activeLessonId === 'string' ? item.activeLessonId : null,
  };
}

export function ThemeContinueCard({ learningLanguageId, activeLessonId }: { learningLanguageId: string; activeLessonId: string | null }) {
  const router = useRouter();
  const online = useOnlineStatus();
  const headingId = useId();
  const reasonId = useId();
  const [theme, setTheme] = useState<ThemeContinuation | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    void supabase.rpc('theme_continuation', { p_learning_language_id: learningLanguageId }).then(({ data, error: loadError }) => {
      if (active && !loadError) setTheme(parseContinuation(data));
    });
    return () => { active = false; };
  }, [learningLanguageId, activeLessonId]);

  if (!theme) return null;

  const resuming = theme.activeLessonId !== null && theme.activeLessonId === activeLessonId;
  const blocked = activeLessonId !== null && !resuming;

  async function continueTheme() {
    if (!theme || starting || blocked) return;
    setStarting(true);
    setError('');
    const { data, error: startError } = await supabase.rpc('start_or_resume_vocabulary_lesson', { p_learning_language_id: learningLanguageId, p_library_id: theme.libraryId });
    const lessonId = data && typeof data === 'object' && 'id' in data && typeof (data as { id: unknown }).id === 'string' ? (data as { id: string }).id : '';
    if (startError || !lessonId) {
      setStarting(false);
      setError(`“${theme.name}” could not be continued. ${startError?.message ?? 'A Lesson could not be opened right now.'}`);
      return;
    }
    router.push(`/lessons/${lessonId}`);
  }

  return <section className="theme-continue" data-ui="theme-continue" aria-labelledby={headingId}>
    <div className="theme-continue-text">
      <h2 id={headingId}>Continue: {theme.name}</h2>
      {theme.nextPosition && <p>Next: {theme.nextPosition}</p>}
      {blocked && <p id={reasonId}>Finish the Lesson in progress first.</p>}
    </div>
    <button className="primary-button" type="button" data-ui="theme-continue-action" disabled={!online || blocked || starting} aria-describedby={blocked ? reasonId : undefined} onClick={() => void continueTheme()}>
      {starting ? 'Opening Lesson…' : resuming ? 'Resume Lesson' : 'Continue'}
    </button>
    {error && <p className="form-notice error theme-continue-error" role="alert">{error}</p>}
  </section>;
}
