'use client';

import { useEffect, useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import { supabase } from '../lib/supabase';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { continueThemeLesson, type ThemeArtistProposal } from '../lib/themes/continue';
import { ThemeProposal } from './ThemeProposal';

type ThemeContinuation = { id: string; name: string; libraryId: string; nextPosition: string; activeLessonId: string | null };

function parseContinuation(value: unknown): ThemeContinuation | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const item = value as Record<string, unknown>;
  if (typeof item.id !== 'string' || typeof item.name !== 'string' || typeof item.libraryId !== 'string') return null;
  const position = item.sourcePosition && typeof item.sourcePosition === 'object' ? item.sourcePosition as Record<string, unknown> : {};
  const next = position.next && typeof position.next === 'object' ? position.next as Record<string, unknown> : null;
  return {
    id: item.id,
    name: item.name,
    libraryId: item.libraryId,
    nextPosition: item.sourceKind === 'music_artist'
      ? (next && typeof next.track === 'string' && typeof next.line === 'number' ? `${next.track}, line ${next.line}` : '')
      : typeof position.subtopic === 'string' ? position.subtopic : '',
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
  const [proposal, setProposal] = useState<ThemeArtistProposal | null>(null);

  useEffect(() => {
    let active = true;
    void supabase.rpc('theme_continuation', { p_learning_language_id: learningLanguageId }).then(({ data, error: loadError }) => {
      if (active && !loadError) setTheme(parseContinuation(data));
    });
    return () => { active = false; };
  }, [learningLanguageId, activeLessonId]);

  if (!theme) return null;
  if (proposal) return <ThemeProposal proposal={proposal} onProposal={setProposal} />;

  const resuming = theme.activeLessonId !== null && theme.activeLessonId === activeLessonId;
  const blocked = activeLessonId !== null && !resuming;

  async function continueTheme() {
    if (!theme || starting || blocked) return;
    setStarting(true);
    setError('');
    const result = await continueThemeLesson({ id: theme.id });
    if ('error' in result) {
      setStarting(false);
      setError(`“${theme.name}” could not be continued. ${result.error}`);
      return;
    }
    if ('proposal' in result) {
      setStarting(false);
      setProposal(result.proposal);
      return;
    }
    router.push(result.path);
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
