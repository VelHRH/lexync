'use client';

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { supabase } from '../lib/supabase';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { FoxLoader } from '@lexync/design-system/fox-loader';
import { LessonInProgressActions } from './LessonInProgressActions';
import { newWordsReturnText } from '../lib/themes/notice';

type ThemePlan = { sourceKind: 'general_topic' | 'music_artist'; name: string; firstSubtopic: string; summary: string; artist?: { id: string; name: string }; firstSong?: { name: string; album: string } };
type ThemeResponse = { plan?: ThemePlan; lesson?: { id: string }; error?: unknown; retryable?: boolean; themeAccessRequired?: boolean; lessonInProgress?: boolean; newWordsReturnAt?: unknown };
type Step = 'describe' | 'planning' | 'plan' | 'building';
type Failure = { message: string; retry: 'plan' | 'confirm' | null };

const sourceKindLabels: Record<ThemePlan['sourceKind'], string> = { general_topic: 'General topic', music_artist: 'Music artist' };
const fallbackError = 'A Theme could not be created right now. Please try again.';

export function ThemeCreator({ accessToken, learningLanguageId, activeLessonId, onLessonCreated, onDiscardLesson }: { accessToken: string; learningLanguageId: string; activeLessonId: string | null; onLessonCreated: () => void; onDiscardLesson: (lessonId: string) => void }) {
  const online = useOnlineStatus();
  const router = useRouter();
  const fieldId = useId();
  const [access, setAccess] = useState<boolean | null>(null);
  const [step, setStep] = useState<Step>('describe');
  const [description, setDescription] = useState('');
  const [plan, setPlan] = useState<ThemePlan | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const requestId = useRef(0);

  useEffect(() => {
    let active = true;
    void supabase.rpc('has_theme_access').then(({ data, error }) => {
      if (active) setAccess(!error && data === true);
    });
    return () => { active = false; };
  }, []);

  async function post(path: string, body: Record<string, unknown>): Promise<{ ok: boolean; payload: ThemeResponse }> {
    const response = await fetch(path, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    try {
      return { ok: response.ok, payload: await response.json() as ThemeResponse };
    } catch {
      return { ok: false, payload: { error: fallbackError, retryable: true } };
    }
  }

  function failureFrom(payload: ThemeResponse, retry: 'plan' | 'confirm'): Failure {
    if (payload.themeAccessRequired) setAccess(false);
    if (payload.lessonInProgress) onLessonCreated();
    const message = typeof payload.error === 'string' && payload.error.trim() ? payload.error : fallbackError;
    if (typeof payload.newWordsReturnAt === 'string') return { message: `${message} ${newWordsReturnText(payload.newWordsReturnAt)}`, retry: null };
    return { message, retry: payload.retryable ? retry : null };
  }

  async function requestPlan() {
    if (!online || !description.trim()) return;
    const currentRequestId = ++requestId.current;
    setFailure(null);
    setStep('planning');
    try {
      const { ok, payload } = await post('/api/themes/plan', { learningLanguageId, description });
      if (currentRequestId !== requestId.current) return;
      if (!ok || !payload.plan) {
        setFailure(failureFrom(payload, 'plan'));
        setStep('describe');
        return;
      }
      setPlan(payload.plan);
      setStep('plan');
    } catch {
      if (currentRequestId !== requestId.current) return;
      setFailure({ message: fallbackError, retry: 'plan' });
      setStep('describe');
    }
  }

  async function confirmPlan() {
    if (!online || !plan || !plan.name.trim() || !plan.firstSubtopic.trim()) return;
    const currentRequestId = ++requestId.current;
    setFailure(null);
    setStep('building');
    try {
      const { ok, payload } = await post('/api/themes', { learningLanguageId, description, plan });
      if (currentRequestId !== requestId.current) return;
      if (!ok || !payload.lesson) {
        setFailure(failureFrom(payload, 'confirm'));
        setStep('plan');
        return;
      }
      onLessonCreated();
      router.push(`/lessons/${payload.lesson.id}`);
    } catch {
      if (currentRequestId !== requestId.current) return;
      setFailure({ message: fallbackError, retry: 'confirm' });
      setStep('plan');
    }
  }

  function editDescription() {
    requestId.current += 1;
    setFailure(null);
    setPlan(null);
    setStep('describe');
  }

  function cancel() {
    requestId.current += 1;
    setFailure(null);
    setPlan(null);
    setDescription('');
    setStep('describe');
  }

  function submitDescription(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void requestPlan();
  }

  function submitPlan(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void confirmPlan();
  }

  const heading = access === false ? 'Themes are a paid feature'
    : activeLessonId ? 'Finish your Lesson first'
    : step === 'plan' || step === 'building' ? 'Check your Theme'
    : 'What do you love?';

  return <section className="dynamic-lesson-request theme-creator" data-ui="theme-creator" aria-labelledby="theme-heading" aria-busy={step === 'planning' || step === 'building' || access === null || undefined}>
    <div className="dynamic-lesson-request-heading">
      <h2 id="theme-heading">{heading}</h2>
      {access === false ? <p>A Theme builds a Library around something you love and keeps it growing with new words before every Lesson. Theme Access is not part of your account yet.</p>
        : activeLessonId ? <p>Lexync keeps one Lesson at a time, so your Theme can start once this one is finished or discarded.</p>
        : step === 'describe' || step === 'planning' ? <p>Describe a topic, and Lexync builds a Library for it with a first Lesson of new words.</p>
        : null}
    </div>
    {access === null ? <div className="theme-loading" aria-hidden="true"><div className="skeleton theme-loading-composer" /></div>
    : access === false ? <div className="theme-access-required" data-ui="theme-access-required">
      <Link className="secondary-button" href="/lessons">Back to Lessons</Link>
    </div>
    : activeLessonId ? <div className="dynamic-lesson-blocked" data-ui="theme-blocked">
      <p role="status">You have a Lesson in progress.</p>
      <LessonInProgressActions lessonId={activeLessonId} onDiscard={() => onDiscardLesson(activeLessonId)} />
    </div>
    : step === 'planning' || step === 'building' ? <div className="dynamic-lesson-building" data-ui="theme-working">
      <FoxLoader />
      <p className="dynamic-lesson-generating" role="status" aria-live="polite">{step === 'planning' ? 'Planning your Theme…' : 'Building your first Premium Lesson…'}</p>
      <p className="composer-help">This takes a few seconds. Keep this page open.</p>
      <p className="dynamic-lesson-building-request">{step === 'building' && plan ? plan.name : description.trim()}</p>
    </div>
    : step === 'plan' && plan ? <form className="theme-plan" data-ui="theme-plan" aria-label="Theme plan" onSubmit={submitPlan}>
      <p className="theme-plan-kind"><span className="theme-plan-kind-label">Theme Source</span> {sourceKindLabels[plan.sourceKind]}{plan.artist && ` · ${plan.artist.name}`}</p>
      <p className="theme-plan-summary">{plan.summary}</p>
      <div className="theme-plan-fields">
        <div className="theme-plan-field">
          <label htmlFor={`${fieldId}-name`}>Theme name</label>
          <input id={`${fieldId}-name`} value={plan.name} maxLength={80} onChange={(event) => setPlan({ ...plan, name: event.target.value })} disabled={!online} />
          <p className="theme-plan-hint">Your new Library is named after it.</p>
        </div>
        {plan.sourceKind === 'music_artist' && plan.firstSong ? <div className="theme-plan-field" data-ui="theme-plan-first-song">
          <p className="theme-plan-field-label">First song</p>
          <p className="theme-plan-value">{plan.firstSong.name} <span className="theme-plan-value-detail">from {plan.firstSong.album}</span></p>
          <p className="theme-plan-hint">The first Lesson brings eight to twelve new words around this song. Songs follow release order, oldest first.</p>
        </div> : <div className="theme-plan-field">
          <label htmlFor={`${fieldId}-subtopic`}>Start with</label>
          <input id={`${fieldId}-subtopic`} value={plan.firstSubtopic} maxLength={500} onChange={(event) => setPlan({ ...plan, firstSubtopic: event.target.value })} disabled={!online} />
          <p className="theme-plan-hint">The first Lesson brings eight to twelve new words from here.</p>
        </div>}
      </div>
      <div className="theme-plan-actions">
        <button className="primary-button" type="submit" data-ui="theme-confirm" disabled={!online || !plan.name.trim() || !plan.firstSubtopic.trim()}>Start first Lesson</button>
        <button className="secondary-button" type="button" onClick={editDescription}>Change description</button>
        <button className="text-button" type="button" onClick={cancel}>Cancel</button>
      </div>
    </form>
    : <form className="dynamic-lesson-request-form" onSubmit={submitDescription}>
      <div className="composer">
        <label className="visually-hidden" htmlFor={`${fieldId}-description`}>Describe your Theme</label>
        <textarea id={`${fieldId}-description`} placeholder="Football in Dortmund, cooking, train travel…" rows={2} maxLength={500} value={description} onChange={(event) => setDescription(event.target.value)} disabled={!online} />
        <button className="composer-send" type="submit" aria-label="Plan Theme" disabled={!online || !description.trim()}>
          <span aria-hidden="true">↑</span>
        </button>
      </div>
      {!online && <p className="form-notice" role="status">You are offline. Creating a Theme requires a connection.</p>}
    </form>}
    {failure && access !== false && !activeLessonId && (step === 'describe' || step === 'plan') && <div className="dynamic-lesson-failure form-notice error" data-ui="theme-failure">
      <p role="alert">{failure.message}</p>
      {failure.retry && <button className="secondary-button" type="button" data-ui="theme-retry" disabled={!online} onClick={() => void (failure.retry === 'plan' ? requestPlan() : confirmPlan())}>Try again</button>}
    </div>}
  </section>;
}
