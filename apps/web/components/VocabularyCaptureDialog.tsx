'use client';

import { canonicalLanguageTag, languageName } from '@lexync/domain';
import type { FormEvent } from 'react';
import { useEffect, useRef, useState } from 'react';
import { useToast, type PendingToast } from '@lexync/design-system/toast';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { captureEntry } from '../lib/libraryChanges';
import { changeLibrary, librarySnapshot, refreshLibrary } from '../lib/libraryStore';
import { normalizeSearchText } from '../lib/searchText';
import { supabase } from '../lib/supabase';
import { VocabularyCaptureAudioRecorder, currentAudioClip, storeAudioClip, useAudioClipRecorder, type AudioClipRecording } from './VocabularyAudioClip';

export type Translation = { answer_language_tag: string; id: string; text: string };
type PendingSense = { id: string; translations: Translation[] };

export type VocabularyCaptureDraft = { answerLanguage: string; example: string; expression: string };

type RestoredCapture = { answerLanguage: string; example: string; exampleTranslation: string; expression: string; senses: PendingSense[]; translation: string };

function mayAskForSense(languageId: string, expression: string) {
  const snapshot = librarySnapshot(languageId);
  if (snapshot.loadedAt === null) return true;
  const key = normalizeSearchText(expression);
  return snapshot.entries.some((entry) => normalizeSearchText(entry.expression) === key && entry.senses.length > 1);
}

export function VocabularyCaptureDialog({ draft, language, onCaptureStarted, onCaptured, onClose, onReopen, open }: { draft?: VocabularyCaptureDraft; language: { id: string; languageTag: string }; onCaptureStarted?: () => void; onCaptured?: () => void | Promise<void>; onClose: () => void; onReopen: () => void; open: boolean }) {
  const online = useOnlineStatus();
  const toast = useToast();
  const recorder = useAudioClipRecorder({ continueHint: 'You can still save this word without a pronunciation.' });
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [expression, setExpression] = useState('');
  const [answerLanguage, setAnswerLanguage] = useState('');
  const [translation, setTranslation] = useState('');
  const [example, setExample] = useState('');
  const [exampleTranslation, setExampleTranslation] = useState('');
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const [pendingSenses, setPendingSenses] = useState<PendingSense[]>([]);
  const [wasOpen, setWasOpen] = useState(false);
  const [restored, setRestored] = useState<RestoredCapture | null>(null);

  if (open && !wasOpen) {
    setWasOpen(true);
    setExpression(restored?.expression ?? draft?.expression ?? '');
    setAnswerLanguage(restored?.answerLanguage ?? draft?.answerLanguage ?? '');
    setExample(restored?.example ?? draft?.example ?? '');
    setExampleTranslation(restored?.exampleTranslation ?? '');
    setTranslation(restored?.translation ?? '');
    setNotice('');
    setPendingSenses(restored?.senses ?? []);
    setRestored(null);
    recorder.discard();
  } else if (!open && wasOpen) {
    setWasOpen(false);
  }

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!open || !dialog) return;
    if (!dialog.open) dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, [open]);

  function resetCaptureDraft() {
    setExpression('');
    setAnswerLanguage('');
    setTranslation('');
    setExample('');
    setExampleTranslation('');
    setPendingSenses([]);
    recorder.discard();
  }

  async function keepCapturedClip(entryId: string, capturedExpression: string, preview: AudioClipRecording | null) {
    if (!preview) return '';
    if (!entryId) return 'That recording could not be attached to this word. Record it again from the Library.';
    const existing = await currentAudioClip(entryId);
    if ('failure' in existing) return existing.failure.notice;
    if (existing.path) return `“${capturedExpression}” already had a pronunciation, so this recording was not kept. Replace it from the Library.`;
    const failure = await storeAudioClip({ durationMs: preview.durationMs, entryId, file: preview.blob, previousPath: null });
    return failure ? failure.notice : '';
  }

  async function capture(senseId: string | null = null, createNewSense = false) {
    setNotice('');
    const answerTag = canonicalLanguageTag(answerLanguage);
    const missing = [!expression.trim() ? 'Expression is required.' : '', !answerTag ? 'Enter a valid BCP 47 Answer Language tag.' : '', !translation.trim() ? 'Translation is required.' : ''].filter(Boolean);
    if (missing.length) {
      setNotice(missing.join(' '));
      return;
    }
    setSaving(true);
    let pendingToast: PendingToast | null = null;
    try {
      const recording = await recorder.finish();
      const capturedExpression = expression;
      const captured = { answerLanguage, example, exampleTranslation, expression, translation };
      const optimistic = Boolean(senseId) || createNewSense || !mayAskForSense(language.id, expression);
      const pending = optimistic
        ? changeLibrary(language.id, captureEntry({ expression, translation, answerLanguageTag: answerTag ?? '', example, exampleTranslation, senseId, createNewSense }))
        : null;
      if (pending) {
        onCaptureStarted?.();
        resetCaptureDraft();
        onClose();
        pendingToast = toast.pending(`Saving “${capturedExpression}”…`, { immediate: true });
      }
      const { data, error } = await supabase.rpc('capture_learning_language_entry', {
        p_example: example,
        p_example_translation: exampleTranslation,
        p_expression: expression,
        p_translation: translation,
        p_answer_language_tag: answerTag,
        p_learning_language_id: language.id,
        p_sense_id: senseId,
        p_create_new_sense: createNewSense,
      });
      if (error) {
        if (!pending) {
          setNotice(error.message);
          return;
        }
        pending.rollback();
        setRestored({ ...captured, senses: [] });
        onReopen();
        pendingToast?.error(`“${capturedExpression}” could not be saved. ${error.message}`);
        return;
      }
      if (data?.kind === 'needs_sense') {
        if (!pending) {
          setPendingSenses(data.senses ?? []);
          return;
        }
        pending.rollback();
        setRestored({ ...captured, senses: data.senses ?? [] });
        onReopen();
        return;
      }
      if (!pending) {
        onCaptureStarted?.();
        resetCaptureDraft();
        onClose();
        pendingToast = toast.pending(`Saving “${capturedExpression}”…`, { immediate: true });
      }
      const clipNotice = await keepCapturedClip(typeof data?.vocabularyEntryId === 'string' ? data.vocabularyEntryId : '', capturedExpression, recording);
      pendingToast?.success(`Saved “${capturedExpression}” to your vocabulary.`);
      if (clipNotice) toast.error(clipNotice);
      await onCaptured?.();
      if (pending) pending.settle();
      else void refreshLibrary(language.id);
    } finally {
      pendingToast?.dismiss();
      setSaving(false);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await capture();
  }

  function cancel() {
    resetCaptureDraft();
    setNotice('');
    onClose();
  }

  if (!open) return null;

  const answerLanguageTag = canonicalLanguageTag(answerLanguage) ?? '';
  const answerLanguageName = answerLanguageTag && languageName(answerLanguageTag) !== answerLanguageTag ? languageName(answerLanguageTag) : '';

  return (
    <dialog className="pair-delete-dialog vocabulary-capture-dialog" data-ui="vocabulary-capture-dialog" ref={dialogRef} aria-labelledby="vocabulary-capture-heading" onCancel={(event) => { event.preventDefault(); cancel(); }} onClose={() => cancel()}>
      <h2 id="vocabulary-capture-heading">Add vocabulary</h2>
      <form className="web-auth-form vocabulary-form" onSubmit={save}>
        <div className="field">
          <label htmlFor="expression">Expression</label>
          <input id="expression" lang={language.languageTag} spellCheck={false} autoComplete="off" value={expression} disabled={!online || saving} onChange={(event) => setExpression(event.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="answer-language">Answer Language</label>
          <input id="answer-language" autoComplete="off" spellCheck={false} aria-describedby="answer-language-hint" value={answerLanguage} disabled={!online || saving} onChange={(event) => setAnswerLanguage(event.target.value)} placeholder="en or pt-BR" />
          <p className="field-hint" id="answer-language-hint">{answerLanguageName ? `Translations in ${answerLanguageName}.` : 'A language tag such as en, uk or pt-BR.'}</p>
        </div>
        <div className="field">
          <label htmlFor="translation">Translation</label>
          <input id="translation" lang={answerLanguageTag || undefined} autoComplete="off" value={translation} disabled={!online || saving} onChange={(event) => setTranslation(event.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="example">Example <span className="field-optional">(optional)</span></label>
          <textarea id="example" lang={language.languageTag} spellCheck={false} value={example} disabled={!online || saving} onChange={(event) => setExample(event.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="example-translation">Example translation <span className="field-optional">(optional)</span></label>
          <textarea id="example-translation" lang={answerLanguageTag || undefined} value={exampleTranslation} disabled={!online || saving || !example.trim()} onChange={(event) => setExampleTranslation(event.target.value)} />
        </div>
        <VocabularyCaptureAudioRecorder busy={saving} online={online} recorder={recorder} />
        {saving && <p className="form-notice vocabulary-capture-pending" role="status"><span className="vocabulary-capture-spinner" aria-hidden="true" />Saving “{expression}”{recorder.preview ? ' and its recording' : ''}…</p>}
        {notice && <p className="form-notice error" role="alert">{notice}</p>}
        <div className="vocabulary-editor-actions">
          <button className="primary-button" type="submit" disabled={saving || !online}>{saving ? 'Saving…' : 'Save Vocabulary Entry'}</button>
          <button className="secondary-button" type="button" disabled={saving} onClick={cancel}>Cancel</button>
        </div>
        {pendingSenses.length > 0 && <fieldset aria-labelledby="sense-choice-heading">
          <legend id="sense-choice-heading">Choose an existing Sense or create a new Sense</legend>
          {pendingSenses.map((sense, index) => <button className="secondary-button" key={sense.id} type="button" disabled={saving || !online} onClick={() => void capture(sense.id)}>
            Choose existing Sense {index + 1}: {sense.translations.map((item) => `${item.text} (${item.answer_language_tag})`).join(', ') || 'No translations'}
          </button>)}
          <button className="secondary-button" type="button" disabled={saving || !online} onClick={() => void capture(null, true)}>Create a new Sense</button>
        </fieldset>}
      </form>
    </dialog>
  );
}
