'use client';

import { supabase } from './supabase';

export type AchievementFamilyKey = 'own_words' | 'completed_lessons' | 'longest_daily_streak' | 'published_libraries' | 'library_adds';
export type AchievementTier = { tier: number; earnedAt: string | null };
export type AchievementFamily = { family: AchievementFamilyKey; progress: number; nextTier: number | null; tiers: AchievementTier[] };
export type EarnedAchievementFamily = { family: AchievementFamilyKey; tiers: { tier: number; earnedAt: string }[] };

type Row = Record<string, unknown>;

export const ACHIEVEMENT_FAMILY_NAMES: Record<AchievementFamilyKey, string> = {
  own_words: 'Own words',
  completed_lessons: 'Completed Lessons',
  longest_daily_streak: 'Longest Daily Streak',
  published_libraries: 'Published Libraries',
  library_adds: 'Library adds by other Learners',
};

export function isAchievementFamily(value: unknown): value is AchievementFamilyKey {
  return typeof value === 'string' && value in ACHIEVEMENT_FAMILY_NAMES;
}

function count(value: unknown) {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function parseAchievements(data: unknown): AchievementFamily[] {
  if (!Array.isArray(data)) return [];
  return data
    .filter((item): item is Row => typeof item === 'object' && item !== null && isAchievementFamily((item as Row).family))
    .map((row) => ({
      family: row.family as AchievementFamilyKey,
      progress: count(row.progress),
      nextTier: row.next_tier === null || row.next_tier === undefined ? null : count(row.next_tier),
      tiers: Array.isArray(row.tiers)
        ? row.tiers.filter((tier): tier is Row => typeof tier === 'object' && tier !== null).map((tier) => ({
          tier: count(tier.tier),
          earnedAt: typeof tier.earned_at === 'string' ? tier.earned_at : null,
        }))
        : [],
    }));
}

export function parseEarnedAchievements(data: unknown): EarnedAchievementFamily[] {
  return parseAchievements(data)
    .map(({ family, tiers }) => ({ family, tiers: tiers.flatMap(({ tier, earnedAt }) => earnedAt === null ? [] : [{ tier, earnedAt }]) }))
    .filter((family) => family.tiers.length > 0);
}

const earnedDateFormat = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

export function earnedDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Earned' : `Earned ${earnedDateFormat.format(date)}`;
}

export async function fetchLearnerAchievements(): Promise<AchievementFamily[] | null> {
  const { data, error } = await supabase.rpc('learner_achievements');
  if (error) return null;
  return parseAchievements(data);
}
