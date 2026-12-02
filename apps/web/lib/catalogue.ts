'use client';

import { supabase } from './supabase';

export type CatalogueSort = 'popular' | 'newest';
export type LanguagePair = { learningLanguageTag: string; answerLanguageTag: string | null };
export type CatalogueLanguagePair = { learningLanguageTag: string; answerLanguageTag: string; libraryCount: number };
export type CatalogueLibrary = {
  id: string;
  name: string;
  description: string | null;
  learningLanguageTag: string;
  answerLanguageTag: string;
  authorHandle: string;
  entryCount: number;
  collectionCount: number;
  addCount: number;
  added: boolean;
  own: boolean;
};
export type PreviewSense = { translations: string[]; examples: { text: string; translations: string[] }[] };
export type PreviewEntry = { expression: string; senses: PreviewSense[] };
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

function parseLibrary(item: Row): CatalogueLibrary {
  return {
    id: text(item.id),
    name: text(item.name),
    description: typeof item.description === 'string' && item.description ? item.description : null,
    learningLanguageTag: text(item.learning_language_tag),
    answerLanguageTag: text(item.answer_language_tag),
    authorHandle: text(item.author_handle),
    entryCount: count(item.entry_count),
    collectionCount: count(item.collection_count),
    addCount: count(item.add_count),
    added: item.added === true,
    own: item.own === true,
  };
}

export async function fetchCatalogueLanguagePairs(): Promise<CatalogueLanguagePair[] | { error: string }> {
  const { data, error } = await supabase.rpc('catalogue_language_pairs');
  if (error) return { error: error.message };
  return rows(data).map((item) => ({
    learningLanguageTag: text(item.learning_language_tag),
    answerLanguageTag: text(item.answer_language_tag),
    libraryCount: count(item.library_count),
  }));
}

export async function fetchCataloguePage(pair: LanguagePair, query: string, sort: CatalogueSort, cursor: string | null): Promise<{ libraries: CatalogueLibrary[]; nextCursor: string | null } | { error: string }> {
  const { data, error } = await supabase.rpc('catalogue_libraries', {
    p_learning_language_tag: pair.learningLanguageTag,
    p_answer_language_tag: pair.answerLanguageTag,
    p_query: query.trim() || null,
    p_sort: sort,
    p_cursor: cursor,
  });
  if (error) return { error: error.message };
  const page = (data ?? {}) as Row;
  return { libraries: rows(page.libraries).map(parseLibrary), nextCursor: typeof page.next_cursor === 'string' ? page.next_cursor : null };
}

export async function fetchCataloguePreview(libraryId: string, cursor: string | null): Promise<CataloguePreview | { error: string }> {
  const { data, error } = await supabase.rpc('preview_published_library', { p_library_id: libraryId, p_cursor: cursor });
  if (error) return { error: error.message };
  const preview = (data ?? {}) as Row;
  return {
    library: parseLibrary((preview.library ?? {}) as Row),
    collections: rows(preview.collections).map((item) => ({ name: text(item.name), entryCount: count(item.entry_count) })),
    entries: rows(preview.entries).map((item) => ({
      expression: text(item.expression),
      senses: rows(item.senses).map((sense) => ({
        translations: texts(sense.translations),
        examples: rows(sense.examples).map((example) => ({ text: text(example.text), translations: texts(example.translations) })),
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
