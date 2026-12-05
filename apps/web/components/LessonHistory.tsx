'use client';

import { languageName } from '@lexync/domain';
import { useEffect, useMemo, useState } from 'react';
import { supabase } from '../lib/supabase';

type LessonQuestion = {
  ordinal: number;
  question_type: 'translation' | 'cloze' | 'listening';
  direction: 'recognition' | 'recall' | null;
  selected_answer: string | null;
  correct_answer: string | null;
  is_correct: boolean | null;
  answered_at: string | null;
};

type CompletedLesson = {
  id: string;
  learning_language_tag: string;
  completed_at: string;
  correct_count: number;
  total_count: number;
  source: 'vocabulary' | 'dynamic' | null;
  collection_id: string | null;
  collection_name: string | null;
  library_id: string | null;
  library_name: string | null;
  questions: LessonQuestion[];
};

type SenseStatistic = {
  sense_id: string;
  expression: string;
  practice_count: number;
  last_practiced_at: string | null;
};

type LessonHistoryData = { lessons: CompletedLesson[]; senseStatistics: SenseStatistic[] };

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function parseJson(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return value;
  }
}

function textValue(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null;
}

function numberValue(value: unknown, fallback: number): number {
  const number = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function parseQuestion(value: unknown): LessonQuestion | null {
  if (!isRecord(value)) return null;
  const questionType = value.question_type === 'translation' || value.question_type === 'cloze' || value.question_type === 'listening' ? value.question_type : null;
  const direction = value.direction === 'recognition' || value.direction === 'recall' ? value.direction : value.direction === null ? null : undefined;
  if (!questionType || direction === undefined || typeof value.ordinal !== 'number') return null;
  return {
    ordinal: value.ordinal,
    question_type: questionType,
    direction,
    selected_answer: textValue(value.selected_answer),
    correct_answer: textValue(value.correct_answer),
    is_correct: typeof value.is_correct === 'boolean' ? value.is_correct : null,
    answered_at: textValue(value.answered_at),
  };
}

function parseLesson(value: unknown): CompletedLesson | null {
  if (!isRecord(value)) return null;
  const completedAt = textValue(value.completed_at);
  const languageTag = textValue(value.learning_language_tag);
  if (!textValue(value.id) || !completedAt || !languageTag) return null;
  const rawQuestions = Array.isArray(value.questions) ? value.questions : [];
  return {
    id: value.id as string,
    learning_language_tag: languageTag,
    completed_at: completedAt,
    correct_count: Math.max(0, numberValue(value.correct_count, 0)),
    total_count: Math.max(0, numberValue(value.total_count, rawQuestions.length)),
    source: value.source === 'dynamic' ? 'dynamic' : value.source === 'vocabulary' ? 'vocabulary' : null,
    collection_id: textValue(value.collection_id),
    collection_name: textValue(value.collection_name),
    library_id: textValue(value.library_id),
    library_name: textValue(value.library_name),
    questions: rawQuestions.map(parseQuestion).filter((question): question is LessonQuestion => Boolean(question)).sort((first, second) => first.ordinal - second.ordinal),
  };
}

function parseStatistic(value: unknown): SenseStatistic | null {
  if (!isRecord(value) || !textValue(value.sense_id) || !textValue(value.expression)) return null;
  return {
    sense_id: value.sense_id as string,
    expression: value.expression as string,
    practice_count: Math.max(0, numberValue(value.practice_count, 0)),
    last_practiced_at: textValue(value.last_practiced_at),
  };
}

function parseHistory(value: unknown): LessonHistoryData {
  const parsed = parseJson(value);
  if (!isRecord(parsed)) return { lessons: [], senseStatistics: [] };
  const lessons = (Array.isArray(parsed.lessons) ? parsed.lessons : []).map(parseLesson).filter((lesson): lesson is CompletedLesson => Boolean(lesson));
  const senseStatistics = (Array.isArray(parsed.sense_statistics) ? parsed.sense_statistics : []).map(parseStatistic).filter((statistic): statistic is SenseStatistic => Boolean(statistic));
  return { lessons, senseStatistics };
}

function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Date unavailable' : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

function percentage(lesson: CompletedLesson): number {
  return lesson.total_count > 0 ? Math.round((lesson.correct_count / lesson.total_count) * 100) : 0;
}

function QuestionDetail({ question }: { question: LessonQuestion }) {
  const typeLabel = question.question_type === 'cloze' ? 'Cloze' : question.question_type === 'listening' ? 'Listening' : 'Translation';
  return <li className="lesson-history-question">
    <div className="lesson-history-question-heading"><strong>{typeLabel}</strong>{question.direction && <span>{question.direction === 'recognition' ? 'Recognition' : 'Recall'}</span>}</div>
    <dl className="lesson-history-question-details">
      <div><dt>Selected answer</dt><dd>{question.selected_answer ?? 'Not answered'}</dd></div>
      <div><dt>Correct answer</dt><dd>{question.correct_answer ?? 'Unavailable'}</dd></div>
      <div><dt>Answered</dt><dd>{question.answered_at ? <time dateTime={question.answered_at}>{formatDate(question.answered_at)}</time> : 'Not answered'}</dd></div>
      <div><dt>Result</dt><dd className={question.is_correct === true ? 'lesson-history-result correct' : question.is_correct === false ? 'lesson-history-result incorrect' : 'lesson-history-result'}>{question.is_correct === true ? 'Correct' : question.is_correct === false ? 'Incorrect' : 'Not scored'}</dd></div>
    </dl>
  </li>;
}

export function LessonHistory({ learningLanguageId, learningLanguageTag }: { learningLanguageId: string; learningLanguageTag: string }) {
  const [history, setHistory] = useState<LessonHistoryData>({ lessons: [], senseStatistics: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      setLoading(true);
      setError('');
    });
    void supabase.rpc('lesson_history', { p_learning_language_id: learningLanguageId }).then(({ data, error: rpcError }) => {
      if (cancelled) return;
      if (rpcError) {
        setError(`Lesson history could not be loaded: ${rpcError.message}`);
        setHistory({ lessons: [], senseStatistics: [] });
      } else {
        setHistory(parseHistory(data));
      }
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [learningLanguageId]);

  const lessons = useMemo(() => [...history.lessons].sort((first, second) => Date.parse(second.completed_at) - Date.parse(first.completed_at)), [history.lessons]);
  const selectedLanguageName = languageName(learningLanguageTag);

  return <div className="lesson-history" aria-busy={loading}>
    <section className="lesson-history-section" aria-labelledby="completed-lesson-sessions-heading">
      <div className="lesson-history-heading">
        <h2 id="completed-lesson-sessions-heading">Completed Lessons</h2>
        <p className="lesson-history-context">All completed Lessons across your Learning Languages.</p>
      </div>
      {loading && <><p className="visually-hidden" role="status">Loading Lesson history…</p>
      <div className="history-skeleton" aria-hidden="true">
        <div className="skeleton history-skeleton-session" />
        <div className="skeleton history-skeleton-session" />
        <div className="skeleton history-skeleton-session" />
      </div></>}
      {!loading && error && <p className="form-notice error" role="alert">{error}</p>}
      {!loading && !error && lessons.length === 0 && <div className="empty-state"><h3>No Lessons behind you yet.</h3><p>No completed Lessons yet. Start a Lesson from Home to build your history.</p></div>}
      {!loading && !error && lessons.length > 0 && <div className="lesson-history-list">{lessons.map((lesson) => <details className="lesson-history-session" key={lesson.id}>
        <summary><span className="lesson-history-session-language">{languageName(lesson.learning_language_tag)} <small>{lesson.learning_language_tag}</small>{lesson.source && <span className="lesson-history-session-source">{lesson.source === 'dynamic' ? 'From your Learning Materials' : lesson.collection_name ? `From the Collection “${lesson.collection_name}”` : lesson.library_name ? `From the Library “${lesson.library_name}”` : 'From your vocabulary'}</span>}</span><time dateTime={lesson.completed_at}>{formatDate(lesson.completed_at)}</time><span className="lesson-history-score">{lesson.correct_count}/{lesson.total_count} · {percentage(lesson)}%</span></summary>
        <ol className="lesson-history-questions">{lesson.questions.map((question) => <QuestionDetail key={`${lesson.id}-${question.ordinal}`} question={question} />)}</ol>
      </details>)}</div>}
    </section>
    <section className="lesson-history-section lesson-history-statistics" aria-label="Per-Sense practice statistics">
      <div className="lesson-history-heading">
        <h2>Per-Sense practice</h2>
        <p className="lesson-history-context">Selected Learning Language: <strong>{selectedLanguageName} · {learningLanguageTag}</strong></p>
      </div>
      {!loading && !error && history.senseStatistics.length === 0 && <div className="empty-state"><h3>Nothing to practise yet.</h3><p>No Senses are available in this Learning Language yet. Add vocabulary to begin practising.</p></div>}
      {loading && <div className="history-skeleton-senses" aria-hidden="true">
        <div className="skeleton history-skeleton-sense" />
        <div className="skeleton history-skeleton-sense" />
        <div className="skeleton history-skeleton-sense" />
      </div>}
      {!loading && !error && history.senseStatistics.length > 0 && <ul className="lesson-history-sense-list">{history.senseStatistics.map((statistic) => <li key={statistic.sense_id}>
        <strong>{statistic.expression}</strong>
        <span><span>Practice count</span> <b>{statistic.practice_count}</b></span>
        <span>{statistic.last_practiced_at ? <time dateTime={statistic.last_practiced_at}>{formatDate(statistic.last_practiced_at)}</time> : 'Not practised yet'}</span>
      </li>)}</ul>}
    </section>
  </div>;
}
