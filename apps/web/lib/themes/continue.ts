import { supabase } from '../supabase';

export type ThemeLessonResult = { path: string } | { error: string };

export async function continueThemeLesson(theme: { id: string } | { libraryId: string }): Promise<ThemeLessonResult> {
  try {
    let themeId = 'id' in theme ? theme.id : '';
    if (!themeId && 'libraryId' in theme) {
      const { data, error } = await supabase.from('themes').select('id').eq('library_id', theme.libraryId).maybeSingle();
      if (error || !data) return { error: 'A Lesson could not be opened right now.' };
      themeId = (data as { id: string }).id;
    }
    const { data: sessionData } = await supabase.auth.getSession();
    const response = await fetch(`/api/themes/${themeId}/lessons`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${sessionData.session?.access_token ?? ''}` },
    });
    const payload = await response.json() as { lesson?: { id?: unknown }; reviewOnly?: unknown; error?: unknown };
    const lessonId = typeof payload.lesson?.id === 'string' ? payload.lesson.id : '';
    if (!lessonId) return { error: typeof payload.error === 'string' && payload.error ? payload.error : 'A Lesson could not be opened right now.' };
    return { path: payload.reviewOnly === true ? `/lessons/${lessonId}?notice=review-only` : `/lessons/${lessonId}` };
  } catch {
    return { error: 'A Lesson could not be opened right now.' };
  }
}
