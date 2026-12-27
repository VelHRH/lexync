'use client';

import { supabase } from './supabase';

export type CatalogueSort = 'popular' | 'newest';
export type CatalogueLibrary = {
  id: string;
  name: string;
  description: string | null;
  learningLanguageTag: string;
  answerLanguageTag: string;
  authorUsername: string;
  entryCount: number;
  collectionCount: number;
  audioClipCount: number;
  addCount: number;
  added: boolean;
  reported: boolean;
  own: boolean;
};
export type PreviewExample = { text: string; translations: string[]; audioClipPath: string | null; audioClipDurationMs: number | null };
export type PreviewSense = { translations: string[]; examples: PreviewExample[] };
export type PreviewEntry = { expression: string; audioClipPath: string | null; audioClipDurationMs: number | null; senses: PreviewSense[] };
export type CataloguePreview = {
  library: CatalogueLibrary;
  collections: { name: string; entryCount: number }[];
  entries: PreviewEntry[];
  nextCursor: string | null;
};
export type AddedLibrary = { id: string; learningLanguageId: string };

type Row = Record<string, unknown>;

function rows(value: unknown): Row[] {
  return Array.isArray(value) ? value.filter((item): item is Row => typeof item === 'object' && item !== null) : [];
}

function text(value: unknown) {
  return typeof value === 'string' ? value : '';
}

function count(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? value : Number(value) || 0;
}

function texts(value: unknown) {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

export function parseCatalogueLibrary(item: Row): CatalogueLibrary {
  return {
    id: text(item.id),
    name: text(item.name),
    description: typeof item.description === 'string' && item.description ? item.description : null,
    learningLanguageTag: text(item.learning_language_tag),
    answerLanguageTag: text(item.answer_language_tag),
    authorUsername: text(item.author_username),
    entryCount: count(item.entry_count),
    collectionCount: count(item.collection_count),
    audioClipCount: count(item.audio_clip_count),
    addCount: count(item.add_count),
    added: item.added === true,
    reported: item.reported === true,
    own: item.own === true,
  };
}

export async function fetchCataloguePage(learningLanguageTag: string, query: string, sort: CatalogueSort, cursor: string | null): Promise<{ libraries: CatalogueLibrary[]; nextCursor: string | null } | { error: string }> {
  const { data, error } = await supabase.rpc('catalogue_libraries', {
    p_learning_language_tag: learningLanguageTag,
    p_query: query.trim() || null,
    p_sort: sort,
    p_cursor: cursor,
  });
  if (error) return { error: error.message };
  const page = (data ?? {}) as Row;
  return { libraries: rows(page.libraries).map(parseCatalogueLibrary), nextCursor: typeof page.next_cursor === 'string' ? page.next_cursor : null };
}

export async function fetchCataloguePreview(libraryId: string, cursor: string | null): Promise<CataloguePreview | { error: string }> {
  const { data, error } = await supabase.rpc('preview_published_library', { p_library_id: libraryId, p_cursor: cursor });
  if (error) return { error: error.message };
  const preview = (data ?? {}) as Row;
  return {
    library: parseCatalogueLibrary((preview.library ?? {}) as Row),
    collections: rows(preview.collections).map((item) => ({ name: text(item.name), entryCount: count(item.entry_count) })),
    entries: rows(preview.entries).map((item) => ({
      expression: text(item.expression),
      audioClipPath: typeof item.audio_clip_path === 'string' && item.audio_clip_path ? item.audio_clip_path : null,
      audioClipDurationMs: typeof item.audio_clip_duration_ms === 'number' ? item.audio_clip_duration_ms : null,
      senses: rows(item.senses).map((sense) => ({
        translations: texts(sense.translations),
        examples: rows(sense.examples).map((example) => ({
          text: text(example.text),
          translations: texts(example.translations),
          audioClipPath: typeof example.audio_clip_path === 'string' && example.audio_clip_path ? example.audio_clip_path : null,
          audioClipDurationMs: typeof example.audio_clip_duration_ms === 'number' ? example.audio_clip_duration_ms : null,
        })),
      })),
    })),
    nextCursor: typeof preview.next_cursor === 'string' ? preview.next_cursor : null,
  };
}

export async function addCatalogueLibrary(libraryId: string): Promise<AddedLibrary | { error: string }> {
  const { data, error } = await supabase.rpc('add_published_library', { p_library_id: libraryId });
  if (error) return { error: error.message };
  const added = (data ?? {}) as Row;
  return { id: text(added.id), learningLanguageId: text(added.learning_language_id) };
}

export async function reportCatalogueLibrary(libraryId: string, reason: string): Promise<{ error: string } | null> {
  const { error } = await supabase.rpc('report_library', { p_library_id: libraryId, p_reason: reason });
  return error ? { error: error.message } : null;
}
