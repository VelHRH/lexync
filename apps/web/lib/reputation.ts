'use client';

import { parseEarnedAchievements, type EarnedAchievementFamily } from './achievements';
import { parseCatalogueLibrary, type CatalogueLibrary } from './catalogue';
import { parseCompanion, type Companion } from './companion';
import { supabase } from './supabase';

export type LearnerReputation = { reputation: number; rank: string; nextRank: string | null; nextRankAt: number | null };
export type AuthorCompanion = Pick<Companion, 'name' | 'equipped'>;
export type AuthorPage = { username: string; reputation: number; rank: string; companion: AuthorCompanion; achievements: EarnedAchievementFamily[]; libraries: CatalogueLibrary[] };

type Row = Record<string, unknown>;

export const RANK_THRESHOLDS: Record<string, number> = { Newcomer: 0, Collector: 50, Curator: 200, Lexicographer: 500, Luminary: 1500 };

function points(value: unknown) {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export async function fetchLearnerReputation(): Promise<LearnerReputation | null> {
  const { data, error } = await supabase.rpc('learner_reputation');
  if (error || !data || typeof data !== 'object') return null;
  const row = data as Row;
  return {
    reputation: points(row.reputation),
    rank: typeof row.rank === 'string' ? row.rank : 'Newcomer',
    nextRank: typeof row.next_rank === 'string' ? row.next_rank : null,
    nextRankAt: row.next_rank_at === null || row.next_rank_at === undefined ? null : points(row.next_rank_at),
  };
}

export async function fetchAuthorPage(username: string): Promise<AuthorPage | { missing: true } | { error: string }> {
  const { data, error } = await supabase.rpc('author_page', { p_username: username });
  if (error) return error.message.includes('Author is unavailable.') ? { missing: true } : { error: error.message };
  const row = (data ?? {}) as Row;
  const companion = parseCompanion(row.companion);
  return {
    username: typeof row.username === 'string' ? row.username : username,
    reputation: points(row.reputation),
    rank: typeof row.rank === 'string' ? row.rank : 'Newcomer',
    companion: { name: companion?.name ?? null, equipped: companion?.equipped ?? {} },
    achievements: parseEarnedAchievements(row.achievements),
    libraries: Array.isArray(row.libraries) ? row.libraries.filter((item): item is Row => typeof item === 'object' && item !== null).map(parseCatalogueLibrary) : [],
  };
}
