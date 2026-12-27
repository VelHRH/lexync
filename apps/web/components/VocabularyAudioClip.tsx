'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { supabase } from '../lib/supabase';
import { useToast } from '@lexync/design-system/toast';
import { setEntryAudioClip, setExampleAudioClip } from '../lib/libraryChanges';
import type { Example, LibraryChange, LibraryChangeHandle, LibraryEntry } from '../lib/libraryStore';
import { AUDIO_CLIP_BUCKET, audioClipMetadataFailure, audioClipPath, audioClipRemovalFailure, audioClipUploadFailure, exampleAudioClipPath, exampleRecordingRefusal, parseExampleRecordingAllowance, type AudioClipFailure, type ExampleRecordingAllowance } from '../lib/audioClip';

function recordingMimeType() {
  if (typeof MediaRecorder === 'undefined') return '';
  for (const candidate of ['audio/webm', 'audio/ogg', 'audio/mp4']) {
    if (MediaRecorder.isTypeSupported(candidate)) return candidate;
  }
  return '';
}

function clipLength(seconds: number) {
  const total = Math.max(0, Math.round(seconds));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

async function signedClipUrl(path: string) {
  const { data } = await supabase.storage.from(AUDIO_CLIP_BUCKET).createSignedUrl(path, 3600);
  return data?.signedUrl ?? '';
}

function AudioClipControl({ dataUi, durationMs, idleLabel, playingLabel, resolve, unavailableLabel = 'Pronunciation unavailable' }: { dataUi: string; durationMs: number | null; idleLabel: string; playingLabel: string; resolve: () => Promise<string>; unavailableLabel?: string }) {
  const element = useRef<HTMLAudioElement | null>(null);
  const source = useRef('');
  const [playing, setPlaying] = useState(false);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const [position, setPosition] = useState(0);
  const [length, setLength] = useState(durationMs && durationMs > 0 ? durationMs / 1000 : 0);

  async function toggle() {
    const audio = element.current;
    if (!audio) return;
    if (!audio.paused) {
      audio.pause();
      audio.currentTime = 0;
      setPosition(0);
      return;
    }
    setFailed(false);
    if (!source.current) {
      setPending(true);
      const resolved = await resolve();
      setPending(false);
      if (!resolved) {
        setFailed(true);
        return;
      }
      source.current = resolved;
      audio.src = resolved;
    }
    try {
      await audio.play();
    } catch {
      setFailed(true);
    }
  }

  const progress = length > 0 ? Math.min(1, position / length) : 0;

  return <span className="audio-clip" data-playing={playing ? 'true' : undefined}>
    <button
      className="audio-clip-control"
      type="button"
      style={{ ['--audio-clip-progress' as string]: progress }}
      aria-label={playing ? playingLabel : idleLabel}
      disabled={pending}
      onClick={(event) => { event.preventDefault(); void toggle(); }}
    >
      <span className="audio-clip-glyph" aria-hidden="true">
        <svg viewBox="0 0 16 16" focusable="false">{playing ? <path d="M4.5 3h2.4v10H4.5zm4.6 0h2.4v10H9.1z" /> : <path d="M5.2 3.2 12.6 8l-7.4 4.8z" />}</svg>
      </span>
      {length > 0 && <span className="audio-clip-length">{clipLength(playing ? position : length)}</span>}
    </button>
    {failed && <span className="audio-clip-note" role="status">{unavailableLabel}</span>}
    <audio
      ref={element}
      data-ui={dataUi}
      preload="none"
      onPlay={() => setPlaying(true)}
      onPause={() => setPlaying(false)}
      onEnded={() => { setPlaying(false); setPosition(0); }}
      onTimeUpdate={(event) => setPosition(event.currentTarget.currentTime)}
      onLoadedMetadata={(event) => { if (Number.isFinite(event.currentTarget.duration)) setLength(event.currentTarget.duration); }}
      onError={() => { setFailed(true); setPlaying(false); }}
    />
  </span>;
}

export function AudioClipPlayer({ dataUi, durationMs, expression, path }: { dataUi: string; durationMs: number | null; expression: string; path: string }) {
  return <AudioClipControl
    key={path}
    dataUi={dataUi}
    durationMs={durationMs}
    idleLabel={`Play the pronunciation of ${expression}`}
    playingLabel={`Stop the pronunciation of ${expression}`}
    resolve={() => signedClipUrl(path)}
  />;
}

export function ListeningClip({ dataUi, durationMs, path, onUnavailable }: { dataUi: string; durationMs: number | null; path: string; onUnavailable: () => void }) {
  const element = useRef<HTMLAudioElement | null>(null);
  const unavailable = useRef(onUnavailable);
  const [ready, setReady] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [played, setPlayed] = useState(false);
  const [position, setPosition] = useState(0);
  const [length, setLength] = useState(durationMs && durationMs > 0 ? durationMs / 1000 : 0);

  useEffect(() => {
    unavailable.current = onUnavailable;
  }, [onUnavailable]);

  useEffect(() => {
    let cancelled = false;
    const audio = element.current;
    void (async () => {
      const resolved = await signedClipUrl(path);
      if (cancelled || !audio) return;
      if (!resolved) {
        unavailable.current();
        return;
      }
      audio.src = resolved;
      setReady(true);
      await audio.play().catch(() => undefined);
    })();
    return () => {
      cancelled = true;
      audio?.pause();
    };
  }, [path]);

  async function play() {
    const audio = element.current;
    if (!audio || !ready) return;
    audio.currentTime = 0;
    setPosition(0);
    await audio.play().catch(() => undefined);
  }

  const progress = length > 0 ? Math.min(1, position / length) : 0;
  const label = played ? 'Replay the Expression' : 'Play the Expression';

  return <span className="audio-clip audio-clip-listening" data-playing={playing ? 'true' : undefined}>
    <button
      className="audio-clip-control"
      type="button"
      style={{ ['--audio-clip-progress' as string]: progress }}
      aria-label={label}
      disabled={!ready}
      onClick={(event) => { event.preventDefault(); void play(); }}
    >
      <span className="audio-clip-glyph" aria-hidden="true">
        <svg viewBox="0 0 16 16" focusable="false">{playing ? <path d="M2 6h2.5L8 3v10L4.5 10H2zm8.2-1.6a4.5 4.5 0 0 1 0 7.2l-.9-1.2a3 3 0 0 0 0-4.8zm1.8-2.4a7.5 7.5 0 0 1 0 12l-.9-1.2a6 6 0 0 0 0-9.6z" /> : played ? <path d="M8 2.5a5.5 5.5 0 1 1-5.2 3.7l1.4.5A4 4 0 1 0 8 4v2L4.8 3.25 8 .5z" /> : <path d="M5.2 3.2 12.6 8l-7.4 4.8z" />}</svg>
      </span>
      <span className="audio-clip-action" aria-hidden="true">{played ? 'Replay' : 'Play'}</span>
      {length > 0 && <span className="audio-clip-length" aria-hidden="true">{clipLength(playing ? position : length)}</span>}
    </button>
    <audio
      ref={element}
      data-ui={dataUi}
      preload="auto"
      onPlay={() => { setPlaying(true); setPlayed(true); }}
      onPause={() => setPlaying(false)}
      onEnded={() => { setPlaying(false); setPosition(0); }}
      onTimeUpdate={(event) => setPosition(event.currentTarget.currentTime)}
      onLoadedMetadata={(event) => { if (Number.isFinite(event.currentTarget.duration)) setLength(event.currentTarget.duration); }}
      onError={() => { if (element.current?.getAttribute('src')) unavailable.current(); }}
    />
  </span>;
}

export function VocabularyAudioClipPlayer({ entry }: { entry: LibraryEntry }) {
  if (!entry.audioClipPath) return null;
  return <AudioClipPlayer dataUi="vocabulary-audio-clip" durationMs={entry.audioClipDurationMs} expression={entry.expression} path={entry.audioClipPath} />;
}

export function ExampleAudioClipPlayer({ example }: { example: Pick<Example, 'text' | 'audioClipPath' | 'audioClipDurationMs'> }) {
  const path = example.audioClipPath;
  if (!path) return null;
  return <AudioClipControl
    key={path}
    dataUi="example-audio-clip"
    durationMs={example.audioClipDurationMs}
    idleLabel={`Play the recording of ${example.text}`}
    playingLabel={`Stop the recording of ${example.text}`}
    unavailableLabel="Recording unavailable"
    resolve={() => signedClipUrl(path)}
  />;
}

export type AudioClipRecording = { blob: Blob; durationMs: number; url: string };

function microphoneFailureNotice(error: unknown, continueHint: string) {
  const name = error instanceof DOMException ? error.name : '';
  if (name === 'NotAllowedError') return "Allow microphone access for this site in your browser settings, and for your browser in your phone's settings.";
  if (name === 'NotFoundError') return `Lexync could not find a microphone on this device. ${continueHint}`;
  return `Lexync could not use your microphone. ${continueHint}`;
}

export function useAudioClipRecorder({ continueHint }: { continueHint: string }) {
  const [recording, setRecording] = useState(false);
  const [preview, setPreview] = useState<AudioClipRecording | null>(null);
  const [notice, setNotice] = useState('');
  const recorder = useRef<MediaRecorder | null>(null);
  const microphone = useRef<MediaStream | null>(null);
  const startedAt = useRef(0);
  const pendingStop = useRef<((recording: AudioClipRecording | null) => void) | null>(null);
  const kept = useRef<AudioClipRecording | null>(null);
  const stopping = useRef(false);
  const supported = typeof window !== 'undefined' && typeof MediaRecorder !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia) && Boolean(recordingMimeType());

  useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview.url);
  }, [preview]);

  function releasePendingStop(recording: AudioClipRecording | null) {
    stopping.current = false;
    const waiting = pendingStop.current;
    pendingStop.current = null;
    waiting?.(recording);
  }

  useEffect(() => () => {
    const active = recorder.current;
    recorder.current = null;
    if (active && active.state !== 'inactive') {
      active.onstop = null;
      active.stop();
    }
    for (const track of microphone.current?.getTracks() ?? []) track.stop();
    microphone.current = null;
    releasePendingStop(null);
  }, []);

  async function start() {
    setNotice('');
    const mimeType = recordingMimeType();
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (error) {
      setNotice(microphoneFailureNotice(error, continueHint));
      return;
    }
    microphone.current = stream;
    kept.current = null;
    const chunks: Blob[] = [];
    const active = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    recorder.current = active;
    startedAt.current = Date.now();
    active.ondataavailable = (event) => {
      if (event.data.size) chunks.push(event.data);
    };
    active.onstop = () => {
      for (const track of stream.getTracks()) track.stop();
      microphone.current = null;
      const blob = new Blob(chunks, { type: mimeType || 'audio/webm' });
      const recording = { blob, durationMs: Math.max(1, Date.now() - startedAt.current), url: URL.createObjectURL(blob) };
      kept.current = recording;
      setPreview(recording);
      setRecording(false);
      releasePendingStop(recording);
    };
    active.start();
    setRecording(true);
  }

  function stop() {
    const active = recorder.current;
    recorder.current = null;
    if (!active || active.state === 'inactive') return;
    stopping.current = true;
    active.stop();
  }

  function finish() {
    stop();
    if (!stopping.current) return Promise.resolve(kept.current);
    return new Promise<AudioClipRecording | null>((resolve) => {
      pendingStop.current = resolve;
    });
  }

  function discard() {
    kept.current = null;
    setPreview((current) => {
      if (current) URL.revokeObjectURL(current.url);
      return null;
    });
  }

  return { discard, finish, notice, preview, recording, setNotice, start, stop, supported };
}

export type AudioClipRecorder = ReturnType<typeof useAudioClipRecorder>;

export async function currentAudioClip(entryId: string): Promise<{ languageId: string; path: string | null } | { failure: AudioClipFailure }> {
  const { data, error } = await supabase.from('learning_vocabulary_entries').select('audio_clip_path,learning_language_id').eq('id', entryId).maybeSingle();
  if (error) {
    const failure = audioClipMetadataFailure(error);
    console.error(`Audio Clip lookup failed (${failure.reason}) for Vocabulary Entry ${entryId}`, error);
    return { failure };
  }
  return {
    languageId: typeof data?.learning_language_id === 'string' ? data.learning_language_id : '',
    path: typeof data?.audio_clip_path === 'string' ? data.audio_clip_path : null,
  };
}

export async function storeAudioClip({ durationMs, entryId, file, onUploaded }: { durationMs: number; entryId: string; file: Blob; onUploaded?: (path: string) => void }): Promise<AudioClipFailure | null> {
  const current = await currentAudioClip(entryId);
  if ('failure' in current) return current.failure;
  const path = audioClipPath({
    clipId: crypto.randomUUID(),
    entryId,
    languageId: current.languageId,
    learnerId: await currentLearnerId(),
    mimeType: file.type,
  });
  return uploadAudioClip({ file, onUploaded, path, write: 'set_vocabulary_entry_audio_clip', args: { p_audio_clip_duration_ms: durationMs, p_audio_clip_path: path, p_learning_vocabulary_entry_id: entryId } });
}

export async function storeExampleAudioClip({ durationMs, exampleId, file, onUploaded }: { durationMs: number; exampleId: string; file: Blob; onUploaded?: (path: string) => void }): Promise<AudioClipFailure | null> {
  const path = exampleAudioClipPath({ clipId: crypto.randomUUID(), exampleId, learnerId: await currentLearnerId(), mimeType: file.type });
  return uploadAudioClip({ file, onUploaded, path, write: 'set_example_audio_clip', args: { p_audio_clip_duration_ms: durationMs, p_audio_clip_path: path, p_example_id: exampleId } });
}

async function uploadAudioClip({ args, file, onUploaded, path, write }: { args: Record<string, unknown>; file: Blob; onUploaded?: (path: string) => void; path: string; write: string }): Promise<AudioClipFailure | null> {
  const { error: uploadError } = await supabase.storage.from(AUDIO_CLIP_BUCKET).upload(path, file, { contentType: file.type });
  if (uploadError) {
    const failure = audioClipUploadFailure(uploadError);
    console.error(`Audio Clip upload failed (${failure.reason}) for ${AUDIO_CLIP_BUCKET}/${path}`, uploadError);
    return failure;
  }
  onUploaded?.(path);
  const { error } = await supabase.rpc(write, args);
  if (error) {
    const refusal = exampleRecordingRefusal(error);
    if (refusal) {
      await supabase.storage.from(AUDIO_CLIP_BUCKET).remove([path]);
      return refusal;
    }
    const failure = audioClipMetadataFailure(error);
    console.error(`Audio Clip metadata write failed (${failure.reason}) through ${write}`, error);
    await supabase.storage.from(AUDIO_CLIP_BUCKET).remove([path]);
    return failure;
  }
  return null;
}

function AudioClipRecorderStatus({ idle, recorder, subject = '' }: { idle: ReactNode; recorder: AudioClipRecorder; subject?: string }) {
  const preview = recorder.preview;
  if (recorder.recording) return <span className="audio-clip-recording" role="status"><span className="audio-clip-recording-dot" aria-hidden="true" />Recording</span>;
  if (!preview) return idle;
  return <AudioClipControl
    key={preview.url}
    dataUi={subject ? 'example-audio-clip-preview' : 'vocabulary-audio-clip-preview'}
    durationMs={preview.durationMs}
    idleLabel={`Play the ${subject ? `${subject} ` : ''}recording to listen back`}
    playingLabel={`Stop the ${subject ? `${subject} ` : ''}recording`}
    resolve={async () => preview.url}
  />;
}

function recordingUnavailableNote({ offline = 'Recording a pronunciation needs a connection. Everything else here still works.', online, supported, unsupported }: { offline?: string; online: boolean; supported: boolean; unsupported: string }) {
  if (!supported) return unsupported;
  if (!online) return offline;
  return '';
}

const noRecordingYet = <span className="vocabulary-audio-empty">No pronunciation yet</span>;

export function VocabularyCaptureAudioRecorder({ busy, online, recorder }: { busy: boolean; online: boolean; recorder: AudioClipRecorder }) {
  const preview = recorder.preview;
  const unavailable = recordingUnavailableNote({ online, supported: recorder.supported, unsupported: 'This browser cannot record audio, so this word saves without a pronunciation. Everything else here still works.' });

  return <fieldset className="vocabulary-audio-editor">
    <legend>Audio Clip</legend>
    <div className="vocabulary-audio-row">
      <AudioClipRecorderStatus idle={noRecordingYet} recorder={recorder} />
      <div className="vocabulary-audio-actions">
        {recorder.recording
          ? <button className="secondary-button" type="button" onClick={() => recorder.stop()}>Stop recording</button>
          : <button className="secondary-button" type="button" disabled={!recorder.supported || !online || busy} onClick={() => void recorder.start()}>{preview ? 'Replace recording' : 'Record pronunciation'}</button>}
        {preview && !recorder.recording && <button className="inline-button" type="button" disabled={busy} onClick={() => recorder.discard()}>Discard recording</button>}
      </div>
    </div>
    {preview && !recorder.recording && <p className="vocabulary-audio-note">This recording is kept with the word when you save it.</p>}
    {unavailable && <p className="vocabulary-audio-note">{unavailable}</p>}
    {recorder.notice && <p className="vocabulary-audio-note" role="status">{recorder.notice}</p>}
  </fieldset>;
}

function useSavedAudioClip({ change, hasClip, onChange, onKept, remove, removalWrite, removing, store }: {
  change: (path: string | null, durationMs: number | null) => LibraryChange;
  hasClip: boolean;
  onChange: (change: LibraryChange) => LibraryChangeHandle;
  onKept?: () => void;
  remove: () => PromiseLike<{ error: unknown }>;
  removalWrite: string;
  removing: string;
  store: (recording: AudioClipRecording, onUploaded: (path: string) => void) => Promise<AudioClipFailure | null>;
}) {
  const recorder = useAudioClipRecorder({ continueHint: 'You can still edit and save this word.' });
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const preview = recorder.preview;

  async function keepRecording() {
    if (!preview) return;
    setBusy(true);
    recorder.setNotice('');
    const pending: { current: LibraryChangeHandle | null } = { current: null };
    const failure = await store(preview, (path) => { pending.current = onChange(change(path, preview.durationMs)); });
    setBusy(false);
    onKept?.();
    if (failure) {
      pending.current?.rollback();
      recorder.setNotice(failure.notice);
      return;
    }
    recorder.discard();
    pending.current?.settle();
  }

  async function removeRecording() {
    if (!hasClip) return;
    recorder.setNotice('');
    const pending = onChange(change(null, null));
    const notice = toast.pending(removing);
    const { error } = await remove();
    if (error) {
      const failure = audioClipRemovalFailure(error);
      console.error(`Audio Clip removal failed (${failure.reason}) through ${removalWrite}`, error);
      pending.rollback();
      notice.error(failure.notice);
      return;
    }
    notice.dismiss();
    pending.settle();
  }

  return { busy, keepRecording, recorder, removeRecording };
}

export function VocabularyAudioClipRecorder({ entry, online, onChange }: { entry: LibraryEntry; online: boolean; onChange: (change: LibraryChange) => LibraryChangeHandle }) {
  const entryId = entry.learningVocabularyEntryId;
  const { busy, keepRecording, recorder, removeRecording } = useSavedAudioClip({
    change: (path, durationMs) => setEntryAudioClip(entryId, path, durationMs),
    hasClip: Boolean(entry.audioClipPath),
    onChange,
    remove: () => supabase.rpc('set_vocabulary_entry_audio_clip', { p_audio_clip_duration_ms: null, p_audio_clip_path: null, p_learning_vocabulary_entry_id: entryId }),
    removalWrite: 'set_vocabulary_entry_audio_clip',
    removing: 'Removing the Audio Clip…',
    store: (recording, onUploaded) => storeAudioClip({ durationMs: recording.durationMs, entryId, file: recording.blob, onUploaded }),
  });
  const preview = recorder.preview;
  const unavailable = recordingUnavailableNote({ online, supported: recorder.supported, unsupported: 'This browser cannot record audio, so this word has no pronunciation yet. Everything else here still works.' });

  return <fieldset className="vocabulary-audio-editor">
    <legend>Audio Clip</legend>
    <div className="vocabulary-audio-row">
      <AudioClipRecorderStatus idle={entry.audioClipPath ? <VocabularyAudioClipPlayer entry={entry} /> : noRecordingYet} recorder={recorder} />
      <div className="vocabulary-audio-actions">
        {preview
          ? <>
            <button className="secondary-button" type="button" disabled={busy} onClick={() => void keepRecording()}>{busy ? 'Saving…' : 'Keep recording'}</button>
            <button className="inline-button" type="button" disabled={busy} onClick={() => recorder.discard()}>Discard recording</button>
          </>
          : recorder.recording
            ? <button className="secondary-button" type="button" onClick={() => recorder.stop()}>Stop recording</button>
            : <button className="secondary-button" type="button" disabled={!recorder.supported || !online || busy} onClick={() => void recorder.start()}>{entry.audioClipPath ? 'Replace recording' : 'Record pronunciation'}</button>}
        {entry.audioClipPath && !preview && !recorder.recording && <button className="inline-button danger" type="button" disabled={busy || !online} onClick={() => void removeRecording()}>Remove recording</button>}
      </div>
    </div>
    {unavailable && <p className="vocabulary-audio-note">{unavailable}</p>}
    {recorder.notice && <p className="vocabulary-audio-note" role="status">{recorder.notice}</p>}
  </fieldset>;
}

export function useExampleRecordingAllowance() {
  const [allowance, setAllowance] = useState<ExampleRecordingAllowance | null>(null);

  async function refresh() {
    const { data, error } = await supabase.rpc('example_recording_allowance');
    if (!error) setAllowance(parseExampleRecordingAllowance(data));
  }

  useEffect(() => {
    let cancelled = false;
    void supabase.rpc('example_recording_allowance').then(({ data, error }) => {
      if (!cancelled && !error) setAllowance(parseExampleRecordingAllowance(data));
    });
    return () => { cancelled = true; };
  }, []);

  return { allowance, refresh };
}

export function ExampleAudioClipRecorder({ example, label, online, onChange, onKept }: { example: Example; label: string; online: boolean; onChange: (change: LibraryChange) => LibraryChangeHandle; onKept?: () => void }) {
  const exampleId = example.id;
  const hasClip = Boolean(example.audioClipPath);
  const { busy, keepRecording, recorder, removeRecording } = useSavedAudioClip({
    change: (path, durationMs) => setExampleAudioClip(exampleId, path, durationMs),
    hasClip,
    onChange,
    onKept,
    remove: () => supabase.rpc('remove_example_audio_clip', { p_example_id: exampleId }),
    removalWrite: 'remove_example_audio_clip',
    removing: 'Removing the Example recording…',
    store: (recording, onUploaded) => storeExampleAudioClip({ durationMs: recording.durationMs, exampleId, file: recording.blob, onUploaded }),
  });
  const preview = recorder.preview;
  const unavailable = recordingUnavailableNote({ offline: 'Recording an Example needs a connection. Everything else here still works.', online, supported: recorder.supported, unsupported: 'This browser cannot record audio, so this Example has no recording. Everything else here still works.' });

  return <fieldset className="vocabulary-audio-editor example-audio-editor">
    <legend>Sentence recording</legend>
    <div className="vocabulary-audio-row">
      <AudioClipRecorderStatus idle={hasClip ? <ExampleAudioClipPlayer example={example} /> : <span className="vocabulary-audio-empty">No recording yet</span>} recorder={recorder} subject={label} />
      <div className="vocabulary-audio-actions">
        {preview
          ? <>
            <button className="secondary-button" type="button" aria-label={`Keep ${label} recording`} disabled={busy} onClick={() => void keepRecording()}>{busy ? 'Saving…' : 'Keep'}</button>
            <button className="inline-button" type="button" aria-label={`Discard ${label} recording`} disabled={busy} onClick={() => recorder.discard()}>Discard</button>
          </>
          : recorder.recording
            ? <button className="secondary-button" type="button" aria-label={`Stop ${label} recording`} onClick={() => recorder.stop()}>Stop</button>
            : <button className="secondary-button" type="button" aria-label={hasClip ? `Replace ${label} recording` : `Record ${label}`} disabled={!recorder.supported || !online || busy} onClick={() => void recorder.start()}>{hasClip ? 'Replace' : 'Record'}</button>}
        {hasClip && !preview && !recorder.recording && <button className="inline-button danger" type="button" aria-label={`Remove ${label} recording`} disabled={busy || !online} onClick={() => void removeRecording()}>Remove</button>}
      </div>
    </div>
    {unavailable && <p className="vocabulary-audio-note">{unavailable}</p>}
    {recorder.notice && <p className="vocabulary-audio-note" role="status">{recorder.notice}</p>}
  </fieldset>;
}

async function currentLearnerId() {
  const { data } = await supabase.auth.getSession();
  return data.session?.user.id ?? '';
}
