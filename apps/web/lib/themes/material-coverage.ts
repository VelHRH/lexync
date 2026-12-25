import type { SupabaseClient } from '@supabase/supabase-js';
import type { GenerationProvider } from '../dynamic-lessons/generation';
import type { EmbeddingProvider } from '../learning-materials/embeddings';
import { MAX_MATERIAL_THEME_PASSAGES, type MaterialPassage, type MaterialThemeSource } from './material';

type RetrievedPassage = { id: string; material_id: string; ordinal: number; text: string };

export type CoveringMaterial = { source: MaterialThemeSource; passages: MaterialPassage[] };

type CoverageInput = {
  client: SupabaseClient;
  provider: Pick<GenerationProvider, 'findCoveringPassages'>;
  embeddings: () => EmbeddingProvider;
  learningLanguageId: string;
  learningLanguageTag: string;
  description: string;
};

function inSourceOrder<Passage extends { material_id: string; ordinal: number }>(passages: readonly Passage[]): Passage[] {
  const materialRank = new Map<string, number>();
  for (const passage of passages) if (!materialRank.has(passage.material_id)) materialRank.set(passage.material_id, materialRank.size);
  return [...passages].sort((left, right) => (materialRank.get(left.material_id) ?? 0) - (materialRank.get(right.material_id) ?? 0) || left.ordinal - right.ordinal);
}

export async function findCoveringMaterial({ client, provider, embeddings, learningLanguageId, learningLanguageTag, description }: CoverageInput): Promise<CoveringMaterial | null> {
  const { count, error: countError } = await client
    .from('learning_materials')
    .select('id', { count: 'exact', head: true })
    .eq('learning_language_id', learningLanguageId)
    .eq('status', 'ready');
  if (countError) throw countError;
  if (!count) return null;

  const embeddingProvider = embeddings();
  const queryEmbedding = await embeddingProvider.embedQuery(description);
  const { data, error } = await client.rpc('retrieve_dynamic_lesson_context', {
    p_learning_language_id: learningLanguageId,
    p_query_embedding: queryEmbedding,
    p_embedding_model: embeddingProvider.model,
  });
  if (error || !data) throw error ?? new Error('Learning Material retrieval returned nothing.');
  const retrieval = data as { sufficient?: boolean; passages?: RetrievedPassage[] };
  const candidates = retrieval.sufficient && Array.isArray(retrieval.passages) ? retrieval.passages : [];
  if (!candidates.length) return null;

  const coverage = await provider.findCoveringPassages({ description, learningLanguageTag, passages: candidates.map((passage) => ({ id: passage.id, text: passage.text })) });
  const covering = new Set(Array.isArray(coverage?.coveringPassageIds) ? coverage.coveringPassageIds : []);
  const ordered = inSourceOrder(candidates.filter((passage) => covering.has(passage.id))).slice(0, MAX_MATERIAL_THEME_PASSAGES);
  if (!ordered.length) return null;
  return {
    source: { passages: ordered.map((passage) => ({ id: passage.id })) },
    passages: ordered.map((passage) => ({ id: passage.id, text: passage.text })),
  };
}
