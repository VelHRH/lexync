export type ReviewNotice =
  | { kind: 'unavailable' }
  | { kind: 'source-finished' }
  | { kind: 'theme-access' }
  | { kind: 'daily-limit'; newWordsReturnAt: string };

export const themeDailyLimitError = 'You reached today’s limit for new Theme words.';

const reviewing = 'This Lesson reviews words you already have.';

export function parseReviewNotice(notice: unknown, returns: unknown): ReviewNotice | null {
  if (notice === 'review-only') return { kind: 'unavailable' };
  if (notice === 'source-finished') return { kind: 'source-finished' };
  if (notice === 'theme-access') return { kind: 'theme-access' };
  if (notice === 'daily-limit') return { kind: 'daily-limit', newWordsReturnAt: typeof returns === 'string' ? returns : '' };
  return null;
}

export function reviewNoticePath(lessonId: string, notice: ReviewNotice | null) {
  if (!notice) return `/lessons/${lessonId}`;
  if (notice.kind === 'unavailable') return `/lessons/${lessonId}?notice=review-only`;
  if (notice.kind === 'daily-limit') return `/lessons/${lessonId}?notice=daily-limit&returns=${encodeURIComponent(notice.newWordsReturnAt)}`;
  return `/lessons/${lessonId}?notice=${notice.kind}`;
}

export function newWordsReturnText(newWordsReturnAt: string) {
  const returnsAt = new Date(newWordsReturnAt);
  if (Number.isNaN(returnsAt.getTime())) return 'New words return tomorrow.';
  const day = new Intl.DateTimeFormat(undefined, { weekday: 'long' }).format(returnsAt);
  const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(returnsAt);
  return `New words return ${day} at ${time}.`;
}

export function reviewNoticeText(notice: ReviewNotice) {
  if (notice.kind === 'source-finished') return `You finished every song in this Theme. ${reviewing}`;
  if (notice.kind === 'theme-access') return `New words need Theme Access. ${reviewing}`;
  if (notice.kind === 'daily-limit') return `${themeDailyLimitError} ${newWordsReturnText(notice.newWordsReturnAt)} ${reviewing}`;
  return `New words are unavailable right now. ${reviewing}`;
}
