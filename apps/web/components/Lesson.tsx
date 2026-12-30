'use client';

import { languageName } from '@lexync/domain';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { supabase } from '../lib/supabase';
import { BrandMark } from './BrandArtwork';
import { newlyExtendedStreak, readDailyStreak, reportLearnerTimezone, type DailyStreak } from '../lib/dailyStreak';
import { DriftingGround } from './DriftingGround';
import { LessonCelebration, lessonCelebrationMs } from './LessonCelebration';
import { LessonStreakMoment, lessonStreakMomentMs } from './LessonStreakMoment';
import { LessonAccessoryReveal } from './AccessoryReveal';
import { readUnrevealedAccessories, type UnrevealedAccessory } from '../lib/companion';
import { AudioClipPlayer, ExampleAudioClipPlayer, ListeningClip } from './VocabularyAudioClip';
import { VocabularyCaptureDialog } from './VocabularyCaptureDialog';
import { reviewNoticeText, type ReviewNotice } from '../lib/themes/notice';
import { continueThemeLesson, type ThemeArtistProposal } from '../lib/themes/continue';
import { ThemeProposal } from './ThemeProposal';

type LessonQuestionType = 'translation' | 'cloze' | 'listening';
type LessonDirection = 'recognition' | 'recall';

type LessonQuestion = {
  id: string;
  ordinal: number;
  prompt: string;
  question_type: LessonQuestionType;
  direction: LessonDirection | null;
  answer_language_tag: string | null;
  choices: string[];
  selected_answer: string | null;
  correct_answer: string | null;
  is_correct: boolean | null;
  answered_at: string | null;
  continued_at: string | null;
  revealed_meaning: string | null;
  revealed_meaning_answer_language_tag: string | null;
  revealed_example: string | null;
  revealed_example_translation: string | null;
  revealed_example_translation_answer_language_tag: string | null;
  audio_clip_path: string | null;
  audio_clip_duration_ms: number | null;
  audio_clip_expression: string | null;
  revealed_example_audio_clip_path: string | null;
  revealed_example_audio_clip_duration_ms: number | null;
};

type LessonState = {
  id: string;
  learning_language_id: string;
  status: 'active' | 'completed';
  source: 'vocabulary' | 'dynamic';
  collection_id: string | null;
  collection_name: string | null;
  library_id: string | null;
  library_name: string | null;
  created_at: string;
  completed_at: string | null;
  correct_count: number | null;
  total_count: number | null;
  questions: LessonQuestion[];
};

function markAskedExpression(sentence: string, expression: string | null) {
  const asked = expression?.trim();
  const match = asked ? new RegExp(asked.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'iu').exec(sentence) : null;
  if (!match) return sentence;
  return <>{sentence.slice(0, match.index)}<mark className="marked lesson-correction-example-word">{match[0]}</mark>{sentence.slice(match.index + match[0].length)}</>;
}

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

function unwrapLesson(value: unknown): unknown {
  const parsed = parseJson(value);
  if (Array.isArray(parsed)) return parsed[0] ?? null;
  if (!isRecord(parsed)) return parsed;
  if ('session' in parsed) return unwrapLesson(parsed.session);
  if ('data' in parsed && !('id' in parsed)) return unwrapLesson(parsed.data);
  return parsed;
}

function parseQuestion(value: unknown): LessonQuestion | null {
  if (!isRecord(value)) return null;
  const choices = Array.isArray(value.choices) ? value.choices.filter((choice): choice is string => typeof choice === 'string') : [];
  const questionType = value.question_type === 'cloze' ? 'cloze' : value.question_type === 'translation' ? 'translation' : value.question_type === 'listening' ? 'listening' : null;
  const direction = value.direction === 'recall' ? 'recall' : value.direction === 'recognition' ? 'recognition' : null;
  if (typeof value.id !== 'string' || typeof value.ordinal !== 'number' || typeof value.prompt !== 'string' || !questionType || (questionType === 'translation' && !direction) || (questionType === 'listening' && direction !== 'recognition') || (questionType === 'cloze' && value.direction !== null) || choices.length < 2) return null;
  return {
    id: value.id,
    ordinal: value.ordinal,
    prompt: value.prompt,
    question_type: questionType,
    direction,
    answer_language_tag: typeof value.answer_language_tag === 'string' ? value.answer_language_tag : null,
    choices,
    selected_answer: typeof value.selected_answer === 'string' ? value.selected_answer : null,
    correct_answer: typeof value.correct_answer === 'string' ? value.correct_answer : null,
    is_correct: typeof value.is_correct === 'boolean' ? value.is_correct : null,
    answered_at: typeof value.answered_at === 'string' ? value.answered_at : null,
    continued_at: typeof value.continued_at === 'string' ? value.continued_at : null,
    revealed_meaning: typeof value.revealed_meaning === 'string' ? value.revealed_meaning : null,
    revealed_meaning_answer_language_tag: typeof value.revealed_meaning_answer_language_tag === 'string' ? value.revealed_meaning_answer_language_tag : null,
    revealed_example: typeof value.revealed_example === 'string' ? value.revealed_example : null,
    revealed_example_translation: typeof value.revealed_example_translation === 'string' ? value.revealed_example_translation : null,
    revealed_example_translation_answer_language_tag: typeof value.revealed_example_translation_answer_language_tag === 'string' ? value.revealed_example_translation_answer_language_tag : null,
    audio_clip_path: typeof value.audio_clip_path === 'string' ? value.audio_clip_path : null,
    audio_clip_duration_ms: typeof value.audio_clip_duration_ms === 'number' ? value.audio_clip_duration_ms : null,
    audio_clip_expression: typeof value.audio_clip_expression === 'string' ? value.audio_clip_expression : null,
    revealed_example_audio_clip_path: typeof value.revealed_example_audio_clip_path === 'string' ? value.revealed_example_audio_clip_path : null,
    revealed_example_audio_clip_duration_ms: typeof value.revealed_example_audio_clip_duration_ms === 'number' ? value.revealed_example_audio_clip_duration_ms : null,
  };
}

function parseLesson(value: unknown): LessonState | null {
  const candidate = unwrapLesson(value);
  if (!isRecord(candidate) || typeof candidate.id !== 'string' || typeof candidate.learning_language_id !== 'string' || (candidate.status !== 'active' && candidate.status !== 'completed')) return null;
  const rawQuestions = Array.isArray(candidate.questions)
    ? candidate.questions
    : Array.isArray(candidate.queue)
      ? candidate.queue
      : Array.isArray(candidate.items)
        ? candidate.items
        : [];
  const questions = rawQuestions.map(parseQuestion).filter((question): question is LessonQuestion => Boolean(question)).sort((first, second) => first.ordinal - second.ordinal);
  return {
    id: candidate.id,
    learning_language_id: candidate.learning_language_id,
    status: candidate.status,
    source: candidate.source === 'dynamic' ? 'dynamic' : 'vocabulary',
    collection_id: typeof candidate.collection_id === 'string' ? candidate.collection_id : null,
    collection_name: typeof candidate.collection_name === 'string' ? candidate.collection_name : null,
    library_id: typeof candidate.library_id === 'string' ? candidate.library_id : null,
    library_name: typeof candidate.library_name === 'string' ? candidate.library_name : null,
    created_at: typeof candidate.created_at === 'string' ? candidate.created_at : '',
    completed_at: typeof candidate.completed_at === 'string' ? candidate.completed_at : null,
    correct_count: typeof candidate.correct_count === 'number' ? candidate.correct_count : null,
    total_count: typeof candidate.total_count === 'number' ? candidate.total_count : questions.length,
    questions,
  };
}

function questionAnswered(question: LessonQuestion) {
  return Boolean(question.answered_at || question.selected_answer);
}

function firstPending(lesson: LessonState) {
  return lesson.questions.find((question) => !question.continued_at) ?? null;
}

function answeredCount(lesson: LessonState) {
  return lesson.questions.filter(questionAnswered).length;
}

function percentage(lesson: LessonState) {
  const total = lesson.total_count ?? lesson.questions.length;
  if (!total) return 0;
  return Math.round(((lesson.correct_count ?? 0) / total) * 100);
}

function normalizeCapturedText(value: string) {
  return value.trim().replace(/\s+/g, ' ');
}

function captureBlockFor(node: Node) {
  const element = node.nodeType === Node.ELEMENT_NODE ? node as Element : node.parentElement;
  return element ? element.closest('#lesson-question-heading, .lesson-choice, .lesson-correction-answer') : null;
}

function captureBlockText(block: Element) {
  const clone = block.cloneNode(true) as Element;
  clone.querySelectorAll('[aria-hidden="true"]').forEach((decorative) => decorative.remove());
  clone.querySelectorAll('*').forEach((element) => { element.insertAdjacentText('beforebegin', ' '); element.insertAdjacentText('afterend', ' '); });
  return (clone.textContent ?? '').replace(/\s+/g, ' ').trim();
}

export function Lesson({ lessonId, languages, reviewNotice = null, onExit, onPractiseSomethingElse, onLessonStarted }: { lessonId: string; languages: { id: string; language_tag: string }[]; reviewNotice?: ReviewNotice | null; onExit: () => void; onPractiseSomethingElse: () => void; onLessonStarted: (startedLessonId: string) => void }) {
  const [lesson, setLesson] = useState<LessonState | null>(null);
  const [themePosition, setThemePosition] = useState('');
  const [lessonTheme, setLessonTheme] = useState<{ id: string; name: string; libraryId: string } | null>(null);
  const [continuingTheme, setContinuingTheme] = useState(false);
  const [themeProposal, setThemeProposal] = useState<ThemeArtistProposal | null>(null);
  const [themeError, setThemeError] = useState('');
  const router = useRouter();
  const [questionId, setQuestionId] = useState<string | null>(null);
  const [selectedChoice, setSelectedChoice] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [advancing, setAdvancing] = useState(false);
  const [startingAnother, setStartingAnother] = useState(false);
  const [error, setError] = useState('');
  const [capturedSelection, setCapturedSelection] = useState<{ expression: string; example: string } | null>(null);
  const [captureDialogOpen, setCaptureDialogOpen] = useState(false);
  const [extendedStreak, setExtendedStreak] = useState<number | null>(null);
  const [unheardQuestionIds, setUnheardQuestionIds] = useState<string[]>([]);
  const [streakMomentShown, setStreakMomentShown] = useState(false);
  const [earnedAccessories, setEarnedAccessories] = useState<UnrevealedAccessory[] | null>(null);
  const [accessoryRevealShown, setAccessoryRevealShown] = useState(false);
  const streakBeforeRef = useRef<Promise<DailyStreak | null> | null>(null);
  const lessonRequestId = useRef(0);
  const captureContainerRef = useRef<HTMLElement | null>(null);
  const captureSaveButtonRef = useRef<HTMLButtonElement | null>(null);
  const captureRegionRef = useRef<HTMLElement | null>(null);
  const feedbackCardRef = useRef<HTMLDivElement | null>(null);
  const justCapturedRef = useRef(false);
  const pendingCaptureFocusRef = useRef<'save' | 'region' | null>(null);
  const online = useOnlineStatus();
  const lessonLibraryId = lesson?.library_id ?? null;

  useEffect(() => {
    if (!lessonLibraryId) return;
    let active = true;
    void supabase.from('themes').select('id,name,source_kind,source_position').eq('library_id', lessonLibraryId).maybeSingle().then(({ data }) => {
      const position = data?.source_position as { subtopic?: unknown; track?: unknown; line?: unknown } | null | undefined;
      const label = data?.source_kind === 'music_artist'
        ? (typeof position?.track === 'string' && position.track && typeof position.line === 'number' ? `Song · ${position.track} · line ${position.line}` : '')
        : (typeof position?.subtopic === 'string' && position.subtopic ? `Subtopic · ${position.subtopic}` : '');
      if (!active) return;
      setThemePosition(label);
      setLessonTheme(typeof data?.id === 'string' && typeof data.name === 'string' ? { id: data.id, name: data.name, libraryId: lessonLibraryId } : null);
    });
    return () => { active = false; };
  }, [lessonLibraryId]);

  useEffect(() => {
    if (captureDialogOpen) return;
    const target = pendingCaptureFocusRef.current;
    if (!target) return;
    pendingCaptureFocusRef.current = null;
    if (target === 'save') captureSaveButtonRef.current?.focus();
    else captureRegionRef.current?.focus();
  }, [captureDialogOpen]);

  useEffect(() => {
    if (lesson?.source !== 'dynamic') return;
    function handleSelectionChange() {
      const container = captureContainerRef.current;
      const activeSelection = document.getSelection();
      if (!container || !activeSelection || activeSelection.isCollapsed) return;
      const anchorNode = activeSelection.anchorNode;
      const focusNode = activeSelection.focusNode;
      if (!anchorNode || !focusNode || !container.contains(anchorNode) || !container.contains(focusNode)) return;
      const expression = normalizeCapturedText(activeSelection.toString());
      if (!expression) return;
      const block = captureBlockFor(anchorNode);
      if (!block) return;
      const example = normalizeCapturedText(captureBlockText(block));
      setCapturedSelection({ expression, example });
    }
    document.addEventListener('selectionchange', handleSelectionChange);
    return () => document.removeEventListener('selectionchange', handleSelectionChange);
  }, [lesson?.source]);

  function openCaptureDialog() {
    setCaptureDialogOpen(true);
  }

  function handleCaptureStarted() {
    justCapturedRef.current = true;
    setCapturedSelection(null);
  }

  function closeCaptureDialog() {
    pendingCaptureFocusRef.current = justCapturedRef.current ? 'region' : 'save';
    justCapturedRef.current = false;
    setCaptureDialogOpen(false);
  }

  function observeCompletion(previous: LessonState | null, next: LessonState) {
    if (previous?.status !== 'active' || next.status !== 'completed') return;
    const before = streakBeforeRef.current;
    streakBeforeRef.current = null;
    void (async () => {
      const [extended, unrevealed] = await Promise.all([
        before ? Promise.all([before, readDailyStreak()]).then(([prior, after]) => newlyExtendedStreak(prior, after)) : Promise.resolve(null),
        readUnrevealedAccessories().catch(() => []),
      ]);
      setExtendedStreak(extended);
      setEarnedAccessories(unrevealed.filter((accessory) => !accessory.retroactive));
    })();
  }

  function applyLesson(nextLesson: LessonState, preferredQuestionId?: string | null) {
    const nextQuestion = preferredQuestionId
      ? nextLesson.questions.find((question) => question.id === preferredQuestionId && !question.continued_at) ?? firstPending(nextLesson)
      : firstPending(nextLesson);
    setLesson(nextLesson);
    setQuestionId(nextQuestion?.id ?? null);
    setSelectedChoice(nextQuestion?.selected_answer ?? '');
  }

  useEffect(() => {
    const currentRequestId = ++lessonRequestId.current;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled || currentRequestId !== lessonRequestId.current) return;
      setLoading(true);
      setError('');
      setLesson(null);
      setQuestionId(null);
      setSelectedChoice('');
      setExtendedStreak(null);
      setStreakMomentShown(false);
      setEarnedAccessories(null);
      setAccessoryRevealShown(false);
      setContinuingTheme(false);
      setThemeProposal(null);
      setThemeError('');
    });
    if (!lessonId) {
      queueMicrotask(() => {
        if (cancelled || currentRequestId !== lessonRequestId.current) return;
        setError('A Lesson is required to open this page.');
        setLoading(false);
      });
      return () => {
        cancelled = true;
      };
    }

    streakBeforeRef.current = null;
    void (async () => {
      const opened = await supabase.rpc('lesson_by_id', { p_lesson_id: lessonId });
      if (cancelled || currentRequestId !== lessonRequestId.current) return;
      if (opened.error) {
        setError(opened.error.message);
        setLoading(false);
        return;
      }
      const existing = parseLesson(opened.data);
      if (existing?.status === 'active') streakBeforeRef.current = reportLearnerTimezone().then(readDailyStreak);
      if (existing) applyLesson(existing);
      else setError('This Lesson is no longer available.');
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [lessonId]);

  async function refreshOverview() {
    const { data, error: openError } = await supabase.rpc('lesson_by_id', { p_lesson_id: lessonId });
    const refreshed = parseLesson(data);
    if (!openError && refreshed) return refreshed;
    return null;
  }

  async function submitAnswer(choice: string) {
    if (!lesson || !questionId || selectedChoice || submitting || advancing) return;
    const question = lesson.questions.find((candidate) => candidate.id === questionId);
    if (!question) return;
    setSelectedChoice(choice);
    setSubmitting(true);
    setError('');
    await reportLearnerTimezone();
    if (lesson.questions.every((candidate) => candidate.id === question.id || candidate.continued_at)) {
      const before = readDailyStreak();
      streakBeforeRef.current = before;
      await before;
    }
    const { data, error: submitError } = await supabase.rpc('submit_lesson_answer', {
      p_question_id: question.id,
      p_selected_choice: choice,
      p_lesson_id: lesson.id,
    });
    const submitted = parseLesson(data);
    if (submitted) {
      observeCompletion(lesson, submitted);
      applyLesson(submitted, question.id);
    } else if (submitError) {
      const refreshed = await refreshOverview();
      if (refreshed) {
        observeCompletion(lesson, refreshed);
        applyLesson(refreshed, question.id);
      }
      else setError(submitError.message);
    } else {
      onExit();
    }
    setSubmitting(false);
  }

  async function continueLesson() {
    if (!lesson || !questionId || advancing || submitting) return;
    setAdvancing(true);
    setError('');
    await reportLearnerTimezone();
    const { data, error: continueError } = await supabase.rpc('continue_lesson_question', {
      p_question_id: questionId,
      p_lesson_id: lesson.id,
    });
    if (continueError) {
      setError(continueError.message);
      setAdvancing(false);
      return;
    }
    const continued = parseLesson(data);
    if (!continued) {
      onExit();
      setAdvancing(false);
      return;
    }
    const nextQuestion = firstPending(continued);
    observeCompletion(lesson, continued);
    setLesson(continued);
    setCapturedSelection(null);
    if (nextQuestion) {
      setQuestionId(nextQuestion.id);
      setSelectedChoice(nextQuestion.selected_answer ?? '');
    } else {
      setQuestionId(null);
      setSelectedChoice('');
    }
    setAdvancing(false);
  }

  async function startAnotherLesson() {
    if (!lesson) return;
    setStartingAnother(true);
    setError('');
    const { data, error: startError } = await supabase.rpc('start_or_resume_vocabulary_lesson', { p_learning_language_id: lesson.learning_language_id });
    if (startError) {
      router.push('/lessons/vocabulary');
      return;
    }
    const nextLesson = parseLesson(data);
    if (nextLesson) onLessonStarted(nextLesson.id);
    else setError('The Lesson response was invalid.');
    setStartingAnother(false);
  }

  async function continueTheme() {
    if (!continuableTheme || continuingTheme) return;
    setContinuingTheme(true);
    setThemeError('');
    const result = await continueThemeLesson({ id: continuableTheme.id });
    if ('path' in result) {
      router.push(result.path);
      return;
    }
    setContinuingTheme(false);
    if ('proposal' in result) setThemeProposal(result.proposal);
    else setThemeError(`“${continuableTheme.name}” could not be continued. ${result.error}`);
  }

  const continuableTheme = lessonTheme && lessonTheme.libraryId === lessonLibraryId ? lessonTheme : null;
  const lessonLanguageTag = lesson ? languages.find((language) => language.id === lesson.learning_language_id)?.language_tag ?? '' : '';
  const question = lesson && questionId ? lesson.questions.find((candidate) => candidate.id === questionId) ?? null : null;
  const pendingQuestion = lesson ? firstPending(lesson) : null;
  const isComplete = Boolean(lesson && !question && lesson.questions.length > 0 && !pendingQuestion);
  const total = lesson?.total_count ?? lesson?.questions.length ?? 0;
  const questionPosition = lesson && question ? lesson.questions.findIndex((candidate) => candidate.id === question.id) + 1 : 0;
  const progress = lesson ? Math.min(total, question ? questionPosition : answeredCount(lesson)) : 0;
  useEffect(() => {
    if (!isComplete || extendedStreak === null) return;
    const timer = window.setTimeout(() => setStreakMomentShown(true), window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : lessonCelebrationMs);
    return () => window.clearTimeout(timer);
  }, [extendedStreak, isComplete]);
  useEffect(() => {
    if (!isComplete || !earnedAccessories?.length) return;
    const delay = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : lessonCelebrationMs + (extendedStreak === null ? 0 : lessonStreakMomentMs);
    const timer = window.setTimeout(() => setAccessoryRevealShown(true), delay);
    return () => window.clearTimeout(timer);
  }, [earnedAccessories, extendedStreak, isComplete]);

  const presentedAsListening = Boolean(question && question.question_type === 'listening' && question.audio_clip_path && !unheardQuestionIds.includes(question.id));
  const listening = Boolean(question && presentedAsListening && !questionAnswered(question) && !selectedChoice);
  const showAsRecognition = useCallback((unheardQuestionId: string) => setUnheardQuestionIds((current) => current.includes(unheardQuestionId) ? current : [...current, unheardQuestionId]), []);

  const feedback = question?.is_correct === true ? 'correct' : question?.is_correct === false ? 'incorrect' : '';
  useEffect(() => {
    if (feedback) feedbackCardRef.current?.scrollIntoView({ block: 'nearest' });
  }, [feedback, question?.id]);

  return <main className="lesson-shell" aria-label="Lesson">
    <header className="lesson-header">
      <button className="lesson-exit" type="button" onClick={onExit}>Exit</button>
      <BrandMark alt="Lexync" className="lesson-mark" size={44} />
      <p className="lesson-language-name">{lessonLanguageTag ? languageName(lessonLanguageTag) : ''}</p>
    </header>
    <div className="lesson-main">
      {loading && <><p className="visually-hidden" role="status" aria-live="polite">Opening Lesson…</p>
      <div className="lesson-loading" aria-hidden="true">
        <div className="skeleton lesson-loading-direction" />
        <div className="skeleton lesson-loading-prompt" />
        <div className="lesson-loading-choices">
          <div className="skeleton lesson-loading-choice" />
          <div className="skeleton lesson-loading-choice" />
          <div className="skeleton lesson-loading-choice" />
          <div className="skeleton lesson-loading-choice" />
        </div>
      </div></>}
      {!loading && error && <div className="lesson-state lesson-error" role="alert"><p>Lesson is unavailable right now.</p><p>{error}</p><button className="secondary-button" type="button" onClick={onExit}>Back to Lessons</button></div>}
      {!loading && !error && lesson && !isComplete && question && <>
        <div className="lesson-progress-block">
          {lesson.collection_name && <p className="lesson-scope">Collection · {lesson.collection_name}</p>}
          {lesson.library_name && <p className="lesson-scope">Library · {lesson.library_name}</p>}
          {lesson.library_id && themePosition && <p className="lesson-scope" data-ui="lesson-source-position">{themePosition}</p>}
          {reviewNotice && lesson.library_id && <p className="form-notice lesson-review-only" role="status" data-ui="lesson-review-only">{reviewNoticeText(reviewNotice)}</p>}
          <div className="lesson-progress-row">
            <span>Lesson question {questionPosition} of {total}</span>
            <progress aria-label="Lesson progress" max={total} value={progress} />
          </div>
        </div>
        <section className="lesson-question" role="region" aria-label="Lesson question" ref={lesson.source === 'dynamic' ? captureContainerRef : undefined}>
          <p className="lesson-direction">{question.question_type === 'cloze' ? 'Cloze' : presentedAsListening ? 'Listening' : question.direction === 'recall' ? 'Recall' : 'Recognition'}{question.question_type !== 'cloze' && question.answer_language_tag ? ` · ${question.answer_language_tag}` : ''}</p>
          {listening && question.audio_clip_path ? <div className="lesson-listening">
            <h1 className="visually-hidden" id="lesson-question-heading">Listen to the Expression</h1>
            <ListeningClip dataUi="lesson-listening-clip" durationMs={question.audio_clip_duration_ms} key={question.id} onUnavailable={() => showAsRecognition(question.id)} path={question.audio_clip_path} />
          </div> : <h1 id="lesson-question-heading">{question.prompt}</h1>}
          <fieldset className="lesson-choices">
            <legend>{question.question_type === 'cloze' ? 'Choose the missing expression.' : presentedAsListening ? 'Choose the meaning of what you hear.' : question.direction === 'recall' ? 'Choose the matching Learning Language expression.' : 'Choose the best answer.'}</legend>
            {question.choices.map((choice) => {
              const isSelected = selectedChoice === choice || question.selected_answer === choice;
              const isCorrect = question.correct_answer === choice;
              const choiceState = question.is_correct === false && isCorrect ? 'correct' : question.is_correct === false && isSelected ? 'incorrect' : question.is_correct === true && isSelected ? 'correct' : '';
              return <label className={`lesson-choice${isSelected ? ' selected' : ''}${choiceState ? ` ${choiceState}` : ''}`} key={choice}>
                <input checked={isSelected} disabled={Boolean(question.selected_answer || selectedChoice || submitting)} name={`lesson-answer-${question.id}`} onChange={() => void submitAnswer(choice)} type="radio" value={choice} />
                <span>{choice}</span>
                {choiceState && <span className="lesson-choice-icon" aria-hidden="true">{choiceState === 'correct' ? '✓' : '×'}</span>}
              </label>;
            })}
          </fieldset>
          <div className={`lesson-feedback${feedback ? ` ${feedback}` : ''}`} aria-live="polite" role="status">
            {feedback && <div className="lesson-feedback-card" data-ui="lesson-feedback-card" ref={feedbackCardRef}>
              <p className="lesson-feedback-heading"><span className="lesson-feedback-icon" aria-hidden="true"><svg viewBox="0 0 16 16" focusable="false"><path d={feedback === 'correct' ? 'm3 8 3 3 7-7' : 'm4 4 8 8m0-8-8 8'} fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" /></svg></span>{feedback === 'correct' ? 'Correct' : 'Not quite'}</p>
              {feedback === 'incorrect' && question.correct_answer && <p className="lesson-feedback-row"><span className="lesson-correction-label">Correct answer</span><strong className="lesson-correction-answer">{question.correct_answer}</strong></p>}
              {question.revealed_meaning && <p className="lesson-feedback-row"><span className="lesson-correction-label">Meaning</span><span className="lesson-correction-meaning" lang={question.revealed_meaning_answer_language_tag ?? undefined}>{question.revealed_meaning}</span></p>}
              {question.question_type === 'cloze' ? question.revealed_example_translation && <p className="lesson-correction-example"><span className="lesson-correction-example-translation" lang={question.revealed_example_translation_answer_language_tag ?? undefined}>{question.revealed_example_translation}</span></p> : question.revealed_example && <p className="lesson-correction-example"><span className="lesson-correction-label">Example</span><span className="lesson-correction-example-sentence" lang={lessonLanguageTag || undefined}>{markAskedExpression(question.revealed_example, question.direction === 'recall' ? question.correct_answer : question.prompt)}</span>{question.revealed_example_translation && <span className="lesson-correction-example-translation" lang={question.revealed_example_translation_answer_language_tag ?? undefined}>{question.revealed_example_translation}</span>}</p>}
            </div>}
          </div>
          {question.audio_clip_path && question.audio_clip_expression && <div className="lesson-correction-audio"><span className="lesson-correction-label">Pronunciation</span><AudioClipPlayer dataUi="lesson-audio-clip" durationMs={question.audio_clip_duration_ms} expression={question.audio_clip_expression} path={question.audio_clip_path} /></div>}
          {question.revealed_example && question.revealed_example_audio_clip_path && <div className="lesson-correction-example-audio"><span className="lesson-correction-label">Example</span><ExampleAudioClipPlayer example={{ audioClipDurationMs: question.revealed_example_audio_clip_duration_ms, audioClipPath: question.revealed_example_audio_clip_path, text: question.revealed_example }} /></div>}
        </section>
        {lesson.source === 'dynamic' && <section className="lesson-capture" role="region" aria-label="Save to vocabulary" data-ui="lesson-capture" tabIndex={-1} ref={captureRegionRef}>
          {capturedSelection ? <>
            <p className="lesson-capture-expression" id="lesson-capture-expression">{capturedSelection.expression}</p>
            <button className="secondary-button lesson-capture-save" type="button" aria-describedby="lesson-capture-expression" disabled={!online} onClick={openCaptureDialog} ref={captureSaveButtonRef}>Save to vocabulary</button>
          </> : <p className="lesson-capture-hint">Select a word or phrase to save it to your vocabulary.</p>}
        </section>}
        {lesson.source === 'dynamic' && <VocabularyCaptureDialog draft={capturedSelection ? { expression: capturedSelection.expression, example: capturedSelection.example, answerLanguage: question.answer_language_tag ?? '' } : undefined} language={{ id: lesson.learning_language_id, languageTag: lessonLanguageTag }} onCaptureStarted={handleCaptureStarted} onClose={closeCaptureDialog} onReopen={openCaptureDialog} open={captureDialogOpen} />}
        <div className="lesson-footer"><button className="primary-button lesson-continue" type="button" disabled={!question.selected_answer && !selectedChoice || submitting || advancing} onClick={() => void continueLesson()}>{advancing ? 'Loading…' : 'Continue'}</button></div>
      </>}
      {!loading && !error && lesson && !isComplete && !question && <div className="lesson-state" role="status"><p>This Lesson has no available questions.</p><button className="secondary-button" type="button" onClick={onExit}>Back to Lessons</button></div>}
      {!loading && !error && lesson && isComplete && <section className="lesson-complete" aria-labelledby="lesson-complete-heading">
        <DriftingGround />
        <LessonCelebration />
        <h1 id="lesson-complete-heading">Lesson complete</h1>
        <p className="lesson-score">{lesson.correct_count ?? 0}/{total} · {percentage(lesson)}%</p>
        <div aria-atomic="true" className="lesson-streak-region" role="status">
          {streakMomentShown && extendedStreak !== null && <LessonStreakMoment days={extendedStreak} />}
        </div>
        <div aria-live="polite" className="accessory-reveal-region">
          {accessoryRevealShown && earnedAccessories && earnedAccessories.length > 0 && <LessonAccessoryReveal accessories={earnedAccessories} />}
        </div>
        {lesson.questions.some((lessonQuestion) => lessonQuestion.is_correct === false) && <section className="lesson-missed" aria-label="Missed answers">
          <h2>Missed answers</h2>
          {lesson.questions.filter((lessonQuestion) => lessonQuestion.is_correct === false).map((lessonQuestion) => <div className="lesson-missed-item" key={lessonQuestion.id}>
            <p>{lessonQuestion.prompt}</p>
            <p><span>Selected</span><strong>{lessonQuestion.selected_answer}</strong></p>
            <p><span>Correct</span><strong>{lessonQuestion.correct_answer}</strong></p>
          </div>)}
        </section>}
        {themeProposal && lesson.source !== 'dynamic' ? <ThemeProposal proposal={themeProposal} onProposal={setThemeProposal} /> : <div className="lesson-complete-actions">{lesson.source === 'dynamic' ? <button className="primary-button" type="button" onClick={onPractiseSomethingElse}>Practise something else</button> : continuableTheme ? <><button className="primary-button" type="button" disabled={!online || continuingTheme} onClick={() => void continueTheme()}>{continuingTheme ? 'Opening Lesson…' : `Continue ${continuableTheme.name}`}</button><button className="secondary-button" type="button" onClick={onExit}>Back to Lessons</button></> : <><button className="primary-button" type="button" disabled={startingAnother} onClick={() => void startAnotherLesson()}>{startingAnother ? 'Starting…' : 'Start another lesson'}</button><button className="secondary-button" type="button" onClick={onExit}>Back to Lessons</button></>}</div>}
        {themeError && <p className="form-notice error" role="alert">{themeError}</p>}
      </section>}
    </div>
  </main>;
}
