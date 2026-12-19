import { supabase } from '../supabase';

export type ThemeArtistProposal = { themeId: string; artistName: string; previousArtistName: string };

export type ThemeLessonResult = { path: string } | { proposal: ThemeArtistProposal } | { error: string };

const unavailable = 'A Lesson could not be opened right now.';

async function authorization() {
  const { data: sessionData } = await supabase.auth.getSession();
  return `Bearer ${sessionData.session?.access_token ?? ''}`;
}

export async function continueThemeLesson(theme: { id: string } | { libraryId: string }): Promise<ThemeLessonResult> {
  try {
    let themeId = 'id' in theme ? theme.id : '';
    if (!themeId && 'libraryId' in theme) {
      const { data, error } = await supabase.from('themes').select('id').eq('library_id', theme.libraryId).maybeSingle();
      if (error || !data) return { error: unavailable };
      themeId = (data as { id: string }).id;
    }
    const response = await fetch(`/api/themes/${themeId}/lessons`, {
      method: 'POST',
      headers: { Authorization: await authorization() },
    });
    const payload = await response.json() as { lesson?: { id?: unknown }; reviewOnly?: unknown; sourceFinished?: unknown; proposal?: { artistName?: unknown; previousArtistName?: unknown }; error?: unknown };
    if (typeof payload.proposal?.artistName === 'string' && payload.proposal.artistName) {
      return { proposal: { themeId, artistName: payload.proposal.artistName, previousArtistName: typeof payload.proposal.previousArtistName === 'string' ? payload.proposal.previousArtistName : '' } };
    }
    const lessonId = typeof payload.lesson?.id === 'string' ? payload.lesson.id : '';
    if (!lessonId) return { error: typeof payload.error === 'string' && payload.error ? payload.error : unavailable };
    if (payload.sourceFinished === true) return { path: `/lessons/${lessonId}?notice=source-finished` };
    return { path: payload.reviewOnly === true ? `/lessons/${lessonId}?notice=review-only` : `/lessons/${lessonId}` };
  } catch {
    return { error: unavailable };
  }
}

export async function answerThemeProposal(themeId: string, accept: boolean): Promise<ThemeLessonResult> {
  try {
    const response = await fetch(`/api/themes/${themeId}/continuation`, {
      method: 'POST',
      headers: { Authorization: await authorization(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ accept }),
    });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({})) as { error?: unknown };
      return { error: typeof payload.error === 'string' && payload.error ? payload.error : unavailable };
    }
  } catch {
    return { error: unavailable };
  }
  return continueThemeLesson({ id: themeId });
}
