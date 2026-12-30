'use client';

import { supabase } from './supabase';

export type LibrarySharing = { entryCount: number; sharedEntryCount: number; copiedEntryCount: number; untranslatedEntryCount: number; lyricExampleCount: number };

export async function fetchLibrarySharing(libraryId: string): Promise<{ sharing: LibrarySharing } | { error: string }> {
  const { data, error } = await supabase.rpc('library_sharing', { p_library_id: libraryId });
  if (error) return { error: error.message };
  const counts = data as Record<'entry_count' | 'shared_entry_count' | 'copied_entry_count' | 'untranslated_entry_count' | 'lyric_example_count', number>;
  return {
    sharing: {
      entryCount: counts.entry_count,
      sharedEntryCount: counts.shared_entry_count,
      copiedEntryCount: counts.copied_entry_count,
      untranslatedEntryCount: counts.untranslated_entry_count,
      lyricExampleCount: counts.lyric_example_count,
    },
  };
}
