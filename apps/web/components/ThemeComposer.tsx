'use client';

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { supabase } from '../lib/supabase';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { CompanionLoader } from './Companion';
import { LessonInProgressActions } from './LessonInProgressActions';
import { newWordsReturnText } from '../lib/themes/notice';

type Artist = { id: string; name: string };
type ArtistPlan = { sourceKind: 'music_artist'; name: string; summary: string; artists: Artist[] };
type ThemeResponse = { plan?: ArtistPlan; lesson?: { id: string }; error?: unknown; retryable?: boolean; themeAccessRequired?: boolean; lessonInProgress?: boolean; newWordsReturnAt?: unknown };
type Step = 'describe' | 'building' | 'plan';
type Failure = { message: string; retry: boolean };

const fallbackError = 'A Theme could not be created right now. Please try again.';

export function ThemeComposer({ accessToken, learningLanguageId, activeLessonId, vocabularyLessonAvailable, onLessonCreated, onDiscardLesson }: { accessToken: string; learningLanguageId: string; activeLessonId: string | null; vocabularyLessonAvailable: boolean; onLessonCreated: () => void; onDiscardLesson: (lessonId: string) => void }) {
  const online = useOnlineStatus();
  const router = useRouter();
  const fieldId = useId();
  const [access, setAccess] = useState<boolean | null>(null);
  const [step, setStep] = useState<Step>('describe');
  const [description, setDescription] = useState('');
  const [plan, setPlan] = useState<ArtistPlan | null>(null);
  const [artistId, setArtistId] = useState('');
  const [failure, setFailure] = useState<Failure | null>(null);
  const requestId = useRef(0);

  useEffect(() => {
    let active = true;
    void supabase.rpc('has_theme_access').then(({ data, error }) => {
      if (active) setAccess(!error && data === true);
    });
    return () => { active = false; };
  }, []);

  function failureFrom(payload: ThemeResponse): Failure {
    if (payload.themeAccessRequired) setAccess(false);
    if (payload.lessonInProgress) onLessonCreated();
    const message = typeof payload.error === 'string' && payload.error.trim() ? payload.error : fallbackError;
    if (typeof payload.newWordsReturnAt === 'string') return { message: `${message} ${newWordsReturnText(payload.newWordsReturnAt)}`, retry: false };
    return { message, retry: payload.retryable === true };
  }

  async function startTheme(chosen: { plan: ArtistPlan; artist: Artist } | null) {
    if (!online || !description.trim() || step === 'building') return;
    const currentRequestId = ++requestId.current;
    const returnStep: Step = chosen ? 'plan' : 'describe';
    setFailure(null);
    setStep('building');
    try {
      const response = await fetch('/api/themes', {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ learningLanguageId, description, ...(chosen ? { plan: { sourceKind: 'music_artist', name: chosen.plan.name, artist: chosen.artist } } : {}) }),
      });
      let payload: ThemeResponse;
      try {
        payload = await response.json() as ThemeResponse;
      } catch {
        payload = { error: fallbackError, retryable: true };
      }
      if (currentRequestId !== requestId.current) return;
      if (response.ok && payload.plan && !chosen) {
        setPlan(payload.plan);
        setArtistId('');
        setStep('plan');
        return;
      }
      if (!response.ok || !payload.lesson) {
        setFailure(failureFrom(payload));
        setStep(returnStep);
        return;
      }
      onLessonCreated();
      router.push(`/lessons/${payload.lesson.id}`);
    } catch {
      if (currentRequestId !== requestId.current) return;
      setFailure({ message: fallbackError, retry: true });
      setStep(returnStep);
    }
  }

  const chosenArtist = plan?.artists.find((artist) => artist.id === artistId) ?? null;

  function retry() {
    void startTheme(step === 'plan' && plan && chosenArtist ? { plan, artist: chosenArtist } : null);
  }

  function editDescription() {
    requestId.current += 1;
    setFailure(null);
    setPlan(null);
    setStep('describe');
  }

  function cancel() {
    editDescription();
    setDescription('');
  }

  function submitDescription(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void startTheme(null);
  }

  function submitPlan(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (plan && chosenArtist && plan.name.trim()) void startTheme({ plan, artist: chosenArtist });
  }

  const vocabularyLessonLink = <Link className="secondary-button composer-alternative" data-ui="front-door-vocabulary-lesson" href="/lessons/vocabulary" aria-disabled={!vocabularyLessonAvailable || undefined} tabIndex={vocabularyLessonAvailable ? undefined : -1}>Start a Vocabulary Lesson</Link>;

  const heading = access === false ? 'Themes are a paid feature'
    : activeLessonId ? 'Finish your Lesson first'
    : step === 'plan' ? 'Which artist do you mean?'
    : 'What do you want to practise?';

  return <section className="dynamic-lesson-request" data-ui="theme-composer" aria-labelledby={`${fieldId}-heading`} aria-busy={step === 'building' || undefined}>
    <div className="dynamic-lesson-request-heading">
      <h2 id={`${fieldId}-heading`}>{heading}</h2>
      {access === false ? <p>A Theme builds a Library around what you want to practise and keeps it growing with new words before every Lesson. Theme Access is not part of your account yet.</p>
        : activeLessonId ? <p>Lexync keeps one Lesson at a time, so this one is waiting for you before a new Theme can start.</p>
        : step === 'plan' && plan ? <p>Several artists match “{description.trim()}”. Choose the one whose songs you want to learn through.</p>
        : null}
    </div>
    {access === false ? <div className="theme-access-required" data-ui="theme-access-required">{vocabularyLessonLink}</div>
    : activeLessonId ? <div className="dynamic-lesson-blocked" data-ui="theme-blocked">
      <p role="status">You have a Lesson in progress.</p>
      <LessonInProgressActions lessonId={activeLessonId} onDiscard={() => onDiscardLesson(activeLessonId)} />
    </div>
    : step === 'building' ? <div className="dynamic-lesson-building" data-ui="theme-working">
      <CompanionLoader />
      <p className="dynamic-lesson-generating" role="status" aria-live="polite">Building your first Theme Lesson…</p>
      <p className="composer-help">This takes a few seconds. Keep this page open.</p>
      <p className="dynamic-lesson-building-request">{plan && chosenArtist ? plan.name : description.trim()}</p>
    </div>
    : step === 'plan' && plan ? <form className="theme-plan" data-ui="theme-plan" aria-label="Theme plan" onSubmit={submitPlan}>
      <p className="theme-plan-summary">{plan.summary}</p>
      <fieldset className="library-move-options" disabled={!online}>
        <legend>Artist</legend>
        <div className="library-move-list">
          {plan.artists.map((artist) => <label className="library-move-option" key={artist.id}>
            <input type="radio" name={`${fieldId}-artist`} value={artist.id} checked={artistId === artist.id} onChange={() => setArtistId(artist.id)} />
            <span className="library-move-option-text"><span className="library-move-option-name">{artist.name}</span></span>
          </label>)}
        </div>
      </fieldset>
      <div className="theme-plan-field">
        <label htmlFor={`${fieldId}-name`}>Theme name</label>
        <input id={`${fieldId}-name`} value={plan.name} maxLength={80} onChange={(event) => setPlan({ ...plan, name: event.target.value })} disabled={!online} />
        <p className="theme-plan-hint">Your new Library is named after it.</p>
      </div>
      <div className="theme-plan-actions">
        <button className="primary-button" type="submit" data-ui="theme-confirm" disabled={!online || !chosenArtist || !plan.name.trim()}>Start first Lesson</button>
        <button className="secondary-button" type="button" onClick={editDescription}>Change description</button>
        <button className="text-button" type="button" onClick={cancel}>Cancel</button>
      </div>
    </form>
    : <form className="dynamic-lesson-request-form" onSubmit={submitDescription}>
      <div className="composer">
        <label className="visually-hidden" htmlFor={`${fieldId}-description`}>What do you want to practise?</label>
        <textarea id={`${fieldId}-description`} placeholder="I want to practise ordering food in a café…" rows={2} maxLength={500} value={description} onChange={(event) => setDescription(event.target.value)} disabled={!online || access === null} />
        <button className="composer-send" type="submit" aria-label="Start Theme" disabled={!online || access === null || !description.trim()}>
          <span aria-hidden="true">↑</span>
        </button>
      </div>
      <p className="composer-or" aria-hidden="true">or</p>
      {vocabularyLessonLink}
    </form>}
    {access !== false && !activeLessonId && step === 'describe' && !online && <p className="form-notice" role="status">You are offline. Starting a Theme requires a connection.</p>}
    {failure && access !== false && !activeLessonId && step !== 'building' && <div className="dynamic-lesson-failure form-notice error" data-ui="theme-failure">
      <p role="alert">{failure.message}</p>
      {failure.retry && <button className="secondary-button" type="button" data-ui="theme-retry" disabled={!online} onClick={retry}>Try again</button>}
    </div>}
  </section>;
}
