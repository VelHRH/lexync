import { progressStateContract } from './vocabularyProgress';
import type { LibraryFilter } from './libraryStore';
import { supabase } from './supabase';

export type EntryTransfer = 'move' | 'copy';
export type TransferPreview = { transferCount: number; skippedCount: number };
export type TransferResult = { transferredCount: number; skippedEntryIds: string[] };

export const MAX_TRANSFERRED_ENTRIES = 500;

function textList(value: unknown) {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

export async function fetchMatchingEntryIds(libraryId: string, filter: LibraryFilter): Promise<{ ids: string[] } | { error: string }> {
  const { data, error } = await supabase.rpc('library_entry_ids', {
    p_library_id: libraryId,
    p_query: filter.query || null,
    p_collection_id: filter.collectionId,
    p_unfiled: filter.unfiled,
    p_progress_state: filter.progress ? progressStateContract(filter.progress) : null,
  });
  return error ? { error: error.message } : { ids: textList(data) };
}

export async function previewEntriesTransfer(entryIds: string[], libraryId: string): Promise<TransferPreview | { error: string }> {
  const { data, error } = await supabase.rpc('preview_vocabulary_entries_transfer', { p_learning_vocabulary_entry_ids: entryIds, p_library_id: libraryId });
  if (error) return { error: error.message };
  const preview = data as { transfer_count: number; skipped_count: number };
  return { transferCount: preview.transfer_count, skippedCount: preview.skipped_count };
}

export async function transferEntries(transfer: EntryTransfer, entryIds: string[], libraryId: string): Promise<TransferResult | { error: string }> {
  const { data, error } = await supabase.rpc(`${transfer}_vocabulary_entries_to_library`, { p_learning_vocabulary_entry_ids: entryIds, p_library_id: libraryId });
  if (error) return { error: error.message };
  const result = data as { transferred_count: number; skipped_entry_ids: unknown };
  return { transferredCount: result.transferred_count, skippedEntryIds: textList(result.skipped_entry_ids) };
}
