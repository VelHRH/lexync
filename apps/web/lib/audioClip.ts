export const AUDIO_CLIP_BUCKET = 'vocabulary-audio-clips';

export function audioClipExtension(mimeType: string) {
  if (mimeType.startsWith('audio/ogg')) return 'ogg';
  if (mimeType.startsWith('audio/mp4')) return 'm4a';
  if (mimeType.startsWith('audio/wav')) return 'wav';
  return 'webm';
}

export function audioClipPath({ clipId, entryId, languageId, learnerId, mimeType }: { clipId: string; entryId: string; languageId: string; learnerId: string; mimeType: string }) {
  return `${learnerId}/${languageId}/${entryId}/${clipId}.${audioClipExtension(mimeType)}`;
}

export function exampleAudioClipPath({ clipId, exampleId, learnerId, mimeType }: { clipId: string; exampleId: string; learnerId: string; mimeType: string }) {
  return `${learnerId}/examples/${exampleId}/${clipId}.${audioClipExtension(mimeType)}`;
}

export type AudioClipFailureReason = 'storage-missing' | 'not-permitted' | 'upload-failed' | 'contract-missing' | 'metadata-failed' | 'removal-failed' | 'limit-reached';

export type AudioClipFailure = { notice: string; reason: AudioClipFailureReason };

const notices: Record<AudioClipFailureReason, string> = {
  'limit-reached': 'You’ve used every new Example recording for now.',
  'contract-missing': 'This server cannot keep pronunciations yet, so the recording was not saved. Everything else here still works.',
  'metadata-failed': 'That recording was stored but could not be attached to this word. Try again.',
  'not-permitted': 'Lexync was not allowed to save that recording. Sign in again and try once more.',
  'removal-failed': 'That recording could not be removed. Try again.',
  'storage-missing': 'This server cannot store pronunciations yet, so the recording was not saved. Everything else here still works.',
  'upload-failed': 'That recording could not be saved. Try again.',
};

function failure(reason: AudioClipFailureReason): AudioClipFailure {
  return { notice: notices[reason], reason };
}

function errorText(error: unknown) {
  const source = error as { code?: unknown; message?: unknown } | null;
  return `${typeof source?.code === 'string' ? source.code : ''} ${typeof source?.message === 'string' ? source.message : ''}`.toLowerCase();
}

function errorStatus(error: unknown) {
  const source = error as { status?: unknown; statusCode?: unknown } | null;
  if (typeof source?.status === 'number') return source.status;
  return Number(source?.statusCode ?? NaN);
}

function refused(text: string, status: number) {
  return status === 401 || status === 403 || text.includes('42501') || text.includes('permission denied') || text.includes('row-level security');
}

export function audioClipUploadFailure(error: unknown): AudioClipFailure {
  const text = errorText(error);
  if (text.includes('bucket not found')) return failure('storage-missing');
  if (refused(text, errorStatus(error))) return failure('not-permitted');
  return failure('upload-failed');
}

function writeFailure(error: unknown, fallback: AudioClipFailureReason): AudioClipFailure {
  const text = errorText(error);
  if (text.includes('pgrst202') || text.includes('could not find the function') || text.includes('42703') || text.includes('does not exist')) return failure('contract-missing');
  if (refused(text, errorStatus(error))) return failure('not-permitted');
  return failure(fallback);
}

export function audioClipMetadataFailure(error: unknown): AudioClipFailure {
  return writeFailure(error, 'metadata-failed');
}

export function audioClipRemovalFailure(error: unknown): AudioClipFailure {
  return writeFailure(error, 'removal-failed');
}

export type ExampleRecordingAllowance = { limited: false } | { limited: true; remaining: number; periodEndsAt: string };

export function parseExampleRecordingAllowance(data: unknown): ExampleRecordingAllowance | null {
  const source = data as { limited?: unknown; remaining?: unknown; periodEndsAt?: unknown } | null;
  if (source?.limited === false) return { limited: false };
  if (source?.limited === true && typeof source.remaining === 'number' && typeof source.periodEndsAt === 'string') return { limited: true, remaining: source.remaining, periodEndsAt: source.periodEndsAt };
  return null;
}

function recordingReturns(at: string) {
  const moment = new Date(at);
  if (Number.isNaN(moment.getTime())) return null;
  const day = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'long' }).format(moment);
  const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(moment);
  return `${day} at ${time}`;
}

export function exampleRecordingAllowanceText(allowance: ExampleRecordingAllowance) {
  if (!allowance.limited) return '';
  const until = recordingReturns(allowance.periodEndsAt);
  const period = until ? ` until ${until}` : ' this period';
  if (allowance.remaining > 0) return `${allowance.remaining} Example ${allowance.remaining === 1 ? 'recording' : 'recordings'} left${period}.`;
  return `No new Example recordings left${period}. You can still replace the ones you made this period.`;
}

export function exampleRecordingRefusal(error: unknown): AudioClipFailure | null {
  if (!errorText(error).includes('example recording limit reached')) return null;
  const details = (error as { details?: unknown } | null)?.details;
  const returns = typeof details === 'string' ? recordingReturns(details) : null;
  return { notice: `${notices['limit-reached']} ${returns ? `Recording comes back on ${returns}.` : 'Recording comes back when your next Recording Period starts.'}`, reason: 'limit-reached' };
}
