import { progressStateContract } from './vocabularyProgress';
import type { LibraryFilter } from './libraryStore';
import { supabase } from './supabase';

export type EntryTransfer = 'move' | 'copy';
export type TransferPreview = { transferCount: number; skippedCount: number };
export type CollectionChoice = { id: string; name: string };
export type TransferCollection = CollectionChoice | { id: null; name: string };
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

export async function fetchCollectionChoices(libraryId: string): Promise<{ collections: CollectionChoice[] } | { error: string }> {
  const { data, error } = await supabase.from('collections').select('id,name').eq('library_id', libraryId).order('name');
  return error ? { error: error.message } : { collections: data as CollectionChoice[] };
}

function collectionParameters(collection: TransferCollection | null) {
  return { p_collection_id: collection?.id ?? null, p_collection_name: collection && !collection.id ? collection.name : null };
}

export function transferDestination(libraryName: string, collection: TransferCollection | null) {
  return collection ? `“${collection.name}” in “${libraryName}”` : `“${libraryName}”`;
}

export async function transferEntry(transfer: EntryTransfer, entryId: string, libraryId: string, collection: TransferCollection | null): Promise<string | null> {
  const { error } = await supabase.rpc(`${transfer}_vocabulary_entry_to_library`, { p_learning_vocabulary_entry_id: entryId, p_library_id: libraryId, ...collectionParameters(collection) });
  return error ? error.message : null;
}

export async function transferEntries(transfer: EntryTransfer, entryIds: string[], libraryId: string, collection: TransferCollection | null): Promise<TransferResult | { error: string }> {
  const { data, error } = await supabase.rpc(`${transfer}_vocabulary_entries_to_library`, { p_learning_vocabulary_entry_ids: entryIds, p_library_id: libraryId, ...collectionParameters(collection) });
  if (error) return { error: error.message };
  const result = data as { transferred_count: number; skipped_entry_ids: unknown };
  return { transferredCount: result.transferred_count, skippedEntryIds: textList(result.skipped_entry_ids) };
}
