'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { supabase } from '../lib/supabase';
import { CompanionLoader } from './Companion';
import { LessonInProgressActions } from './LessonInProgressActions';

type DynamicLessonResponse = { lesson?: { id: string; source: string; status: string }; insufficientMaterial?: boolean; themeAccessRequired?: boolean; answerLanguageRequired?: boolean; error?: unknown; retryable?: boolean };

class DynamicLessonRequestError extends Error {
  constructor(message: string, readonly retryable: boolean) {
    super(message);
  }
}

export function DynamicLessonRequest({ accessToken, learningLanguageId, readyMaterialCount, activeLessonId, vocabularyLessonAvailable, onLessonCreated, onDiscardLesson }: { accessToken: string; learningLanguageId: string; readyMaterialCount: number | null; activeLessonId: string | null; vocabularyLessonAvailable: boolean; onLessonCreated: () => void; onDiscardLesson: (lessonId: string) => void }) {
  const online = useOnlineStatus();
  const router = useRouter();
  const [practiceRequest, setPracticeRequest] = useState('');
  const [answerLanguageTag, setAnswerLanguageTag] = useState('');
  const [answerLanguageRequired, setAnswerLanguageRequired] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [insufficientMaterial, setInsufficientMaterial] = useState('');
  const [webLessonOffer, setWebLessonOffer] = useState(false);
  const [access, setAccess] = useState<boolean | null>(null);
  const [error, setError] = useState('');
  const [retryable, setRetryable] = useState(false);
  const requestId = useRef(0);

  useEffect(() => {
    let current = true;
    void supabase.rpc('has_theme_access').then(({ data, error }) => {
      if (current) setAccess(!error && data === true);
    });
    return () => {
      current = false;
    };
  }, []);

  const needsMaterial = readyMaterialCount === 0 && access !== true;

  function safeApiError(payload: { error?: unknown }, fallback: string) {
    return typeof payload.error === 'string' && payload.error.trim() ? payload.error : fallback;
  }

  function submitRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void createLesson();
  }

  async function createLesson() {
    if (!online || readyMaterialCount === null || needsMaterial || submitting || activeLessonId) return;
    const currentRequestId = ++requestId.current;
    setSubmitting(true);
    setError('');
    setRetryable(false);
    setInsufficientMaterial('');
    setWebLessonOffer(false);
    try {
      const response = await fetch('/api/dynamic-lessons', {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ learningLanguageId, practiceRequest, ...(answerLanguageTag.trim() ? { answerLanguageTag } : {}) }),
      });
      let payload: DynamicLessonResponse;
      try {
        payload = await response.json() as DynamicLessonResponse;
      } catch {
        throw new Error('A Lesson could not be created right now. Please try again.');
      }
      if (currentRequestId !== requestId.current) return;
      if (payload.answerLanguageRequired) {
        setAnswerLanguageRequired(true);
        setError(safeApiError(payload, 'Choose the language you want to answer in.'));
        return;
      }
      if (payload.insufficientMaterial) {
        setInsufficientMaterial(safeApiError(payload, 'Your Learning Materials do not contain enough about that yet. Try describing what you want to practise differently, or add another Learning Material.'));
        setWebLessonOffer(payload.themeAccessRequired === true);
        return;
      }
      if (!response.ok || typeof payload.error === 'string' && payload.error.trim()) throw new DynamicLessonRequestError(safeApiError(payload, 'A Lesson could not be created right now. Please try again.'), payload.retryable === true);
      if (!payload.lesson) throw new Error('A Lesson could not be created right now. Please try again.');
      onLessonCreated();
      router.push(`/lessons/${payload.lesson.id}`);
    } catch (requestError) {
      if (currentRequestId !== requestId.current) return;
      setError(requestError instanceof DynamicLessonRequestError ? requestError.message : 'A Lesson could not be created right now. Please try again.');
      setRetryable(requestError instanceof DynamicLessonRequestError ? requestError.retryable : true);
    } finally {
      if (currentRequestId === requestId.current) setSubmitting(false);
    }
  }

  const blocked = !online || readyMaterialCount === null || needsMaterial || submitting;

  return <section className="dynamic-lesson-request" data-ui="dynamic-lesson-request" aria-labelledby="dynamic-lesson-heading" aria-busy={submitting || undefined}>
    <div className="dynamic-lesson-request-heading">
      <h2 id="dynamic-lesson-heading">{activeLessonId ? 'Finish your Lesson first' : 'What do you want to practise?'}</h2>
      {activeLessonId && <p>Lexync keeps one Lesson at a time, so this one is waiting for you before a new one can be built.</p>}
    </div>
    {activeLessonId ? <div className="dynamic-lesson-blocked" data-ui="dynamic-lesson-blocked">
      <p role="status">You have a Lesson in progress.</p>
      <LessonInProgressActions lessonId={activeLessonId} onDiscard={() => onDiscardLesson(activeLessonId)} />
    </div>
    : submitting ? <div className="dynamic-lesson-building" data-ui="dynamic-lesson-building">
      <CompanionLoader />
      <p className="dynamic-lesson-generating" role="status" aria-live="polite">{access ? 'Building your Lesson…' : 'Building your Lesson from your Learning Materials…'}</p>
      <p className="composer-help">This takes a few seconds. Keep this page open.</p>
      {practiceRequest.trim() && <p className="dynamic-lesson-building-request">{practiceRequest.trim()}</p>}
    </div>
    : <form className="dynamic-lesson-request-form" onSubmit={submitRequest}>
      <div className="composer">
        <label className="visually-hidden" htmlFor="practice-request">What do you want to practise?</label>
        <textarea id="practice-request" placeholder="The past tense in the article I saved yesterday…" rows={2} value={practiceRequest} onChange={(event) => setPracticeRequest(event.target.value)} disabled={!online} />
        <button className="composer-send" type="submit" aria-label="Create lesson" disabled={blocked}>
          <span aria-hidden="true">↑</span>
        </button>
      </div>
      {answerLanguageRequired && <div className="composer-field">
        <label htmlFor="practice-answer-language">Language you want to answer in</label>
        <input id="practice-answer-language" aria-describedby="practice-answer-language-help" value={answerLanguageTag} onChange={(event) => setAnswerLanguageTag(event.target.value)} disabled={!online} />
        <p className="composer-help" id="practice-answer-language-help">Enter a language tag such as en or uk.</p>
      </div>}
      <p className="composer-or" aria-hidden="true">or</p>
      <Link className="secondary-button composer-alternative" data-ui="front-door-vocabulary-lesson" href="/lessons/vocabulary" aria-disabled={!vocabularyLessonAvailable || undefined} tabIndex={vocabularyLessonAvailable ? undefined : -1}>Start a Vocabulary Lesson</Link>
    </form>}
    {!activeLessonId && !submitting && (!online ? <p className="form-notice" role="status">You are offline. Creating a Lesson from your Learning Materials requires a connection.</p>
      : needsMaterial ? <p className="form-notice" role="status">Add a Learning Material and wait for it to be ready before creating a Lesson from it. <Link className="text-link" href="/materials">Open Learning Materials</Link></p>
      : null)}
    {insufficientMaterial && <div className="form-notice dynamic-lesson-insufficient" data-ui="dynamic-lesson-insufficient">
      <p role="status">{insufficientMaterial}</p>
      {webLessonOffer && <p data-ui="dynamic-lesson-web-offer">With Theme Access, a paid feature, Lexync builds a Lesson on anything you ask for from the web, and still draws on your Learning Materials when they match. Theme Access is not part of your account yet.</p>}
    </div>}
    {error && !submitting && !activeLessonId && <div className="dynamic-lesson-failure form-notice error" data-ui="dynamic-lesson-failure">
      <p role="alert">{error}</p>
      {retryable && <button className="secondary-button" type="button" data-ui="dynamic-lesson-retry" onClick={() => { void createLesson(); }} disabled={blocked || Boolean(activeLessonId)}>Try again</button>}
    </div>}
  </section>;
}
