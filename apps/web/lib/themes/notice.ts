export type ReviewNotice =
  | { kind: 'unavailable' }
  | { kind: 'source-finished' }
  | { kind: 'theme-access' }
  | { kind: 'daily-limit'; newWordsReturnAt: string };

export const themeDailyLimitError = 'You reached today’s limit for new Theme words.';
export const themeDailyNewThemeError = 'You reached today’s limit for new Themes.';

export const themeWordsNotice = 'Theme words are practised in their Themes and don’t count towards a Vocabulary Lesson.';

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

function dayAndTime(at: string) {
  const moment = new Date(at);
  if (Number.isNaN(moment.getTime())) return null;
  const day = new Intl.DateTimeFormat(undefined, { weekday: 'long' }).format(moment);
  const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(moment);
  return `${day} at ${time}`;
}

export function newWordsReturnText(newWordsReturnAt: string) {
  const when = dayAndTime(newWordsReturnAt);
  return when ? `New words return ${when}.` : 'New words return tomorrow.';
}

export function nextThemeText(newThemeAllowedAt: string) {
  const when = dayAndTime(newThemeAllowedAt);
  return when ? `Your next new Theme can start ${when}.` : 'Your next new Theme can start tomorrow.';
}

export function reviewNoticeText(notice: ReviewNotice) {
  if (notice.kind === 'source-finished') return `You finished every song in this Theme. ${reviewing}`;
  if (notice.kind === 'theme-access') return `New words need Theme Access. ${reviewing}`;
  if (notice.kind === 'daily-limit') return `${themeDailyLimitError} ${newWordsReturnText(notice.newWordsReturnAt)} ${reviewing}`;
  return `New words are unavailable right now. ${reviewing}`;
}
