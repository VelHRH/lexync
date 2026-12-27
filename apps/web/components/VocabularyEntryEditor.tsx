'use client';

import type { Dispatch, FormEvent, SetStateAction } from 'react';
import type { LibraryChange, LibraryChangeHandle, LibraryEntry } from '../lib/libraryStore';
import { optimisticId } from '../lib/libraryChanges';
import { Select } from '@lexync/design-system/select';
import { ExampleAudioClipRecorder, VocabularyAudioClipRecorder, useExampleRecordingAllowance } from './VocabularyAudioClip';
import { exampleRecordingAllowanceText } from '../lib/audioClip';

type DraftItem = { id: string | null; key: string; text: string };
type DraftExampleTranslation = { id: string | null; key: string; text: string; answerLanguageTag: string | null };
type DraftExample = DraftItem & { translations: DraftExampleTranslation[] };
export type DraftSense = { id: string | null; key: string; translations: DraftItem[]; examples: DraftExample[] };
export type EntryDraft = { id: string; expression: string; senses: DraftSense[] };

function draftKey() {
  return crypto.randomUUID();
}

export function toDraft(entry: LibraryEntry): EntryDraft {
  return {
    id: entry.id,
    expression: entry.expression,
    senses: entry.senses.map((sense) => ({
      id: sense.id,
      key: sense.id,
      translations: sense.translations.map((translation) => ({ ...translation, key: translation.id })),
      examples: sense.examples.map((example) => ({ ...example, key: example.id, translations: example.translations.map((translation) => ({ ...translation, key: translation.id, answerLanguageTag: translation.answer_language_tag })) })),
    })),
  };
}

export function draftEntry(entry: LibraryEntry, draft: EntryDraft): LibraryEntry {
  const translations = new Map(entry.senses.flatMap((sense) => sense.translations).map((item) => [item.id, item]));
  const examples = new Map(entry.senses.flatMap((sense) => sense.examples).map((item) => [item.id, item]));
  return {
    ...entry,
    expression: draft.expression.trim(),
    senses: draft.senses.map((sense) => {
      const answerLanguageTag = sense.translations.map((item) => item.id && translations.get(item.id)?.answer_language_tag).find(Boolean) ?? entry.senses[0]?.translations[0]?.answer_language_tag ?? '';
      return {
        id: sense.id ?? optimisticId(),
        translations: sense.translations.map((item) => ({ id: item.id ?? optimisticId(), text: item.text.trim(), answer_language_tag: (item.id && translations.get(item.id)?.answer_language_tag) || answerLanguageTag })),
        examples: sense.examples.map((example) => {
          const original = example.id ? examples.get(example.id) : undefined;
          const keepsClip = original !== undefined && original.text === example.text;
          return {
            id: example.id ?? optimisticId(),
            text: example.text.trim(),
            translations: example.translations.filter((item) => item.text.trim()).map((item) => ({ id: item.id ?? optimisticId(), text: item.text.trim(), answer_language_tag: item.answerLanguageTag ?? answerLanguageTag })),
            audioClipPath: keepsClip ? original.audioClipPath : null,
            audioClipDurationMs: keepsClip ? original.audioClipDurationMs : null,
          };
        }),
      };
    }),
  };
}

export function VocabularyEntryEditor({ entry, entries, learningLanguageTag, draft, setDraft, notice, online, offlineReason, onSubmit, onCancel, onClipChange }: {
  entry: LibraryEntry;
  learningLanguageTag: string;
  entries: LibraryEntry[];
  draft: EntryDraft;
  setDraft: Dispatch<SetStateAction<EntryDraft | null>>;
  notice: string;
  online: boolean;
  offlineReason: string | undefined;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onCancel: () => void;
  onClipChange: (change: LibraryChange) => LibraryChangeHandle;
}) {
  const draftExamples = draft.senses.flatMap((sense) => sense.examples);
  const savedExamples = new Map(entry.senses.flatMap((sense) => sense.examples).map((item) => [item.id, item]));
  const exampleRecordings = useExampleRecordingAllowance();
  const allowanceText = savedExamples.size > 0 && exampleRecordings.allowance ? exampleRecordingAllowanceText(exampleRecordings.allowance) : '';

  function otherExpressionsSharing(exampleId: string | null) {
    if (!exampleId) return [];
    return entries
      .filter((other) => other !== entry && other.senses.some((sense) => sense.examples.some((example) => example.id === exampleId)))
      .map((other) => other.expression)
      .sort((a, b) => a.localeCompare(b));
  }

  function updateSense(index: number, update: (sense: DraftSense) => DraftSense) {
    setDraft((current) => current && ({ ...current, senses: current.senses.map((sense, senseIndex) => senseIndex === index ? update(sense) : sense) }));
  }

  function updateTranslationText(senseIndex: number, key: string, text: string) {
    updateSense(senseIndex, (sense) => ({ ...sense, translations: sense.translations.map((item) => item.key === key ? { ...item, text } : item) }));
  }

  function addTranslation(senseIndex: number) {
    updateSense(senseIndex, (sense) => ({ ...sense, translations: [...sense.translations, { id: null, key: draftKey(), text: '' }] }));
  }

  function removeTranslation(senseIndex: number, key: string) {
    updateSense(senseIndex, (sense) => ({ ...sense, translations: sense.translations.filter((item) => item.key !== key) }));
  }

  function updateExampleText(senseIndex: number, key: string, text: string) {
    updateSense(senseIndex, (sense) => ({ ...sense, examples: sense.examples.map((item) => item.key === key ? { ...item, text } : item) }));
  }

  function updateExampleTranslationText(senseIndex: number, key: string, text: string) {
    updateSense(senseIndex, (sense) => ({
      ...sense,
      examples: sense.examples.map((item) => item.key !== key ? item : {
        ...item,
        translations: item.translations.length
          ? item.translations.map((translation, index) => index === 0 ? { ...translation, text } : translation)
          : [{ id: null, key: draftKey(), text, answerLanguageTag: null }],
      }),
    }));
  }

  function addExample(senseIndex: number) {
    updateSense(senseIndex, (sense) => ({ ...sense, examples: [...sense.examples, { id: null, key: draftKey(), text: '', translations: [] }] }));
  }

  function removeExample(senseIndex: number, key: string) {
    updateSense(senseIndex, (sense) => ({ ...sense, examples: sense.examples.filter((item) => item.key !== key) }));
  }

  function moveExample(exampleKey: string, senseKey: string) {
    setDraft((current) => {
      if (!current) return current;
      const moved = current.senses.flatMap((sense) => sense.examples).find((item) => item.key === exampleKey);
      if (!moved) return current;
      return {
        ...current,
        senses: current.senses.map((sense) => ({
          ...sense,
          examples: sense.key === senseKey
            ? [...sense.examples.filter((item) => item.key !== exampleKey), moved]
            : sense.examples.filter((item) => item.key !== exampleKey),
        })),
      };
    });
  }

  return (
    <form className="vocabulary-editor" onSubmit={onSubmit}>
      <div className="field vocabulary-editor-expression">
        <label htmlFor={`edit-expression-${entry.id}`}>Expression</label>
        <input id={`edit-expression-${entry.id}`} lang={learningLanguageTag} spellCheck={false} autoComplete="off" value={draft.expression} disabled={!online} onChange={(event) => setDraft({ ...draft, expression: event.target.value })} />
      </div>
      {draft.senses.map((sense, senseIndex) => <section className="vocabulary-sense-editor" key={sense.key} role="group" aria-labelledby={`sense-heading-${sense.key}`}>
        <div className="vocabulary-editor-head">
          <h4 className="vocabulary-sense-heading" id={`sense-heading-${sense.key}`}>Sense {senseIndex + 1}</h4>
          <button className="inline-button danger" type="button" disabled={!online} aria-describedby={offlineReason} aria-label={`Remove Sense ${senseIndex + 1}`} onClick={() => setDraft({ ...draft, senses: draft.senses.filter((item) => item.key !== sense.key) })}>Remove</button>
        </div>
        {sense.translations.map((item, translationIndex) => <div className="vocabulary-editor-row" key={item.key}>
          <div className="field">
            <label htmlFor={`translation-${item.key}`}>Sense {senseIndex + 1} translation {translationIndex + 1}</label>
            <input id={`translation-${item.key}`} autoComplete="off" value={item.text} disabled={!online} onChange={(event) => updateTranslationText(senseIndex, item.key, event.target.value)} />
          </div>
          <button className="icon-button" type="button" disabled={!online} aria-describedby={offlineReason} aria-label={`Remove translation ${translationIndex + 1} from Sense ${senseIndex + 1}`} onClick={() => removeTranslation(senseIndex, item.key)}>
            <span aria-hidden="true">✕</span>
          </button>
        </div>)}
        <button className="inline-button" type="button" disabled={!online} aria-describedby={offlineReason} aria-label={`Add translation to Sense ${senseIndex + 1}`} onClick={() => addTranslation(senseIndex)}>Add translation</button>
        {sense.examples.map((item) => {
          const exampleIndex = draftExamples.findIndex((exampleItem) => exampleItem.key === item.key);
          const sharedWith = otherExpressionsSharing(item.id);
          const saved = item.id ? savedExamples.get(item.id) : undefined;
          const textChanged = saved !== undefined && saved.text !== item.text;
          const losesClip = textChanged && Boolean(saved.audioClipPath);
          const describedBy = [sharedWith.length ? `example-shared-${item.key}` : '', losesClip ? `example-clip-loss-${item.key}` : ''].filter(Boolean).join(' ') || undefined;
          return <div className="vocabulary-example-editor" key={item.key} role="group" aria-label={`Example ${exampleIndex + 1}`}>
            <button className="icon-button vocabulary-example-remove" type="button" disabled={!online} aria-describedby={offlineReason} aria-label={`Remove Example ${exampleIndex + 1}`} onClick={() => removeExample(senseIndex, item.key)}>
              <span aria-hidden="true">✕</span>
            </button>
            <div className="vocabulary-example-fields">
              <div className="field">
                <label htmlFor={`example-text-${item.key}`}>Example {exampleIndex + 1} text</label>
                <textarea id={`example-text-${item.key}`} lang={learningLanguageTag} spellCheck={false} value={item.text} disabled={!online} aria-describedby={describedBy} onChange={(event) => updateExampleText(senseIndex, item.key, event.target.value)} />
              </div>
              <div className="field">
                <label htmlFor={`example-translation-${item.key}`}>Example {exampleIndex + 1} translation</label>
                <textarea id={`example-translation-${item.key}`} value={item.translations[0]?.text ?? ''} disabled={!online} onChange={(event) => updateExampleTranslationText(senseIndex, item.key, event.target.value)} />
              </div>
            </div>
            {sharedWith.length > 0 && <p className="vocabulary-example-shared" id={`example-shared-${item.key}`}>Also used by: {sharedWith.join(', ')}</p>}
            {losesClip && <p className="vocabulary-example-clip-loss" id={`example-clip-loss-${item.key}`} role="status">Saving removes this Example&rsquo;s recording, because the sentence changed. Undo the edit to keep it.</p>}
            {saved && !textChanged && <ExampleAudioClipRecorder example={saved} label={`Example ${exampleIndex + 1}`} online={online} onChange={onClipChange} onKept={() => void exampleRecordings.refresh()} />}
            {draft.senses.length > 1 && <div className="field vocabulary-example-sense">
              <label id={`example-sense-${item.key}-label`}><span className="visually-hidden">Example {exampleIndex + 1} </span>Move to Sense</label>
              <Select id={`example-sense-${item.key}`} labelId={`example-sense-${item.key}-label`} value={sense.key} disabled={!online} onChange={(senseKey) => moveExample(item.key, senseKey)} options={draft.senses.map((option, optionIndex) => ({ value: option.key, label: `Sense ${optionIndex + 1} · ${option.translations[0]?.text || 'New Sense'}` }))} />
            </div>}
          </div>;
        })}
        <button className="inline-button" type="button" disabled={!online} aria-describedby={offlineReason} aria-label={`Add Example to Sense ${senseIndex + 1}`} onClick={() => addExample(senseIndex)}>Add Example</button>
      </section>)}
      {allowanceText && <p className="vocabulary-audio-note example-recording-allowance">{allowanceText}</p>}
      <button className="secondary-button vocabulary-add-sense" type="button" disabled={!online} aria-describedby={offlineReason} onClick={() => setDraft({ ...draft, senses: [...draft.senses, { id: null, key: draftKey(), translations: [{ id: null, key: draftKey(), text: '' }], examples: [] }] })}>Add Sense</button>
      <VocabularyAudioClipRecorder entry={entry} online={online} onChange={onClipChange} />
      {notice && <p className="form-notice error" role="alert">{notice}</p>}
      <div className="vocabulary-editor-actions">
        <button className="primary-button" type="submit" disabled={!online} aria-describedby={offlineReason}>Save changes</button>
        <button className="secondary-button" type="button" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
